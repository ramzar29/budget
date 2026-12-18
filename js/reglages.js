// Écran Réglages (profil, sécurité, synchro, catégories, commerces) et onglet Récurrents (revenus récurrents, dépenses fixes).
import { h, feuille, toast, confirmer, champ, champMontant, lireMontant } from './ui.js';
import { E, categoriesPar, icone, reglage, demandePourboire, changerPourboire, rafraichirPrevus, utilisateurs, epicerie, rappelActif, enregistrerRappel } from './etat.js';
import { sauver, supprimer, getMeta, setMeta, uuid, toutEffacer } from './db.js';
import { argent, FREQUENCES_FIXES, UNITES, intervalle, libelleFrequence, premierPaiement, datesChoisies, moisDuFixe, datesFixe, decalerMois, historiqueDe, montantA, montantFixe, aujourdhui, moisCourant, nomMois, normaliser, epicerieDuMois, FERIES_AUTO, joursFeries, configurerFeries, reporteOuvrable, marqueOuvrable, versDate } from './calc.js';
import { tester, synchroniser } from './sync.js';
import { blocQuand } from './quand.js';
import { transfererVersAndroid } from './transfert.js';
import { FREQ_PRET, pretDeFixe, champsPret, sectionsPret, enregistrerPretDeFixe, retirerPret, estMarge, margeDuPaiement, fixeDuPret, resumeMarge, zonePaiementsMarge,
  champsMarge, sectionsMarge, enregistrerMargeDeFixe, retirerMarge } from './prets.js';
import qrcode from './qrcode.js'; // copie locale (aucun site externe : le code QR contient le jeton)
import { definirNip, verifierNip, biometrieDisponible, biometrieActive, activerBiometrie, desactiverBiometrie } from './lock.js';

const SEP = '¦';
const NOMS_MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function section(titre, ...contenu) {
  return h('section', { class: 'carte reglage' }, h('h3', {}, titre), ...contenu);
}
function rangee(texte, detail, onclick, droite = '›', classe = '') {
  return h('button', { class: 'rangee' + (classe ? ' ' + classe : ''), onclick },h('span', {}, h('strong', {}, texte), detail ? h('small', {}, detail) : null), h('span', { class: 'chevron' }, droite));
}

export async function ecranReglages(rafraichir) {
  const racine = h('div', { class: 'reglages' });
  const apiUrl = (await getMeta('apiUrl')) || '';
  const bioDispo = await biometrieDisponible();
  const bioActive = await biometrieActive();

  // ---- Profil
  racine.append(section('👤 Profil',
    rangee('Je suis', E.moi || '—', () => choisirMoi(rafraichir)),
    rangee('Utilisateurs du budget', utilisateurs().join(', ') || '—', () => modifierUtilisateurs(rafraichir)),
    rangee('Début du suivi', nomMois(E.debut), () => modifierDebut(rafraichir))));

  // ---- Sécurité
  racine.append(section('🔒 Sécurité',
    rangee('Changer le NIP', null, () => changerNip()),
    bioDispo ? rangee('Déverrouillage biométrique', bioActive ? 'Activé' : 'Désactivé', async () => {
      try {
        if (bioActive) { await desactiverBiometrie(); toast('Biométrie désactivée'); }
        else { await activerBiometrie(E.moi); toast('Biométrie activée ✓'); }
      } catch { toast('Biométrie annulée', 'erreur'); }
      rafraichir();
    }) : h('p', { class: 'aide' }, 'Biométrie non disponible sur cet appareil (NIP seulement).')));

  // v2.15 (démo) : plus de section Synchronisation (sync.js DEMO).

  // ---- Partage
  racine.append(section('👥 Partager le budget',
    rangee('📤 Envoyer l\'app', 'Le lien pour l\'installer : chaque personne a sa propre démo, vide au départ', () => envoyerApp()),
    rangee('📦 Transférer vers l\'app Android', 'Crée un fichier avec ton budget pour l\'app Android Budget', () => transfererVersAndroid())));

  // ---- Écon. Intérêts (propre à ce téléphone)
  racine.append(section('💰 Écon. Intérêts',
    rangee('Afficher l\'onglet sur ce téléphone', E.econVisible ? 'Oui' : 'Non — l\'onglet est caché', async () => {
      E.econVisible = !E.econVisible;
      await setMeta('econVisible', E.econVisible);
      toast(E.econVisible ? 'Onglet Écon. Intérêts affiché ✓' : 'Onglet Écon. Intérêts caché');
      rafraichir();
    }, E.econVisible ? '✓' : '○'),
    h('p', { class: 'aide' }, 'Prêts, paiements supplémentaires et intérêts économisés. Ce choix ne touche que ce téléphone ; '
      + 'les données des prêts sont sauvegardées dans le Google Sheets (onglet Prets).')));

  // ---- Jours fériés (partagés par la synchro)
  racine.append(sectionFeries(rafraichir));

  // ---- Catégories
  racine.append(section('🗂️ Catégories',
    rangee('Catégories de dépenses', `${categoriesPar('depense').size} catégories`, () => gererCategories('depense', rafraichir)),
    rangee('Catégories de revenus', `${categoriesPar('revenu').size} catégories`, () => gererCategories('revenu', rafraichir)),
    rangee('Commerces connus', `${E.commerces.length} commerces`, () => gererCommerces(rafraichir))));

  // ---- Démonstration (v2.14)
  racine.append(section('🧹 Démonstration',
    rangee('Remettre l\'app à zéro pour une démo', 'Efface tout ce qui est sur ce téléphone et débranche le Google Sheets', () => remettreAZero(), '›', 'danger'),
    h('p', { class: 'aide' }, 'Efface tout ce qui a été entré sur ce téléphone, pour repartir à neuf.')));

  racine.append(h('p', { class: 'aide centre' }, 'Budget Démo · v2.23'));
  return racine;
}

// Onglet « Récurrents » : revenus récurrents et dépenses fixes.
export function ecranRecurrents(rafraichir) {
  const racine = h('div', { class: 'reglages' });

  const ep = epicerie();
  racine.append(section('🛒 Épicerie',
    rangee('Montant prévu', ep.montant
      ? `${argent(ep.montant)} par ${ep.frequence}${ep.frequence === 'semaine' ? ` · ≈ ${argent(epicerieDuMois(ep, moisCourant()))} ce mois` : ''}`
      : 'Aucun — touche pour en ajouter un', () => modifierEpicerie(rafraichir))));

  const revs = E.revenus.map(r => rangee(r.nom + marqueOuvrable(r),
    `${libelleFrequence(r.frequence)} · ${argent(montantA(r, aujourdhui()))}${r.personne ? ' · ' + r.personne : ''}${r.actif === false ? ' · inactif' : ''}`,
    () => modifierRevenu(r, rafraichir), '›', r.actif === false ? 'inactif' : ''));
  racine.append(section('💵 Revenus récurrents', ...revs,
    h('button', { class: 'btn lien', onclick: () => modifierRevenu(null, rafraichir) }, '➕ Ajouter un revenu récurrent')));

  // Une marge de crédit = une seule ligne, même avec plusieurs paiements (v2.05).
  const fixes = E.fixes.filter(f => !margeDuPaiement(f.id)).map(f => rangee(f.nom + marqueOuvrable(f),
    estMarge(pretDeFixe(f.id)) ? `${resumeMarge(pretDeFixe(f.id))} · ${f.categorie}${f.actif === false ? ' · inactif' : ''}${etiquettePret(f)}`
    : `${libelleFrequence(f.frequence)}${premierPaiement(f) ? ` · dès le ${premierPaiement(f)}` : ''} · ${argent(montantFixe(f, aujourdhui()))} · ${f.categorie}${f.actif === false ? ' · inactif' : ''}${etiquettePret(f)}`,
    () => modifierFixe(f, rafraichir), '›', f.actif === false ? 'inactif' : ''));
  racine.append(section('📌 Dépenses fixes', ...fixes,
    h('button', { class: 'btn lien', onclick: () => modifierFixe(null, rafraichir) }, '➕ Ajouter une dépense fixe')));

  return racine;
}

// ------------------------------------------------------------------ Épicerie (montant prévu)
function modifierEpicerie(rafraichir) {
  feuille('🛒 Épicerie', (corps, fermer) => {
    const ep = epicerie();
    const montant = champMontant(ep.montant || '');
    const freq = h('select', {}, h('option', { value: 'semaine', selected: ep.frequence === 'semaine' }, 'Par semaine'),
      h('option', { value: 'mois', selected: ep.frequence === 'mois' }, 'Par mois'));
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const m = montant.value.trim() ? lireMontant(montant.value) : 0;
      if (m === null || m < 0) return toast('Montant invalide', 'erreur');
      await reglage('epicerieMontant', String(m));
      await reglage('epicerieFrequence', freq.value);
      E.reglages.epicerieMontant = String(m); E.reglages.epicerieFrequence = freq.value;
      fermer(); rafraichir(); toast(m ? 'Montant d\'épicerie enregistré ✓' : 'Estimation d\'épicerie retirée');
    } },
      h('p', { class: 'aide' }, 'Ce montant sert à prévoir l\'épicerie des jours qui ne sont pas encore passés. Les jours passés comptent '
        + 'seulement ce que tu as vraiment entré (sous-catégorie Épicerie). À la fin du mois, il ne reste que le réel.'),
      champ('Montant prévu', montant, 'Laisse vide (ou 0) pour ne pas estimer l\'épicerie.'),
      champ('Fréquence', freq),
      h('div', { class: 'rangee-boutons' }, h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

// ------------------------------------------------------------------ Profil
export function choisirMoi(rafraichir, obligatoire = false) {
  return new Promise(resolve => {
    feuille('Je suis…', (corps, fermer) => {
      const noms = utilisateurs();
      const autre = h('input', { type: 'text', placeholder: 'Ton prénom' });
      async function choisir(nom) {
        nom = nom.trim();
        if (!nom) return;
        await setMeta('moi', nom);
        E.moi = nom;
        if (!noms.includes(nom)) await reglage('utilisateurs', [...noms, nom].join(','));
        fermer(nom);
      }
      corps.append(
        ...noms.map(n => h('button', { class: 'btn secondaire large', onclick: () => choisir(n) }, n)),
        h('form', { class: 'formulaire', onsubmit: e => { e.preventDefault(); choisir(autre.value); } },
          champ(noms.length ? 'Ou un autre prénom' : 'Prénom', autre),
          h('button', { type: 'submit', class: 'btn primaire' }, 'Continuer')));
    }, { surFermer: v => { resolve(v); rafraichir && rafraichir(); } });
  });
}

function modifierUtilisateurs(rafraichir) {
  feuille('Utilisateurs du budget', (corps, fermer) => {
    const champTxt = h('input', { type: 'text', value: utilisateurs().join(', ') });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const liste = champTxt.value.split(',').map(s => s.trim()).filter(Boolean);
      await reglage('utilisateurs', liste.join(','));
      fermer(); rafraichir();
    } }, champ('Prénoms séparés par des virgules', champTxt, 'Ex. : Samuel, Marie. Sert au champ « Saisi par » et aux paies.'),
      h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer')));
  });
}

function modifierDebut(rafraichir) {
  feuille('Début du suivi', (corps, fermer) => {
    const m = h('input', { type: 'month', value: E.debut });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      if (!m.value) return;
      await reglage('debut', m.value);
      fermer(); rafraichir();
    } }, champ('Premier mois suivi', m, 'Les paies et dépenses fixes sont prévues à partir de ce mois.'),
      h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer')));
  });
}

// ------------------------------------------------------------------ Sécurité
export function demanderNouveauNip() {
  return new Promise(resolve => {
    feuille('Choisis un NIP', (corps, fermer) => {
      const a = h('input', { type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'new-password' });
      const b = h('input', { type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'new-password' });
      corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
        e.preventDefault();
        if (!/^\d{4,8}$/.test(a.value)) return toast('4 à 8 chiffres', 'erreur');
        if (a.value !== b.value) return toast('Les deux NIP ne correspondent pas', 'erreur');
        await definirNip(a.value);
        fermer(true);
      } }, champ('NIP (4 à 8 chiffres)', a), champ('Confirme le NIP', b),
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer')));
      setTimeout(() => a.focus(), 250);
    }, { surFermer: v => resolve(!!v) });
  });
}

function changerNip() {
  feuille('Changer le NIP', (corps, fermer) => {
    const actuel = h('input', { type: 'password', inputmode: 'numeric', maxlength: 8 });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      if (!await verifierNip(actuel.value)) return toast('NIP actuel incorrect', 'erreur');
      fermer();
      if (await demanderNouveauNip()) toast('NIP modifié ✓');
    } }, champ('NIP actuel', actuel), h('button', { type: 'submit', class: 'btn primaire' }, 'Continuer')));
  });
}

// ------------------------------------------------------------------ Partage
const adresseApp = () => location.origin + location.pathname;

async function envoyerApp() {
  const texte = 'Voici l\'app de budget. Ouvre le lien dans Chrome, puis menu ⋮ › « Ajouter à l\'écran d\'accueil ». ' +
    'Ensuite, je te montrerai un code QR pour relier ton téléphone à notre budget.';
  try {
    if (navigator.share) { await navigator.share({ title: 'Budget', text: texte, url: adresseApp() }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(texte + ' ' + adresseApp()); toast('Lien copié ✓'); }
  catch { toast('Lien : ' + adresseApp(), 'info'); }
}

async function relierTelephone() {
  const u = await getMeta('apiUrl'), j = await getMeta('jeton');
  if (!u || !j) return toast('Configure d\'abord la connexion au Google Sheets', 'erreur');
  feuille('Relier un autre téléphone', (corps, fermer) => {
    const nip = h('input', { type: 'password', inputmode: 'numeric', maxlength: 8 });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      if (!await verifierNip(nip.value)) return toast('NIP incorrect', 'erreur');
      const lien = adresseApp() + '#relier&u=' + encodeURIComponent(u) + '&j=' + encodeURIComponent(j);
      const code = qrcode(0, 'M'); code.addData(lien); code.make();
      corps.replaceChildren(
        h('div', { class: 'code-qr' }, h('img', { src: code.createDataURL(6, 4), alt: 'Code QR' })),
        h('ol', { class: 'aide etapes-qr' },
          h('li', {}, 'Sur l\'autre téléphone, ouvre l\'appareil photo et vise ce code.'),
          h('li', {}, 'Touche le lien qui apparaît : l\'app s\'ouvre.'),
          h('li', {}, 'Crée le profil (nom et NIP de cette personne), puis touche « Tester et enregistrer ».')),
        h('p', { class: 'aide' }, '🔒 Ce code contient la clé de ton budget : montre-le seulement à la personne voulue, ne l\'envoie pas par message. ' +
          'Téléphone perdu ? Lance « changerJeton » dans Apps Script, puis relie de nouveau vos téléphones.'),
        h('button', { class: 'btn primaire', onclick: () => fermer() }, 'Terminé'));
    } }, champ('Ton NIP', nip, 'Pour afficher le code QR.'), h('button', { type: 'submit', class: 'btn primaire' }, 'Afficher le code QR')));
    setTimeout(() => nip.focus(), 250);
  });
}

// ------------------------------------------------------------------ Démonstration (v2.14)
function remettreAZero() {
  feuille('Remettre l\'app à zéro', (corps, fermer) => {
    const nip = h('input', { type: 'password', inputmode: 'numeric', maxlength: 8 });
    corps.append(
      h('p', {}, 'Toutes les données de ce téléphone seront effacées : mouvements, dépenses fixes, revenus, prêts, réglages, NIP et empreinte.'),
      h('p', { class: 'aide' }, 'Le Google Sheets est débranché (rien de la démo n\'y sera envoyé), mais il n\'est pas modifié. '
        + 'Vérifie d\'abord que tout ton budget est bien dans l\'app Android.'),
      h('form', { class: 'formulaire', onsubmit: async e => {
        e.preventDefault();
        if (!await verifierNip(nip.value)) return toast('NIP incorrect', 'erreur');
        if (!await confirmer('Tout effacer sur ce téléphone ? Impossible d\'annuler.', { oui: 'Tout effacer', danger: true })) return;
        await toutEffacer();
        fermer();
        location.reload();
      } }, champ('Ton NIP', nip, 'Pour confirmer que c\'est bien toi.'), h('button', { type: 'submit', class: 'btn danger' }, 'Tout effacer')));
    setTimeout(() => nip.focus(), 250);
  });
}

// ------------------------------------------------------------------ Synchro
export function configurerSync(rafraichir) {
  return new Promise(resolve => {
    feuille('Connexion au Google Sheets', async (corps, fermer) => {
      const recu = await getMeta('relierEnAttente');
      const url = h('input', { type: 'url', value: (recu && recu.u) || (await getMeta('apiUrl')) || '', placeholder: 'https://script.google.com/macros/s/…/exec' });
      const jeton = h('input', { type: 'password', value: (recu && recu.j) || (await getMeta('jeton')) || '', autocomplete: 'off' });
      const statut = h('p', { class: 'aide' }, recu ? '✓ Adresse et jeton reçus par le code QR. Touche « Tester et enregistrer ».' : '');
      corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
        e.preventDefault();
        statut.textContent = 'Vérification…';
        try {
          const rep = await tester(url.value.trim(), jeton.value.trim());
          await setMeta('apiUrl', url.value.trim());
          await setMeta('jeton', jeton.value.trim());
          await setMeta('relierEnAttente', null);
          toast(recu ? 'Budget relié ✓' : `Connecté à « ${rep.fichier} » ✓`);
          fermer(true);
          synchroniser();
        } catch (err) {
          statut.textContent = err.message === 'jeton-invalide' ? '❌ Jeton secret invalide.' : '❌ Impossible de joindre le script. Vérifie l\'adresse et ta connexion.';
        }
      } }, champ('Adresse de l\'application Web (finit par /exec)', url),
        champ('Jeton secret', jeton, 'Affiché dans le journal d\'Apps Script à l\'étape « configurer ».'),
        statut, h('button', { type: 'submit', class: 'btn primaire' }, 'Tester et enregistrer')));
    }, { surFermer: v => { resolve(!!v); rafraichir && rafraichir(); } });
  });
}

/** Case « 🔔 Me demander de confirmer le montant » (revenus et dépenses fixes, v2.07). */
function caseRappel(refId, type) {
  const coche = h('input', { type: 'checkbox', checked: rappelActif(refId, type) });
  return { coche, element: h('div', { class: 'case-rappel' },
    h('label', { class: 'case' }, coche, ' 🔔 Me demander de confirmer le montant'),
    h('small', { class: 'aide' }, 'Quand la date arrive, l\'app demande le vrai montant à l\'ouverture. Décochée : le montant prévu est compté tel quel.')) };
}

// ------------------------------------------------------------------ Revenus récurrents
function modifierRevenu(r, rafraichir) {
  const nouveau = !r;
  r = r || { id: uuid(), nom: '', personne: E.moi, frequence: '2sem', dateReference: '', moisPaiement: '', jourOuvrable: '',
    categorie: 'Salaire', sousCategorie: 'Paie', montant: '', historique: '[]', actif: true };
  feuille(nouveau ? 'Nouveau revenu récurrent' : r.nom, (corps, fermer) => {
    const nom = h('input', { type: 'text', value: r.nom, placeholder: 'Ex. : Paie Samuel, Allocations' });
    const personne = h('select', {}, h('option', { value: '' }, 'Commun (tout le monde)'),
      ...utilisateurs().map(u => h('option', { value: u, selected: u === r.personne }, u)));
    const quand = blocQuand(r, { titrePremier: 'Date d\'un versement', aidePremier: 'Ex. : la première paie de l\'année. Les suivantes sont calculées à partir d\'elle.' });
    const cat = h('select', {});
    for (const [c, sous] of categoriesPar('revenu')) {
      const g = h('optgroup', { label: c });
      for (const s of sous) g.append(h('option', { value: c + SEP + s, selected: c === r.categorie && s === r.sousCategorie }, s));
      cat.append(g);
    }
    const hist = historiqueDe(r);
    const montant = champMontant(nouveau ? '' : montantA(r, aujourdhui()));
    const aPartirDu = h('input', { type: 'date', value: aujourdhui() });
    const actif = h('input', { type: 'checkbox', checked: r.actif !== false });
    const rappel = caseRappel(r.id, 'revenu');

    const histTexte = hist.length > 1 ? h('small', { class: 'aide' }, 'Historique : ',
      hist.map(e => `${argent(e.montant)} dès le ${e.du}`).join(' · ')) : null;

    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      const m = lireMontant(montant.value);
      if (!nom.value.trim() || m === null) return toast('Nom et montant requis', 'erreur');
      const q = quand.lire();
      if (q.erreur) return toast(q.erreur, 'erreur');
      const debutHist = q.dateReference || datesChoisies(q)[0] || '2000-01-01';
      let h2 = hist;
      if (nouveau || !h2.length) h2 = [{ du: debutHist, montant: m }];
      else if (m !== montantA(r, aPartirDu.value)) {
        h2 = h2.filter(x => x.du < aPartirDu.value).concat([{ du: aPartirDu.value, montant: m }]);
        if (!h2.some(x => x.du <= debutHist)) h2.unshift({ du: debutHist, montant: hist[0].montant });
      }
      const [c, s] = cat.value.split(SEP);
      const rec = { ...r, nom: nom.value.trim(), personne: personne.value, ...q,
        categorie: c, sousCategorie: s, montant: h2[h2.length - 1].montant, historique: JSON.stringify(h2), actif: actif.checked };
      await sauver('Revenus', rec);
      await enregistrerRappel(rec.id, 'revenu', rappel.coche.checked);
      E.revenus = E.revenus.filter(x => x.id !== rec.id).concat(rec);
      await rafraichirPrevus(rec.id);
      fermer(); rafraichir(); toast('Revenu enregistré ✓');
    } },
      champ('Nom', nom),
      champ('Personne', personne, 'La demande de confirmation apparaît seulement sur le téléphone de cette personne.'),
      quand.element,
      champ('Catégorie', cat),
      champ('Montant net par versement', montant),
      nouveau ? null : champ('Ce montant s\'applique à partir du', aPartirDu, 'Les versements avant cette date gardent l\'ancien montant.'),
      histTexte,
      rappel.element,
      h('label', { class: 'case' }, actif, ' Actif'),
      h('div', { class: 'rangee-boutons' },
        nouveau ? null : h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer(`Supprimer « ${r.nom} » ? Les versements déjà confirmés sont conservés.`, { oui: 'Supprimer', danger: true })) return;
          await supprimer('Revenus', r.id);
          E.revenus = E.revenus.filter(x => x.id !== r.id);
          await rafraichirPrevus(r.id);
          fermer(); rafraichir();
        } }, 'Supprimer'),
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

// ------------------------------------------------------------------ Dépenses fixes
function etiquettePret(f) {
  const p = pretDeFixe(f.id);
  if (p) return estMarge(p) ? ' · 💳 marge de crédit' : ' · 🏦 prêt détaillé';
  const m = margeDuPaiement(f.id);
  return m ? ` · 💳 paiement de « ${m.nom} »` : '';
}
// Type « Standard » ou « Prêt détaillé » (v2.01) : un prêt détaillé ajoute le calcul des intérêts (onglet Écon. Intérêts).
export function modifierFixe(f, rafraichir) {
  // Paiement secondaire d'une marge : ouvrir la fiche de la marge.
  const margeParent = f && margeDuPaiement(f.id);
  if (margeParent && fixeDuPret(margeParent)) return modifierFixe(fixeDuPret(margeParent), rafraichir);
  const nouveau = !f;
  f = f || { id: uuid(), nom: '', categorie: '', sousCategorie: '', montant: '', frequence: 'mensuel', moisPaiement: '', motsCles: '', actif: true,
    dateReference: '', historique: '[]', jourOuvrable: '' };
  const pret = nouveau ? null : pretDeFixe(f.id);
  feuille(nouveau ? 'Nouvelle dépense fixe' : f.nom, (corps, fermer) => {
    const hist = historiqueDe(f);
    const montantActuel = nouveau ? '' : montantFixe(f, aujourdhui());
    const typeActuel = !pret ? 'standard' : estMarge(pret) ? 'marge' : 'pret';
    const type = h('select', {}, h('option', { value: 'standard', selected: typeActuel === 'standard' }, 'Standard'),
      h('option', { value: 'pret', selected: typeActuel === 'pret' }, '🏦 Prêt détaillé (économie d\'intérêts)'),
      h('option', { value: 'marge', selected: typeActuel === 'marge' }, '💳 Marge de crédit'));
    const nom = h('input', { type: 'text', value: f.nom, placeholder: 'Ex. : Hypothèque, Hydro-Québec' });
    const cat = h('select', {}, h('option', { value: '' }, '— Choisir —'));
    for (const [c, sous] of categoriesPar('depense')) {
      const g = h('optgroup', { label: `${icone(c)} ${c}` });
      for (const s of sous) g.append(h('option', { value: c + SEP + s, selected: c === f.categorie && s === f.sousCategorie }, s));
      cat.append(g);
    }
    const montant = champMontant(montantActuel);
    const aPartirDu = h('input', { type: 'date', value: aujourdhui() });
    // Bloc « Quand ? » : un prêt détaillé n'accepte que semaine, 2 semaines ou mois.
    const zoneQuand = h('div', {});
    let quand;
    const construireQuand = base => { quand = blocQuand(base, type.value === 'pret' ? { frequences: FREQ_PRET } : {}); zoneQuand.replaceChildren(quand.element); };
    construireQuand(f);
    const champs = champsPret(typeActuel === 'pret' ? pret : null);
    const champsM = champsMarge(typeActuel === 'marge' ? pret : null);
    const sections = typeActuel === 'pret' ? sectionsPret(pret.id) : typeActuel === 'marge' ? sectionsMarge(pret.id) : null;
    // Marge existante : tous ses paiements dans une seule zone bleue sous le nom (v2.06) ; sinon « Quand ? » + montant.
    const zoneMarge = typeActuel === 'marge' ? zonePaiementsMarge(pret.id) : null;
    const titrePaiement = h('span', { class: 'titre-bloc' }, '💸 Paiements — premier paiement');
    const histTexte = hist.length > 1 ? h('small', { class: 'aide' }, 'Historique : ',
      hist.map(x => x.du <= '2000-01-01' ? `${argent(x.montant)} au départ` : `${argent(x.montant)} dès le ${x.du}`).join(' · ')) : null;
    const blocPaiement = h('div', {}, titrePaiement, zoneQuand,
      champ('Montant par paiement', montant, 'Modifiable pour un paiement précis dans l\'écran Mouvements.'),
      nouveau ? null : champ('Ce montant s\'applique à partir du', aPartirDu, 'Les paiements avant cette date gardent l\'ancien montant.'),
      histTexte);
    const margeExistante = () => type.value === 'marge' && typeActuel === 'marge';
    const notePret = h('p', { class: 'aide' }, 'Après l\'enregistrement, la fiche se rouvre pour ajouter les paiements supplémentaires, changements de taux et relevés.');
    const majType = () => {
      const t = type.value;
      champs.element.style.display = t === 'pret' ? '' : 'none';
      champsM.element.style.display = t === 'marge' ? '' : 'none';
      if (sections) sections.style.display = t === typeActuel ? '' : 'none';
      notePret.style.display = t !== 'standard' && t !== typeActuel ? '' : 'none';
      blocPaiement.style.display = margeExistante() ? 'none' : '';
      if (zoneMarge) zoneMarge.style.display = margeExistante() ? '' : 'none';
      blocPaiement.className = t === 'marge' && !margeExistante() ? 'zone-paiements' : '';
      titrePaiement.style.display = t === 'marge' && !margeExistante() ? '' : 'none';
    };
    type.addEventListener('change', () => { construireQuand({ ...f, ...quand.brut() }); majType(); });
    const motsCles = h('input', { type: 'text', value: f.motsCles || '', placeholder: 'Ex. : hydro, hydro-quebec' });
    const actif = h('input', { type: 'checkbox', checked: f.actif !== false });
    const rappel = caseRappel(f.id, 'depense');

    majType();
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      if (margeExistante()) {
        // Les paiements se modifient dans leurs cartes : ici, seulement le nom, la catégorie et la marge.
        if (!nom.value.trim() || !cat.value) return toast('Nom et catégorie requis', 'erreur');
        const lm = champsM.lire();
        if (lm.erreur) return toast(lm.erreur, 'erreur');
        const [c, s] = cat.value.split(SEP);
        const base = E.fixes.find(x => x.id === f.id) || f;
        const rec = { ...base, nom: nom.value.trim(), categorie: c, sousCategorie: s,
          motsCles: motsCles.value.split(',').map(normaliser).filter(Boolean).join('|'), actif: actif.checked };
        await sauver('DepensesFixes', rec);
        await enregistrerRappel(rec.id, 'depense', rappel.coche.checked);
        E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
        await rafraichirPrevus(rec.id);
        // v0.7.1 : la marge relue maintenant (un paiement a pu être ajouté ou retiré dans les cartes depuis l'ouverture).
        await enregistrerMargeDeFixe(rec, E.prets.find(x => x.id === pret.id && !x.supprime) || pret, lm);
        if (E.majInteretsMarge) await E.majInteretsMarge();
        fermer(); rafraichir(); toast('Marge enregistrée ✓');
        return;
      }
      const m = lireMontant(montant.value);
      if (!nom.value.trim() || !cat.value || m === null) return toast('Nom, catégorie et montant requis', 'erreur');
      const q = quand.lire();
      if (q.erreur) return toast(q.erreur, 'erreur');
      if (!nouveau && !aPartirDu.value) return toast('Choisis à partir de quand le montant s\'applique', 'erreur');
      const choix = type.value;
      const estPret = choix !== 'standard';
      let lp = null;
      if (estPret) {
        if (!(m > 0)) return toast('Le paiement doit être plus grand que 0', 'erreur');
        lp = choix === 'marge' ? champsM.lire() : champs.lire();
        if (lp.erreur) return toast(lp.erreur, 'erreur');
      }
      const changeDeType = pret && choix !== typeActuel;
      if (changeDeType && !await confirmer(`Ce ne sera plus ${typeActuel === 'marge' ? 'une marge de crédit' : 'un prêt détaillé'} : retirer ses taux, relevés, paiements supplémentaires${typeActuel === 'marge' ? ', retraits et autres paiements' : ''} ? Les dépenses du budget restent.`,
        { oui: 'Retirer', danger: true })) return;
      // Historique des montants : les paiements avant « à partir du » gardent l'ancien montant.
      let h2 = hist.length ? hist : [{ du: '2000-01-01', montant: nouveau ? m : (Number(f.montant) || 0) }];
      if (!nouveau && m !== montantFixe({ ...f, historique: h2, frequence: q.frequence }, aPartirDu.value)) {
        h2 = h2.filter(x => x.du < aPartirDu.value).concat([{ du: aPartirDu.value, montant: m }]);
        if (!h2.length || h2[0].du > '2000-01-01') h2.unshift({ du: '2000-01-01', montant: hist.length ? hist[0].montant : (Number(f.montant) || 0) });
      }
      const [c, s] = cat.value.split(SEP);
      const rec = { ...f, nom: nom.value.trim(), categorie: c, sousCategorie: s, montant: h2[h2.length - 1].montant, ...q,
        historique: JSON.stringify(h2), motsCles: motsCles.value.split(',').map(normaliser).filter(Boolean).join('|'), actif: actif.checked };
      await sauver('DepensesFixes', rec);
      await enregistrerRappel(rec.id, 'depense', rappel.coche.checked);
      E.fixes = E.fixes.filter(x => x.id !== rec.id).concat(rec);
      await rafraichirPrevus(rec.id);
      if (changeDeType) await (typeActuel === 'marge' ? retirerMarge(pret) : retirerPret(pret.id));
      const garde = changeDeType ? null : pret;
      if (choix === 'pret') await enregistrerPretDeFixe(rec, garde, lp, montantFixe(rec, aujourdhui()));
      else if (choix === 'marge') { await enregistrerMargeDeFixe(rec, garde, lp); if (E.majInteretsMarge) await E.majInteretsMarge(); }
      fermer(); rafraichir(); toast(choix === 'marge' ? 'Marge enregistrée ✓' : estPret ? 'Prêt enregistré ✓' : 'Dépense fixe enregistrée ✓');
      if (estPret && !garde) modifierFixe(rec, rafraichir); // rouvre pour les paiements, taux et relevés
    } },
      champ('Type', type),
      champ('Nom', nom), champ('Catégorie', cat),
      blocPaiement, zoneMarge, rappel.element,
      champs.element, champsM.element, notePret, sections,
      champ('Mots-clés de la facture (facultatif)', motsCles, 'Si une facture contient un de ces mots, l\'app proposera de remplacer cette dépense fixe.'),
      h('label', { class: 'case' }, actif, ' Active'),
      h('div', { class: 'rangee-boutons' },
        nouveau ? null : h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          const msg = pret && estMarge(pret) ? `Supprimer « ${f.nom} », la marge de crédit et ses autres paiements ? Les mois déjà payés et les dépenses restent.`
            : pret ? `Supprimer « ${f.nom} » et les données de son prêt (taux, relevés, paiements supplémentaires) ? Les mois déjà payés et les dépenses restent.`
            : `Supprimer « ${f.nom} » ? Les mois déjà payés sont conservés.`;
          if (!await confirmer(msg, { oui: 'Supprimer', danger: true })) return;
          await supprimer('DepensesFixes', f.id);
          E.fixes = E.fixes.filter(x => x.id !== f.id);
          await rafraichirPrevus(f.id);
          if (pret) await (estMarge(pret) ? retirerMarge(pret) : retirerPret(pret.id));
          fermer(); rafraichir();
        } }, 'Supprimer'),
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}

// ------------------------------------------------------------------ Catégories
function gererCategories(type, rafraichir) {
  feuille(type === 'depense' ? 'Catégories de dépenses' : 'Catégories de revenus', (corps) => {
    function dessiner() {
      corps.replaceChildren();
      if (type === 'depense') corps.append(h('p', { class: 'aide' }, 'Touche une sous-catégorie pour que la saisie demande le pourboire (💁), '
        + 'par exemple pour les restaurants. Touche-la encore pour l\'enlever.'));
      for (const [c, sous] of categoriesPar(type)) {
        corps.append(h('div', { class: 'cat-bloc' },
          h('div', { class: 'cat-tete' }, h('strong', {}, `${icone(c)} ${c}`),
            h('button', { class: 'btn-icone', 'aria-label': 'Supprimer la catégorie', onclick: async () => {
              if (!await confirmer(`Supprimer la catégorie « ${c} » et ses sous-catégories ? Les dépenses existantes ne sont pas modifiées.`, { oui: 'Supprimer', danger: true })) return;
              const ids = E.categories.filter(x => x.type === type && x.categorie === c).map(x => x.id);
              await supprimer('Categories', ids);
              E.categories = E.categories.filter(x => !ids.includes(x.id));
              dessiner(); rafraichir();
            } }, '🗑️')),
          h('div', { class: 'puces' }, ...sous.map(s => h('span', { class: 'puce' + (type === 'depense' && demandePourboire(c, s) ? ' pourboire' : '') },
            type === 'depense' ? h('button', { class: 'puce-nom', 'aria-label': (demandePourboire(c, s) ? 'Ne plus demander le pourboire pour ' : 'Demander le pourboire pour ') + s,
              onclick: async () => {
                const oui = !demandePourboire(c, s);
                await changerPourboire(c, s, oui);
                toast(oui ? `💁 Pourboire demandé pour « ${s} »` : `Plus de pourboire pour « ${s} »`);
                dessiner();
              } }, (demandePourboire(c, s) ? '💁 ' : '') + s) : s,
            h('button', { 'aria-label': 'Retirer ' + s, onclick: async () => {
              const rec = E.categories.find(x => x.type === type && x.categorie === c && x.sousCategorie === s);
              if (!rec) return;
              if (sous.length === 1) return toast('Supprime plutôt la catégorie entière', 'info');
              await supprimer('Categories', rec.id);
              E.categories = E.categories.filter(x => x.id !== rec.id);
              dessiner(); rafraichir();
            } }, '✕'))),
            h('button', { class: 'puce ajout', onclick: () => ajouter(c) }, '＋'))));
      }
      corps.append(h('button', { class: 'btn primaire large', onclick: () => ajouter(null) }, '➕ Nouvelle catégorie'));
    }
    async function ajouter(categorie) {
      const nomCat = categorie || prompt('Nom de la nouvelle catégorie :');
      if (!nomCat || !nomCat.trim()) return;
      const sous = prompt(`Sous-catégorie de « ${nomCat.trim()} » :`, categorie ? '' : 'Général');
      if (!sous || !sous.trim()) return;
      const rec = { id: uuid(), type, categorie: nomCat.trim(), sousCategorie: sous.trim(), ordre: E.categories.length + 1 };
      await sauver('Categories', rec);
      E.categories.push(rec);
      dessiner(); rafraichir();
    }
    dessiner();
  });
}

/** Mots-clés appris d'un commerce, autres que son nom (v0.6.4 Android / v2.19 démo). */
function motsAppris(c) {
  const nom = normaliser(c.nom);
  return String(c.motsCles || '').split('|').map(k => k.trim()).filter(k => k && normaliser(k) !== nom);
}
/** Fiche d'un commerce : tous ses mots appris, un par ligne, avec ✕ pour effacer un mot mal appris. */
function ficheCommerce(depart, apres) {
  feuille(depart.nom, (corps, fermer) => {
    let c = depart;
    const zone = h('div', {});
    function dessiner() {
      const mots = motsAppris(c);
      zone.replaceChildren(
        h('h3', { class: 'mots-titre' }, `Mots appris (${mots.length})`),
        ...(mots.length ? mots.map(m => h('div', { class: 'rangee statique mot-appris' },
          h('span', {}, '• ' + m),
          h('button', { class: 'btn-icone', 'aria-label': 'Effacer le mot ' + m, onclick: async () => {
            c = { ...c, motsCles: String(c.motsCles || '').split('|').filter(k => k.trim() !== m).join('|') };
            await sauver('Commerces', c);
            E.commerces = E.commerces.map(x => x.id === c.id ? c : x);
            toast(`« ${m} » effacé`);
            dessiner(); apres();
          } }, '✕')))
          : [h('p', { class: 'aide' }, 'Aucun mot appris pour l\'instant. L\'app en ajoute quand une photo de facture de ce commerce n\'est pas reconnue et que tu le choisis.')]));
    }
    corps.append(h('p', { class: 'aide' }, [c.categorie, c.sousCategorie].filter(Boolean).join(' › ')), zone,
      h('p', { class: 'aide' }, 'Ces mots servent à reconnaître ce commerce sur une photo de facture. Touche ✕ pour effacer un mot mal appris.'),
      h('button', { class: 'btn primaire large', onclick: () => fermer() }, 'Fermer'));
    dessiner();
  });
}
function gererCommerces(rafraichir) {
  feuille('Commerces connus', (corps) => {
    const recherche = h('input', { type: 'search', placeholder: 'Rechercher…', oninput: () => dessiner() });
    const liste = h('div', {});
    corps.append(h('p', { class: 'aide' }, 'L\'app apprend : quand tu classes un nouveau commerce, il s\'ajoute ici. La catégorie proposée est celle que tu choisis le plus souvent. Touche un commerce pour voir ses mots appris.'), recherche, liste);
    function dessiner() {
      const q = normaliser(recherche.value);
      liste.replaceChildren(...E.commerces.filter(c => !q || normaliser(c.nom).includes(q))
        .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
        .map(c => {
          const n = motsAppris(c).length;
          return h('div', { class: 'rangee statique' },
            h('span', { class: 'commerce-touche', role: 'button', tabindex: '0', onclick: () => ficheCommerce(c, dessiner) },
              h('strong', {}, c.nom), h('small', {}, [c.categorie, c.sousCategorie].filter(Boolean).join(' › ')),
              h('small', { class: 'mots-nb' }, n ? `${n} mot${n > 1 ? 's' : ''} appris ›` : 'Aucun mot appris ›')),
            h('button', { class: 'btn-icone', 'aria-label': 'Supprimer ' + c.nom, onclick: async () => {
              await supprimer('Commerces', c.id);
              E.commerces = E.commerces.filter(x => x.id !== c.id);
              dessiner(); rafraichir();
            } }, '🗑️'));
        }));
    }
    dessiner();
  });
}

export { moisCourant };

// ------------------------------------------------------------------ Jours fériés
function configFeriesLue() {
  let c = {};
  try { c = JSON.parse(E.reglages.joursFeries || '{}') || {}; } catch { c = {}; }
  return { off: Array.isArray(c.off) ? c.off : [], ajouts: Array.isArray(c.ajouts) ? c.ajouts : [] };
}
/** Enregistre la liste (partagée) et recalcule les dates des dépenses fixes reportées au jour ouvrable. */
async function sauverFeries(cfg) {
  const txt = JSON.stringify(cfg);
  E.reglages.joursFeries = txt;
  configurerFeries(txt);
  await reglage('joursFeries', txt);
  for (const f of E.fixes) if (reporteOuvrable(f)) await rafraichirPrevus(f.id);
}
const dateFr = s => versDate(s).toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\S+ )1 /, '$11er ');

function sectionFeries(rafraichir) {
  const cfg = configFeriesLue();
  const auj = aujourdhui(), a = Number(auj.slice(0, 4));
  const prochains = [...joursFeries(a), ...joursFeries(a + 1)];
  const prochain = cle => prochains.find(x => x.cle === cle && x.observe >= auj);
  const texte = x => dateFr(x.date) + (x.observe !== x.date ? ` → congé le ${dateFr(x.observe)}` : '');
  const autos = Object.keys(FERIES_AUTO).map(cle => {
    const actif = !cfg.off.includes(cle), p = prochain(cle);
    return rangee(FERIES_AUTO[cle], actif ? (p ? texte(p) : '') : 'Désactivé (la banque est ouverte)', async () => {
      await sauverFeries({ ...cfg, off: actif ? [...cfg.off, cle] : cfg.off.filter(k => k !== cle) });
      toast(actif ? `${FERIES_AUTO[cle]} désactivé` : `${FERIES_AUTO[cle]} activé ✓`);
      rafraichir();
    }, actif ? '✓' : '○', actif ? '' : 'inactif');
  });
  const ajouts = cfg.ajouts.slice().sort((x, y) => String(x.date).localeCompare(String(y.date))).map(x => {
    const p = prochain(x.id);
    return rangee(x.nom || 'Jour férié', (x.annuel ? 'Chaque année · ' : 'Une fois · ') + (p ? texte(p) : dateFr(x.date)),
      () => modifierFerie(x, cfg, rafraichir));
  });
  return section('📅 Jours fériés', ...autos, ...ajouts,
    h('button', { class: 'btn lien', onclick: () => modifierFerie(null, cfg, rafraichir) }, '➕ Ajouter un jour férié'),
    h('p', { class: 'aide' }, 'Utilisés par le report au jour ouvrable (dépenses fixes, revenus, prêts). Touche un jour automatique pour le '
      + 'désactiver. Un jour férié qui tombe la fin de semaine est congé le jour ouvrable suivant. Liste partagée par la synchro.'));
}

function modifierFerie(x, cfg, rafraichir) {
  const nouveau = !x;
  feuille(nouveau ? 'Nouveau jour férié' : x.nom, (corps, fermer) => {
    const nom = h('input', { type: 'text', value: x ? x.nom : '', placeholder: 'Ex. : Jour du Souvenir' });
    const date = h('input', { type: 'date', value: x ? x.date : aujourdhui() });
    const annuel = h('input', { type: 'checkbox', checked: x ? !!x.annuel : true });
    corps.append(h('form', { class: 'formulaire', onsubmit: async e => {
      e.preventDefault();
      if (!nom.value.trim()) return toast('Donne un nom au jour férié', 'erreur');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) return toast('Choisis une date', 'erreur');
      const rec = { id: x ? x.id : uuid(), nom: nom.value.trim(), date: date.value, annuel: annuel.checked };
      await sauverFeries({ ...cfg, ajouts: cfg.ajouts.filter(y => y.id !== rec.id).concat(rec) });
      fermer(); rafraichir(); toast('Jour férié enregistré ✓');
    } },
      champ('Nom', nom), champ('Date', date),
      h('label', { class: 'case' }, annuel, ' Chaque année (même jour)'),
      h('small', { class: 'aide' }, 'Décoché : seulement à cette date-là.'),
      h('div', { class: 'rangee-boutons' },
        nouveau ? null : h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!await confirmer(`Supprimer « ${x.nom} » ?`, { oui: 'Supprimer', danger: true })) return;
          await sauverFeries({ ...cfg, ajouts: cfg.ajouts.filter(y => y.id !== x.id) });
          fermer(); rafraichir(); toast('Jour férié supprimé');
        } }, 'Supprimer'),
        h('button', { type: 'submit', class: 'btn primaire' }, 'Enregistrer'))));
  });
}
