// Photo d'une facture -> lecture du texte (Tesseract.js, gratuit, sur le téléphone) -> formulaire prérempli.
// La photo n'est jamais conservée : elle reste en mémoire le temps de la saisie (miniature), puis est jetée.
import { h, feuille, toast } from './ui.js';
import { ouvrirSaisie } from './saisie.js';
import { E } from './etat.js';
import { analyserTotal, lignesTotal, ligneEnTete, commerceConnu, montantsDe } from './analyse.js';
import { cadre, identifiants, commerceParIdentifiants, lireRegle, totalSelonRegle, dateSelonRegle, zoneSelonRegle } from './lecture.js';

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

/** Lit le texte d'une image préparée (tests seulement ; l'app utilise creerLecteur). Réglage « colonne de texte » (comme une facture). */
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

/** Partie de la photo, agrandie, en gris contrasté (deuxième lecture, différente du noir et blanc de la première). */
async function preparerZone(fichier, z, { hauteur = 0, inverser = false } = {}) {
  const bitmap = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  const borne = v => Math.min(1, Math.max(0, v));
  const x = borne(z.x0) * bitmap.width, y = borne(z.y0) * bitmap.height;
  const w = Math.max(4, borne(z.x1) * bitmap.width - x), ht = Math.max(4, borne(z.y1) * bitmap.height - y);
  const echelle = Math.min(4, 2400 / w, 2400 / ht, hauteur ? hauteur / ht : 1600 / w);
  const marge = 16;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * echelle) + 2 * marge;
  canvas.height = Math.round(ht * echelle) + 2 * marge;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, x, y, w, ht, marge, marge, canvas.width - 2 * marge, canvas.height - 2 * marge);
  bitmap.close && bitmap.close();
  const img = ctx.getImageData(marge, marge, canvas.width - 2 * marge, canvas.height - 2 * marge), p = img.data;
  const histo = new Uint32Array(256), nb = p.length / 4;
  for (let i = 0; i < p.length; i += 4) { p[i] = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; histo[p[i]]++; }
  const centile = part => { let s = 0; for (let v = 0; v < 256; v++) { s += histo[v]; if (s >= nb * part) return v; } return 255; };
  const bas = centile(0.02), haut = Math.max(bas + 1, centile(0.95));
  for (let i = 0; i < p.length; i += 4) {
    let v = Math.min(255, Math.max(0, (p[i] - bas) / (haut - bas) * 255));
    if (inverser) v = 255 - v;
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.putImageData(img, marge, marge);
  return canvas;
}

/**
 * Lecteur d'une photo : garde le module de lecture ouvert pendant la saisie pour pouvoir relire une zone.
 * Toujours appeler fermer() à la fin. Positions de 0 à 1 dans la photo (redressée selon l'appareil).
 */
export function creerLecteur(fichier, progres = () => {}) {
  let worker = null, ferme = false, file = Promise.resolve(), avance = false;
  const ouvrir = () => worker || (worker = chargerTesseract().then(T => T.createWorker(['fra', 'eng'], 1, {
    logger: m => {
      if (!avance) return;
      if (m.status === 'recognizing text') progres('Lecture du texte…', 30 + m.progress * 60);
      else if (m.status && m.status.includes('loading')) progres('Chargement du module de lecture…', 10 + (m.progress || 0) * 20);
    }
  })).catch(e => { worker = null; throw e; }));
  // Une lecture à la fois (les réglages du module sont partagés).
  const tour = fn => { const r = file.then(fn, fn); file = r.catch(() => {}); return r; };
  async function reconnaitre(canvas, mode) {
    if (ferme) throw new Error('ferme');
    const w = await ouvrir();
    await w.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: '1' });
    return (await w.recognize(canvas)).data;
  }
  return {
    /** Toute la photo : { texte, lignes, forme } ; forme = hauteur ÷ largeur. mode '4' = colonne de texte, '6' = bloc uni. */
    lireTout: (mode = '4') => tour(async () => {
      avance = true;
      const canvas = await preparerImage(fichier);
      const L = canvas.width, H = canvas.height;
      const data = await reconnaitre(canvas, mode);
      canvas.width = canvas.height = 0; // libère l'image
      avance = false;
      const pos = b => ({ x0: b.x0 / L, y0: b.y0 / H, x1: b.x1 / L, y1: b.y1 / H });
      const lignes = (data.lines || []).map(l => ({ t: l.text.replace(/\s*\n\s*/g, ' ').trimEnd(), ...pos(l.bbox),
        mots: (l.words || []).map(m => ({ t: m.text, ...pos(m.bbox) })) })).filter(l => l.t.trim());
      return { texte: lignes.length ? lignes.map(l => l.t).join('\n') : data.text || '', lignes, forme: H / L };
    }),
    /** Une partie de la photo : texte lu. options = { ligne: true (une seule ligne), inverser }. */
    lireZone: (zone, { ligne = false, inverser = false } = {}) => tour(async () => {
      const canvas = await preparerZone(fichier, zone, { hauteur: ligne ? 72 : 0, inverser });
      const data = await reconnaitre(canvas, ligne ? '7' : '6');
      canvas.width = canvas.height = 0;
      return (data.text || '').trim();
    }),
    fermer() { if (ferme) return; ferme = true; if (worker) worker.then(w => w.terminate()).catch(() => {}); }
  };
}

/**
 * Lecture complète d'une facture (v2.09) : magasin (numéros, nom, puis deuxième lecture du haut), total vérifié, date.
 * etat du total : 'sur' (confirmé par la facture), 'appris' (trouvé comme l'utilisateur l'a montré) ou 'verifier'.
 */
export async function lireFacture(lecteur, commerces, reglages, auj = new Date(), progres = () => {}) {
  const lu = await lecteur.lireTout();
  let { texte, lignes } = lu;
  let ids = identifiants(texte);
  // Total pas confirmé : deuxième lecture complète, autrement (la première saute parfois toute la colonne des montants).
  if (!analyserTotal(texte).sur) {
    progres('Deuxième lecture…', 90);
    const lu2 = await lecteur.lireTout('6').catch(e => { if (e.message === 'ferme') throw e; return null; });
    if (lu2) {
      const note = t => (analyserTotal(t).sur ? 1000 : 0) + t.split('\n').flatMap(montantsDe).length;
      ids = [...new Set([...ids, ...identifiants(lu2.texte)])];
      if (note(lu2.texte) > note(texte)) ({ texte, lignes } = lu2);
      else if (!lignes.length) lignes = lu2.lignes;
    }
  }
  const c = cadre(lignes), hauteur = c.y1 - c.y0;
  const relire = async (zone, options) => { try { return await lecteur.lireZone(zone, options); } catch (e) { if (e.message === 'ferme') throw e; return ''; } };

  // ---- Magasin
  const texte1 = lu.texte;
  let enTete = ligneEnTete(texte1), nom = ligneEnTete(texte1, true) || ligneEnTete(texte, true);
  let parNumero = commerceParIdentifiants(ids, commerces, reglages, texte1 + '\n' + texte);
  // v2.19 : un nom trouvé en haut de la facture passe avant un mot trouvé plus bas.
  const haut1 = texte1.split('\n').slice(0, 8).join('\n');
  let magasin = parNumero || commerceConnu(haut1, commerces) || commerceConnu(texte1, commerces) || commerceConnu(texte, commerces);
  if (!magasin && lignes.length) {
    progres('Deuxième lecture du haut de la facture…', 92);
    const haut = { x0: c.x0 - 0.04, x1: c.x1 + 0.04, y0: c.y0 - Math.max(0.03, hauteur * 0.12), y1: c.y0 + Math.max(0.08, hauteur * 0.2) };
    for (const inverser of [false, true]) {
      const t = await relire(haut, { inverser });
      if (!t) continue;
      ids = [...new Set([...ids, ...identifiants(t)])];
      parNumero = commerceParIdentifiants(ids, commerces, reglages, t);
      magasin = parNumero || commerceConnu(t, commerces);
      if (!enTete) enTete = ligneEnTete(t);
      if (!nom) nom = ligneEnTete(t, true);
      if (magasin) break;
    }
  }
  const regle = magasin ? lireRegle(reglages, magasin.id) : {};

  // ---- Total
  let total = analyserTotal(texte), montant = null, etat = 'verifier';
  if (regle.t) {
    montant = totalSelonRegle(lignes, regle.t);
    const zone = montant === null && !total.sur ? zoneSelonRegle(lignes, regle.t, lu.forme) : null;
    if (zone) { progres('Lecture de l\'endroit montré…', 95); montant = montantsDe(await relire(zone)).filter(v => v > 0).pop() ?? null; }
    if (montant !== null) etat = 'appris';
  }
  if (montant === null && !total.sur) {
    // Pas confirmé : relire les lignes « total » en plus gros.
    for (const i of lignesTotal(lignes.map(l => l.t)).slice(0, 2)) {
      progres('Vérification du total…', 95);
      const l = lignes[i], h = l.y1 - l.y0;
      const t = (await relire({ x0: c.x0 - 0.03, x1: c.x1 + 0.03, y0: l.y0 - h * 0.35, y1: l.y1 + h * 0.35 }, { ligne: true })).replace(/\n/g, ' ');
      if (!montantsDe(t).length) continue;
      // Garder les mots de la première lecture et le montant de la deuxième.
      const essai = lignes.map((x, j) => j === i ? { ...x, t: x.t.replace(/[\d.,\s$]*$/, '') + '  ' + montantsDe(t).pop().toFixed(2) } : x);
      const r = analyserTotal(essai.map(x => x.t).join('\n'));
      if (r.sur || total.v === null || !montantsDe(l.t).length) { lignes = essai; texte = essai.map(x => x.t).join('\n'); total = r; }
      if (total.sur) break;
    }
  }
  if (montant === null) { montant = total.v; if (total.sur) etat = 'sur'; }

  // ---- Date
  let date = dateSelonRegle(lignes, texte, auj, regle.d);
  if (!date && regle.d) {
    const zone = zoneSelonRegle(lignes, regle.d, lu.forme);
    if (zone) date = dateSelonRegle([], await relire(zone), auj, regle.d);
  }
  // v0.8.0 : pourboire écrit sur la facture (compris dans le total lu) et sous-total, pour le champ Pourboire.
  const pourboire = montant !== null && montant === total.v ? total.pourboire || 0 : 0;
  return { montant, date, commerce: magasin ? magasin.nom : nom, connu: !!magasin, parNumero: !!parNumero, enTete, etat, ids, texte, lignes, forme: lu.forme,
    pourboire, sousTotal: total.sousTotal || null };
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

/** Ouvre l'appareil photo tout de suite (app Facture) ; à appeler pendant un toucher. */
export const prendrePhoto = () => choisirFichier(true);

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

/** Lit une photo déjà prise (caméra de l'app Facture). */
export const lirePhoto = photo => lire(photo);

async function lire(fichier) {
  // Aperçu en mémoire seulement (jamais enregistré) ; libéré à la fermeture du formulaire.
  const image = URL.createObjectURL(fichier);
  let fermerAttente, attenteOuverte = true;
  const statut = h('p', { class: 'aide centre' }, 'Préparation de l\'image…');
  const barre = h('div', { class: 'barre' }, h('span', { style: { width: '5%', background: 'var(--accent)' } }));
  feuille('Lecture de la facture', (corps, fermer) => {
    fermerAttente = fermer;
    corps.append(h('div', { class: 'lecture' }, h('div', { class: 'logo' }, '🔎'), statut, barre,
      h('p', { class: 'aide centre' }, 'La première fois, l\'app télécharge le module de lecture (environ 10 Mo). Ensuite, c\'est plus rapide.')));
  }, { surFermer: () => { attenteOuverte = false; } });
  const progres = (txt, pct) => { statut.textContent = txt; barre.firstChild.style.width = Math.round(pct) + '%'; };

  const lecteur = creerLecteur(fichier, progres);
  try {
    const r = await lireFacture(lecteur, E.commerces, E.reglages, new Date(), progres);
    if (!attenteOuverte) { // fenêtre d'attente fermée : l'utilisateur a annulé
      lecteur.fermer();
      return URL.revokeObjectURL(image);
    }
    fermerAttente();
    const trouves = [r.montant && 'montant', r.date && 'date', r.commerce && 'commerce'].filter(Boolean);
    toast(trouves.length ? `Lu : ${trouves.join(', ')}. Vérifie avant d'enregistrer.` : 'Rien de lisible — montre-moi sur la photo ou entre les valeurs à la main.', trouves.length ? 'info' : 'erreur');
    ouvrirSaisie({
      type: 'depense', source: 'photo',
      prerempli: { montant: r.montant, date: r.date, commerce: r.commerce, enTete: r.enTete, lu: true, texte: r.texte, image, lecture: { ...r, lecteur } }
    });
  } catch (e) {
    console.warn('ocr', e);
    lecteur.fermer();
    if (!attenteOuverte) return URL.revokeObjectURL(image);
    fermerAttente && fermerAttente();
    toast(e.message === 'telechargement' ? 'Module de lecture indisponible (pas de réseau ?). Saisie manuelle.' : 'Lecture impossible. Saisie manuelle.', 'erreur');
    ouvrirSaisie({ type: 'depense', source: 'manuelle', prerempli: { image } });
  }
}
