// ============================================================================
//  Règles de calcul communes : ce qui compte comme « vu », quand, et combien de
//  minutes ; progression des séries, objectifs et défis. Les analyses des pages
//  Statistiques et Récaps partent de ces règles et se demandent à js/moteur.js.
//  Fonctions « pures » (aucun accès au réseau ni à la page) : faciles à tester.
//
//  Règles :
//   - une œuvre / un épisode compte dans une période selon SA DATE DE
//     VISIONNAGE ; « date inconnue » compte seulement dans « depuis toujours » ;
//   - les dates de visionnage sont des jours (AAAA-MM-JJ) déjà à l'heure de
//     Paris : jour, mois et année se découpent donc directement dans la date ;
//   - durée : celle du film ou de l'épisode ; à défaut, la durée moyenne des
//     épisodes de la série ; à défaut, 110 min (film) ou 45 min (épisode),
//     signalé comme « durée estimée » ;
//   - une SAISON notée ou marquée vue sans ses épisodes compte pour tous ses
//     épisodes, à la date de la saison, sans doublon avec les épisodes notés
//     un par un (un épisode noté garde sa propre date) ;
//   - une série est « regardée » sur une période s'il y a au moins un épisode
//     (ou une saison) vu dans la période ;
//   - les épisodes spéciaux (saison 0) comptent dans le temps de visionnage,
//     mais jamais pour « saison terminée » ;
//   - les épisodes d'anime sont comptés aussi à part (« dont X d'anime »).
// ============================================================================

import { isAnime } from '../anime.js';

export const DEFAULT_FILM_MINUTES = 110;
export const DEFAULT_EPISODE_MINUTES = 45;

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

// ---------------------------------------------------------------------------
//  Note « la plus précise disponible » d'une œuvre (V2)
// ---------------------------------------------------------------------------
/**
 * À partir des lignes de notes d'une œuvre : la note de l'œuvre elle-même,
 * sinon la moyenne de ses saisons notées, sinon la moyenne de ses épisodes notés.
 */
export function summarizeRatings(rows) {
  const main = rows.find((row) => row.season == null && row.episode == null) || null;
  const seasons = rows.filter((row) => row.season != null && row.episode == null && row.rating != null).map((row) => row.rating);
  const episodes = rows.filter((row) => row.episode != null && row.rating != null).map((row) => row.rating);
  let value = null;
  let basis = null;
  let count = 0;
  if (main?.rating != null) { value = main.rating; basis = 'direct'; count = 1; } else if (seasons.length) { value = mean(seasons); basis = 'saisons'; count = seasons.length; } else if (episodes.length) { value = mean(episodes); basis = 'épisodes'; count = episodes.length; }
  return { main, direct: main?.rating ?? null, value, basis, count };
}

/**
 * Toutes les œuvres notées ou marquées vues, une entrée par œuvre.
 *   items : Map(id → œuvre)     ratings : toutes les lignes de notes
 */
export function collectionOf(items, ratings) {
  const byItem = new Map();
  for (const row of ratings) {
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
  }
  const entries = [];
  for (const [itemId, rows] of byItem) {
    const item = items.get(itemId);
    if (!item) continue;
    const summary = summarizeRatings(rows);
    const dates = rows.map((row) => row.watched_on).filter(Boolean).sort();
    entries.push({
      item,
      main: summary.main,
      rows,
      rating: summary.value, // nombre entre 1 et 5, ou null
      isAverage: summary.basis !== null && summary.basis !== 'direct',
      basis: summary.basis,
      lastWatched: dates[dates.length - 1] || null,
      episodesSeen: rows.filter((row) => row.episode != null).length,
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
//  Périodes
// ---------------------------------------------------------------------------
/**
 * Une période : { kind: 'day' | 'week' | 'month' | 'year' | 'all', key }
 *   day → '2026-10-14'   week → '2026-10-12' (le lundi)   month → '2026-10'
 *   year → '2026'        all → ''
 * Une semaine va du lundi au dimanche.
 */
export function addDays(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
/** Lundi de la semaine d'une date. */
export function weekStart(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // lundi = 0
  return addDays(dateKey, -weekday);
}
export function inPeriod(date, period) {
  if (period.kind === 'all') return true;
  if (!date) return false;
  if (period.kind === 'week') return date >= period.key && date <= addDays(period.key, 6);
  return date.startsWith(period.key);
}

/** Période précédente (ou suivante avec step = +1). */
export function shiftPeriod(period, step) {
  if (period.kind === 'all') return period;
  if (period.kind === 'year') return { kind: 'year', key: String(Number(period.key) + step) };
  if (period.kind === 'month') {
    const [y, m] = period.key.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + step, 1));
    return { kind: 'month', key: d.toISOString().slice(0, 7) };
  }
  if (period.kind === 'week') return { kind: 'week', key: addDays(period.key, 7 * step) };
  return { kind: 'day', key: addDays(period.key, step) };
}

export function daysInMonth(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// ---------------------------------------------------------------------------
//  Visionnages : chaque film ou épisode vu, avec sa date et sa durée
// ---------------------------------------------------------------------------
/** Liste [[épisode, durée], …] d'une saison, d'après items.seasons_meta. */
function seasonEpisodes(item, season) {
  const meta = item.seasons_meta;
  if (!meta || typeof meta !== 'object') return null;
  const list = meta[String(season)];
  return Array.isArray(list) ? list : null;
}

// Index des durées par œuvre (« saison:épisode » → minutes), calculé une fois
// par version de l'œuvre : les très longues séries (One Piece, 1 100 épisodes)
// ne ralentissent plus le calcul.
const runtimeIndex = new WeakMap();
function runtimesOf(item) {
  let index = runtimeIndex.get(item);
  if (!index) {
    index = { map: new Map(), average: null };
    const all = [];
    for (const [season, list] of Object.entries(item.seasons_meta && typeof item.seasons_meta === 'object' ? item.seasons_meta : {})) {
      for (const [number, minutes] of Array.isArray(list) ? list : []) {
        index.map.set(`${season}:${number}`, minutes ?? null);
        if (minutes > 0) all.push(minutes);
      }
    }
    index.average = all.length ? Math.round(mean(all)) : null;
    runtimeIndex.set(item, index);
  }
  return index;
}

/** Durée connue d'un épisode dans seasons_meta (ou null). */
function metaRuntime(item, season, episode) {
  return runtimesOf(item).map.get(`${season}:${episode}`) ?? null;
}

/** Durée moyenne des épisodes connus d'une série (ou null). */
function averageEpisode(item) {
  if (item.runtime) return item.runtime;
  return runtimesOf(item).average;
}

/**
 * Transforme les notes en « visionnages ».
 *   items   : Map(id → œuvre)    ratings : lignes de la table ratings
 * Renvoie { viewings, seasons, incomplete }
 *   viewings   : [{ itemId, item, kind: 'film' | 'episode', date, minutes,
 *                   estimated, season, episode, rating, viaSeason }]
 *   seasons    : [{ itemId, item, season, total, date, complete }] saisons
 *                entièrement vues (date = jour où la dernière a été vue)
 *   incomplete : saisons marquées vues dont on ne connaît pas encore les épisodes
 */
export function buildViewings(items, ratings) {
  const viewings = [];
  const byItem = new Map();
  for (const row of ratings) {
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
  }
  const finished = [];
  const incomplete = [];

  for (const [itemId, rows] of byItem) {
    const item = items.get(itemId);
    if (!item) continue;

    if (item.type === 'film') {
      const row = rows.find((r) => r.season == null && r.episode == null);
      if (!row) continue;
      viewings.push({
        itemId, item, kind: 'film', date: row.watched_on || null,
        minutes: item.runtime || DEFAULT_FILM_MINUTES, estimated: !item.runtime,
        season: null, episode: null, rating: row.rating ?? null, viaSeason: false,
      });
      continue;
    }

    // ---- série : épisodes vus un par un
    const episodeRows = new Map(); // « saison:épisode » → ligne
    for (const row of rows) {
      if (row.episode == null || row.season == null) continue;
      episodeRows.set(`${row.season}:${row.episode}`, row);
      const minutes = row.runtime || metaRuntime(item, row.season, row.episode) || averageEpisode(item);
      viewings.push({
        itemId, item, kind: 'episode', date: row.watched_on || null,
        minutes: minutes || DEFAULT_EPISODE_MINUTES, estimated: !minutes,
        season: row.season, episode: row.episode, rating: row.rating ?? null, viaSeason: false,
      });
    }

    // ---- saisons notées / marquées vues sans leurs épisodes
    const seasonRows = new Map(rows.filter((r) => r.season != null && r.episode == null).map((r) => [r.season, r]));
    for (const [season, row] of seasonRows) {
      const episodes = seasonEpisodes(item, season);
      if (!episodes) { incomplete.push({ itemId, item, season }); continue; }
      for (const [number, runtime] of episodes) {
        if (episodeRows.has(`${season}:${number}`)) continue; // déjà compté avec sa propre date
        const minutes = runtime || averageEpisode(item);
        viewings.push({
          itemId, item, kind: 'episode', date: row.watched_on || null,
          minutes: minutes || DEFAULT_EPISODE_MINUTES, estimated: !minutes,
          season, episode: number, rating: null, viaSeason: true,
        });
      }
    }

    // ---- saisons terminées : chaque épisode de la saison est vu
    const seasonsKnown = new Set([...Object.keys(item.seasons_meta || {}).map(Number), ...seasonRows.keys()]);
    for (const season of seasonsKnown) {
      if (season === 0) continue; // épisodes spéciaux : jamais une « saison terminée »
      const episodes = seasonEpisodes(item, season);
      const seasonRow = seasonRows.get(season);
      if (!episodes || !episodes.length) {
        // épisodes inconnus : une saison marquée vue compte quand même comme terminée
        if (seasonRow) finished.push({ itemId, item, season, total: null, date: seasonRow.watched_on || null });
        continue;
      }
      const dates = [];
      let complete = true;
      for (const [number] of episodes) {
        const own = episodeRows.get(`${season}:${number}`);
        if (own) dates.push(own.watched_on || null);
        else if (seasonRow) dates.push(seasonRow.watched_on || null);
        else { complete = false; break; }
      }
      if (!complete) continue;
      // terminée le jour où le dernier épisode a été vu ; une date inconnue → « depuis toujours » seulement
      const date = dates.includes(null) ? null : dates.sort().at(-1);
      finished.push({ itemId, item, season, total: episodes.length, date });
    }
  }
  return { viewings, seasons: finished, incomplete };
}

let derniers = { items: null, ratings: null, rev: null, data: null };
/**
 * Les mêmes visionnages, gardés tant que rien n'a changé (plusieurs milliers d'épisodes à relire sinon) :
 * les statistiques, les objectifs et les badges se partagent ce seul calcul.
 *   rev : numéro de version des données (state.rev) ; sans lui (serveur, tests), tout est recalculé.
 */
export function viewingsOf(items, ratings, rev) {
  if (rev == null) return buildViewings(items, ratings);
  if (derniers.items !== items || derniers.ratings !== ratings || derniers.rev !== rev) derniers = { items, ratings, rev, data: buildViewings(items, ratings) };
  return derniers.data;
}

// ---------------------------------------------------------------------------
//  Œuvres et acteurs (table item_cast)
// ---------------------------------------------------------------------------
/** Clé d'une œuvre dans item_cast : « wd:Q25188 » (film) ou « tm:169 » (série). */
export function workKey(item) {
  if (item.type === 'serie') return item.source === 'tvmaze' ? `tm:${item.source_id}` : null;
  const qid = item.wikidata_id || (item.source === 'wikidata' ? item.source_id : null);
  return qid ? `wd:${qid}` : null;
}

// ---------------------------------------------------------------------------
//  Récaps
// ---------------------------------------------------------------------------
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export function periodLabel(period) {
  if (period.kind === 'year') return period.key;
  if (period.kind === 'month') return `${MONTHS_FR[Number(period.key.slice(5, 7)) - 1]} ${period.key.slice(0, 4)}`;
  if (period.kind === 'day') {
    const [y, m, d] = period.key.split('-').map(Number);
    return `${d === 1 ? '1er' : d} ${MONTHS_FR[m - 1]} ${y}`;
  }
  if (period.kind === 'week') { // « semaine du 9 au 15 novembre 2026 », « … du 28 septembre au 4 octobre 2026 »
    const end = addDays(period.key, 6);
    const [y1, m1, d1] = period.key.split('-').map(Number);
    const [y2, m2, d2] = end.split('-').map(Number);
    const day = (d) => (d === 1 ? '1er' : String(d));
    const from = y1 !== y2 ? `${day(d1)} ${MONTHS_FR[m1 - 1]} ${y1}` : m1 !== m2 ? `${day(d1)} ${MONTHS_FR[m1 - 1]}` : day(d1);
    return `semaine du ${from} au ${day(d2)} ${MONTHS_FR[m2 - 1]} ${y2}`;
  }
  return 'depuis toujours';
}
export const monthName = (monthKey) => MONTHS_FR[Number(monthKey.slice(5, 7)) - 1];

/**
 * Récaps disponibles à la date `today` :
 *   - le récap d'un mois à partir du 1er du mois suivant ;
 *   - le récap de l'année à partir du 1er décembre (« en cours »), définitif le 1er janvier ;
 *   - aucun récap pour une période sans rien de vu.
 * Du plus récent au plus ancien.
 */
export function availableRecaps(data, today) {
  const months = new Set();
  const years = new Set();
  for (const v of data.viewings) {
    if (!v.date) continue;
    months.add(v.date.slice(0, 7));
    years.add(v.date.slice(0, 4));
  }
  const currentMonth = today.slice(0, 7);
  const currentYear = today.slice(0, 4);
  const list = [];
  for (const y of years) {
    if (y < currentYear) list.push({ kind: 'year', key: y, provisional: false });
    else if (y === currentYear && today.slice(5, 7) === '12') list.push({ kind: 'year', key: y, provisional: true });
  }
  for (const m of months) if (m < currentMonth) list.push({ kind: 'month', key: m, provisional: false });
  // l'année juste après son dernier mois : 2026 vient avant décembre 2026
  const end = (r) => (r.kind === 'year' ? `${r.key}-12-99` : `${r.key}-99`);
  return list.sort((a, b) => end(b).localeCompare(end(a)) || (a.kind === 'year' ? -1 : 1));
}

/** Empreinte des notes d'une période : si elle change, le récap est recalculé. */
export function recapSignature(ratings, items, period) {
  const rows = ratings
    .filter((row) => items.has(row.item_id))
    .filter((row) => inPeriod(row.watched_on, period) || (row.season != null && row.episode == null))
    .map((row) => `${row.id}:${row.updated_at || ''}:${row.rating ?? ''}:${row.watched_on || ''}`)
    .sort()
    .join('|');
  let hash = 5381;
  for (let i = 0; i < rows.length; i += 1) hash = ((hash * 33) ^ rows.charCodeAt(i)) >>> 0; // empreinte « djb2 »
  return `${rows.length}-${hash.toString(36)}`;
}

// ---------------------------------------------------------------------------
//  V5 : fin d'une saison / d'une série (écran de célébration, fil d'activité)
// ---------------------------------------------------------------------------
/** Lignes de notes d'une œuvre (accepte toutes les notes ou seulement les siennes). */
const rowsOfItem = (item, ratings) => (ratings || []).filter((row) => row.item_id === item.id);

/**
 * Avancement d'une série d'après items.seasons_meta (saisons > 0 seulement :
 * les épisodes spéciaux ne comptent jamais pour « terminé »). Même règle que
 * buildViewings : une saison notée / marquée vue compte pour tous ses épisodes.
 * Renvoie { seasons: Map(saison → { total, seen, complete }), complete, started, total, seen }.
 *   started  : au moins un épisode (ou une saison) vu, spéciaux compris
 *   complete : toutes les saisons connues (> 0) sont entièrement vues
 */
export function seriesCompletion(item, ratings) {
  const rows = rowsOfItem(item, ratings);
  const episodeRows = new Set(rows.filter((r) => r.season != null && r.episode != null).map((r) => `${r.season}:${r.episode}`));
  const seasonRows = new Set(rows.filter((r) => r.season != null && r.episode == null).map((r) => r.season));
  const meta = item?.seasons_meta && typeof item.seasons_meta === 'object' ? item.seasons_meta : {};
  const seasons = new Map();
  let total = 0;
  let seen = 0;
  for (const [key, list] of Object.entries(meta)) {
    const season = Number(key);
    if (!(season > 0) || !Array.isArray(list) || !list.length) continue;
    const count = seasonRows.has(season) ? list.length : list.filter(([n]) => episodeRows.has(`${season}:${n}`)).length;
    seasons.set(season, { total: list.length, seen: count, complete: count === list.length });
    total += list.length;
    seen += count;
  }
  return {
    seasons,
    complete: seasons.size > 0 && [...seasons.values()].every((s) => s.complete),
    started: rows.some((r) => r.season != null),
    total,
    seen,
  };
}

// ---------------------------------------------------------------------------
//  Progression d'une série : prochain épisode et suggestion de notation (V5)
//  Un seul calcul, partagé par « À reprendre » (accueil) et le bandeau
//  « Tu as vu S04E04 ? » de la fiche.
// ---------------------------------------------------------------------------
export const compareEpisodes = (a, b) => a.season - b.season || a.episode - b.episode;

/** Épisodes connus d'après items.seasons_meta : [{ season, episode, runtime }] triés (saisons > 0). */
export function episodesFromMeta(meta) {
  if (!meta || typeof meta !== 'object') return [];
  return Object.entries(meta)
    .filter(([season]) => Number(season) > 0)
    .flatMap(([season, list]) => (Array.isArray(list) ? list : []).map(([episode, runtime]) => (
      { season: Number(season), episode: Number(episode), runtime: runtime || null, title: null, airdate: null })))
    .sort(compareEpisodes);
}

/**
 * Où j'en suis dans une série.
 *   episodes : tous les épisodes, triés ({ season, episode, airdate? … }) ;
 *   rows     : mes lignes de notes de cette série ;
 *   today    : AAAA-MM-JJ (les épisodes pas encore sortis ne sont jamais proposés).
 * Renvoie { last, next } :
 *   last : dernier épisode vu { season, episode } (une saison marquée vue
 *          compte jusqu'à son dernier épisode), null si rien n'est vu ;
 *   next : premier épisode non vu APRÈS `last`, déjà sorti, ou null.
 * Les épisodes spéciaux (saison 0) ne comptent pas.
 */
export function seriesProgress(episodes, rows, today) {
  const list = episodes || [];
  const seen = new Set();
  let last = null;
  const keep = (ep) => { if (!last || compareEpisodes(ep, last) > 0) last = { season: ep.season, episode: ep.episode }; };
  for (const row of rows || []) {
    if (row.season == null || row.season === 0) continue;
    if (row.episode != null) { seen.add(`${row.season}/${row.episode}`); keep(row); continue; }
    // saison entière marquée vue : tous ses épisodes connus
    const inSeason = list.filter((ep) => ep.season === row.season);
    for (const ep of inSeason) seen.add(`${ep.season}/${ep.episode}`);
    if (inSeason.length) keep(inSeason[inSeason.length - 1]);
  }
  if (!last) return { last: null, next: null };
  const next = list.find((ep) => compareEpisodes(ep, last) > 0 && !seen.has(`${ep.season}/${ep.episode}`) && !(ep.airdate && today && ep.airdate > today)) || null;
  return { last, next };
}

/**
 * La prochaine action logique sur une série que je regarde, ou null :
 *   { kind: 'serie' }                       toute la série vue, sans note globale ;
 *   { kind: 'saison', season }              la saison du dernier épisode vu est
 *                                           finie, sans note de saison ;
 *   { kind: 'episode', season, episode … }  le prochain épisode à regarder.
 *   item     : l'œuvre enregistrée (avec seasons_meta) ;
 *   episodes : épisodes connus (sinon ceux de seasons_meta).
 */
export function ratingSuggestion(item, ratings, episodes = null, today = null) {
  if (!item || item.type !== 'serie') return null;
  const rows = rowsOfItem(item, ratings);
  const list = episodes?.length ? episodes : episodesFromMeta(item.seasons_meta);
  const { last, next } = seriesProgress(list, rows, today);
  if (!last) return null;
  const completion = seriesCompletion(item, rows);
  const main = rows.find((r) => r.season == null && r.episode == null);
  if (completion.complete && main?.rating == null) return { kind: 'serie' };
  const season = completion.seasons.get(last.season);
  const seasonRow = rows.find((r) => r.season === last.season && r.episode == null);
  if (season?.complete && seasonRow?.rating == null) return { kind: 'saison', season: last.season };
  if (next) return { kind: 'episode', ...next };
  return null;
}

/**
 * Ce qui vient de changer entre deux états des notes d'une même œuvre.
 *   before / after : lignes de notes de l'œuvre avant et après l'écriture
 * Renvoie { film, rated, started, seasons: [n…], series, any }
 *   film    : un film vu (ou noté) pour la première fois
 *   rated   : nouvelle note de l'œuvre entière (nombre) si elle a changé, sinon null
 *   started : premier épisode d'une série
 *   seasons : saisons passées de « pas finie » à « finie »
 *   series  : la série entière vient d'être terminée
 */
export function finishTransitions(item, before, after) {
  const mainOf = (rows) => rows.find((r) => r.season == null && r.episode == null) || null;
  const prevMain = mainOf(before);
  const nextMain = mainOf(after);
  const rated = nextMain?.rating != null && nextMain.rating !== (prevMain?.rating ?? null) ? nextMain.rating : null;
  const out = { film: false, rated, started: false, seasons: [], series: false, any: false };
  if (item.type === 'film') {
    out.film = !prevMain && !!nextMain;
  } else {
    const a = seriesCompletion(item, before);
    const b = seriesCompletion(item, after);
    out.started = !a.started && b.started;
    for (const [season, state] of b.seasons) if (state.complete && !a.seasons.get(season)?.complete) out.seasons.push(season);
    out.seasons.sort((x, y) => x - y);
    out.series = b.complete && !a.complete;
  }
  out.any = out.film || out.rated != null || out.started || out.seasons.length > 0 || out.series;
  return out;
}

/**
 * Totaux d'une œuvre (ou d'une de ses saisons) avec les règles de durée de
 * buildViewings : { minutes, estimated, episodes, rating, average, rated }
 *   rating  : note de l'œuvre (ou de la saison) elle-même, ou null
 *   average : moyenne de mes notes d'épisodes (à défaut, de saisons), ou null
 *   rated   : nombre de notes qui ont servi à la moyenne
 */
export function workTotals(item, ratings, { season = null } = {}) {
  const rows = rowsOfItem(item, ratings).filter((r) => season == null || r.season === season);
  const { viewings } = buildViewings(new Map([[item.id, item]]), rows);
  const own = rows.find((r) => r.episode == null && (season == null ? r.season == null : r.season === season));
  const episodes = rows.filter((r) => r.episode != null && r.rating != null).map((r) => r.rating);
  const seasons = season == null ? rows.filter((r) => r.season != null && r.episode == null && r.rating != null).map((r) => r.rating) : [];
  const notes = episodes.length ? episodes : seasons;
  return {
    minutes: viewings.reduce((sum, v) => sum + v.minutes, 0),
    estimated: viewings.some((v) => v.estimated),
    episodes: viewings.filter((v) => v.kind === 'episode').length,
    rating: own?.rating ?? null,
    average: mean(notes),
    rated: notes.length,
  };
}

// ---------------------------------------------------------------------------
//  V5 : objectifs personnalisés et défis entre amis
// ---------------------------------------------------------------------------
//  Un objectif : { kind, genre, period, target, created_at }
//    kind   : films (vus), series (terminées), episodes (vus), minutes, genre
//             (œuvres différentes de ce genre vues ; « Anime » reconnaît les animes)
//    period : day, week (du lundi au dimanche), month, year
//  Mêmes règles que les statistiques : chaque film / épisode compte à SA date
//  de visionnage ; une date inconnue ne compte dans aucune période.
//  Une série est « terminée » le jour où son dernier épisode manquant est vu.

const PARIS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }); // s'écrit AAAA-MM-JJ
/** Jour, à Paris, d'un instant enregistré par la base (0 h 30 le 1er janvier y est écrit « 31 décembre 23:30 UTC ») ; un jour AAAA-MM-JJ reste tel quel, sans date : ''. */
export function dayInParis(value) {
  const text = String(value || '');
  const at = text.length > 10 ? new Date(text) : null;
  return at && !Number.isNaN(at.getTime()) ? PARIS_DAY.format(at) : text.slice(0, 10);
}

/** Période (au sens de periodStats) qui contient une date, pour un type de période. */
export function periodOf(kind, date) {
  if (kind === 'day') return { kind, key: date };
  if (kind === 'week') return { kind, key: weekStart(date) };
  if (kind === 'month') return { kind, key: date.slice(0, 7) };
  return { kind: 'year', key: date.slice(0, 4) };
}

/** Premier et dernier jour d'une période. */
export function periodBounds(period) {
  if (period.kind === 'day') return { from: period.key, to: period.key };
  if (period.kind === 'week') return { from: period.key, to: addDays(period.key, 6) };
  if (period.kind === 'month') return { from: `${period.key}-01`, to: `${period.key}-${String(daysInMonth(period.key)).padStart(2, '0')}` };
  return { from: `${period.key}-01-01`, to: `${period.key}-12-31` };
}

/** Vrai si l'œuvre est du genre demandé (« Anime » : tous les animes, js/anime.js). */
export function matchesGenre(item, genre) {
  const wanted = String(genre || '').trim().toLowerCase();
  if (!item || !wanted) return false;
  if (wanted === 'anime' || wanted === 'animes') return isAnime(item);
  return (item.genres || []).some((g) => String(g).toLowerCase() === wanted);
}

/** Séries entièrement terminées (toutes leurs saisons > 0), avec le jour de fin (ou null). */
export function finishedSeries(data) {
  const bySeries = new Map();
  for (const s of data.seasons) {
    if (!bySeries.has(s.itemId)) bySeries.set(s.itemId, []);
    bySeries.get(s.itemId).push(s);
  }
  const list = [];
  for (const [itemId, seasons] of bySeries) {
    const item = seasons[0].item;
    const known = Object.entries(item.seasons_meta && typeof item.seasons_meta === 'object' ? item.seasons_meta : {})
      .filter(([key, eps]) => Number(key) > 0 && Array.isArray(eps) && eps.length).map(([key]) => Number(key));
    if (!known.length || !known.every((n) => seasons.some((s) => s.season === n))) continue;
    const dates = seasons.filter((s) => known.includes(s.season)).map((s) => s.date);
    list.push({ itemId, item, date: dates.includes(null) ? null : dates.sort().at(-1) });
  }
  return list;
}

/**
 * Ce qui compte pour un type d'objectif : [{ date, itemId, value }].
 * (Pour « genre », une même œuvre ne compte qu'une fois par période.)
 */
function goalContributions(data, kind, genre) {
  if (kind === 'series') return finishedSeries(data).map((s) => ({ date: s.date, itemId: s.itemId, value: 1 }));
  const views = data.viewings.filter((v) => (kind === 'films' ? v.kind === 'film' : kind === 'episodes' ? v.kind === 'episode' : kind === 'genre' ? matchesGenre(v.item, genre) : true));
  return views.map((v) => ({ date: v.date, itemId: v.itemId, value: kind === 'minutes' ? v.minutes : 1 }));
}

/** Total d'un objectif ou d'un défi entre deux dates incluses (AAAA-MM-JJ). */
export function goalCount(data, { kind, genre = null }, from, to) {
  const list = goalContributions(data, kind, genre).filter((c) => c.date && c.date >= from && c.date <= to);
  if (kind === 'genre') return new Set(list.map((c) => c.itemId)).size;
  return Math.round(list.reduce((sum, c) => sum + c.value, 0));
}

/** Totaux par période : Map(clé de période → valeur), en un seul passage. */
function goalTally(data, goal) {
  const sums = new Map();
  for (const c of goalContributions(data, goal.kind, goal.genre)) {
    if (!c.date) continue;
    const key = periodOf(goal.period, c.date).key;
    if (goal.kind === 'genre') {
      if (!sums.has(key)) sums.set(key, new Set());
      sums.get(key).add(c.itemId);
    } else sums.set(key, (sums.get(key) || 0) + c.value);
  }
  return new Map([...sums].map(([key, value]) => [key, value instanceof Set ? value.size : Math.round(value)]));
}

/** Nombre de périodes passées montrées dans l'historique. */
export const GOAL_HISTORY = { day: 14, week: 12, month: 12, year: 5 };

/**
 * État d'un objectif à la date `today` :
 *   { period, label, done, target, percent, reached, remaining, ends, daysLeft,
 *     streak, history: [{ key, label, done, reached }] (du plus récent au plus ancien) }
 *   streak  : périodes réussies d'affilée, jusqu'à la période en cours comprise si
 *             elle est déjà réussie (une période en cours pas encore réussie ne
 *             casse pas la série) ; on ne remonte pas avant la création de l'objectif
 *   history : périodes terminées depuis la création de l'objectif (réussie / manquée)
 */
export function goalStatus(goal, data, today) {
  const tally = goalTally(data, goal);
  const target = Math.max(1, Number(goal.target) || 1);
  const period = periodOf(goal.period, today);
  const created = dayInParis(goal.created_at) || today;
  const first = periodOf(goal.period, created < today ? created : today).key;
  const done = tally.get(period.key) || 0;
  const reached = done >= target;
  const { to } = periodBounds(period);

  let streak = reached ? 1 : 0;
  for (let p = shiftPeriod(period, -1); p.key >= first && (tally.get(p.key) || 0) >= target; p = shiftPeriod(p, -1)) streak += 1;

  const history = [];
  for (let p = shiftPeriod(period, -1); p.key >= first && history.length < (GOAL_HISTORY[goal.period] || 12); p = shiftPeriod(p, -1)) {
    const value = tally.get(p.key) || 0;
    history.push({ key: p.key, label: periodLabel(p), done: value, reached: value >= target });
  }
  return {
    period,
    label: periodLabel(period),
    done,
    target,
    percent: Math.min(100, Math.round((done / target) * 100)),
    reached,
    remaining: Math.max(0, target - done),
    ends: to,
    daysLeft: Math.round((Date.parse(to) - Date.parse(today)) / 86400000),
    streak,
    history,
  };
}

/** Score d'un défi : total entre son début et sa fin (ou aujourd'hui s'il n'est pas fini). */
export function challengeScore(data, challenge, today) {
  const to = challenge.ends_on < today ? challenge.ends_on : today;
  if (to < challenge.starts_on) return 0;
  return goalCount(data, challenge, challenge.starts_on, to);
}
