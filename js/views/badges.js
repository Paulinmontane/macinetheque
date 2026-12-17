// ============================================================================
//  Badges : page « #/badges », animation de déblocage, carte « objectif de
//  l'année » (accueil et statistiques) et surveillance des nouveaux badges.
//
//  Les badges sont calculés par js/badges.js à partir des notes ; ceux qui
//  viennent d'être gagnés sont enregistrés dans la table user_badges (migration
//  V4). Sans la migration, la page fonctionne quand même (calcul seul).
// ============================================================================
import { h, svg, icon, formatDate, formatNumber, todayISO } from '../utils.js';
import { sb } from '../supabase.js';
import { state, subscribe } from '../store.js';
import { pageHeader } from '../ui/cards.js';
import { logo } from '../ui/logo.js';
import { computeBadges, goalProgress } from '../badges.js';
import { queueOverlay } from '../ui/celebrate.js';
import { goalsCard } from './goals.js';
import { startGoals } from '../goals.js';


// ---------------------------------------------------------------------------
//  Médaille d'un badge
// ---------------------------------------------------------------------------
export function medal(badge, { locked = false } = {}) {
  const isIcon = /^[a-z-]{4,}$/.test(badge.glyph);
  return h('span', { class: `medal${locked ? ' is-locked' : ''}`, 'aria-hidden': 'true' },
    isIcon ? icon(badge.glyph, 26) : h('span', { class: `medal__text${badge.glyph.length > 2 ? ' is-long' : ''}` }, badge.glyph));
}

// ---------------------------------------------------------------------------
//  Page « Badges »
// ---------------------------------------------------------------------------
export function renderBadges(root) {
  const stop = subscribe(() => { if (root.isConnected && location.hash.startsWith('#/badges')) draw(); }); // la page suit les nouveaux badges
  draw();
  return stop;

  function draw() {
  const all = computeBadges(state.items, state.ratings);
  // la date enregistrée (user_badges) fait foi ; à défaut, la date calculée
  const earned = all.filter((b) => b.earned || state.badges.has(b.id))
    .map((b) => ({ ...b, date: state.badges.get(b.id) || b.date }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const locked = all.filter((b) => !earned.some((e) => e.id === b.id));

  const earnedCard = (b) => h('li', { class: 'badge-card' },
    medal(b),
    h('div', { class: 'badge-card__body' },
      h('h3', { class: 'badge-card__name' }, b.name),
      h('p', { class: 'badge-card__text' }, b.text),
      h('p', { class: 'badge-card__date' }, b.date ? `Obtenu le ${formatDate(b.date)}` : 'Obtenu (date inconnue)')));

  const lockedCard = (b) => h('li', { class: 'badge-card is-locked' },
    medal(b, { locked: true }),
    h('div', { class: 'badge-card__body' },
      h('h3', { class: 'badge-card__name' }, b.name),
      h('p', { class: 'badge-card__text' }, b.text),
      h('div', { class: 'badge-card__progress' },
        h('span', { class: 'pbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': b.target, 'aria-valuenow': b.value, 'aria-label': `Progression : ${b.value} sur ${b.target}` },
          h('span', { class: 'pbar__fill', style: { width: `${Math.round((b.value / b.target) * 100)}%` } })),
        h('span', { class: 'badge-card__count' }, `${formatNumber(b.value)}/${formatNumber(b.target)}`))));

  const goal = goalCard({ link: false });
  root.replaceChildren(
    pageHeader('Badges', `${earned.length} sur ${all.length} obtenus`, ['#/reglages', 'Réglages']),
    ...(goal ? [goal] : []),
    ...(state.v4 ? [] : [h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Badges calculés, mais pas encore enregistrés.')),
      h('p', {}, 'Colle le fichier supabase/migration_v4.sql dans Supabase pour les garder (voir le README).'))]),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Obtenus'),
      earned.length
        ? h('ul', { class: 'badge-list' }, earned.map(earnedCard))
        : h('p', { class: 'muted panel__empty' }, 'Pas encore de badge : note ton premier film pour débloquer le premier.')),
    h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'À débloquer'),
      locked.length
        ? h('ul', { class: 'badge-list' }, locked.map(lockedCard))
        : h('p', { class: 'muted panel__empty' }, 'Tout est débloqué : bravo !')));
  }
}

// ---------------------------------------------------------------------------
//  Carte « objectif de l'année »
// ---------------------------------------------------------------------------
/**
 * Petite carte avec la barre de progression, ou null s'il n'y a pas d'objectif.
 *   link : ajoute un lien vers la page Badges
 */
export function goalCard({ link = true } = {}) {
  // V5 « social » : l'objectif de l'année devient un objectif comme les autres (page #/objectifs)
  if (state.social) return goalsCard();
  const goal = goalProgress(state.prefs, state.items, state.ratings, todayISO());
  if (!goal) return null;
  const film = (n) => `${formatNumber(n)} film${n > 1 ? 's' : ''}`;
  const status = goal.reached ? 'Objectif atteint, bravo !'
    : goal.onTrack ? `Tu es dans les temps : encore ${film(goal.remaining)}.`
      : `Encore ${film(goal.remaining)} : environ ${formatNumber(goal.perMonth, goal.perMonth % 1 ? 1 : 0)} par mois d’ici la fin de l’année.`;
  return h('section', { class: 'goal', 'aria-label': `Objectif ${goal.year}` },
    h('div', { class: 'goal__head' },
      h('h2', { class: 'goal__title' }, `Objectif ${goal.year}`),
      h('span', { class: 'goal__count' }, `${formatNumber(goal.done)} / ${formatNumber(goal.target)} films`)),
    h('span', { class: `pbar${goal.reached ? ' is-done' : ''}`, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': goal.target, 'aria-valuenow': Math.min(goal.done, goal.target), 'aria-label': `Objectif ${goal.year} : ${goal.done} films sur ${goal.target}` },
      h('span', { class: 'pbar__fill', style: { width: `${goal.percent}%` } })),
    h('p', { class: 'goal__status' }, status),
    ...(link ? [h('a', { class: 'goal__link', href: '#/badges' }, 'Mes badges', icon('chevron', 14))] : []));
}

// ---------------------------------------------------------------------------
//  Animation de déblocage (dans le style de js/ui/confirm.js)
// ---------------------------------------------------------------------------
const HOLD_MS = 2600;
let popup = null;

function closePopup(immediate = false) {
  if (!popup) return;
  const { node, timer, onKey, done } = popup;
  popup = null;
  done?.();
  clearTimeout(timer);
  document.removeEventListener('keydown', onKey);
  node.classList.remove('is-visible');
  if (immediate) node.remove(); else setTimeout(() => node.remove(), 250);
}

/**
 * Affiche « Badge débloqué » avec la médaille ; plusieurs badges d'un coup → la liste.
 * Renvoie une promesse tenue quand l'écran est refermé.
 */
export function showBadges(list) {
  if (!list.length) return Promise.resolve();
  closePopup(true);
  const [first, ...others] = list;
  const mark = svg('svg', { class: 'confirm__mark', viewBox: '0 0 52 52', 'aria-hidden': 'true' },
    svg('circle', { class: 'confirm__ring', cx: 26, cy: 26, r: 23 }),
    svg('path', { class: 'confirm__draw', d: 'M15 27l7.5 7.5L37.5 19' }));
  const node = h('div', { class: 'badge-pop', role: 'status', 'aria-live': 'assertive' },
    h('div', { class: 'badge-pop__box' },
      h('div', { class: 'confirm__logo' }, logo(22)),
      mark,
      h('p', { class: 'confirm__label' }, list.length > 1 ? 'Badges débloqués' : 'Badge débloqué'),
      h('div', { class: 'badge-pop__medal' }, medal(first)),
      h('p', { class: 'confirm__title' }, first.name),
      h('p', { class: 'confirm__detail' }, first.text),
      ...(others.length ? [h('p', { class: 'badge-pop__more' }, `et aussi : ${others.map((b) => b.name).join(', ')}`)] : [])));
  node.addEventListener('click', () => closePopup());
  document.body.append(node);
  const onKey = (event) => { if (event.key === 'Escape' || event.key === 'Enter') closePopup(); };
  document.addEventListener('keydown', onKey);
  let done;
  const closed = new Promise((resolve) => { done = () => setTimeout(resolve, 250); });
  popup = { node, onKey, done, timer: setTimeout(() => closePopup(), 250 + HOLD_MS) };
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
  return closed;
}


// ---------------------------------------------------------------------------
//  Surveillance : après chaque changement de données, y a-t-il un nouveau badge ?
// ---------------------------------------------------------------------------
let watching = false;
let running = false;
let again = false;
let firstCheck = true;

/**
 * Vérifie les badges ; enregistre les nouveaux dans user_badges.
 *   silent : n'affiche pas l'animation (premier passage après la connexion :
 *            on rattrape en silence les badges déjà mérités avant la V4).
 */
export async function checkBadges({ silent = false } = {}) {
  if (!state.loaded || !state.user || !state.v4) return [];
  if (running) { again = true; return []; }
  running = true;
  try {
    const today = todayISO();
    const fresh = computeBadges(state.items, state.ratings)
      .filter((b) => b.earned && !state.badges.has(b.id))
      .map((b) => ({ ...b, date: b.date || today }));
    if (!fresh.length) return [];
    // simple ajout : un badge déjà enregistré n'est jamais modifié
    const { error } = await sb.from('user_badges').upsert(
      fresh.map((b) => ({ user_id: state.user.id, badge: b.id, earned_at: b.date })),
      { onConflict: 'user_id,badge', ignoreDuplicates: true });
    if (error) { console.warn('[Badges] non enregistrés :', error.message); return []; }
    for (const b of fresh) state.badges.set(b.id, b.date);
    // après « Note enregistrée » et une éventuelle célébration (« Série terminée ! ») : jamais l'un sur l'autre
    if (!silent) queueOverlay(() => showBadges(fresh));
    return fresh;
  } finally {
    running = false;
    if (again) { again = false; checkBadges().catch(() => {}); }
  }
}

/** À appeler une fois les données chargées : rattrapage silencieux, puis écoute des changements. */
export function startBadges() {
  startGoals(); // objectifs personnalisés (V5) : suivi de la progression, « objectif atteint »
  firstCheck = true;
  checkBadges({ silent: true }).catch((error) => console.warn('[Badges]', error.message)).finally(() => { firstCheck = false; });
  if (watching) return;
  watching = true;
  subscribe(() => {
    if (firstCheck) return;
    checkBadges().catch((error) => console.warn('[Badges]', error.message));
  });
}
