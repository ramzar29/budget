// App « Facture » (v2.10) : deuxième icône, installée à part (dépôt facture), pour photographier une facture
// depuis l'écran de verrouillage. Mêmes données que Budget (même site, donc même base sur le téléphone).
// Aucun verrou ici : elle ne doit donc JAMAIS montrer de solde, de revenu, de prêt ou de liste de mouvements.
import { h, vider, fermerDerniere } from './ui.js';
import { surChangement, getMeta } from './db.js';
import { E, charger } from './etat.js';
import { argent } from './calc.js';
import { demarrerSyncAuto, surEtatSync, synchroniserBientot } from './sync.js';
import { prendrePhoto } from './ocr.js';

const racine = document.getElementById('app');
let derniere = null; // dernière dépense enregistrée { montant, commerce }, effacée après une minute en arrière-plan
const envoi = h('small', { class: 'aide' });

E.rapide = {
  apres(depense) { derniere = depense; dessiner(); synchroniserBientot(0); }
};

async function demarrer() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/facture/sw.js', { updateViaCache: 'none' }).catch(() => {});
  await charger();
  if (!E.moi || !(await getMeta('nipHash'))) return pasPret();
  installerRetour();
  dessiner();
  surChangement(charger);
  surEtatSync(e => {
    envoi.textContent = !derniere ? '' : e.enCours ? 'Envoi…' : e.enAttente || e.erreur ? 'Gardée sur le téléphone : elle sera envoyée plus tard.' : 'Envoyée ✓';
  });
  demarrerSyncAuto();
  let cacheLe = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') cacheLe = Date.now();
    else if (derniere && Date.now() - cacheLe > 60000) { derniere = null; dessiner(); }
  });
}

function dessiner() {
  vider(racine).append(h('div', { class: 'bienvenue facture-accueil' },
    derniere ? h('div', { class: 'facture-ok' }, h('strong', {}, `✓ ${argent(derniere.montant)} enregistré`),
      derniere.commerce ? h('span', {}, derniere.commerce) : null, envoi) : null,
    h('button', { class: 'btn-photo', onclick: photographier }, h('span', { class: 'logo' }, '📷'),
      derniere ? 'Prendre une autre photo' : 'Prendre une photo'),
    h('p', { class: 'aide' }, 'Prends la facture au complet, du nom du magasin jusqu\'au total.')));
}

function pasPret() {
  vider(racine).append(h('div', { class: 'bienvenue' }, h('div', { class: 'logo' }, '📷'), h('h1', {}, 'Facture'),
    h('p', {}, 'Ouvre d\'abord l\'app Budget sur ce téléphone et termine sa configuration. Ensuite, ferme Facture et rouvre-la.')));
}

// Bouton « retour » d'Android : ferme la fenêtre ouverte au lieu de quitter l'app.
function photographier() {
  if (!history.state) history.pushState({ facture: 'tampon' }, '');
  prendrePhoto();
}
function installerRetour() {
  history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    if (fermerDerniere() && document.querySelector('.fond-modal.ouvert')) history.pushState({ facture: 'tampon' }, '');
  });
}

demarrer();
