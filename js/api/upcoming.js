// ============================================================================
//  Prochainement : sorties de films (Wikidata) et épisodes de séries (TVMaze).
//  Chaque fonction lève une erreur si la source ne répond pas : c'est à la
//  page de l'afficher proprement (l'autre source continue de fonctionner).
// ============================================================================
import { sparql, qidOf } from './wikidata.js';
import { mapShow } from './tvmaze.js';
import { fetchJson, shiftDate, todayISO } from '../utils.js';

const TVMAZE = 'https://api.tvmaze.com';

// ---------------------------------------------------------------------------
//  Copies gardées dans le navigateur : la page s'affiche tout de suite avec
//  la dernière version connue, puis se met à jour en arrière-plan.
// ---------------------------------------------------------------------------
const KEEP_PREFIX = 'macinetheque:prochainement:';
/** Lit une copie : { time, value } ou null. */
export function kept(key) {
  try {
    const data = JSON.parse(localStorage.getItem(KEEP_PREFIX + key) || 'null');
    return data && typeof data.time === 'number' ? data : null;
  } catch { return null; }
}
/** Garde une copie (silencieux si le stockage est plein ou indisponible). */
export function keep(key, value) {
  try { localStorage.setItem(KEEP_PREFIX + key, JSON.stringify({ time: Date.now(), value })); } catch { /* indisponible */ }
}
/** Vrai si la copie a moins de `hours` heures. */
export const isRecent = (copy, hours) => !!copy && Date.now() - copy.time < hours * 3600000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const day = (value) => (value ? String(value).slice(0, 10) : null);

// ---------------------------------------------------------------------------
//  Films
// ---------------------------------------------------------------------------
let filmsCache = null; // { key, time, films } : évite de redemander à chaque visite de la page

/**
 * Prochaines sorties de films (jusqu'à `days` jours), films assez connus (au
 * moins 8 Wikipédias). Date retenue : celle de la France si elle existe, sinon
 * la plus proche. Renvoie [{ source, source_id, type, title, year, date, links, wiki }] triés.
 * Deux requêtes : (1) films dont la date est dans la période (rapide, index
 * des dates), (2) détails des films retenus (titre, notoriété, pages Wikipédia).
 */
export async function upcomingFilms(signal, days = 120, { force = false } = {}) {
  const from = todayISO();
  const key = `${from}:${days}`;
  // copie en mémoire de moins de 10 minutes, sauf actualisation forcée
  if (!force && filmsCache?.key === key && Date.now() - filmsCache.time < 10 * 60000) return filmsCache.films;
  const to = shiftDate(from, days);
  const rows = await sparql(`SELECT ?film (MIN(?d) AS ?first) WHERE {
    ?film wdt:P577 ?d.
    hint:Prior hint:rangeSafe true.
    FILTER("${from}T00:00:00Z"^^xsd:dateTime <= ?d && ?d < "${to}T00:00:00Z"^^xsd:dateTime)
    ?film wdt:P31 wd:Q11424.
  } GROUP BY ?film`, signal, 20000);
  const firsts = new Map(rows.map((row) => [qidOf(row.film), day(row.first)]));
  const films = [];
  const qids = [...firsts.keys()];
  const parts = [];
  for (let i = 0; i < qids.length; i += 120) parts.push(qids.slice(i, i + 120));
  // les paquets partent en même temps (file d'attente : jamais trop de requêtes à la fois)
  await Promise.all(parts.map(async (part) => {
    const details = await sparql(`SELECT ?film ?filmLabel (MAX(?sl) AS ?links) (MIN(?dFr) AS ?fr)
        (SAMPLE(?en0) AS ?en) (SAMPLE(?frn0) AS ?frn) WHERE {
      VALUES ?film { ${part.map((q) => `wd:${q}`).join(' ')} }
      ?film wikibase:sitelinks ?sl. FILTER(?sl >= 8)
      FILTER NOT EXISTS { ?film wdt:P136 wd:Q185529 }
      OPTIONAL { ?film p:P577 ?st. ?st ps:P577 ?dFr; pq:P291 wd:Q142. FILTER(?dFr >= "${from}T00:00:00Z"^^xsd:dateTime) }
      OPTIONAL { ?enPage schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?en0 }
      OPTIONAL { ?frPage schema:about ?film; schema:isPartOf <https://fr.wikipedia.org/>; schema:name ?frn0 }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,mul,en". }
    } GROUP BY ?film ?filmLabel`, signal, 20000, { queued: true });
    for (const row of details) {
      const qid = qidOf(row.film);
      if (!row.filmLabel || /^Q\d+$/.test(row.filmLabel)) continue;
      const date = day(row.fr) || firsts.get(qid);
      films.push({
        source: 'wikidata', source_id: qid, type: 'film', title: row.filmLabel,
        year: Number(date.slice(0, 4)), date, links: Number(row.links) || 0,
        wiki: { en: row.en || null, fr: row.frn || null }, fromWikidata: true,
      });
    }
  }));
  films.sort((a, b) => a.date.localeCompare(b.date) || b.links - a.links);
  filmsCache = { key, time: Date.now(), films };
  return films;
}

const RELEASES_KEY = 'macinetheque:sorties';
/**
 * Dates de sortie (France si connue, sinon la plus ancienne) de films Wikidata :
 * Map(qid → AAAA-MM-JJ). Gardées 12 h dans le navigateur ; jamais d'erreur
 * (sans réponse, la Map est simplement vide).
 */
export async function releaseDates(qids, signal) {
  const result = new Map();
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(RELEASES_KEY) || '{}'); } catch { cache = {}; }
  const fresh = Date.now() - 12 * 3600000;
  const todo = [];
  for (const qid of new Set(qids.filter((q) => /^Q\d+$/.test(q)))) {
    if (cache[qid] && cache[qid].t > fresh) { if (cache[qid].d) result.set(qid, cache[qid].d); } else todo.push(qid);
  }
  try {
    const parts = [];
    for (let i = 0; i < todo.length; i += 60) parts.push(todo.slice(i, i + 60));
    await Promise.all(parts.map(async (part) => {
      const rows = await sparql(`SELECT ?film (MIN(?d) AS ?first) (MIN(?dFr) AS ?fr) WHERE {
        VALUES ?film { ${part.map((q) => `wd:${q}`).join(' ')} }
        ?film p:P577 ?st. ?st ps:P577 ?d.
        OPTIONAL { ?st pq:P291 wd:Q142. BIND(?d AS ?dFr) }
      } GROUP BY ?film`, signal, 20000, { queued: true });
      const found = new Map(rows.map((row) => [qidOf(row.film), day(row.fr) || day(row.first)]));
      for (const qid of part) {
        cache[qid] = { d: found.get(qid) || null, t: Date.now() };
        if (found.get(qid)) result.set(qid, found.get(qid));
      }
    }));
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    // source en panne : on garde ce qu'on a
  }
  try { localStorage.setItem(RELEASES_KEY, JSON.stringify(cache)); } catch { /* stockage indisponible */ }
  return result;
}

// ---------------------------------------------------------------------------
//  Séries
// ---------------------------------------------------------------------------

/** Appel TVMaze qui patiente et réessaie en cas de « trop de demandes » (429). */
async function tvmaze(path, signal) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await fetchJson(`${TVMAZE}${path}`, { signal, timeout: 15000 }); } catch (error) {
      if (error.status === 429 && attempt < 3 && !signal?.aborted) { await wait(1200 * (attempt + 1)); continue; }
      throw error;
    }
  }
}

/**
 * (après la V6) Séries modifiées chez TVMaze depuis un jour (`day`) ou une semaine (`week`) :
 * { identifiant TVMaze: horodatage en secondes }. Ajouter, déplacer ou annoncer un épisode
 * compte comme une modification de la série (documentation TVMaze) : une seule requête
 * (~3 Ko par jour, ~13 Ko par semaine) dit donc quelles séries revérifier.
 */
export function showUpdates(since, signal) {
  return tvmaze(`/updates/shows?since=${since === 'day' ? 'day' : 'week'}`, signal);
}

/** Prochain épisode d'une série : { show (format du site), next: { season, number, name, date } | null }. */
export async function nextEpisode(showId, signal) {
  const data = await tvmaze(`/shows/${encodeURIComponent(showId)}?embed[]=nextepisode`, signal);
  const ep = data._embedded?.nextepisode;
  const next = ep && ep.season != null && ep.number != null && ep.airdate
    ? { season: ep.season, number: ep.number, name: ep.name || '', date: ep.airdate } : null;
  return { show: mapShow(data), next };
}

const NOT_SCRIPTED = new Set(['Talk Show', 'News', 'Sports', 'Variety', 'Game Show', 'Panel Show', 'Award Show']);

/**
 * Premières (saison 1, épisode 1) des séries très attendues (popularité TVMaze
 * ≥ 80) des `days` prochains jours : programmes web, puis télévision française.
 * `onPart(liste)` est appelé au fur et à mesure. Renvoie [{ show, next }] triés.
 * (après la V6) Programmes web : plateformes mondiales (Netflix, Prime Video, Apple TV,
 * Disney+…), américaines et britanniques seulement, au lieu de tous les pays : ~22 Ko par jour
 * au lieu de ~38 Ko (les séries web coréennes, finlandaises… n'intéressaient pas ici).
 * Ces programmes sont en cache chez TVMaze (pas de limite de débit) : plus de pause entre deux.
 */
export const WEB_COUNTRIES = ['', 'US', 'GB']; // '' = plateformes mondiales
export async function upcomingPremieres(signal, days = 14, onPart = () => {}) {
  const today = todayISO();
  const found = new Map();
  let failures = 0;
  const dates = Array.from({ length: days }, (_, i) => shiftDate(today, i));
  const jobs = dates.flatMap((date) => [...WEB_COUNTRIES.map((c) => `/schedule/web?date=${date}&country=${c}`), `/schedule?country=FR&date=${date}`]);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length && !signal?.aborted) {
      const path = jobs[next++];
      try {
        for (const ep of await tvmaze(path, signal)) {
          const show = ep._embedded?.show;
          if (!show || ep.season !== 1 || ep.number !== 1 || (show.weight || 0) < 80) continue;
          if (NOT_SCRIPTED.has(show.type) || (show.genres || []).includes('Adult') || !ep.airdate) continue;
          const old = found.get(show.id);
          if (!old || ep.airdate < old.next.date) found.set(show.id, { show: mapShow(show), next: { season: 1, number: 1, name: ep.name || '', date: ep.airdate } });
        }
        onPart([...found.values()].sort((a, b) => a.next.date.localeCompare(b.next.date)));
      } catch (error) {
        if (error?.name === 'AbortError') return;
        failures += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
  if (failures === jobs.length) throw new Error('TVMaze ne répond pas');
  return [...found.values()].sort((a, b) => a.next.date.localeCompare(b.next.date));
}
