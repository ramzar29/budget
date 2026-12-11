// Calcul des prêts (hypothèque, prêt lié…) et des intérêts économisés. Aucun affichage ici : testable avec node.
//
// Trois méthodes de calcul des intérêts, choisies pour chaque période de taux :
//  'jour'   : taux variable. Chaque jour, intérêt = solde de la veille × taux ÷ 365 ; le jour du paiement, les intérêts
//             accumulés sont arrondis au cent et payés en premier, le reste rembourse le capital.
//             (Vérifié sur le relevé de l'hypothèque de juillet à novembre 2026, au cent près.)
//  'fixe2'  : taux fixe composé 2 fois par année (hypothèque à taux fixe au Canada).
//  'fixe12' : taux fixe composé chaque mois (prêt personnel, auto…).
//             Pour les taux fixes : intérêt du paiement = solde juste avant le paiement × taux par période,
//             taux par période = (1 + taux/m)^(m/n) − 1 (m = 2 ou 12, n = nombre de paiements par année).
// Un paiement supplémentaire réduit le solde le jour même. Le paiement régulier ne change jamais (paiement fixe).
// Un « ajustement au relevé » remplace le solde calculé à la fin de ce jour-là (corrige les petits écarts).
//
// Enregistrements (table Prets), reliés à un prêt par pretId :
//  genre 'pret'       : id = pretId, nom, date (point de départ), montant (solde à la fin de ce jour), paiement,
//                       frequence ('hebdo' | '2sem' | 'mensuel'), reference (date d'un paiement régulier),
//                       renouvellement, finPrevue, categorie, sousCategorie (pour les dépenses créées)
//  genre 'taux'       : date (à partir de), taux (% annuel), methode
//  genre 'ajustement' : date, montant (solde du relevé à la fin de ce jour)
//  genre 'extra'      : date, montant, transactionId (dépense créée dans le budget)
//  genre 'retrait'    : date, montant (marge de crédit : le solde augmente)
//  genre 'interets'   : date (jour du paiement, ou le 1er du mois pour une marge), montant (intérêts écrits par la banque), note.
//                       v0.7.0 : remplace les intérêts calculés de ce jour-là ; le capital (prêt) suit. Comme pour un
//                       ajustement, les scénarios (sans tel paiement…) reçoivent le même écart (deltas['i' + jour]).
//
// Marge de crédit (v2.04) : genre 'pret' avec methode 'marge'. Chaque jour, intérêt = solde × taux ÷ 365 (le solde ne
// contient jamais les intérêts). Le 1er du mois, les intérêts accumulés sont prélevés dans le compte (dépense à part) :
// ils ne s'ajoutent pas au solde. Les paiements viennent des dépenses fixes reliées (Map jour → montant, fournie par prets.js),
// donc plusieurs paiements de fréquences différentes sont possibles. categorie/sousCategorie = catégorie des intérêts.
// Convention : l'intérêt d'un jour = solde à la FIN de ce jour × taux ÷ 365 (il entre dans acc au tour du lendemain).
// v2.12 : « accumulés ce mois-ci » compte aussi la journée d'aujourd'hui (comme la banque). Les intérêts économisés d'une
// marge = intérêts sans AUCUN paiement (réguliers et extras) − intérêts réels, jour par jour, jusqu'à aujourd'hui.

const MS = 86400000;
const r2 = n => Math.round(n * 100) / 100;
export const versJour = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / MS);
export const depuisJour = n => new Date(n * MS).toISOString().slice(0, 10);
export const valide = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const nombre = v => { const n = Number(String(v ?? '').replace(',', '.')); return isNaN(n) ? 0 : n; };

export const FREQUENCES = { hebdo: 'Chaque semaine', '2sem': 'Aux 2 semaines', mensuel: 'Chaque mois' };
export const PAR_ANNEE = { hebdo: 52, '2sem': 26, mensuel: 12 };
export const METHODES = { jour: 'Calculé chaque jour (taux variable)', fixe2: 'Taux fixe, composé 2 fois par année', fixe12: 'Taux fixe, composé chaque mois' };
export const METHODES_COURT = { jour: 'chaque jour', fixe2: 'fixe (2×/an)', fixe12: 'fixe (mensuel)' };

/** Le jour j est-il un jour de paiement régulier ? */
function estJourPaiement(c, j) {
  if (c.frequence === 'mensuel') {
    const d = new Date(j * MS), jourVoulu = c.jourDuMois;
    const dernier = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return d.getUTCDate() === Math.min(jourVoulu, dernier);
  }
  const pas = c.frequence === '2sem' ? 14 : 7;
  return ((j - c.jourReference) % pas + pas) % pas === 0;
}

/** Données d'un prêt, triées et nettoyées. Retourne null si le prêt est incomplet. */
export function preparer(recs, pretId, paiementsMarge = null) {
  const vivants = (recs || []).filter(r => r && !r.supprime && (r.pretId === pretId || r.id === pretId));
  const c = vivants.find(r => r.genre === 'pret');
  const parDate = (a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id));
  const de = g => vivants.filter(r => r.genre === g && valide(r.date)).sort(parDate);
  if (c && c.methode === 'marge') {
    if (!valide(c.date) || !(nombre(c.montant) >= 0)) return null;
    return {
      pret: { ...c, marge: true, jourDepart: versJour(c.date), solde: nombre(c.montant), paiements: paiementsMarge || new Map(), frequence: 'mensuel' },
      taux: de('taux').map(r => ({ ...r, jour: versJour(r.date), taux: nombre(r.taux), methode: 'jour' })),
      ajustements: de('ajustement').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) })),
      extras: de('extra').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) })),
      retraits: de('retrait').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) })),
      interets: de('interets').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) }))
    };
  }
  if (!c || !valide(c.date) || !(nombre(c.montant) > 0) || !(nombre(c.paiement) > 0)) return null;
  const frequence = PAR_ANNEE[c.frequence] ? c.frequence : 'mensuel';
  const reference = valide(c.reference) ? c.reference : c.date;
  return {
    pret: { ...c, jourDepart: versJour(c.date), solde: nombre(c.montant), paiement: nombre(c.paiement), frequence,
      jourReference: versJour(reference), jourDuMois: +reference.slice(8, 10) },
    taux: de('taux').map(r => ({ ...r, jour: versJour(r.date), taux: nombre(r.taux), methode: METHODES[r.methode] ? r.methode : 'jour' })),
    ajustements: de('ajustement').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) })),
    extras: de('extra').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) })),
    interets: de('interets').map(r => ({ ...r, jour: versJour(r.date), montant: nombre(r.montant) }))
  };
}

/** Intérêts réels (v0.7.0) : remplace l'intérêt calculé du jour j par celui de la banque (ou applique le même écart). */
function interetReel(p, res, deltas, j, calcule) {
  if (deltas) { const d = deltas['i' + j]; return d ? r2(calcule + d) : calcule; }
  const reel = (p.interets || []).find(x => x.jour === j);
  if (!reel) return calcule;
  res.deltas['i' + j] = r2(reel.montant - calcule);
  return reel.montant;
}

/** Taux et méthode en vigueur au jour j (le premier taux s'applique aussi avant sa date). */
export function tauxAu(p, j) {
  let t = p.taux[0] || { taux: 0, methode: 'jour' };
  for (const x of p.taux) { if (x.jour <= j) t = x; else break; }
  return t;
}

/**
 * Simule le prêt du point de départ jusqu'au dernier paiement.
 * extras : paiements supplémentaires à inclure.
 * deltas : écarts des ajustements (calculés par la simulation complète), appliqués au lieu de remplacer le solde —
 *          ainsi un scénario « sans tel paiement » garde la même correction et l'économie de ce paiement reste juste.
 * reperes : jours où noter le solde et les intérêts payés depuis le départ.
 */
export function simuler(p, extras, opts = {}) {
  if (p.pret.marge) return simulerMarge(p, extras, opts);
  const { deltas = null, lignes = false, reperes = [], suivi = null } = opts;
  const c = p.pret, n = PAR_ANNEE[c.frequence];
  const ext = new Map();
  for (const e of extras) ext.set(e.jour, (ext.get(e.jour) || 0) + e.montant);
  const ajust = new Map(p.ajustements.map(a => [a.jour, a.montant]));
  const voulus = new Set(reperes);
  const res = { fin: null, finJamais: false, interets: 0, paiements: 0, lignes: [], reperes: {}, deltas: {} };
  let solde = c.solde, j = c.jourDepart, acc = 0;
  if (suivi && j >= suivi.de && j <= suivi.a) suivi.jours.set(j, { debut: solde, taux: tauxAu(p, j).taux, methode: tauxAu(p, j).methode });
  for (const r of reperes) if (r <= j) res.reperes[r] = { solde, interets: 0 };
  const limite = j + 366 * 50;
  while (true) {
    j++;
    if (j > limite) { res.finJamais = true; break; }
    const t = tauxAu(p, j);
    if (suivi && j >= suivi.de && j <= suivi.a) suivi.jours.set(j, { debut: solde, taux: t.taux, methode: t.methode });
    if (t.methode === 'jour') acc += solde * t.taux / 100 / 365;
    if (estJourPaiement(c, j)) {
      let interet;
      if (t.methode === 'jour') interet = r2(acc);
      else { const m = t.methode === 'fixe2' ? 2 : 12; interet = r2(solde * (Math.pow(1 + t.taux / 100 / m, m / n) - 1)); }
      interet = interetReel(p, res, deltas, j, interet);
      acc = 0;
      const paiement = Math.min(c.paiement, r2(solde + interet));
      solde = r2(solde + interet - paiement);
      res.interets += interet; res.paiements++;
      if (lignes) res.lignes.push({ jour: j, interet, capital: r2(paiement - interet), extra: 0, solde });
    }
    const e = ext.get(j);
    if (e) {
      solde = Math.max(0, r2(solde - e));
      if (lignes) {
        const der = res.lignes[res.lignes.length - 1];
        if (der && der.jour === j) { der.extra += e; der.solde = solde; }
        else res.lignes.push({ jour: j, interet: 0, capital: 0, extra: e, solde });
      }
    }
    if (ajust.has(j)) {
      if (deltas) solde = Math.max(0, r2(solde + (deltas[j] || 0)));
      else { res.deltas[j] = ajust.get(j) - solde; solde = ajust.get(j); }
    }
    if (voulus.has(j)) res.reperes[j] = { solde, interets: res.interets + acc };
    if (solde <= 0.005) {
      if (acc > 0) res.interets += r2(acc); // intérêts des derniers jours, réglés avec le dernier paiement
      res.fin = j;
      break;
    }
  }
  for (const r of reperes) if (!res.reperes[r]) res.reperes[r] = { solde: res.finJamais ? solde : 0, interets: res.interets };
  return res;
}

/** Marge de crédit : intérêts simples chaque jour, prélevés le 1er du mois (res.mensuels), plusieurs paiements. */
function simulerMarge(p, extras, { deltas = null, lignes = false, reperes = [], jusqua = null, depuis = null, sansApres = null, suivi = null } = {}) {
  const c = p.pret;
  const ajouter = (m, j, v) => m.set(j, (m.get(j) || 0) + v);
  const ext = new Map(); for (const e of extras) ajouter(ext, e.jour, e.montant);
  const ret = new Map(); for (const r of p.retraits) ajouter(ret, r.jour, r.montant);
  const dernierRetrait = p.retraits.reduce((m, r) => Math.max(m, r.jour), 0);
  const ajust = new Map(p.ajustements.map(a => [a.jour, a.montant]));
  const voulus = new Set(reperes);
  const res = { fin: null, finJamais: false, interets: 0, paiements: 0, lignes: [], reperes: {}, deltas: {}, mensuels: [] };
  let solde = c.solde, j = c.jourDepart, acc = 0, cumul = 0;
  if (suivi && j >= suivi.de && j <= suivi.a) suivi.jours.set(j, { debut: solde, taux: tauxAu(p, j).taux, methode: 'jour' });
  for (const r of reperes) if (r <= j) res.reperes[r] = { solde, interets: 0, accumule: 0 };
  const limite = j + 366 * 50;
  const duJour = jour => solde * tauxAu(p, jour).taux / 100 / 365; // intérêt du jour sur le solde de fin de journée
  const compte = jour => depuis === null || jour > depuis;
  const arreter = jour => { res.ajour = cumul + (compte(jour) ? duJour(jour) : 0); res.soldeAjour = solde; };
  const ligne = (jour, champs) => {
    if (!lignes) return;
    const der = res.lignes[res.lignes.length - 1];
    if (der && der.jour === jour) { for (const k of ['interet', 'capital', 'extra']) der[k] = r2(der[k] + (champs[k] || 0)); der.solde = solde; }
    else res.lignes.push({ jour, interet: 0, capital: 0, extra: 0, ...champs, solde });
  };
  while (true) {
    j++;
    if (j > limite) { res.finJamais = true; break; }
    if (suivi && j >= suivi.de && j <= suivi.a) suivi.jours.set(j, { debut: solde, taux: tauxAu(p, j).taux, methode: 'jour' });
    const veille = solde * tauxAu(p, j - 1).taux / 100 / 365;
    acc += veille;
    if (compte(j - 1)) cumul += veille;
    if (new Date(j * MS).getUTCDate() === 1 && acc > 0) {
      const interet = interetReel(p, res, deltas, j, r2(acc)); acc = 0;
      res.interets += interet; res.mensuels.push({ jour: j, interet });
      ligne(j, { interet });
    }
    const r = ret.get(j);
    if (r) { solde = r2(solde + r); ligne(j, { capital: -r }); }
    const paye = sansApres === null || j <= sansApres;
    const pm = paye && c.paiements.get(j);
    if (pm && solde > 0) { const v = Math.min(pm, solde); solde = r2(solde - v); res.paiements++; ligne(j, { capital: v }); }
    const e = paye && ext.get(j);
    if (e && solde > 0) { const v = Math.min(e, solde); solde = r2(solde - v); ligne(j, { extra: v }); }
    if (ajust.has(j)) {
      if (deltas) solde = Math.max(0, r2(solde + (deltas[j] || 0)));
      else { res.deltas[j] = ajust.get(j) - solde; solde = ajust.get(j); }
    }
    if (voulus.has(j)) res.reperes[j] = { solde, interets: res.interets + acc, accumule: r2(acc + duJour(j)) };
    if (jusqua !== null && j >= jusqua) { arreter(j); break; }
    if (solde <= 0.005 && j >= dernierRetrait && j > c.jourDepart) {
      if (jusqua !== null) { arreter(j); break; }
      if (acc > 0.005) { // derniers intérêts, prélevés le 1er du mois suivant
        const d = new Date(j * MS), premier = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / MS);
        res.interets += r2(acc); res.mensuels.push({ jour: premier, interet: r2(acc) });
      }
      res.fin = j;
      break;
    }
  }
  for (const r of reperes) if (!res.reperes[r]) res.reperes[r] = { solde: res.finJamais ? solde : 0, interets: res.interets, accumule: 0 };
  return res;
}

/** Marge : intérêts économisés jusqu'à aujourd'hui (tous les paiements depuis debut), au total et par paiement supplémentaire. */
function economiesMarge(p, auj, deltas, debut, extrasAvant) {
  if (auj <= debut) return { economie: 0, parJour: 0, parExtra: new Map() };
  const opt = { deltas, jusqua: auj, depuis: debut };
  const reel = simulerMarge(p, p.extras, opt);
  const sans = simulerMarge(p, extrasAvant, { ...opt, sansApres: debut });
  const parExtra = new Map();
  p.extras.forEach((e, i) => {
    if (e.jour <= debut || e.jour > auj) return;
    const sansCeluiLa = simulerMarge(p, p.extras.filter((_, k) => k !== i), opt);
    parExtra.set(i, r2(sansCeluiLa.ajour - reel.ajour));
  });
  const parJour = Math.max(0, sans.soldeAjour - reel.soldeAjour) * tauxAu(p, auj).taux / 100 / 365;
  return { economie: Math.max(0, r2(sans.ajour - reel.ajour)), parJour: r2(parJour), parExtra };
}

const joursEntre = (avant, apres) => (avant.fin === null || apres.fin === null) ? 0 : Math.max(0, avant.fin - apres.fin);

/**
 * Analyse d'un prêt : simulation complète, scénario sans aucun paiement supplémentaire,
 * et économie de chaque paiement supplémentaire (dans l'ordre des dates, chacun en plus des précédents).
 */
export function analyser(recs, pretId, aujourdhui, { detail = true, paiements = null } = {}) {
  const p = preparer(recs, pretId, paiements);
  if (!p) return null;
  const auj = versJour(aujourdhui);
  const renouv = valide(p.pret.renouvellement) ? versJour(p.pret.renouvellement) : null;
  const reperes = [auj, renouv].filter(x => x !== null);
  const complet = simuler(p, p.extras, { lignes: detail, reperes });
  const opt = { deltas: complet.deltas, reperes };
  // Marge (v2.08) : un retrait coché « Recommencer à zéro » (reference = 'zero') remet le compteur d'économies à 0 à sa date.
  // Les paiements extra faits jusque-là restent dans le solde, mais font partie du point de comparaison.
  const remise = (p.retraits || []).filter(r => r.reference === 'zero' && r.jour <= auj).pop() || null;
  const nbAvant = remise ? p.extras.filter(e => e.jour <= remise.jour).length : 0;
  const base = simuler(p, p.extras.slice(0, nbAvant), opt);
  const extras = p.extras.slice(0, nbAvant).map(e => ({ ...e, avantRemise: true, economie: 0, paiementsEnMoins: 0, joursGagnes: 0 }));
  if (detail) {
    let avant = base;
    p.extras.slice(nbAvant).forEach((e, i) => {
      const apres = simuler(p, p.extras.slice(0, nbAvant + i + 1), opt);
      extras.push({ ...e, economie: r2(avant.interets - apres.interets), paiementsEnMoins: avant.paiements - apres.paiements, joursGagnes: joursEntre(avant, apres) });
      avant = apres;
    });
  }
  const a = { p, complet, base, extras, auj, renouv, remise: remise ? remise.date : null, extrasComptes: p.extras.slice(nbAvant),
    economie: r2(base.interets - complet.interets), paiementsEnMoins: base.paiements - complet.paiements, joursGagnes: joursEntre(base, complet) };
  if (p.pret.marge) {
    const debut = remise ? remise.jour : p.pret.jourDepart;
    const m = economiesMarge(p, auj, complet.deltas, debut, p.extras.slice(0, nbAvant));
    a.economie = m.economie; a.parJour = m.parJour;
    // Économie d'un paiement supplémentaire = jusqu'à aujourd'hui ; un paiement à venir n'a encore rien économisé.
    a.extras.forEach((x, k) => { if (!x.avantRemise) { x.economie = m.parExtra.get(k) || 0; x.aVenir = x.jour > auj; } }); // a.extras[k] = p.extras[k]
  }
  return a;
}

/** Prévision d'un nouveau paiement supplémentaire (avant de l'enregistrer). */
export function apercu(a, montant, date) {
  const { p, complet, renouv, auj } = a;
  const avec = simuler(p, [...p.extras, { jour: versJour(date), montant }],
    { deltas: complet.deltas, reperes: [auj, renouv].filter(x => x !== null) });
  return { economie: r2(complet.interets - avec.interets), paiementsEnMoins: complet.paiements - avec.paiements, joursGagnes: joursEntre(complet, avec),
    fin: avec.fin, finJamais: avec.finJamais, soldeRenouv: renouv !== null ? avec.reperes[renouv].solde : null };
}

/** Solde calculé à la fin d'un jour donné (pour comparer avec un relevé), sans l'ajustement de ce jour-là. */
export function soldeCalcule(recs, pretId, date, paiements = null) {
  const p = preparer(recs, pretId, paiements);
  if (!p) return null;
  const j = versJour(date);
  const sansCeJour = { ...p, ajustements: p.ajustements.filter(a => a.jour !== j) };
  return simuler(sansCeJour, p.extras, { reperes: [j] }).reperes[j].solde;
}

// ------------------------------------------------------------------ intérêts réels (v0.7.0)
const JOUR_PREMIER = j => new Date(j * MS).getUTCDate() === 1;

/** Jours où des intérêts sont payés (prêt) ou prélevés (marge, le 1er), entre deux dates AAAA-MM-JJ. */
export function joursInterets(recs, pretId, de, a, paiements = null) {
  const p = preparer(recs, pretId, paiements);
  if (!p) return [];
  const du = versJour(de), au = versJour(a);
  return joursCalcules(p).filter(x => x.jour >= du && x.jour <= au).map(x => depuisJour(x.jour));
}
/** v0.7.2 : intérêts calculés de chaque paiement (prêt) ou prélèvement (marge), d'après la simulation complète. */
function joursCalcules(p) {
  const res = simuler(p, p.extras, { lignes: !p.pret.marge });
  return p.pret.marge ? res.mensuels : res.lignes.filter(l => l.interet > 0 || estJourPaiement(p.pret, l.jour));
}

/**
 * Intérêts d'un jour (paiement d'un prêt, ou prélèvement du 1er pour une marge) : montant calculé par l'app, et
 * explications possibles d'un écart avec le montant de la banque. Chaque explication refait le calcul de la période.
 * Retourne null si ce n'est pas un jour d'intérêts.
 */
export function expliquerInterets(recs, pretId, date, banque, paiements = null) {
  const p0 = preparer(recs, pretId, paiements);
  if (!p0 || !valide(date)) return null;
  const j = versJour(date), marge = !!p0.pret.marge;
  if (j <= p0.pret.jourDepart || !(marge ? JOUR_PREMIER(j) : estJourPaiement(p0.pret, j))) return null;
  // Début de la période : le prélèvement ou le paiement précédent (ou le point de départ).
  let debut = j - 1;
  while (debut > p0.pret.jourDepart && !(marge ? JOUR_PREMIER(debut) : estJourPaiement(p0.pret, debut))) debut--;
  // Simulation sans l'intérêt réel de ce jour-là (les autres restent), en notant le solde de chaque jour.
  const p = { ...p0, interets: (p0.interets || []).filter(x => x.jour !== j) };
  const suivi = { de: debut - 1, a: j + 1, jours: new Map() };
  if (marge) simulerMarge(p, p.extras, { suivi, jusqua: j + 1 });
  else simuler(p, p.extras, { suivi });
  const D = k => suivi.jours.get(k);
  if (!D(j) || !D(marge ? debut : debut + 1)) {
    // v0.7.2 : période hors de la simulation (ex. dernier prélèvement après le remboursement de la marge) : montant calculé
    // seulement, sans explications.
    const x = joursCalcules(p).find(l => l.jour === j);
    const calcule = x ? x.interet : 0;
    const res = { date, debut: depuisJour(marge ? debut : debut + 1), fin: depuisJour(marge ? j - 1 : j), marge, calcule,
      tauxApp: tauxAu(p, j).taux, methode: marge ? 'jour' : tauxAu(p, j).methode, banque: banque > 0 ? r2(banque) : null,
      ecart: banque > 0 ? r2(banque - calcule) : null, explications: [], meilleure: null };
    if (banque > 0 && Math.abs(res.ecart) <= 0.01) res.meilleure = { code: 'arrondi-final', texte: 'Pas de vrai écart : une différence d\'arrondi d\'un cent' };
    return res;
  }
  const tauxApp = D(j).taux;
  const n = marge ? 12 : PAR_ANNEE[p.pret.frequence];
  const methode = marge ? 'jour' : tauxAu(p, j).methode;
  const explications = [];
  let calcule;
  if (methode === 'jour') {
    // Prêt : jours debut+1 … j, solde du DÉBUT de chaque jour. Marge : jours debut … j−1, solde de la FIN de chaque jour.
    const jours = [];
    for (let k = marge ? debut : debut + 1; k <= (marge ? j - 1 : j); k++) jours.push(k);
    const fin = k => (!marge && k === j) ? D(k).debut : (D(k + 1) || D(k)).debut;
    const solde = (k, finJour) => finJour ? fin(k) : (D(k) || D(k + 1)).debut;
    const tauxDu = k => (D(k) || D(k + 1)).taux;
    const somme = ({ finJour = marge, base = 365, arrondir = false, liste = jours } = {}) => r2(liste.reduce((s, k) => {
      const v = solde(k, finJour) * tauxDu(k) / 100 / base;
      return s + (arrondir ? r2(v) : v);
    }, 0));
    calcule = somme();
    explications.push(
      { code: '366', texte: 'Intérêts calculés sur une année de 366 jours', montant: somme({ base: 366 }) },
      { code: 'solde', texte: marge ? 'Intérêts calculés sur le solde du début de chaque journée' : 'Intérêts calculés sur le solde de la fin de chaque journée',
        montant: somme({ finJour: !marge }) },
      { code: 'arrondi', texte: 'Intérêts arrondis au cent chaque jour', montant: somme({ arrondir: true }) },
      { code: 'plus1', texte: `${marge ? 'Prélèvement' : 'Paiement'} compté un jour plus tard (fin de semaine, congé)`,
        montant: r2(somme() + solde(jours[jours.length - 1], marge) * D(j).taux / 100 / 365) },
      { code: 'moins1', texte: `${marge ? 'Prélèvement' : 'Paiement'} compté un jour plus tôt`, montant: somme({ liste: jours.slice(0, -1) }) });
  } else {
    const m = methode === 'fixe2' ? 2 : 12, autre = m === 2 ? 12 : 2;
    const parPeriode = (t, mm) => r2(D(j).debut * (Math.pow(1 + t / 100 / mm, mm / n) - 1));
    calcule = parPeriode(tauxApp, m);
    explications.push({ code: 'compose', texte: autre === 12 ? 'Taux composé chaque mois (au lieu de 2 fois par année)' : 'Taux composé 2 fois par année (au lieu de chaque mois)',
      montant: parPeriode(tauxApp, autre) });
  }
  const res = { date, debut: depuisJour(marge ? debut : debut + 1), fin: depuisJour(marge ? j - 1 : j), marge, calcule, tauxApp, methode,
    banque: banque > 0 ? r2(banque) : null, ecart: null, explications: [], meilleure: null };
  if (!(banque > 0)) return res;
  res.ecart = r2(banque - calcule);
  // Taux qui donnerait le montant de la banque (proportionnel : les intérêts suivent le taux).
  const tauxBanque = calcule > 0 ? Math.round(tauxApp * banque / calcule * 1000) / 1000 : null;
  // Un taux s'écrit avec 3 décimales au plus (ex. 4,515 %) : sur un gros solde, 0,001 % change déjà les intérêts de quelques cents.
  const deux = tauxBanque === null ? null : Math.round(tauxBanque * 1000) / 1000;
  const parTaux = deux === null ? null : r2(calcule * deux / tauxApp);
  const pasTaux = tauxApp > 0 ? calcule * 0.0005 / tauxApp : 0; // moitié de l'effet d'un pas de 0,001 %
  const proche = x => Math.abs(x - banque) <= 0.011;
  // Une explication qui donne le même montant que le calcul de l'app n'explique rien (ex. aucun mouvement dans la période).
  res.explications = explications.filter(e => Math.abs(e.montant - calcule) >= 0.005)
    .map(e => ({ ...e, ok: proche(e.montant), ecart: r2(Math.abs(e.montant - banque)) }));
  if (deux !== null && deux !== tauxApp) {
    res.explications.push({ code: 'taux', texte: `Taux de ${String(deux).replace('.', ',')} % au lieu de ${String(tauxApp).replace('.', ',')} %`,
      montant: parTaux, ok: Math.abs(parTaux - banque) <= 0.011 + pasTaux && Math.abs(deux - tauxApp) <= 1, ecart: r2(Math.abs(parTaux - banque)), tauxBanque: deux });
  }
  res.explications.sort((x, y) => (y.ok - x.ok) || (x.ecart - y.ecart));
  if (Math.abs(res.ecart) <= 0.01) res.meilleure = { code: 'arrondi-final', texte: 'Pas de vrai écart : une différence d\'arrondi d\'un cent' };
  else res.meilleure = res.explications.find(e => e.ok) || null;
  return res;
}
