// ============================================================================
//  V8 mission 4 (3A) : les recommandations reçues. Une seule ligne dans Amis
//  (« 1 film recommandé »), qui disparaît quand tout a été vu. La toucher ouvre
//  la liste, avec le petit mot de chacun ; ouvrir une fiche la marque comme vue.
// ============================================================================
import { h, toast } from '../utils.js';
import { poster, itemUrl } from '../ui/cards.js';
import { openSheet, sheetRow } from '../ui/sheet.js';
import { myRecos, recosSeen } from '../potes.js';
import { remember } from '../catalog.js';

const count = (list) => {
  const n = list.length;
  const only = (type) => list.every((r) => r.type === type);
  const s = n > 1 ? 's' : '';
  if (only('film')) return `${n} film${s} recommandé${s}`;
  if (only('serie')) return `${n} série${s} recommandée${s}`;
  return `${n} recommandations`;
};

/** La fiche d'une recommandation (`?reco=` : elle sera marquée comme vue à l'ouverture). */
const recoUrl = (r) => `${itemUrl(r)}?reco=${r.id}`;

function openRecos(list, onChange) {
  const sheet = openSheet({ label: count(list), cls: 'sheet--recos' });
  const all = h('button', { class: 'link sheet__more', type: 'button' }, 'Tout marquer comme vu');
  all.addEventListener('click', async () => {
    all.disabled = true;
    try { await recosSeen(list.map((r) => r.id)); sheet.close(); onChange(); } catch (error) { toast(error.message, 'error'); all.disabled = false; }
  });
  sheet.set({ title: count(list) },
    h('div', { class: 'prows' }, list.map((r) => {
      remember({ ...r, id: undefined, genres: [] }); // la fiche s'ouvre aussitôt
      return sheetRow({
        lead: h('span', { class: 'prow__poster' }, poster(r)), title: r.title, href: recoUrl(r), cls: 'prow--poster',
        text: r.message ? `${r.pseudo} : « ${r.message} »` : `Par ${r.pseudo}`,
      });
    })),
    all);
}

/** Remplit `slot` (en haut de la page Amis) : une ligne, ou rien. */
export async function fillRecoLine(slot) {
  const list = await myRecos().catch(() => []);
  if (!list.length) { slot.replaceChildren(); return; }
  const first = list[0];
  slot.replaceChildren(h('div', { class: 'prows prows--card' }, sheetRow({
    iconName: 'film', title: count(list), cls: 'recoline',
    text: `${first.title}, par ${first.pseudo}${list.length > 1 ? `, et ${list.length - 1} autre${list.length > 2 ? 's' : ''}` : ''}`,
    onClick: () => openRecos(list, () => fillRecoLine(slot)),
  })));
}

/** Une fiche ouverte depuis une recommandation : elle est vue (sans rien afficher). */
export function markRecoSeen(id) {
  const n = Number(id);
  if (Number.isSafeInteger(n) && n > 0) recosSeen([n]).then(() => window.dispatchEvent(new CustomEvent('mc:notifications')), () => {});
}
