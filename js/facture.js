// App « Facture » (v2.10) : deuxième icône, installée à part (dépôt facture), pour photographier une facture
// depuis l'écran de verrouillage. Mêmes données que Budget (même site, donc même base sur le téléphone).
// Aucun verrou ici : elle ne doit donc JAMAIS montrer de solde, de revenu, de prêt ou de liste de mouvements.
import { h, vider, fermerDerniere, toast } from './ui.js';
import { surChangement, getMeta } from './db.js';
import { E, charger } from './etat.js';
import { argent } from './calc.js';
import { demarrerSyncAuto, surEtatSync, synchroniserBientot, DEMO } from './sync.js';
import { prendrePhoto, lirePhoto } from './ocr.js';
import { ouvrirCamera } from './camera.js';

const racine = document.getElementById('app');
let derniere = null; // dernière dépense enregistrée { montant, commerce }
let camera = null;          // caméra ouverte
let ouverture = 0;          // numéro de la demande d'ouverture en cours (une demande plus récente annule la précédente)
let cameraBloquee = false;  // permission refusée ou caméra en panne : on utilise l'appareil du téléphone
let appareilOuvert = false; // l'appareil du téléphone est à l'écran : ne pas ouvrir la caméra au retour
const envoi = h('small', { class: 'aide' });

E.rapide = {
  apres(depense) { derniere = depense; accueil(); synchroniserBientot(0); }
};

async function demarrer() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/facture/sw.js', { updateViaCache: 'none' }).catch(() => {});
  await charger();
  if (!E.moi || !(await getMeta('nipHash'))) return pasPret();
  installerRetour();
  surChangement(charger);
  surEtatSync(e => {
    envoi.textContent = !derniere || DEMO ? '' : e.enCours ? 'Envoi…' : e.enAttente || e.erreur ? 'Gardée sur le téléphone : elle sera envoyée plus tard.' : 'Envoyée ✓';
  });
  demarrerSyncAuto();
  // Caméra fermée dès qu'on quitte l'app ; rouverte au retour, sauf si une facture est en cours.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { ouverture++; if (camera) accueil(); return; }
    if (appareilOuvert) { appareilOuvert = false; return; }
    cameraBloquee = false; // la permission a pu être donnée entre-temps
    if (!document.querySelector('.fond-modal.ouvert')) { derniere = null; demarrerCamera(); }
  });
  demarrerCamera();
}

async function demarrerCamera() {
  if (cameraBloquee || document.visibilityState === 'hidden') return accueil();
  if (camera) return;
  const numero = ++ouverture;
  vider(racine).append(h('p', { class: 'chargement' }, 'Ouverture de la caméra…'));
  try {
    const c = await ouvrirCamera(zoneCamera(), {
      surPhoto: photo => { camera = null; accueil(); armerRetour(); lirePhoto(photo); },
      surTelephone: () => { camera = null; accueil(); photographier(); },
      surArret: () => { camera = null; accueil(); }
    });
    if (numero !== ouverture) return c.fermer(); // app quittée pendant l'ouverture
    camera = c;
  } catch (e) {
    console.warn('camera', e);
    if (numero !== ouverture) return;
    cameraBloquee = true;
    accueil();
    toast(e.name === 'NotAllowedError' ? 'Caméra non autorisée : utilise le bouton.' : 'Caméra non disponible : utilise le bouton.', 'info');
  }
}
const zoneCamera = () => { const z = h('div'); racine.append(z); return z; };

function accueil() {
  if (camera) { camera.fermer(); camera = null; }
  vider(racine).append(h('div', { class: 'bienvenue facture-accueil' },
    derniere ? h('div', { class: 'facture-ok' }, h('strong', {}, `✓ ${argent(derniere.montant)} enregistré`),
      derniere.commerce ? h('span', {}, derniere.commerce) : null, envoi) : null,
    h('button', { class: 'btn-photo', onclick: () => cameraBloquee ? photographier() : demarrerCamera() }, h('span', { class: 'logo' }, '📷'),
      derniere ? 'Prendre une autre photo' : 'Prendre une photo'),
    h('p', { class: 'aide' }, 'Prends la facture au complet, du nom du magasin jusqu\'au total.')));
}

function pasPret() {
  vider(racine).append(h('div', { class: 'bienvenue' }, h('div', { class: 'logo' }, '📷'), h('h1', {}, 'Facture'),
    h('p', {}, 'Ouvre d\'abord l\'app Budget sur ce téléphone et termine sa configuration. Ensuite, ferme Facture et rouvre-la.')));
}

// Bouton « retour » d'Android : ferme la fenêtre ouverte au lieu de quitter l'app.
function armerRetour() { if (!history.state) history.pushState({ facture: 'tampon' }, ''); }
function photographier() {
  armerRetour();
  appareilOuvert = true;
  prendrePhoto();
}
function installerRetour() {
  history.replaceState(null, '');
  window.addEventListener('popstate', () => {
    if (fermerDerniere() && document.querySelector('.fond-modal.ouvert')) history.pushState({ facture: 'tampon' }, '');
  });
}

demarrer();
