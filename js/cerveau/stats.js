// ============================================================================
//  Statistiques et récaps : tous les calculs des pages Statistiques et Récaps
//  (graphiques, acteurs, calendrier, records, écart avec le public, souvenirs…).
//  Fonctions « pures ». Les règles de base (ce qui compte, quand, combien de
//  minutes) sont dans js/stats/core.js, partagées avec les objectifs et l'accueil.
// ============================================================================
import { distributionOf } from '../rating.js';
import { isAnime } from '../anime.js';
import { addDays, daysInMonth, inPeriod, periodLabel, shiftPeriod, summarizeRatings, weekStart, workKey } from '../stats/core.js';

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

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
