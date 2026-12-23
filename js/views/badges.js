// ============================================================================
//  Badges : page « #/badges », animation de déblocage, carte « objectif de
//  l'année » (accueil et statistiques) et surveillance des nouveaux badges.
//
//  Les badges (16, à niveaux I-II-III depuis la V7) sont calculés par js/badges.js
//  à partir des notes, des amis et des listes partagées ; chaque niveau gagné est
//  enregistré dans la table user_badges (migration V4). Sans la migration, la page
//  fonctionne quand même (calcul seul).
// ============================================================================
import { h, svg, icon, formatDate, formatNumber, todayISO } from '../utils.js';
import { sb } from '../supabase.js';
import { state, subscribe } from '../store.js';
import { pageHeader } from '../ui/cards.js';
import { logo } from '../ui/logo.js';
import { computeBadges, earnedLevels, levelName, goalProgress } from '../badges.js';
import { queueOverlay } from '../ui/celebrate.js';
import { mark as bigMark } from '../ui/confirm.js';
import { goalsCard } from './goals.js';
import { startGoals } from '../goals.js';


// ---------------------------------------------------------------------------
//  Médaille d'un badge : une forme fine (8 formes, une par badge à tour de rôle)
//  et le niveau en chiffres romains. Pas obtenu : trait en pointillés, gris.
// ---------------------------------------------------------------------------
const SHAPES = [
  () => [svg('circle', { class: 'glyph__s', cx: 24, cy: 24, r: 16 })],
  () => [svg('rect', { class: 'glyph__s', x: 9, y: 9, width: 30, height: 30, rx: 4 })],
  () => [svg('path', { class: 'glyph__s', d: 'M24 7 L41 38 H7 Z' })],
  () => [svg('path', { class: 'glyph__s', d: 'M24 6 L42 24 L24 42 L6 24 Z' })],
  () => [svg('circle', { class: 'glyph__s', cx: 24, cy: 24, r: 17 }), svg('circle', { class: 'glyph__s glyph__s--in', cx: 24, cy: 24, r: 12 })],
  () => [svg('path', { class: 'glyph__s glyph__s--in', d: 'M24 6 V12 M24 36 V42 M6 24 H12 M36 24 H42' }), svg('circle', { class: 'glyph__s', cx: 24, cy: 24, r: 15 })],
  () => [svg('path', { class: 'glyph__s', d: 'M8 40 H40 M12 40 V30 M20 40 V20 M28 40 V25 M36 40 V12' })],
  () => [svg('path', { class: 'glyph__s', d: 'M7 36 A17 17 0 0 1 41 36' }), svg('path', { class: 'glyph__s glyph__s--in', d: 'M7 40 H41' })],
];
const ROMAN = ['', 'I', 'II', 'III'];

/** Médaille : `badge.glyph` (forme) et `badge.level` (niveau obtenu, 0 = aucun). */
export function medal(badge, { locked = false } = {}) {
  const shape = SHAPES[Number(badge.glyph) % SHAPES.length] || SHAPES[0];
  const level = locked ? 0 : Number(badge.level) || 0;
  const multi = (badge.levels?.length || 1) > 1;
  return svg('svg', { class: `medal medal--glyph${locked ? ' is-locked' : ''}`, viewBox: '0 0 48 48', 'aria-hidden': 'true' },
    ...shape(),
    ...(level && multi ? [svg('text', { class: 'glyph__lv', x: 24, y: badge.glyph === 2 ? 33 : badge.glyph === 6 ? 10 : 28.5, 'text-anchor': 'middle' }, ROMAN[level])] : []));
}

// ---------------------------------------------------------------------------
//  Ce qui ne se lit pas dans les notes : nombre d'amis, listes partagées
//  (chargés en arrière-plan ; null tant qu'on ne sait pas)
// ---------------------------------------------------------------------------
const social = { friends: null, sharedLists: null };
async function loadSocial() {
  if (!state.v4 || !state.user) return;
  const [friends, lists] = await Promise.all([
    import('../friends.js').then((m) => m.loadFriendships()).then((r) => (r.friends || []).length).catch(() => null),
    import('../lists.js').then((m) => m.countSharedLists()).catch(() => null),
  ]);
  if (friends != null) social.friends = friends;
  if (lists != null) social.sharedLists = lists;
}
/** Tout ce que computeBadges doit savoir en plus des notes. */
export const badgeExtra = () => ({ friends: social.friends, sharedLists: social.sharedLists, goals: state.goals || [], today: todayISO(), rev: state.rev });
let calcules = { cle: [], badges: null };
/** Mes badges, recalculés seulement si une note, un objectif, un ami ou le jour a changé (plusieurs écrans les demandent). */
function allBadges() {
  const extra = badgeExtra();
  const cle = [state.items, state.ratings, extra.rev, extra.friends, extra.sharedLists, state.goals, extra.today];
  if (!calcules.badges || cle.some((valeur, i) => valeur !== calcules.cle[i])) calcules = { cle, badges: computeBadges(state.items, state.ratings, extra) };
  return calcules.badges;
}
/** Badges obtenus et badges possibles (carte « Badges » en haut des Statistiques). */
export function badgeCount() {
  const all = allBadges();
  return { got: all.filter((badge) => badge.level > 0).length, all: all.length };
}

// ---------------------------------------------------------------------------
//  Page « Badges »
// ---------------------------------------------------------------------------
const plural = (n, [one, many]) => (n > 1 ? many : one);

export function renderBadges(root) {
  const stop = subscribe(() => { if (root.isConnected && location.hash.startsWith('#/badges')) draw(); }); // la page suit les nouveaux badges
  draw();
  loadSocial().then(() => { if (root.isConnected) draw(); }).catch(() => {});
  return stop;

  function draw() {
    const all = allBadges();
    const got = all.filter((b) => b.level > 0);
    const levelsLine = (b) => {
      const parts = [b.levels.length > 1 ? `Niveaux : ${b.levels.map((n) => formatNumber(n)).join(' · ')}` : 'Un seul niveau'];
      if (b.level) parts.push(b.levels.length > 1 ? `niveau ${ROMAN[b.level]} obtenu` : 'obtenu');
      const date = b.dates[b.level - 1];
      if (b.level && date) parts.push(`le ${formatDate(date)}`);
      return parts.join(' · ');
    };
    const row = (b) => {
      const goal = b.next;
      return h('li', { class: `bdrow${b.level ? '' : ' is-locked'}`, dataset: { badge: b.id } },
        medal(b, { locked: !b.level }),
        h('div', { class: 'bdrow__body' },
          h('h3', { class: 'bdrow__name' }, b.level ? levelName(b, b.level) : b.name),
          h('p', { class: 'bdrow__text' }, b.text),
          h('p', { class: 'bdrow__lv' }, levelsLine(b)),
          ...(goal ? [h('div', { class: 'bdrow__progress' },
            h('span', { class: 'pbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': goal, 'aria-valuenow': Math.min(b.value, goal), 'aria-label': `${b.name} : ${b.value} sur ${goal}` },
              h('span', { class: 'pbar__fill', style: { width: `${Math.min(100, Math.round((b.value / goal) * 100))}%` } })),
            h('span', { class: 'bdrow__count' }, `${formatNumber(Math.min(b.value, goal))}/${formatNumber(goal)} ${plural(goal, b.unit)}`))] : [])));
    };
    const goal = goalCard({ link: false });
    root.replaceChildren(
      pageHeader('Badges', `${got.length} sur ${all.length} obtenus`, ['#/reglages', 'Réglages']),
      ...(goal ? [goal] : []),
      ...(state.v4 ? [] : [h('div', { class: 'banner' },
        h('p', {}, h('strong', {}, 'Badges calculés, mais pas encore enregistrés.')),
        h('p', {}, 'Colle le fichier supabase/migration_v4.sql dans Supabase pour les garder (voir le README).'))]),
      h('section', { class: 'panel bdprof' },
        h('h2', { class: 'panel__title' }, 'Aperçu sur ton profil'),
        got.length ? h('div', { class: 'bdprof__row' }, got.map((b) => h('span', { class: 'bdprof__item', title: levelName(b, b.level) }, medal(b))))
          : h('p', { class: 'muted' }, 'Pas encore de badge : note ta première œuvre pour obtenir le premier.'),
        h('p', { class: 'muted bdprof__note' }, 'Seuls les badges obtenus apparaissent. Chaque badge a 1 à 3 niveaux (I, II, III).')),
      h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, 'Tous les badges'),
        h('ul', { class: 'bdlist' }, all.map(row))));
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
  const goal = goalProgress(state.prefs, state.items, state.ratings, todayISO(), state.rev);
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
  const mark = bigMark('ok'); // coche qui se dessine (carte graphique, js/ui/confirm.js)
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
 * Vérifie les badges ; enregistre les nouveaux niveaux dans user_badges (« collectionneur-2 »).
 *   silent : n'affiche pas l'animation (premier passage après la connexion :
 *            on rattrape en silence les badges déjà mérités).
 */
export async function checkBadges({ silent = false } = {}) {
  if (!state.loaded || !state.user || !state.v4) return [];
  if (running) { again = true; return []; }
  running = true;
  try {
    const today = todayISO();
    const fresh = earnedLevels(allBadges())
      .filter((b) => !state.badges.has(b.key))
      .map((b) => ({ ...b, date: b.date || today }));
    if (!fresh.length) return [];
    // simple ajout : un badge déjà enregistré n'est jamais modifié
    const { error } = await sb.from('user_badges').upsert(
      fresh.map((b) => ({ user_id: state.user.id, badge: b.key, earned_at: b.date })),
      { onConflict: 'user_id,badge', ignoreDuplicates: true });
    if (error) { console.warn('[Badges] non enregistrés :', error.message); return []; }
    for (const b of fresh) state.badges.set(b.key, b.date);
    // après « Note enregistrée » et une éventuelle célébration (« Série terminée ! ») : jamais l'un sur l'autre
    // (seulement le plus haut niveau gagné de chaque badge)
    const shown = fresh.filter((b) => !fresh.some((o) => o.id === b.id && o.level > b.level));
    if (!silent) queueOverlay(() => showBadges(shown));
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
  // amis et listes partagées d'abord (4 s au plus), pour que le rattrapage silencieux les compte aussi
  Promise.race([loadSocial(), new Promise((resolve) => setTimeout(resolve, 4000))])
    .then(() => checkBadges({ silent: true }))
    .catch((error) => console.warn('[Badges]', error.message)).finally(() => { firstCheck = false; });
  if (watching) return;
  watching = true;
  subscribe(() => {
    if (firstCheck) return;
    checkBadges().catch((error) => console.warn('[Badges]', error.message));
  });
  // nouvel ami, liste partagée : on recompte puis on vérifie
  const recount = () => { if (!firstCheck) loadSocial().then(() => checkBadges()).catch(() => {}); };
  window.addEventListener('mc:friends', recount);
  window.addEventListener('mc:lists', recount);
}
