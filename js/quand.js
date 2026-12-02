// Bloc « Quand ? » commun à toutes les fenêtres (dépenses fixes, revenus récurrents, prêts) :
// fréquence, premier paiement, mois ou dates choisis, jour ouvrable et aperçu des prochaines dates.
import { h, champ } from './ui.js';
import { E } from './etat.js';
import { FREQUENCES_FIXES, UNITES, intervalle, premierPaiement, datesChoisies, moisDuFixe, datesFixe, decalerMois,
  moisCourant, aujourdhui, modeOuvrable, MODES_OUVRABLE, versDate } from './calc.js';

const NOMS_MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const dateCourte = d => {
  const x = versDate(d);
  const t = x.toLocaleDateString('fr-CA', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/ 1 /, ' 1er ');
  return x.getFullYear() !== new Date().getFullYear() ? `${t} ${x.getFullYear()}` : t;
};

/**
 * rec : l'enregistrement (frequence, dateReference, moisPaiement, jourOuvrable).
 * options.frequences : fréquences permises (par défaut toutes) ; options.titrePremier / aidePremier : libellés.
 * Retourne { element, lire, brut } : lire() → { erreur } ou { frequence, moisPaiement, dateReference, jourOuvrable }.
 */
export function blocQuand(rec, options = {}) {
  const permises = options.frequences || Object.keys(FREQUENCES_FIXES);
  const estPerso = String(rec.frequence).startsWith('perso:');
  const actuelle = estPerso ? 'perso' : (permises.includes(rec.frequence) ? rec.frequence : permises.includes('mensuel') ? 'mensuel' : permises[0]);
  const freq = h('select', {}, ...permises.map(k => h('option', { value: k, selected: k === actuelle }, FREQUENCES_FIXES[k])));

  // « Tous les X… » = perso:X:unité
  const ivPerso = estPerso ? intervalle(rec.frequence) : { n: 2, unite: 'semaines' };
  const nbPerso = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 365, step: 1, value: String(ivPerso.n), class: 'nb-perso' });
  const tousLes = h('span', {});
  const unitePerso = h('select', {}, ...Object.entries(UNITES).map(([k, [, , nomListe]]) =>
    h('option', { value: k, selected: k === ivPerso.unite }, nomListe)));
  const majTousLes = () => { tousLes.textContent = unitePerso.value === 'semaines' ? 'Toutes les' : 'Tous les'; };
  majTousLes();
  const zonePerso = h('div', { class: 'champ' }, h('span', { class: 'etiquette' }, 'Délai personnalisé'),
    h('div', { class: 'rangee-perso' }, tousLes, nbPerso, unitePerso),
    h('small', { class: 'aide' }, 'Ex. : tous les 10 jours, toutes les 3 semaines, tous les 6 mois, tous les 2 ans.'));

  // Premier paiement. Anciennes données sans date : premier paiement depuis le début du suivi.
  let premier = premierPaiement(rec) || '';
  if (!premier && rec.frequence) {
    for (let m = E.debut, i = 0; i < 24 && !premier; m = decalerMois(m, 1), i++) premier = datesFixe({ ...rec, jourOuvrable: '' }, m)[0] || '';
  }
  const datePremier = h('input', { type: 'date', value: premier });
  const zonePremier = champ(options.titrePremier || 'Date du premier paiement', datePremier, options.aidePremier
    || 'Le premier paiement compte à cette date ; les suivants sont calculés à partir d\'elle (même jour de la semaine ou du mois). Si un mois est plus court, le dernier jour du mois est utilisé.');

  // Versements : par mois cochés, ou par dates précises.
  const datesListe = datesChoisies(rec);
  let modeDates = rec.frequence === 'versements' && datesListe.length > 0;
  const moisChoisis = new Set(moisDuFixe(rec));
  const grilleMois = h('div', { class: 'grille-mois' }, ...NOMS_MOIS.map((n, i) => {
    const cb = h('input', { type: 'checkbox', checked: moisChoisis.has(i + 1), onchange: () => cb.checked ? moisChoisis.add(i + 1) : moisChoisis.delete(i + 1) });
    return h('label', {}, cb, n);
  }));
  const zoneMois = champ('Mois de paiement', grilleMois, 'Coche les mois. Le jour vient de la date du premier paiement.');
  const nouvelleDate = h('input', { type: 'date' });
  const pucesDates = h('div', { class: 'puces' });
  function dessinerDates() {
    pucesDates.replaceChildren(...datesListe.map(d => h('span', { class: 'puce' }, d,
      h('button', { type: 'button', 'aria-label': 'Retirer ' + d, onclick: () => { datesListe.splice(datesListe.indexOf(d), 1); dessinerDates(); majApercu(); } }, '✕'))));
    if (!datesListe.length) pucesDates.append(h('small', { class: 'aide' }, 'Aucune date pour l\'instant.'));
  }
  dessinerDates();
  const zoneDates = h('div', { class: 'champ' }, h('span', { class: 'etiquette' }, 'Dates de paiement'),
    h('div', { class: 'rangee-perso' }, nouvelleDate,
      h('button', { type: 'button', class: 'btn secondaire petit', onclick: () => {
        if (!nouvelleDate.value) return;
        if (!datesListe.includes(nouvelleDate.value)) { datesListe.push(nouvelleDate.value); datesListe.sort(); }
        nouvelleDate.value = ''; dessinerDates(); majApercu();
      } }, '➕ Ajouter')),
    pucesDates);
  const nomRadio = 'mode-quand-' + Math.random().toString(36).slice(2);
  const choixMode = (valeur, texte) => h('label', { class: 'case' },
    h('input', { type: 'radio', name: nomRadio, checked: modeDates === valeur, onchange: () => { modeDates = valeur; majZones(); } }), texte);
  const zoneMode = h('div', { class: 'champ' }, h('span', { class: 'etiquette' }, 'Choisir par'),
    h('div', { class: 'rangee-perso' }, choixMode(false, 'Mois'), choixMode(true, 'Dates précises (calendrier)')));

  // Jour ouvrable
  const ouvrable = h('select', {}, ...Object.entries(MODES_OUVRABLE).map(([k, v]) => h('option', { value: k, selected: k === modeOuvrable(rec) }, v)));
  const zoneOuvrable = champ('Fin de semaine ou jour férié', ouvrable, 'Les jours fériés se gèrent dans Réglages ⚙️ › Jours fériés.');

  const apercu = h('p', { class: 'apercu-dates' });

  function majZones() {
    const v = freq.value === 'versements';
    zonePerso.style.display = freq.value === 'perso' ? '' : 'none';
    zoneMode.style.display = v ? '' : 'none';
    zoneMois.style.display = v && !modeDates ? '' : 'none';
    zoneDates.style.display = v && modeDates ? '' : 'none';
    zonePremier.style.display = v && modeDates ? 'none' : '';
  }
  const frequenceChoisie = () => freq.value === 'perso'
    ? `perso:${Math.max(1, parseInt(nbPerso.value, 10) || 1)}:${unitePerso.value}` : freq.value;

  /** Valeurs actuelles, sans vérification. */
  function brut() {
    const versements = freq.value === 'versements';
    return {
      frequence: frequenceChoisie(),
      moisPaiement: !versements ? '' : modeDates ? datesListe.join(',') : [...moisChoisis].sort((a, b) => a - b).join(','),
      dateReference: versements && modeDates ? '' : datePremier.value,
      jourOuvrable: ouvrable.value
    };
  }
  function erreur() {
    const versements = freq.value === 'versements';
    if (freq.value === 'perso' && !(parseInt(nbPerso.value, 10) >= 1)) return 'Délai personnalisé : un nombre de 1 ou plus';
    if (versements && modeDates && !datesListe.length) return 'Ajoute au moins une date';
    if (versements && !modeDates && !moisChoisis.size) return 'Coche au moins un mois';
    if (!(versements && modeDates) && !datePremier.value) return 'Choisis la date du premier paiement';
    return null;
  }
  function lire() { const e = erreur(); return e ? { erreur: e } : brut(); }

  /** Les 3 prochaines dates (aujourd'hui compris), jours fériés et fins de semaine compris. */
  function majApercu() {
    if (erreur()) { apercu.textContent = ''; return; }
    const r = { ...rec, ...brut(), actif: true };
    const auj = aujourdhui(), res = [];
    for (let m = moisCourant(), i = 0; i < 61 && res.length < 3; m = decalerMois(m, 1), i++) {
      for (const d of datesFixe(r, m)) if (d >= auj && res.length < 3) res.push(d);
    }
    apercu.textContent = res.length ? '📆 Prochains : ' + res.map(dateCourte).join(' · ') : '📆 Aucune date à venir';
  }

  const element = h('div', { class: 'bloc-quand' }, h('span', { class: 'titre-bloc' }, '📅 Quand ?'),
    champ('Fréquence', freq), zonePerso, zoneMode, zonePremier, zoneMois, zoneDates, zoneOuvrable, apercu);
  const maj = () => { majTousLes(); majZones(); majApercu(); if (options.surChangement) options.surChangement(brut()); };
  element.addEventListener('change', maj);
  element.addEventListener('input', maj);
  majZones(); majApercu();
  return { element, lire, brut };
}
