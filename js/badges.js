// ============================================================================
//  Badges et objectif de l'année : définitions et calcul.
//
//  Tout est calculé à partir des notes / visionnages (via js/stats/core.js) :
//  fonctions « pures » (aucun accès au réseau ni à la page).
//  La date d'obtention d'un badge est la date du visionnage qui l'a débloqué
//  (ex. 10e film → la date du 10e film vu). Un visionnage « sans date » compte
//  pour le total, mais compte comme le plus ancien : si c'est lui qui débloque
//  le badge, la date est inconnue (null) et le jour de la détection sert de date.
// ============================================================================
import { buildViewings, periodStats, addDays } from './stats/core.js';

/** Règles « 7 jours d'affilée », « série finie en une semaine »… */
export const MARATHON_DAYS = 6; // premier et dernier épisode séparés d'au plus 6 jours = 7 jours calendaires
export const MARATHON_MIN_EPISODES = 3; // une série d'un seul épisode ne compte pas
export const DIRECTOR_FILMS = 3; // films d'un même réalisateur
export const COUNTRIES_TARGET = 10;

/**
 * Les badges. `glyph` : texte ou nom d'icône (js/utils.js) affiché dans la médaille.
 *  group : pour l'ordre d'affichage dans la page.
 */
export const BADGES = [
  { id: 'film-1', group: 'Films', name: 'Premier film', glyph: '1', text: 'Note ou marque vu ton premier film.', target: 1 },
  { id: 'film-10', group: 'Films', name: '10 films', glyph: '10', text: 'Vois 10 films.', target: 10 },
  { id: 'film-50', group: 'Films', name: '50 films', glyph: '50', text: 'Vois 50 films.', target: 50 },
  { id: 'film-100', group: 'Films', name: '100 films', glyph: '100', text: 'Vois 100 films.', target: 100 },
  { id: 'film-500', group: 'Films', name: '500 films', glyph: '500', text: 'Vois 500 films : un vrai cinéphile.', target: 500 },
  { id: 'serie-1', group: 'Séries', name: 'Première série', glyph: 'replay', text: 'Regarde au moins un épisode d’une première série.', target: 1 },
  { id: 'episodes-100', group: 'Séries', name: '100 épisodes', glyph: '100', text: 'Vois 100 épisodes de séries.', target: 100 },
  { id: 'episodes-500', group: 'Séries', name: '500 épisodes', glyph: '500', text: 'Vois 500 épisodes de séries.', target: 500 },
  { id: 'saisons-10', group: 'Séries', name: '10 saisons terminées', glyph: 'check', text: 'Termine 10 saisons (tous leurs épisodes vus).', target: 10 },
  { id: 'marathon-semaine', group: 'Défis', name: 'Marathon', glyph: 'clock', text: `Finis une série (tous ses épisodes connus, au moins ${MARATHON_MIN_EPISODES}) en 7 jours ou moins.`, target: 1 },
  { id: 'pays-10', group: 'Défis', name: 'Tour du monde', glyph: 'sparkles', text: `Vois des œuvres de ${COUNTRIES_TARGET} pays différents.`, target: COUNTRIES_TARGET },
  { id: 'realisateur-complet', group: 'Défis', name: 'Fan de réalisateur', glyph: 'eye', text: `Vois tous les films d’un réalisateur : au moins ${DIRECTOR_FILMS} films de lui enregistrés dans ta cinémathèque, et aucun encore à voir.`, target: DIRECTOR_FILMS },
  { id: 'serie-7-jours', group: 'Défis', name: '7 jours d’affilée', glyph: 'calendar', text: 'Regarde quelque chose 7 jours de suite.', target: 7 },
  { id: 'serie-30-jours', group: 'Défis', name: '30 jours d’affilée', glyph: 'calendar', text: 'Regarde quelque chose 30 jours de suite.', target: 30 },
  { id: 'commentaires-10', group: 'Défis', name: 'Plume', glyph: 'comment', text: 'Écris 10 commentaires sur tes visionnages.', target: 10 },
];

/** Écart en jours entre deux dates AAAA-MM-JJ. */
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Dates triées (les « inconnues » en premier, comme des visionnages anciens). */
const sortedDates = (list) => list.map((value) => value || '').sort();

/** Résultat d'un badge « il faut N éléments » : valeur, objectif, date du N-ième. */
function counted(dates, target) {
  const sorted = sortedDates(dates);
  const earned = sorted.length >= target;
  return { value: Math.min(sorted.length, target), earned, date: earned ? sorted[target - 1] || null : null };
}

/** Identifiant d'un réalisateur : « Q123 » si connu, sinon son nom. */
const directorKey = (d) => (typeof d === 'string' ? d : d?.id || d?.name || '');

/** Série finie en une semaine : renvoie { earned, date } pour la meilleure série. */
function marathon(items, viewings) {
  const byItem = new Map();
  for (const v of viewings) {
    if (v.kind !== 'episode') continue;
    if (!byItem.has(v.itemId)) byItem.set(v.itemId, []);
    byItem.get(v.itemId).push(v);
  }
  let best = null;
  for (const [itemId, eps] of byItem) {
    const meta = items.get(itemId)?.seasons_meta;
    if (!meta || typeof meta !== 'object') continue;
    const total = Object.values(meta).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
    if (total < MARATHON_MIN_EPISODES || eps.length < total) continue; // il manque des épisodes
    if (eps.some((v) => !v.date)) continue; // une date inconnue : on ne peut pas affirmer « en une semaine »
    const dates = eps.map((v) => v.date).sort();
    if (daysBetween(dates[0], dates.at(-1)) > MARATHON_DAYS) continue;
    if (!best || dates.at(-1) < best) best = dates.at(-1); // la plus ancienne des séries réussies
  }
  return { earned: !!best, date: best, value: best ? 1 : 0 };
}

/** Jours d'affilée : plus longue suite de jours avec au moins un visionnage, et jour où elle atteint `target`. */
function streaks(viewings) {
  const days = [...new Set(viewings.map((v) => v.date).filter(Boolean))].sort();
  let longest = 0;
  let run = 0;
  const reached = new Map(); // objectif → premier jour où la suite l'atteint
  for (let i = 0; i < days.length; i += 1) {
    run = i > 0 && days[i] === addDays(days[i - 1], 1) ? run + 1 : 1;
    longest = Math.max(longest, run);
    for (const target of [7, 30]) if (run === target && !reached.has(target)) reached.set(target, days[i]);
  }
  return { longest, reached };
}

/** Pays différents (par ordre de visionnage) : jour où le N-ième pays est atteint. */
function countries(viewings, target) {
  const ordered = [...viewings].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const seen = new Set();
  let date = null;
  let reached = false;
  for (const v of ordered) {
    for (const code of v.item.countries || []) {
      seen.add(String(code).toLowerCase());
      if (!reached && seen.size >= target) { reached = true; date = v.date || null; }
    }
  }
  return { value: Math.min(seen.size, target), earned: reached, date };
}

/**
 * Réalisateurs dont tous les films enregistrés sont vus (au moins `DIRECTOR_FILMS`).
 * Règle : pour un réalisateur, on regarde tous ses films présents dans ta
 * cinémathèque (vus ou « à voir »). Le badge est gagné quand il y en a au moins 3
 * et qu'aucun n'est resté « à voir ».
 */
function directors(items, viewings) {
  const seenFilms = new Map(); // id d'œuvre → date de visionnage
  for (const v of viewings) if (v.kind === 'film') seenFilms.set(v.itemId, v.date || '');
  const byDirector = new Map();
  for (const item of items.values()) {
    if (item.type !== 'film') continue;
    for (const d of item.directors || []) {
      const key = directorKey(d);
      if (!key) continue;
      if (!byDirector.has(key)) byDirector.set(key, []);
      byDirector.get(key).push(item.id);
    }
  }
  let value = 0;
  let date = null;
  let earned = false;
  for (const ids of byDirector.values()) {
    const seen = ids.filter((id) => seenFilms.has(id));
    if (seen.length < ids.length) continue; // un film de lui reste à voir
    value = Math.max(value, Math.min(seen.length, DIRECTOR_FILMS));
    if (ids.length >= DIRECTOR_FILMS) {
      const dates = sortedDates(seen.map((id) => seenFilms.get(id)));
      const last = dates.at(-1) || null; // le visionnage qui complète la filmographie
      if (!earned || (last && (!date || last < date))) date = last;
      earned = true;
    }
  }
  return { value, earned, date };
}

/**
 * Calcule l'état de tous les badges.
 * Renvoie [{ ...définition, value, earned, date }] (date : AAAA-MM-JJ ou null).
 */
export function computeBadges(items, ratings) {
  const data = buildViewings(items, ratings);
  const films = data.viewings.filter((v) => v.kind === 'film');
  const episodes = data.viewings.filter((v) => v.kind === 'episode');
  const firstOfSeries = new Map();
  for (const v of episodes) {
    const current = firstOfSeries.get(v.itemId);
    if (current === undefined || (v.date || '') < current) firstOfSeries.set(v.itemId, v.date || '');
  }
  const comments = ratings.filter((row) => row.comment && items.has(row.item_id)).map((row) => row.watched_on || (row.created_at || '').slice(0, 10) || '');
  const streak = streaks(data.viewings);

  const results = {
    'film-1': counted(films.map((v) => v.date), 1),
    'film-10': counted(films.map((v) => v.date), 10),
    'film-50': counted(films.map((v) => v.date), 50),
    'film-100': counted(films.map((v) => v.date), 100),
    'film-500': counted(films.map((v) => v.date), 500),
    'serie-1': counted([...firstOfSeries.values()], 1),
    'episodes-100': counted(episodes.map((v) => v.date), 100),
    'episodes-500': counted(episodes.map((v) => v.date), 500),
    'saisons-10': counted(data.seasons.map((s) => s.date), 10),
    'marathon-semaine': marathon(items, data.viewings),
    'pays-10': countries(data.viewings, COUNTRIES_TARGET),
    'realisateur-complet': directors(items, data.viewings),
    'serie-7-jours': { value: Math.min(streak.longest, 7), earned: streak.reached.has(7), date: streak.reached.get(7) || null },
    'serie-30-jours': { value: Math.min(streak.longest, 30), earned: streak.reached.has(30), date: streak.reached.get(30) || null },
    'commentaires-10': counted(comments, 10),
  };
  return BADGES.map((badge) => ({ ...badge, ...results[badge.id] }));
}

/** Badges obtenus pendant une année (AAAA), pour le récap annuel. */
export function badgesOfYear(items, ratings, year) {
  return computeBadges(items, ratings).filter((b) => b.earned && b.date && b.date.startsWith(String(year)));
}

/**
 * Objectif de l'année : prefs.goal = { films: 100 } (nombre de films à voir
 * pendant l'année en cours). Renvoie null s'il n'y a pas d'objectif.
 *   done      : films vus cette année (calcul de js/stats/core.js)
 *   expected  : où l'on devrait en être à cette date (au prorata des jours)
 *   perMonth  : films par mois à voir pour y arriver (mois restants, mois en cours compris)
 */
export function goalProgress(prefs, items, ratings, today) {
  const target = Math.floor(Number(prefs?.goal?.films));
  if (!Number.isFinite(target) || target < 1) return null;
  const year = today.slice(0, 4);
  const data = buildViewings(items, ratings);
  const done = periodStats(data, ratings, items, { kind: 'year', key: year }, today).films;
  const dayOfYear = daysBetween(`${year}-01-01`, today) + 1;
  const daysInYear = daysBetween(`${year}-01-01`, `${Number(year) + 1}-01-01`);
  const expected = (target * dayOfYear) / daysInYear;
  const monthsLeft = 13 - Number(today.slice(5, 7));
  const remaining = Math.max(0, target - done);
  return {
    year, target, done, remaining,
    percent: Math.min(100, Math.round((done / target) * 100)),
    expected,
    reached: done >= target,
    onTrack: done >= Math.floor(expected),
    perMonth: remaining ? Math.ceil((remaining / monthsLeft) * 10) / 10 : 0,
  };
}
