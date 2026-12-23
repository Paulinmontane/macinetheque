// ============================================================================
//  Étoiles de notation (de 0,5 à 5, par demi-étoiles : règles dans js/rating.js).
//  Sans la migration V7 (state.v7 faux), seules les étoiles entières sont proposées.
// ============================================================================
import { h, svg, did } from '../utils.js';
import { state } from '../store.js';
import { RATING_MIN, RATING_MAX, RATING_STEP, formatRating, ratingFromFraction, splitRating } from '../rating.js';
import { prefersReducedMotion } from './motion.js';

export const STAR_PATH = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z';

const shape = (extra = '') => svg('svg', { viewBox: '0 0 24 24', class: `star__shape${extra}`, 'aria-hidden': 'true' }, svg('path', { d: STAR_PATH }));

/** Une étoile : la forme de base + (cachée tant qu'il n'y a pas « is-half ») la moitié gauche colorée. */
function star() {
  return [shape(), shape(' star__shape--half')];
}

/**
 * Étoiles cliquables.
 *   value    : note actuelle (0,5 à 5) ou null
 *   onChange : appelée avec la nouvelle note quand on clique
 *   label    : texte lu par les lecteurs d'écran (« Note du film »…)
 *   halves   : demi-étoiles autorisées (par défaut : si la migration V7 est collée)
 * Appuyer sur la moitié gauche d'une étoile donne une demi-étoile, sur la moitié droite l'étoile entière.
 * Clavier : flèches gauche/droite pour changer la note (de 0,5 en 0,5).
 */
export function starInput({ value = null, onChange, label = 'Note', size = 'md', halves = state.v7 } = {}) {
  let current = value;
  const step = halves ? RATING_STEP : 1;
  const min = halves ? RATING_MIN : 1;
  const group = h('div', { class: `stars stars--input stars--${size}`, role: 'radiogroup', 'aria-label': label });

  const buttons = [1, 2, 3, 4, 5].map((n) => {
    const button = h('button', {
      type: 'button', class: 'star', role: 'radio', 'aria-label': `${n} étoile${n > 1 ? 's' : ''} sur 5`,
      onClick: (event) => { if (!dragged) choose(pointed(event, n, button)); },
      onMousemove: (event) => paint(pointed(event, n, button), true),
      onFocus: () => paint(current ?? min, true),
      onBlur: () => paint(current, false),
    }, star());
    return button;
  });

  /** Note visée par un clic ou un survol (au clavier, event.detail vaut 0 : étoile entière). */
  function pointed(event, n, button) {
    if (!halves || !event.clientX) return n;
    const rect = button.getBoundingClientRect();
    return ratingFromFraction(n, (event.clientX - rect.left) / (rect.width || 1), true);
  }

  function paint(level, preview) {
    const { full, half } = splitRating(level);
    buttons.forEach((button, index) => {
      button.classList.toggle('is-on', index < full);
      button.classList.toggle('is-half', half && index === full);
      // le bouton qui porte la note (ou le premier) est celui où la tabulation arrive
      const target = Math.max(1, Math.ceil(current || 1));
      button.setAttribute('aria-checked', String(current != null && index + 1 === Math.ceil(current)));
      button.tabIndex = index + 1 === target ? 0 : -1;
    });
    group.classList.toggle('is-preview', !!preview);
  }

  function choose(note) {
    current = note;
    paint(note, false);
    // petite animation de confirmation sur l'étoile choisie. Après la V7 : en Web Animations (images clés
    // explicites, courbe de Bézier) au lieu d'une classe CSS relancée par un recalcul forcé de la page
    // (offsetWidth) : la carte graphique la joue seule, iPhone compris. (« is-pop » reste comme repère.)
    // « Réduire les animations » du téléphone : pas de rebond (comme l'ancienne animation CSS, coupée par la règle CSS).
    const chosen = buttons[Math.ceil(note) - 1];
    chosen.classList.add('is-pop');
    if (!prefersReducedMotion()) chosen.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
    onChange?.(note);
  }

  group.addEventListener('mouseleave', () => paint(current, false));

  // V7 : glisser le doigt sur les étoiles pour choisir la note (aperçu en direct, enregistrée au lâcher).
  // Le défilement vertical de la page reste possible (touch-action: pan-y dans css/gestures.css).
  let drag = null;
  let dragged = false; // le « clic » qui suit un glissement ne compte pas une seconde fois
  /** Note sous le doigt (abscisse x) : avant la 1re étoile = minimum, après la 5e = 5. */
  function noteAt(x) {
    for (let i = 0; i < buttons.length; i += 1) {
      const rect = buttons[i].getBoundingClientRect();
      const next = buttons[i + 1]?.getBoundingClientRect();
      const limit = next ? (rect.right + next.left) / 2 : Infinity;
      if (x < limit) {
        const fraction = Math.min(1, Math.max(0, (x - rect.left) / (rect.width || 1)));
        return Math.max(min, ratingFromFraction(i + 1, fraction, halves));
      }
    }
    return RATING_MAX;
  }
  group.addEventListener('pointerdown', (event) => {
    if (event.button > 0 || !event.isPrimary) return;
    drag = { id: event.pointerId, x0: event.clientX, y0: event.clientY, active: false, note: null };
  });
  group.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!drag.active) {
      const dx = Math.abs(event.clientX - drag.x0);
      const dy = Math.abs(event.clientY - drag.y0);
      if (dy > 10 && dy > dx) { drag = null; return; }
      if (dx < 6) return;
      drag.active = true;
      try { group.setPointerCapture(event.pointerId); } catch { /* rien */ }
      group.classList.add('is-dragging');
    }
    const note = noteAt(event.clientX);
    if (note !== drag.note) { drag.note = note; paint(note, true); }
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const done = drag;
    drag = null;
    group.classList.remove('is-dragging');
    if (!done.active) return;
    if (event.type === 'pointercancel' || done.note == null) { paint(current, false); return; }
    dragged = true;
    setTimeout(() => { dragged = false; }, 400);
    choose(done.note);
    did('etoiles-glissees');
  };
  group.addEventListener('pointerup', endDrag);
  group.addEventListener('pointercancel', endDrag);
  group.addEventListener('keydown', (event) => {
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = Math.min(RATING_MAX, Math.max(min, (current || 0) + direction * step));
    choose(next);
    buttons[Math.ceil(next) - 1].focus();
  });

  group.append(...buttons);
  paint(current, false);
  /** Permet de mettre la note à jour depuis l'extérieur. */
  group.setValue = (v) => { current = v; paint(v, false); };
  return group;
}

/** Étoiles en simple affichage (non cliquables) : 3,5 = trois étoiles et une moitié. */
export function starDisplay(value, size = 'sm') {
  const { full, half } = splitRating(value);
  const note = Number(value) || 0;
  return h('span', { class: `stars stars--${size}`, role: 'img', 'aria-label': `${formatRating(note)} sur 5` },
    [1, 2, 3, 4, 5].map((n) => h('span', { class: `star${n <= full ? ' is-on' : n === full + 1 && half ? ' is-half' : ''}` }, star())));
}
