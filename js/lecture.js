// Apprentissage des photos de facture (v2.09) : fonctions pures, testables sans navigateur.
// - identifiants du magasin (téléphone, TPS, TVQ, site web) : plus faciles à lire qu'un logo ;
// - règles par magasin : à côté de quels mots se trouvent le total et la date, et dans quel ordre la date est écrite.
// Une règle = réglage partagé « lecture-<id du commerce> » : { ids: [], t: { m, y, z, r }, d: { m, y, o, z, r } }
//   m = mots à côté ; y = hauteur dans le texte (0 à 1) ; z = zone encerclée [x, y, l, h] ; r = forme du texte ; o = ordre de la date.
// Aucune photo n'est gardée.
import { corrigerChiffres, montantsDe, simplifier, distance, analyserTotal, analyserDates, choisirDate, EST_SOUS_TOTAL, EST_TAXE } from './analyse.js';
import { trouverCommerce } from './calc.js';

const PREFIXE = 'lecture-';
export const idRegle = commerceId => PREFIXE + commerceId;
export function lireRegle(reglages, commerceId) {
  try { const r = JSON.parse(reglages[idRegle(commerceId)] || '{}'); return r && typeof r === 'object' ? r : {}; } catch { return {}; }
}

// ---------------------------------------------------------------- identifiants du magasin
/** Vérification du numéro d'entreprise (les 9 chiffres de la TPS) : écarte presque toutes les erreurs de lecture. */
function numeroValide(n) {
  let s = 0;
  [...n].forEach((c, i) => { let v = +c; if (i % 2) { v *= 2; if (v > 9) v -= 9; } s += v; });
  return s % 10 === 0;
}
const chiffres = s => s.replace(/\D/g, '');
const SANS_FRAIS = /^(800|888|877|866|855|844|833)/;
const SITES_GENERIQUES = /^(gmail|hotmail|outlook|yahoo|live|icloud|videotron|bell|facebook|instagram|google|paypal|interac|visa|mastercard|apple)$/;

export function identifiants(texte) {
  const ids = new Set();
  let rang = 0;
  for (const brute of String(texte || '').split(/\n/)) {
    if (!brute.trim()) continue;
    rang++;
    const l = corrigerChiffres(brute);
    const bas = l.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    for (const m of bas.matchAll(/(?<!\d)(\d(?:[ -]?\d){8})\s*-?\s*r[t7i]\s*-?\s*[\do]{2,4}/g)) if (numeroValide(chiffres(m[1]))) ids.add('tps:' + chiffres(m[1]));
    for (const m of bas.matchAll(/\b(?:t\.?p\.?s|g\.?s\.?t|t\.?v\.?h|h\.?s\.?t)\b[^\d\n]{0,14}(\d(?:[ -]?\d){8})(?![\d.,])/g)) if (numeroValide(chiffres(m[1]))) ids.add('tps:' + chiffres(m[1]));
    for (const m of bas.matchAll(/(?<!\d)(1(?:[ -]?\d){9})\s*-?\s*t[qo0]/g)) ids.add('tvq:' + chiffres(m[1]));
    for (const m of bas.matchAll(/\b(?:t\.?v\.?q|q\.?s\.?t)\b[^\d\n]{0,14}(1(?:[ -]?\d){9})(?![\d.,])/g)) ids.add('tvq:' + chiffres(m[1]));
    // Téléphone : dans le haut de la facture ou à côté de « Tél. » (pas les lignes sans frais des sondages)
    if (rang <= 15 || /\b(tel|phone)/.test(bas)) {
      for (const m of bas.matchAll(/(?<![\d-])\(?([2-9]\d{2})\)?[-. ]{1,2}([2-9]\d{2})[-. ]{1,2}(\d{4})(?!\d)/g)) {
        if (!SANS_FRAIS.test(m[1])) ids.add('tel:' + m[1] + m[2] + m[3]);
      }
    }
    for (const m of bas.matchAll(/(?<![@\w.-])(?:https?:\/\/)?(?:www\.)?([a-z0-9-]{3,})\.(com|ca|net|org|quebec)\b/g)) {
      if (!SITES_GENERIQUES.test(m[1])) ids.add('web:' + m[1] + '.' + m[2]);
    }
  }
  return [...ids];
}

/** 1 = identique, 0,7 = un seul chiffre différent (erreur de lecture), 0 = différent. */
function ressemble(a, b) {
  if (a === b) return 1;
  if (a.length !== b.length || a.slice(0, 4) !== b.slice(0, 4) || a.startsWith('web:')) return 0;
  let diff = 0;
  for (let i = 4; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return diff === 1 ? 0.7 : 0;
}

/** Magasin reconnu par ses numéros. À égalité (deux magasins de la même entreprise), le nom lu sur la facture tranche. */
export function commerceParIdentifiants(ids, commerces, reglages, texte = '') {
  if (!ids.length) return null;
  const notes = [];
  for (const c of commerces) {
    const connus = lireRegle(reglages, c.id).ids || [];
    let note = 0;
    for (const k of connus) note += (k.startsWith('web:') ? 2 : 3) * Math.max(0, ...ids.map(i => ressemble(i, k)));
    if (note >= 2) notes.push({ c, note });
  }
  if (!notes.length) return null;
  const max = Math.max(...notes.map(n => n.note));
  const premiers = notes.filter(n => n.note > max - 0.01).map(n => n.c);
  return premiers.length === 1 ? premiers[0] : trouverCommerce(premiers, texte);
}

// ---------------------------------------------------------------- position dans le texte
// lignes = [{ t, x0, y0, x1, y1, mots: [{ t, x0, y0, x1, y1 }] }], positions de 0 à 1 dans la photo.
export function cadre(lignes) {
  const l = lignes.filter(x => (x.t.match(/[a-zà-ÿ0-9]/gi) || []).length >= 3);
  if (!l.length) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  return { x0: Math.min(...l.map(x => x.x0)), y0: Math.min(...l.map(x => x.y0)), x1: Math.max(...l.map(x => x.x1)), y1: Math.max(...l.map(x => x.y1)) };
}
const hauteurDans = (c, y) => Math.round((y - c.y0) / Math.max(0.001, c.y1 - c.y0) * 1000) / 1000;

/** Mots utiles d'un texte (sans chiffres ni symboles), au plus les 4 derniers. */
function mots(txt) {
  const m = simplifier(String(txt).replace(/[\d.,:/$%*#-]{2,}/g, ' ')).split(' ').filter(x => x.length >= 2 && /[a-z]{2}/.test(x));
  const r = m.slice(-4).join(' ');
  return r.length >= 3 ? r : '';
}
/** Mots à côté d'une valeur : sur la même ligne, sinon sur la ligne au-dessus. */
function etiquette(lignes, i) {
  return mots(lignes[i].t) || (i > 0 ? mots(lignes[i - 1].t) : '');
}
/** Les mots retenus se trouvent-ils dans cette ligne (une ou deux lettres mal lues permises) ? */
function contient(ligne, cle) {
  const l = mots(ligne).split(' '), k = cle.split(' ');
  const tolere = cle.length >= 8 ? 2 : cle.length >= 5 ? 1 : 0;
  for (let i = 0; i + k.length <= l.length; i++) if (distance(l.slice(i, i + k.length).join(' '), cle) <= tolere) return true;
  return false;
}
function lignesAvec(lignes, regle) {
  if (!regle || !regle.m) return [];
  const c = cadre(lignes);
  return lignes.map((l, i) => ({ l, i })).filter(({ l }) => contient(l.t, regle.m))
    .filter(({ l }) => !EST_SOUS_TOTAL(l.t) || /sous|subt/.test(regle.m))
    .sort((a, b) => Math.abs(hauteurDans(c, a.l.y0) - regle.y) - Math.abs(hauteurDans(c, b.l.y0) - regle.y));
}

/** Total trouvé grâce à ce que l'utilisateur a montré pour ce magasin, ou null. */
export function totalSelonRegle(lignes, regle) {
  for (const { i } of lignesAvec(lignes, regle)) {
    const ici = montantsDe(lignes[i].t);
    const v = ici.length ? ici[ici.length - 1] : i + 1 < lignes.length && !mots(lignes[i + 1].t) ? montantsDe(lignes[i + 1].t).pop() : null;
    if (v > 0) return v;
  }
  return null;
}
/** Date selon la règle du magasin (ligne et ordre jour / mois), sinon la date la plus probable. */
export function dateSelonRegle(lignes, texte, auj, regle) {
  const cands = analyserDates(texte, auj);
  if (!cands.length) return null;
  if (!regle) return choisirDate(cands);
  const rangs = new Set(lignesAvec(lignes, regle).flatMap(({ i }) => [i, i + 1]));
  const surLigne = cands.filter(c => rangs.has(c.ligne));
  const liste = surLigne.length ? surLigne : cands;
  const ordonnes = regle.o ? liste.filter(c => c.ordre === regle.o) : [];
  return choisirDate(ordonnes.length ? ordonnes : liste);
}
/** Zone à relire (position retenue), seulement si la facture a la même forme que celle où la zone a été encerclée. */
export function zoneSelonRegle(lignes, regle, forme) {
  if (!regle || !regle.z || !regle.r) return null;
  const c = cadre(lignes), l = c.x1 - c.x0, h = c.y1 - c.y0;
  const r = h / Math.max(0.001, l) * forme;
  if (Math.abs(r / regle.r - 1) > 0.08) return null;
  const [x, y, w, hz] = regle.z;
  return { x0: c.x0 + x * l, y0: c.y0 + y * h, x1: c.x0 + (x + w) * l, y1: c.y0 + (y + hz) * h };
}

// ---------------------------------------------------------------- ce que l'app retient
/** Le montant corrigé est-il écrit ailleurs sur la facture ? Retourne la règle à retenir, ou null. */
export function retrouverMontant(lignes, valeur) {
  if (!(valeur > 0)) return null;
  const max = Math.max(0, ...lignes.flatMap(l => montantsDe(l.t)));
  const c = cadre(lignes);
  const note = t => /\b(tota[a-z]*|payer|net|due?|montant|amount|solde|balance)\b/.test(t.m) ? 1 : 0;
  const trouves = lignes.map((l, i) => ({ l, i, m: etiquette(lignes, i) }))
    .filter(({ l, m }) => m && !EST_SOUS_TOTAL(l.t) && !EST_TAXE(l.t) && montantsDe(l.t).some(v => Math.abs(v - valeur) < 0.005));
  // Un simple article n'est pas le total : il faut un mot de total à côté, ou un des gros montants de la facture.
  if (!trouves.some(t => note(t) || valeur >= max * 0.5)) return null;
  trouves.sort((a, b) => note(b) - note(a) || b.i - a.i);
  return { m: trouves[0].m, y: hauteurDans(c, trouves[0].l.y0) };
}
export function retrouverDate(lignes, texte, auj, valeur) {
  const k = analyserDates(texte, auj).find(x => x.s === valeur);
  if (!k) return null;
  const l = lignes[k.ligne];
  return { m: l ? etiquette(lignes, k.ligne) : '', y: l ? hauteurDans(cadre(lignes), l.y0) : 0, ...(k.ordre ? { o: k.ordre } : {}) };
}
/** Règle tirée d'une zone encerclée sur la photo. */
export function regleDeZone(lignes, boite, forme) {
  const c = cadre(lignes), l = Math.max(0.001, c.x1 - c.x0), h = Math.max(0.001, c.y1 - c.y0);
  const milieu = (boite.y0 + boite.y1) / 2;
  let i = lignes.findIndex(x => x.y0 <= milieu && x.y1 >= milieu);
  if (i < 0) { // ligne pas lue : la plus proche, si elle est vraiment à côté
    const proches = lignes.map((x, j) => ({ j, e: Math.abs((x.y0 + x.y1) / 2 - milieu) })).sort((a, b) => a.e - b.e);
    if (proches.length && proches[0].e < 0.02) i = proches[0].j;
  }
  const a3 = v => Math.round(v * 1000) / 1000;
  return { m: i >= 0 ? etiquette(lignes, i) : '', y: a3((milieu - c.y0) / h),
    z: [a3((boite.x0 - c.x0) / l), a3((boite.y0 - c.y0) / h), a3((boite.x1 - boite.x0) / l), a3((boite.y1 - boite.y0) / h)], r: a3(h / l * forme) };
}

/**
 * Règle du magasin après l'enregistrement. ids : numéros lus ; valeurs : { montant, date } enregistrés ;
 * montre : { montant, date } = règles tirées des zones encerclées.
 */
export function apprendre(regle, { lignes, texte, ids, proposes }, valeurs, montre, auj) {
  const r = { ...regle, ids: [...new Set([...(regle.ids || []), ...ids])].slice(-12) };
  // Total
  if (montre.montant) r.t = montre.montant;
  else if (valeurs.montant !== proposes.montant) {
    // Correction : si la lecture normale avait raison, la règle est mauvaise ; sinon retenir la bonne ligne.
    if (Math.abs((analyserTotal(texte).v || 0) - valeurs.montant) < 0.005) delete r.t;
    else { const t = retrouverMontant(lignes, valeurs.montant); if (t) r.t = t; }
  }
  // Date
  if (montre.date) r.d = montre.date;
  else if (valeurs.date !== proposes.date) {
    if (choisirDate(analyserDates(texte, auj)) === valeurs.date) delete r.d;
    else { const d = retrouverDate(lignes, texte, auj, valeurs.date); if (d) r.d = d; }
  }
  return r;
}
