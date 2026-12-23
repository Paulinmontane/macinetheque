// ============================================================================
//  Tirer pour actualiser : tout en haut de la page, tirer l'écran vers le bas
//  avec le doigt fait apparaître la caméra du logo ; ses bobines tournent.
//  Au-delà de 70 px, relâcher actualise les données (sans recharger la page,
//  sans perdre la position ni les filtres). Indispensable sur l'iPhone quand
//  le site est installé sur l'écran d'accueil : iOS n'y propose pas ce geste.
//
//  Ne se déclenche jamais : si la page n'est pas tout en haut, dans un
//  carrousel horizontal, dans un récap plein écran ou une fenêtre ouverte,
//  pendant une saisie, ou si le geste est surtout horizontal.
// ============================================================================
import { h } from '../utils.js';
import { logo } from './logo.js';
import { refreshNow, busy } from '../live.js';

const THRESHOLD = 70; // px (après résistance) pour déclencher
const MAX = 110; // px : on ne tire pas plus loin
// zones où le geste appartient à autre chose (défilement horizontal, saisie…)
const IGNORE = 'input, textarea, select, [contenteditable="true"], .modal, .story, .visit, .quickrate, [data-no-pull], .chart, .ctx, .stars--input';

export function startPullToRefresh() {
  if (!('ontouchstart' in window) || document.querySelector('.pull')) return;
  const icon = logo(30);
  const indicator = h('div', { class: 'pull', 'aria-hidden': 'true' }, h('div', { class: 'pull__bubble' }, icon));
  document.body.append(indicator);

  let startX = 0;
  let startY = 0;
  let distance = 0;
  let tracking = false;
  let pulling = false;
  let refreshing = false;

  const place = (value, { animate = false } = {}) => {
    indicator.classList.toggle('is-animating', animate);
    indicator.style.setProperty('--pull', `${value}px`);
    indicator.style.setProperty('--turn', `${value * 4}deg`); // les bobines tournent en tirant
    indicator.classList.toggle('is-ready', value >= THRESHOLD);
    indicator.classList.toggle('is-visible', value > 4 || refreshing);
  };

  document.addEventListener('touchstart', (event) => {
    if (refreshing || event.touches.length !== 1 || window.scrollY > 0 || busy()) { tracking = false; return; }
    if (event.target.closest?.(IGNORE)) { tracking = false; return; }
    // V7 : sur une fiche, tirer vers le bas la referme (js/ui/transitions.js) : pas d'actualisation
    if (document.documentElement.classList.contains('page-fiche')) { tracking = false; return; }
    tracking = true;
    pulling = false;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    distance = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!tracking) return;
    const dx = event.touches[0].clientX - startX;
    const dy = event.touches[0].clientY - startY;
    if (!pulling) {
      // V7 : doigt qui descend tout en haut : pas de rebond du navigateur pendant qu'on décide
      if (dy >= 2 && Math.abs(dx) < dy && event.cancelable) event.preventDefault();
      // on décide au premier vrai mouvement : vers le bas et surtout vertical
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (dy <= 0 || Math.abs(dx) > dy || window.scrollY > 0) { tracking = false; return; }
      pulling = true;
    }
    // effet élastique : plus on tire, plus ça résiste
    distance = Math.min(MAX, dy * 0.55 - Math.max(0, dy - 160) * 0.2);
    if (event.cancelable) event.preventDefault(); // pas de rebond du navigateur pendant le geste
    place(distance);
  }, { passive: false });

  const end = async () => {
    if (!tracking) return;
    tracking = false;
    if (!pulling) return;
    pulling = false;
    if (distance < THRESHOLD) { place(0, { animate: true }); return; }
    refreshing = true;
    indicator.classList.add('is-refreshing');
    place(THRESHOLD * 0.8, { animate: true });
    try { await refreshNow({ source: 'pull' }); } finally {
      refreshing = false;
      indicator.classList.remove('is-refreshing');
      place(0, { animate: true });
    }
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
}
