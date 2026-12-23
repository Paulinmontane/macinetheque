// ============================================================================
//  Glisser une carte (V7, mission 2), comme dans les listes de l'iPhone :
//   - vers la gauche : retirer (suggestion refusée, œuvre retirée de « À voir ») ;
//   - vers la droite : garder pour plus tard (ajout à « À voir »).
//  La carte suit le doigt ; dessous, l'action apparaît. Passé le seuil, l'icône
//  grossit : lâcher valide (la carte s'en va), sinon elle revient à sa place.
//  Le défilement vertical reste prioritaire (touch-action: pan-y) et un geste
//  qui commence collé au bord de l'écran est laissé au « retour » de Safari.
// ============================================================================
import { h, icon, did } from '../utils.js';
import { spring, play, release, tracker, rubber, frameMeter, EASE_IN } from './motion.js';
import { showFailed } from './confirm.js';

const EDGE = 22; // px : bords de l'écran réservés au geste retour du système

/**
 * Rend une carte glissable. Renvoie l'enveloppe à mettre dans la page à la place de la carte.
 *   left / right : { label, iconName, run } — run() renvoie une promesse ; si elle échoue, la carte revient.
 */
export function swipeable(card, { left = null, right = null } = {}) {
  const sides = {
    left: left && h('div', { class: 'swipe__act swipe__act--left', 'aria-hidden': 'true' }, h('span', { class: 'swipe__icon' }, icon(left.iconName, 22)), h('span', { class: 'swipe__label' }, left.label)),
    right: right && h('div', { class: 'swipe__act swipe__act--right', 'aria-hidden': 'true' }, h('span', { class: 'swipe__icon' }, icon(right.iconName, 22)), h('span', { class: 'swipe__label' }, right.label)),
  };
  const wrap = h('div', { class: 'swipe' }, h('div', { class: 'swipe__under' }, ...(sides.right ? [sides.right] : []), ...(sides.left ? [sides.left] : [])), card);
  card.classList.add('swipe__card');
  let g = null;
  let frame = 0;
  let suppressClick = false;

  const paint = () => {
    frame = 0;
    if (!g) return;
    card.style.transform = `translate3d(${g.x}px,0,0)`;
    const side = g.x < 0 ? 'left' : 'right';
    wrap.classList.toggle('is-left', g.x < 0);
    wrap.classList.toggle('is-right', g.x > 0);
    const armed = Math.abs(g.x) >= g.threshold && !!(side === 'left' ? left : right);
    if (armed !== g.armed) { g.armed = armed; wrap.classList.toggle('is-armed', armed); }
  };

  card.addEventListener('pointerdown', (event) => {
    if (g || event.button > 0 || !event.isPrimary || wrap.classList.contains('is-busy')) return;
    if (event.pointerType === 'mouse') return; // à la souris : les boutons de la carte suffisent
    if (event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return;
    if (event.target.closest('input, textarea, select, .react__menu, [data-no-swipe]')) return;
    g = { id: event.pointerId, x0: event.clientX, y0: event.clientY, x: 0, active: false, armed: false, moves: tracker() };
    g.moves.add(event.clientX, event.clientY);
  });
  card.addEventListener('pointermove', (event) => {
    if (!g || event.pointerId !== g.id) return;
    const dx = event.clientX - g.x0;
    const dy = event.clientY - g.y0;
    g.moves.add(event.clientX, event.clientY);
    if (!g.active) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { g = null; return; } // c'est un défilement
      if (Math.abs(dx) < 10) return;
      g.active = true;
      g.width = card.getBoundingClientRect().width;
      g.threshold = Math.max(72, Math.min(140, g.width * 0.38));
      try { card.setPointerCapture(event.pointerId); } catch { /* rien */ }
      wrap.classList.add('is-swiping');
      g.meter = frameMeter('carte');
    }
    // côté sans action : la carte résiste ; au-delà de la largeur : résiste aussi
    const allowed = dx < 0 ? !!left : !!right;
    const raw = dx - Math.sign(dx) * 10;
    g.x = allowed ? Math.sign(raw) * rubber(Math.abs(raw), g.width * 0.75) : Math.sign(raw) * rubber(Math.abs(raw), 0.01) * 0.25;
    if (!frame) frame = requestAnimationFrame(paint);
  });
  const end = (event) => {
    if (!g || event.pointerId !== g.id) return;
    const current = g;
    g = null;
    if (!current.active) return;
    cancelAnimationFrame(frame);
    frame = 0;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
    const v = event.type === 'pointercancel' ? 0 : current.moves.velocity().x;
    const side = current.x < 0 ? 'left' : 'right';
    const action = side === 'left' ? left : right;
    const fling = Math.abs(v) > 0.6 && Math.sign(v) === Math.sign(current.x) && Math.abs(current.x) > 30;
    const commit = event.type !== 'pointercancel' && action && (Math.abs(current.x) >= current.threshold || fling);
    card.style.transform = '';
    if (!commit) {
      settle(current.x, 0, v).then(() => { current.meter?.stop(); reset(); });
      return;
    }
    const out = Math.sign(current.x) * (current.width + 60);
    wrap.classList.add('is-busy');
    play(card, [{ transform: `translate3d(${current.x}px,0,0)` }, { transform: `translate3d(${out}px,0,0)` }], { duration: 220, easing: EASE_IN }).then(async () => {
      current.meter?.stop();
      card.style.transform = `translate3d(${out}px,0,0)`;
      release(card);
      try {
        await action.run();
        did('carte-glissee');
      } catch {
        // échec (réseau…) : la carte revient, et on le dit (sinon le geste semble ignoré)
        settle(out, 0, 0).then(reset);
        showFailed();
      }
    });
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
  card.addEventListener('click', (event) => { if (suppressClick) { event.preventDefault(); event.stopPropagation(); } }, true);

  function settle(from, to, v) {
    const remaining = Math.abs(to - from);
    const s = spring({ response: 0.34, damping: 0.86, velocity: remaining > 1 ? (Math.abs(v) * 1000) / remaining : 0 });
    return play(card, [{ transform: `translate3d(${from}px,0,0)` }, { transform: `translate3d(${to}px,0,0)` }], s);
  }
  function reset() {
    release(card);
    card.style.transform = '';
    wrap.classList.remove('is-swiping', 'is-left', 'is-right', 'is-armed', 'is-busy');
  }
  return wrap;
}
