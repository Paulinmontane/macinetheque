// ============================================================================
//  Module de calcul commun : temps de visionnage, compteurs, récaps, acteurs.
//  Utilisé par la page Statistiques, les Récaps et les stats sur les acteurs.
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

import { distributionOf } from '../rating.js';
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

// ---------------------------------------------------------------------------
//  Statistiques d'une période
// ---------------------------------------------------------------------------
const MONTH_KEYS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));

/**
 * Tout ce qu'affiche la page Statistiques pour une période.
 *   data   : résultat de buildViewings
 *   ratings: toutes les lignes de notes (pour la note moyenne et la répartition)
 *   period : { kind, key }
 *   today  : 'AAAA-MM-JJ' (pour les moyennes d'une période en cours)
 */
export function periodStats(data, ratings, items, period, today) {
  const views = data.viewings.filter((v) => inPeriod(v.date, period));
  const sum = (list) => list.reduce((total, v) => total + v.minutes, 0);
  const films = views.filter((v) => v.kind === 'film');
  const episodes = views.filter((v) => v.kind === 'episode');
  const seriesIds = new Set(episodes.map((v) => v.itemId));
  const seasons = data.seasons.filter((s) => inPeriod(s.date, period));

  // notes données pendant la période (tous niveaux : films, séries, saisons, épisodes)
  const rated = ratings.filter((row) => row.rating != null && inPeriod(row.watched_on, period) && items.has(row.item_id));
  const workRows = rated.filter((row) => row.episode == null);
  const episodeNotes = rated.filter((row) => row.episode != null).map((row) => row.rating);
  const distribution = distributionOf; // une barre par demi-étoile (js/rating.js)

  // ---- graphique : une barre par jour (semaine, mois), par mois (année), par année (depuis toujours)
  let buckets = [];
  if (period.kind === 'week') {
    buckets = Array.from({ length: 7 }, (_, i) => ({ key: addDays(period.key, i), minutes: 0 }));
  } else if (period.kind === 'month') {
    buckets = Array.from({ length: daysInMonth(period.key) }, (_, i) => ({ key: `${period.key}-${String(i + 1).padStart(2, '0')}`, minutes: 0 }));
  } else if (period.kind === 'year') {
    buckets = MONTH_KEYS.map((m) => ({ key: `${period.key}-${m}`, minutes: 0 }));
  } else if (period.kind === 'all') {
    const years = data.viewings.map((v) => v.date?.slice(0, 4)).filter(Boolean).sort();
    if (years.length) for (let y = Number(years[0]); y <= Number(years.at(-1)); y += 1) buckets.push({ key: String(y), minutes: 0 });
  }
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  const bucketOf = (date) => (period.kind === 'month' || period.kind === 'week' ? date : period.kind === 'year' ? date.slice(0, 7) : date.slice(0, 4));
  for (const v of views) if (v.date && period.kind !== 'day') { const b = byKey.get(bucketOf(v.date)); if (b) b.minutes += v.minutes; }

  // ---- moyennes : par jour sur le mois, par mois sur l'année (jusqu'à aujourd'hui pour la période en cours)
  const total = sum(views);
  let perDay = null;
  let perMonth = null;
  if (period.kind === 'week') {
    const end = addDays(period.key, 6);
    const days = today > end ? 7 : today < period.key ? 0 : Math.round((Date.parse(today) - Date.parse(period.key)) / 86400000) + 1;
    perDay = days ? total / days : null;
  } else if (period.kind === 'month') {
    const days = period.key === today.slice(0, 7) ? Number(today.slice(8, 10)) : period.key > today.slice(0, 7) ? 0 : daysInMonth(period.key);
    perDay = days ? total / days : null;
  } else if (period.kind === 'year') {
    const months = period.key === today.slice(0, 4) ? Number(today.slice(5, 7)) : period.key > today.slice(0, 4) ? 0 : 12;
    perMonth = months ? total / months : null;
  }

  // ---- genres et pays des œuvres vues pendant la période
  const workIds = new Set(views.map((v) => v.itemId));
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  const tally = (field) => {
    const map = new Map();
    for (const id of workIds) {
      const item = items.get(id);
      const note = summarizeRatings(rowsByItem.get(id) || []).value;
      for (const name of item?.[field] || []) {
        if (!map.has(name)) map.set(name, { label: name, value: 0, notes: [] });
        map.get(name).value += 1;
        if (note != null) map.get(name).notes.push(note);
      }
    }
    return [...map.values()]
      .map((b) => ({ label: b.label, value: b.value, average: mean(b.notes) }))
      .sort((a, b) => b.value - a.value || (b.average || 0) - (a.average || 0) || a.label.localeCompare(b.label, 'fr'));
  };

  return {
    period,
    minutes: total,
    filmMinutes: sum(films),
    seriesMinutes: sum(episodes),
    estimatedMinutes: sum(views.filter((v) => v.estimated)),
    films: films.length,
    series: seriesIds.size,
    seasons: seasons.length,
    episodes: episodes.length,
    animeEpisodes: episodes.filter((v) => isAnime(v.item)).length,
    animeMinutes: sum(views.filter((v) => isAnime(v.item))),
    average: mean(rated.map((row) => row.rating)),
    rated: rated.length,
    distributionWorks: distribution(workRows.map((row) => row.rating)),
    distributionEpisodes: distribution(episodeNotes),
    buckets,
    perDay,
    perMonth,
    viewings: views,
    genres: tally('genres'),
    countries: tally('countries'),
  };
}

// ---------------------------------------------------------------------------
//  Acteurs
// ---------------------------------------------------------------------------
/** Clé d'une œuvre dans item_cast : « wd:Q25188 » (film) ou « tm:169 » (série). */
export function workKey(item) {
  if (item.type === 'serie') return item.source === 'tvmaze' ? `tm:${item.source_id}` : null;
  const qid = item.wikidata_id || (item.source === 'wikidata' ? item.source_id : null);
  return qid ? `wd:${qid}` : null;
}

/**
 * Classements des acteurs pour une période et un filtre.
 *   cast   : Map(clé d'œuvre → [{ id, name, photo }])
 *   filter : 'film' | 'serie' | 'all'
 *   minWorks : nombre minimal d'œuvres NOTÉES pour l'« acteur préféré »
 * Renvoie { mostWatched: [...], favorite: [...] }, chaque acteur :
 *   { id, name, photo, minutes, works, rated, average, items: [ids] }
 */
export function actorStats(data, ratings, items, cast, period, filter = 'all', { minWorks = 2 } = {}) {
  const people = new Map();
  const get = (person) => {
    if (!people.has(person.id)) people.set(person.id, { ...person, minutes: 0, workIds: new Set(), notes: new Map() });
    return people.get(person.id);
  };
  const views = data.viewings.filter((v) => inPeriod(v.date, period) && (filter === 'all' || v.item.type === filter));
  for (const v of views) {
    for (const person of cast.get(workKey(v.item)) || []) {
      const p = get(person);
      p.minutes += v.minutes;
      p.workIds.add(v.itemId);
    }
  }
  // note de chaque œuvre vue dans la période (la plus précise disponible)
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  for (const p of people.values()) {
    for (const id of p.workIds) {
      const note = summarizeRatings(rowsByItem.get(id) || []).value;
      if (note != null) p.notes.set(id, note);
    }
  }
  const list = [...people.values()].map((p) => ({
    id: p.id, name: p.name, photo: p.photo || null,
    minutes: p.minutes, works: p.workIds.size, items: [...p.workIds],
    rated: p.notes.size, average: mean([...p.notes.values()]),
  }));
  const byName = (a, b) => a.name.localeCompare(b.name, 'fr');
  return {
    mostWatched: list.filter((p) => p.minutes > 0).sort((a, b) => b.minutes - a.minutes || b.works - a.works || byName(a, b)),
    favorite: list.filter((p) => p.rated >= minWorks).sort((a, b) => b.average - a.average || b.rated - a.rated || b.minutes - a.minutes || byName(a, b)),
  };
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

/** Résumé d'une œuvre pour un récap (ce qui sera affiché et mis en cache). */
const brief = (item) => ({ id: item.id, title: item.title, year: item.year || null, type: item.type, poster: item.poster_url || null, source: item.source, source_id: item.source_id });

/**
 * Calcule toutes les données d'un récap (mois ou année).
 * Chaque écran sans données vaut null : il sera sauté.
 */
export function computeRecap(data, ratings, items, cast, period, today) {
  const stats = periodStats(data, ratings, items, period, today);
  if (!stats.viewings.length) return null;
  const previous = periodStats(data, ratings, items, shiftPeriod(period, -1), today);
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  const views = stats.viewings;

  // ---- film préféré : meilleure note, puis le plus récent
  const filmViews = views.filter((v) => v.kind === 'film');
  const ratedFilms = filmViews.filter((v) => v.rating != null)
    .sort((a, b) => b.rating - a.rating || String(b.date).localeCompare(String(a.date)));
  const favoriteFilm = ratedFilms[0]
    ? { ...brief(ratedFilms[0].item), rating: ratedFilms[0].rating, date: ratedFilms[0].date, comment: (rowsByItem.get(ratedFilms[0].itemId) || []).find((r) => r.season == null)?.comment || null }
    : null;

  // ---- séries : temps passé, note la plus précise
  const series = new Map();
  for (const v of views.filter((x) => x.kind === 'episode')) {
    if (!series.has(v.itemId)) series.set(v.itemId, { item: v.item, minutes: 0, episodes: 0, last: '' });
    const s = series.get(v.itemId);
    s.minutes += v.minutes;
    s.episodes += 1;
    if ((v.date || '') > s.last) s.last = v.date || '';
  }
  const seriesList = [...series.values()].map((s) => ({ ...s, rating: summarizeRatings(rowsByItem.get(s.item.id) || []).value }));
  const favoriteSeries = seriesList.filter((s) => s.rating != null)
    .sort((a, b) => b.rating - a.rating || b.minutes - a.minutes || b.last.localeCompare(a.last))[0] || null;
  const mostTimeSeries = [...seriesList].sort((a, b) => b.minutes - a.minutes || b.episodes - a.episodes)[0] || null;

  // ---- épisode le mieux noté
  const bestEpisode = views.filter((v) => v.kind === 'episode' && v.rating != null)
    .sort((a, b) => b.rating - a.rating || String(b.date).localeCompare(String(a.date)))[0] || null;

  // ---- jour et mois record
  const byDay = new Map();
  for (const v of views) byDay.set(v.date, (byDay.get(v.date) || 0) + v.minutes);
  const [recordDay, recordDayMinutes] = [...byDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const recordMonth = period.kind === 'year'
    ? [...stats.buckets].sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key))[0]
    : null;

  // ---- tops de l'année
  const top5Films = period.kind === 'year'
    ? ratedFilms.slice(0, 5).map((v) => ({ ...brief(v.item), rating: v.rating })) : [];
  const top5Series = period.kind === 'year'
    ? seriesList.filter((s) => s.rating != null).sort((a, b) => b.rating - a.rating || b.minutes - a.minutes).slice(0, 5).map((s) => ({ ...brief(s.item), rating: s.rating })) : [];

  // ---- acteur de la période (sauté s'il n'y a pas assez de données)
  const actors = actorStats(data, ratings, items, cast, period, 'all');
  const topActor = actors.mostWatched[0];
  const actor = topActor && (topActor.works >= 2 || topActor.minutes >= 180)
    ? { id: topActor.id, name: topActor.name, photo: topActor.photo, minutes: topActor.minutes, works: topActor.works }
    : null;

  const percent = previous.minutes ? Math.round(((stats.minutes - previous.minutes) / previous.minutes) * 100) : null;
  return {
    kind: period.kind,
    key: period.key,
    label: periodLabel(period),
    minutes: stats.minutes,
    filmMinutes: stats.filmMinutes,
    seriesMinutes: stats.seriesMinutes,
    estimated: stats.estimatedMinutes > 0,
    previousMinutes: previous.minutes,
    evolution: percent,
    films: stats.films,
    series: stats.series,
    seasons: stats.seasons,
    episodes: stats.episodes,
    favoriteFilm,
    favoriteSeries: favoriteSeries ? { ...brief(favoriteSeries.item), rating: favoriteSeries.rating, minutes: favoriteSeries.minutes } : null,
    bestEpisode: bestEpisode ? { ...brief(bestEpisode.item), season: bestEpisode.season, episode: bestEpisode.episode, rating: bestEpisode.rating } : null,
    mostTimeSeries: mostTimeSeries ? { ...brief(mostTimeSeries.item), minutes: mostTimeSeries.minutes, episodes: mostTimeSeries.episodes } : null,
    genres: stats.genres.slice(0, 5),
    countries: stats.countries.slice(0, 5),
    average: stats.average,
    distribution: stats.distributionWorks.map((n, i) => n + stats.distributionEpisodes[i]),
    recordDay: { date: recordDay, minutes: recordDayMinutes },
    recordMonth: recordMonth && recordMonth.minutes ? { key: recordMonth.key, minutes: recordMonth.minutes } : null,
    top5Films,
    top5Series,
    actor,
  };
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
  const created = String(goal.created_at || today).slice(0, 10);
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

// ---------------------------------------------------------------------------
//  V7 mission 3 : statistiques détaillées (page Statistiques en onglets)
//  Toutes ces fonctions travaillent sur les visionnages déjà calculés
//  (periodStats(...).viewings) : un seul endroit pour les règles de calcul.
// ---------------------------------------------------------------------------
const weekdayOf = (date) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7; // lundi = 0
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** Minutes vues par jour : Map('AAAA-MM-JJ' → minutes). Les visionnages sans date sont ignorés. */
export function minutesByDay(views) {
  const days = new Map();
  for (const v of views) if (v.date) days.set(v.date, (days.get(v.date) || 0) + v.minutes);
  return days;
}

/**
 * Calendrier « un carré par jour » : `weeks` colonnes (lundi → dimanche), la dernière contient aujourd'hui.
 * Niveau 0 à 4 : 0 = rien de vu, 1 à 4 = de plus en plus (quartiles des jours où l'on a regardé quelque chose).
 * Renvoie { weeks: [{ start, days: [{ date, minutes, level, future }] }], months: [{ week, label }] }.
 */
export function calendarHeatmap(views, today, weeks = 53) {
  const days = minutesByDay(views);
  const values = [...days.values()].sort((a, b) => a - b);
  const at = (q) => values[Math.min(values.length - 1, Math.floor(values.length * q))] || 0;
  const cuts = [at(0.25), at(0.5), at(0.75)];
  const levelOf = (minutes) => (!minutes ? 0 : minutes <= cuts[0] ? 1 : minutes <= cuts[1] ? 2 : minutes <= cuts[2] ? 3 : 4);
  const first = addDays(weekStart(today), -(weeks - 1) * 7);
  const columns = [];
  const months = [];
  let lastMonth = '';
  for (let w = 0; w < weeks; w += 1) {
    const start = addDays(first, w * 7);
    columns.push({
      start,
      days: Array.from({ length: 7 }, (_, d) => {
        const date = addDays(start, d);
        const minutes = days.get(date) || 0;
        return { date, minutes, level: levelOf(minutes), future: date > today };
      }),
    });
    const month = start.slice(0, 7);
    if (month !== lastMonth && (w > 0 || Number(start.slice(8, 10)) <= 7)) { months.push({ week: w, label: MONTH_NAMES[Number(month.slice(5, 7)) - 1].slice(0, 4) }); }
    lastMonth = month;
  }
  return { weeks: columns, months };
}

/** Pour chaque jour de la semaine (lundi → dimanche) : nombre de jours où l'on a regardé et minutes au total. */
export function weekdayStats(views) {
  const out = Array.from({ length: 7 }, () => ({ days: 0, minutes: 0 }));
  for (const [date, minutes] of minutesByDay(views)) { const slot = out[weekdayOf(date)]; slot.days += 1; slot.minutes += minutes; }
  return out;
}

/** Plus longue série de jours d'affilée avec au moins un visionnage : { days, from, to } (days = 0 s'il n'y en a pas). */
export function longestStreak(views) {
  const dates = [...minutesByDay(views).keys()].sort();
  let best = { days: 0, from: null, to: null };
  let run = { days: 0, from: null, to: null };
  for (const date of dates) {
    run = run.to && addDays(run.to, 1) === date ? { days: run.days + 1, from: run.from, to: date } : { days: 1, from: date, to: date };
    if (run.days > best.days) best = { ...run };
  }
  return best;
}

/**
 * Où tu regardes le plus : jour de la semaine et mois, d'après les minutes vues.
 * Renvoie { weekday: 0-6 | null, month: 'AAAA-MM' | null, monthWorks }.
 */
export function peakTimes(views) {
  const week = weekdayStats(views);
  const best = week.reduce((acc, slot, i) => (slot.minutes > (week[acc]?.minutes ?? -1) ? i : acc), 0);
  const months = new Map();
  for (const v of views) if (v.date) { const key = v.date.slice(0, 7); months.set(key, (months.get(key) || 0) + v.minutes); }
  const month = [...months.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || null;
  return { weekday: week[best].minutes ? best : null, month: month ? month[0] : null, monthMinutes: month ? month[1] : 0 };
}

/** Records d'une liste de visionnages : film le plus long, plus vieux, mieux et moins bien noté, série la plus « bingée », jour record. */
export function recordsOf(views, ratings, items) {
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  const works = new Map();
  for (const v of views) if (!works.has(v.itemId)) works.set(v.itemId, v.item);
  const brief2 = (item) => ({ id: item.id, title: item.title, year: item.year, type: item.type, source: item.source, source_id: item.source_id });
  const films = views.filter((v) => v.kind === 'film');
  const longest = films.filter((v) => !v.estimated).sort((a, b) => b.minutes - a.minutes)[0] || null;
  const dated = [...works.values()].filter((item) => item.year).sort((a, b) => a.year - b.year)[0] || null;
  const rated = [...works.values()].map((item) => ({ item, value: summarizeRatings(rowsByItem.get(item.id) || []).value })).filter((w) => w.value != null);
  const best = [...rated].sort((a, b) => b.value - a.value || b.item.id - a.item.id)[0] || null;
  const worst = [...rated].sort((a, b) => a.value - b.value || b.item.id - a.item.id)[0] || null;
  // série la plus « bingée » : le plus d'épisodes d'une même série vus le même jour
  const perDay = new Map();
  for (const v of views) {
    if (v.kind !== 'episode' || !v.date) continue;
    const key = `${v.itemId}|${v.date}`;
    perDay.set(key, (perDay.get(key) || 0) + 1);
  }
  const [binge, bingeCount] = [...perDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || [null, 0];
  const bingeItem = binge ? items.get(Number(binge.split('|')[0])) : null;
  const dayTop = [...minutesByDay(views).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || null;
  return {
    longest: longest ? { ...brief2(longest.item), minutes: longest.minutes } : null,
    oldest: dated ? brief2(dated) : null,
    best: best ? { ...brief2(best.item), rating: best.value } : null,
    worst: worst && worst.item !== best?.item ? { ...brief2(worst.item), rating: worst.value } : null,
    binge: bingeItem && bingeCount >= 2 ? { ...brief2(bingeItem), episodes: bingeCount, date: binge.split('|')[1] } : null,
    topDay: dayTop ? { date: dayTop[0], minutes: dayTop[1] } : null,
  };
}

/**
 * Réalisateurs et décennies des œuvres vues, au même format que les genres de periodStats :
 * [{ label, value (nombre d'œuvres), average (note moyenne ou null) }].
 */
export function peopleAndDecades(views, ratings, items) {
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  const ids = new Set(views.map((v) => v.itemId));
  const make = (pick) => {
    const map = new Map();
    for (const id of ids) {
      const item = items.get(id);
      const note = summarizeRatings(rowsByItem.get(id) || []).value;
      for (const name of pick(item) || []) {
        if (!map.has(name)) map.set(name, { label: name, value: 0, notes: [] });
        map.get(name).value += 1;
        if (note != null) map.get(name).notes.push(note);
      }
    }
    return [...map.values()].map((b) => ({ label: b.label, value: b.value, average: mean(b.notes) }))
      .sort((a, b) => b.value - a.value || (b.average || 0) - (a.average || 0) || a.label.localeCompare(b.label, 'fr'));
  };
  return {
    directors: make((item) => (item?.directors || []).map((p) => p?.name).filter(Boolean)),
    decades: make((item) => (item?.year ? [`${Math.floor(item.year / 10) * 10}`] : [])).sort((a, b) => Number(b.label) - Number(a.label)).map((d) => ({ ...d, label: `Années ${d.label}` })),
  };
}

/**
 * Toi contre le public (note TMDB ramenée sur 5) pour les œuvres de la période.
 *   tmdbRows : Map(id de l'œuvre → { rating_public sur 10 })
 * Renvoie null s'il y a moins de `min` œuvres comparables, sinon
 *   { count, mine, public, delta, verdict: 'severe' | 'proche' | 'genereux', gaps: [{ item, mine, public, gap }] (les plus gros écarts d'abord) }.
 */
export function publicGap(views, ratings, items, tmdbRows, min = 5) {
  if (!tmdbRows?.size) return null;
  const rowsByItem = new Map();
  for (const row of ratings) { if (!rowsByItem.has(row.item_id)) rowsByItem.set(row.item_id, []); rowsByItem.get(row.item_id).push(row); }
  const seen = new Set();
  const list = [];
  for (const v of views) {
    if (seen.has(v.itemId)) continue;
    seen.add(v.itemId);
    const pub = tmdbRows.get(v.itemId)?.rating_public;
    const mine = summarizeRatings(rowsByItem.get(v.itemId) || []).value;
    if (pub == null || mine == null || Number(pub) <= 0) continue;
    const item = items.get(v.itemId);
    list.push({ item: { id: item.id, title: item.title, year: item.year, type: item.type, source: item.source, source_id: item.source_id }, mine, public: Number(pub) / 2, gap: mine - Number(pub) / 2 });
  }
  if (list.length < min) return null;
  const m = mean(list.map((w) => w.mine));
  const p = mean(list.map((w) => w.public));
  const delta = m - p;
  return {
    count: list.length, mine: m, public: p, delta,
    verdict: delta > 0.25 ? 'genereux' : delta < -0.25 ? 'severe' : 'proche',
    gaps: [...list].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.item.title.localeCompare(b.item.title, 'fr')),
  };
}

/** « À ce rythme » : nombre d'œuvres attendu au 31 décembre d'après le rythme depuis le 1er janvier (null hors année en cours). */
export function yearProjection(count, today, year) {
  if (String(year) !== today.slice(0, 4)) return null;
  const elapsed = Math.round((Date.parse(today) - Date.parse(`${year}-01-01`)) / 86400000) + 1;
  const total = Math.round((Date.parse(`${year}-12-31`) - Date.parse(`${year}-01-01`)) / 86400000) + 1;
  if (elapsed < 30 || !count) return null; // trop tôt dans l'année : la projection serait trompeuse
  return Math.max(count, Math.round((count / elapsed) * total));
}

// ---------------------------------------------------------------------------
//  V8 mission 4 : « Tu te souviens ? » (récaps) et « avec qui, où » (stats)
// ---------------------------------------------------------------------------
const MEMORY_MIN = 3; // un souvenir est une œuvre aimée : au moins 3 étoiles
const MEMORY_YEARS = 5;

/**
 * Le souvenir d'un récap : l'œuvre (film ou série entière) la mieux notée de la
 * même période il y a un an, sinon il y a deux ans… (5 ans au plus).
 * Renvoie { years, date, rating, id, title, poster } ou null s'il n'y a rien.
 */
export function memoryOf(ratings, items, period) {
  if (period.kind !== 'month' && period.kind !== 'year') return null;
  for (let years = 1; years <= MEMORY_YEARS; years += 1) {
    const key = `${Number(period.key.slice(0, 4)) - years}${period.key.slice(4)}`;
    const row = ratings
      .filter((r) => r.season == null && r.episode == null && r.rating >= MEMORY_MIN && r.watched_on && inPeriod(r.watched_on, { kind: period.kind, key }) && items.has(r.item_id))
      .sort((a, b) => b.rating - a.rating || b.watched_on.localeCompare(a.watched_on) || a.item_id - b.item_id)[0];
    if (!row) continue;
    const item = items.get(row.item_id);
    return { years, date: row.watched_on, rating: row.rating, id: item.id, title: item.title, poster: item.poster_url || null };
  }
  return null;
}

/**
 * Stats tirées de « avec qui, où » (facultatif) : { top, cinema }.
 *   top    : { name, count, films } la personne avec qui j'ai vu le plus d'œuvres (films : que des films ?)
 *   cinema : { count, films } œuvres vues au cinéma cette année
 * null quand rien n'est rempli : la carte n'est alors pas affichée.
 */
export function companionStats(ratings, items, today) {
  const people = new Map(); // nom en minuscules → { name, count, films }
  const cinema = { count: 0, films: true };
  for (const row of ratings) {
    const item = row.season == null && row.episode == null ? items.get(row.item_id) : null;
    if (!item) continue;
    const film = item.type === 'film';
    for (const name of row.seen_with || []) {
      const key = name.toLocaleLowerCase('fr');
      const entry = people.get(key) || { name, count: 0, films: true };
      entry.count += 1;
      entry.films = entry.films && film;
      people.set(key, entry);
    }
    if ((row.seen_where || '').toLocaleLowerCase('fr') === 'cinéma' && (row.watched_on || '').slice(0, 4) === today.slice(0, 4)) {
      cinema.count += 1;
      cinema.films = cinema.films && film;
    }
  }
  const top = [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'))[0] || null;
  return { top, cinema: cinema.count ? cinema : null };
}
