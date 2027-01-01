// ============================================================================
//  « À reprendre » (accueil) : pour chaque série commencée, le prochain
//  épisode à regarder, avec un appui pour le marquer « vu » en un geste.
//
//   - prochain épisode = le premier épisode non vu APRÈS le dernier épisode vu ;
//   - séries non touchées depuis plus de 3 mois → section repliée « En pause » ;
//   - « Abandonner » (migration V4) : la série quitte la rangée, et reste
//     retrouvable avec « Voir les séries abandonnées » ;
//   - les épisodes viennent de items.seasons_meta (déjà enregistré) ; les titres
//     arrivent ensuite, série par série, depuis TVMaze (mis en cache pendant la visite).
//   Si TVMaze est en panne, la carte s'affiche quand même (sans le titre de l'épisode).
// ============================================================================
import { h, icon, toast, todayISO, shiftDate, formatDuration, isAbort } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, saveRating, updateItem } from '../store.js';
import { loadSeries, matchesSaved } from '../catalog.js';
import { episodeCode, seasonsOfMeta } from '../anime.js';
import { poster, itemUrl } from '../ui/cards.js';
import { seriesProgress, compareEpisodes } from '../stats/core.js';
import { starInput } from '../ui/stars.js';
import { datePicker } from '../ui/datepicker.js';
import { showSaved, showFailed, levelLabel } from '../ui/confirm.js';

const PAUSE_DAYS = 92; // « plus de 3 mois sans y toucher »
const shows = new Map(); // id de l'œuvre → série TVMaze complète (cache de la visite)
const failed = new Set(); // séries dont TVMaze n'a pas répondu (on n'insiste pas)

/** « S02E06 », ou « Ép. 1000 » pour les longues séries rangées par année (One Piece). */
const codeOf = (item, ep) => episodeCode(seasonsOfMeta(item.seasons_meta), ep.season, ep.episode);

/** Tous les épisodes d'une série (ordre saison/épisode), ou null si on ne les connaît pas encore. */
function episodesOf(item) {
  let show = shows.get(item.id);
  if (show && !matchesSaved(show, item)) { shows.delete(item.id); show = null; } // numérotation changée entre-temps : à recharger
  if (show) {
    return show.seasons.flatMap((s) => s.episodes.map((ep) => (
      { season: s.number, episode: ep.number, title: ep.title, runtime: ep.runtime, airdate: ep.airdate })));
  }
  const meta = item.seasons_meta; // {"1": [[1, 58], [2, 48]]} : numéros et durées
  if (!meta || typeof meta !== 'object') return null;
  return Object.entries(meta)
    .flatMap(([season, list]) => (Array.isArray(list) ? list : []).map(([episode, runtime]) => (
      { season: Number(season), episode: Number(episode), title: null, runtime: runtime || null, airdate: null })))
    .sort(compareEpisodes);
}

/**
 * Séries commencées : [{ item, next, touched }]
 *   next    : prochain épisode, ou 'chargement' (épisodes pas encore connus) ;
 *   touched : date du dernier visionnage (AAAA-MM-JJ).
 * Les séries terminées (aucun épisode après le dernier vu) n'y figurent pas.
 * Le calcul du prochain épisode est celui de js/stats/core.js (seriesProgress),
 * le même que le bandeau « Tu as vu S04E04 ? » de la fiche.
 */
function startedSeries() {
  const byItem = new Map();
  for (const row of state.ratings) {
    if (row.season == null || row.season === 0) continue; // épisodes et saisons (pas les spéciaux)
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
  }
  const today = todayISO();
  const list = [];
  for (const [itemId, rows] of byItem) {
    const item = state.items.get(itemId);
    if (!item || item.type !== 'serie' || item.source !== 'tvmaze') continue;
    const dates = rows.map((row) => row.watched_on || (row.created_at || '').slice(0, 10)).filter(Boolean).sort();
    const touched = dates[dates.length - 1] || today;
    const episodes = episodesOf(item);
    let next = 'chargement';
    // pas d'épisode futur : on ne propose que ce qui est déjà sorti
    if (episodes) next = seriesProgress(episodes, rows, today).next;
    else if (failed.has(item.id)) next = null; // épisodes introuvables : on ne propose rien
    if (next) list.push({ item, next, touched });
  }
  return list.sort((a, b) => (a.touched < b.touched ? 1 : a.touched > b.touched ? -1 : 0));
}

/**
 * (V6 bonus, « La suite de ce que tu regardes ») Mes séries en cours, actives (touchées depuis moins
 * de 3 mois, pas abandonnées), dont le prochain épisode est connu et déjà sorti :
 * [{ item, next, code: « S02E06 », newSeason: vrai si c'est le 1er épisode d'une nouvelle saison }].
 */
export function upNext() {
  const cutoff = shiftDate(todayISO(), -PAUSE_DAYS);
  return startedSeries()
    .filter((entry) => entry.item.status !== 'abandoned' && entry.touched >= cutoff && entry.next && typeof entry.next === 'object'
      && entry.next.airdate) // date de diffusion connue (épisodes lus chez TVMaze) : sans elle, on ne sait pas si l'épisode est déjà sorti
    .map((entry) => ({ item: entry.item, next: entry.next, code: codeOf(entry.item, entry.next), newSeason: entry.next.episode === 1 && entry.next.season > 1 }));
}

/** Séries abandonnées (même celles dont on ne connaît pas le prochain épisode). */
const abandonedItems = () => [...state.items.values()].filter((item) => item.type === 'serie' && item.status === 'abandoned');

// ---------------------------------------------------------------------------
//  Rangée
// ---------------------------------------------------------------------------

/**
 * La rangée « À reprendre » (un élément à insérer), ou null s'il n'y a rien à
 * afficher — dans ce cas, ne rien insérer.
 */
export function resumeRow() {
  if (!state.loaded) return null;
  if (!startedSeries().length && !abandonedItems().length) return null;

  const root = h('section', { class: 'resume', 'aria-label': 'À reprendre' });
  let pauseOpen = false;
  let showAbandoned = false;

  /** (Re)dessine toute la rangée à partir des données en mémoire. */
  function draw() {
    const cutoff = shiftDate(todayISO(), -PAUSE_DAYS);
    const all = startedSeries().filter((entry) => entry.item.status !== 'abandoned');
    const active = all.filter((entry) => entry.touched >= cutoff);
    const paused = all.filter((entry) => entry.touched < cutoff);
    const abandoned = abandonedItems();
    root.hidden = !active.length && !paused.length && !abandoned.length;

    const pauseBox = h('details', { class: 'resume__pause', open: pauseOpen },
      h('summary', {}, `En pause (${paused.length})`, h('span', { class: 'resume__hint' }, 'pas touchées depuis plus de 3 mois')),
      h('div', { class: 'resume__row' }, paused.map(cardFor)));
    pauseBox.addEventListener('toggle', () => { pauseOpen = pauseBox.open; });

    const abandonedBox = h('div', { class: 'resume__abandoned' },
      h('ul', { class: 'resume__lost' }, abandoned.map((item) => h('li', { class: 'resume__lost-item' },
        h('a', { class: 'resume__lost-title', href: itemUrl(item) }, item.title),
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => restore(item) }, 'Reprendre')))));

    root.replaceChildren(
      ...(active.length ? [
        h('h2', { class: 'resume__title' }, 'À reprendre'),
        h('div', { class: 'resume__row' }, active.map(cardFor)),
      ] : []),
      ...(paused.length ? [pauseBox] : []),
      ...(abandoned.length ? [
        h('button', { class: 'resume__link', type: 'button', 'aria-expanded': String(showAbandoned), onClick: () => { showAbandoned = !showAbandoned; draw(); } },
          showAbandoned ? 'Masquer les séries abandonnées' : `Voir les séries abandonnées (${abandoned.length})`),
        ...(showAbandoned ? [abandonedBox] : []),
      ] : []));
  }

  /** Une carte : affiche, série, S02E06, titre, durée. */
  function cardFor(entry) {
    const { item, next } = entry;
    const waiting = next === 'chargement';
    return h('button', {
      class: `resume-card${waiting ? ' is-loading' : ''}`, type: 'button',
      'aria-label': waiting ? `${item.title} : prochain épisode en chargement` : `${item.title}, ${codeOf(item, next)}${next.title ? ` ${next.title}` : ''}`,
      onClick: () => { if (!waiting) openSheet(entry); },
    },
    h('div', { class: 'resume-card__poster' }, poster(item)),
    h('div', { class: 'resume-card__body' },
      h('span', { class: 'resume-card__show' }, item.title),
      h('span', { class: 'resume-card__code' }, waiting ? 'Chargement…' : codeOf(item, next)),
      ...(waiting ? [] : [
        h('span', { class: 'resume-card__ep' }, next.title || ' '),
        h('span', { class: 'resume-card__time' }, next.runtime ? formatDuration(next.runtime) : ' '),
      ])));
  }

  async function restore(item) {
    try { await updateItem(item.id, { status: null }); toast('Série reprise'); } catch (error) { console.error(error); toast('Impossible pour le moment, réessaie.', 'error'); }
    draw();
  }

  // ---- fenêtre « Vu / Ouvrir la fiche / Abandonner »
  function openSheet({ item, next }) {
    let rating = null;
    const stars = starInput({ value: null, label: `Note de ${codeOf(item, next)}`, size: 'lg', onChange: (n) => { rating = n; } });
    const date = datePicker();
    const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));
    const seen = h('button', { class: 'btn btn--primary', type: 'button' }, icon('check', 18), 'Vu');
    const panel = h('div', { class: 'modal__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${item.title} ${codeOf(item, next)}` },
      h('div', { class: 'modal__head' },
        h('div', {},
          h('h2', { class: 'modal__title' }, item.title),
          h('p', { class: 'modal__sub' }, [codeOf(item, next), next.title, next.runtime ? formatDuration(next.runtime) : null].filter(Boolean).join(' · '))),
        close),
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Ma note (facultative)'), h('div', { class: 'modal__stars' }, stars)),
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Vu le'), date),
      h('div', { class: 'modal__foot resume-sheet__foot' },
        h('a', { class: 'btn', href: itemUrl(item), onClick: () => shut() }, 'Ouvrir la fiche'),
        seen),
      ...(state.v4 ? [h('button', { class: 'btn btn--ghost btn--small resume-sheet__drop', type: 'button', onClick: abandon }, 'Abandonner cette série')] : []));
    const modal = h('div', { class: 'modal' }, panel);
    function shut() {
      document.removeEventListener('keydown', onKey);
      vanish(modal);
    }
    const onKey = (event) => { if (event.key === 'Escape' && !document.querySelector('.confirm')) shut(); };

    async function submit() {
      seen.disabled = true;
      try {
        await saveRating(item, { season: next.season, episode: next.episode }, {
          rating, watched_on: date.getValue(), ...(next.runtime ? { runtime: next.runtime } : {}),
        });
        shut();
        showSaved({ label: rating ? 'Note enregistrée' : 'Marqué comme vu', title: item.title, detail: levelLabel(next.season, next.episode), rating, short: !rating });
        draw(); // la carte passe à l'épisode suivant
      } catch (error) {
        console.error(error);
        seen.disabled = false;
        showFailed({ message: /futur/.test(error.message) ? error.message : '', onRetry: submit });
      }
    }
    async function abandon() {
      try {
        const saved = await updateItem(item.id, { status: 'abandoned' });
        if (!saved) throw new Error('Champ non disponible');
        shut();
        toast(`« ${item.title} » abandonnée`);
        draw();
      } catch (error) {
        console.error(error);
        toast('Impossible pour le moment, réessaie.', 'error');
      }
    }
    document.addEventListener('keydown', onKey);
    modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
    close.addEventListener('click', shut);
    seen.addEventListener('click', submit);
    document.body.append(modal);
    requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }

  draw();
  loadStartedShows(() => root.isConnected, draw); // (on a quitté l'accueil : on arrête)
  return root;
}

// ---- chargement progressif des épisodes (titres, dates de diffusion), une série à la fois.
// Partagé par l'accueil (« À reprendre ») et Explorer (« Reprends tes séries ») : une seule boucle à la fois.
const showWatchers = new Set(); // pages qui attendent les séries : { alive(), onEach() }
let showsRun = null;
/**
 * Charge chez TVMaze les séries commencées pas encore connues ; `onEach()` après chacune
 * (tant que `alive()` est vrai). S'arrête quand plus aucune page n'attend.
 */
export function loadStartedShows(alive, onEach) {
  showWatchers.add({ alive, onEach });
  if (showsRun) return showsRun;
  showsRun = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const todo = () => startedSeries().map((entry) => entry.item)
      .concat([...state.items.values()].filter((item) => item.type === 'serie' && item.status !== 'abandoned' && item.source === 'tvmaze' && state.ratings.some((r) => r.item_id === item.id && r.episode != null)))
      .filter((item, i, list) => list.indexOf(item) === i && !shows.has(item.id) && !failed.has(item.id));
    for (let item = todo()[0]; item; item = todo()[0]) {
      for (const watcher of showWatchers) if (!watcher.alive()) showWatchers.delete(watcher);
      if (!showWatchers.size) return; // plus personne n'attend (page quittée)
      try {
        const show = await loadSeries(item.source_id);
        shows.set(item.id, show);
      } catch (error) {
        if (isAbort(error)) return;
        failed.add(item.id); // TVMaze ne répond pas : la carte reste, sans titre d'épisode
      }
      for (const watcher of showWatchers) if (watcher.alive()) watcher.onEach();
      await new Promise((resolve) => setTimeout(resolve, 300)); // TVMaze limite le rythme
    }
  })().finally(() => { showsRun = null; showWatchers.clear(); });
  return showsRun;
}
