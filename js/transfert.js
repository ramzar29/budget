// v2.13 : transfert du budget vers l'app Android (BudgetAndroid, étape 4).
// Crée un fichier « budget-transfert-AAAA-MM-JJ.json » (Téléchargements) avec TOUTES les tables (supprimés compris, pour que
// les suppressions suivent) et quelques réglages de ce téléphone. Jamais le NIP, la biométrie, l'adresse ni le jeton du Sheet.
import { h, feuille, toast } from './ui.js';
import { TABLES, tous, getMeta } from './db.js';
import { synchroniser, surEtatSync, DEMO } from './sync.js';
import { aujourdhui } from './calc.js';

const nettoyer = r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_')));

export async function contenuTransfert() {
  const tables = {};
  for (const t of TABLES) tables[t] = (await tous(t, true)).map(nettoyer);
  return {
    format: 'budget-transfert', version: 1, creeLe: new Date().toISOString(), de: 'budget-v2.16',
    meta: { moi: (await getMeta('moi')) || '', econVisible: !!(await getMeta('econVisible')), accueil: (await getMeta('accueil')) || null },
    tables
  };
}

export function transfererVersAndroid() {
  feuille('📦 Transférer vers l\'app Android', (corps, fermer) => {
    const statut = h('p', { class: 'aide' }, '');
    const bouton = h('button', { class: 'btn primaire large', onclick: async () => {
      bouton.disabled = true;
      let erreur = null;
      if (!DEMO) { // v2.16 : la démo n'a plus de synchro
        statut.textContent = 'Dernière synchro avec le Google Sheets…';
        await synchroniser();
        surEtatSync(e => { erreur = e.erreur; })();
      }
      if (erreur) statut.textContent = '⚠ Synchro impossible (' + erreur + '). Le fichier contient quand même tout ce qui est sur ce téléphone.';
      const contenu = await contenuTransfert();
      const nom = `budget-transfert-${aujourdhui()}.json`;
      const lien = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(contenu)], { type: 'application/json' })), download: nom });
      document.body.append(lien); lien.click(); lien.remove();
      const n = t => contenu.tables[t].filter(r => !r.supprime).length;
      corps.replaceChildren(...[ // .filter : un « null » serait affiché en texte
        h('p', {}, `✓ Fichier « ${nom} » enregistré dans Téléchargements.`),
        h('p', { class: 'aide' }, `${n('Transactions')} mouvements, ${n('DepensesFixes')} dépenses fixes, ${n('Revenus')} revenus, ${n('Prets')} prêts.`),
        h('ol', { class: 'aide etapes-qr' },
          h('li', {}, 'Ouvre l\'app Android Budget › Réglages ⚙️ › « 📥 Importer depuis l\'ancienne app ».'),
          h('li', {}, 'Choisis ce fichier dans Téléchargements, vérifie l\'aperçu, puis touche « Importer ».'),
          h('li', {}, 'Efface ensuite le fichier de Téléchargements : il n\'est pas chiffré.')),
        h('p', { class: 'aide' }, '⚠ À partir de maintenant, utilise seulement l\'app Android : ce que tu ajouterais ici n\'y serait pas.'),
        DEMO ? h('p', { class: 'aide' }, 'Dans l\'app Android : au premier démarrage, choisis « Non : commencer », importe ce fichier, puis crée le budget de ta famille (Réglages › Synchronisation et partage).') : null,
        erreur ? h('p', { class: 'aide' }, statut.textContent) : null,
        h('button', { class: 'btn primaire', onclick: () => fermer() }, 'Terminé')].filter(Boolean));
    } }, 'Créer le fichier de transfert');
    corps.append(
      h('p', {}, 'Crée un fichier avec tout ton budget, à ouvrir dans l\'app Android Budget.'),
      h('p', { class: 'aide' }, DEMO ? 'Ton NIP et ton empreinte ne sont pas copiés.' : 'Ton NIP, ton empreinte et la connexion au Google Sheets ne sont pas copiés.'),
      bouton, statut);
  });
}
