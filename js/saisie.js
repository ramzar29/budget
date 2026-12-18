// Saisie et modification des dépenses / revenus, liste des transactions, confirmation des paies.
import { h, feuille, toast, confirmer, champ, champMontant, lireMontant, ajouterFermable } from './ui.js';
import { E, categoriesPar, categoriePour, enregistrerFacture, fixeCorrespondant, icone, montantsAConfirmer, donneesCalc, demandePourboire } from './etat.js';
import { sauver, supprimer, uuid } from './db.js';
import { argent, arrondi, aujourdhui, nomMois, calculerMois, versDate, historiqueMontantDe, montantModifie, normaliser } from './calc.js';
import { synchroniserBientot } from './sync.js';
import { pretsPourDepense, ajouterExtraDepuisDepense } from './prets.js';
import { encercler, interpreter } from './encercler.js';
import { analyserDates } from './analyse.js';
import { identifiants, regleDeZone, retrouverMontant, retrouverDate } from './lecture.js';

const SEP = '¦';

export function selectCategorie(type, valeur, attrs = {}) {
  const sel = h('select', attrs);
  sel.append(h('option', { value: '' }, '— Choisir —'));
  for (const [cat, sous] of categoriesPar(type)) {
    const groupe = h('optgroup', { label: `${icone(cat)} ${cat}` });
    if (!sous.length) groupe.append(h('option', { value: cat + SEP }, cat));
    for (const s of sous) groupe.append(h('option', { value: cat + SEP + s }, s));
    sel.append(groupe);
  }
  if (valeur) {
    // Valeur absente de la liste (catégorie supprimée) : l'ajouter pour ne rien perdre.
    if (![...sel.options].some(o => o.value === valeur)) {
      const [c, s] = valeur.split(SEP);
      sel.append(h('option', { value: valeur }, `${c} › ${s || ''}`));
    }
    sel.value = valeur;
  }
  return sel;
}
export const decouper = v => { const [categorie, sousCategorie = ''] = String(v || '').split(SEP); return { categorie, sousCategorie }; };

/**
 * Formulaire de dépense ou de revenu.
 * options: { type, lignesExistantes, prerempli: { date, commerce, montant, categorie, sousCategorie, note, pretId }, source }
 */
export function ouvrirSaisie({ type = 'depense', lignesExistantes = null, prerempli = {}, source = 'manuelle' } = {}) {
  const edition = !!(lignesExistantes && lignesExistantes.length);
  const lignesTriees = edition ? [...lignesExistantes].sort((a, b) => b.montant - a.montant) : [];
  const principale = lignesTriees[0];
  const titre = edition ? (type === 'revenu' ? 'Modifier le revenu' : 'Modifier la dépense')
    : (type === 'revenu' ? 'Nouveau revenu' : 'Nouvelle dépense');

  // Marqueur mauve : seulement pour une dépense non fixe déjà enregistrée.
  const suivreMontant = edition && type === 'depense' && principale.source !== 'fixe';
  // Paie, revenu récurrent ou dépense fixe : le changement ne vaut que pour ce paiement.
  const automatique = edition && ['fixe', 'paie', 'revenu-recurrent'].includes(principale.source);
  const totalAvant = edition ? arrondi(lignesTriees.reduce((s, l) => s + Number(l.montant), 0)) : 0;
  const chaineAvant = edition ? historiqueMontantDe(lignesTriees.find(l => historiqueMontantDe(l).length) || {}) : [];
  // v0.8.0 : pourboire écrit sur la facture et compris dans le total lu → séparé (Montant de la facture + Pourboire).
  const pourboireLu = !edition && prerempli.lecture && prerempli.lecture.pourboire > 0 && Number(prerempli.montant) === prerempli.lecture.montant
    && prerempli.lecture.pourboire < prerempli.montant ? prerempli.lecture.pourboire : 0;
  // Dépense déjà enregistrée avec un pourboire : la note « Facture X $ + pourboire Y $ » redonne les deux montants.
  const pourboireAvant = (() => {
    if (!edition || type !== 'depense') return null;
    const m = /Facture ([\d\s\u00a0\u202f,.]+?)\s*\$ \+ pourboire ([\d\s\u00a0\u202f,.]+?)\s*\$/.exec(principale.note || '');
    if (!m) return null;
    const facture = lireMontant(m[1]), tip = lireMontant(m[2]);
    return facture > 0 && tip > 0 && Math.abs(facture + tip - totalAvant) < 0.005 ? { facture, tip } : null;
  })();
  if (pourboireLu) {
    const sans = arrondi(prerempli.montant - pourboireLu);
    prerempli.lecture.montant = sans;
    prerempli = { ...prerempli, montant: sans };
  }

  feuille(titre, (corps, fermer) => {
    let categorieTouchee = edition || !!prerempli.categorie;
    const date = h('input', { type: 'date', value: principale?.date || prerempli.date || aujourdhui(), required: true });
    const commerce = h('input', {
      type: 'text', autocomplete: 'off', value: principale?.commerce || prerempli.commerce || '',
      placeholder: type === 'revenu' ? 'Ex. : Grand-maman, employeur…' : 'Ex. : IGA, Petro-Canada…'
    });
    // Liste maison sous le champ (le <datalist> d'Android s'affichait transparent, par-dessus les autres champs) :
    // dépense = commerces connus + commerces des dépenses ; revenu = seulement les provenances des revenus.
    const nomsConnus = [...new Set((type === 'revenu' ? [] : E.commerces.map(c => c.nom))
      .concat(E.transactions.filter(t => !t.supprime && t.commerce && t.type === type).map(t => t.commerce)))]
      .sort((a, b) => a.localeCompare(b, 'fr'));
    const listeNoms = h('div', { class: 'auto-liste' });
    listeNoms.hidden = true;
    const zoneCommerce = h('div', { class: 'auto-zone' }, commerce, listeNoms);
    function cacherNoms() { listeNoms.hidden = true; listeNoms.replaceChildren(); }
    function suggererNoms() {
      const q = normaliser(commerce.value).trim();
      if (!q || document.activeElement !== commerce || nomsConnus.some(n => normaliser(n) === q)) return cacherNoms();
      const debut = nomsConnus.filter(n => normaliser(n).startsWith(q));
      const dedans = nomsConnus.filter(n => !normaliser(n).startsWith(q) && normaliser(n).includes(q));
      const choix = debut.concat(dedans).slice(0, 6);
      if (!choix.length) return cacherNoms();
      listeNoms.replaceChildren(...choix.map(n => h('div', {
        class: 'auto-choix', role: 'option',
        onpointerdown: e => e.preventDefault(), // garde le clavier ouvert jusqu'au choix
        onclick: () => { commerce.value = n; cacherNoms(); commerce.dispatchEvent(new Event('change')); }
      }, n)));
      listeNoms.hidden = false;
    }
    commerce.addEventListener('input', suggererNoms);
    commerce.addEventListener('focus', suggererNoms);
    commerce.addEventListener('blur', () => setTimeout(cacherNoms, 150));
    const total = champMontant(edition ? (pourboireAvant ? pourboireAvant.facture : arrondi(lignesTriees.reduce((s, l) => s + Number(l.montant), 0))) : prerempli.montant);
    const etiquetteTotal = h('span', {}, 'Montant total');
    const catPrincipale = selectCategorie(type, principale ? principale.categorie + SEP + (principale.sousCategorie || '')
      : prerempli.categorie ? prerempli.categorie + SEP + (prerempli.sousCategorie || '') : '',
      { onchange: () => { categorieTouchee = true; majReste(); majPret(true); majPourboire(); } });
    const suggestion = h('small', { class: 'aide suggestion' });
    const photo = !edition && prerempli.lecture ? outilsPhoto(prerempli, { montant: total, commerce, date }) : null;
    const note = h('input', { type: 'text', value: principale?.note || prerempli.note || '', placeholder: 'Facultatif' });

    // ---- Pourboire (v0.8.0) : sous-catégories choisies dans Réglages › Catégories (💁), ou pourboire lu sur la photo.
    const sousTotalLu = !edition && prerempli.lecture && prerempli.lecture.sousTotal > 0 ? prerempli.lecture.sousTotal : null;
    const tipDepart = pourboireLu || (pourboireAvant && pourboireAvant.tip) || 0;
    const pourboire = champMontant(tipDepart ? tipDepart.toFixed(2).replace('.', ',') : '');
    const baseTxt = h('small', { class: 'aide' });
    const totalTxt = h('div', { class: 'pourboire-total' });
    const boutonsPct = [15, 18, 20].map(pct => h('button', { type: 'button', class: 'btn secondaire petit', onclick: () => {
      const b = basePourboire();
      if (!b.montant) return toast('Entre d\'abord le montant de la facture', 'erreur');
      pourboire.value = String(arrondi(b.montant * pct / 100).toFixed(2)).replace('.', ',');
      majPourboire();
    } }, pct + ' %'));
    const zonePourboire = h('div', { class: 'zone-pourboire' },
      h('span', { class: 'etiquette' }, '💁 Pourboire'),
      h('div', { class: 'pourboire-ligne' }, ...boutonsPct, pourboire), baseTxt, totalTxt);
    zonePourboire.style.display = 'none';
    /** Base des pourcentages : le sous-total lu (avant taxes) s'il est plus petit que la facture, sinon le montant de la facture. */
    function basePourboire() {
      const facture = lireMontant(total.value) || 0;
      return sousTotalLu && sousTotalLu < facture ? { montant: sousTotalLu, avantTaxes: true } : { montant: facture, avantTaxes: false };
    }
    const pourboireVisible = () => zonePourboire.style.display !== 'none';
    const montantPourboire = () => pourboireVisible() ? Math.max(0, lireMontant(pourboire.value) || 0) : 0;
    /** Total de la dépense = montant de la facture + pourboire. */
    const totalDepense = () => arrondi((lireMontant(total.value) || 0) + montantPourboire());
    function majPourboire() {
      const { categorie, sousCategorie } = decouper(catPrincipale.value);
      const voir = type === 'depense' && !automatique && (pourboireLu > 0 || !!pourboireAvant || (!!catPrincipale.value && demandePourboire(categorie, sousCategorie)));
      zonePourboire.style.display = voir ? '' : 'none';
      etiquetteTotal.textContent = voir ? 'Montant de la facture' : 'Montant total';
      if (!voir) return;
      const b = basePourboire();
      baseTxt.textContent = b.montant ? `Les % sont calculés sur ${argent(b.montant)}${b.avantTaxes ? ' (sous-total avant taxes, lu sur la photo)' : ' (montant de la facture)'}.` : '';
      totalTxt.textContent = montantPourboire() ? `Total de la dépense : ${argent(totalDepense())}` : '';
      majReste();
    }
    pourboire.addEventListener('input', majPourboire);

    // Case bleue « Paiement extra sur un prêt » (nouvelle dépense sur une seule ligne, catégorie d'un prêt ou Remboursement dette).
    const casePret = h('input', { type: 'checkbox' });
    const choixPret = h('select', {});
    const zonePret = h('div', { class: 'case-pret' },
      h('label', { class: 'case' }, casePret, ' 🏦 Paiement extra sur un prêt'),
      choixPret,
      h('small', {}, 'Compte dans les intérêts économisés'));
    zonePret.style.display = 'none';
    let pretsOfferts = [];
    function majPret(categorieChangee = false) {
      const { categorie, sousCategorie } = decouper(catPrincipale.value);
      const r = !edition && type === 'depense' && !lignesSep.length && catPrincipale.value
        ? pretsPourDepense(categorie, sousCategorie, date.value) : { prets: [], coche: false };
      const avant = choixPret.value || prerempli.pretId || '';
      const visibleAvant = zonePret.style.display !== 'none';
      pretsOfferts = r.prets;
      zonePret.style.display = pretsOfferts.length ? '' : 'none';
      if (!pretsOfferts.length) return;
      choixPret.replaceChildren(...pretsOfferts.map(p => h('option', { value: p.id, selected: p.id === avant }, p.nom || 'Prêt')));
      choixPret.style.display = pretsOfferts.length > 1 ? '' : 'none';
      if (categorieChangee || !visibleAvant) casePret.checked = r.coche || (premiereFois && !!prerempli.pretId);
      premiereFois = false;
    }
    let premiereFois = true;

    const zoneSeparee = h('div', { class: 'lignes-separees' });
    const reste = h('div', { class: 'reste' });
    const lignesSep = [];

    function ajouterLigne(l = null) {
      const sel = selectCategorie(type, l ? l.categorie + SEP + (l.sousCategorie || '') : '', { onchange: majReste });
      const m = champMontant(l ? l.montant : '', { oninput: majReste });
      const ligne = { id: l?.id, refId: l?.refId, saisiPar: l?.saisiPar, sel, m, el: null };
      ligne.el = h('div', { class: 'ligne-sep' }, sel, m,
        h('button', { type: 'button', class: 'btn-icone', 'aria-label': 'Retirer', onclick: () => {
          lignesSep.splice(lignesSep.indexOf(ligne), 1); ligne.el.remove(); majReste(); majPret();
        } }, '✕'));
      lignesSep.push(ligne);
      zoneSeparee.append(ligne.el);
      majReste(); majPret();
      if (!l) sel.focus();
    }

    function majReste() {
      if (!lignesSep.length) { reste.textContent = ''; reste.className = 'reste'; return; }
      const t = totalDepense();
      const autres = lignesSep.reduce((s, l) => s + (lireMontant(l.m.value) || 0), 0);
      const r = arrondi(t - autres);
      const nomCat = decouper(catPrincipale.value);
      reste.textContent = `Reste dans ${nomCat.sousCategorie || nomCat.categorie || 'la catégorie principale'} : ${argent(r)}`;
      reste.className = 'reste ' + (r < 0 ? 'negatif' : '');
    }

    function proposer() {
      if (categorieTouchee || type !== 'depense') return;
      const p = categoriePour(commerce.value);
      if (p) {
        catPrincipale.value = p.categorie + SEP + (p.sousCategorie || '');
        if (!catPrincipale.value) catPrincipale.value = p.categorie + SEP;
        suggestion.textContent = `Catégorie proposée selon « ${p.nom || commerce.value} » — modifiable.`;
        majReste(); majPret(true); majPourboire();
      }
    }
    commerce.addEventListener('change', proposer);
    commerce.addEventListener('input', () => { if (commerce.value.length >= 3) proposer(); });
    total.addEventListener('input', () => { majReste(); majPourboire(); });
    date.addEventListener('input', () => majPret());

    if (edition) lignesTriees.slice(1).forEach(l => ajouterLigne(l));
    if (!edition && prerempli.commerce) setTimeout(proposer, 0);

    async function enregistrer(ev) {
      ev.preventDefault();
      const facture = lireMontant(total.value);
      if (!facture || facture < 0) return toast('Entre un montant', 'erreur');
      const tip = montantPourboire();
      const t = tip ? arrondi(facture + tip) : facture;
      // Note automatique du pourboire (remplace celle d'avant si la dépense est modifiée).
      const RE_NOTE = /\s*(·\s*)?Facture [^·]*\+ pourboire [^·]*\$/;
      let texteNote = note.value.trim();
      if (tip) {
        const auto = `Facture ${argent(facture)} + pourboire ${argent(tip)}`;
        texteNote = RE_NOTE.test(texteNote) ? texteNote.replace(RE_NOTE, (m, p) => (p ? ' · ' : '') + auto).trim() : [texteNote, auto].filter(Boolean).join(' · ');
      } else if (pourboireAvant) texteNote = texteNote.replace(RE_NOTE, '').trim();
      if (!catPrincipale.value) return toast('Choisis une catégorie', 'erreur');
      if (!date.value) return toast('Choisis une date', 'erreur');
      const autres = lignesSep.map(l => ({ id: l.id, refId: l.refId, saisiPar: l.saisiPar, ...decouper(l.sel.value), montant: lireMontant(l.m.value) }));
      if (autres.some(l => !l.categorie || !l.montant)) return toast('Complète chaque ligne séparée', 'erreur');
      const montantPrincipal = arrondi(t - autres.reduce((s, l) => s + l.montant, 0));
      if (montantPrincipal < 0) return toast('Les lignes séparées dépassent le total', 'erreur');
      const lignes = [{ id: principale?.id, refId: principale?.refId, saisiPar: principale?.saisiPar, ...decouper(catPrincipale.value), montant: montantPrincipal }, ...autres]
        .filter((l, i) => i === 0 || l.montant);

      // Case bleue cochée : paiement supplémentaire sur le prêt choisi.
      let pretExtra = null;
      if (zonePret.style.display !== 'none' && casePret.checked && lignes.length === 1) {
        pretExtra = pretsOfferts.find(p => p.id === choixPret.value) || pretsOfferts[0] || null;
        if (pretExtra) lignes[0].id = lignes[0].id || uuid();
      }
      let remplaceFixeId = null;
      if (!pretExtra && !edition && type === 'depense' && lignes.length === 1) {
        const fx = fixeCorrespondant(date.value, commerce.value, lignes[0].categorie, lignes[0].sousCategorie);
        if (fx && await confirmer(`Remplacer la dépense fixe « ${fx.fixe.nom} »${E.rapide ? '' : ` (${argent(fx.montant)})`} de ${nomMois(date.value.slice(0, 7))} par ${argent(t)} ?`,
          { oui: 'Remplacer', non: 'Non, ajouter en plus' })) {
          remplaceFixeId = fx.id;
        }
      }
      // Historique du total : [origine, ..., actuel]. Retour au montant d'origine = plus de marqueur.
      let chaine = suivreMontant ? chaineAvant : [];
      if (suivreMontant && arrondi(t) !== totalAvant) {
        chaine = chaine.length ? [...chaine] : [totalAvant];
        if (arrondi(t) === chaine[0]) chaine = [];
        else chaine.push(arrondi(t));
      }
      await enregistrerFacture({
        factureId: principale?.factureId, date: date.value, commerce: commerce.value.trim(), type, lignes,
        source: principale?.source || source, note: texteNote, remplaceFixeId,
        anciennesLignes: lignesExistantes || [], historiqueMontant: chaine.length >= 2 ? JSON.stringify(chaine) : '',
        enTeteLue: !edition && prerempli.lu ? (photo ? photo.enTete() : prerempli.enTete || '') : '',
        apprentissage: photo ? photo.apprentissage() : null
      });
      if (pretExtra) await ajouterExtraDepuisDepense(pretExtra, date.value, t, lignes[0].id);
      fermer();
      if (E.rapide) return E.rapide.apres({ montant: t, commerce: commerce.value.trim() }); // app Facture
      toast(edition ? 'Modification enregistrée ✓' : `${type === 'revenu' ? 'Revenu' : 'Dépense'} de ${argent(t)} enregistré${type === 'revenu' ? '' : 'e'} ✓`);
    }

    async function effacer() {
      const msg = principale.source === 'fixe'
        ? `Retirer « ${principale.commerce} » du ${principale.date} ? (La dépense fixe reste prévue les autres fois.)`
        : automatique ? `Retirer « ${principale.commerce} » du ${principale.date} ? (Le revenu reste prévu les autres fois.)`
        : 'Supprimer cette entrée ?';
      if (!await confirmer(msg, { oui: 'Supprimer', danger: true })) return;
      // Une occurrence prévue pas encore créée est enregistrée comme supprimée (sinon elle réapparaîtrait).
      const nonCreees = lignesExistantes.filter(l => !E.transactions.some(t => t.id === l.id));
      if (nonCreees.length) await sauver('Transactions', nonCreees.map(l => ({ ...l, supprime: true })));
      await supprimer('Transactions', lignesExistantes.map(l => l.id));
      synchroniserBientot();
      fermer();
      toast('Supprimé');
    }

    const texteLu = prerempli.texte ? h('details', { class: 'texte-lu' }, h('summary', {}, 'Voir le texte lu sur la photo'),
      h('pre', {}, prerempli.texte)) : null;
    const historiqueTxt = suivreMontant && chaineAvant.length >= 2
      ? h('small', { class: 'montant-modifie' }, `Montant modifié — origine : ${chaineAvant.map(argent).join(' → ')}`) : null;
    const miniature = prerempli.image ? h('button', { type: 'button', class: 'miniature', 'aria-label': 'Voir la facture en grand',
      onclick: () => voirImage(prerempli.image) }, h('img', { src: prerempli.image, alt: 'Facture' }), h('span', {}, '🔍 Toucher pour agrandir')) : null;
    const form = h('form', { class: 'formulaire', onsubmit: enregistrer },
      miniature,
      prerempli.lu ? h('p', { class: 'bandeau-lu' }, '📷 Valeurs lues sur la photo — vérifie-les et corrige au besoin.') : null,
      h('label', { class: 'champ' }, h('span', { class: 'etiquette' }, etiquetteTotal, historiqueTxt ? ' ' : null, historiqueTxt), total,
        automatique ? h('small', { class: 'aide' }, 'Ce changement vaut seulement pour ce paiement : les suivants gardent le montant défini dans l\'onglet Récurrents.') : null),
      photo ? photo.elements.montant : null,
      zonePourboire,
      champ(type === 'revenu' ? 'Provenance' : 'Commerce', zoneCommerce),
      photo ? photo.elements.commerce : null,
      champ('Catégorie', catPrincipale), suggestion, zonePret,
      type === 'depense' ? h('div', {}, zoneSeparee, reste,
        h('button', { type: 'button', class: 'btn lien', onclick: () => ajouterLigne() }, '➕ Séparer dans une autre catégorie')) : null,
      champ('Date', date),
      photo ? photo.elements.date : null,
      champ('Note', note),
      h('div', { class: 'rangee-boutons' },
        edition ? h('button', { type: 'button', class: 'btn danger', onclick: effacer }, 'Supprimer') : null,
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer')),
      edition && principale.saisiPar ? h('small', { class: 'aide centre' }, `Saisi par ${principale.saisiPar}`) : null,
      texteLu);
    corps.append(form);
    majPret(true);
    majPourboire();
    if (!edition && !prerempli.montant) setTimeout(() => total.focus(), 250);
  }, { surFermer: () => {
    if (prerempli.image) URL.revokeObjectURL(prerempli.image); // l'image est jetée
    if (prerempli.lecture) prerempli.lecture.lecteur.fermer();
  } });
}

/**
 * Photo de facture (v2.09) : sous Montant, Commerce et Date, ce que l'app en pense et le bouton « 🎯 Montre-moi sur la photo ».
 * Retourne aussi ce qu'il faut retenir pour ce magasin à l'enregistrement.
 */
function outilsPhoto({ lecture, image, enTete }, champs) {
  const valeur = { montant: () => lireMontant(champs.montant.value), commerce: () => champs.commerce.value.trim(), date: () => champs.date.value };
  const texteDe = { montant: argent, commerce: v => v, date: v => new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' }).format(versDate(v)) };
  const proposes = { montant: lecture.montant, commerce: lecture.commerce || '', date: lecture.date };
  const montre = {}; // champ → { valeur, regle, textes, boite }
  const auj = new Date();
  const elements = {};

  function etat(nom) {
    const v = valeur[nom](), m = montre[nom];
    if (m && m.valeur === v) return ['bon', '🎯 Retenu pour les prochaines factures de ce magasin'];
    const propose = v === proposes[nom] && v;
    if (propose) {
      if (nom === 'montant') return lecture.etat === 'sur' ? ['bon', '✓ Vérifié avec les autres montants de la facture']
        : lecture.etat === 'appris' ? ['bon', '🎯 Trouvé à l\'endroit que tu m\'as appris'] : ['doute', '⚠️ À vérifier'];
      if (nom === 'commerce') return lecture.parNumero ? ['bon', '✓ Reconnu par ses numéros (téléphone, taxes…)'] : lecture.connu ? ['bon', '✓ Magasin déjà connu'] : ['doute', '⚠️ Nouveau magasin : vérifie le nom'];
      return ['', ''];
    }
    if (!v || (nom === 'date' && !proposes.date && v === aujourdhui())) return ['doute', nom === 'date' ? '⚠️ Date pas trouvée : aujourd\'hui par défaut' : '⚠️ Pas trouvé'];
    // Corrigé à la main : l'app a-t-elle de quoi s'en souvenir ?
    if (nom === 'montant' && retrouverMontant(lecture.lignes, v)) return ['bon', '✓ Retrouvé sur la photo : je m\'en souviendrai'];
    if (nom === 'date' && retrouverDate(lecture.lignes, lecture.texte, auj, v)) return ['bon', '✓ Retrouvée sur la photo : je m\'en souviendrai'];
    if (nom === 'commerce' && lecture.ids.length) return ['bon', '✓ Je le reconnaîtrai par ses numéros (téléphone, taxes…)'];
    return ['aide', ''];
  }
  function maj(nom) {
    const [classe, texte] = etat(nom);
    elements[nom].className = 'outil-photo ' + classe;
    elements[nom].replaceChildren(h('small', {}, texte),
      h('button', { type: 'button', class: 'btn-montrer', onclick: () => montrer(nom) }, classe === 'aide' ? '🎯 Montre-moi où c\'est sur la photo' : '🎯 Montrer'));
  }
  async function montrer(nom) {
    const v = valeur[nom]();
    const r = await encercler({
      image, champ: nom, actuelle: v && v !== proposes[nom] ? { valeur: v, texte: texteDe[nom](v) } : null,
      lire: async b => {
        // Un peu plus large que le trait ; première lecture (mots déjà lus dans la zone) en complément.
        const mx = (b.x1 - b.x0) * 0.04, my = (b.y1 - b.y0) * 0.08;
        const t = await lecture.lecteur.lireZone({ x0: b.x0 - mx, x1: b.x1 + mx, y0: b.y0 - my, y1: b.y1 + my });
        const inverse = nom === 'commerce' || !t ? await lecture.lecteur.lireZone(b, { inverser: true }) : '';
        return [t, inverse, motsDans(b)];
      },
      proposer: textes => interpreter(nom, textes, E.commerces, E.reglages, auj)
    });
    if (!r) return;
    const regle = nom === 'commerce' ? null : regleDeZone(lecture.lignes, r.boite, lecture.forme);
    if (nom === 'date') { // ordre jour / mois de ce magasin
      const d = r.textes.flatMap(x => analyserDates(x, auj, 800)).find(x => x.s === r.valeur && x.ordre);
      if (d) regle.o = d.ordre;
    }
    montre[nom] = { valeur: r.valeur, boite: r.boite, textes: r.textes, regle };
    champs[nom].value = nom === 'montant' ? String(r.valeur.toFixed(2)).replace('.', ',') : r.valeur;
    champs[nom].dispatchEvent(new Event('input', { bubbles: true }));
    champs[nom].dispatchEvent(new Event('change', { bubbles: true }));
    maj(nom);
  }
  const motsDans = b => lecture.lignes.map(l => l.mots.filter(m => {
    const x = (m.x0 + m.x1) / 2, y = (m.y0 + m.y1) / 2;
    return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
  }).map(m => m.t).join(' ')).filter(Boolean).join('\n');

  for (const nom of ['montant', 'commerce', 'date']) {
    elements[nom] = h('div', { class: 'outil-photo' });
    champs[nom].addEventListener('input', () => maj(nom));
    maj(nom);
  }
  const bon = nom => montre[nom] && montre[nom].valeur === valeur[nom]() ? montre[nom] : null;
  return {
    elements,
    /** Nom tel que lu : celui de la zone encerclée s'il y en a une (pas un numéro de téléphone). */
    enTete() {
      const m = bon('commerce');
      const t = m ? motsDans(m.boite).split('\n')[0] || '' : '';
      return t.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 4 && !identifiants(t).length ? t : enTete || '';
    },
    apprentissage() {
      const m = bon('commerce');
      return { lecture: { lignes: lecture.lignes, texte: lecture.texte, proposes, ids: [...new Set([...lecture.ids, ...(m ? m.textes.flatMap(identifiants) : [])])] },
        valeurs: { montant: valeur.montant(), date: valeur.date() },
        montre: { montant: bon('montant')?.regle, date: bon('date')?.regle }, auj };
    }
  };
}

/** Affiche la facture en plein écran : toucher pour zoomer, glisser pour se déplacer. */
function voirImage(url) {
  const img = h('img', { src: url, alt: 'Facture' });
  const zone = h('div', { class: 'visionneuse-zone' }, img);
  const fermer = () => { retirer(); fond.remove(); };
  const retirer = ajouterFermable(fermer); // le bouton « retour » du téléphone la ferme aussi
  const fond = h('div', { class: 'visionneuse' }, zone,
    h('button', { type: 'button', class: 'visionneuse-fermer', 'aria-label': 'Fermer', onclick: fermer }, '✕'),
    h('p', { class: 'visionneuse-aide' }, 'Touche l\'image pour zoomer'));
  img.addEventListener('click', ev => {
    const zoom = !fond.classList.contains('zoom');
    const r = img.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width, py = (ev.clientY - r.top) / r.height;
    fond.classList.toggle('zoom', zoom);
    if (zoom) requestAnimationFrame(() => {
      zone.scrollLeft = px * img.offsetWidth - zone.clientWidth / 2;
      zone.scrollTop = py * img.offsetHeight - zone.clientHeight / 2;
    });
  });
  document.body.append(fond);
}

/** Choix du type d'ajout (bouton ➕). */
export function ouvrirAjout(ouvrirPhoto) {
  feuille('Ajouter', (corps, fermer) => {
    corps.append(h('div', { class: 'grille-choix' },
      h('button', { class: 'choix', onclick: () => { fermer(); ouvrirPhoto(); } }, h('span', { class: 'gros' }, '📷'), 'Photo d\'une facture'),
      h('button', { class: 'choix', onclick: () => { fermer(); ouvrirSaisie({ type: 'depense' }); } }, h('span', { class: 'gros' }, '✍️'), 'Dépense manuelle'),
      h('button', { class: 'choix', onclick: () => { fermer(); ouvrirSaisie({ type: 'revenu' }); } }, h('span', { class: 'gros' }, '💵'), 'Revenu')));
  });
}

/** Liste des transactions d'un mois (regroupées par facture). */
/** Mouvement automatique : dépense fixe ou paie / revenu récurrent (fond pâle dans la liste). */
export const estFixe = t => ['fixe', 'paie', 'revenu-recurrent'].includes(t.source);

/** Mouvements d'un mois. voir = { fixes, saisis } : quels types de mouvements afficher. */
export function ecranTransactions(moisTxt, filtreCategorie = null, voir = { fixes: true, saisis: true }) {
  if (!voir.fixes && !voir.saisis) return h('p', { class: 'vide' }, 'Coche au moins une case ci-dessus.');
  const res = calculerMois(donneesCalc(), moisTxt);
  let lignes = res.lignes.filter(l => estFixe(l) ? voir.fixes : voir.saisis);
  if (filtreCategorie) lignes = lignes.filter(l => l.categorie === filtreCategorie);
  const groupes = grouper(lignes);
  if (!groupes.length) return h('p', { class: 'vide' }, 'Aucun mouvement pour ce mois.');
  // Du 1er à la fin du mois (v2.07) ; l'écran s'ouvre sur la ligne « Aujourd'hui » (app.js : placerSurAujourdhui).
  groupes.sort((a, b) => a[0].date.localeCompare(b[0].date));
  return listeEntrees(groupes, { jour: moisTxt === aujourdhui().slice(0, 7) ? aujourdhui() : null });
}

function grouper(lignes) {
  const factures = new Map();
  for (const l of lignes) {
    const k = l.factureId || l.id;
    if (!factures.has(k)) factures.set(k, []);
    factures.get(k).push(l);
  }
  return [...factures.values()].sort((a, b) => b[0].date.localeCompare(a[0].date) || (b[0].modifieLe || '').localeCompare(a[0].modifieLe || ''));
}

/**
 * Recherche dans tous les mouvements du fichier.
 * criteres = { type: 'tout' | 'revenu' | 'depense', categorie: '' | nom, texte, mois: '' | 'AAAA-MM' }
 * mois : seulement ce mois-là, fixes prévus compris (comme le graphique « Dépenses par catégorie »).
 */
export function rechercherEntrees({ type = 'tout', categorie = '', texte = '', mois = '' }) {
  let lignes = mois ? calculerMois(donneesCalc(), mois).lignes : E.transactions.filter(t => !t.supprime);
  if (type !== 'tout') lignes = lignes.filter(t => t.type === type);
  if (categorie) lignes = lignes.filter(t => t.categorie === categorie);
  let groupes = grouper(lignes);
  const q = normaliser(texte);
  if (q) {
    const chiffres = q.replace(/[\s$]/g, '').replace(',', '.');
    const estMontant = /^\d+(\.\d{0,2})?$/.test(chiffres);
    const correspond = g => {
      const total = arrondi(g.reduce((s, l) => s + Number(l.montant), 0));
      if (estMontant && [total, ...g.map(l => Number(l.montant))].some(m => m.toFixed(2).startsWith(chiffres))) return true;
      return g.some(l => normaliser([l.commerce, l.note, l.categorie, l.sousCategorie, l.saisiPar].join(' ')).includes(q));
    };
    groupes = groupes.filter(correspond);
  }
  return groupes;
}

export function listeEntrees(groupes, { avecAnnee = false, jour = null } = {}) {
  const liste = h('ul', { class: 'liste-tx' });
  let dateCourante = null;
  const fmtDate = new Intl.DateTimeFormat('fr-CA', avecAnnee
    ? { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }
    : { weekday: 'long', day: 'numeric', month: 'long' });
  // jour : ligne « Aujourd'hui » toujours affichée, même sans mouvement ce jour-là.
  let jourMis = !jour;
  const ligneJour = () => { jourMis = true; liste.append(h('li', { class: 'date-sep jour-actuel' }, `Aujourd'hui · ${fmtDate.format(versDate(jour))}`)); };
  const jourVide = () => { ligneJour(); liste.append(h('li', { class: 'jour-vide' }, 'Aucun mouvement aujourd\'hui')); };
  for (const g of groupes) {
    if (g[0].date !== dateCourante) {
      dateCourante = g[0].date;
      if (!jourMis && dateCourante > jour) jourVide();
      if (!jourMis && dateCourante === jour) ligneJour();
      else liste.append(h('li', { class: 'date-sep' }, fmtDate.format(versDate(dateCourante))));
    }
    const total = arrondi(g.reduce((s, l) => s + Number(l.montant), 0));
    const p = [...g].sort((a, b) => b.montant - a.montant)[0];
    const virtuelle = !E.transactions.some(t => t.id === p.id);
    const prevu = p.statut === 'prevu';
    const sousTitre = g.length > 1 ? `${g.length} catégories` : `${p.categorie}${p.sousCategorie ? ' › ' + p.sousCategorie : ''}`;
    liste.append(h('li', {
      class: 'tx' + (prevu ? ' prevu' : '') + (estFixe(p) ? ' fixe' : ''),
      onclick: () => {
        // Paie, revenu récurrent ou dépense fixe pas encore créé (mois futur) : on le modifie quand même ;
        // le changement ne vaut que pour ce paiement, les suivants gardent le montant du modèle.
        const tout = virtuelle ? g : E.transactions.filter(t => !t.supprime && (t.factureId || t.id) === (p.factureId || p.id));
        ouvrirSaisie({ type: p.type, lignesExistantes: tout });
      }
    },
      h('span', { class: 'tx-icone' }, icone(p.categorie)),
      h('span', { class: 'tx-texte' },
        h('strong', {}, p.commerce || p.sousCategorie || p.categorie),
        h('small', {}, sousTitre,
          p.source === 'fixe' ? ' · 📌 fixe' : '',
          prevu ? ' · prévu' : '',
          p.saisiPar && E.moi && p.saisiPar !== E.moi ? ` · ${p.saisiPar}` : '')),
      h('span', { class: 'tx-montant ' + (p.type === 'revenu' ? 'positif' : '') + (g.some(montantModifie) ? ' modifie' : ''),
        title: g.some(montantModifie) ? 'Montant modifié après l\'enregistrement' : null },
        (p.type === 'revenu' ? '+ ' : '') + argent(total) + (g.some(montantModifie) ? ' *' : ''))));
  }
  if (!jourMis) jourVide();
  return liste;
}

/** Confirmation des revenus et dépenses fixes dont la date est arrivée (case « 🔔 »). */
export function ouvrirConfirmations() {
  const aConfirmer = montantsAConfirmer();
  if (!aConfirmer.length) return;
  const fmtDate = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
  feuille('Montants à confirmer', (corps, fermer) => {
    corps.append(h('p', { class: 'aide' }, 'Vérifie le vrai montant, modifie-le au besoin, puis confirme. Seul ce paiement change, pas les suivants.'));
    for (const t of aConfirmer) {
      const m = champMontant(t.montant);
      const ligne = h('div', { class: 'confirm-ligne' },
        h('div', {}, h('strong', {}, t.commerce),
          h('small', { class: t.type === 'revenu' ? 'positif' : '' }, t.type === 'revenu' ? '💵 Revenu' : '📌 Dépense fixe'),
          h('small', {}, fmtDate.format(versDate(t.date)))),
        m,
        h('button', { class: 'btn primaire petit', onclick: async () => {
          const v = lireMontant(m.value);
          if (v === null) return toast('Montant invalide', 'erreur');
          const rec = { ...t, montant: v, statut: 'confirme', saisiPar: t.saisiPar || E.moi };
          await sauver('Transactions', rec);
          if (t.type === 'depense' && E.majInteretsMarge) { // paiement d'une marge : ses intérêts suivent le vrai montant
            E.transactions = E.transactions.map(x => x.id === rec.id ? rec : x);
            await E.majInteretsMarge();
          }
          synchroniserBientot();
          ligne.remove();
          toast(`${t.commerce} : ${argent(v)} confirmé ✓`);
          if (!corps.querySelector('.confirm-ligne')) fermer();
        } }, 'Confirmer'));
      corps.append(ligne);
    }
  });
}
