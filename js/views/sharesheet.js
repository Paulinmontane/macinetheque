// ============================================================================
//  V8 mission 4 (3A) : le bouton « Partager » d'une fiche ouvre cette feuille :
//  « Envoyer le lien » (comme avant) ou « Recommander à un ami » (dans le site).
//  Rien d'autre n'est ajouté sur la fiche. Sans la migration : partage simple.
// ============================================================================
import { h, toast } from '../utils.js';
import { share } from '../ui/gestures.js';
import { itemUrl } from '../ui/cards.js';
import { openSheet, sheetRow, friendPicker, noFriends } from '../ui/sheet.js';
import { myFriends, recommendWork, names } from '../potes.js';

const MAX = 10; // amis par envoi (même limite que la base)

export function openShareSheet(item) {
  const sheet = openSheet({ label: `Partager ${item.title}`, cls: 'sheet--share' });
  const chosen = new Set();
  let friends = null; // chargés à l'ouverture : la 2e étape s'affiche aussitôt
  let message = '';
  const loading = myFriends().then((list) => { friends = list; }, () => { friends = null; });

  function menu() {
    sheet.set({ title: `Partager ${item.title}` },
      h('div', { class: 'prows' },
        sheetRow({ iconName: 'share', title: 'Envoyer le lien', text: 'Messages, WhatsApp…', onClick: () => { share({ href: itemUrl(item) }, item.title); sheet.close(); } }),
        sheetRow({ iconName: 'friends', title: 'Recommander à un ami', text: 'Dans MaCinéthèque', onClick: recommend })));
  }

  async function recommend() {
    const top = { title: `Recommander ${item.title} à…`, back: menu };
    if (!friends) {
      sheet.set(top, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
      await loading;
      if (sheet.isClosed()) return;
      if (!friends) { sheet.set(top, h('p', { class: 'muted' }, 'Tes amis ne peuvent pas être chargés pour le moment. Réessaie dans un instant.')); return; }
    }
    if (!friends.length) { sheet.set(top, ...noFriends()); return; }
    if (friends.length === 1) chosen.add(friends[0].id); // un seul ami : déjà coché
    const word = h('input', { class: 'input', type: 'text', maxlength: 200, placeholder: 'Un petit mot (facultatif)', 'aria-label': 'Un petit mot (facultatif)', value: message });
    word.addEventListener('input', () => { message = word.value; });
    const send = h('button', { class: 'btn btn--primary btn--block', type: 'submit' });
    const paint = () => {
      const picked = friends.filter((f) => chosen.has(f.id)).map((f) => f.pseudo);
      send.disabled = !picked.length || picked.length > MAX;
      send.textContent = !picked.length ? 'Choisis un ami' : picked.length > MAX ? `${MAX} amis au plus` : picked.length <= 3 ? `Envoyer à ${names(picked)}` : `Envoyer à ${picked.length} amis`;
    };
    const form = h('form', { class: 'sheet__form' }, friendPicker(friends, chosen, paint), word, send);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      send.textContent = 'Envoi…';
      const to = friends.filter((f) => chosen.has(f.id));
      try {
        const result = await recommendWork(to.map((f) => f.id), item, message.trim());
        if (!result?.sent) toast(result?.already ? `Tu l’as déjà recommandé à ${to.length > 1 ? 'ces amis' : to[0].pseudo}.` : 'Envoi impossible pour le moment.', result?.already ? 'info' : 'error');
        else toast(result.sent === 1 && to.length === 1 ? `Recommandé à ${to[0].pseudo}` : `Recommandé à ${result.sent} ami${result.sent > 1 ? 's' : ''}`);
        if (result?.sent || result?.already) sheet.close(); else paint();
      } catch (error) { toast(error.message, 'error'); paint(); } // rien n'est perdu : la feuille reste ouverte
    });
    paint();
    sheet.set(top, form);
  }
  menu();
}
