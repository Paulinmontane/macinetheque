// ============================================================================
//  V8 mission 3 : la bande-annonce, dans une fenêtre par-dessus la page (une
//  feuille qui monte du bas sur téléphone : js/ui/gestures.js). Le lecteur
//  YouTube (mode « sans cookie ») n'est créé qu'ici, donc seulement au toucher :
//  rien ne ralentit la page, et Google ne voit rien avant.
// ============================================================================
import { h, icon } from '../utils.js';

const url = (trailer) => `https://www.youtube-nocookie.com/embed/${trailer.key}?autoplay=1&playsinline=1&rel=0&hl=fr&cc_lang_pref=fr${trailer.french ? '' : '&cc_load_policy=1'}`;

/** Ouvre la bande-annonce `trailer` ({ key, french }) de l'œuvre `title`. */
export function openTrailer(trailer, title) {
  const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));
  const frame = h('iframe', {
    class: 'trailer__frame', src: url(trailer), title: `Bande-annonce de ${title}`,
    allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
  });
  const box = h('div', { class: 'trailer__box' }, frame);
  const panel = h('div', { class: 'modal__panel trailer', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Bande-annonce de ${title}`, tabindex: '-1' },
    h('div', { class: 'modal__head' },
      h('div', {}, h('h2', { class: 'modal__title' }, 'Bande-annonce'), h('p', { class: 'modal__sub' }, title)),
      close),
    box,
    h('p', { class: 'trailer__note' }, trailer.french ? 'Version française.' : 'Version originale.', h('span', { class: 'trailer__hint' }, ' Glisse vers le bas pour fermer.')));
  const modal = h('div', { class: 'modal modal--trailer' }, panel);

  function shut() {
    if (!modal.classList.contains('is-visible') && !modal.isConnected) return;
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', shut);
    frame.remove(); // le son s'arrête tout de suite (la case noire reste le temps de la fermeture)
    modal.classList.remove('is-visible');
    setTimeout(() => modal.remove(), 220);
  }
  const onKey = (event) => { if (event.key === 'Escape') shut(); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', shut);
  modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
  close.addEventListener('click', shut);

  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.focus({ preventScroll: true });
  return { close: shut };
}
