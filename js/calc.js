// Calculs du budget : occurrences des revenus récurrents et des dépenses fixes, totaux par mois.

// ---------- dates (toujours en texte AAAA-MM-JJ, heure locale)
export const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const ym = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const aujourdhui = () => ymd(new Date());
export const moisCourant = () => ym(new Date());
export function versDate(s) { const [a, m, j] = s.split('-').map(Number); return new Date(a, m - 1, j || 1); }
export function finDuMois(moisTxt) { const d = versDate(moisTxt + '-01'); return new Date(d.getFullYear(), d.getMonth() + 1, 0); }
export function decalerMois(moisTxt, n) { const d = versDate(moisTxt + '-01'); d.setMonth(d.getMonth() + n); return ym(d); }

const NOMS_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
  'septembre', 'octobre', 'novembre', 'décembre'];
export const nomMois = moisTxt => { const [a, m] = moisTxt.split('-').map(Number); return `${NOMS_MOIS[m - 1]} ${a}`; };
export const nomMoisCourt = moisTxt => NOMS_MOIS[Number(moisTxt.slice(5, 7)) - 1];

const fmt = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'CAD' });
export const argent = n => fmt.format(Math.round((n || 0) * 100) / 100);
export const arrondi = n => Math.round((n || 0) * 100) / 100;

// ---------- revenus récurrents
export function historiqueDe(rev) {
  let h = rev.historique;
  if (typeof h === 'string') { try { h = JSON.parse(h); } catch { h = null; } }
  return Array.isArray(h) ? [...h].sort((a, b) => a.du.localeCompare(b.du)) : [];
}

export function montantA(rev, date) {
  const h = historiqueDe(rev);
  if (!h.length) return Number(rev.montant) || 0;
  let m = h[0].montant;
  for (const e of h) if (e.du <= date) m = e.montant;
  return Number(m) || 0;
}

export const periodique = freq => freq === 'hebdo' || freq === '2sem';

/** Dates de versement d'un revenu récurrent dans un mois donné (même calcul que les dépenses fixes, v2.00). */
export function datesRevenu(rev, moisTxt) {
  if (rev.actif === false) return [];
  if (!rev.dateReference && !(rev.frequence === 'versements' && datesChoisies(rev).length)) return [];
  return datesFixe(rev, moisTxt);
}

// ---------- dépenses fixes
// frequence : hebdo | 2sem | mensuel | 2mois | annuel | versements | perso:<X>:<unité>
//   (perso = « Tous les X jours / semaines / mois / années »).
// dateReference : date du premier paiement (AAAA-MM-JJ). Anciennes données : vide ou un jour « 24 ».
// moisPaiement (versements) : mois « 1,3,5 » OU dates précises « 2026-11-24,2027-01-15 ».
export const FREQUENCES_FIXES = {
  hebdo: 'Chaque semaine', '2sem': 'Aux 2 semaines',
  mensuel: 'Chaque mois', '2mois': 'Aux 2 mois', annuel: 'Une fois par année',
  versements: 'En versements (mois ou dates choisis)', perso: 'Tous les X… (personnalisé)'
};
// [singulier (« Chaque … »), pluriel (« Tous les X … »), nom dans la liste]
export const UNITES = { jours: ['jour', 'jours', 'Jours'], semaines: ['semaine', 'semaines', 'Semaines'], mois: ['mois', 'mois', 'Mois'], annees: ['année', 'ans', 'Années'] };

/** { n, unite } d'une fréquence (null pour « versements »). */
export function intervalle(frequence) {
  const f = String(frequence || '');
  if (f.startsWith('perso:')) {
    const [, n, unite] = f.split(':');
    return { n: Math.max(1, parseInt(n, 10) || 1), unite: UNITES[unite] ? unite : 'mois' };
  }
  return { hebdo: { n: 1, unite: 'semaines' }, '2sem': { n: 2, unite: 'semaines' }, mensuel: { n: 1, unite: 'mois' },
    '2mois': { n: 2, unite: 'mois' }, annuel: { n: 1, unite: 'annees' } }[f] || null;
}

/** Texte de la fréquence, ex. « Tous les 3 mois ». */
export function libelleFrequence(frequence) {
  if (!String(frequence || '').startsWith('perso:')) return FREQUENCES_FIXES[frequence] || '';
  const { n, unite } = intervalle(frequence);
  if (n === 1) return `Chaque ${UNITES[unite][0]}`;
  return unite === 'semaines' ? `Toutes les ${n} semaines` : `Tous les ${n} ${UNITES[unite][1]}`;
}

const dateComplete = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').trim());
/** Date du premier paiement, ou null (anciennes données). */
export const premierPaiement = f => dateComplete(f.dateReference) ? String(f.dateReference).trim() : null;

/** Dates précises choisies (versements), triées. */
export function datesChoisies(f) {
  return String(f.moisPaiement || '').split(/[,; ]+/).map(s => s.trim()).filter(dateComplete).sort();
}

export function moisDuFixe(f) {
  return String(f.moisPaiement || '').split(/[,; ]+/).filter(s => /^\d{1,2}$/.test(s)).map(Number).filter(n => n >= 1 && n <= 12);
}

/** Ancien format : jour du paiement « 24 » (vide = le 1er). */
export function jourPaiement(f) {
  const p = premierPaiement(f);
  if (p) return Number(p.slice(8, 10));
  const v = String(f.dateReference ?? '').trim();
  const n = /^\d{1,2}$/.test(v) ? Number(v) : 1;
  return n >= 1 && n <= 31 ? n : 1;
}

const jourDansMois = (moisTxt, jour) => `${moisTxt}-${pad(Math.min(jour, finDuMois(moisTxt).getDate()))}`;
const indexMois = moisTxt => Number(moisTxt.slice(0, 4)) * 12 + Number(moisTxt.slice(5, 7)) - 1;

// ---------- jours fériés (congés bancaires du Québec) et jour ouvrable
export const FERIES_AUTO = {
  an: 'Jour de l\'An', vendrediSaint: 'Vendredi saint', lundiPaques: 'Lundi de Pâques', patriotes: 'Journée nationale des patriotes',
  stJean: 'Fête nationale (24 juin)', canada: 'Fête du Canada (1er juillet)', travail: 'Fête du Travail',
  actionGrace: 'Action de grâce', noel: 'Noël', lendemainNoel: 'Lendemain de Noël'
};
// Réglage partagé « joursFeries » : { off: [clés désactivées], ajouts: [{ id, nom, date, annuel }] }
let configFeries = { off: [], ajouts: [] };
const cacheFeries = new Map();
export function configurerFeries(texte) {
  let c = {};
  try { c = JSON.parse(texte || '{}') || {}; } catch { c = {}; }
  configFeries = { off: Array.isArray(c.off) ? c.off : [], ajouts: Array.isArray(c.ajouts) ? c.ajouts : [] };
  cacheFeries.clear();
}
function paques(a) { // calcul grégorien anonyme
  const b = a % 19, c = Math.floor(a / 100), d = a % 100, e = Math.floor(c / 4), f = c % 4, g = Math.floor((c + 8) / 25);
  const hh = (19 * b + c - e - Math.floor((c - g + 1) / 3) + 15) % 30, i = Math.floor(d / 4), k = d % 4;
  const l = (32 + 2 * f + 2 * i - hh - k) % 7, m = Math.floor((b + 11 * hh + 22 * l) / 451);
  const mois = Math.floor((hh + l - 7 * m + 114) / 31), jour = ((hh + l - 7 * m + 114) % 31) + 1;
  return new Date(a, mois - 1, jour);
}
const plusJours = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const nemeLundi = (a, mois, n) => { const d = new Date(a, mois - 1, 1); while (d.getDay() !== 1) d.setDate(d.getDate() + 1); return plusJours(d, 7 * (n - 1)); };
const finDeSemaine = d => d.getDay() === 0 || d.getDay() === 6;
/**
 * Jours fériés d'une année : [{ cle, nom, date, observe, auto, actif }].
 * Un jour férié à date fixe (ou ajouté « chaque année ») qui tombe la fin de semaine est congé le jour ouvrable suivant (observe).
 */
export function joursFeries(a) {
  const p = paques(a);
  const patriotes = new Date(a, 4, 24); while (patriotes.getDay() !== 1) patriotes.setDate(patriotes.getDate() - 1);
  const liste = [
    ['an', new Date(a, 0, 1), true], ['vendrediSaint', plusJours(p, -2)], ['lundiPaques', plusJours(p, 1)], ['patriotes', patriotes],
    ['stJean', new Date(a, 5, 24), true], ['canada', new Date(a, 6, 1), true], ['travail', nemeLundi(a, 9, 1)],
    ['actionGrace', nemeLundi(a, 10, 2)], ['noel', new Date(a, 11, 25), true], ['lendemainNoel', new Date(a, 11, 26), true]
  ].map(([cle, d, fixe]) => ({ cle, nom: FERIES_AUTO[cle], d, fixe: !!fixe, auto: true, actif: !configFeries.off.includes(cle) }));
  for (const x of configFeries.ajouts) {
    if (!dateComplete(x.date)) continue;
    const date = x.annuel ? `${a}${String(x.date).slice(4)}` : String(x.date);
    if (!date.startsWith(a + '-')) continue;
    liste.push({ cle: x.id, nom: x.nom || 'Jour férié', d: versDate(date), fixe: !!x.annuel, auto: false, actif: true });
  }
  liste.sort((x, y) => x.d - y.d);
  const pris = new Set();
  for (const x of liste) {
    let d = new Date(x.d);
    if (x.fixe) while (finDeSemaine(d) || pris.has(ymd(d))) d = plusJours(d, 1);
    x.date = ymd(x.d); x.observe = ymd(d);
    if (x.actif) pris.add(x.observe);
    delete x.d; delete x.fixe;
  }
  return liste;
}
function feriesDe(a) {
  if (!cacheFeries.has(a)) cacheFeries.set(a, new Set(joursFeries(a).filter(x => x.actif).map(x => x.observe)));
  return cacheFeries.get(a);
}
/** Jour ouvrable à partir d'une date (sens 1 : suivant, -1 : précédent), en sautant fins de semaine et jours fériés. */
export function jourOuvrable(s, sens = 1) {
  let d = versDate(s);
  while (finDeSemaine(d) || feriesDe(d.getFullYear()).has(ymd(d))) d = plusJours(d, sens);
  return ymd(d);
}
/** Report au jour ouvrable : 'suivant', 'precedent' ou '' (aucun). Ancien format : vrai = suivant. */
export function modeOuvrable(f) {
  const v = f.jourOuvrable;
  if (v === true) return 'suivant';
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === 'suivant' ? 'suivant' : s === 'precedent' ? 'precedent' : '';
}
export const reporteOuvrable = f => modeOuvrable(f) !== '';
export const MODES_OUVRABLE = { '': 'Aucun report', suivant: '↪ Jour ouvrable suivant', precedent: '↩ Jour ouvrable précédent' };
export const marqueOuvrable = f => ({ suivant: ' ↪', precedent: ' ↩' })[modeOuvrable(f)] || '';

/**
 * Dates de paiement d'une dépense fixe dans un mois. Rien avant la date du premier paiement.
 * Avec le report au jour ouvrable (suivant ou précédent) : un paiement identifié par mois (mensuel…) reste dans son mois
 * (report dans l'autre sens s'il en sortirait) ; un paiement par date (hebdo…) peut changer de mois.
 */
export function datesFixe(f, moisTxt) {
  const mode = modeOuvrable(f);
  if (!mode) return datesFixeBrut(f, moisTxt);
  const sens = mode === 'precedent' ? -1 : 1;
  const dans = d => d.startsWith(moisTxt + '-');
  if (!parDate(f)) return datesFixeBrut(f, moisTxt).map(d => { const s = jourOuvrable(d, sens); return dans(s) ? s : jourOuvrable(d, -sens); });
  const dates = [-1, 0, 1].flatMap(k => datesFixeBrut(f, decalerMois(moisTxt, k))).map(d => jourOuvrable(d, sens));
  return [...new Set(dates)].filter(dans).sort();
}

function datesFixeBrut(f, moisTxt) {
  if (f.actif === false) return [];
  const premier = premierPaiement(f);
  if (premier && moisTxt < premier.slice(0, 7)) return [];

  if (f.frequence === 'versements') {
    const dates = datesChoisies(f);
    if (dates.length) return dates.filter(d => d.startsWith(moisTxt + '-'));
    if (!moisDuFixe(f).includes(Number(moisTxt.slice(5, 7)))) return [];
    const d = jourDansMois(moisTxt, jourPaiement(f));
    return premier && d < premier ? [] : [d];
  }

  const iv = intervalle(f.frequence);
  if (!iv) return [];
  if (iv.unite === 'jours' || iv.unite === 'semaines') {
    if (!premier) return []; // une date de départ est nécessaire
    const pas = iv.n * (iv.unite === 'semaines' ? 7 : 1);
    const debut = versDate(moisTxt + '-01');
    const fin = finDuMois(moisTxt);
    const d = versDate(premier);
    if (d > fin) return [];
    if (d < debut) d.setDate(d.getDate() + Math.ceil(Math.round((debut - d) / 86400000) / pas) * pas);
    const dates = [];
    while (d <= fin) { dates.push(ymd(d)); d.setDate(d.getDate() + pas); }
    return dates;
  }

  // Mois ou années
  const pasMois = iv.n * (iv.unite === 'annees' ? 12 : 1);
  if (!premier) {
    // Anciennes données sans date de départ : mois cochés (aux 2 mois, annuel) ou tous les mois.
    if (f.frequence === 'mensuel') return [jourDansMois(moisTxt, jourPaiement(f))];
    return moisDuFixe(f).includes(Number(moisTxt.slice(5, 7))) ? [jourDansMois(moisTxt, jourPaiement(f))] : [];
  }
  const ecart = indexMois(moisTxt) - indexMois(premier.slice(0, 7));
  return ecart >= 0 && ecart % pasMois === 0 ? [jourDansMois(moisTxt, Number(premier.slice(8, 10)))] : [];
}

export function fixeDansLeMois(f, moisTxt) { return datesFixe(f, moisTxt).length > 0; }

/** Paiements identifiés par date (plusieurs possibles dans un mois) plutôt que par mois. */
export const parDate = f => {
  const iv = intervalle(f.frequence);
  return (iv && (iv.unite === 'jours' || iv.unite === 'semaines')) || (f.frequence === 'versements' && datesChoisies(f).length > 0)
    || String(f.frequence || '').startsWith('perso:');
};

/** Id de l'occurrence d'une dépense fixe : par mois (mensuel, 2 mois, annuel, mois choisis) ou par date. */
export const idFixe = (f, date) => parDate(f) ? `fixe-${f.id}-${date}` : `fixe-${f.id}-${date.slice(0, 7)}`;

/**
 * Montant d'une dépense fixe à une date, selon son historique.
 * Pour les paiements identifiés par mois, le changement compte pour tout le mois où il commence.
 */
export function montantFixe(f, date) {
  return montantA(f, parDate(f) ? date : date.slice(0, 7) + '-31');
}

// ---------- occurrences prévues (virtuelles tant qu'elles ne sont pas dans Transactions)
export function occurrences(donnees, moisTxt) {
  const occ = [];
  if (moisTxt < donnees.debut) return occ;
  for (const rev of donnees.revenus) {
    for (const date of datesRevenu(rev, moisTxt)) {
      occ.push({
        id: `rev-${rev.id}-${date}`, factureId: `rev-${rev.id}-${date}`, date, mois: moisTxt,
        type: 'revenu', categorie: rev.categorie || 'Salaire', sousCategorie: rev.sousCategorie || 'Paie',
        commerce: rev.nom, montant: montantA(rev, date), source: rev.frequence === 'hebdo' || rev.frequence === '2sem' ? 'paie' : 'revenu-recurrent',
        refId: rev.id, statut: 'prevu', saisiPar: rev.personne || '', note: ''
      });
    }
  }
  for (const f of donnees.fixes) {
    for (const date of datesFixe(f, moisTxt)) {
      const id = idFixe(f, date);
      occ.push({
        id, factureId: id, date, mois: moisTxt,
        type: 'depense', categorie: f.categorie, sousCategorie: f.sousCategorie, commerce: f.nom,
        montant: montantFixe(f, date), source: 'fixe', refId: f.id, statut: 'prevu', saisiPar: '', note: ''
      });
    }
  }
  for (const o of donnees.interets || []) if (o.mois === moisTxt) occ.push({ ...o }); // intérêts d'une marge de crédit, le 1er
  return occ;
}

// ---------- épicerie estimée
/** Dépense réelle d'épicerie (sous-catégorie « Épicerie », hors dépenses fixes). */
export const estEpicerie = t => t.type === 'depense' && t.source !== 'fixe' && normaliser(t.sousCategorie) === 'epicerie';

/** Montant de base de l'épicerie pour un mois entier (0 si non défini). */
export function epicerieDuMois(epicerie, moisTxt) {
  const montant = Number(epicerie && epicerie.montant) || 0;
  if (montant <= 0) return 0;
  if (epicerie.frequence === 'mois') return montant;
  return montant / 7 * finDuMois(moisTxt).getDate(); // par semaine → par jour × jours du mois
}

/**
 * Épicerie encore à venir dans un mois : seulement les jours pas encore passés.
 * Mois passé : 0 (seul le réel compte). Mois en cours : jours après aujourd'hui. Mois futur : tout le mois.
 */
export function epicerieAVenir(epicerie, moisTxt, jour = aujourdhui()) {
  const base = epicerieDuMois(epicerie, moisTxt);
  if (!base) return 0;
  const courant = jour.slice(0, 7);
  if (moisTxt < courant) return 0;
  if (moisTxt > courant) return base;
  const jours = finDuMois(moisTxt).getDate();
  return base / jours * (jours - Number(jour.slice(8, 10)));
}

/**
 * Totaux d'un mois.
 * donnees = { transactions (toutes, y compris supprimées), revenus, fixes, debut, epicerie: { montant, frequence } }
 * restant = revenus − dépenses − épicerie encore à venir (estimée).
 */
export function calculerMois(donnees, moisTxt) {
  const tousIds = new Set(donnees.transactions.map(t => t.id));
  const reelles = donnees.transactions.filter(t => !t.supprime && t.mois === moisTxt);
  const virtuelles = occurrences(donnees, moisTxt).filter(o => !tousIds.has(o.id));
  const lignes = reelles.concat(virtuelles);

  let revenus = 0, fixes = 0, variables = 0, epicerieReel = 0;
  const parCat = {};
  for (const t of lignes) {
    const m = Number(t.montant) || 0;
    if (t.type === 'revenu') { revenus += m; continue; }
    if (t.source === 'fixe') fixes += m; else variables += m;
    if (estEpicerie(t)) epicerieReel += m;
    parCat[t.categorie] = (parCat[t.categorie] || 0) + m;
  }
  const depenses = fixes + variables;
  const aVenir = moisTxt >= donnees.debut ? epicerieAVenir(donnees.epicerie, moisTxt) : 0;
  return {
    mois: moisTxt, revenus: arrondi(revenus), fixes: arrondi(fixes), variables: arrondi(variables),
    depenses: arrondi(depenses), restant: arrondi(revenus - depenses - aVenir),
    epicerie: { reel: arrondi(epicerieReel), aVenir: arrondi(aVenir), base: arrondi(epicerieDuMois(donnees.epicerie, moisTxt)) },
    parCategorie: Object.entries(parCat).map(([categorie, total]) => ({ categorie, total: arrondi(total) }))
      .sort((a, b) => b.total - a.total),
    lignes
  };
}

/** Cumul depuis janvier (jusqu'au mois courant inclus) et projection jusqu'en décembre. */
export function calculerAnnee(donnees, annee, moisRef = moisCourant()) {
  const mois = [];
  for (let m = 1; m <= 12; m++) {
    const mt = `${annee}-${pad(m)}`;
    const actif = mt >= donnees.debut;
    mois.push({ ...calculerMois(donnees, mt), actif });
  }
  const actifs = mois.filter(m => m.actif);
  const cumul = actifs.filter(m => m.mois <= moisRef).reduce((s, m) => s + m.restant, 0);
  const projection = actifs.reduce((s, m) => s + m.restant, 0);
  return { mois, cumul: arrondi(cumul), projection: arrondi(projection) };
}

/** Occurrences à créer dans Transactions (mois du début du suivi jusqu'au mois courant). */
export function occurrencesAMaterialiser(donnees) {
  const tousIds = new Set(donnees.transactions.map(t => t.id));
  const res = [];
  const fin = moisCourant();
  let m = donnees.debut;
  let garde = 0;
  while (m <= fin && garde++ < 36) {
    for (const o of occurrences(donnees, m)) if (!tousIds.has(o.id)) res.push(o);
    m = decalerMois(m, 1);
  }
  return res;
}

// ---------- montant modifié après enregistrement (marqueur mauve)
/** Suite des totaux d'une facture : [origine, ..., actuel]. Vide si jamais modifié. */
export function historiqueMontantDe(t) {
  let v = t && t.historiqueMontant;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  return Array.isArray(v) ? v.map(Number).filter(n => !isNaN(n)) : [];
}
export const montantModifie = t => t && t.type === 'depense' && t.source !== 'fixe' && historiqueMontantDe(t).length >= 2;

// ---------- texte : normaliser pour la reconnaissance des commerces
export const normaliser = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();

/** Trouve le commerce connu correspondant à un nom ou à un texte (OCR). */
// v2.19 (repris de l'app Android 0.6.1) : mots qu'on trouve sur toutes les factures ; une clé faite seulement de ces mots (ex. « sous total ») ne désigne aucun magasin.
const MOTS_GENERAUX = new Set(('total sous soustotal st grand tps tvq gst qst hst tax taxe taxes tx visa mastercard mc amex debit credit '
  + 'interac carte card merci thank thanks you nombre nb nbre d de du des la le les article articles items item facture recu receipt '
  + 'caisse caissier caissiere transaction trans client montant achat achats approuve approved date heure time tel telephone '
  + 'rabais economies economie solde change comptant cash paiement paye payer pay remise pourboire tip net a au et votre vos your '
  + 'numero no www com magasin store').split(' '));
/** Vrai si la clé (déjà normalisée) n'est faite que de mots généraux de facture, de chiffres ou de signes. */
export function cleGenerale(k) {
  const mots = String(k || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return !mots.length || mots.every(m => MOTS_GENERAUX.has(m) || /^\d+$/.test(m) || m.length < 2);
}

export function trouverCommerce(commerces, texte) {
  const t = normaliser(texte);
  if (!t) return null;
  let meilleur = null, score = 0;
  for (const c of commerces) {
    const cles = [normaliser(c.nom), ...String(c.motsCles || '').split('|').map(normaliser)].filter(k => k && !cleGenerale(k));
    for (const k of cles) {
      const re = new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
      if (re.test(t) && k.length > score) { meilleur = c; score = k.length; }
    }
  }
  return meilleur;
}
