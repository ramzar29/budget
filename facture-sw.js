// Service worker de l'app « Facture » (dépôt facture, chargé par son sw.js avec importScripts).
// Copie locale d'abord : l'app s'ouvre vite, même avec un mauvais réseau. La nouvelle version est téléchargée
// au complet, puis utilisée à la prochaine ouverture (pas de skipWaiting : jamais deux versions mélangées).
// Le nom du cache ne commence PAS par « budget- » : sw.js de Budget efface les siens.
const VERSION = 'facture-v2.21';
const B = '/budget/';
const FICHIERS = [
  '/facture/', '/facture/manifest.webmanifest', '/facture/icons/icon-192.png', B + 'css/style.css',
  ...['facture', 'camera', 'ui', 'db', 'etat', 'calc', 'defaults', 'sync', 'saisie', 'ocr', 'analyse', 'lecture', 'encercler', 'prets', 'prets-calc', 'quand', 'reglages', 'qrcode', 'lock']
    .map(n => `${B}js/${n}.js`)
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(cles => Promise.all(cles.filter(k => k.startsWith('facture-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return; // la synchro (POST) passe directement
  if (url.hostname.endsWith('google.com') || url.hostname.endsWith('googleusercontent.com')) return;
  const externe = url.origin !== location.origin; // module de lecture des photos : même copie que Budget (ext-v1)
  e.respondWith(caches.open(externe ? 'ext-v1' : VERSION).then(async c => {
    const enCache = await c.match(e.request.mode === 'navigate' ? '/facture/' : e.request);
    if (enCache) return enCache;
    const rep = await fetch(e.request);
    if (externe && rep.ok) c.put(e.request, rep.clone());
    return rep;
  }));
});
