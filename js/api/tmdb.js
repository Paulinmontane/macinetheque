// ============================================================================
//  TMDB (The Movie Database) — source de métadonnées EN PLUS de Wikidata, TVMaze,
//  iTunes et Jikan (jamais à leur place). Elle apporte :
//    - les mots-clés (« thèmes ») d'une œuvre : voyage dans le temps, huis clos…
//    - la note du public et le nombre de votes ;
//    - des œuvres proches (« recommandations ») et des recherches par thème ;
//    - où regarder en France (Netflix, Prime Video… : données fournies par JustWatch).
//  Clé d'API gratuite : `TMDB_API_KEY` dans js/config.js. Sans clé, TOUT ce fichier
//  reste muet (isEnabled() = false) et le site marche comme avant.
//  Gratuit pour un usage non commercial à condition de citer TMDB (voir « À propos »
//  dans les Réglages) ; limite d'environ 40 requêtes par seconde (ici : 6 à la fois).
// ============================================================================
import * as config from '../config.js';
import { spellingSuggestions } from './wikidata.js';
import { fetchJson, normalize, isAbort, countryName, remembered, typoClose } from '../utils.js';
import { pickTrailer } from '../reco/pitch.js';

const BASE = 'https://api.themoviedb.org/3';
const RAW_KEY = typeof config.TMDB_API_KEY === 'string' ? config.TMDB_API_KEY.trim() : '';
// La clé v3 = 32 caractères (chiffres et lettres a à f). Un autre texte (le long « jeton » eyJ…, une faute de copie)
// ferait échouer chaque appel : on fait alors comme s'il n'y avait pas de clé, et on le signale dans la console.
const KEY = /^[0-9a-f]{32}$/i.test(RAW_KEY) ? RAW_KEY : '';
if (RAW_KEY && !KEY) console.warn('[TMDB] TMDB_API_KEY (js/config.js) n’a pas la forme d’une clé v3 (32 caractères 0-9 a-f) : TMDB reste désactivé.');
export const REGION = 'FR';
export const IMAGE_BASE = 'https://image.tmdb.org/t/p/';

/** Vrai si une clé TMDB est en place (sinon le site garde son fonctionnement d'avant). */
export const isEnabled = () => KEY.length > 0;

/** Adresse d'une image TMDB (affiche, logo) à partir du chemin renvoyé par l'API. */
export const imageUrl = (path, size = 'w342') => (path ? `${IMAGE_BASE}${size}${path}` : null);

// ---------------------------------------------------------------------------
//  Appels : 6 à la fois, nouvel essai si TMDB répond « 429 » (trop vite),
//  et pause de 2 minutes si la source est en panne (au lieu d'attendre 12 s à chaque appel).
// ---------------------------------------------------------------------------
const MAX_PARALLEL = 6;
let active = 0;
const waiting = [];
let failures = 0;
let downUntil = 0;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const slot = () => new Promise((resolve) => { if (active < MAX_PARALLEL) { active += 1; resolve(); } else waiting.push(resolve); });
function release() { active -= 1; const next = waiting.shift(); if (next) { active += 1; next(); } }

/** Vrai pendant la pause qui suit plusieurs pannes de suite. */
export const isDown = () => Date.now() < downUntil;

/**
 * GET sur l'API TMDB (v3). `params` : paramètres de l'adresse. La langue est le français.
 * Erreurs : `error.status` = 404 (inconnu) / 401 (clé refusée) / 429… ; `error.tmdbDown` = pause en cours.
 */
export async function call(path, params = {}, { signal } = {}) {
  if (!KEY) throw new Error('TMDB non configuré');
  if (isDown()) { const error = new Error('TMDB en pause (plusieurs pannes de suite)'); error.tmdbDown = true; throw error; }
  const url = new URL(BASE + path);
  url.searchParams.set('api_key', KEY);
  url.searchParams.set('language', 'fr-FR');
  for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
  await slot();
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const data = await fetchJson(url.href, { signal, timeout: 12000 });
        failures = 0;
        return data;
      } catch (error) {
        if (isAbort(error) && signal?.aborted) throw error;
        if (error.status === 429 && attempt < 2) { await wait(1200 * (attempt + 1)); continue; }
        if (error.status !== 404 && error.status !== 422) { // 404 : œuvre inconnue, ce n'est pas une panne
          failures += 1;
          if (failures >= 5) { downUntil = Date.now() + 120000; failures = 0; }
        }
        throw error;
      }
    }
  } finally { release(); }
}

// ---------------------------------------------------------------------------
//  Genres : identifiants TMDB ↔ vocabulaire du site (le même que Wikidata / TVMaze)
// ---------------------------------------------------------------------------
const FILM_GENRES = {
  28: 'Action', 12: 'Aventure', 16: 'Animation', 35: 'Comédie', 80: 'Policier', 99: 'Documentaire', 18: 'Drame',
  10751: 'Famille', 14: 'Fantastique', 36: 'Histoire', 27: 'Horreur', 10402: 'Musical', 9648: 'Mystère',
  10749: 'Romance', 878: 'Science-fiction', 53: 'Thriller', 10752: 'Guerre', 37: 'Western',
};
const SERIE_GENRES = {
  10759: ['Action', 'Aventure'], 16: ['Animation'], 35: ['Comédie'], 80: ['Policier'], 99: ['Documentaire'], 18: ['Drame'],
  10751: ['Famille'], 10762: ['Jeunesse'], 9648: ['Mystère'], 10765: ['Science-fiction', 'Fantasy'], 10768: ['Guerre'], 37: ['Western'],
};
/** Noms de genres du site pour une liste d'identifiants TMDB (ou d'objets { id }). */
export function genreNames(list, type) {
  const names = [];
  for (const entry of list || []) {
    const id = typeof entry === 'object' ? entry.id : entry;
    const found = type === 'serie' ? SERIE_GENRES[id] : FILM_GENRES[id];
    for (const name of [].concat(found || [])) if (!names.includes(name)) names.push(name);
  }
  return names;
}
/** Identifiant TMDB d'un genre du site (pour /discover), ou null. */
export function genreId(name, type) {
  const table = type === 'serie' ? SERIE_GENRES : FILM_GENRES;
  for (const [id, value] of Object.entries(table)) if ([].concat(value).includes(name)) return Number(id);
  return null;
}

// ---------------------------------------------------------------------------
//  Fiche d'une œuvre : tout en une seule requête (mots-clés, distribution, identifiants externes)
// ---------------------------------------------------------------------------
const yearOf = (date) => { const year = Number(String(date || '').slice(0, 4)); return Number.isFinite(year) && year > 1800 ? year : null; };
const lower = (text) => String(text || '').trim().toLowerCase();

/**
 * Fiche normalisée d'une œuvre TMDB.
 *   type : 'film' | 'serie'    id : identifiant TMDB
 * Renvoie { tmdb_id, type, title, original_title, year, genres, countries, runtime, overview, poster_path,
 *           rating, votes, popularity, keywords, directors, actors, imdb_id, wikidata_id, original_language }
 * ou lève une erreur (404 : TMDB ne connaît pas cet identifiant).
 */
export async function getDetails(type, id, { signal, credits = true } = {}) {
  const film = type !== 'serie';
  // credits = distribution et équipe (souvent la plus grosse partie de la réponse) : inutiles pour les seuls thèmes
  const data = await call(`/${film ? 'movie' : 'tv'}/${encodeURIComponent(id)}`, { append_to_response: credits ? 'keywords,credits,external_ids' : 'keywords,external_ids' }, { signal });
  const rawKeywords = film ? data.keywords?.keywords : data.keywords?.results;
  const cast = (data.credits?.cast || []).filter((person) => person.name).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const crew = data.credits?.crew || [];
  const directors = film
    ? crew.filter((person) => person.job === 'Director').map((person) => ({ id: `tmdb:${person.id}`, name: person.name }))
    : (data.created_by || []).map((person) => ({ id: `tmdb:${person.id}`, name: person.name }));
  const external = data.external_ids || {};
  return {
    tmdb_id: data.id,
    type: film ? 'film' : 'serie',
    title: (film ? data.title : data.name) || '',
    original_title: (film ? data.original_title : data.original_name) || '',
    year: yearOf(film ? data.release_date : data.first_air_date),
    genres: genreNames(data.genres, film ? 'film' : 'serie'),
    countries: film
      ? (data.production_countries || []).map((country) => countryName(country.iso_3166_1, country.name)).filter(Boolean)
      : (data.origin_country || []).map((code) => countryName(code, code)).filter(Boolean),
    runtime: film ? (data.runtime || null) : (data.episode_run_time?.[0] || null),
    overview: data.overview || '',
    poster_path: data.poster_path || null,
    rating: Number.isFinite(data.vote_average) ? Math.round(data.vote_average * 10) / 10 : null,
    votes: Number.isFinite(data.vote_count) ? data.vote_count : 0,
    popularity: data.popularity || 0,
    keywords: [...new Set((rawKeywords || []).map((keyword) => lower(keyword.name)).filter(Boolean))].slice(0, 40),
    directors: directors.slice(0, 3),
    actors: cast.slice(0, 6).map((person) => ({ id: `tmdb:${person.id}`, name: person.name })),
    imdb_id: external.imdb_id || null,
    wikidata_id: external.wikidata_id || null,
    tvdb_id: external.tvdb_id || null,
    original_language: data.original_language || null,
  };
}

// ---------------------------------------------------------------------------
//  Phrase officielle, résumé et bande-annonce (V8 mission 3) : une seule requête.
// ---------------------------------------------------------------------------
// TMDB ne renvoie que les vidéos dans la langue demandée : on demande aussi les langues courantes (et sans langue).
const VIDEO_LANGUAGES = 'fr,en,ja,ko,es,it,de,zh,da,sv,no,pt,hi,th,tr,pl,ru,nl,null';

export async function extras(type, id, { signal } = {}) {
  const film = type !== 'serie';
  const data = await call(`/${film ? 'movie' : 'tv'}/${encodeURIComponent(id)}`, { append_to_response: 'videos', include_video_language: VIDEO_LANGUAGES }, { signal });
  return {
    tagline: String(data.tagline || '').trim(),
    overview: String(data.overview || '').trim(),
    runtime: film ? (data.runtime || null) : (data.episode_run_time?.[0] || null),
    trailer: pickTrailer(data.videos?.results, data.original_language || null),
  };
}

// ---------------------------------------------------------------------------
//  Retrouver l'identifiant TMDB d'une œuvre du site
// ---------------------------------------------------------------------------
/** Titre réduit à ses lettres et chiffres : « Spider-Man » = « spiderman ». */
export const compact = (text) => normalize(text).replace(/[^\p{L}\p{N}]+/gu, '');

/** Un résultat de recherche TMDB est-il bien l'œuvre cherchée ? (même titre et année à 1 près) */
export function sameWork(result, wanted, type) {
  const film = type !== 'serie';
  const names = [result.title, result.original_title, result.name, result.original_name].filter(Boolean).map(compact);
  const asked = [wanted.title, ...(wanted.altTitles || [])].filter(Boolean).map(compact);
  const year = yearOf(film ? result.release_date : result.first_air_date);
  return names.some((name) => name && asked.includes(name)) && (!wanted.year || !year || Math.abs(year - wanted.year) <= 1);
}

/**
 * Trouve l'identifiant TMDB d'une œuvre : { id, type } ou null (jamais d'erreur « introuvable »).
 *   - identifiant Wikidata connu : /find (exact) ;
 *   - sinon recherche par titre + année, acceptée seulement si le titre est le même.
 */
export async function findId(item, { signal } = {}) {
  const type = item.type === 'serie' ? 'serie' : 'film';
  const qid = item.wikidata_id || (item.source === 'wikidata' ? item.source_id : null);
  try {
    if (qid && /^Q\d+$/.test(qid)) {
      const found = await call(`/find/${qid}`, { external_source: 'wikidata_id' }, { signal });
      const results = type === 'serie' ? found.tv_results : found.movie_results;
      if (results?.[0]?.id) return { id: results[0].id, type };
    }
    if (!item.title) return null;
    const query = { query: item.title, include_adult: 'false' };
    const search = await call(type === 'serie' ? '/search/tv' : '/search/movie', item.year ? { ...query, [type === 'serie' ? 'first_air_date_year' : 'year']: item.year } : query, { signal });
    let match = (search.results || []).find((result) => sameWork(result, item, type));
    if (!match && item.year) { // année annoncée un peu différemment : on réessaie sans
      const again = await call(type === 'serie' ? '/search/tv' : '/search/movie', query, { signal });
      match = (again.results || []).find((result) => sameWork(result, item, type));
    }
    return match ? { id: match.id, type } : null;
  } catch (error) {
    if (isAbort(error) || error.status !== 404) throw error;
    return null;
  }
}

// ---------------------------------------------------------------------------
//  Listes d'œuvres : proches, recherche par thème / genre, populaires
// ---------------------------------------------------------------------------
/** Entrée de liste TMDB → format léger { tmdb_id, type, title, year, poster_path, genres, rating, votes, popularity, language }. */
export function fromList(raw, type) {
  const film = type !== 'serie';
  return {
    tmdb_id: raw.id,
    type: film ? 'film' : 'serie',
    title: (film ? raw.title : raw.name) || '',
    original_title: (film ? raw.original_title : raw.original_name) || '',
    year: yearOf(film ? raw.release_date : raw.first_air_date),
    poster_path: raw.poster_path || null,
    genres: genreNames(raw.genre_ids, film ? 'film' : 'serie'),
    rating: Number.isFinite(raw.vote_average) ? raw.vote_average : null,
    votes: raw.vote_count || 0,
    popularity: raw.popularity || 0,
    language: raw.original_language || null,
    overview: raw.overview || '',
  };
}

/** Œuvres proches d'une œuvre (recommandations TMDB). */
export async function recommendations(type, id, { signal } = {}) {
  const data = await call(`/${type === 'serie' ? 'tv' : 'movie'}/${encodeURIComponent(id)}/recommendations`, {}, { signal });
  return (data.results || []).map((raw) => fromList(raw, type));
}

/**
 * Recherche par critères (/discover) : { genre (id TMDB), keyword (id TMDB), minVotes, sort, page, minRating }.
 * Les œuvres sans affiche ou pour adultes sont écartées.
 */
export async function discover(type, { genre, keyword, minVotes = 300, minRating, sort = 'vote_average.desc', page = 1 } = {}, { signal } = {}) {
  const data = await call(`/discover/${type === 'serie' ? 'tv' : 'movie'}`, {
    with_genres: genre, with_keywords: keyword, 'vote_count.gte': minVotes, 'vote_average.gte': minRating, sort_by: sort, page, include_adult: 'false',
  }, { signal });
  return (data.results || []).filter((raw) => raw.poster_path).map((raw) => fromList(raw, type));
}

/** Identifiant TMDB d'un mot-clé (« time travel » → 4379), ou null. Seul un nom exactement identique est accepté. */
export async function keywordId(name, { signal } = {}) {
  const data = await call('/search/keyword', { query: name }, { signal });
  const found = (data.results || []).find((keyword) => lower(keyword.name) === lower(name));
  return found?.id ?? null;
}

// ---------------------------------------------------------------------------
//  Où regarder (données JustWatch, via TMDB) — France
// ---------------------------------------------------------------------------
const provider = (raw) => ({ id: raw.provider_id, name: raw.provider_name, logo: raw.logo_path || null, priority: raw.display_priority ?? 99 });
const byPriority = (a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'fr');

/**
 * Où regarder en France : { link, flatrate, rent, buy, free, ads } (listes de { id, name, logo }).
 * `link` = page TMDB de l'œuvre pour la France. Rien de connu → toutes les listes sont vides.
 */
export async function watchProviders(type, id, { signal } = {}) {
  const data = await call(`/${type === 'serie' ? 'tv' : 'movie'}/${encodeURIComponent(id)}/watch/providers`, {}, { signal });
  const here = data.results?.[REGION] || {};
  const list = (key) => (here[key] || []).map(provider).sort(byPriority);
  return { link: here.link || null, flatrate: list('flatrate'), rent: list('rent'), buy: list('buy'), free: list('free'), ads: list('ads') };
}

/** Jour de sortie en salle en France dans une réponse « release_dates » (3 : sortie nationale, sinon 2 : sortie limitée), ou null. */
export function frenchCinemaDay(data) {
  const fr = (data?.results || []).find((r) => r.iso_3166_1 === REGION)?.release_dates || [];
  const days = (type) => fr.filter((d) => d.type === type).map((d) => String(d.release_date || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return days(3)[0] || days(2)[0] || null;
}

/** Les plateformes disponibles en France (films + séries), les plus répandues d'abord : [{ id, name, logo }]. */
export async function providerList({ signal } = {}) {
  const [films, series] = await Promise.all(['movie', 'tv'].map((kind) => call(`/watch/providers/${kind}`, { watch_region: REGION }, { signal })));
  const all = new Map();
  for (const raw of [...(films.results || []), ...(series.results || [])]) {
    const entry = { ...provider(raw), priority: raw.display_priorities?.[REGION] ?? raw.display_priority ?? 99 };
    if (!all.has(entry.id) || all.get(entry.id).priority > entry.priority) all.set(entry.id, entry);
  }
  return [...all.values()].sort(byPriority).map(({ id, name, logo }) => ({ id, name, logo }));
}

// ---------------------------------------------------------------------------
//  Recherche par titre (barre de recherche) : TMDB connaît TOUS les films, y compris
//  ceux sortis seulement sur Netflix / Prime (« Project Power »…), et pardonne les petites
//  fautes (« projet power »). Elle complète Wikidata, qui reste la source principale.
// ---------------------------------------------------------------------------
const SEARCH_RESOLVE = 6; // résultats dont on retrouve l'identité (1 requête chacun)

/** Un résultat TMDB porte-t-il (à une faute de frappe près) le titre tapé ? Titre français, original ou autre. */
function resembles(typed, raw) {
  return [raw.title, raw.original_title, raw.name, raw.original_name].some((title) => title && typoClose(typed, title));
}

/**
 * Autres façons de chercher un titre mal écrit : le début d'un mot long (« things strang » trouve
 * « Stranger Things »), ou la saisie sans l'un de ses mots les plus courts (« breaking bd » → « breaking »). 6 au plus.
 */
export function typoVariants(typed) {
  const words = normalize(typed).split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const variants = [];
  const add = (list) => { const variant = list.join(' '); if (variant && variant !== words.join(' ') && !variants.includes(variant)) variants.push(variant); };
  const longest = words.map((word, index) => ({ word, index })).filter(({ word }) => word.length >= 4).sort((a, b) => b.word.length - a.word.length);
  for (const { word, index } of longest.slice(0, 2)) {
    const others = words.filter((_, i) => i !== index);
    for (const cut of [word.length - 1, word.length - 3]) if (cut >= 3) add([...others, word.slice(0, cut)]);
  }
  if (words.length >= 2) for (const { word, index } of [...words.map((word, index) => ({ word, index }))].sort((a, b) => a.word.length - b.word.length).slice(0, 2)) add(words.filter((_, i) => i !== index));
  return variants.slice(0, 6);
}

/** Identifiants externes d'une œuvre TMDB : { imdb_id, wikidata_id } (gardés 30 jours). */
async function externalIds(kind, id, signal) {
  return remembered(`tmdb:ext:${kind}:${id}`, 30, async () => {
    const data = await call(`/${kind}/${encodeURIComponent(id)}/external_ids`, {}, { signal });
    return { imdb_id: data.imdb_id || null, wikidata_id: data.wikidata_id || null };
  }).catch((error) => { if (isAbort(error)) throw error; return null; });
}

/**
 * Cherche films et séries par titre : renvoie des suggestions au format commun de la recherche,
 * sous l'identité déjà connue du site (film → identifiant Wikidata ; série → fiche TVMaze via IMDb).
 * Une œuvre dont on ne retrouve pas cette identité est ignorée. Sans clé TMDB : liste vide.
 */
export async function searchTitles(query, signal) {
  if (!KEY || query.trim().length < 2) return [];
  const typed = query.trim();
  const found = await call('/search/multi', { query: typed, include_adult: 'false' }, { signal });
  let results = found.results || [];
  // Faute de frappe : TMDB ne corrige pas (« inceptoin » → rien). Si aucun résultat ne ressemble à ce qui est tapé :
  //  1. on demande à Wikipédia l'orthographe corrigée (« Voulez-vous dire… ») et on relance avec elle ;
  //  2. on relance aussi avec le début des mots, ou sans l'un des mots (une faute dans un petit mot).
  // On ne garde que les résultats dont le titre ressemble à la saisie (ou à sa correction).
  if (!results.some((raw) => resembles(typed, raw))) {
    const search = (variant, wanted) => call('/search/multi', { query: variant, include_adult: 'false' }, { signal })
      .then((data) => (data.results || []).filter((raw) => wanted.some((text) => resembles(text, raw))))
      .catch((error) => { if (isAbort(error)) throw error; return []; });
    const spelled = spellingSuggestions(typed, signal)
      .then((texts) => Promise.all(texts.map((text) => search(text, [text, typed]))))
      .catch((error) => { if (isAbort(error)) throw error; return []; });
    const more = await Promise.all([spelled, ...typoVariants(typed).map((variant) => search(variant, [typed]))]);
    const known = new Set(results.map((raw) => `${raw.media_type}:${raw.id}`));
    for (const raw of more.flat(2)) if (!known.has(`${raw.media_type}:${raw.id}`)) { known.add(`${raw.media_type}:${raw.id}`); results.push(raw); }
  }
  const raws = results
    .filter((raw) => (raw.media_type === 'movie' || raw.media_type === 'tv') && (raw.title || raw.name))
    .filter((raw) => yearOf(raw.release_date || raw.first_air_date)) // sans date : fiche vide, ignorée
    .slice(0, SEARCH_RESOLVE);
  const items = await Promise.all(raws.map(async (raw) => {
    const film = raw.media_type === 'movie';
    const ids = await externalIds(raw.media_type, raw.id, signal);
    let source; let sourceId;
    if (film && /^Q\d+$/.test(ids?.wikidata_id || '')) { source = 'wikidata'; sourceId = ids.wikidata_id; }
    else if (!film && /^tt\d+$/.test(ids?.imdb_id || '')) { source = 'tvmaze-imdb'; sourceId = ids.imdb_id; }
    else return null;
    const original = film ? raw.original_title : raw.original_name;
    const votes = raw.vote_count || 0;
    return {
      source, source_id: sourceId, type: film ? 'film' : 'serie',
      title: film ? raw.title : raw.name,
      year: yearOf(film ? raw.release_date : raw.first_air_date),
      countries: [], genres: genreNames(raw.genre_ids, film ? 'film' : 'serie'),
      poster_url: imageUrl(raw.poster_path, 'w342'), thumb_url: imageUrl(raw.poster_path, 'w154'),
      summary_fr: null, summary_original: null, summary_lang: null, runtime: null,
      description: null,
      fromTmdb: true,
      altTitles: original && original !== (film ? raw.title : raw.name) ? [original] : [],
      popularity: Math.min(100, 20 * Math.log10(votes + 1)), // 3 000 votes ≈ 70 : les films connus passent devant
      relevance: 0,
    };
  }));
  return items.filter(Boolean);
}
