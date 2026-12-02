// Prêts détaillés (hypothèque, prêt lié…) : paiements supplémentaires et intérêts économisés. Le calcul est dans prets-calc.js.
// v2.01 : un prêt se crée et se modifie dans la fiche de sa dépense fixe (Récurrents, type « Prêt détaillé ») ;
// l'onglet « Écon. Intérêts » est en lecture seule (+ simulateur). Un paiement supplémentaire s'entre dans la fiche
// ou avec le ＋ (dépense dans la catégorie du prêt → « C'est un paiement supplémentaire ? »).
import { h, feuille, toast, confirmer, champ, champMontant, lireMontant } from './ui.js';
import { E, rafraichirPrevus, categoriesPar } from './etat.js';
import { sauver, supprimer, uuid } from './db.js';
import { argent, aujourdhui, montantFixe, normaliser } from './calc.js';
import { ouvrirSaisie } from './saisie.js';
import { synchroniserBientot } from './sync.js';
import { modifierFixe } from './reglages.js';
import { analyser, apercu, soldeCalcule, depuisJour, versJour, valide, FREQUENCES, METHODES, METHODES_COURT } from './prets-calc.js';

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
const enfants = (pretId, genre) => E.prets.filter(r => r.pretId === pretId && r.genre === genre && !r.supprime);

// Analyse gardée en mémoire tant que les données du prêt ne changent pas (l'écran se redessine souvent).
const memo = new Map();
function analyse(pretId, detail = true) {
  // Un paiement supplémentaire dont la dépense a été supprimée dans Mouvements ne compte plus.
  const txSupprimee = id => { const t = E.transactions.find(x => x.id === id); return !!t && !!t.supprime; };
  const recs = E.prets.filter(r => (r.id === pretId || r.pretId === pretId) && !(r.genre === 'extra' && r.transactionId && txSupprimee(r.transactionId)));
  const cle = aujourdhui() + '|' + detail + '|' + recs.map(r => r.id + r.modifieLe + r.supprime).join();
  const m = memo.get(pretId);
  if (m && m.cle === cle) return m.a;
  const a = analyser(recs, pretId, aujourdhui(), { detail });
  memo.set(pretId, { cle, a });
  return a;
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
/** Somme des paiements supplémentaires d'un prêt. */
const verseExtra = a => Math.round(a.p.extras.reduce((s, e) => s + e.montant, 0) * 100) / 100;
const finTexte = a => a.complet.finJamais ? 'jamais (le paiement ne couvre pas les intérêts)' : dateLongue(depuisJour(a.complet.fin));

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
      h('div', { class: 'pret-tete' }, h('strong', {}, pret.nom || 'Prêt'), h('span', { class: 'chevron' }, '›')),
      a ? h('div', { class: 'deux-col' },
        h('div', {}, h('small', {}, 'Remboursé en extra'), h('strong', {}, argent(verseExtra(a)))),
        h('div', {}, h('small', {}, 'Intérêts économisés'), h('strong', { class: 'positif' }, argent(a.economie))),
        h('div', { class: 'pleine' }, h('small', {}, `Solde aujourd'hui : ${argent(a.complet.reperes[a.auj].solde)}`), h('br'),
          h('small', {}, 'Dernier paiement : ', finTexte(a)),
          ecart ? h('small', { class: ecart.classe }, ' · ' + ecart.texte) : null))
        : h('p', { class: 'aide' }, 'Informations incomplètes — touche pour compléter.'),
      fixeDuPret(pret) ? null : h('small', { class: 'negatif' }, '⚠ Pas relié à une dépense fixe — touche pour le relier.')));
  }
  racine.append(h('p', { class: 'aide centre' }, 'Les prêts se modifient dans Récurrents › Dépenses fixes.'));
  return racine;
}

const fixeDuPret = pret => pret.fixeId ? E.fixes.find(f => f.id === pret.fixeId && !f.supprime) || null : null;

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
        r.paiementsEnMoins ? h('li', {}, tempsGagne(r.paiementsEnMoins, a.p.pret.frequence)) : null,
        h('li', {}, `Dernier paiement : ${r.finJamais ? 'jamais' : dateLongue(depuisJour(r.fin))}`),
        r.soldeRenouv !== null && a.renouv > a.auj ? h('li', {}, `Solde au renouvellement : ${argent(r.soldeRenouv)}`) : null,
        h('li', {}, `Cumulatif après ce paiement : ${argent(verseExtra(a) + m)} remboursés en extra → ${argent(a.economie + r.economie)} d'intérêts économisés`)));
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
          categorie: pret.categorie || 'Logement', sousCategorie: pret.sousCategorie || '', commerce: pret.nom || 'Prêt',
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
      h('label', { class: 'case' }, depense, `Ajouter aussi comme dépense (${pret.categorie || 'Logement'}${pret.sousCategorie ? ' › ' + pret.sousCategorie : ''})`),
      h('div', { class: 'rangee-boutons' }, h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

function voirExtra(pret, e, apres) {
  feuille('Paiement supplémentaire', (corps, fermer) => {
    const tx = e.transactionId && E.transactions.find(t => t.id === e.transactionId && !t.supprime);
    corps.append(
      h('p', {}, h('strong', {}, `${argent(e.montant)} le ${dateLongue(e.date)}`)),
      h('p', {}, `Intérêts économisés : `, h('strong', { class: 'positif' }, argent(e.economie)),
        e.paiementsEnMoins ? ` · ${pluriel(e.paiementsEnMoins, 'paiement')} de moins` : ''),
      h('p', { class: 'aide' }, 'L\'économie de chaque paiement est calculée en plus des paiements faits avant lui, jusqu\'à la fin du prêt '
        + '(avec le taux actuel pour la suite).'),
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
    const methode = selectMethode(t ? t.methode : precedent ? precedent.methode : 'jour');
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
      const c = soldeCalcule(E.prets.filter(x => x.id === pret.id || x.pretId === pret.id), pret.id, date.value);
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
export const pretDeFixe = fixeId => E.prets.find(p => p.genre === 'pret' && !p.supprime && p.fixeId === fixeId) || null;

/** Enregistre dans Prets et met aussi E.prets à jour tout de suite (la fiche ouverte se redessine sans attendre). */
async function enregistrer(recs) {
  const liste = Array.isArray(recs) ? recs : [recs];
  await sauver('Prets', liste);
  const quand = new Date().toISOString();
  E.prets = E.prets.filter(x => !liste.some(r => r.id === x.id)).concat(liste.map(r => ({ supprime: false, ...r, modifieLe: quand })));
  synchroniserBientot();
}
async function retirer(ids) {
  if (!ids.length) return;
  await supprimer('Prets', ids);
  const quand = new Date().toISOString();
  E.prets = E.prets.map(x => ids.includes(x.id) ? { ...x, supprime: true, modifieLe: quand } : x);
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
    renouvellement: v.renouvellement, finPrevue: v.finPrevue, fixeId: fx.id });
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
        h('p', { class: 'aide' }, 'Si le solde de ta banque diffère un peu du calcul, entre-le ici : la suite part du vrai solde.')));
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
  return { prets: tous.filter(p => p.categorie === categorie && (p.sousCategorie || '') === (sousCategorie || '')), coche: false };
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
