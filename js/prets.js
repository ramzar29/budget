// Onglet « Écon. Intérêts » : prêts (hypothèque, prêt lié…), paiements supplémentaires et intérêts économisés.
// Le calcul est dans prets-calc.js. Chaque paiement supplémentaire peut aussi créer une dépense dans le budget.
import { h, feuille, toast, confirmer, champ, champMontant, lireMontant } from './ui.js';
import { E, rafraichirPrevus } from './etat.js';
import { sauver, supprimer, uuid } from './db.js';
import { argent, aujourdhui, montantFixe, historiqueDe } from './calc.js';
import { synchroniserBientot } from './sync.js';
import { selectCategorie, decouper } from './saisie.js';
import { analyser, apercu, soldeCalcule, depuisJour, versJour, valide, FREQUENCES, METHODES, METHODES_COURT } from './prets-calc.js';

const SEP = '¦';
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const dateLongue = iso => `${+iso.slice(8, 10)} ${MOIS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const dateCourte = iso => `${+iso.slice(8, 10)} ${MOIS_COURTS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const pourcent = t => String(Number(t)).replace('.', ',') + ' %';
/** « 4,515 » ou « 4.515 % » → 4.515 (lireMontant arrondirait au cent). */
const lireTaux = txt => { const n = Number(String(txt || '').replace(/\s|%/g, '').replace(',', '.')); return String(txt || '').trim() && !isNaN(n) ? n : null; };
const pluriel = (n, mot) => `${n} ${mot}${Math.abs(n) > 1 ? 's' : ''}`;

function section(titre, ...contenu) {
  return h('section', { class: 'carte reglage' }, h('h3', {}, titre), ...contenu);
}
function rangee(texte, detail, onclick, droite = '›') {
  return h('button', { class: 'rangee', onclick }, h('span', {}, h('strong', {}, texte), detail ? h('small', {}, detail) : null), h('span', { class: 'chevron' }, droite));
}

export const pretsListe = () => E.prets.filter(r => r.genre === 'pret' && !r.supprime).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
const enfants = (pretId, genre) => E.prets.filter(r => r.pretId === pretId && r.genre === genre && !r.supprime);

// Analyse gardée en mémoire tant que les données du prêt ne changent pas (l'écran se redessine souvent).
const memo = new Map();
function analyse(pretId, detail = true) {
  const recs = E.prets.filter(r => r.id === pretId || r.pretId === pretId);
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

// ------------------------------------------------------------------ liste des prêts
export function ecranEcon(aller) {
  const racine = h('div', {});
  const prets = pretsListe();
  if (!prets.length) {
    racine.append(h('section', { class: 'carte' },
      h('h3', {}, 'Calcule tes intérêts économisés'),
      h('p', { class: 'aide' }, 'Ajoute ton hypothèque ou un autre prêt. À chaque paiement supplémentaire, tu verras avant '
        + 'd\'enregistrer combien d\'intérêts tu économises et combien de temps tu gagnes.'),
      h('button', { class: 'btn primaire large', onclick: () => modifierPret(null, aller) }, '➕ Ajouter un prêt')));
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
        : h('p', { class: 'aide' }, 'Informations incomplètes — touche pour compléter.')));
  }
  racine.append(h('button', { class: 'btn secondaire large', onclick: () => modifierPret(null, aller) }, '➕ Ajouter un prêt'));
  return racine;
}

// ------------------------------------------------------------------ détail d'un prêt
export function ecranPret(pretId, aller) {
  const pret = E.prets.find(r => r.id === pretId && r.genre === 'pret' && !r.supprime);
  if (!pret) return h('p', { class: 'vide' }, 'Ce prêt n\'existe plus.');
  const a = analyse(pretId);
  const racine = h('div', {});
  if (!a) {
    racine.append(h('p', { class: 'aide' }, 'Il manque des informations (départ, solde ou paiement).'),
      h('button', { class: 'btn primaire large', onclick: () => modifierPret(pret, aller) }, 'Compléter le prêt'));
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

  racine.append(h('button', { class: 'btn primaire large', onclick: () => ajouterExtra(pret, a) }, '➕ Paiement supplémentaire'));

  // Paiements supplémentaires
  const lignesExtras = [...a.extras].reverse().map(e => rangee(`${dateCourte(e.date)} · ${argent(e.montant)}`,
    `−${argent(e.economie)} d'intérêts${e.paiementsEnMoins ? ' · ' + pluriel(e.paiementsEnMoins, 'paiement') + ' de moins' : ''}`,
    () => voirExtra(pret, e)));
  racine.append(section('💸 Paiements supplémentaires',
    ...(lignesExtras.length ? lignesExtras : [h('p', { class: 'aide' }, 'Aucun pour l\'instant.')]),
    lignesExtras.length ? h('div', { class: 'ligne-total' }, h('strong', {}, `Cumulatif : ${argent(verseExtra(a))} remboursés`),
      h('strong', { class: 'positif' }, `−${argent(a.economie)}`), h('small', {}, tempsGagne(a.paiementsEnMoins, freq))) : null));

  // Taux
  const taux = enfants(pretId, 'taux').sort((x, y) => y.date.localeCompare(x.date));
  racine.append(section('📈 Taux',
    ...taux.map(t => rangee(`${pourcent(t.taux)} · ${METHODES_COURT[t.methode] || 'chaque jour'}`, `à partir du ${dateLongue(t.date)}`, () => modifierTaux(pret, t))),
    h('button', { class: 'btn lien', onclick: () => modifierTaux(pret, null) }, '➕ Changement de taux'),
    h('p', { class: 'aide' }, 'Le paiement ne change pas : quand le taux monte, c\'est la durée qui s\'allonge.')));

  // Relevé
  const ajusts = enfants(pretId, 'ajustement').sort((x, y) => y.date.localeCompare(x.date));
  racine.append(section('🧾 Ajuster au relevé',
    ...ajusts.map(r => rangee(`${dateCourte(r.date)} · ${argent(r.montant)}`, 'Solde du relevé', () => modifierAjustement(pret, r))),
    h('button', { class: 'btn lien', onclick: () => modifierAjustement(pret, null) }, '➕ Entrer le solde d\'un relevé'),
    h('p', { class: 'aide' }, 'Si le solde de ta banque diffère un peu du calcul, entre-le ici : la suite part du vrai solde.')));

  // Tableau par année
  racine.append(section('📅 Tableau par année', tableauAnnees(a, freq)));

  // Paramètres
  racine.append(section('⚙️ Paramètres du prêt',
    rangee('Modifier le prêt', `${a.p.pret.nom || ''} · départ ${dateCourte(a.p.pret.date)} · ${argent(a.p.pret.solde)}`, () => modifierPret(pret, aller)),
    rangee('Dépenses créées dans', `${pret.categorie || '—'}${pret.sousCategorie ? ' › ' + pret.sousCategorie : ''}`, () => modifierPret(pret, aller))));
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
function ajouterExtra(pret, a) {
  feuille('➕ Paiement supplémentaire', (corps, fermer) => {
    const montant = champMontant('', { autofocus: true });
    const date = h('input', { type: 'date', value: aujourdhui(), min: pret.date });
    const depense = h('input', { type: 'checkbox', checked: true });
    const prevision = h('div', { class: 'prevision' });
    const majApercu = () => {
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
    montant.addEventListener('input', majApercu);
    date.addEventListener('input', majApercu);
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
      await sauver('Prets', extra);
      synchroniserBientot();
      fermer();
      toast('Paiement supplémentaire enregistré ✓');
    } },
      champ('Montant', montant),
      champ('Date', date),
      prevision,
      h('label', { class: 'case' }, depense, `Ajouter aussi comme dépense (${pret.categorie || 'Logement'}${pret.sousCategorie ? ' › ' + pret.sousCategorie : ''})`),
      h('div', { class: 'rangee-boutons' }, h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
    majApercu();
  });
}

function voirExtra(pret, e) {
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
        h('button', { class: 'btn danger', onclick: async () => {
          if (!await confirmer(tx ? 'Supprimer ce paiement supplémentaire et la dépense liée dans le budget ?' : 'Supprimer ce paiement supplémentaire ?', { oui: 'Supprimer', danger: true })) return;
          await supprimer('Prets', e.id);
          if (tx) await supprimer('Transactions', tx.id);
          synchroniserBientot(); fermer(); toast('Paiement supprimé');
        } }, 'Supprimer')));
  });
}

// ------------------------------------------------------------------ taux, relevé
function selectMethode(valeur) {
  return h('select', {}, ...Object.entries(METHODES).map(([k, v]) => h('option', { value: k, selected: k === (valeur || 'jour') }, v)));
}

function modifierTaux(pret, t) {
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
      await sauver('Prets', { ...(t || { id: uuid(), pretId: pret.id, genre: 'taux' }), date: date.value, taux: v, methode: methode.value });
      synchroniserBientot(); fermer(); toast('Taux enregistré ✓');
    } },
      champ('À partir du', date, 'Premier jour où les intérêts sont calculés avec ce taux.'),
      champ('Taux annuel (%)', taux, 'Inclus l\'assurance si elle est comprise dans ton taux.'),
      champ('Calcul des intérêts', methode, 'Taux variable : chaque jour. Taux fixe d\'hypothèque : 2 fois par année. Prêt personnel ou auto : chaque mois.'),
      h('div', { class: 'rangee-boutons' },
        t && enfants(pret.id, 'taux').length > 1 ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer('Supprimer ce taux ?', { oui: 'Supprimer', danger: true })) return;
          await supprimer('Prets', t.id); synchroniserBientot(); fermer();
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

function modifierAjustement(pret, r) {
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
      await sauver('Prets', { ...(r || { id: uuid(), pretId: pret.id, genre: 'ajustement' }), date: date.value, montant: v });
      synchroniserBientot(); fermer(); toast('Solde du relevé enregistré ✓');
    } },
      champ('Date du relevé', date),
      champ('Solde à la fin de cette journée', solde, 'Le solde affiché par ta banque après les paiements de ce jour-là.'),
      compare,
      h('div', { class: 'rangee-boutons' },
        r ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          await supprimer('Prets', r.id); synchroniserBientot(); fermer();
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
    majCompare();
  });
}

// ------------------------------------------------------------------ ajouter / modifier un prêt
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

function modifierPret(pret, aller) {
  const nouveau = !pret;
  feuille(nouveau ? 'Nouveau prêt' : 'Modifier le prêt', (corps, fermer) => {
    const nom = h('input', { type: 'text', value: pret ? pret.nom : '', placeholder: 'Hypothèque' });
    const depart = h('input', { type: 'date', value: pret ? pret.date : aujourdhui() });
    const solde = champMontant(pret ? pret.montant : '');
    const paiement = champMontant(pret ? pret.paiement : '');
    const frequence = h('select', {}, ...Object.entries(FREQUENCES).map(([k, v]) => h('option', { value: k, selected: k === (pret ? pret.frequence : 'hebdo') }, v)));
    const reference = h('input', { type: 'date', value: pret ? (pret.reference || pret.date) : aujourdhui() });
    const taux = h('input', { type: 'text', inputmode: 'decimal', placeholder: '4,515' });
    const methode = selectMethode('jour');
    const cat = pret && pret.categorie ? pret.categorie + SEP + (pret.sousCategorie || '') : 'Logement' + SEP + 'Hypothèque / loyer';
    const categorie = selectCategorie('depense', cat);
    const renouvellement = h('input', { type: 'date', value: pret ? pret.renouvellement || '' : '' });
    const finPrevue = h('input', { type: 'date', value: pret ? pret.finPrevue || '' : '' });

    // Dépense fixe (Récurrents) pour le paiement régulier : aucune, en créer une, ou relier une existante.
    const fixeLie = pret && pret.fixeId ? E.fixes.find(f => f.id === pret.fixeId && !f.supprime) : null;
    const choixFixe = h('select', { onchange: () => majFixe() },
      h('option', { value: '' }, 'Aucune'),
      h('option', { value: '__creer' }, 'Créer une dépense fixe avec ce paiement'),
      ...E.fixes.filter(f => !f.supprime).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'))
        .map(f => h('option', { value: f.id, selected: !!fixeLie && f.id === fixeLie.id }, `Relier à : ${f.nom} (${argent(montantFixe(f, aujourdhui()))})`)));
    const debutFixe = h('input', { type: 'date' });
    const zoneDebut = champ('Premier paiement dans le budget', debutFixe,
      'Les paiements avant cette date ne sont pas ajoutés (pour ne pas doubler ceux déjà entrés).');
    const aPartirDu = h('input', { type: 'date', value: aujourdhui() });
    const zoneAPartir = champ('La dépense fixe change à partir du', aPartirDu,
      'Le paiement ou la fréquence diffère de la dépense fixe reliée : elle sera mise à jour à cette date. Les paiements avant gardent l\'ancien montant.');
    function majFixe() {
      const v = choixFixe.value;
      if (v === '__creer' && !debutFixe.value && valide(reference.value)) debutFixe.value = prochainPaiement(reference.value, frequence.value, aujourdhui());
      zoneDebut.style.display = v === '__creer' ? '' : 'none';
      const fx = E.fixes.find(f => f.id === v);
      const pm = lireMontant(paiement.value);
      zoneAPartir.style.display = fx && ((pm && (pm !== montantFixe(fx, aujourdhui()) || pm !== Number(fx.montant))) || fx.frequence !== frequence.value) ? '' : 'none';
    }
    paiement.addEventListener('input', majFixe);
    frequence.addEventListener('change', () => { debutFixe.value = ''; majFixe(); });
    reference.addEventListener('change', () => { debutFixe.value = ''; majFixe(); });
    majFixe();

    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const s = lireMontant(solde.value), pm = lireMontant(paiement.value), t = lireTaux(taux.value);
      if (!nom.value.trim()) return toast('Donne un nom au prêt', 'erreur');
      if (!valide(depart.value)) return toast('Date de départ invalide', 'erreur');
      if (!s || s <= 0) return toast('Solde invalide', 'erreur');
      if (!pm || pm <= 0) return toast('Paiement invalide', 'erreur');
      if (!valide(reference.value)) return toast('Date de paiement invalide', 'erreur');
      if (nouveau && (t === null || t < 0 || t > 40)) return toast('Taux invalide', 'erreur');
      const { categorie: c, sousCategorie: sc } = decouper(categorie.value);
      if (!c) return toast('Choisis la catégorie des dépenses', 'erreur');
      if (choixFixe.value === '__creer' && !valide(debutFixe.value)) return toast('Choisis le premier paiement dans le budget', 'erreur');
      const id = pret ? pret.id : uuid();
      const fixeId = await lierFixe(choixFixe.value, { nom: nom.value.trim(), categorie: c, sousCategorie: sc, paiement: pm,
        frequence: frequence.value, reference: reference.value, debut: debutFixe.value, aPartirDu: valide(aPartirDu.value) ? aPartirDu.value : aujourdhui() });
      await sauver('Prets', { ...(pret || {}), id, pretId: id, genre: 'pret', nom: nom.value.trim(), date: depart.value, montant: s,
        paiement: pm, frequence: frequence.value, reference: reference.value, categorie: c, sousCategorie: sc,
        renouvellement: renouvellement.value || '', finPrevue: finPrevue.value || '', fixeId });
      if (nouveau) await sauver('Prets', { id: uuid(), pretId: id, genre: 'taux', date: depart.value, taux: t, methode: methode.value });
      synchroniserBientot(); fermer();
      toast(nouveau ? 'Prêt ajouté ✓' : 'Prêt modifié ✓');
      if (nouveau) aller('pret', { pretId: id });
    } },
      champ('Nom', nom),
      champ('Point de départ', depart, 'Une date de ton relevé (par exemple le jour d\'un paiement).'),
      champ('Solde à cette date', solde, 'Le solde à la fin de cette journée, après le paiement s\'il y en a un.'),
      champ('Paiement régulier', paiement),
      champ('Fréquence', frequence),
      champ('Date d\'un paiement régulier', reference, 'N\'importe quel jour où un paiement régulier a été fait (ex. un jeudi).'),
      champ('Dépense fixe (Récurrents)', choixFixe, 'Pour que le paiement régulier soit dans le budget sans l\'entrer deux fois.'),
      zoneDebut, zoneAPartir,
      nouveau ? champ('Taux annuel (%)', taux, 'Inclus l\'assurance si elle est comprise dans ton taux. Les changements de taux s\'ajoutent ensuite.') : null,
      nouveau ? champ('Calcul des intérêts', methode, 'Taux variable : chaque jour. Taux fixe d\'hypothèque : 2 fois par année. Prêt personnel ou auto : chaque mois.') : null,
      champ('Catégorie des dépenses', categorie, 'Les paiements supplémentaires seront ajoutés au budget dans cette catégorie.'),
      champ('Date de renouvellement (facultatif)', renouvellement),
      champ('Fin prévue du prêt (facultatif)', finPrevue, 'Ex. la fin de l\'amortissement de 25 ans, pour comparer.'),
      h('div', { class: 'rangee-boutons' },
        pret ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer(`Supprimer le prêt « ${pret.nom} » et tous ses paiements supplémentaires ? Les dépenses déjà dans le budget restent.`, { oui: 'Supprimer', danger: true })) return;
          await supprimer('Prets', E.prets.filter(r => r.id === pret.id || r.pretId === pret.id).map(r => r.id));
          if (fixeLie && await confirmer(`Supprimer aussi la dépense fixe « ${fixeLie.nom} » de Récurrents ? Les paiements déjà faits restent.`,
            { oui: 'Supprimer aussi', non: 'Garder', danger: true })) {
            await supprimer('DepensesFixes', fixeLie.id);
            E.fixes = E.fixes.filter(x => x.id !== fixeLie.id);
            await rafraichirPrevus(fixeLie.id);
          }
          synchroniserBientot(); fermer(); toast('Prêt supprimé'); aller('econ');
        } }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

/**
 * Dépense fixe du paiement régulier d'un prêt. choix : '' (aucune), '__creer' ou l'id d'une dépense fixe existante.
 * Une dépense reliée suit le paiement et la fréquence du prêt à partir de la date choisie. Retourne l'id relié ('' si aucun).
 */
async function lierFixe(choix, v) {
  if (!choix) return '';
  let rec = null;
  if (choix === '__creer') {
    rec = { id: uuid(), nom: v.nom, categorie: v.categorie, sousCategorie: v.sousCategorie, montant: v.paiement, frequence: v.frequence,
      moisPaiement: '', dateReference: v.debut, historique: JSON.stringify([{ du: '2000-01-01', montant: v.paiement }]),
      motsCles: '', actif: true, jourOuvrable: v.frequence === 'mensuel' };
  } else {
    const fx = E.fixes.find(f => f.id === choix);
    if (!fx) return '';
    const quand = v.aPartirDu;
    if (v.paiement !== montantFixe(fx, quand) || v.paiement !== Number(fx.montant)) { // aussi un changement futur à annuler
      const hist = historiqueDe(fx);
      const depart = hist.length ? hist[0].montant : (Number(fx.montant) || 0);
      const h2 = hist.filter(x => x.du < quand).concat([{ du: quand, montant: v.paiement }]);
      if (h2[0].du > '2000-01-01') h2.unshift({ du: '2000-01-01', montant: depart });
      rec = { ...fx, montant: v.paiement, historique: JSON.stringify(h2) };
    }
    if (fx.frequence !== v.frequence) {
      rec = { ...(rec || fx), frequence: v.frequence, moisPaiement: '', dateReference: prochainPaiement(v.reference, v.frequence, quand) };
    }
    if (!rec) return fx.id;
  }
  await sauver('DepensesFixes', rec);
  E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
  await rafraichirPrevus(rec.id);
  return rec.id;
}
