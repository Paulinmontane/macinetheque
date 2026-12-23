// ============================================================================
//  Une feuille (téléphone : elle monte du bas et se tire vers le bas, voir
//  js/ui/gestures.js ; ordinateur : une petite fenêtre). Même mécanique que la
//  feuille d'une suggestion : croix, fond, Échap et geste retour la ferment.
// ============================================================================
import { h, icon } from '../utils.js';

/**
 * Ouvre une feuille vide et renvoie { panel, set, close, signal }.
 *   label  : nom lu par les lecteurs d'écran
 *   cls    : classe ajoutée au panneau
 *   onShut : appelée à la fermeture
 * set({ title, sub, back, focus }, ...contenu) dessine (ou redessine) son contenu :
 * `back` = fonction d'un bouton retour (étape précédente de la même feuille).
 */
export function openSheet({ label, cls = '', onShut = () => {} }) {
  const controller = new AbortController();
  const panel = h('div', { class: `modal__panel sheet ${cls}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' });
  const modal = h('div', { class: 'modal' }, panel);
  let closed = false;
  const from = document.activeElement;

  function close() {
    if (closed) return;
    closed = true;
    controller.abort();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    modal.classList.remove('is-visible');
    setTimeout(() => modal.remove(), 220);
    if (from?.isConnected) from.focus?.({ preventScroll: true }); // clavier : retour là où on était
    onShut();
  }
  // Échap ne ferme que la fenêtre du dessus
  const onKey = (event) => {
    const open = document.querySelectorAll('body > .modal');
    if (event.key === 'Escape' && open[open.length - 1] === modal && !document.querySelector('.confirm')) close();
  };

  const head = h('div', { class: 'modal__head' });
  const body = h('div', { class: 'sheet__body' });
  function set({ title, sub = '', back = null }, ...content) {
    head.replaceChildren(
      ...(back ? [h('button', { class: 'icon-btn sheet__back', type: 'button', 'aria-label': 'Retour', onClick: back }, icon('back', 18))] : []),
      h('div', { class: 'sheet__id' }, h('h2', { class: 'modal__title' }, title), ...(sub ? [h('p', { class: 'modal__sub' }, sub)] : [])),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: close }, icon('close', 18)));
    body.replaceChildren(...content.flat());
  }

  panel.append(head, body);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close); // un lien touché dans la feuille : la page s'ouvre, la feuille s'en va
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.focus({ preventScroll: true });
  return { panel, body, set, close, signal: controller.signal, isClosed: () => closed };
}

/** Une ligne à toucher : icône, titre, détail, chevron (lien si `href`, bouton sinon). */
export function sheetRow({ iconName = '', lead = null, title, text = '', href = null, onClick = null, cls = '' }) {
  const inside = [
    ...(lead ? [lead] : iconName ? [icon(iconName, 20)] : []),
    h('span', { class: 'prow__text' }, h('strong', {}, title), ...(text ? [h('span', {}, text)] : [])),
    icon('chevron', 16)];
  return href ? h('a', { class: `prow ${cls}`.trim(), href, ...(onClick ? { onClick } : {}) }, ...inside)
    : h('button', { class: `prow ${cls}`.trim(), type: 'button', onClick }, ...inside);
}

/**
 * Ronds des amis à cocher (mêmes ronds que « Qui est là ce soir ? »).
 * `chosen` : Set d'identifiants, modifié sur place ; `onChange` après chaque appui.
 */
export function friendPicker(friends, chosen, onChange) {
  return h('div', { class: 'tn-mates', role: 'group', 'aria-label': 'Amis' }, friends.map((f) => {
    const button = h('button', { class: 'tn-mate', type: 'button', 'aria-pressed': String(chosen.has(f.id)), 'aria-label': f.pseudo },
      h('span', { class: 'tn-mate__av', 'aria-hidden': 'true' }, (f.pseudo[0] || '?').toLocaleUpperCase('fr')),
      h('span', { class: 'tn-mate__name' }, f.pseudo));
    button.addEventListener('click', () => {
      if (chosen.has(f.id)) chosen.delete(f.id); else chosen.add(f.id);
      button.setAttribute('aria-pressed', String(chosen.has(f.id)));
      onChange();
    });
    return button;
  }));
}

/** Pas encore d'ami : on propose d'en ajouter un. */
export const noFriends = () => [
  h('p', { class: 'muted' }, 'Ajoute d’abord un ami : il recevra ton message ici, dans MaCinéthèque.'),
  h('a', { class: 'btn btn--primary btn--block', href: '#/amis' }, 'Ajouter un ami')];
