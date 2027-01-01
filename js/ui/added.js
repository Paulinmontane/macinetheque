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
//  Chaque mouvement dure moins de 0,4 s et n'anime QUE transform et opacity.
//  « Réduire les animations » (iPhone) ou téléphone lent : ni coche dessinée,
//  ni affiche qui file, seulement le bandeau (simple fondu).
//
//  Fluidité (après la V7, retour de Paulin « c'est saccadé ») :
//   - TOUT est joué par la carte graphique, iPhone compris (règles de Safari :
//     voir js/ui/motion.js) : la coche se « dessine » avec une fenêtre qui
//     glisse (deux translations opposées) au lieu d'un tracé de trait
//     (stroke-dashoffset, jamais accéléré) ; le « +1 » n'utilise plus de
//     courbe linear() ; la pastille de la coche s'efface vraiment (avant, elle
//     restait figée puis disparaissait d'un coup) ;
//   - coche et affiche qui file partent DÈS LE TOUCHER (startAdded), sans
//     attendre la réponse de la base ; le bandeau « Annuler » arrive quand
//     l'ajout est enregistré. Si l'enregistrement échoue, la coche est retirée
//     (cancel) et l'écran d'échec habituel s'affiche.
//
//  Réglage (Réglages > Appli et animations > Après un ajout), gardé sur
//  l'appareil : « Légère » (par défaut), « Bandeau seul » ou « Grand écran »
//  (l'ancienne confirmation en grand, js/ui/confirm.js).
//  Couleurs : uniquement les variables du thème (css/added.css).
// ============================================================================
import { h, svg, icon, toast } from '../utils.js';
import { formatRating } from '../rating.js';
import { liteMotion, vanish, frameMeter, EASE_OUT, EASE_IN } from './motion.js';

const MODE_KEY = 'macinetheque:ajout';
export const MODES = [['leger', 'Légère'], ['bandeau', 'Bandeau seul'], ['grand', 'Grand écran']];
const BAR_MS = 2600; // bandeau sans « Annuler »
const BAR_UNDO_MS = 4500; // … avec « Annuler » (le temps de lire et d'appuyer)
const BAR_FRIENDS_MS = 6000; // … avec les notes des amis (V9)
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

export function closeBar(immediate = false) {
  if (!bar) return;
  const { node, timer } = bar;
  bar = null;
  clearTimeout(timer);
  node.classList.remove('is-visible');
  if (immediate) node.remove(); else vanish(node);
}

/**
 * Affiche le bandeau. onUndo (facultatif) : fonction qui annule l'ajout (promesse).
 * Un seul bandeau à la fois. V8 (mission 8) : si le précédent est encore affiché (deux ajouts de suite), c'est
 * LUI qui change de texte. Avant, il était retiré net et un autre remontait : le bas de l'écran clignotait.
 */
// friends (V9) : promesse d'une ligne « Tes amis » (js/ui/friendsline.js), ajoutée dès qu'elle arrive
export function showBar({ label, title = '', rating = null, onUndo = null, friends = null }) {
  document.querySelector('.undo-bar')?.remove(); // l'autre bandeau « Annuler » (refus d'une suggestion) : jamais deux l'un sur l'autre
  const undo = onUndo ? h('button', { class: 'added-bar__undo', type: 'button' }, 'Annuler') : null;
  const shown = bar?.node.isConnected ? bar.node : null;
  clearTimeout(bar?.timer);
  const node = shown || h('div', { class: 'added-bar', role: 'status', 'aria-live': 'polite' });
  const mine = { node, timer: null }; // ce message-ci (le bandeau peut servir au suivant avant que « Annuler » ait répondu)
  node.classList.remove('added-bar--friends');
  node.onclick = null;
  node.replaceChildren(
    h('span', { class: 'added-bar__mark', 'aria-hidden': 'true' }, icon('check', 16)),
    h('span', { class: 'added-bar__text' },
      h('span', { class: 'added-bar__label' }, label),
      ...(title || rating ? [h('span', { class: 'added-bar__title' }, [title, rating ? `${formatRating(rating)} ★` : ''].filter(Boolean).join(' · '))] : [])),
    ...(undo ? [undo] : []));
  if (undo) {
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      mine.undoing = true;
      if (bar === mine) clearTimeout(mine.timer);
      try {
        await onUndo();
        if (bar !== mine) return;
        node.querySelector('.added-bar__label').textContent = 'Annulé';
        node.querySelector('.added-bar__title')?.remove();
        undo.remove();
        dropFriends(node);
        mine.timer = setTimeout(() => closeBar(), 1200);
      } catch (error) {
        if (bar !== mine) { toast(`Impossible d’annuler : ${error.message}`, 'error'); return; } // (le bandeau sert déjà à un autre ajout)
        node.querySelector('.added-bar__label').textContent = `Impossible d’annuler : ${error.message}`;
        undo.remove();
        mine.timer = setTimeout(() => closeBar(), 3000);
      }
    });
  }
  mine.timer = setTimeout(() => closeBar(), onUndo ? BAR_UNDO_MS : BAR_MS);
  bar = mine;
  if (!shown) {
    document.body.append(node);
    requestAnimationFrame(() => requestAnimationFrame(() => { if (bar?.node === node) node.classList.add('is-visible'); }));
  }
  friends?.then((line) => {
    if (!line || bar !== mine || mine.undoing) return;
    const before = node.offsetHeight;
    node.classList.add('added-bar--friends');
    node.append(line);
    // le bandeau grandit en glissant vers le haut, sans saut
    const grown = node.offsetHeight - before;
    if (grown > 0 && !liteMotion()) node.animate?.([{ transform: `translate(-50%, ${grown}px)` }, { transform: 'translate(-50%, 0)' }], { duration: 240, easing: EASE_OUT });
    // tout le bandeau ouvre la fiche (sauf « Annuler »)
    node.onclick = (event) => { if (!event.target.closest('button, a')) line.click(); };
    line.addEventListener('click', () => closeBar());
    clearTimeout(mine.timer);
    mine.timer = setTimeout(() => closeBar(), BAR_FRIENDS_MS);
  });
  return node;
}

/** Retire la ligne « Tes amis » (ajout annulé). */
function dropFriends(node) {
  node.querySelector('.friendsline')?.remove();
  node.classList.remove('added-bar--friends');
  node.onclick = null;
}

// ---------------------------------------------------------------------------
//  1. Coche qui se dessine dans le bouton, petite pulsation
// ---------------------------------------------------------------------------
const POP = 'cubic-bezier(0.34, 1.56, 0.64, 1)'; // petit rebond (2 étapes seulement : accepté par la carte graphique)
const WIPE = 'cubic-bezier(0.65, 0, 0.35, 1)';

/** Petite pulsation d'un élément (bouton, étoiles) : transform seulement. */
function pulse(el) {
  if (!el?.animate) return;
  el.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.94)', offset: 0.3 }, { transform: 'scale(1.04)', offset: 0.7 }, { transform: 'scale(1)' }],
    { duration: 300, easing: EASE_OUT });
}

/**
 * Coche « dessinée » : une fenêtre s'ouvre de gauche à droite sur la coche (la fenêtre avance, la coche recule
 * d'autant : elle reste immobile et apparaît trait après trait). Deux translations : la carte graphique les
 * joue seule. Sans animation possible, la coche est simplement là.
 */
function checkMark(size = 18) {
  const glyph = svg('svg', { class: 'added-check__svg', viewBox: '0 0 24 24', width: size, height: size, fill: 'none', 'aria-hidden': 'true' },
    svg('path', { d: 'M5 12.5l4.5 4.5L19 7.5', class: 'added-check__path' }));
  const inner = h('span', { class: 'added-check__in' }, glyph);
  const mark = h('span', { class: 'added-check', 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px` } }, inner);
  if (mark.animate) {
    const timing = { duration: 300, delay: 40, easing: WIPE, fill: 'backwards' };
    mark.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], timing);
    inner.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], timing);
  }
  return mark;
}

/**
 * Coche dessinée : dans un bouton, l'icône est remplacée par une coche qui se trace
 * (le libellé est géré par la page). Sur un autre élément (étoiles, affiche), une pastille ronde
 * avec la coche apparaît dans le coin, puis s'efface.
 * Renvoie une fonction qui remet l'élément comme avant (enregistrement échoué).
 */
export function drawCheck(el) {
  if (!el?.isConnected) return () => {};
  let restore;
  if (el.tagName === 'BUTTON') {
    const old = el.querySelector(':scope > svg, :scope > .added-check');
    const mark = checkMark(Number(old?.getAttribute?.('width')) || 18);
    if (old) old.replaceWith(mark); else el.prepend(mark);
    restore = () => { if (mark.isConnected) { if (old) mark.replaceWith(old); else mark.remove(); } };
  } else {
    el.querySelector(':scope > .added-badge')?.remove();
    const badge = h('span', { class: 'added-badge', 'aria-hidden': 'true' }, checkMark(16));
    const hosted = getComputedStyle(el).position === 'static';
    if (hosted) el.classList.add('added-host');
    el.append(badge);
    const gone = () => { badge.remove(); if (hosted && !el.querySelector(':scope > .added-badge')) el.classList.remove('added-host'); };
    if (badge.animate) {
      badge.animate([{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 320, easing: POP });
      const leave = badge.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.6)' }], { duration: 260, delay: 900, easing: EASE_IN, fill: 'forwards' });
      leave.finished.then(gone, gone);
    } else setTimeout(gone, 1200);
    restore = gone;
  }
  if (!liteMotion()) pulse(el);
  return restore;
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

/** Petit saut de l'icône de l'onglet, avec un « +1 » qui monte et s'efface (carte graphique : courbes de Bézier). */
function bumpTab(link) {
  if (!link?.isConnected) return;
  const glyph = link.querySelector('svg') || link;
  glyph.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3) translateY(-2px)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 340, easing: 'ease-out' });
  const r = glyph.getBoundingClientRect();
  const plus = h('span', { class: 'added-plus', 'aria-hidden': 'true', style: { left: `${Math.round(r.right - 4)}px`, top: `${Math.round(r.top - 6)}px` } }, '+1');
  document.body.append(plus);
  plus.animate([{ opacity: 0, transform: 'translateY(4px) scale(0.8)' }, { opacity: 1, transform: 'translateY(-6px) scale(1)', offset: 0.3 }, { opacity: 0, transform: 'translateY(-14px) scale(1)' }],
    { duration: 620, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }).finished.then(() => plus.remove(), () => plus.remove());
}

/**
 * Fait filer l'affiche jusqu'à l'onglet, puis fait sauter son icône. Sans affiche visible :
 * seulement le saut de l'icône. Renvoie { done, cancel } : done = promesse tenue à la fin (jamais
 * d'erreur) ; cancel() retire l'affiche en vol (enregistrement échoué), sans faire sauter l'onglet.
 */
export function flyToTab(poster, to, origin = null) {
  const link = tabLink(to);
  if (!link) return { done: Promise.resolve(), cancel: () => {} };
  const from = posterNode(poster, origin);
  if (!from) { bumpTab(link); return { done: Promise.resolve(), cancel: () => {} }; }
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
  let cancelled = false;
  // trajet en courbe : l'horizontale avance régulièrement, la verticale accélère (arc, comme « ajout au panier »)
  x.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }], { duration: FLY_MS, easing: 'cubic-bezier(0.3, 0, 0.6, 1)', fill: 'forwards' });
  const flight = y.animate([
    { transform: 'translateY(0) scale(1)', opacity: 1 },
    { transform: `translateY(${dy * 0.25 - 24}px) scale(${(1 + scale) / 1.6})`, opacity: 1, offset: 0.35 },
    { transform: `translateY(${dy}px) scale(${scale})`, opacity: 0.35 },
  ], { duration: FLY_MS, easing: 'cubic-bezier(0.45, 0, 0.75, 0.6)', fill: 'forwards' });
  const done = flight.finished.then(() => {}, () => {}).finally(() => {
    meter.stop();
    x.remove();
    if (!cancelled) bumpTab(link);
  });
  return { done, cancel: () => { cancelled = true; x.remove(); } };
}

// ---------------------------------------------------------------------------
//  Tout ensemble
// ---------------------------------------------------------------------------
/** Le mode choisi joue-t-il la coche et l'affiche qui file ? (« Légère », sans effets allégés) */
const lightMode = () => addMode() === 'leger' && !liteMotion();

/**
 * Premier temps, AU TOUCHER (avant la réponse de la base) : coche + affiche qui file.
 *   from : bouton ou étoiles touchés ; poster : affiche à faire voler ; to : 'collection' | 'avoir' | null
 * Renvoie un « départ » à donner ensuite à playAdded / showSaved ({ started }) pour ne pas tout rejouer,
 * avec cancel() si l'enregistrement échoue (coche retirée, affiche en vol retirée). null en mode
 * « Bandeau seul », « Grand écran » ou effets allégés (rien n'est joué d'avance).
 */
export function startAdded({ from = null, poster = null, to = null } = {}) {
  if (!lightMode()) return null;
  const restore = from ? drawCheck(from) : () => {};
  const fly = to ? flyToTab(poster, to, from) : null;
  return { cancel: () => { restore(); fly?.cancel(); } };
}

/**
 * Retour d'un ajout, selon le réglage.
 *   label   : « Ajouté à ta collection », « Ajouté à À voir », « Note enregistrée »…
 *   title   : titre de l'œuvre ; rating : note (affichée en petit dans le bandeau)
 *   from    : bouton ou étoiles touchés (coche) ; poster : affiche à faire voler
 *   to      : 'collection' | 'avoir' | null (pas de vol : simple modification)
 *   onUndo  : annule l'ajout (bouton « Annuler » du bandeau)
 *   started : départ déjà joué au toucher (startAdded) : seulement le bandeau
 * Renvoie false si le mode « Grand écran » est choisi (la page affiche alors l'ancienne confirmation).
 */
export function playAdded({ label, title = '', rating = null, from = null, poster = null, to = null, onUndo = null, started = null, friends = null } = {}) {
  const mode = addMode();
  if (mode === 'grand') return false;
  if (!started && lightMode()) {
    if (from) drawCheck(from);
    if (to) flyToTab(poster, to, from);
  }
  showBar({ label, title, rating, onUndo, friends });
  return true;
}

/** Aperçu dans les Réglages : coche sur le bouton, affiche factice qui file, bandeau. */
export function previewAdded(button, sample) {
  if (addMode() === 'grand') return false;
  if (lightMode()) {
    drawCheck(button);
    flyToTab(sample, 'collection');
  }
  showBar({ label: 'Ajouté à ta collection', title: 'Aperçu', onUndo: () => Promise.resolve() });
  return true;
}
