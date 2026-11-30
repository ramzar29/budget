// Photo d'une facture -> lecture du texte (Tesseract.js, gratuit, sur le téléphone) -> formulaire prérempli.
// La photo n'est jamais conservée : elle reste en mémoire le temps de la saisie (miniature), puis est jetée.
import { h, feuille, toast } from './ui.js';
import { ouvrirSaisie } from './saisie.js';
import { E } from './etat.js';
import { analyserFacture } from './analyse.js';

const URL_TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let chargement;

function chargerTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!chargement) {
    chargement = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = URL_TESSERACT;
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => { chargement = null; reject(new Error('telechargement')); };
      document.head.append(s);
    });
  }
  return chargement;
}

/**
 * Prépare la photo pour la lecture (v19) :
 * - taille réglée sur la LARGEUR (~1600 px) pour garder les caractères assez gros, même sur une longue facture ;
 *   les petites images sont agrandies (x2 max) ;
 * - noir et blanc par zone (seuil local de Bradley) : chaque point est comparé à la moyenne de son voisinage,
 *   ce qui enlève les ombres et le papier gris.
 */
export async function preparerImage(fichier) {
  const bitmap = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  const echelle = Math.min(2, 1600 / bitmap.width, 4000 / bitmap.height);
  const canvas = document.createElement('canvas');
  const w = canvas.width = Math.max(1, Math.round(bitmap.width * echelle));
  const ht = canvas.height = Math.max(1, Math.round(bitmap.height * echelle));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, ht);
  bitmap.close && bitmap.close();
  const img = ctx.getImageData(0, 0, w, ht);
  const p = img.data;
  const gris = new Uint8ClampedArray(w * ht);
  for (let i = 0, j = 0; i < p.length; i += 4, j++) gris[j] = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
  // Image intégrale : somme rapide des gris sur n'importe quel rectangle
  const W = w + 1;
  const integ = new Uint32Array(W * (ht + 1));
  for (let y = 1; y <= ht; y++) {
    let ligne = 0;
    for (let x = 1; x <= w; x++) {
      ligne += gris[(y - 1) * w + (x - 1)];
      integ[y * W + x] = integ[(y - 1) * W + x] + ligne;
    }
  }
  const demi = Math.max(8, Math.round(w / 32)), seuil = 0.15;
  for (let y = 0; y < ht; y++) {
    const y1 = Math.max(0, y - demi), y2 = Math.min(ht, y + demi + 1);
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - demi), x2 = Math.min(w, x + demi + 1);
      const somme = integ[y2 * W + x2] - integ[y1 * W + x2] - integ[y2 * W + x1] + integ[y1 * W + x1];
      const nb = (x2 - x1) * (y2 - y1);
      const v = gris[y * w + x] * nb < somme * (1 - seuil) ? 0 : 255;
      const k = (y * w + x) * 4;
      p[k] = p[k + 1] = p[k + 2] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Lit le texte d'une image préparée. Réglage « colonne de texte » (comme une facture). */
export async function lireTexte(canvas, progres = () => {}) {
  const Tesseract = await chargerTesseract();
  const worker = await Tesseract.createWorker(['fra', 'eng'], 1, {
    logger: m => {
      if (m.status === 'recognizing text') progres('Lecture du texte…', 30 + m.progress * 70);
      else if (m.status && m.status.includes('loading')) progres('Chargement du module de lecture…', 10 + (m.progress || 0) * 20);
    }
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(canvas);
    return data.text || '';
  } finally {
    worker.terminate().catch(() => {});
  }
}

/** Choix : prendre une photo avec l'appareil, ou choisir une image (capture d'écran, photo déjà prise). */
export function ouvrirPhoto() {
  feuille('Photo d\'une facture', (corps, fermer) => {
    corps.append(
      h('div', { class: 'grille-choix deux' },
        h('button', { class: 'choix', onclick: () => { choisirFichier(true); fermer(); } }, h('span', { class: 'gros' }, '📷'), 'Prendre une photo'),
        h('button', { class: 'choix', onclick: () => { choisirFichier(false); fermer(); } }, h('span', { class: 'gros' }, '🖼️'), 'Choisir une image')),
      h('p', { class: 'rappel-rouge' }, '⚠️ Les PDF ne sont pas acceptés : seulement une capture d\'écran ou une image (JPG, PNG…).'));
  });
}

function choisirFichier(camera) {
  // Le clic sur le champ fichier doit se faire pendant le geste de l'utilisateur.
  const entree = h('input', { type: 'file', accept: 'image/*', capture: camera ? 'environment' : null, style: { display: 'none' } });
  document.body.append(entree);
  entree.addEventListener('change', () => {
    const fichier = entree.files && entree.files[0];
    entree.remove();
    if (!fichier) return;
    if (!fichier.type.startsWith('image/')) {
      return toast(fichier.type === 'application/pdf' ? 'PDF refusé : fais une capture d\'écran de la facture.' : 'Ce fichier n\'est pas une image.', 'erreur');
    }
    lire(fichier);
  });
  entree.click();
}

async function lire(fichier) {
  // Aperçu en mémoire seulement (jamais enregistré) ; libéré à la fermeture du formulaire.
  const image = URL.createObjectURL(fichier);
  let fermerAttente;
  const statut = h('p', { class: 'aide centre' }, 'Préparation de l\'image…');
  const barre = h('div', { class: 'barre' }, h('span', { style: { width: '5%', background: 'var(--accent)' } }));
  feuille('Lecture de la facture', (corps, fermer) => {
    fermerAttente = fermer;
    corps.append(h('div', { class: 'lecture' }, h('div', { class: 'logo' }, '🔎'), statut, barre,
      h('p', { class: 'aide centre' }, 'La première fois, l\'app télécharge le module de lecture (environ 10 Mo). Ensuite, c\'est plus rapide.')));
  });
  const progres = (txt, pct) => { statut.textContent = txt; barre.firstChild.style.width = Math.round(pct) + '%'; };

  try {
    const canvas = await preparerImage(fichier);
    progres('Chargement du module de lecture…', 10);
    const texte = await lireTexte(canvas, progres);
    canvas.width = canvas.height = 0; // libère l'image
    const resultat = analyserFacture(texte, E.commerces);
    fermerAttente();
    const trouves = [resultat.montant && 'montant', resultat.date && 'date', resultat.commerce && 'commerce'].filter(Boolean);
    toast(trouves.length ? `Lu : ${trouves.join(', ')}. Vérifie avant d'enregistrer.` : 'Rien de lisible — entre les valeurs à la main.', trouves.length ? 'info' : 'erreur');
    ouvrirSaisie({
      type: 'depense', source: 'photo',
      prerempli: { montant: resultat.montant, date: resultat.date, commerce: resultat.commerce, enTete: resultat.enTete, lu: true, texte, image }
    });
  } catch (e) {
    console.warn('ocr', e);
    fermerAttente && fermerAttente();
    toast(e.message === 'telechargement' ? 'Module de lecture indisponible (pas de réseau ?). Saisie manuelle.' : 'Lecture impossible. Saisie manuelle.', 'erreur');
    ouvrirSaisie({ type: 'depense', source: 'manuelle', prerempli: { image } });
  }
}
