// « 🎯 Montre-moi sur la photo » (v2.09) : la photo en grand, l'utilisateur encercle une zone avec le doigt,
// l'app relit cette zone et propose ce qu'elle y voit. Un doigt = encercler, deux doigts = agrandir et déplacer.
import { h, ajouterFermable } from './ui.js';
import { argent, versDate } from './calc.js';
import { analyserDates, analyserTotal, montantsDe, commerceConnu, ligneEnTete } from './analyse.js';
import { identifiants, commerceParIdentifiants } from './lecture.js';

const TITRES = { montant: 'le total', commerce: 'le nom du magasin (ou son téléphone)', date: 'la date' };
const dateTexte = d => new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' }).format(versDate(d));

/** Valeurs possibles dans les textes lus : [{ valeur, texte }], la plus probable d'abord. */
export function interpreter(champ, textes, commerces, reglages, auj = new Date()) {
  const vus = new Set(), res = [];
  const ajouter = (valeur, texte) => { if (valeur && !vus.has(valeur)) { vus.add(valeur); res.push({ valeur, texte }); } };
  for (const t of textes.filter(Boolean)) {
    if (champ === 'montant') {
      const v = analyserTotal(t).v;
      if (v > 0) ajouter(v, argent(v));
      for (const m of t.split(/\n/).flatMap(montantsDe).filter(x => x > 0).reverse()) ajouter(m, argent(m));
    } else if (champ === 'date') {
      for (const d of analyserDates(t, auj, 800).sort((a, b) => Math.abs(a.ecart) - Math.abs(b.ecart))) ajouter(d.s, dateTexte(d.s));
    } else {
      const connu = commerceParIdentifiants(identifiants(t), commerces, reglages, t) || commerceConnu(t, commerces);
      if (connu) ajouter(connu.nom, connu.nom);
      if (!identifiants(t).length) { const n = ligneEnTete(t, true); ajouter(n, n); }
    }
  }
  return res.slice(0, 4);
}

/**
 * Ouvre la photo. Retourne { valeur, boite, textes } ou null.
 * lire(boite) → liste de textes lus dans la zone ; actuelle = { valeur, texte } déjà dans le champ (peut être gardée).
 */
export function encercler({ image, champ, actuelle, lire, proposer }) {
  return new Promise(resolve => {
    const img = h('img', { src: image, alt: 'Facture', draggable: 'false' });
    const trait = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const chemin = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    trait.append(chemin);
    const scene = h('div', { class: 'encercler-scene' }, img, trait);
    const zone = h('div', { class: 'encercler-zone' }, scene);
    const panneau = h('div', { class: 'encercler-panneau' });
    let fini = false, jeton = 0;
    const fermer = res => { if (fini) return; fini = true; jeton++; retirer(); removeEventListener('resize', cadrer); fond.remove(); resolve(res || null); };
    const retirer = ajouterFermable(() => fermer(null)); // le bouton « retour » du téléphone ferme la photo
    const zoomer = f => { const r = zone.getBoundingClientRect(); agrandir(f, r.width / 2, r.height / 2); };
    const fond = h('div', { class: 'visionneuse encercler', role: 'dialog', 'aria-label': 'Montre-moi sur la photo' },
      h('div', { class: 'encercler-tete' }, h('strong', {}, `🎯 Encercle ${TITRES[champ]}`),
        h('button', { type: 'button', 'aria-label': 'Réduire', onclick: () => zoomer(1 / 1.5) }, '−'),
        h('button', { type: 'button', 'aria-label': 'Agrandir', onclick: () => zoomer(1.5) }, '＋'),
        h('button', { type: 'button', 'aria-label': 'Fermer', onclick: () => fermer(null) }, '✕')),
      zone, panneau);

    // ---- position de la photo
    let e = 1, tx = 0, ty = 0, min = 1;
    const placer = () => {
      const r = zone.getBoundingClientRect(), L = img.naturalWidth * e, H = img.naturalHeight * e;
      tx = L <= r.width ? (r.width - L) / 2 : Math.min(0, Math.max(r.width - L, tx));
      ty = H <= r.height ? (r.height - H) / 2 : Math.min(0, Math.max(r.height - H, ty));
      scene.style.transform = `translate(${tx}px, ${ty}px) scale(${e})`;
      chemin.setAttribute('stroke-width', 4 / e);
    };
    const agrandir = (f, x, y) => {
      const n = Math.min(min * 12, Math.max(min, e * f));
      tx = x - (x - tx) * n / e; ty = y - (y - ty) * n / e; e = n;
      placer();
    };
    const cadrer = () => {
      if (!img.naturalWidth) return;
      const r = zone.getBoundingClientRect();
      min = e = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      trait.setAttribute('width', img.naturalWidth); trait.setAttribute('height', img.naturalHeight);
      placer();
    };
    img.addEventListener('load', cadrer);
    addEventListener('resize', cadrer);

    // ---- doigts
    const doigts = new Map();
    let points = null, pince = null, bloque = false;
    const point = ev => { const r = zone.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    const dessin = () => chemin.setAttribute('d', points && points.length ? 'M' + points.map(p => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L') : '');
    const etatPince = () => { const [a, b] = [...doigts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    zone.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      try { zone.setPointerCapture(ev.pointerId); } catch {}
      doigts.set(ev.pointerId, point(ev));
      if (doigts.size === 1 && !bloque) { jeton++; points = []; ajouterPoint(ev); aide(); }
      else if (doigts.size === 2) { points = null; dessin(); bloque = true; pince = etatPince(); }
    });
    const ajouterPoint = ev => { const p = point(ev); points.push({ x: (p.x - tx) / e, y: (p.y - ty) / e }); dessin(); };
    zone.addEventListener('pointermove', ev => {
      if (!doigts.has(ev.pointerId)) return;
      doigts.set(ev.pointerId, point(ev));
      if (pince && doigts.size === 2) {
        const n = etatPince();
        tx += n.x - pince.x; ty += n.y - pince.y;
        agrandir(n.d / pince.d, n.x, n.y);
        pince = n;
      } else if (points) ajouterPoint(ev);
    });
    const lever = ev => {
      if (!doigts.delete(ev.pointerId)) return;
      if (doigts.size < 2) pince = null;
      if (doigts.size) return;
      const p = points; bloque = false;
      if (!p || ev.type === 'pointercancel') { points = null; dessin(); return; }
      const L = img.naturalWidth, H = img.naturalHeight, xs = p.map(q => q.x), ys = p.map(q => q.y);
      const b = { x0: Math.max(0, Math.min(...xs) / L), x1: Math.min(1, Math.max(...xs) / L), y0: Math.max(0, Math.min(...ys) / H), y1: Math.min(1, Math.max(...ys) / H) };
      points = null;
      if ((b.x1 - b.x0) * L * e < 14 || (b.y1 - b.y0) * H * e < 8) { dessin(); return aide('Trop petit : fais le tour avec ton doigt.'); }
      lireBoite(b);
    };
    zone.addEventListener('pointerup', lever);
    zone.addEventListener('pointercancel', lever);
    zone.addEventListener('wheel', ev => { ev.preventDefault(); const p = point(ev); agrandir(ev.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y); }, { passive: false });

    // ---- résultat
    const aide = (txt = 'Fais le tour avec un doigt. Deux doigts pour agrandir et déplacer la photo.') => panneau.replaceChildren(h('p', {}, txt));
    async function lireBoite(boite) {
      const moi = ++jeton;
      panneau.replaceChildren(h('p', {}, '🔎 Lecture de la zone…'));
      let textes = [];
      try { textes = await lire(boite); } catch (err) { console.warn('zone', err); }
      if (moi !== jeton || fini) return;
      const choix = proposer(textes);
      const garder = actuelle && !choix.some(c => c.valeur === actuelle.valeur);
      const bouton = (c, i, txt) => h('button', { type: 'button', class: 'btn ' + (i ? 'secondaire' : 'primaire'), onclick: () => fermer({ valeur: c.valeur, boite, textes }) }, txt);
      panneau.replaceChildren(
        h('p', {}, choix.length ? (choix.length > 1 ? 'Lequel est le bon ?' : 'Je lis :') : 'Je n\'arrive pas à lire cette zone.' + (garder ? '' : champ === 'commerce' ? ' Un logo est souvent illisible : encercle le téléphone, ou reviens écrire le nom.' : ' Essaie d\'encercler un peu plus large.')),
        h('div', { class: 'encercler-choix' }, ...choix.map((c, i) => bouton(c, i, `✓ ${c.texte}`)),
          ...(garder ? [bouton(actuelle, choix.length, `Garder ${actuelle.texte}`)] : [])),
        h('p', { class: 'petit' }, garder ? 'Dans tous les cas, je retiens l\'endroit pour ce magasin.' : 'Pas le bon ? Encercle de nouveau.'));
    }
    aide();
    document.body.append(fond);
    if (img.complete) cadrer();
  });
}
