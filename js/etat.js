// Données chargées en mémoire et opérations métier (sauvegarde, apprentissage, matérialisation).
import { tous, sauver, ecrireBrut, getMeta, uuid } from './db.js';
import { categoriesDeDepart, categoriesAjoutees, commercesDeDepart, EPOQUE, ICONES } from './defaults.js';
import { moisCourant, occurrencesAMaterialiser, normaliser, cleGenerale, trouverCommerce, montantA, datesRevenu, datesFixe, idFixe, montantFixe, premierPaiement, aujourdhui, decalerMois, configurerFeries } from './calc.js';
import { synchroniserBientot } from './sync.js';
import { apprendre, lireRegle, idRegle } from './lecture.js';

export const E = {
  transactions: [], categories: [], commerces: [], fixes: [], revenus: [], reglages: {}, prets: [],
  moi: '', debut: moisCourant(), econVisible: false
};

export async function charger() {
  const [transactions, categories, commerces, fixes, revenus, reglages, prets] = await Promise.all([
    tous('Transactions', true), tous('Categories'), tous('Commerces'), tous('DepensesFixes'),
    tous('Revenus'), tous('Reglages'), tous('Prets')
  ]);
  E.prets = prets;
  E.econVisible = !!(await getMeta('econVisible'));
  E.accueil = (await getMeta('accueil')) || null; // [{ id, visible }] dans l'ordre (v2.02), null = par défaut
  E.transactions = transactions;
  E.categories = categories.sort((a, b) => (a.ordre ?? 999) - (b.ordre ?? 999));
  E.commerces = commerces;
  E.fixes = fixes;
  E.revenus = revenus;
  E.reglages = Object.fromEntries(reglages.map(r => [r.id, r.valeur]));
  configurerFeries(E.reglages.joursFeries);
  E.debut = E.reglages.debut || moisCourant();
  E.moi = (await getMeta('moi')) || '';
  return E;
}

export const donneesCalc = () => ({ transactions: E.transactions, revenus: E.revenus, fixes: E.fixes, debut: E.debut, epicerie: epicerie(),
  interets: E.interetsMarge ? E.interetsMarge() : [] }); // intérêts des marges de crédit (prets.js, v2.04)
/** Montant de base de l'épicerie (Réglages : epicerieMontant, epicerieFrequence = semaine | mois). */
export const epicerie = () => ({ montant: Number(E.reglages.epicerieMontant) || 0, frequence: E.reglages.epicerieFrequence === 'mois' ? 'mois' : 'semaine' });

export const utilisateurs = () => String(E.reglages.utilisateurs || E.moi || '').split(',').map(s => s.trim()).filter(Boolean);
export const icone = cat => ICONES[cat] || '•';

/** Première utilisation : catégories et commerces de départ. */
export async function initialiserSiVide() {
  const cats = await tous('Categories', true);
  if (!cats.length) {
    await ecrireBrut('Categories', categoriesDeDepart().map(c => ({ ...c, _sale: true })));
    await ecrireBrut('Commerces', commercesDeDepart().map(c => ({ ...c, _sale: true })));
    return;
  }
  // Nouvelles sous-catégories de départ (mises à jour de l'app) : ajoutées si elles n'ont jamais existé.
  const ids = new Set(cats.map(c => c.id));
  const manquantes = categoriesAjoutees().filter(c => !ids.has(c.id));
  if (manquantes.length) await ecrireBrut('Categories', manquantes.map(c => ({ ...c, _sale: true })));
}

/**
 * v0.8.0 : sous-catégories de dépenses qui demandent le pourboire. Réglage partagé « pourboire » = JSON ["cat¦sous", …]
 * (normalisés) ; absent = par défaut, seulement la sous-catégorie « Restaurants ».
 */
const clePourboire = (categorie, sous) => normaliser(categorie) + '¦' + normaliser(sous || '');
function listePourboire() {
  try { const v = JSON.parse(E.reglages.pourboire); if (Array.isArray(v)) return v; } catch { /* absent : par défaut */ }
  return null;
}
export function demandePourboire(categorie, sous) {
  const l = listePourboire();
  return l ? l.includes(clePourboire(categorie, sous)) : normaliser(sous || '') === 'restaurants';
}
export async function changerPourboire(categorie, sous, oui) {
  const l = listePourboire() || E.categories.filter(c => c.type === 'depense' && demandePourboire(c.categorie, c.sousCategorie))
    .map(c => clePourboire(c.categorie, c.sousCategorie));
  const cle = clePourboire(categorie, sous);
  const nouvelle = [...new Set(l.filter(x => x !== cle).concat(oui ? [cle] : []))];
  E.reglages.pourboire = JSON.stringify(nouvelle);
  await reglage('pourboire', E.reglages.pourboire);
}

export async function reglage(id, valeur) {
  await sauver('Reglages', { id, valeur });
  synchroniserBientot();
}

// ---------- catégories
export function categoriesPar(type) {
  const res = new Map();
  for (const c of E.categories) {
    if (c.type !== type) continue;
    if (!res.has(c.categorie)) res.set(c.categorie, []);
    if (c.sousCategorie && !res.get(c.categorie).includes(c.sousCategorie)) res.get(c.categorie).push(c.sousCategorie);
  }
  return res;
}

/** Catégorie proposée pour un commerce : la plus souvent choisie, sinon celle de la liste. */
export function categoriePour(nomCommerce) {
  const n = normaliser(nomCommerce);
  if (!n) return null;
  const compte = new Map();
  for (const t of E.transactions) {
    if (t.supprime || t.type !== 'depense' || normaliser(t.commerce) !== n) continue;
    const k = t.categorie + '¦' + (t.sousCategorie || '');
    compte.set(k, (compte.get(k) || 0) + 1);
  }
  if (compte.size) {
    const [k] = [...compte.entries()].sort((a, b) => b[1] - a[1])[0];
    const [categorie, sousCategorie] = k.split('¦');
    return { categorie, sousCategorie };
  }
  const c = trouverCommerce(E.commerces, nomCommerce);
  return c ? { categorie: c.categorie, sousCategorie: c.sousCategorie, nom: c.nom } : null;
}

/** Mémorise un commerce inconnu (apprentissage) et compte les utilisations. */
async function apprendreCommerce(nom, categorie, sousCategorie) {
  if (!nom) return;
  const connu = trouverCommerce(E.commerces, nom);
  if (connu) {
    await sauver('Commerces', { ...connu, utilisations: (Number(connu.utilisations) || 0) + 1 });
  } else {
    await sauver('Commerces', {
      id: uuid(), nom: nom.trim(), motsCles: normaliser(nom), categorie, sousCategorie, utilisations: 1
    });
  }
}

/**
 * Apprentissage des photos (v19) : si le haut de la facture lu par la photo (« C0STC0 WH5LE ») ne permettait pas
 * de reconnaître le commerce choisi, on l'ajoute à ses mots-clés. La prochaine facture sera reconnue directement.
 */
async function apprendreLecture(nom, enTete) {
  const cle = normaliser(enTete).replace(/\|/g, ' ');
  if (!nom || cle.length < 4 || cleGenerale(cle)) return; // v2.19 : jamais « sous total », « tps »…
  const commerces = await tous('Commerces');
  const c = commerces.find(x => normaliser(x.nom) === normaliser(nom)) || trouverCommerce(commerces, nom);
  if (!c || trouverCommerce([c], cle)) return; // déjà reconnu tel quel
  const cles = String(c.motsCles || '').split('|').filter(Boolean);
  await sauver('Commerces', { ...c, motsCles: cles.concat(cle).join('|') });
}

/** Photos (v2.09) : numéros du magasin et endroit du total / de la date, dans le réglage partagé « lecture-<id du commerce> ». */
async function apprendreRegle(nom, { lecture, valeurs, montre, auj }) {
  const commerces = await tous('Commerces');
  const c = commerces.find(x => normaliser(x.nom) === normaliser(nom)) || trouverCommerce(commerces, nom);
  if (!c) return;
  const avant = lireRegle(E.reglages, c.id);
  const valeur = JSON.stringify(apprendre(avant, lecture, valeurs, montre, auj));
  if (valeur === JSON.stringify({ ids: [], ...avant }) || valeur === '{"ids":[]}') return;
  E.reglages[idRegle(c.id)] = valeur;
  await reglage(idRegle(c.id), valeur);
}

// ---------- transactions
/**
 * Enregistre une facture (une ou plusieurs lignes séparées) ou un revenu.
 * lignes = [{ categorie, sousCategorie, montant }]
 */
export async function enregistrerFacture({ factureId, date, commerce, type, lignes, source, note, remplaceFixeId, anciennesLignes = [], historiqueMontant = '', enTeteLue = '', apprentissage = null }) {
  const fid = factureId || uuid();
  const mois = date.slice(0, 7);
  const saisiPar = E.moi;
  const recs = lignes.map((l, i) => ({
    id: (remplaceFixeId && i === 0) ? remplaceFixeId : (l.id || uuid()),
    factureId: (remplaceFixeId && lignes.length === 1) ? remplaceFixeId : fid,
    date, mois, type, categorie: l.categorie, sousCategorie: l.sousCategorie || '',
    commerce: commerce || '', montant: l.montant, source: source || 'manuelle',
    refId: l.refId || '', statut: 'confirme', saisiPar: l.saisiPar || saisiPar, note: note || '',
    historiqueMontant: historiqueMontant || ''
  }));
  if (remplaceFixeId) {
    const ancien = E.transactions.find(t => t.id === remplaceFixeId);
    const fx = ancien ? null : E.fixes.find(f => remplaceFixeId.startsWith(`fixe-${f.id}-`));
    if (ancien || fx) { recs[0].refId = ancien ? ancien.refId : fx.id; recs[0].source = 'fixe'; recs[0].historiqueMontant = ''; }
  }
  await sauver('Transactions', recs);
  // Lignes retirées lors d'une modification
  const gardees = new Set(recs.map(r => r.id));
  const retirees = anciennesLignes.filter(l => !gardees.has(l.id)).map(l => ({ ...l, supprime: true }));
  if (retirees.length) await sauver('Transactions', retirees);
  if (type === 'depense' && !remplaceFixeId && commerce) await apprendreCommerce(commerce, lignes[0].categorie, lignes[0].sousCategorie);
  if (type === 'depense' && commerce && enTeteLue) await apprendreLecture(commerce, enTeteLue);
  if (type === 'depense' && commerce && apprentissage) await apprendreRegle(commerce, apprentissage);
  synchroniserBientot();
  return fid;
}

/** Dépense fixe du mois qui correspond à cette facture (pour proposer le remplacement). */
export function fixeCorrespondant(date, commerce, categorie, sousCategorie) {
  const mois = date.slice(0, 7);
  const n = normaliser(commerce);
  const ecart = d => Math.abs(new Date(d) - new Date(date));
  for (const f of E.fixes) {
    if (f.actif === false) continue;
    const memeCat = f.categorie === categorie && (f.sousCategorie || '') === (sousCategorie || '');
    const motCle = n && String(f.motsCles || '').split(/[|,]/).map(normaliser).filter(Boolean).some(k => n.includes(k));
    if (!memeCat && !motCle) continue;
    // Paiements du mois encore prévus (pour un paiement hebdomadaire : le plus proche de la date de la facture).
    const candidats = datesFixe(f, mois).map(d => ({ d, id: idFixe(f, d) }))
      .map(c => ({ ...c, existant: E.transactions.find(t => t.id === c.id) }))
      .filter(c => !(c.existant && (c.existant.supprime || c.existant.statut === 'confirme')))
      .sort((a, b) => ecart(a.d) - ecart(b.d));
    if (candidats.length) {
      const c = candidats[0];
      return { fixe: f, id: c.id, montant: c.existant ? Number(c.existant.montant) : montantFixe(f, c.d) };
    }
  }
  return null;
}

/** Crée dans Transactions les paies et dépenses fixes prévues jusqu'au mois courant. */
export async function materialiser() {
  if (E.majInteretsMarge) await E.majInteretsMarge();
  const occ = occurrencesAMaterialiser(donneesCalc());
  if (!occ.length) return;
  // Date de modification très ancienne : toute vraie modification (confirmation, Sheet) gagne.
  await ecrireBrut('Transactions', occ.map(o => ({ ...o, modifieLe: EPOQUE, supprime: false, _sale: true })));
  synchroniserBientot();
}

// ---------- « 🔔 Me demander de confirmer le montant » (v2.07)
// Réglage partagé « rappel-<id du revenu ou de la dépense fixe> » : 'oui:AAAA-MM-JJ' (à partir de cette date) ou 'non'.
// Absent : oui pour un revenu, non pour une dépense fixe. Le préfixe « oui: » évite que Sheets en fasse une date.
const idRappel = refId => {
  // Les paiements d'une marge de crédit suivent tous la case de son premier paiement.
  const marge = E.prets.find(p => !p.supprime && p.genre === 'pret' && p.methode === 'marge' && String(p.fixeId || '').split(',').includes(refId));
  return 'rappel-' + (marge ? String(marge.fixeId).split(',')[0] : refId);
};
const valeurRappel = (refId, type) => String(E.reglages[idRappel(refId)] || (type === 'revenu' ? 'oui:' : 'non'));
export const rappelActif = (refId, type) => valeurRappel(refId, type).startsWith('oui');
/** Enregistre la case ; les paiements passés avant aujourd'hui ne seront pas demandés. */
export async function enregistrerRappel(refId, type, coche) {
  if (coche === rappelActif(refId, type)) return;
  const id = idRappel(refId), valeur = coche ? 'oui:' + aujourdhui() : 'non';
  E.reglages[id] = valeur;
  await reglage(id, valeur);
}

/** Revenus et dépenses fixes prévus dont la date est arrivée et dont la case « 🔔 » est cochée. */
export function montantsAConfirmer() {
  const auj = aujourdhui();
  const demande = t => {
    if (t.type !== 'revenu' && !String(t.id).startsWith('fixe-')) return false; // pas les intérêts calculés
    const v = valeurRappel(t.refId, t.type);
    return v.startsWith('oui') && t.date >= v.slice(4);
  };
  return E.transactions.filter(t => !t.supprime && t.statut === 'prevu' &&
    t.date <= auj && (!t.saisiPar || t.saisiPar === E.moi) && demande(t))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Après une modification (ou suppression) d'un revenu récurrent ou d'une dépense fixe :
 * met à jour les occurrences encore « prévues » (non confirmées) qui en découlent.
 * Les mois passés ne sont pas réécrits : seul leur montant suit l'historique
 * (« Ce montant s'applique à partir du… »), donc ils gardent l'ancien montant.
 */
export async function rafraichirPrevus(refId) {
  const rev = E.revenus.find(r => r.id === refId);
  const fx = E.fixes.find(f => f.id === refId);
  const courant = moisCourant();
  const maj = [];
  for (const t of E.transactions) {
    if (t.supprime || t.statut !== 'prevu' || t.refId !== refId) continue;
    if (t.mois < courant) {
      // Dépense fixe : rien avant la date du premier paiement (même dans les mois passés).
      const premier = fx && premierPaiement(fx);
      if (premier && t.date < premier) { maj.push({ ...t, supprime: true }); continue; }
      const m = rev ? montantA(rev, t.date) : fx ? montantFixe(fx, t.date) : null;
      if (m !== null && m !== Number(t.montant)) maj.push({ ...t, montant: m });
      continue;
    }
    const dateFixe = fx ? datesFixe(fx, t.mois).find(d => idFixe(fx, d) === t.id) : null;
    const valide = rev ? datesRevenu(rev, t.mois).includes(t.date) : !!dateFixe; // modèle supprimé -> occurrence retirée
    if (!valide) { maj.push({ ...t, supprime: true }); continue; }
    const date = dateFixe || t.date; // jour du paiement d'une dépense fixe éventuellement modifié
    const montant = rev ? montantA(rev, date) : montantFixe(fx, date);
    const nom = rev ? rev.nom : fx.nom;
    const categorie = rev ? (rev.categorie || 'Salaire') : fx.categorie;
    const sousCategorie = rev ? (rev.sousCategorie || 'Paie') : fx.sousCategorie;
    if (date !== t.date || montant !== t.montant || nom !== t.commerce || categorie !== t.categorie || sousCategorie !== t.sousCategorie) {
      maj.push({ ...t, date, montant, commerce: nom, categorie, sousCategorie, saisiPar: rev ? (rev.personne || '') : t.saisiPar });
    }
  }
  if (maj.length) await sauver('Transactions', maj);
  synchroniserBientot();
}

export { aujourdhui, decalerMois };
