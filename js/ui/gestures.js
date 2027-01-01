// ============================================================================
//  Gestes « façon iPhone » (V7, mission 2), en plus des transitions de pages
//  (js/ui/transitions.js) :
//   - panneaux (fenêtres .modal) : sur téléphone, ils montent du bas, on les
//     referme en les tirant vers le bas (poignée, titre, ou contenu tout en
//     haut), et le geste retour du téléphone les ferme au lieu de quitter la page ;
//   - appui long sur une affiche : menu rapide flouté (fiche, noter, à voir, partager) ;
//   - onglet touché alors qu'on y est déjà, ou barre du haut touchée : retour en haut.
//  Tout est écrit à la main, sans bibliothèque ; seuls transform et opacity bougent.
// ============================================================================
import { h, icon, toast, did } from '../utils.js';
import { state, findItem, isInWatchlist, addToWatchlist, removeFromWatchlist } from '../store.js';
import { recall } from '../catalog.js';
import { spring, play, release, tracker, rubber, liteMotion, isTouch, EASE_OUT, frameMeter } from './motion.js';
import { historyIndex } from './transitions.js';
import { showWatchAdded, startWatchAdded } from './confirm.js';

let started = false;
export function startGestures() {
  if (started) return;
  started = true;
  watchSheets();
  watchKeyboard();
  document.addEventListener('click', onClick);
  if (isTouch()) startLongPress();
}

// ---------------------------------------------------------------------------
//  Retour en haut : onglet actif touché à nouveau, ou barre du haut touchée
// ---------------------------------------------------------------------------
export function scrollToTop() {
  window.scrollTo({ top: 0, behavior: liteMotion() ? 'auto' : 'smooth' });
}
function onClick(event) {
  const tab = event.target.closest?.('.nav__link');
  if (tab) {
    if (tab.getAttribute('href') === (location.hash || '#/')) { event.preventDefault(); scrollToTop(); }
    return;
  }
  const bar = event.target.closest?.('.topbar');
  if (bar && !event.target.closest('a, button, input, select, textarea, label, .search, [role="button"], [role="menu"]')) scrollToTop();
}

// ---------------------------------------------------------------------------
//  Panneaux
// ---------------------------------------------------------------------------
const sheetQuery = window.matchMedia ? window.matchMedia('(max-width: 559px)') : { matches: true };
const sheets = new Map(); // fenêtre (.modal, ou plein écran : backCloses) → { modal, id, … }
let sheetCount = 0;
let leaving = -Infinity; // heure du dernier recul demandé pour une fenêtre fermée, tant que son « popstate » n'est pas arrivé

function watchSheets() {
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) if (node.nodeType === 1 && node.classList.contains('modal')) enhance(node);
      for (const node of record.removedNodes) if (node.nodeType === 1 && sheets.has(node)) closed(sheets.get(node));
    }
  }).observe(document.body, { childList: true });
}
// geste ou bouton « retour » du téléphone pendant qu'une fenêtre est ouverte : on la ferme (la page ne change pas)
window.addEventListener('popstate', () => {
  leaving = -Infinity;
  for (const entry of sheets.values()) {
    if (entry.closing || entry.waiting || history.state?.mcSheet === entry.id) continue;
    entry.leftHistory = true;
    dismiss(entry);
  }
  // retour sur l'entrée d'une fenêtre déjà refermée (on avait quitté la page depuis elle) :
  // elle ne sert plus, on la saute (sinon un « retour » de plus ne ferait rien)
  const id = history.state?.mcSheet;
  if (id && ![...sheets.values()].some((entry) => entry.id === id && !entry.closing)) { stepBack(); return; }
  for (const entry of sheets.values()) if (entry.waiting && !entry.closing) pushEntry(entry);
});
function stepBack() { leaving = performance.now(); history.back(); }

/** Une entrée d'historique par fenêtre : c'est elle que le retour du téléphone retire. */
function pushEntry(entry) {
  // une autre fenêtre vient de se fermer : son recul, encore en route, emporterait aussi cette entrée → on l'attend
  entry.waiting = performance.now() - leaving < 1500;
  if (entry.waiting) return;
  try { history.pushState({ ...(history.state && typeof history.state === 'object' ? history.state : {}), mcIdx: historyIndex(), mcSheet: entry.id }, ''); entry.pushed = true; } catch { entry.pushed = false; }
}
const newId = () => { sheetCount += 1; return `p${Date.now().toString(36)}${sheetCount}`; };

/**
 * Fenêtre plein écran qui n'est pas un panneau (récap, choix pour un ami, explication des notifications) :
 * le retour du téléphone la ferme aussi. `close` = sa fermeture ; renvoie la fonction à appeler quand elle se ferme.
 */
export function backCloses(node, close) {
  const entry = { modal: node, id: newId(), close, closing: false, opener: lastInPage };
  sheets.set(node, entry);
  node.addEventListener('click', (event) => onSheetLink(entry, event), true);
  pushEntry(entry);
  // (un instant après, comme pour un panneau : si la fermeture vient d'un changement de page, on ne recule pas)
  return () => queueMicrotask(() => { closing(entry); sheets.delete(node); });
}

function enhance(modal) {
  const panel = modal.querySelector(':scope > .modal__panel');
  if (!panel || sheets.has(modal)) return;
  const entry = { modal, panel, id: newId(), closing: false, visible: false, opener: lastInPage };
  sheets.set(modal, entry);
  panel.prepend(h('div', { class: 'sheet__grab', 'aria-hidden': 'true' }));
  modal.classList.add('is-sheet');
  modal.addEventListener('click', (event) => onSheetLink(entry, event), true);
  // deux touchers rapprochés sur une carte : le 2e tombe sur le voile à peine arrivé, il ne doit pas refermer la fenêtre
  const born = performance.now();
  modal.addEventListener('click', (event) => { if (event.target === modal && event.isTrusted && performance.now() - born < 350) event.stopImmediatePropagation(); }, true);
  pushEntry(entry);
  // le panneau se ferme (bouton, voile, Échap…) dès que sa classe « is-visible » disparaît
  entry.watch = new MutationObserver(() => {
    if (modal.classList.contains('is-visible')) entry.visible = true;
    else if (entry.visible) closing(entry);
  });
  entry.watch.observe(modal, { attributes: true, attributeFilter: ['class'] });
  // glisser vers le bas pour fermer : par la poignée ou le titre (souris et doigt)…
  panel.addEventListener('pointerdown', (event) => onSheetPointerDown(entry, event));
  // … ou par le contenu, quand il est tout en haut (doigt seulement : le contenu peut aussi défiler)
  panel.addEventListener('touchstart', (event) => onSheetTouchStart(entry, event), { passive: true });
  panel.addEventListener('touchmove', (event) => onSheetTouchMove(entry, event), { passive: false });
  panel.addEventListener('touchend', (event) => onSheetTouchEnd(entry, event), { passive: true });
  panel.addEventListener('touchcancel', (event) => onSheetTouchEnd(entry, event), { passive: true });
}

/** Lien du site touché dans la fenêtre : la page suivante la remplace. Reculer dans l'historique déferait ce changement de page. */
function onSheetLink(entry, event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // (nouvel onglet : on reste ici)
  const link = event.target.closest?.('a[href^="#/"]');
  if (link && link.getAttribute('href') !== location.hash) entry.leftHistory = true;
}

/** Le panneau commence à se fermer : on retire son entrée d'historique (si on y est encore). */
function closing(entry) {
  if (entry.closing) return;
  entry.closing = true;
  // au clavier : on repart du bouton qui avait ouvert la fenêtre
  const focused = document.activeElement;
  if (lastKey && entry.opener?.isConnected && (!focused || focused === document.body || entry.modal.contains(focused))) entry.opener.focus({ preventScroll: true });
  if (entry.pushed && !entry.leftHistory && history.state?.mcSheet === entry.id) {
    entry.leftHistory = true;
    stepBack();
  }
}
function closed(entry) {
  entry.watch?.disconnect();
  sheets.delete(entry.modal);
  if (!entry.closing) closing(entry);
}

/** Ferme un panneau comme si l'on touchait le voile autour (chaque fenêtre sait se fermer ainsi), sinon par Échap. */
function dismiss(entry) {
  if (entry.close) { entry.close(); return; }
  if (entry.closing && !entry.modal.classList.contains('is-visible')) return;
  entry.modal.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  setTimeout(() => {
    if (entry.modal.isConnected && entry.modal.classList.contains('is-visible')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }, 60);
}

// -- clavier (ordinateur) : la touche Tab reste dans la fenêtre ouverte, pas dans la page cachée derrière
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
let lastKey = ''; // dernière touche ('' dès qu'on se sert du doigt ou de la souris)
let lastInPage = null; // dernier élément choisi dans la page (le bouton qui a ouvert la fenêtre)
function watchKeyboard() {
  document.addEventListener('keydown', (event) => { lastKey = event.key === 'Tab' && event.shiftKey ? 'ShiftTab' : event.key; }, true);
  document.addEventListener('pointerdown', () => { lastKey = ''; }, true);
  document.addEventListener('focusin', (event) => {
    if (!event.target.closest?.('#app')) return;
    const top = [...sheets.values()].filter((entry) => !entry.closing).pop();
    if (!top) { lastInPage = event.target; return; }
    if (!/Tab$/.test(lastKey) || document.querySelector('.confirm.is-visible')) return;
    const inside = [...top.modal.querySelectorAll(FOCUSABLE)].filter((node) => node.getClientRects().length);
    (lastKey === 'Tab' ? inside[0] : inside[inside.length - 1])?.focus();
  });
}

// -- glisser le panneau
const GRAB_ZONE = '.sheet__grab, .modal__head, .modal__title, .modal__sub';
function onSheetPointerDown(entry, event) {
  if (!sheetQuery.matches || entry.drag || event.button > 0) return;
  if (!event.target.closest(GRAB_ZONE) || event.target.closest('button, a, input, select, textarea')) return;
  entry.drag = { kind: 'pointer', id: event.pointerId, y0: event.clientY, d: 0, active: false, moves: tracker() };
  entry.drag.moves.add(0, event.clientY);
  const move = (e) => {
    if (e.pointerId !== entry.drag?.id) return;
    dragTo(entry, e.clientY);
  };
  const up = (e) => {
    if (e.pointerId !== entry.drag?.id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    endDrag(entry, e.type === 'pointercancel');
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
function onSheetTouchStart(entry, event) {
  if (!sheetQuery.matches || entry.drag || event.touches.length !== 1) return;
  if (entry.panel.scrollTop > 0 || event.target.closest(`${GRAB_ZONE}, input, textarea, select, .stars--input, [data-no-pull]`)) return;
  entry.drag = { kind: 'touch', y0: event.touches[0].clientY, x0: event.touches[0].clientX, d: 0, active: false, moves: tracker() };
  entry.drag.moves.add(0, entry.drag.y0);
}
function onSheetTouchMove(entry, event) {
  const drag = entry.drag;
  if (!drag || drag.kind !== 'touch') return;
  const t = event.touches[0];
  if (!drag.active) {
    const dy = t.clientY - drag.y0;
    const dx = t.clientX - drag.x0;
    if (dy >= 2 && Math.abs(dx) < dy && entry.panel.scrollTop <= 0 && event.cancelable) event.preventDefault(); // (pas de rebond pendant qu'on décide)
    if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
    if (dy <= 0 || Math.abs(dx) > dy || entry.panel.scrollTop > 0) { entry.drag = null; return; } // le contenu défile normalement
  }
  if (event.cancelable) event.preventDefault();
  dragTo(entry, t.clientY);
}
function onSheetTouchEnd(entry, event) {
  if (entry.drag?.kind !== 'touch') return;
  endDrag(entry, event.type === 'touchcancel');
}

function dragTo(entry, y) {
  const drag = entry.drag;
  drag.moves.add(0, y);
  const dy = y - drag.y0;
  if (!drag.active) {
    if (Math.abs(dy) < 4) return;
    drag.active = true;
    drag.height = entry.panel.getBoundingClientRect().height;
    entry.panel.classList.add('is-dragging');
    drag.meter = frameMeter('panneau');
  }
  // vers le bas : suit le doigt ; vers le haut : résiste (le panneau est déjà à sa place)
  drag.d = dy >= 0 ? dy : -rubber(-dy, 4) * 0.6;
  if (!drag.frame) drag.frame = requestAnimationFrame(() => { drag.frame = 0; entry.panel.style.transform = `translate3d(0,${drag.d}px,0)`; });
}

function endDrag(entry, cancelled) {
  const drag = entry.drag;
  entry.drag = null;
  if (!drag?.active) return;
  cancelAnimationFrame(drag.frame);
  const v = cancelled ? 0 : drag.moves.velocity().y; // px/ms
  const commit = !cancelled && drag.d > 0 && (drag.d > drag.height * 0.3 || (v > 0.5 && drag.d > 20));
  const { panel } = entry;
  const end = commit ? drag.height + 40 : 0;
  const remaining = Math.abs(end - drag.d);
  const s = spring({ response: commit ? 0.3 : 0.36, damping: 1, velocity: remaining > 1 ? (Math.abs(v) * 1000) / remaining : 0 });
  panel.style.transform = '';
  play(panel, [{ transform: `translate3d(0,${drag.d}px,0)` }, { transform: `translate3d(0,${end}px,0)` }], s).then(() => {
    drag.meter?.stop();
    if (commit) {
      panel.style.transform = `translate3d(0,${end}px,0)`; // (reste en bas pendant le fondu de fermeture)
      release(panel);
      panel.classList.remove('is-dragging');
      dismiss(entry);
    } else {
      release(panel);
      panel.classList.remove('is-dragging');
    }
  });
}

// ---------------------------------------------------------------------------
//  Appui long sur une affiche : menu rapide
// ---------------------------------------------------------------------------
const PRESS_MS = 420;
const POSTER_LINK = 'a[href^="#/oeuvre/"]';
let press = null;
let swallowUntil = 0;
let swallowAt = null; // endroit du doigt de l'appui long

function posterBoxOf(link) {
  return link.querySelector('.poster') || link.closest('.reco, .card, article, li')?.querySelector('.poster') || null;
}

function startLongPress() {
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary || press) return;
    const link = event.target.closest?.(POSTER_LINK);
    if (!link || link.closest('.ctx, .ghost, .modal, .search') || !posterBoxOf(link)) return;
    press = { link, x: event.clientX, y: event.clientY, id: event.pointerId };
    press.timer = setTimeout(() => { const current = press; press = null; if (current) openMenu(current.link, current); }, PRESS_MS);
    link.classList.add('is-pressing');
  }, { passive: true });
  const cancel = () => { if (!press) return; clearTimeout(press.timer); press.link.classList.remove('is-pressing'); press = null; };
  document.addEventListener('pointermove', (event) => {
    if (press && event.pointerId === press.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel();
  }, { passive: true });
  document.addEventListener('pointerup', cancel, { passive: true });
  document.addEventListener('pointercancel', cancel, { passive: true });
  window.addEventListener('scroll', cancel, { passive: true });
  // Android : l'appui long ouvre aussi le menu du navigateur → on le remplace par le nôtre
  document.addEventListener('contextmenu', (event) => { if (event.target.closest?.(POSTER_LINK) && isTouch() && (press || ctx)) event.preventDefault(); });
  // le doigt levé après l'appui long ne doit ni ouvrir la fiche, ni refermer le menu qui vient de s'ouvrir :
  // le « clic » que le navigateur envoie à cet endroit est ignoré (un seul, au même endroit que le doigt)
  document.addEventListener('click', (event) => {
    if (performance.now() > swallowUntil || !swallowAt) return;
    if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) return; // clic au clavier
    if (Math.hypot(event.clientX - swallowAt.x, event.clientY - swallowAt.y) > 30) return;
    event.preventDefault();
    event.stopPropagation();
    swallowUntil = 0;
    swallowAt = null;
  }, true);
}

let ctx = null; // menu ouvert : { node, close }

function itemFromLink(link) {
  const match = /^#\/oeuvre\/([^/?]+)\/([^/?]+)/.exec(link.getAttribute('href') || '');
  if (!match) return null;
  let id = match[2];
  try { id = decodeURIComponent(id); } catch { /* tel quel */ }
  return { source: match[1], id, href: `#/oeuvre/${match[1]}/${match[2]}` };
}

function openMenu(link, at = null) {
  link.classList.remove('is-pressing');
  const ref = itemFromLink(link);
  const box = posterBoxOf(link);
  if (!ref || !box || ctx) return;
  did('menu-rapide');
  // (le doigt est encore posé : son « clic » au moment où il se lèvera sera ignoré, même plusieurs secondes après)
  swallowUntil = performance.now() + 10000;
  swallowAt = at ? { x: at.x, y: at.y } : null;
  const lifted = (event) => {
    if (at && event.pointerId !== at.id) return;
    document.removeEventListener('pointerup', lifted, true);
    document.removeEventListener('pointercancel', lifted, true);
    swallowUntil = performance.now() + 450; // le clic arrive juste après le doigt levé
  };
  document.addEventListener('pointerup', lifted, true);
  document.addEventListener('pointercancel', lifted, true);
  const saved = findItem(ref.source, ref.id);
  const known = saved || recall(ref.source, ref.id);
  const title = known?.title || link.getAttribute('aria-label') || link.textContent.trim() || 'Cette œuvre';
  const inList = saved ? isInWatchlist(saved.id) : false;
  const rated = saved ? state.ratings.some((row) => row.item_id === saved.id) : false;

  const entries = [
    { key: 'ouvrir', label: 'Ouvrir la fiche', iconName: 'chevron', run: () => { location.hash = ref.href; } },
    { key: 'noter', label: rated ? 'Modifier ma note' : 'Noter', iconName: 'star', run: () => rate(ref, saved, known, posterBoxOf(link)) },
    ...(known?.title ? [{ key: 'avoir', label: inList ? 'Retirer de À voir' : 'Ajouter à À voir', iconName: 'bookmark', run: () => toggleWatch(saved, known, inList, posterBoxOf(link)) }] : []),
    { key: 'partager', label: 'Partager', iconName: 'share', run: () => share(ref, title) },
  ];
  const rect = box.getBoundingClientRect();
  const preview = box.cloneNode(true);
  preview.classList.add('ctx__preview');
  preview.removeAttribute('id');
  const menu = h('div', { class: 'ctx__menu', role: 'menu', 'aria-label': title },
    h('p', { class: 'ctx__title' }, title),
    entries.map((entry) => h('button', { class: 'ctx__item', type: 'button', role: 'menuitem', dataset: { action: entry.key }, onClick: () => { close(); entry.run(); } },
      h('span', {}, entry.label), icon(entry.iconName, 19))));
  const backdrop = h('div', { class: 'ctx__backdrop', onClick: () => close() });
  const node = h('div', { class: 'ctx', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Actions pour ${title}` }, backdrop, preview, menu);
  document.body.append(node);

  // place : l'affiche reste où elle est (un peu agrandie) ; le menu se met dessous, ou dessus s'il n'y a pas la place
  const W = window.innerWidth;
  const H = window.innerHeight;
  const margin = 14;
  const lift = 1.06;
  const pw = Math.min(rect.width * lift, W * 0.62);
  const scale = pw / rect.width;
  const ph = rect.height * scale;
  const mw = Math.min(260, W - margin * 2);
  const menuH = menu.offsetHeight || 230;
  let top = rect.top - (ph - rect.height) / 2;
  const bottomLimit = H - margin - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')) || 0);
  let menuTop = top + ph + 12;
  let above = false;
  if (menuTop + menuH > bottomLimit) {
    if (top - menuH - 12 >= margin + 40) { above = true; menuTop = top - menuH - 12; } else {
      // pas de place ni dessous ni dessus : on remonte l'affiche
      top = Math.max(margin + 40, bottomLimit - menuH - 12 - ph);
      menuTop = top + ph + 12;
    }
  }
  const left = Math.min(Math.max(margin, rect.left - (pw - rect.width) / 2), W - margin - pw);
  const menuLeft = Math.min(Math.max(margin, left + pw / 2 - mw / 2), W - margin - mw);
  preview.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  menu.style.cssText = `left:${menuLeft}px;top:${menuTop}px;width:${mw}px;transform-origin:${Math.round(left + pw / 2 - menuLeft)}px ${above ? '100%' : '0'}`;
  const reduce = liteMotion();
  const s = spring({ response: 0.36, damping: 0.78 });
  box.style.visibility = 'hidden';
  play(backdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 1 : 220, easing: EASE_OUT });
  play(preview, [{ transform: 'translate3d(0,0,0) scale(1)' }, { transform: `translate3d(${left - rect.left}px,${top - rect.top}px,0) scale(${scale})` }], reduce ? { duration: 1 } : s);
  play(menu, [{ opacity: 0, transform: 'scale(0.86)' }, { opacity: 1, transform: 'scale(1)' }], reduce ? { duration: 1 } : spring({ response: 0.34, damping: 0.86 }));
  menu.querySelector('.ctx__item')?.focus({ preventScroll: true });

  const onKey = (event) => { if (event.key === 'Escape') close(); };
  const onLeave = () => close(true);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', onLeave);
  let closed = false;
  function close(now = false) {
    if (closed) return;
    closed = true;
    ctx = null;
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', onLeave);
    if (now || reduce) { box.style.visibility = ''; node.remove(); return; }
    node.classList.add('is-closing');
    const back = spring({ response: 0.3, damping: 1 });
    Promise.all([
      play(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: EASE_OUT }),
      play(menu, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.9)' }], { duration: 150, easing: EASE_OUT }),
      play(preview, [{ transform: `translate3d(${left - rect.left}px,${top - rect.top}px,0) scale(${scale})` }, { transform: 'translate3d(0,0,0) scale(1)' }], back),
    ]).then(() => { box.style.visibility = ''; node.remove(); });
  }
  ctx = { node, close };
}

async function rate(ref, saved, known, box = null) {
  // déjà dans ma collection : la fiche s'ouvre sur « Ma note » ; sinon la fenêtre « Noter » (comme « Déjà vu → noter »)
  if (saved || !known?.title) { location.hash = `${ref.href}?noter=1`; return; }
  try {
    const { openQuickRate } = await import('./quickrate.js');
    openQuickRate({ ...known, credits_at: null }, { origin: box });
  } catch { location.hash = `${ref.href}?noter=1`; }
}

async function toggleWatch(saved, known, inList, box = null) {
  // la page affichée (À voir, collection…) se redessine sur place
  const redraw = () => { if (/^#\/(a-voir|$)/.test(location.hash || '#/')) window.dispatchEvent(new HashChangeEvent('hashchange')); };
  let started = null;
  try {
    if (inList) { await removeFromWatchlist(saved.id); toast('Retiré de ta liste à voir'); } else {
      started = startWatchAdded(box); // coche et affiche qui file dès le toucher (après la V7)
      await addToWatchlist({ ...known, credits_at: null });
      showWatchAdded(known, box, { onUndone: redraw, started }); // V7 (mission 6) : coche, affiche qui file, « Annuler »
    }
    redraw();
  } catch (error) { started?.cancel(); toast(`Impossible : ${error.message}`, 'error'); }
}

/** Menu de partage du téléphone (sinon : lien copié) pour une œuvre : { href: '#/oeuvre/…' } ; aussi utilisé par la fiche. */
export async function share(ref, title) {
  const url = `${location.origin}${location.pathname}${ref.href}`;
  try {
    if (navigator.share) { await navigator.share({ title, text: `${title} — sur MaCinéthèque`, url }); return; }
  } catch (error) { if (error?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch { toast(url); }
}
