// ============================================================================
//  Animes : API Jikan (MyAnimeList, non officielle, gratuite, sans clé).
//  Documentation : https://docs.api.jikan.moe/
//
//  Jikan limite à 3 requêtes par seconde et 60 par minute. Toutes les
//  requêtes passent donc par une FILE D'ATTENTE (une à la fois, au moins
//  1,1 s d'écart) et les réponses sont gardées 7 jours dans le navigateur.
//  Une requête dont on n'a plus besoin (recherche dépassée par la frappe)
//  quitte la file sans être envoyée. Si Jikan ne répond pas, le site
//  continue sans lui (TVMaze et Wikidata suffisent pour l'essentiel).
// ============================================================================
import { fetchJson, stripHtml, isAbort } from '../utils.js';

const BASE = 'https://api.jikan.moe/v4';
const GAP = 1100; // ms entre deux requêtes
const TTL = 7 * 24 * 3600 * 1000; // durée de conservation des réponses
const STORE_KEY = 'macinetheque:jikan';
const MAX_STORED = 150; // nombre maximal de réponses gardées dans le navigateur

// ---------------------------------------------------------------------------
//  Cache (mémoire + navigateur)
// ---------------------------------------------------------------------------
const memory = new Map();
let stored = null;
function storedCache() {
  if (stored) return stored;
  try { stored = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch { stored = {}; }
  return stored;
}
function readCache(path) {
  if (memory.has(path)) return memory.get(path);
  const hit = storedCache()[path];
  if (hit && Date.now() - hit.t < TTL) { memory.set(path, hit.d); return hit.d; }
  return undefined;
}
function writeCache(path, data) {
  memory.set(path, data);
  const cache = storedCache();
  cache[path] = { t: Date.now(), d: data };
  const keys = Object.keys(cache);
  if (keys.length > MAX_STORED) {
    keys.sort((a, b) => cache[a].t - cache[b].t).slice(0, keys.length - MAX_STORED).forEach((k) => delete cache[k]);
  }
  try { localStorage.setItem(STORE_KEY, JSON.stringify(cache)); } catch { /* stockage plein ou indisponible */ }
}

// ---------------------------------------------------------------------------
//  File d'attente
// ---------------------------------------------------------------------------
let chain = Promise.resolve();
let lastCall = 0;
const pending = new Map(); // requêtes identiques en cours : une seule part
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Appel Jikan (mis en file, mis en cache). Lève une erreur si Jikan ne répond pas. */
export function jikan(path, signal) {
  const cached = readCache(path);
  if (cached !== undefined) return Promise.resolve(cached);
  if (pending.has(path)) return pending.get(path);
  const run = chain.then(async () => {
    if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
    for (let attempt = 0; ; attempt += 1) {
      const delay = lastCall + GAP - Date.now();
      if (delay > 0) await wait(delay);
      if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
      lastCall = Date.now();
      try {
        const data = await fetchJson(`${BASE}${path}`, { signal, timeout: 10000 });
        writeCache(path, data);
        return data;
      } catch (error) {
        // « trop de demandes » : on patiente puis on réessaie une fois
        if (error.status === 429 && attempt < 1) { await wait(2000); continue; }
        throw error;
      }
    }
  });
  chain = run.catch(() => {});
  const shared = run.finally(() => pending.delete(path));
  pending.set(path, shared);
  return shared;
}

// ---------------------------------------------------------------------------
//  Conversion vers le format du site
// ---------------------------------------------------------------------------
const GENRES_FR = {
  Action: 'Action', Adventure: 'Aventure', Comedy: 'Comédie', Drama: 'Drame', Fantasy: 'Fantastique',
  Horror: 'Horreur', Mystery: 'Mystère', Romance: 'Romance', 'Sci-Fi': 'Science-fiction', Sports: 'Sport',
  Supernatural: 'Surnaturel', Suspense: 'Thriller', 'Slice of Life': 'Tranche de vie', 'Award Winning': null,
};

/** Tous les titres connus d'un anime (romaji, anglais, japonais, français, autres noms). */
export function titlesOf(anime) {
  const list = [anime.title, anime.title_english, anime.title_japanese, ...(anime.title_synonyms || []),
    ...(anime.titles || []).map((t) => t.title)];
  return [...new Set(list.filter(Boolean))];
}

/** Titre à afficher : le titre français s'il existe, sinon anglais, sinon romaji. */
function displayTitle(anime) {
  const french = (anime.titles || []).find((t) => t.type === 'French')?.title;
  return french || anime.title_english || anime.title || 'Sans titre';
}

/** Durée Jikan (« 24 min per ep », « 2 hr 5 min ») en minutes. */
export function parseDuration(text) {
  const hours = /(\d+)\s*hr/.exec(text || '');
  const minutes = /(\d+)\s*min/.exec(text || '');
  const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  return total || null;
}

/** Anime Jikan → format commun du site (source « jikan »). */
export function mapAnime(anime) {
  const film = anime.type === 'Movie';
  const year = anime.year || (anime.aired?.from ? Number(anime.aired.from.slice(0, 4)) : null);
  const summary = stripHtml(anime.synopsis || '').replace(/\[Written by MAL Rewrite\]/i, '').trim();
  return {
    source: 'jikan',
    source_id: String(anime.mal_id),
    mal_id: anime.mal_id,
    type: film ? 'film' : 'serie',
    format: anime.type || null, // TV, Movie, OVA, ONA, Special…
    title: displayTitle(anime),
    altTitles: titlesOf(anime),
    year,
    countries: ['Japon'],
    genres: ['Anime', ...(anime.genres || []).map((g) => GENRES_FR[g.name] ?? g.name).filter(Boolean)],
    poster_url: anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || null,
    thumb_url: anime.images?.jpg?.image_url || null,
    summary_fr: null,
    summary_original: summary || null,
    summary_lang: summary ? 'en' : null,
    runtime: parseDuration(anime.duration),
    episodesCount: anime.episodes || null,
    // notoriété (nombre de membres MyAnimeList) ramenée sur 0-100
    popularity: Math.min(100, Math.log10((anime.members || 0) + 1) * 15),
    anime: true,
  };
}

// ---------------------------------------------------------------------------
//  Recherche et fiches
// ---------------------------------------------------------------------------

/** Recherche d'animes par titre (séries TV, films, ONA). */
export async function searchAnime(query, signal) {
  if (query.trim().length < 3) return [];
  const data = await jikan(`/anime?q=${encodeURIComponent(query.trim())}&limit=8&sfw=true`, signal);
  return (data?.data || [])
    .filter((anime) => ['TV', 'Movie', 'ONA'].includes(anime.type))
    .map(mapAnime);
}

/** Fiche complète d'un anime (avec ses relations : suites, films, OAV…). */
export async function getAnime(id, signal) {
  const data = await jikan(`/anime/${encodeURIComponent(id)}/full`, signal);
  if (!data?.data) throw new Error('Anime introuvable');
  const item = mapAnime(data.data);
  item.relations = (data.data.relations || []).flatMap((rel) => (rel.entry || [])
    .filter((entry) => entry.type === 'anime')
    .map((entry) => ({ relation: rel.relation, mal_id: entry.mal_id, title: entry.name })));
  return item;
}

/**
 * Épisodes d'un anime, par pages de 100 : [{ number, title, recap, filler, airdate }].
 * `page` commence à 1. Renvoie { episodes, hasNext }.
 */
export async function animeEpisodes(id, page = 1, signal) {
  const data = await jikan(`/anime/${encodeURIComponent(id)}/episodes?page=${page}`, signal);
  return {
    episodes: (data?.data || []).map((ep) => ({
      number: ep.mal_id,
      title: ep.title || `Épisode ${ep.mal_id}`,
      recap: !!ep.recap,
      filler: !!ep.filler,
      airdate: ep.aired ? ep.aired.slice(0, 10) : null,
    })),
    hasNext: !!data?.pagination?.has_next_page,
  };
}

/**
 * Retrouve l'anime MyAnimeList correspondant à une série (titre + année).
 * Renvoie l'identifiant MyAnimeList, ou null. Jamais d'erreur.
 */
export async function findMalId(title, year, signal) {
  try {
    const data = await jikan(`/anime?q=${encodeURIComponent(title)}&limit=10&sfw=true`, signal);
    const compact = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '');
    const wanted = compact(title);
    const candidates = (data?.data || []).filter((a) => ['TV', 'ONA'].includes(a.type));
    const sameTitle = candidates.filter((a) => titlesOf(a).some((t) => compact(t) === wanted));
    const pool = sameTitle.length ? sameTitle : candidates.slice(0, 1);
    const best = pool.find((a) => !year || !a.year || Math.abs(a.year - year) <= 1) || null;
    return best?.mal_id || null;
  } catch (error) {
    if (isAbort(error)) throw error;
    return null;
  }
}
