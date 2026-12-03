// Caméra intégrée de l'app Facture (v2.11) : s'ouvre sans toucher (une fois la permission donnée), contrairement à
// l'appareil photo du téléphone. La photo reste en mémoire : elle n'est jamais enregistrée.
import { h, toast } from './ui.js';

const LARGEUR_MAX = 4096; // assez pour lire une facture, sans les photos géantes de 50 Mpx et plus
const delai = (promesse, ms) => Promise.race([promesse, new Promise((_, non) => setTimeout(() => non(new Error('delai')), ms))]);

/**
 * Ouvre la caméra arrière dans `racine`. Retourne { fermer } ou lance une erreur (permission refusée, caméra occupée…).
 * surPhoto(blob) : photo prise, caméra déjà fermée. surTelephone() : l'utilisateur préfère l'appareil du téléphone.
 * surArret() : la caméra s'est arrêtée toute seule.
 */
export async function ouvrirCamera(racine, { surPhoto, surTelephone, surArret }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('absente');
  const flux = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }
  });
  const piste = flux.getVideoTracks()[0];
  const capacites = piste.getCapabilities ? piste.getCapabilities() : {};
  if (capacites.focusMode?.includes('continuous')) piste.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});

  let ouverte = true, occupe = false, lampe = false;
  function fermer() {
    if (!ouverte) return;
    ouverte = false;
    piste.removeEventListener('ended', arret);
    flux.getTracks().forEach(t => t.stop());
    video.srcObject = null;
    ecran.remove();
  }
  const arret = () => { fermer(); surArret(); };
  piste.addEventListener('ended', arret);

  const video = h('video', { autoplay: true, playsinline: true });
  video.muted = true;
  const boutonLampe = capacites.torch ? h('button', { type: 'button', class: 'camera-option', 'aria-pressed': 'false', onclick: async () => {
    try {
      await piste.applyConstraints({ advanced: [{ torch: !lampe }] });
      lampe = !lampe;
      boutonLampe.setAttribute('aria-pressed', String(lampe));
    } catch { toast('Lampe non disponible', 'erreur'); }
  } }, h('span', {}, '🔦'), 'Lampe') : h('span', { class: 'camera-option' });
  const declencheur = h('button', { type: 'button', class: 'camera-declencheur', 'aria-label': 'Prendre la photo', disabled: true, onclick: async () => {
    if (occupe) return;
    occupe = true;
    ecran.classList.add('prise');
    let photo = null;
    try { photo = await capturer(); } catch (e) { console.warn('camera', e); }
    if (!ouverte) return; // app quittée pendant la prise
    if (!photo) { occupe = false; ecran.classList.remove('prise'); return toast('Photo ratée : réessaie', 'erreur'); }
    fermer();
    surPhoto(photo);
  } });
  const ecran = h('div', { class: 'camera' },
    h('p', { class: 'camera-aide' }, 'Cadre la facture au complet, du nom du magasin jusqu\'au total.'),
    video,
    h('div', { class: 'camera-barre' }, boutonLampe, declencheur,
      h('button', { type: 'button', class: 'camera-option', onclick: () => { fermer(); surTelephone(); } }, h('span', {}, '📷'), 'Appareil du téléphone')));
  video.addEventListener('loadeddata', () => { declencheur.disabled = false; });

  /** Vraie photo du téléphone si possible (plus nette), sinon l'image affichée. */
  async function capturer() {
    if (window.ImageCapture && !lampe) { // prendre une « vraie » photo peut éteindre la lampe
      try {
        const appareil = new ImageCapture(piste);
        let options = {};
        try {
          const c = await delai(appareil.getPhotoCapabilities(), 1500);
          if (c.imageWidth?.max) options = { imageWidth: Math.min(c.imageWidth.max, LARGEUR_MAX), imageHeight: Math.min(c.imageHeight.max, LARGEUR_MAX) };
        } catch {}
        const photo = await delai(appareil.takePhoto(options), 5000);
        if (photo && photo.size > 1000) {
          const image = await createImageBitmap(photo);
          const assez = Math.max(image.width, image.height) >= Math.max(video.videoWidth, video.videoHeight) * 0.9;
          image.close();
          if (assez) return photo;
        }
      } catch (e) { console.warn('takePhoto', e); }
    }
    if (!ouverte || !video.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
  }

  racine.replaceChildren(ecran);
  video.srcObject = flux;
  video.play().catch(() => {});
  return { fermer };
}
