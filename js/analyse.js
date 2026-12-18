// Analyse du texte lu sur une facture : total, date et commerce.
// v19 : tolère les erreurs de lecture courantes (O/0, l/1, S/5…), vérifie le total avec sous-total + taxes
// et le paiement par carte, et reconnaît un commerce connu malgré une ou deux lettres mal lues.
import { trouverCommerce, normaliser, cleGenerale } from './calc.js';

const pad = n => String(n).padStart(2, '0');
const MOIS = { jan: 1, fev: 2, feb: 2, mar: 3, avr: 4, apr: 4, mai: 5, may: 5, jun: 6, juin: 6, jul: 7, juil: 7,
  aou: 8, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const sansAccents = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Corrige les lettres lues à la place de chiffres, seulement collées à des chiffres (« 1O,99 » → « 10,99 »). */
export function corrigerChiffres(ligne) {
  const C = { o: '0', O: '0', D: '0', Q: '0', l: '1', I: '1', '|': '1', S: '5', B: '8', Z: '2' };
  let t = ligne;
  for (let n = 0; n < 2; n++) { // deux passes : « 1OO,OO »
    t = t.replace(/(?<=\d[.,]?)[oODQlI|SBZ]|[oODQlI|SBZ](?=[.,]?\d)/g, (c, pos, s) => {
      // ne pas toucher une lettre au milieu d'un mot (« Sous », « BIO »)
      const av = s[pos - 1] || ' ', ap = s[pos + 1] || ' ';
      if (/[A-Za-zÀ-ÿ]/.test(av) || /[A-Za-zÀ-ÿ]/.test(ap)) return c;
      return C[c];
    });
  }
  // « 12 ,34 » ou « 12, 34 » → « 12,34 »
  return t.replace(/(\d)\s+([.,])\s*(\d{2})(?!\d)/g, '$1$2$3').replace(/(\d)([.,])\s+(\d{2})(?!\d)/g, '$1$2$3');
}

/** Version « lettres » d'une ligne pour reconnaître les mots-clés malgré les chiffres lus à leur place. */
const versLettres = l => l.replace(/0/g, 'o').replace(/[1|!]/g, 'l').replace(/5/g, 's').replace(/4/g, 'a');

// Montants : 12,34 / 12.34 / 1 234,56 / 1,234.56 / -12,34
const RE_MONTANT = /(?<![\d.,])(-?)(\d{1,3}(?:[ ,.]\d{3})*|\d+)[.,](\d{2})(?![\d%])/g;

export function montantsDe(ligne) {
  const res = [];
  const l = corrigerChiffres(ligne);
  if (/\d{3}[-. ]\d{3}[-. ]\d{4}/.test(l)) return res; // numéro de téléphone
  for (const m of l.matchAll(RE_MONTANT)) {
    const v = Number(m[2].replace(/[ ,.]/g, '') + '.' + m[3]);
    if (!isNaN(v) && v > 0 && v < 100000) res.push(m[1] ? -v : v);
  }
  return res;
}

// Mots-clés (ligne en minuscules, sans accents, chiffres ressemblants remplacés par des lettres)
const RE_TOTAL = /\b(totale?|tota[il]|grand total|montant|a payer|amount due|net a payer|balance|solde)\b/;
const RE_TOTAL_FORT = /\b(totale?|tota[il]|a payer|amount due|net a payer)\b/;
const RE_PAIEMENT = /\b(visa|master ?card|mc|debit|interac|amex|paiement|paye|approuve|approved|carte|comptant|cash)\b/;
const RE_SOUS_TOTAL = /(sous[- ]?tot|subtot|\bs[- ]?total|s\/tot)/;
const RE_TAXE = /\b(tps|tvq|gst|qst|hst|pst|tvh|taxes?|tax)\b/;
const RE_EXCLUS = /(rabais|economi|epargne|escompte|monnaie|\bchange\b|remis|points|\brecu\b|\barticles?\b|\bitems?\b|\bqte\b|quantite|\/kg|\/lb|@)/;

const enLettres = l => versLettres(sansAccents(l.toLowerCase()));
export const EST_SOUS_TOTAL = l => RE_SOUS_TOTAL.test(enLettres(l));
export const EST_TAXE = l => RE_TAXE.test(enLettres(l)) && !RE_TOTAL_FORT.test(enLettres(l));
/** Lignes où le total devrait être écrit (pour les relire en plus gros), la plus probable d'abord. */
export const lignesTotal = lignes => lignes.map((l, i) => ({ l: enLettres(l), i }))
  .filter(({ l }) => RE_TOTAL.test(l) && !RE_SOUS_TOTAL.test(l) && !RE_EXCLUS.test(l)).map(x => x.i).reverse();

/** Retourne le total le plus probable (ou null). */
export const trouverTotal = texte => analyserTotal(texte).v;

/**
 * Total le plus probable, et s'il est confirmé par autre chose sur la facture (sous-total + taxes, ou paiement).
 * v0.8.0 : aussi sousTotal (avant taxes, ou null) et pourboire (s'il est écrit et déjà compris dans v).
 */
export function analyserTotal(texte) {
  const brutes = texte.split(/\n/);
  const lignes = brutes.map(l => versLettres(sansAccents(l.toLowerCase())));
  const n = lignes.length;
  const montants = brutes.map(montantsDe);
  const dernier = i => { const m = montants[i]; return m && m.length ? m[m.length - 1] : null; };
  // montant de la ligne, sinon de la ligne suivante si elle ne contient presque que des chiffres
  const valeur = i => (dernier(i) !== null ? dernier(i) : (i + 1 < n && !/[a-z]{3}/.test(lignes[i + 1]) ? dernier(i + 1) : null));

  // Sous-total et taxes, pour vérifier le total
  let sousTotal = null, taxes = 0;
  lignes.forEach((l, i) => {
    if (RE_SOUS_TOTAL.test(l)) { const v = valeur(i); if (v > 0) sousTotal = v; }
    else if (RE_TAXE.test(l) && !RE_TOTAL_FORT.test(l)) { const v = valeur(i); if (v > 0 && v < 1000) taxes += v; }
  });
  const attendu = sousTotal !== null ? Math.round((sousTotal + taxes) * 100) / 100 : null;

  // Montants des lignes de paiement (carte, comptant…)
  const payes = [];
  lignes.forEach((l, i) => { if (RE_PAIEMENT.test(l) && !RE_EXCLUS.test(l)) { const v = valeur(i); if (v > 0) payes.push(v); } });

  const egal = (a, b) => Math.abs(a - b) <= 0.02;
  const totaux = []; // montants des lignes « total », pour les comparer aux paiements
  const res = v => ({ v, sur: v > 0 && ((attendu !== null && taxes > 0 && egal(v, attendu)) || (totaux.some(x => egal(x, v)) && payes.some(x => egal(x, v)))) });
  const candidats = [];
  lignes.forEach((l, i) => {
    if (RE_SOUS_TOTAL.test(l) || RE_EXCLUS.test(l)) return;
    const fort = RE_TOTAL_FORT.test(l), total = fort || RE_TOTAL.test(l), paie = RE_PAIEMENT.test(l);
    if (!total && !paie) return;
    if (RE_TAXE.test(l) && !fort) return;
    const v = valeur(i);
    if (!(v > 0)) return;
    if (total && !paie) totaux.push(v);
    let score = fort ? 4 : total ? 2 : 1;
    if (attendu !== null && Math.abs(v - attendu) <= 0.02) score += 5;
    if (!paie && payes.some(p => Math.abs(p - v) <= 0.01)) score += 2;
    score += (i / Math.max(1, n)) * 0.9; // plus bas sur la facture = plus probable
    candidats.push({ v, score });
  });
  // Le mot « TOTAL » n'a pas été lu, mais sous-total + taxes donne un montant écrit sur la facture
  if (attendu > 0 && !candidats.some(c => Math.abs(c.v - attendu) <= 0.02)
    && montants.some(ms => ms.some(v => Math.abs(v - attendu) <= 0.02))) candidats.push({ v: attendu, score: 3.5 });
  if (candidats.length) {
    candidats.sort((a, b) => b.score - a.score || b.v - a.v);
    let v = candidats[0].v;
    // Pourboire (restaurant) : la dépense réelle est le total + pourboire, s'il est écrit sur la facture
    const iPourboire = lignes.findIndex(l => /\b(pourboire|tip|gratuite|gratuity)\b/.test(l));
    if (iPourboire >= 0) {
      const avec = Math.round((v + (valeur(iPourboire) || 0)) * 100) / 100;
      if (avec > v && montants.some(ms => ms.some(x => Math.abs(x - avec) <= 0.01))) return { v: avec, sur: payes.some(x => egal(x, avec)), pourboire: Math.round((avec - v) * 100) / 100, sousTotal };
    }
    return { ...res(v), sousTotal };
  }
  if (payes.length) return { ...res(Math.max(...payes)), sousTotal };
  if (attendu > 0) return { v: attendu, sur: false, sousTotal };
  // À défaut : le plus grand montant de la facture
  const tous = montants.flat().filter(v => v > 0);
  return { v: tous.length ? Math.max(...tous) : null, sur: false, sousTotal };
}

function dateValide(a, m, j, auj, joursMax = 120) {
  if (a < 100) a += 2000;
  if (m < 1 || m > 12 || j < 1 || j > 31) return null;
  const d = new Date(a, m - 1, j);
  if (d.getMonth() !== m - 1) return null;
  const ecart = (auj - d) / 86400000;
  if (ecart < -2 || ecart > joursMax) return null; // facture : dans les 4 derniers mois
  return { s: `${a}-${pad(m)}-${pad(j)}`, ecart };
}

export const trouverDate = (texte, auj = new Date()) => choisirDate(analyserDates(texte, auj));
/** La date la plus proche d'aujourd'hui. */
export function choisirDate(candidats) {
  if (!candidats.length) return null;
  return [...candidats].sort((a, b) => Math.abs(a.ecart) - Math.abs(b.ecart))[0].s;
}
/** Toutes les dates possibles : [{ s: 'AAAA-MM-JJ', ecart, ligne, ordre }] ; ordre = 'jma' | 'mja' | 'amj' pour les dates ambiguës. */
export function analyserDates(texte, auj = new Date(), joursMax = 120) {
  const t = sansAccents(texte.split(/\n/).map(corrigerChiffres).join('\n').toLowerCase())
    .replace(/(\d)[ \t]*([-/])[ \t]*(?=\d)/g, '$1$2');           // « 2026 - 11 - 27 » → « 2026-11-27 »
  const candidats = [];
  const ajouter = (d, m, ordre = '') => { if (d) candidats.push({ ...d, ordre, ligne: t.slice(0, m.index).split('\n').length - 1 }); };
  // AAAA-MM-JJ ou AAAA/MM/JJ
  for (const m of t.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) ajouter(dateValide(+m[1], +m[2], +m[3], auj, joursMax), m);
  // AAAAMMJJ (terminaux de paiement)
  for (const m of t.matchAll(/\b(20\d{2})(\d{2})(\d{2})\b/g)) ajouter(dateValide(+m[1], +m[2], +m[3], auj, joursMax), m);
  // JJ/MM/AAAA, MM/JJ/AAAA, JJ/MM/AA, AA/MM/JJ, MM/JJ/AA
  for (const m of t.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/g)) {
    const [x, y, z] = [+m[1], +m[2], +m[3]];
    ajouter(dateValide(z, y, x, auj, joursMax), m, 'jma');      // JJ/MM/AA(AA) — le plus courant au Québec
    ajouter(dateValide(z, x, y, auj, joursMax), m, 'mja');      // MM/JJ/AA(AA) — terminaux américains
    if (m[3].length === 2) ajouter(dateValide(x, y, z, auj, joursMax), m, 'amj'); // AA/MM/JJ
  }
  // 12 dec 2026 / dec 12, 2026 / 12 decembre 2026
  for (const m of t.matchAll(/\b(\d{1,2})\s*(janv?|fevr?|feb|mars?|avr|apr|mai|may|juin|jun|juil|jul|aout?|aug|sept?|oct|nov|dec)[a-z]*\.?\s*(20\d{2}|\d{2})\b/g)) {
    ajouter(dateValide(+m[3], MOIS[m[2].slice(0, 4)] || MOIS[m[2].slice(0, 3)], +m[1], auj, joursMax), m);
  }
  for (const m of t.matchAll(/\b(jan|feb|fev|mar|apr|avr|may|mai|jun|juin|jul|juil|aug|aou|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2}),?\s*(20\d{2})\b/g)) {
    ajouter(dateValide(+m[3], MOIS[m[1].slice(0, 4)] || MOIS[m[1].slice(0, 3)], +m[2], auj, joursMax), m);
  }
  return candidats;
}

/** Distance d'édition (nombre de lettres à changer, ajouter ou retirer). */
export function distance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prec = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] === b[j - 1] ? 0 : 1));
      prec = tmp;
    }
  }
  return d[b.length];
}

export const simplifier = s => normaliser(versLettres(String(s || ''))).replace(/[^a-z0-9&]+/g, ' ').trim();

/** Commerce connu malgré des lettres mal lues, cherché dans les 10 premières lignes. */
export function commerceApproche(texte, commerces) {
  const lignes = texte.split(/\n/).map(simplifier).filter(Boolean).slice(0, 10);
  let meilleur = null, meilleurScore = Infinity;
  for (const c of commerces) {
    const cles = new Set([c.nom, ...String(c.motsCles || '').split('|')].map(simplifier).filter(k => k.length >= 4 && !cleGenerale(k)));
    for (const k of cles) {
      const tolere = k.length >= 8 ? 2 : 1;
      const nb = k.split(' ').length;
      for (const l of lignes) {
        const mots = l.split(' ');
        for (let i = 0; i + nb <= mots.length; i++) {
          const morceau = mots.slice(i, i + nb).join(' ');
          if (Math.abs(morceau.length - k.length) > tolere) continue;
          const dist = distance(morceau, k);
          if (dist <= tolere && dist / k.length < meilleurScore) { meilleur = c; meilleurScore = dist / k.length; }
        }
      }
    }
  }
  return meilleur;
}

const RE_ADRESSE = /\d.*\b(boul|blvd|boulevard|rue|avenue|ave?|chemin|ch|street|st|road|rd|route|rang|montee|place|suite|local)\b|\b(tel|telephone|phone)\b.*\d|\b(tps|tvq|gst|qst)\b/;
/** Première ligne « lisible » en haut de la facture (nom probable du commerce). sansAdresse : sauter adresse, téléphone et taxes. */
export function ligneEnTete(texte, sansAdresse = false) {
  const lignes = texte.split(/\n/).map(l => l.trim()).filter(Boolean).slice(0, 6);
  for (const l of lignes) {
    if (sansAdresse && RE_ADRESSE.test(sansAccents(l.toLowerCase()))) return ''; // le nom est toujours au-dessus de l'adresse
    const lettres = (l.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    if (lettres >= 3 && lettres / l.length > 0.6 && !/^(bienvenue|welcome|merci|thank|facture|invoice|recu|reçu|receipt|copie)/i.test(l)) {
      return l.replace(/[^\wÀ-ÿ&'\- ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    }
  }
  return '';
}

/** Commerce déjà dans la liste, reconnu par son nom (exact ou presque), ou null. */
export const commerceConnu = (texte, commerces) => trouverCommerce(commerces, texte) || commerceApproche(texte, commerces);
export function trouverNomCommerce(texte, commerces) {
  const connu = commerceConnu(texte, commerces);
  return connu ? connu.nom : ligneEnTete(texte);
}

export function analyserFacture(texte, commerces, auj = new Date()) {
  return {
    montant: trouverTotal(texte),
    date: trouverDate(texte, auj),
    commerce: trouverNomCommerce(texte, commerces),
    enTete: ligneEnTete(texte) // ce qui a été lu en haut : retenu si l'utilisateur corrige le commerce
  };
}
