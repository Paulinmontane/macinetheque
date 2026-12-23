// ============================================================================
//  Écrans de célébration (V5) : « Film terminé ! », « Saison 2 terminée ! »,
//  « Série terminée ! », et la petite animation « Objectif atteint ».
//
//  Même esprit que la confirmation de note (js/ui/confirm.js) et que
//  l'animation des badges : un voile sur la page, au centre une grande
//  affiche, le temps passé dessus, le nombre d'épisodes et ma note moyenne.
//  Fermeture d'un appui n'importe où ou avec Échap. Couleurs : uniquement les
//  variables du thème (css/goals.css). Moins d'animations si le système le
//  demande (prefers-reduced-motion).
//
//  Ces écrans passent dans une FILE D'ATTENTE commune (queueOverlay) : ils
//  attendent que « Note enregistrée » ait disparu, puis s'affichent l'un après
//  l'autre (célébration → badges → objectif), jamais l'un sur l'autre.
//  Le moment où on les déclenche est décidé par js/store.js (jamais pendant
//  un import ni un changement de numérotation).
// ============================================================================
import { h, svg, formatNumber, formatTime } from '../utils.js';
import { vanish, liteMotion } from './motion.js';
import { state } from '../store.js';
import { workTotals } from '../stats/core.js';
import { seasonTitle, seasonsOfMeta, isYearly } from '../anime.js';
import { poster, typeLabel } from './cards.js';
import { addMode } from './added.js';

const FADE_MS = 250;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reduced = () => liteMotion();

// ---------------------------------------------------------------------------
//  File d'attente des grands écrans
// ---------------------------------------------------------------------------
let chain = Promise.resolve();

/**
 * Attend que l'écran « Note enregistrée » (js/ui/confirm.js) ait disparu, et (après la V7) que l'animation
 * d'ajout légère soit finie (affiche qui file, « +1 ») : un badge ou une célébration n'arrive jamais par-dessus.
 */
async function afterConfirm() {
  while (document.querySelector('.visit')) await wait(400); // premier lancement (V8) : rien par-dessus, les badges attendent la fin
  await wait(120); // l'écran de confirmation s'affiche juste après l'enregistrement : on lui laisse le temps d'arriver
  for (let i = 0; i < 60 && document.querySelector('.confirm, .added-fly, .added-plus'); i += 1) await wait(150);
}

/**
 * Ajoute un écran à la file. `show()` l'affiche et renvoie une promesse
 * tenue quand il est refermé. Renvoie une promesse tenue à ce moment-là.
 */
export function queueOverlay(show) {
  const run = chain.then(async () => {
    await afterConfirm();
    await show();
  }).catch((error) => console.warn('[Célébration]', error?.message));
  chain = run;
  return run;
}

/**
 * Affiche un voile plein écran et renvoie une promesse tenue à sa fermeture.
 *   hold : fermeture automatique après ce délai (ms), sinon on attend un appui
 */
function present(node, { hold = null, focus = null } = {}) {
  return new Promise((resolve) => {
    let timer = null;
    const shut = () => {
      if (!node.isConnected || node.classList.contains('is-closing')) return;
      node.classList.add('is-closing');
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      vanish(node).then(resolve);
    };
    const onKey = (event) => { if (event.key === 'Escape') shut(); };
    node.addEventListener('click', (event) => { if (!event.target.closest('a')) shut(); });
    node.querySelector('a')?.addEventListener('click', () => setTimeout(shut, 0));
    document.addEventListener('keydown', onKey);
    document.body.append(node);
    if (hold) timer = setTimeout(shut, FADE_MS + hold);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      node.classList.add('is-visible');
      (focus || node).focus({ preventScroll: true });
    }));
  });
}

/** Petites étincelles décoratives autour de l'affiche (aucune si moins d'animations). */
function sparks() {
  if (reduced()) return [];
  return [h('div', { class: 'celebrate__sparks', 'aria-hidden': 'true' },
    Array.from({ length: 12 }, (_, i) => h('span', { class: 'celebrate__spark', style: `--a:${i * 30}deg;--d:${(i % 3) * 0.08}s` })))];
}

// ---------------------------------------------------------------------------
//  « Film terminé ! », « Saison 2 terminée ! », « Série terminée ! »
// ---------------------------------------------------------------------------
/** Titre d'une saison terminée (« Saison 2 terminée ! », ou « Épisodes 9 à 52 terminés ! » pour un anime rangé par année). */
function seasonLabel(item, number) {
  const seasons = seasonsOfMeta(item.seasons_meta);
  const season = seasons.find((s) => s.number === number);
  if (season && isYearly(seasons)) {
    const text = seasonTitle(seasons, season).split(' · ')[0];
    return `${text} ${season.episodes.length > 1 ? 'terminés' : 'terminé'} !`;
  }
  return `Saison ${number} terminée !`;
}

/** « 4 » ou « 4,2 » */
const note = (value) => formatNumber(value, Number.isInteger(value) ? 0 : 1);

/**
 * Construit l'écran (sans l'afficher).
 *   kind   : 'film' | 'season' | 'series'
 *   season : numéro de la saison (kind = 'season')
 */
export function finishScreen(item, { kind, season = null, ratings = state.ratings } = {}) {
  const totals = workTotals(item, ratings, { season: kind === 'season' ? season : null });
  const label = kind === 'film' ? 'Film terminé !' : kind === 'season' ? seasonLabel(item, season) : 'Série terminée !';
  const what = kind === 'film' ? 'le film' : kind === 'season' ? 'la saison' : 'la série';
  const needsRating = totals.rating == null;

  const stats = [
    ...(totals.minutes ? [{ value: `${totals.estimated ? '≈ ' : ''}${formatTime(totals.minutes)}`, text: 'passées devant' }] : []),
    ...(kind !== 'film' && totals.episodes ? [{ value: formatNumber(totals.episodes), text: totals.episodes > 1 ? 'épisodes' : 'épisode' }] : []),
    ...(totals.rating != null ? [{ value: `${note(totals.rating)}★`, text: kind === 'season' ? 'ma note de la saison' : 'ma note' }] : []),
    ...(totals.rating == null && totals.average != null ? [{ value: `${note(totals.average)}★`, text: 'ma note moyenne' }] : []),
  ];
  const rate = h('a', { class: 'btn btn--primary', href: `#/oeuvre/${item.source}/${encodeURIComponent(item.source_id)}?noter` }, `Noter ${what}`);
  const close = h('button', { class: 'btn', type: 'button' }, 'Fermer');
  const node = h('div', { class: `celebrate celebrate--${kind}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': `${label} ${item.title}`, tabindex: '-1' },
    h('div', { class: 'celebrate__box' },
      h('div', { class: 'celebrate__art' },
        ...sparks(),
        h('div', { class: 'celebrate__poster' }, poster(item, { size: 'full', lazy: false }))),
      h('p', { class: 'celebrate__kicker' }, typeLabel(item)),
      h('h2', { class: 'celebrate__label' }, label),
      h('p', { class: 'celebrate__title' }, item.title),
      ...(stats.length ? [h('ul', { class: 'celebrate__stats' }, stats.map((s, i) =>
        h('li', { class: 'celebrate__stat', style: `--i:${i}` }, h('strong', {}, s.value), h('span', {}, s.text))))] : []),
      h('div', { class: 'celebrate__actions' }, ...(needsRating ? [rate] : []), close)));
  // le lien « Noter » change de page ; s'il s'agit déjà de cette adresse, on redemande la page
  rate.addEventListener('click', (event) => {
    if (location.hash === rate.getAttribute('href')) { event.preventDefault(); window.dispatchEvent(new HashChangeEvent('hashchange')); }
  });
  return { node, focus: needsRating ? rate : close };
}

/**
 * Appelée par js/store.js après une écriture : choisit l'écran à montrer.
 *   t : résultat de finishTransitions (js/stats/core.js)
 */
export function celebrateFinish(item, t) {
  let kind = null;
  let season = null;
  // V7 (mission 6) : un film vu se fête désormais par l'animation d'ajout légère (coche, affiche qui file,
  // bandeau) : le grand écran « Film terminé ! » ne revient qu'avec le réglage « Grand écran ».
  // Les fins de saison et de série, plus rares, gardent leur écran.
  if (t.film) kind = addMode() === 'grand' ? 'film' : null;
  else if (t.series) kind = 'series';
  else if (t.seasons.length) { kind = 'season'; season = t.seasons.at(-1); }
  if (!kind) return null;
  return queueOverlay(() => {
    // l'œuvre telle qu'elle est en mémoire au moment d'afficher (note ajoutée entre-temps…)
    const fresh = state.items.get(item.id) || item;
    const { node, focus } = finishScreen(fresh, { kind, season });
    return present(node, { focus });
  });
}

// ---------------------------------------------------------------------------
//  Petite animation « Objectif atteint »
// ---------------------------------------------------------------------------
/**
 * Anneau qui se remplit, « Objectif atteint ! », le nom de l'objectif et la
 * série en cours. Se ferme seul (ou d'un appui).
 *   title  : « 3 films par semaine »     detail : « 5 semaines d'affilée »
 */
export function celebrateGoal({ title, detail = '' }) {
  return queueOverlay(() => {
    // (anneau en deux moitiés qui tournent, coche derrière une fenêtre qui glisse : voir css/goals.css)
    const draw = (shape) => svg('svg', { viewBox: '0 0 52 52' }, shape);
    const half = (n, d) => h('div', { class: `goal-pop__half goal-pop__half--${n}` }, h('div', { class: 'goal-pop__arc' }, draw(svg('path', { d }))));
    const ring = h('div', { class: 'goal-pop__ring', 'aria-hidden': 'true' },
      draw(svg('circle', { class: 'goal-pop__track', cx: 26, cy: 26, r: 22 })),
      half(1, 'M26 4a22 22 0 0 1 0 44'), half(2, 'M26 48a22 22 0 0 1 0-44'),
      h('div', { class: 'goal-pop__wipe' }, h('div', { class: 'goal-pop__wipe-in' }, draw(svg('path', { d: 'M17 27l6 6 12-13' })))));
    const node = h('div', { class: 'goal-pop', role: 'status', 'aria-live': 'assertive', tabindex: '-1' },
      h('div', { class: 'goal-pop__box' },
        ...sparks(),
        ring,
        h('p', { class: 'goal-pop__label' }, 'Objectif atteint !'),
        h('p', { class: 'goal-pop__title' }, title),
        ...(detail ? [h('p', { class: 'goal-pop__detail' }, detail)] : [])));
    return present(node, { hold: 2800 });
  });
}
