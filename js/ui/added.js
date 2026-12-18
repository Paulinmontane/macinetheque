// ============================================================================
//  Animations d'ajout (V7, mission 6) : un retour LÉGER et rapide, façon iOS,
//  quand on ajoute une œuvre (note, « vu », « À voir »). Combinaison choisie
//  par Paulin (1 + 2 + 4) :
//   1. le bouton (ou les étoiles) se change en coche qui se dessine, avec une
//      petite pulsation ;
//   2. l'affiche file vers l'onglet (Collection ou Pour toi, où est « À voir »),
//      dont l'icône fait un petit saut, avec un « +1 » qui monte ;
//   4. un bandeau flouté en bas « Ajouté à ta collection · Annuler », qui
//      disparaît tout seul.
//  Chaque mouvement dure moins de 0,4 s et n'anime QUE transform et opacity
//  (60 images par seconde, la page n'est jamais recalculée). Rien n'attend
//  l'animation : l'ajout est déjà enregistré quand elle se joue.
//  « Réduire les animations » (iPhone) ou téléphone lent : ni coche dessinée,
//  ni affiche qui file, seulement le bandeau (simple fondu).
//
//  Réglage (Réglages > Appli et animations > Après un ajout), gardé sur
//  l'appareil : « Légère » (par défaut), « Bandeau seul » ou « Grand écran »
//  (l'ancienne confirmation en grand, js/ui/confirm.js).
//  Couleurs : uniquement les variables du thème (css/added.css).
// ============================================================================
import { h, svg, icon } from '../utils.js';
import { formatRating } from '../rating.js';
import { liteMotion, frameMeter, spring, EASE_OUT } from './motion.js';

const MODE_KEY = 'macinetheque:ajout';
export const MODES = [['leger', 'Légère'], ['bandeau', 'Bandeau seul'], ['grand', 'Grand écran']];
const BAR_MS = 2600; // bandeau sans « Annuler »
const BAR_UNDO_MS = 4500; // … avec « Annuler » (le temps de lire et d'appuyer)
const FLY_MS = 380; // trajet de l'affiche (< 0,4 s)

/** Mode choisi sur cet appareil : « leger » (par défaut), « bandeau » ou « grand ». */
export function addMode() {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return MODES.some(([id]) => id === value) ? value : 'leger';
  } catch { return 'leger'; }
}
export function setAddMode(value) {
  try { if (value === 'leger') localStorage.removeItem(MODE_KEY); else localStorage.setItem(MODE_KEY, value); } catch { /* navigation privée */ }
}

// ---------------------------------------------------------------------------
//  4. Bandeau flouté « Ajouté à ta collection · Annuler »
// ---------------------------------------------------------------------------
let bar = null; // { node, timer }

function closeBar(immediate = false) {
  if (!bar) return;
  const { node, timer } = bar;
  bar = null;
  clearTimeout(timer);
  node.classList.remove('is-visible');
  if (immediate || liteMotion()) node.remove();
  else setTimeout(() => node.remove(), 220);
}

/**
 * Affiche le bandeau. onUndo (facultatif) : fonction qui annule l'ajout (promesse).
 * Un seul bandeau à la fois : le nouveau remplace l'ancien.
 */
export function showBar({ label, title = '', rating = null, onUndo = null }) {
  closeBar(true);
  document.querySelector('.undo-bar')?.remove(); // l'autre bandeau « Annuler » (refus d'une suggestion) : jamais deux l'un sur l'autre
  const undo = onUndo ? h('button', { class: 'added-bar__undo', type: 'button' }, 'Annuler') : null;
  const node = h('div', { class: 'added-bar', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'added-bar__mark', 'aria-hidden': 'true' }, icon('check', 16)),
    h('span', { class: 'added-bar__text' },
      h('span', { class: 'added-bar__label' }, label),
      ...(title || rating ? [h('span', { class: 'added-bar__title' }, [title, rating ? `${formatRating(rating)} ★` : ''].filter(Boolean).join(' · '))] : [])),
    ...(undo ? [undo] : []));
  if (undo) {
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      clearTimeout(bar?.timer);
      try {
        await onUndo();
        node.querySelector('.added-bar__label').textContent = 'Annulé';
        node.querySelector('.added-bar__title')?.remove();
        undo.remove();
        if (bar?.node === node) bar.timer = setTimeout(() => closeBar(), 1200);
      } catch (error) {
        node.querySelector('.added-bar__label').textContent = `Impossible d’annuler : ${error.message}`;
        undo.remove();
        if (bar?.node === node) bar.timer = setTimeout(() => closeBar(), 3000);
      }
    });
  }
  document.body.append(node);
  bar = { node, timer: setTimeout(() => closeBar(), onUndo ? BAR_UNDO_MS : BAR_MS) };
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
  return node;
}

// ---------------------------------------------------------------------------
//  1. Coche qui se dessine dans le bouton, petite pulsation
// ---------------------------------------------------------------------------
/** Petite pulsation d'un élément (bouton, étoiles) : transform seulement. */
function pulse(el) {
  if (!el?.animate) return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.94)', offset: 0.3 }, { transform: 'scale(1.04)', offset: 0.7 }, { transform: 'scale(1)' }],
    { duration: 300, easing: EASE_OUT });
}

/**
 * Coche dessinée : dans un bouton, l'icône est remplacée par une coche qui se trace
 * (le libellé est géré par la page). Sur un autre élément (étoiles), une pastille ronde
 * avec la coche apparaît dans le coin, puis s'efface.
 */
export function drawCheck(el) {
  if (!el?.isConnected) return;
  const path = svg('path', { d: 'M5 12.5l4.5 4.5L19 7.5', pathLength: '1', class: 'added-check__path' });
  const mark = svg('svg', { class: 'added-check', viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', 'aria-hidden': 'true' }, path);
  if (el.tagName === 'BUTTON') {
    const old = el.querySelector('svg');
    if (old) old.replaceWith(mark); else el.prepend(mark);
  } else {
    const badge = h('span', { class: 'added-badge', 'aria-hidden': 'true' }, mark);
    if (getComputedStyle(el).position === 'static') el.classList.add('added-host');
    el.append(badge);
    setTimeout(() => badge.classList.add('is-leaving'), 900);
    setTimeout(() => { badge.remove(); el.classList.remove('added-host'); }, 1200);
  }
  if (!liteMotion()) pulse(el);
}

// ---------------------------------------------------------------------------
//  2. L'affiche file vers l'onglet
// ---------------------------------------------------------------------------
const TAB_OF = { collection: '#/', avoir: '#/pour-toi' };

/** Lien de l'onglet visible (barre du bas sur téléphone, en haut sur ordinateur). */
function tabLink(to) {
  const href = TAB_OF[to];
  if (!href) return null;
  return [...document.querySelectorAll(`.nav__link[href="${href}"]`)].find((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) || null;
}

const inView = (r) => r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;

/**
 * Image (ou case d'affiche) à faire voler, et d'où elle part : de l'affiche elle-même si elle est à
 * l'écran ; sinon (page défilée jusqu'aux étoiles) une petite affiche part de l'endroit touché `from`.
 */
function posterNode(el, from = null) {
  const box = !el ? null : el.classList?.contains('poster') ? el : el.querySelector?.('.poster') || el;
  const img = box?.querySelector('img');
  const src = img && img.complete && img.naturalWidth ? (img.currentSrc || img.src) : null;
  const r = box?.getBoundingClientRect();
  if (box && inView(r)) return { box, rect: r, img: src, same: true };
  const f = from?.getBoundingClientRect?.();
  if (!box || !f || !inView(f)) return null;
  const w = 56;
  const ht = Math.round(w * 1.5);
  const rect = { left: f.left + f.width / 2 - w / 2, top: f.top + f.height / 2 - ht / 2, width: w, height: ht };
  return { box, rect, img: src, same: false };
}

/** Petit saut de l'icône de l'onglet, avec un « +1 » qui monte et s'efface. */
function bumpTab(link) {
  const glyph = link.querySelector('svg') || link;
  const { easing, duration } = spring({ response: 0.3, damping: 0.55 });
  glyph.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3) translateY(-2px)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: Math.min(380, Math.max(260, duration)), easing: 'ease-out' });
  const r = glyph.getBoundingClientRect();
  const plus = h('span', { class: 'added-plus', 'aria-hidden': 'true', style: { left: `${Math.round(r.right - 4)}px`, top: `${Math.round(r.top - 6)}px` } }, '+1');
  document.body.append(plus);
  plus.animate([{ opacity: 0, transform: 'translateY(4px) scale(0.8)' }, { opacity: 1, transform: 'translateY(-6px) scale(1)', offset: 0.35 }, { opacity: 0, transform: 'translateY(-14px) scale(1)' }],
    { duration: 620, easing }).finished.then(() => plus.remove(), () => plus.remove());
}

/**
 * Fait filer l'affiche jusqu'à l'onglet, puis fait sauter son icône. Sans affiche visible :
 * seulement le saut de l'icône. Renvoie une promesse tenue à la fin (jamais d'erreur).
 */
export function flyToTab(poster, to, origin = null) {
  const link = tabLink(to);
  if (!link) return Promise.resolve();
  const from = posterNode(poster, origin);
  if (!from) { bumpTab(link); return Promise.resolve(); }
  const target = (link.querySelector('svg') || link).getBoundingClientRect();
  const { rect } = from;
  // calque fixe à la place de l'affiche : une copie de l'image (déjà en cache) ou de la case d'affiche
  const inner = from.img
    ? h('img', { class: 'added-fly__img', src: from.img, alt: '' })
    : from.same ? from.box.cloneNode(true) : h('div', { class: 'poster poster--empty' });
  const x = h('div', { class: 'added-fly', 'aria-hidden': 'true', style: { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` } },
    h('div', { class: 'added-fly__y' }, inner));
  document.body.append(x);
  const y = x.firstChild;
  const dx = target.left + target.width / 2 - (rect.left + rect.width / 2);
  const dy = target.top + target.height / 2 - (rect.top + rect.height / 2);
  const scale = Math.max(0.06, Math.min(0.5, 30 / rect.width)); // arrive à la taille de l'icône (~30 px)
  const meter = frameMeter('ajout');
  // trajet en courbe : l'horizontale avance régulièrement, la verticale accélère (arc, comme « ajout au panier »)
  x.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }], { duration: FLY_MS, easing: 'cubic-bezier(0.3, 0, 0.6, 1)', fill: 'forwards' });
  const flight = y.animate([
    { transform: 'translateY(0) scale(1)', opacity: 1 },
    { transform: `translateY(${dy * 0.25 - 24}px) scale(${(1 + scale) / 1.6})`, opacity: 1, offset: 0.35 },
    { transform: `translateY(${dy}px) scale(${scale})`, opacity: 0.35 },
  ], { duration: FLY_MS, easing: 'cubic-bezier(0.45, 0, 0.75, 0.6)', fill: 'forwards' });
  return flight.finished.then(() => {}, () => {}).finally(() => {
    meter.stop();
    x.remove();
    bumpTab(link);
  });
}

// ---------------------------------------------------------------------------
//  Tout ensemble
// ---------------------------------------------------------------------------
/**
 * Retour d'un ajout, selon le réglage.
 *   label   : « Ajouté à ta collection », « Ajouté à À voir », « Note enregistrée »…
 *   title   : titre de l'œuvre ; rating : note (affichée en petit dans le bandeau)
 *   from    : bouton ou étoiles touchés (coche) ; poster : affiche à faire voler
 *   to      : 'collection' | 'avoir' | null (pas de vol : simple modification)
 *   onUndo  : annule l'ajout (bouton « Annuler » du bandeau)
 * Renvoie false si le mode « Grand écran » est choisi (la page affiche alors l'ancienne confirmation).
 */
export function playAdded({ label, title = '', rating = null, from = null, poster = null, to = null, onUndo = null } = {}) {
  const mode = addMode();
  if (mode === 'grand') return false;
  const light = mode === 'leger' && !liteMotion();
  if (light && from) drawCheck(from);
  if (light && to) flyToTab(poster, to, from);
  showBar({ label, title, rating, onUndo });
  return true;
}

/** Aperçu dans les Réglages : coche sur le bouton, affiche factice qui file, bandeau. */
export function previewAdded(button, sample) {
  if (addMode() === 'grand') return false;
  if (addMode() === 'leger' && !liteMotion()) {
    drawCheck(button);
    flyToTab(sample, 'collection');
  }
  showBar({ label: 'Ajouté à ta collection', title: 'Aperçu', onUndo: () => Promise.resolve() });
  return true;
}
