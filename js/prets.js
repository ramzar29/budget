// Prêts détaillés (hypothèque, prêt lié…) : paiements supplémentaires et intérêts économisés. Le calcul est dans prets-calc.js.
// v2.01 : un prêt se crée et se modifie dans la fiche de sa dépense fixe (Récurrents, type « Prêt détaillé ») ;
// l'onglet « Prêts » est en lecture seule (+ simulateur). Un paiement supplémentaire s'entre dans la fiche
// ou avec le ＋ (dépense dans la catégorie du prêt → « C'est un paiement supplémentaire ? »).
import { h, feuille, toast, confirmer, champ, champMontant, lireMontant } from './ui.js';
import { E, rafraichirPrevus, categoriesPar } from './etat.js';
import { sauver, supprimer, uuid } from './db.js';
import { argent, aujourdhui, montantFixe, normaliser, datesFixe, idFixe, decalerMois, moisCourant, historiqueDe, libelleFrequence, premierPaiement } from './calc.js';
import { ouvrirSaisie, selectCategorie, decouper } from './saisie.js';
import { blocQuand } from './quand.js';
import { synchroniserBientot } from './sync.js';
import { modifierFixe } from './reglages.js';
import { analyser, apercu, soldeCalcule, expliquerInterets, joursInterets, depuisJour, versJour, valide, tauxAu, FREQUENCES, METHODES, METHODES_COURT } from './prets-calc.js';

const SEP = '¦';
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const jourFr = iso => (+iso.slice(8, 10) === 1 ? "1er" : +iso.slice(8, 10));
const dateLongue = iso => `${jourFr(iso)} ${MOIS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const dateCourte = iso => `${jourFr(iso)} ${MOIS_COURTS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const pourcent = t => String(Number(t)).replace('.', ',') + ' %';
/** « 4,515 » ou « 4.515 % » → 4.515 (lireMontant arrondirait au cent). */
const lireTaux = txt => { const n = Number(String(txt || '').replace(/\s|%/g, '').replace(',', '.')); return String(txt || '').trim() && !isNaN(n) ? n : null; };
const pluriel = (n, mot) => `${n} ${mot}${Math.abs(n) > 1 ? 's' : ''}`;

function section(titre, ...contenu) {
  return h('section', { class: 'carte reglage' }, h('h3', {}, titre), ...contenu);
}
function rangee(texte, detail, onclick, droite = '›') {
  return h('button', { type: 'button', class: 'rangee', onclick }, h('span', {}, h('strong', {}, texte), detail ? h('small', {}, detail) : null), h('span', { class: 'chevron' }, droite));
}

export const pretsListe = () => E.prets.filter(r => r.genre === 'pret' && !r.supprime).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
export const estMarge = p => !!p && p.methode === 'marge';
/** Dépenses fixes reliées : la 1re est celle de la fiche ; les suivantes sont les autres paiements d'une marge (v2.04). */
export const idsFixes = p => String((p && p.fixeId) || '').split(',').map(s => s.trim()).filter(Boolean);
/** Marge dont cette dépense fixe est un paiement secondaire (ou null). */
export const margeDuPaiement = fixeId => E.prets.find(p => p.genre === 'pret' && !p.supprime && estMarge(p) && idsFixes(p).slice(1).includes(fixeId)) || null;
const fixesDeMarge = p => idsFixes(p).map(id => E.fixes.find(f => f.id === id && !f.supprime)).filter(Boolean);
/** « 100,00 $ chaque semaine + 150,00 $ chaque semaine » (ligne unique de la marge dans Récurrents, v2.05). */
export const resumeMarge = p => fixesDeMarge(p).map(f => `${argent(montantProchain(f).montant)} ${libelleFrequence(f.frequence).toLowerCase()}`).join(' + ');
/** Prochain paiement d'une dépense fixe à partir d'aujourd'hui (dans les 24 prochains mois), ou null. */
function prochainPaiementFixe(f) {
  const auj = aujourdhui();
  for (let m = moisCourant(), i = 0; i < 24; m = decalerMois(m, 1), i++) { const d = datesFixe(f, m).find(x => x >= auj); if (d) return d; }
  return null;
}
/**
 * v0.7.1 : montant du PROCHAIN paiement (et non celui d'aujourd'hui) — un changement « à partir du » lundi prochain se voit
 * tout de suite. ensuite = changement prévu plus tard que ce prochain paiement (ou null).
 */
function montantProchain(f) {
  const date = prochainPaiementFixe(f);
  const montant = montantFixe(f, date || aujourdhui());
  const ensuite = historiqueDe(f).find(x => date && x.du > date && Number(x.montant) !== montant) || null;
  return { date, montant, ensuite };
}

/** Paiements d'une marge : Map jour → montant, tirée de ses dépenses fixes (montant réel si le paiement a été modifié ou retiré). */
const memoPaiements = new Map();
function paiementsMarge(pret) {
  const fixes = fixesDeMarge(pret);
  const ids = new Set(fixes.map(f => f.id));
  const txs = E.transactions.filter(t => ids.has(t.refId));
  const cle = JSON.stringify(fixes) + pret.date + txs.map(t => t.id + t.montant + t.supprime).join();
  const m = memoPaiements.get(pret.id);
  if (m && m.cle === cle) return m.map;
  const parId = new Map(txs.map(t => [t.id, t]));
  const map = new Map();
  for (const f of fixes) {
    for (let mois = pret.date.slice(0, 7), i = 0; i < 12 * 40; mois = decalerMois(mois, 1), i++) {
      for (const d of datesFixe(f, mois)) {
        if (d <= pret.date) continue;
        const t = parId.get(idFixe(f, d));
        const v = t ? (t.supprime ? 0 : Number(t.montant) || 0) : montantFixe(f, d);
        if (v > 0) { const j = versJour(d); map.set(j, (map.get(j) || 0) + v); }
      }
    }
  }
  memoPaiements.set(pret.id, { cle, map });
  return map;
}
const enfants = (pretId, genre) => E.prets.filter(r => r.pretId === pretId && r.genre === genre && !r.supprime);

// Analyse gardée en mémoire tant que les données du prêt ne changent pas (l'écran se redessine souvent).
const memo = new Map();
function analyse(pretId, detail = true) {
  // Un paiement supplémentaire dont la dépense a été supprimée dans Mouvements ne compte plus.
  const txSupprimee = id => { const t = E.transactions.find(x => x.id === id); return !!t && !!t.supprime; };
  const recs = E.prets.filter(r => (r.id === pretId || r.pretId === pretId) && !(r.genre === 'extra' && r.transactionId && txSupprimee(r.transactionId)));
  const pret = recs.find(r => r.id === pretId && r.genre === 'pret');
  const paiements = estMarge(pret) ? paiementsMarge(pret) : null;
  const cle = aujourdhui() + '|' + detail + '|' + recs.map(r => r.id + r.modifieLe + r.supprime + r.fixeId).join();
  const m = memo.get(pretId);
  if (m && m.cle === cle && m.paiements === paiements) return m.a;
  const a = analyser(recs, pretId, aujourdhui(), { detail, paiements });
  memo.set(pretId, { cle, a, paiements });
  return a;
}

/** Marge : « 3 semaines plus tôt » ; prêt : « 43 paiements de moins (≈ 10 mois) ». */
function gain(a, x = a) {
  if (!a.p.pret.marge) return tempsGagne(x.paiementsEnMoins, a.p.pret.frequence);
  const j = x.joursGagnes || 0;
  if (!j) return '';
  const duree = j < 14 ? pluriel(j, 'jour') : j < 63 ? pluriel(Math.round(j / 7), 'semaine') : j < 730 ? `≈ ${Math.round(j / 30.44)} mois` : `≈ ${(j / 365.25).toFixed(1).replace('.', ',')} ans`;
  return `remboursée ${duree} plus tôt`;
}
/** « 43 paiements de moins (≈ 10 mois) » */
function tempsGagne(n, frequence) {
  if (!n) return '';
  if (frequence === 'mensuel' && n < 12) return `${n} mois de moins`;
  const semaines = frequence === 'hebdo' ? n : frequence === '2sem' ? n * 2 : null;
  const mois = semaines !== null ? Math.round(semaines / 4.345) : n;
  const duree = semaines !== null && semaines < 9 ? pluriel(semaines, 'semaine') : mois >= 12 ? `≈ ${(mois / 12).toFixed(1).replace('.', ',')} ${mois >= 24 ? 'ans' : 'an'}` : `≈ ${mois} mois`;
  return `${pluriel(n, 'paiement')} de moins (${duree})`;
}

/** Fin réelle comparée à la fin prévue (ex. 25 ans) : « 11 mois après la fin prévue ». */
function ecartFinPrevue(a) {
  const prevue = a.p.pret.finPrevue;
  if (!valide(prevue) || a.complet.fin === null) return null;
  const mois = Math.round((a.complet.fin - versJour(prevue)) / 30.44);
  if (mois === 0) return { texte: 'à la fin prévue', classe: '' };
  return { texte: `${Math.abs(mois)} mois ${mois > 0 ? 'après' : 'avant'} la fin prévue (${dateCourte(prevue)})`, classe: mois > 0 ? 'negatif' : 'positif' };
}
/** Somme des paiements supplémentaires d'un prêt (marge : depuis la dernière remise à zéro). */
const verseExtra = a => Math.round(a.extrasComptes.reduce((s, e) => s + e.montant, 0) * 100) / 100;
const depuisRemise = a => a.remise ? `depuis le ${dateCourte(a.remise)}` : '';
const detailExtra = (a, e) => e.avantRemise ? 'Avant la remise à zéro' : e.aVenir ? 'À venir'
  : `−${argent(e.economie)} d'intérêts${a.p.pret.marge ? ' à ce jour' : ''}${gain(a, e) ? ' · ' + gain(a, e) : ''}`;
/** Marge : « ≈ 0,52 $/jour maintenant » (économie quotidienne actuelle grâce à tous les paiements). */
const parJourTexte = a => a.p.pret.marge && a.parJour > 0 ? `≈ ${argent(a.parJour)}/jour maintenant` : '';
const detailRetrait = (r, defaut) => [r.note || defaut, r.reference === 'zero' ? '🔄 économies remises à zéro' : ''].filter(Boolean).join(' · ');
const griser = (el, e) => { if (e.avantRemise) el.classList.add('avant-remise'); return el; };
const finTexte = a => a.complet.finJamais ? (a.p.pret.marge ? 'jamais au rythme actuel des paiements' : 'jamais (le paiement ne couvre pas les intérêts)') : dateLongue(depuisJour(a.complet.fin));

// ------------------------------------------------------------------ liste des prêts (lecture seule)
/** Ligne d'information (non cliquable). */
function ligne(texte, detail) {
  return h('div', { class: 'rangee statique' }, h('span', {}, h('strong', {}, texte), detail ? h('small', {}, detail) : null));
}

export function ecranEcon(aller) {
  const racine = h('div', {});
  const prets = pretsListe();
  if (!prets.length) {
    racine.append(h('section', { class: 'carte' },
      h('h3', {}, 'Calcule tes intérêts économisés'),
      h('p', { class: 'aide' }, 'Pour suivre un prêt : Récurrents › touche la dépense fixe de ton prêt (ou ➕ Ajouter une dépense fixe) › '
        + 'Type : « Prêt détaillé ». Ensuite, chaque paiement supplémentaire montre combien d\'intérêts tu économises.'),
      h('button', { class: 'btn primaire large', onclick: () => aller('recurrents') }, '🔁 Aller dans Récurrents')));
    return racine;
  }
  const analyses = prets.map(p => ({ pret: p, a: analyse(p.id, false) }));
  const total = analyses.reduce((s, x) => s + (x.a ? x.a.economie : 0), 0);
  const totalVerse = analyses.reduce((s, x) => s + (x.a ? verseExtra(x.a) : 0), 0);
  racine.append(h('section', { class: 'carte resume positif' },
    h('small', {}, 'Intérêts économisés (tous les prêts)'),
    h('div', { class: 'gros-montant' }, argent(total)),
    h('small', {}, `grâce à ${argent(totalVerse)} remboursés en extra`)));
  for (const { pret, a } of analyses) {
    const ecart = a && ecartFinPrevue(a);
    racine.append(h('button', { class: 'carte carte-pret', onclick: () => aller('pret', { pretId: pret.id }) },
      h('div', { class: 'pret-tete' }, h('strong', {}, (estMarge(pret) ? '💳 ' : '') + (pret.nom || 'Prêt')), h('span', { class: 'chevron' }, '›')),
      a ? h('div', { class: 'deux-col' },
        h('div', {}, h('small', {}, 'Remboursé en extra'), h('strong', {}, argent(verseExtra(a)))),
        h('div', {}, h('small', {}, 'Intérêts économisés'), h('strong', { class: 'positif' }, argent(a.economie)),
          a.remise ? h('small', { class: 'detail' }, depuisRemise(a)) : null),
        h('div', { class: 'pleine' }, h('small', {}, `Solde aujourd'hui : ${argent(a.complet.reperes[a.auj].solde)}`), h('br'),
          a.p.pret.marge ? h('small', {}, `Intérêts accumulés ce mois-ci : ${argent(a.complet.reperes[a.auj].accumule || 0)}`) : null, a.p.pret.marge ? h('br') : null,
          h('small', {}, a.p.pret.marge ? 'Remboursée : ' : 'Dernier paiement : ', finTexte(a)),
          ecart ? h('small', { class: ecart.classe }, ' · ' + ecart.texte) : null))
        : h('p', { class: 'aide' }, 'Informations incomplètes — touche pour compléter.'),
      fixeDuPret(pret) ? null : h('small', { class: 'negatif' }, '⚠ Pas relié à une dépense fixe — touche pour le relier.')));
  }
  racine.append(h('p', { class: 'aide centre' }, 'Les prêts se modifient dans Récurrents › Dépenses fixes.'));
  return racine;
}

export const fixeDuPret = pret => idsFixes(pret).length ? E.fixes.find(f => f.id === idsFixes(pret)[0] && !f.supprime) || null : null;

// ------------------------------------------------------------------ détail d'un prêt (lecture seule + simulateur)
export function ecranPret(pretId, aller) {
  const pret = E.prets.find(r => r.id === pretId && r.genre === 'pret' && !r.supprime);
  if (!pret) return h('p', { class: 'vide' }, 'Ce prêt n\'existe plus.');
  const fixe = fixeDuPret(pret);
  const boutonModifier = fixe
    ? h('button', { class: 'btn secondaire large', onclick: () => modifierFixe(fixe, () => {}) }, '✏️ Modifier dans Récurrents')
    : h('button', { class: 'btn primaire large', onclick: () => relierPret(pret) }, '🔗 Relier à une dépense fixe');
  const a = analyse(pretId);
  const racine = h('div', {});
  if (a && a.p.pret.marge) return ecranMarge(pret, a, racine, boutonModifier);
  if (!a) {
    racine.append(h('p', { class: 'aide' }, 'Il manque des informations (départ, solde ou paiement).'), boutonModifier);
    return racine;
  }
  const freq = a.p.pret.frequence;
  const tauxActuel = enfants(pretId, 'taux').sort((x, y) => x.date.localeCompare(y.date)).filter(t => t.date <= aujourdhui()).pop()
    || enfants(pretId, 'taux').sort((x, y) => x.date.localeCompare(y.date))[0];
  const ecart = ecartFinPrevue(a);

  // Résumé
  racine.append(h('section', { class: 'carte' },
    h('div', { class: 'deux-col' },
      h('div', {}, h('small', {}, 'Solde aujourd\'hui (calculé)'), h('strong', {}, argent(a.complet.reperes[a.auj].solde))),
      h('div', {}, h('small', {}, 'Taux actuel'), h('strong', {}, tauxActuel ? pourcent(tauxActuel.taux) : '—'),
        tauxActuel ? h('small', { class: 'detail' }, METHODES_COURT[tauxActuel.methode] || '') : null),
      h('div', {}, h('small', {}, 'Remboursé en extra'), h('strong', {}, argent(verseExtra(a))),
        h('small', { class: 'detail' }, pluriel(a.p.extras.length, 'paiement') + ' supplémentaire' + (a.p.extras.length > 1 ? 's' : ''))),
      h('div', {}, h('small', {}, 'Intérêts économisés'), h('strong', { class: 'positif' }, argent(a.economie)),
        a.paiementsEnMoins ? h('small', { class: 'detail' }, tempsGagne(a.paiementsEnMoins, freq)) : null),
      h('div', { class: 'pleine' }, h('small', {}, `Paiement régulier : ${argent(a.p.pret.paiement)} ${FREQUENCES[freq].toLowerCase()}`))),
    h('div', { class: 'ligne-parjour' }, `🏁 Dernier paiement : ${finTexte(a)}`,
      ecart ? h('small', { class: ecart.classe }, h('br'), ecart.texte) : null),
    a.renouv !== null && a.renouv > a.auj ? h('div', { class: 'ligne-epicerie' },
      h('span', {}, `🔁 Renouvellement ${dateCourte(a.p.pret.renouvellement)}`),
      h('span', {}, `solde ≈ ${argent(a.complet.reperes[a.renouv].solde)}`)) : null));
  racine.append(boutonModifier);

  // Simulateur (n'enregistre rien)
  ajouterSimulateur(racine, pret, a);

  // Paiements supplémentaires
  const lignesExtras = [...a.extras].reverse().map(e => ligne(`${dateCourte(e.date)} · ${argent(e.montant)}`,
    `−${argent(e.economie)} d'intérêts${e.paiementsEnMoins ? ' · ' + pluriel(e.paiementsEnMoins, 'paiement') + ' de moins' : ''}`));
  racine.append(section('💸 Paiements supplémentaires',
    ...(lignesExtras.length ? lignesExtras : [h('p', { class: 'aide' }, 'Aucun pour l\'instant.')]),
    lignesExtras.length ? h('div', { class: 'ligne-total' }, h('strong', {}, `Cumulatif : ${argent(verseExtra(a))} remboursés`),
      h('strong', { class: 'positif' }, `−${argent(a.economie)}`), h('small', {}, tempsGagne(a.paiementsEnMoins, freq))) : null));

  // Taux et relevés
  const taux = enfants(pretId, 'taux').sort((x, y) => y.date.localeCompare(x.date));
  racine.append(section('📈 Taux', ...taux.map(t => ligne(`${pourcent(t.taux)} · ${METHODES_COURT[t.methode] || 'chaque jour'}`, `à partir du ${dateLongue(t.date)}`))));
  const ajusts = enfants(pretId, 'ajustement').sort((x, y) => y.date.localeCompare(x.date));
  if (ajusts.length) racine.append(section('🧾 Soldes des relevés', ...ajusts.map(r => ligne(`${dateCourte(r.date)} · ${argent(r.montant)}`, 'Solde du relevé'))));

  // Tableau par année
  racine.append(section('📅 Tableau par année', tableauAnnees(a, freq)));
  return racine;
}

/** Simulateur « Et si je payais… » (n'enregistre rien) + bouton bleu vers la fenêtre de dépense. */
function ajouterSimulateur(racine, pret, a) {
  const sim = blocPrevision(pret, a);
  const ajouterAuxDepenses = () => {
    const m = lireMontant(sim.montant.value);
    if (!m || m <= 0) return toast('Entre un montant', 'erreur');
    if (!valide(sim.date.value) || sim.date.value <= pret.date) return toast('Date invalide', 'erreur');
    const dette = categorieDette();
    ouvrirSaisie({ type: 'depense', prerempli: { montant: m, date: sim.date.value, commerce: pret.nom || 'Prêt',
      categorie: dette.categorie, sousCategorie: dette.sousCategorie, note: `Paiement extra – ${pret.nom || 'prêt'}`, pretId: pret.id } });
  };
  racine.append(section('🧮 Et si je payais…', h('div', { class: 'formulaire' }, champ('Montant', sim.montant), champ('Date', sim.date), sim.prevision,
      h('button', { type: 'button', class: 'btn bouton-bleu large', onclick: ajouterAuxDepenses }, '✅ Ajouter ce paiement à mes dépenses')),
    h('p', { class: 'aide' }, 'Simulation seulement : rien n\'est enregistré tant que tu n\'appuies pas sur le bouton bleu. Il ouvre la fenêtre de dépense déjà remplie.')));
}

/** Écran d'une marge de crédit (lecture seule + simulateur). */
function ecranMarge(pret, a, racine, boutonModifier) {
  const rep = a.complet.reperes[a.auj];
  const tauxActuel = enfants(pret.id, 'taux').sort((x, y) => x.date.localeCompare(y.date)).filter(t => t.date <= aujourdhui()).pop()
    || enfants(pret.id, 'taux').sort((x, y) => x.date.localeCompare(y.date))[0];
  racine.append(h('section', { class: 'carte' },
    h('div', { class: 'deux-col' },
      h('div', {}, h('small', {}, 'Solde aujourd\'hui (calculé)'), h('strong', {}, argent(rep.solde))),
      h('div', {}, h('small', {}, 'Taux actuel'), h('strong', {}, tauxActuel ? pourcent(tauxActuel.taux) : '—'), h('small', { class: 'detail' }, 'chaque jour, sans intérêts sur les intérêts')),
      h('div', {}, h('small', {}, 'Intérêts accumulés ce mois-ci'), h('strong', {}, argent(rep.accumule || 0)), h('small', { class: 'detail' }, 'prélevés le 1er du mois')),
      h('div', {}, h('small', {}, 'Intérêts économisés à ce jour'), h('strong', { class: 'positif' }, argent(a.economie)), h('small', { class: 'detail' }, ['tous tes paiements', depuisRemise(a), parJourTexte(a)].filter(Boolean).join(' · '))),
      h('div', { class: 'pleine' }, h('small', {}, 'Paiements : ' + (fixesDeMarge(pret).map(f => `${argent(montantFixe(f, aujourdhui()))} ${libelleFrequence(f.frequence).toLowerCase()}`).join(' + ') || 'aucun')))),
    h('div', { class: 'ligne-parjour' }, `🏁 Remboursée : ${finTexte(a)}`)));
  racine.append(boutonModifier);
  ajouterSimulateur(racine, pret, a);
  const lignesExtras = [...a.extras].reverse().map(e => griser(ligne(`${dateCourte(e.date)} · ${argent(e.montant)}`, detailExtra(a, e)), e));
  racine.append(section('💸 Paiements supplémentaires', ...(lignesExtras.length ? lignesExtras : [h('p', { class: 'aide' }, 'Aucun pour l\'instant.')])));
  const retraits = enfants(pret.id, 'retrait').sort((x, y) => y.date.localeCompare(x.date));
  if (retraits.length) racine.append(section('➕ Retraits sur la marge', ...retraits.map(r => ligne(`${dateCourte(r.date)} · ${argent(r.montant)}`, detailRetrait(r, 'Retrait')))));
  const mensuels = a.complet.mensuels.filter(m => depuisJour(m.jour) <= aujourdhui()).slice(-6).reverse();
  if (mensuels.length) racine.append(section('💵 Intérêts prélevés', ...mensuels.map(m => ligne(`${dateCourte(depuisJour(m.jour))} · ${argent(m.interet)}`, 'Prélevés dans le compte'))));
  racine.append(section('📅 Tableau par année', tableauAnnees(a, 'mensuel')));
  return racine;
}

function tableauAnnees(a, freq) {
  const annees = new Map();
  for (const l of a.complet.lignes) {
    const an = depuisJour(l.jour).slice(0, 4);
    const x = annees.get(an) || { interets: 0, capital: 0, extra: 0, solde: 0, lignes: [] };
    x.interets += l.interet; x.capital += l.capital; x.extra += l.extra; x.solde = l.solde; x.lignes.push(l);
    annees.set(an, x);
  }
  const corps = h('tbody', {});
  for (const [an, x] of annees) {
    corps.append(h('tr', { class: an === aujourdhui().slice(0, 4) ? 'courant' : '', onclick: () => voirAnnee(an, x) },
      h('td', {}, an), h('td', {}, argent(x.interets)), h('td', {}, argent(x.capital + x.extra)), h('td', {}, argent(x.solde))));
  }
  return h('div', {},
    h('table', { class: 'tableau' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Année'), h('th', {}, 'Intérêts'), h('th', {}, 'Capital'), h('th', {}, 'Solde fin'))),
      corps),
    h('p', { class: 'aide' }, 'Touche une année pour voir chaque paiement. Capital = paiements réguliers + supplémentaires.'));
}

function voirAnnee(an, x) {
  feuille(`Paiements ${an}`, corps => {
    const tb = h('tbody', {});
    for (const l of x.lignes) {
      tb.append(h('tr', { class: l.extra ? 'extra' : '' },
        h('td', {}, dateCourte(depuisJour(l.jour)).replace(/ \d{4}$/, '')),
        h('td', {}, l.interet ? argent(l.interet) : ''),
        h('td', {}, argent(l.capital + l.extra)),
        h('td', {}, argent(l.solde))));
    }
    corps.append(h('table', { class: 'tableau' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Intérêts'), h('th', {}, 'Capital'), h('th', {}, 'Solde'))), tb),
      h('p', { class: 'aide' }, `Total ${an} : ${argent(x.interets)} d'intérêts, ${argent(x.capital + x.extra)} de capital`
        + (x.extra ? ` (dont ${argent(x.extra)} en paiements supplémentaires, lignes en vert)` : '') + '.'));
  });
}

// ------------------------------------------------------------------ paiement supplémentaire
/** Champs montant + date et prévision en direct (simulateur et formulaire d'ajout). */
function blocPrevision(pret, a, autofocus = false) {
  const montant = champMontant('', autofocus ? { autofocus: true } : {});
  const date = h('input', { type: 'date', value: aujourdhui(), min: pret.date });
  const prevision = h('div', { class: 'prevision' });
  const maj = () => {
    const m = lireMontant(montant.value);
    if (!m || m <= 0 || !valide(date.value)) { prevision.replaceChildren(h('small', {}, 'Entre un montant pour voir la prévision.')); return; }
    if (date.value <= pret.date) { prevision.replaceChildren(h('small', { class: 'negatif' }, 'La date doit être après le point de départ du prêt.')); return; }
    const r = apercu(a, m, date.value);
    prevision.replaceChildren(
      h('div', { class: 'gros-economie' }, `−${argent(r.economie)}`), h('small', {}, 'd\'intérêts économisés'),
      h('ul', {},
        gain(a, r) ? h('li', {}, gain(a, r)) : null,
        h('li', {}, `${a.p.pret.marge ? 'Remboursée' : 'Dernier paiement'} : ${r.finJamais ? 'jamais' : dateLongue(depuisJour(r.fin))}`),
        r.soldeRenouv !== null && a.renouv > a.auj ? h('li', {}, `Solde au renouvellement : ${argent(r.soldeRenouv)}`) : null,
        a.remise && date.value <= a.remise ? h('li', {}, `Ne comptera pas dans le cumulatif : la date doit être après la remise à zéro du ${dateCourte(a.remise)}`)
          : a.p.pret.marge ? h('li', {}, `≈ ${argent(m * tauxAu(a.p, versJour(date.value)).taux / 100 / 365)} d'intérêts économisés de plus chaque jour à partir de cette date`)
          : h('li', {}, `Cumulatif après ce paiement : ${argent(verseExtra(a) + m)} remboursés en extra → ${argent(a.economie + r.economie)} d'intérêts économisés`)));
  };
  montant.addEventListener('input', maj);
  date.addEventListener('input', maj);
  maj();
  return { montant, date, prevision };
}

function ajouterExtra(pret, a, apres) {
  feuille('➕ Paiement supplémentaire', (corps, fermer) => {
    const { montant, date, prevision } = blocPrevision(pret, a, true);
    const depense = h('input', { type: 'checkbox', checked: true });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const m = lireMontant(montant.value);
      if (!m || m <= 0) return toast('Montant invalide', 'erreur');
      if (!valide(date.value) || date.value <= pret.date) return toast('Date invalide', 'erreur');
      const extra = { id: uuid(), pretId: pret.id, genre: 'extra', date: date.value, montant: m, transactionId: '', note: '' };
      if (depense.checked) {
        const tid = uuid();
        await sauver('Transactions', {
          id: tid, factureId: tid, date: date.value, mois: date.value.slice(0, 7), type: 'depense',
          ...categorieDepense(pret), commerce: pret.nom || 'Prêt',
          montant: m, source: 'pret', refId: pret.id, statut: 'confirme', saisiPar: E.moi, note: 'Paiement supplémentaire', historiqueMontant: ''
        });
        extra.transactionId = tid;
      }
      await enregistrer(extra);
      fermer();
      toast('Paiement supplémentaire enregistré ✓');
      if (apres) apres();
    } },
      champ('Montant', montant),
      champ('Date', date),
      prevision,
      h('label', { class: 'case' }, depense, `Ajouter aussi comme dépense (${categorieDepense(pret).categorie}${categorieDepense(pret).sousCategorie ? ' › ' + categorieDepense(pret).sousCategorie : ''})`),
      h('div', { class: 'rangee-boutons' }, h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

/** Catégorie d'une dépense de paiement (prêt : la sienne ; marge : celle de sa dépense fixe principale). */
function categorieDepense(pret) {
  const f = estMarge(pret) ? fixeDuPret(pret) : null;
  if (f) return { categorie: f.categorie, sousCategorie: f.sousCategorie || '' };
  return { categorie: pret.categorie || 'Logement', sousCategorie: pret.sousCategorie || '' };
}

function voirExtra(pret, e, apres) {
  feuille('Paiement supplémentaire', (corps, fermer) => {
    const tx = e.transactionId && E.transactions.find(t => t.id === e.transactionId && !t.supprime);
    corps.append(
      h('p', {}, h('strong', {}, `${argent(e.montant)} le ${dateLongue(e.date)}`)),
      e.avantRemise ? h('p', {}, 'Ce paiement a été fait avant la remise à zéro : il ne compte plus dans les intérêts économisés. Ton solde en tient toujours compte.')
        : e.aVenir ? h('p', {}, 'Paiement à venir : il commencera à faire économiser des intérêts à sa date.')
        : h('p', {}, estMarge(pret) ? 'Intérêts économisés à ce jour : ' : 'Intérêts économisés : ', h('strong', { class: 'positif' }, argent(e.economie)),
        estMarge(pret) ? (e.joursGagnes ? ' · ' + pluriel(e.joursGagnes, 'jour') + ' plus tôt' : '') : e.paiementsEnMoins ? ` · ${pluriel(e.paiementsEnMoins, 'paiement')} de moins` : ''),
      e.avantRemise || e.aVenir ? '' : h('p', { class: 'aide' }, estMarge(pret)
        ? 'Chaque jour depuis ce paiement, le solde de la marge est plus bas de ce montant, donc les intérêts du jour aussi. C\'est le total de ces petites économies jusqu\'à aujourd\'hui.'
        : 'L\'économie de chaque paiement est calculée en plus des paiements faits avant lui, jusqu\'à la fin du prêt (avec le taux actuel pour la suite).'),
      h('p', { class: 'aide' }, tx ? 'Une dépense correspondante est dans ton budget.' : 'Aucune dépense liée dans le budget.'),
      h('div', { class: 'rangee-boutons' },
        h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer(tx ? 'Supprimer ce paiement supplémentaire et la dépense liée dans le budget ?' : 'Supprimer ce paiement supplémentaire ?', { oui: 'Supprimer', danger: true })) return;
          await retirer([e.id]);
          if (tx) await supprimer('Transactions', tx.id);
          fermer(); toast('Paiement supprimé');
          if (apres) apres();
        } }, 'Supprimer')));
  });
}

// ------------------------------------------------------------------ taux, relevé
function selectMethode(valeur) {
  return h('select', {}, ...Object.entries(METHODES).map(([k, v]) => h('option', { value: k, selected: k === (valeur || 'jour') }, v)));
}

function modifierTaux(pret, t, apres) {
  feuille(t ? 'Modifier le taux' : 'Changement de taux', (corps, fermer) => {
    const date = h('input', { type: 'date', value: t ? t.date : aujourdhui() });
    const taux = h('input', { type: 'text', inputmode: 'decimal', value: t ? String(t.taux).replace('.', ',') : '', placeholder: '4,515' });
    const precedent = enfants(pret.id, 'taux').sort((x, y) => y.date.localeCompare(x.date))[0];
    const methode = selectMethode(estMarge(pret) ? 'jour' : t ? t.methode : precedent ? precedent.methode : 'jour');
    if (estMarge(pret)) methode.disabled = true;
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const v = lireTaux(taux.value);
      if (v === null || v < 0 || v > 40) return toast('Taux invalide', 'erreur');
      if (!valide(date.value)) return toast('Date invalide', 'erreur');
      await enregistrer({ ...(t || { id: uuid(), pretId: pret.id, genre: 'taux' }), date: date.value, taux: v, methode: methode.value });
      fermer(); toast('Taux enregistré ✓');
      if (apres) apres();
    } },
      champ('À partir du', date, 'Premier jour où les intérêts sont calculés avec ce taux.'),
      champ('Taux annuel (%)', taux, 'Inclus l\'assurance si elle est comprise dans ton taux.'),
      champ('Calcul des intérêts', methode, 'Taux variable : chaque jour. Taux fixe d\'hypothèque : 2 fois par année. Prêt personnel ou auto : chaque mois.'),
      h('div', { class: 'rangee-boutons' },
        t && enfants(pret.id, 'taux').length > 1 ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer('Supprimer ce taux ?', { oui: 'Supprimer', danger: true })) return;
          await retirer([t.id]); fermer();
          if (apres) apres();
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

function modifierAjustement(pret, r, apres) {
  feuille('Solde d\'un relevé', (corps, fermer) => {
    const date = h('input', { type: 'date', value: r ? r.date : aujourdhui(), min: pret.date });
    const solde = champMontant(r ? r.montant : '');
    const compare = h('p', { class: 'aide' });
    const majCompare = () => {
      if (!valide(date.value) || date.value <= pret.date) { compare.textContent = ''; return; }
      const c = soldeCalcule(E.prets.filter(x => x.id === pret.id || x.pretId === pret.id), pret.id, date.value, estMarge(pret) ? paiementsMarge(pret) : null);
      const v = lireMontant(solde.value);
      compare.textContent = c === null ? '' : `Solde calculé par l'app à cette date : ${argent(c)}` + (v ? ` (écart ${argent(v - c)})` : '');
    };
    date.addEventListener('input', majCompare); solde.addEventListener('input', majCompare);
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const v = lireMontant(solde.value);
      if (!v || v < 0) return toast('Solde invalide', 'erreur');
      if (!valide(date.value) || date.value <= pret.date) return toast('La date doit être après le point de départ', 'erreur');
      await enregistrer({ ...(r || { id: uuid(), pretId: pret.id, genre: 'ajustement' }), date: date.value, montant: v });
      fermer(); toast('Solde du relevé enregistré ✓');
      if (apres) apres();
    } },
      champ('Date du relevé', date),
      champ('Solde à la fin de cette journée', solde, 'Le solde affiché par ta banque après les paiements de ce jour-là.'),
      compare,
      h('div', { class: 'rangee-boutons' },
        r ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          await retirer([r.id]); fermer();
          if (apres) apres();
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
    majCompare();
  });
}

// ------------------------------------------------------------------ prêt détaillé dans la fiche d'une dépense fixe
/** Fréquences que le calcul des intérêts sait faire. */
export const FREQ_PRET = ['hebdo', '2sem', 'mensuel'];
/** Prêt détaillé relié à une dépense fixe (ou null). */
export const pretDeFixe = fixeId => E.prets.find(p => p.genre === 'pret' && !p.supprime && idsFixes(p)[0] === fixeId) || null;

/** Enregistre dans Prets et met aussi E.prets à jour tout de suite (la fiche ouverte se redessine sans attendre). */
async function enregistrer(recs) {
  const liste = Array.isArray(recs) ? recs : [recs];
  await sauver('Prets', liste);
  const quand = new Date().toISOString();
  E.prets = E.prets.filter(x => !liste.some(r => r.id === x.id)).concat(liste.map(r => ({ supprime: false, ...r, modifieLe: quand })));
  await majInteretsMarge();
  synchroniserBientot();
}
async function retirer(ids) {
  if (!ids.length) return;
  await supprimer('Prets', ids);
  const quand = new Date().toISOString();
  E.prets = E.prets.map(x => ids.includes(x.id) ? { ...x, supprime: true, modifieLe: quand } : x);
  await majInteretsMarge();
  synchroniserBientot();
}

/** Champs propres au prêt (point de départ, solde, taux de départ, renouvellement, fin prévue). */
export function champsPret(pret) {
  const depart = h('input', { type: 'date', value: pret ? pret.date : aujourdhui() });
  const solde = champMontant(pret ? pret.montant : '');
  const taux = h('input', { type: 'text', inputmode: 'decimal', placeholder: '4,515' });
  const methode = selectMethode('jour');
  const renouvellement = h('input', { type: 'date', value: pret ? pret.renouvellement || '' : '' });
  const finPrevue = h('input', { type: 'date', value: pret ? pret.finPrevue || '' : '' });
  const element = h('div', { class: 'bloc-quand' }, h('span', { class: 'titre-bloc' }, '🏦 Prêt détaillé'),
    champ('Point de départ', depart, 'Une date de ton relevé (par exemple le jour d\'un paiement).'),
    champ('Solde à cette date', solde, 'Le solde à la fin de cette journée, après le paiement s\'il y en a un.'),
    pret ? null : champ('Taux annuel (%)', taux, 'Inclus l\'assurance si elle est comprise dans ton taux. Les changements de taux s\'ajoutent ensuite.'),
    pret ? null : champ('Calcul des intérêts', methode, 'Taux variable : chaque jour. Taux fixe d\'hypothèque : 2 fois par année. Prêt personnel ou auto : chaque mois.'),
    champ('Date de renouvellement (facultatif)', renouvellement),
    champ('Fin prévue du prêt (facultatif)', finPrevue, 'Ex. la fin de l\'amortissement de 25 ans, pour comparer.'));
  function lire() {
    const s = lireMontant(solde.value), t = lireTaux(taux.value);
    if (!valide(depart.value)) return { erreur: 'Prêt : date du point de départ invalide' };
    if (!s || s <= 0) return { erreur: 'Prêt : solde invalide' };
    if (!pret && (t === null || t < 0 || t > 40)) return { erreur: 'Prêt : taux invalide' };
    return { date: depart.value, montant: s, taux: t, methode: methode.value, renouvellement: renouvellement.value || '', finPrevue: finPrevue.value || '' };
  }
  return { element, lire };
}

/** Enregistre le prêt d'une dépense fixe : paiement, fréquence, date et catégorie viennent de la dépense fixe. */
export async function enregistrerPretDeFixe(fx, pret, v, paiement) {
  const id = pret ? pret.id : uuid();
  await enregistrer({ ...(pret || {}), id, pretId: id, genre: 'pret', nom: fx.nom, date: v.date, montant: v.montant, paiement,
    frequence: fx.frequence, reference: fx.dateReference, categorie: fx.categorie, sousCategorie: fx.sousCategorie,
    renouvellement: v.renouvellement, finPrevue: v.finPrevue, fixeId: fx.id, methode: '' });
  if (!pret) await enregistrer({ id: uuid(), pretId: id, genre: 'taux', date: v.date, taux: v.taux, methode: v.methode });
  return id;
}
/** Retire un prêt et ses taux, relevés et paiements supplémentaires (les dépenses du budget restent). */
export async function retirerPret(pretId) {
  await retirer(E.prets.filter(r => !r.supprime && (r.id === pretId || r.pretId === pretId)).map(r => r.id));
}

/** Sections de la fiche : paiements supplémentaires, taux, relevés (se redessinent après chaque changement). */
export function sectionsPret(pretId) {
  const boite = h('div', { class: 'sections-pret' });
  const dessiner = () => {
    const pret = E.prets.find(r => r.id === pretId && !r.supprime);
    boite.replaceChildren();
    if (!pret) return;
    const a = analyse(pretId);
    if (!a) { boite.append(h('p', { class: 'aide' }, 'Complète le prêt (point de départ, solde, paiement) pour voir le calcul.')); return; }
    const freq = a.p.pret.frequence;
    const extras = [...a.extras].reverse().map(e => rangee(`${dateCourte(e.date)} · ${argent(e.montant)}`,
      `−${argent(e.economie)} d'intérêts${e.paiementsEnMoins ? ' · ' + pluriel(e.paiementsEnMoins, 'paiement') + ' de moins' : ''}`,
      () => voirExtra(pret, e, dessiner)));
    const taux = enfants(pretId, 'taux').sort((x, y) => y.date.localeCompare(x.date));
    const ajusts = enfants(pretId, 'ajustement').sort((x, y) => y.date.localeCompare(x.date));
    boite.append(
      h('div', { class: 'ligne-total' }, h('span', {}, `Solde aujourd'hui : ${argent(a.complet.reperes[a.auj].solde)}`),
        h('strong', { class: 'positif' }, `−${argent(a.economie)} d'intérêts`)),
      h('button', { type: 'button', class: 'btn primaire large', onclick: () => ajouterExtra(pret, a, dessiner) }, '➕ Paiement supplémentaire'),
      section('💸 Paiements supplémentaires', ...(extras.length ? extras : [h('p', { class: 'aide' }, 'Aucun pour l\'instant.')]),
        extras.length ? h('div', { class: 'ligne-total' }, h('strong', {}, `Cumulatif : ${argent(verseExtra(a))} remboursés`),
          h('strong', { class: 'positif' }, `−${argent(a.economie)}`), h('small', {}, tempsGagne(a.paiementsEnMoins, freq))) : null),
      section('📈 Taux', ...taux.map(t => rangee(`${pourcent(t.taux)} · ${METHODES_COURT[t.methode] || 'chaque jour'}`, `à partir du ${dateLongue(t.date)}`, () => modifierTaux(pret, t, dessiner))),
        h('button', { type: 'button', class: 'btn lien', onclick: () => modifierTaux(pret, null, dessiner) }, '➕ Changement de taux'),
        h('p', { class: 'aide' }, 'Le paiement ne change pas : quand le taux monte, c\'est la durée qui s\'allonge.')),
      section('🧾 Ajuster au relevé', ...ajusts.map(r => rangee(`${dateCourte(r.date)} · ${argent(r.montant)}`, 'Solde du relevé', () => modifierAjustement(pret, r, dessiner))),
        h('button', { type: 'button', class: 'btn lien', onclick: () => modifierAjustement(pret, null, dessiner) }, '➕ Entrer le solde d\'un relevé'),
        h('p', { class: 'aide' }, 'Si le solde de ta banque diffère un peu du calcul, entre-le ici : la suite part du vrai solde.')),
      sectionInterets(pret, dessiner));
  };
  dessiner();
  return boite;
}

/** Premier paiement régulier à partir de « depuis » (même rythme que la date de référence). */
function prochainPaiement(ref, freq, depuis) {
  if (freq === 'mensuel') {
    const jour = +ref.slice(8, 10);
    let [a, m] = [+depuis.slice(0, 4), +depuis.slice(5, 7)];
    for (;;) {
      const der = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const d = `${a}-${String(m).padStart(2, '0')}-${String(Math.min(jour, der)).padStart(2, '0')}`;
      if (d >= depuis) return d;
      m++; if (m > 12) { m = 1; a++; }
    }
  }
  const pas = freq === '2sem' ? 14 : 7, r = versJour(ref), f = versJour(depuis);
  return depuisJour(r + Math.ceil((f - r) / pas) * pas);
}

/** Ancien prêt (v20-v24) sans dépense fixe : en choisir une ou en créer une. */
function relierPret(pret) {
  feuille('Relier à une dépense fixe', (corps, fermer) => {
    const libres = E.fixes.filter(f => !f.supprime && !pretDeFixe(f.id));
    const choix = h('select', {}, h('option', { value: '__creer' }, 'Créer une dépense fixe avec ce prêt'),
      ...libres.map(f => h('option', { value: f.id }, `${f.nom} (${argent(montantFixe(f, aujourdhui()))})`)));
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      let id = choix.value;
      if (id === '__creer') {
        const freq = FREQ_PRET.includes(pret.frequence) ? pret.frequence : 'mensuel';
        const pm = Number(pret.paiement) || 0;
        const rec = { id: uuid(), nom: pret.nom || 'Prêt', categorie: pret.categorie || 'Logement', sousCategorie: pret.sousCategorie || '',
          montant: pm, frequence: freq, moisPaiement: '', dateReference: prochainPaiement(valide(pret.reference) ? pret.reference : pret.date, freq, aujourdhui()),
          historique: JSON.stringify([{ du: '2000-01-01', montant: pm }]), motsCles: '', actif: true, jourOuvrable: freq === 'mensuel' ? 'suivant' : '' };
        await sauver('DepensesFixes', rec);
        E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
        await rafraichirPrevus(rec.id);
        id = rec.id;
      }
      await enregistrer({ ...pret, fixeId: id });
      fermer(); toast('Prêt relié ✓');
    } },
      champ('Dépense fixe', choix, 'Le paiement régulier du prêt (montant, fréquence, date) vient de cette dépense fixe dans Récurrents.'),
      h('div', { class: 'rangee-boutons' }, h('button', { type: 'submit', class: 'btn primaire' }, 'Relier'))));
  });
}

// ------------------------------------------------------------------ paiement supplémentaire entré avec le ＋ (case bleue, v2.03)
const estDette = s => normaliser(s).toLowerCase().trim() === 'remboursement dette';
/** Catégorie « Remboursement dette » de la liste (Finances par défaut). */
export function categorieDette() {
  for (const [c, sous] of categoriesPar('depense')) { const s = sous.find(estDette); if (s) return { categorie: c, sousCategorie: s }; }
  return { categorie: 'Finances', sousCategorie: 'Remboursement dette' };
}
/**
 * Prêts proposés dans la fenêtre du ＋ pour cette catégorie et cette date.
 * Retourne { prets, coche } : coche = cochée d'avance (Remboursement dette), décochée pour la catégorie du prêt lui-même.
 */
export function pretsPourDepense(categorie, sousCategorie, date) {
  const tous = pretsListe().filter(p => !date || date > p.date);
  if (estDette(sousCategorie)) return { prets: tous, coche: true };
  const memeCat = (c, s) => c === categorie && (s || '') === (sousCategorie || '');
  return { prets: tous.filter(p => estMarge(p) ? fixesDeMarge(p).some(f => memeCat(f.categorie, f.sousCategorie)) : memeCat(p.categorie, p.sousCategorie)), coche: false };
}
export async function ajouterExtraDepuisDepense(pret, date, montant, transactionId) {
  await enregistrer({ id: uuid(), pretId: pret.id, genre: 'extra', date, montant, transactionId, note: '' });
}

/** Total des intérêts économisés et des paiements supplémentaires (carte de l'Accueil), ou null s'il n'y a aucun prêt. */
export function resumeEcon() {
  const prets = pretsListe();
  if (!prets.length) return null;
  let total = 0, verse = 0;
  for (const p of prets) { const a = analyse(p.id, false); if (a) { total += a.economie; verse += verseExtra(a); } }
  return { total, verse };
}

// ------------------------------------------------------------------ marge de crédit (v2.04)
const estInteretsEtFrais = s => normaliser(s).replace(/[^a-z ]/g, '').trim() === 'interets et frais';
/** Catégorie « Intérêts et frais » de la liste (Finances par défaut). */
function categorieInterets() {
  for (const [c, sous] of categoriesPar('depense')) { const s = sous.find(estInteretsEtFrais); if (s) return { categorie: c, sousCategorie: s }; }
  return { categorie: 'Finances', sousCategorie: 'Intérêts et frais' };
}

/** Champs propres à la marge : point de départ, solde, taux de départ, catégorie des intérêts. */
export function champsMarge(pret) {
  const depart = h('input', { type: 'date', value: pret ? pret.date : aujourdhui() });
  const solde = champMontant(pret ? pret.montant : '');
  const taux = h('input', { type: 'text', inputmode: 'decimal', placeholder: '7,2' });
  const ci = pret && pret.categorie ? { categorie: pret.categorie, sousCategorie: pret.sousCategorie } : categorieInterets();
  const cat = selectCategorie('depense', ci.categorie + SEP + (ci.sousCategorie || ''));
  const element = h('div', { class: 'bloc-quand' }, h('span', { class: 'titre-bloc' }, '💳 Marge de crédit'),
    champ('Point de départ', depart, 'Une date de ton relevé.'),
    champ('Solde à cette date', solde, 'Le montant dû à la fin de cette journée (sans les intérêts).'),
    pret ? null : champ('Taux annuel (%)', taux, 'Les changements de taux s\'ajoutent ensuite.'),
    champ('Catégorie des intérêts', cat, 'Le 1er du mois, les intérêts du mois précédent apparaissent dans Mouvements dans cette catégorie.'));
  function lire() {
    const s = lireMontant(solde.value), t = lireTaux(taux.value);
    if (!valide(depart.value)) return { erreur: 'Marge : date du point de départ invalide' };
    if (s === null || s < 0) return { erreur: 'Marge : solde invalide' };
    if (!pret && (t === null || t < 0 || t > 40)) return { erreur: 'Marge : taux invalide' };
    if (!cat.value) return { erreur: 'Marge : choisis la catégorie des intérêts' };
    return { date: depart.value, montant: s, taux: t, ...decouper(cat.value) };
  }
  return { element, lire };
}

/** Enregistre la marge d'une dépense fixe (paiement principal) ; garde ses autres paiements. */
export async function enregistrerMargeDeFixe(fx, pret, v) {
  const id = pret ? pret.id : uuid();
  const autres = pret && estMarge(pret) ? idsFixes(pret).slice(1) : [];
  await enregistrer({ ...(pret || {}), id, pretId: id, genre: 'pret', methode: 'marge', nom: fx.nom, date: v.date, montant: v.montant,
    paiement: '', frequence: '', reference: '', renouvellement: '', finPrevue: '', categorie: v.categorie, sousCategorie: v.sousCategorie,
    fixeId: [fx.id, ...autres].join(',') });
  if (!pret) await enregistrer({ id: uuid(), pretId: id, genre: 'taux', date: v.date, taux: v.taux, methode: 'jour' });
  return id;
}
/** Retire une marge : ses données et ses paiements secondaires (dépenses fixes). Les dépenses du budget restent. */
export async function retirerMarge(pret) {
  for (const fid of idsFixes(pret).slice(1)) {
    await supprimer('DepensesFixes', fid);
    E.fixes = E.fixes.filter(x => x.id !== fid);
    await rafraichirPrevus(fid);
  }
  await retirerPret(pret.id);
}

/** Sections de la fiche d'une marge : paiements, paiements supplémentaires, retraits, taux, relevés. */
export function sectionsMarge(pretId) {
  const boite = h('div', { class: 'sections-pret' });
  const dessiner = () => {
    const pret = E.prets.find(r => r.id === pretId && !r.supprime);
    boite.replaceChildren();
    if (!pret) return;
    const a = analyse(pretId);
    boite.append(...[
      a ? h('div', { class: 'ligne-total' }, h('span', {}, `Solde aujourd'hui : ${argent(a.complet.reperes[a.auj].solde)}`),
        h('strong', { class: 'positif' }, `${a.economie ? '−' : ''}${argent(a.economie)} d'intérêts à ce jour${a.remise ? ' ' + depuisRemise(a) : ''}`)) : null,
      a ? h('button', { type: 'button', class: 'btn primaire large', onclick: () => ajouterExtra(pret, a, dessiner) }, '➕ Paiement supplémentaire') : null,
      a ? section('💸 Paiements supplémentaires', ...(a.extras.length ? [...a.extras].reverse().map(e => griser(rangee(`${dateCourte(e.date)} · ${argent(e.montant)}`,
        detailExtra(a, e), () => voirExtra(pret, e, dessiner)), e)) : [h('p', { class: 'aide' }, 'Aucun pour l\'instant.')])) : null,
      section('➕ Retraits sur la marge', ...enfants(pretId, 'retrait').sort((x, y) => y.date.localeCompare(x.date))
        .map(r => rangee(`${dateCourte(r.date)} · ${argent(r.montant)}`, detailRetrait(r, 'Le solde augmente'), () => modifierRetrait(pret, r, dessiner))),
        h('button', { type: 'button', class: 'btn lien', onclick: () => modifierRetrait(pret, null, dessiner) }, '➕ Retrait sur la marge'),
        h('p', { class: 'aide' }, 'Quand tu reprends de l\'argent sur la marge. Le retrait n\'apparaît pas dans Mouvements.')),
      section('📈 Taux', ...enfants(pretId, 'taux').sort((x, y) => y.date.localeCompare(x.date)).map(t => rangee(`${pourcent(t.taux)} · chaque jour`, `à partir du ${dateLongue(t.date)}`, () => modifierTaux(pret, t, dessiner))),
        h('button', { type: 'button', class: 'btn lien', onclick: () => modifierTaux(pret, null, dessiner) }, '➕ Changement de taux')),
      section('🧾 Ajuster au relevé', ...enfants(pretId, 'ajustement').sort((x, y) => y.date.localeCompare(x.date)).map(r => rangee(`${dateCourte(r.date)} · ${argent(r.montant)}`, 'Solde du relevé', () => modifierAjustement(pret, r, dessiner))),
        h('button', { type: 'button', class: 'btn lien', onclick: () => modifierAjustement(pret, null, dessiner) }, '➕ Entrer le solde d\'un relevé')),
      sectionInterets(pret, dessiner)].filter(Boolean));
  };
  dessiner();
  return boite;
}

/** Zone bleue « 💸 Paiements » de la fiche d'une marge : une carte par paiement + ➕ Ajouter un paiement + total (v2.06). */
export function zonePaiementsMarge(pretId) {
  const boite = h('div', { class: 'zone-paiements' });
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const dessiner = () => {
    const pret = E.prets.find(r => r.id === pretId && !r.supprime);
    boite.replaceChildren();
    if (!pret) return;
    const fixes = fixesDeMarge(pret);
    const cartes = fixes.map((f, i) => {
      const { date: p, montant: mp, ensuite } = montantProchain(f), premier = premierPaiement(f);
      const jour = ['hebdo', '2sem'].includes(f.frequence) && premier ? JOURS[new Date(premier + 'T12:00').getDay()] + ' · ' : '';
      return h('button', { type: 'button', class: 'carte-paiement', onclick: () => modifierPaiementMarge(pret, f, dessiner, i === 0) },
        h('span', {}, h('strong', {}, argent(mp)), ' ' + libelleFrequence(f.frequence).toLowerCase(),
          h('small', {}, jour + (p ? 'prochain : ' + dateCourte(p) : 'aucun à venir')
            + (ensuite ? ` · ${argent(Number(ensuite.montant))} dès le ${dateCourte(ensuite.du)}` : ''))),
        h('span', { class: 'chevron' }, '›'));
    });
    // Total : même fréquence → « par semaine » ; sinon moyenne par mois sur les 12 prochains mois.
    const freqs = new Set(fixes.map(f => f.frequence));
    let total = '';
    if (fixes.length > 1) {
      const NOMS = { hebdo: 'par semaine', '2sem': 'aux 2 semaines', mensuel: 'par mois' };
      if (freqs.size === 1 && NOMS[fixes[0].frequence]) total = `Total : ${argent(fixes.reduce((s, f) => s + montantProchain(f).montant, 0))} ${NOMS[fixes[0].frequence]}`;
      else {
        let somme = 0;
        for (let m = moisCourant(), i = 0; i < 12; m = decalerMois(m, 1), i++) for (const f of fixes) for (const d of datesFixe(f, m)) somme += montantFixe(f, d);
        total = `Total : ≈ ${argent(somme / 12)} par mois`;
      }
    }
    boite.append(...[h('span', { class: 'titre-bloc' }, '💸 Paiements'), ...cartes,
      h('button', { type: 'button', class: 'btn lien', onclick: () => modifierPaiementMarge(pret, null, dessiner) }, '➕ Ajouter un paiement'),
      total ? h('small', {}, total) : null,
      h('small', {}, 'Chaque paiement apparaît dans Mouvements. Touche une carte pour changer son montant ou sa fréquence.')].filter(Boolean));
  };
  dessiner();
  return boite;
}

/** Ajouter ou modifier un paiement d'une marge (dépense fixe reliée). Le premier ne peut pas être retiré. */
function modifierPaiementMarge(pret, f, apres, premier = false) {
  const nouveau = !f;
  const principal = fixeDuPret(pret);
  f = f || { id: uuid(), nom: pret.nom, categorie: principal ? principal.categorie : 'Finances', sousCategorie: principal ? principal.sousCategorie : '',
    montant: '', frequence: 'hebdo', moisPaiement: '', motsCles: '', actif: true, dateReference: '', historique: '[]', jourOuvrable: '' };
  feuille(nouveau ? '➕ Ajouter un paiement' : premier ? 'Premier paiement de la marge' : 'Paiement de la marge', (corps, fermer) => {
    const hist = historiqueDe(f);
    // v0.7.1 : le montant affiché est celui du prochain paiement, et un changement s'applique par défaut à partir de ce paiement.
    const prochainF = nouveau ? null : montantProchain(f);
    const montant = champMontant(nouveau ? '' : prochainF.montant);
    const aPartirDu = h('input', { type: 'date', value: (prochainF && prochainF.date) || aujourdhui() });
    const quand = blocQuand(f);
    // v0.7.2 : si la fréquence ou le premier paiement change, la date proposée suit le nouveau calendrier (sauf choix manuel).
    let dateManuelle = false;
    aPartirDu.addEventListener('input', () => { dateManuelle = true; });
    const suivreCalendrier = () => {
      if (nouveau || dateManuelle) return;
      const q = quand.lire();
      if (q.erreur) return;
      aPartirDu.value = prochainPaiementFixe({ ...f, ...q }) || aujourdhui();
    };
    quand.element.addEventListener('change', suivreCalendrier);
    quand.element.addEventListener('input', suivreCalendrier);
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const m = lireMontant(montant.value);
      if (!(m > 0)) return toast('Montant invalide', 'erreur');
      const q = quand.lire();
      if (q.erreur) return toast(q.erreur, 'erreur');
      let h2 = hist.length ? hist : [{ du: '2000-01-01', montant: m }];
      if (!nouveau && m !== montantFixe({ ...f, historique: h2, frequence: q.frequence }, aPartirDu.value)) {
        h2 = h2.filter(x => x.du < aPartirDu.value).concat([{ du: aPartirDu.value, montant: m }]);
        if (!h2.length || h2[0].du > '2000-01-01') h2.unshift({ du: '2000-01-01', montant: hist.length ? hist[0].montant : m });
      }
      const p = principal || {};
      const rec = { ...f, nom: p.nom || pret.nom, categorie: p.categorie || f.categorie, sousCategorie: p.sousCategorie || f.sousCategorie, montant: h2[h2.length - 1].montant, ...q, historique: JSON.stringify(h2) };
      await sauver('DepensesFixes', rec);
      E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
      await rafraichirPrevus(rec.id);
      if (nouveau) await enregistrer({ ...pret, fixeId: [...idsFixes(pret), rec.id].join(',') });
      else await majInteretsMarge();
      fermer(); toast('Paiement enregistré ✓');
      if (apres) apres();
    } },
      quand.element,
      champ('Montant par paiement', montant),
      nouveau ? null : champ('Ce montant s\'applique à partir du', aPartirDu, 'Les paiements avant cette date gardent l\'ancien montant.'),
      h('div', { class: 'rangee-boutons' },
        nouveau || premier ? null : h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer('Retirer ce paiement ? Les paiements déjà passés restent dans Mouvements.', { oui: 'Retirer', danger: true })) return;
          await supprimer('DepensesFixes', f.id);
          E.fixes = E.fixes.filter(x => x.id !== f.id);
          await rafraichirPrevus(f.id);
          await enregistrer({ ...pret, fixeId: idsFixes(pret).filter(id => id !== f.id).join(',') });
          fermer(); if (apres) apres();
        } }, 'Retirer'),
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

/** Retrait sur la marge : le solde augmente à cette date (rien dans Mouvements). */
function modifierRetrait(pret, r, apres) {
  feuille(r ? 'Retrait sur la marge' : '➕ Retrait sur la marge', (corps, fermer) => {
    const date = h('input', { type: 'date', value: r ? r.date : aujourdhui(), min: pret.date });
    const montant = champMontant(r ? r.montant : '');
    const note = h('input', { type: 'text', value: r ? r.note || '' : '', placeholder: 'Facultatif' });
    const zero = h('input', { type: 'checkbox', checked: r ? r.reference === 'zero' : true });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const m = lireMontant(montant.value);
      if (!(m > 0)) return toast('Montant invalide', 'erreur');
      if (!valide(date.value) || date.value <= pret.date) return toast('La date doit être après le point de départ', 'erreur');
      await enregistrer({ ...(r || { id: uuid(), pretId: pret.id, genre: 'retrait' }), date: date.value, montant: m, note: note.value.trim(), reference: zero.checked ? 'zero' : '' });
      fermer(); toast('Retrait enregistré ✓');
      if (apres) apres();
    } },
      champ('Date', date), champ('Montant', montant), champ('Note', note),
      h('div', { class: 'case-pret' }, h('label', { class: 'case' }, zero, ' 🔄 Recommencer les intérêts économisés à zéro'),
        h('small', {}, 'Les paiements extra faits jusqu\'à cette date ne compteront plus dans les économies. Cette case ne touche pas au solde.')),
      h('div', { class: 'rangee-boutons' },
        r ? h('button', { type: 'button', class: 'btn danger', onclick: async () => { await retirer([r.id]); fermer(); if (apres) apres(); } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

// ------------------------------------------------------------------ intérêts réels (v0.7.0)
const signe = v => (v > 0 ? '+' : v < 0 ? '−' : '') + argent(Math.abs(v));
function donneesPret(pret) {
  return { recs: E.prets.filter(x => x.id === pret.id || x.pretId === pret.id), paiements: estMarge(pret) ? paiementsMarge(pret) : null };
}
function expliquer(pret, date, montant) {
  const { recs, paiements } = donneesPret(pret);
  return expliquerInterets(recs, pret.id, date, montant, paiements);
}
/** Section « 💲 Intérêts réels » : montants de la banque entrés, avec l'écart et la raison probable. */
function sectionInterets(pret, dessiner) {
  const reels = enfants(pret.id, 'interets').sort((x, y) => y.date.localeCompare(x.date));
  return section('💲 Intérêts réels', ...reels.map(r => {
    const x = expliquer(pret, r.date, Number(r.montant));
    const detail = !x ? 'Date sans intérêts' : `Calculé ${argent(x.calcule)} · écart ${signe(x.ecart)}`
      + (Math.abs(x.ecart) > 0.01 ? ' · ' + (x.meilleure ? x.meilleure.texte : 'raison inconnue') : '');
    return rangee(`${dateCourte(r.date)} · ${argent(r.montant)}`, detail, () => modifierInterets(pret, r, dessiner));
  }),
    h('button', { type: 'button', class: 'btn lien', onclick: () => modifierInterets(pret, null, dessiner) }, '➕ Entrer les intérêts d\'un relevé'),
    h('p', { class: 'aide' }, estMarge(pret)
      ? 'Si les intérêts prélevés par ta banque diffèrent du calcul, entre le vrai montant : la dépense du mois prend ce montant et l\'app cherche pourquoi.'
      : 'Si les intérêts d\'un paiement diffèrent du calcul, entre le vrai montant : le reste du paiement rembourse le capital, et l\'app cherche pourquoi.'));
}

function modifierInterets(pret, r, apres) {
  const marge = estMarge(pret);
  const auj = aujourdhui();
  const depuis = depuisJour(Math.max(versJour(pret.date), versJour(auj) - (marge ? 400 : 200)));
  const jours = joursInterets(donneesPret(pret).recs, pret.id, depuis, auj, donneesPret(pret).paiements).reverse();
  if (r && !jours.includes(r.date)) jours.unshift(r.date);
  feuille(r ? `Intérêts du ${dateLongue(r.date)}` : 'Intérêts d\'un relevé', (corps, fermer) => {
    if (!jours.length) {
      corps.append(h('p', { class: 'aide' }, marge ? 'Aucun prélèvement d\'intérêts encore (le 1er de chaque mois).' : 'Aucun paiement encore depuis le point de départ.'));
      return;
    }
    const date = h('select', {}, ...jours.map(d => h('option', { value: d, selected: r ? d === r.date : d === jours[0] }, dateLongue(d))));
    const montant = champMontant(r ? r.montant : '');
    const note = h('input', { type: 'text', value: r?.note || '', placeholder: 'Facultatif (ex. : la banque a changé le taux le 15)' });
    const resultat = h('div', { class: 'interets-resultat' });
    const maj = () => {
      const v = lireMontant(montant.value);
      const x = expliquer(pret, date.value, v || 0);
      if (!x) { resultat.replaceChildren(); return; }
      const lignes = [
        h('div', { class: 'interets-ligne' }, h('span', {}, 'Calculé par l\'app'), h('strong', {}, argent(x.calcule))),
        h('small', { class: 'aide' }, `Période du ${dateCourte(x.debut)} au ${dateCourte(x.fin)} · taux ${pourcent(x.tauxApp)}`)];
      if (v > 0) {
        lignes.push(h('div', { class: 'interets-ligne' }, h('span', {}, 'Banque'), h('strong', {}, argent(v))),
          h('div', { class: 'interets-ligne' }, h('span', {}, 'Écart'), h('strong', { class: Math.abs(x.ecart) > 0.01 ? 'negatif' : 'positif' }, signe(x.ecart))));
        if (Math.abs(x.ecart) <= 0.01) lignes.push(h('p', { class: 'aide' }, '✓ Pas de vrai écart : une différence d\'arrondi d\'un cent au plus.'));
        else {
          lignes.push(h('h4', { class: 'interets-titre' }, '🔍 Pourquoi ? (explication probable)'));
          if (!x.meilleure) lignes.push(h('p', { class: 'aide' }, '❓ Raison inconnue : aucune explication testée ne donne ce montant.'));
          lignes.push(...x.explications.map(e => h('div', { class: 'interets-expl' + (e === x.meilleure ? ' meilleure' : '') },
            h('span', {}, (e === x.meilleure ? '✓ ' : '• ') + e.texte), h('small', {}, `→ ${argent(e.montant)}${e.ok ? ' : correspond' : ''}`))));
        }
      }
      resultat.replaceChildren(...lignes);
    };
    date.addEventListener('change', maj); montant.addEventListener('input', maj);
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const v = lireMontant(montant.value);
      if (!(v > 0)) return toast('Montant invalide', 'erreur');
      const autre = enfants(pret.id, 'interets').find(x => x.date === date.value && (!r || x.id !== r.id));
      const rec = { ...(autre || r || { id: uuid(), pretId: pret.id, genre: 'interets' }), date: date.value, montant: v, note: note.value.trim() };
      if (r && autre) await retirer([r.id]); // une seule ligne par jour
      await enregistrer(rec);
      if (marge) {
        if (r && r.date !== date.value) await remettreDepenseInterets(pret, r); // v0.7.2 : l'ancien mois reprend le montant calculé
        await majDepenseInterets(pret, date.value, v);
      }
      fermer(); toast('Intérêts réels enregistrés ✓');
      if (apres) apres();
    } },
      champ(marge ? 'Prélèvement du' : 'Paiement du', date),
      champ('Intérêts écrits par la banque', montant),
      resultat,
      champ('Note', note, 'Ce que la banque t\'a expliqué, s\'il y a lieu.'),
      h('div', { class: 'rangee-boutons' },
        r ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          await retirer([r.id]);
          if (marge) await remettreDepenseInterets(pret, r); // v0.7.2
          fermer();
          if (apres) apres();
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
    maj();
  });
}
/**
 * v0.7.2 : intérêt réel retiré (ou déplacé) : la dépense « Intérêts » confirmée de ce mois reprend le montant calculé, mais
 * seulement si elle a encore le montant de la banque (un montant changé à la main dans Mouvements est gardé).
 */
async function remettreDepenseInterets(pret, ancien) {
  const id = `int-${pret.id}-${ancien.date.slice(0, 7)}`;
  const t = E.transactions.find(x => x.id === id && !x.supprime);
  if (!t || t.statut === 'prevu' || Number(t.montant) !== Number(ancien.montant)) return;
  const o = interetsMarge().find(x => x.id === id);
  if (!o || o.montant === Number(t.montant)) return;
  const rec = { ...t, montant: o.montant };
  await sauver('Transactions', rec);
  E.transactions = E.transactions.map(x => x.id === id ? rec : x);
  synchroniserBientot();
}
/** Marge : la dépense « Intérêts » du mois prend le vrai montant, même si elle est déjà confirmée (les prévues suivent seules). */
async function majDepenseInterets(pret, date, montant) {
  const id = `int-${pret.id}-${date.slice(0, 7)}`;
  const t = E.transactions.find(x => x.id === id && !x.supprime);
  if (!t || t.statut === 'prevu' || Number(t.montant) === montant) return;
  const rec = { ...t, montant };
  await sauver('Transactions', rec);
  E.transactions = E.transactions.map(x => x.id === id ? rec : x);
  synchroniserBientot();
}

// ---------- intérêts de la marge dans Mouvements : une dépense prévue le 1er de chaque mois
/** Occurrences « Intérêts – marge » (jusqu'à 2 ans plus loin), lues par donneesCalc() → calc.occurrences(). */
function interetsMarge() {
  const res = [];
  const limite = decalerMois(moisCourant(), 24);
  for (const pret of pretsListe().filter(estMarge)) {
    const a = analyse(pret.id, false);
    if (!a) continue;
    for (const m of a.complet.mensuels) {
      const date = depuisJour(m.jour), mois = date.slice(0, 7);
      if (mois > limite || !(m.interet > 0)) continue;
      const id = `int-${pret.id}-${mois}`;
      res.push({ id, factureId: id, date, mois, type: 'depense', categorie: pret.categorie || 'Finances', sousCategorie: pret.sousCategorie || '',
        commerce: `Intérêts – ${pret.nom || 'marge'}`, montant: m.interet, source: 'fixe', refId: pret.id, statut: 'prevu', saisiPar: '',
        note: 'Calculé par l\'app (marge de crédit)' });
    }
  }
  return res;
}
/** Met à jour les intérêts déjà créés dans Transactions (encore « prévus ») quand la marge change. */
async function majInteretsMarge() {
  for (const pret of pretsListe().filter(estMarge)) {
    const [principal, ...autres] = fixesDeMarge(pret);
    if (!principal) continue;
    for (const f of autres) {
      if (f.nom === principal.nom && f.categorie === principal.categorie && (f.sousCategorie || '') === (principal.sousCategorie || '')) continue;
      const rec = { ...f, nom: principal.nom, categorie: principal.categorie, sousCategorie: principal.sousCategorie };
      await sauver('DepensesFixes', rec);
      E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
      await rafraichirPrevus(rec.id);
    }
  }
  const occ = new Map(interetsMarge().map(o => [o.id, o]));
  const maj = [];
  for (const t of E.transactions) {
    if (t.supprime || t.statut !== 'prevu' || !String(t.id).startsWith('int-')) continue;
    const o = occ.get(t.id);
    if (!o) maj.push({ ...t, supprime: true });
    else if (o.montant !== Number(t.montant) || o.categorie !== t.categorie || o.sousCategorie !== t.sousCategorie || o.commerce !== t.commerce)
      maj.push({ ...t, montant: o.montant, categorie: o.categorie, sousCategorie: o.sousCategorie, commerce: o.commerce });
  }
  if (maj.length) { await sauver('Transactions', maj); synchroniserBientot(); }
}
E.interetsMarge = interetsMarge;
E.majInteretsMarge = majInteretsMarge;
