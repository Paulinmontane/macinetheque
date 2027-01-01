// ============================================================================
//  Catalogue : recherche unifiée (films + séries) et chargement d'une fiche.
//
//  Sources, toutes gratuites et sans clé :
//    - séries : TVMaze (fiche, saisons, épisodes) ; Wikidata permet en plus de
//               les trouver dès les premières lettres du titre
//    - films  : iTunes (boutique française), complété par Wikidata/Wikipédia
//    - animes : Jikan (MyAnimeList) en complément : titres japonais romanisés,
//               anglais, autres noms ; films et OAV d'anime
//  Chaque source est indépendante : si l'une ne répond pas, les autres
//  s'affichent quand même et un message discret le signale.
// ============================================================================
import * as tvmaze from './api/tvmaze.js';
import * as itunes from './api/itunes.js';
import * as wikidata from './api/wikidata.js';
import * as jikan from './api/jikan.js';
import * as tmdb from './api/tmdb.js';
import { normalize, isAbort, typoClose } from './utils.js';
import { findItem, ratingsOf, state } from './store.js';
import { ORIGINAL, altKey, withOwnIds, buildAlternate, describe, chooseNumbering, mergeCustom } from './numbering.js';

const SOURCES = [
  { name: 'tvmaze', label: 'séries (TVMaze)', search: tvmaze.searchShows },
  { name: 'itunes', label: 'films (iTunes)', search: itunes.searchMovies },
  { name: 'wikidata', label: 'films et séries (Wikidata)', search: wikidata.searchTitles },
  { name: 'jikan', label: 'animes (Jikan)', search: jikan.searchAnime },
  // TMDB : complète Wikidata (films Netflix sans sortie en salle, petites fautes de frappe) ; muet sans clé
  { name: 'tmdb', label: 'films et séries (TMDB)', search: tmdb.searchTitles },
];

// Résultats déjà obtenus pendant cette visite : « source|recherche » → résultats.
const searchCache = new Map();
// (après la V6) Recherches en cours, partagées : « source|recherche » → { promise, controller, users, timer, settled }.
// Taper un titre puis Entrée ne relance plus les 4 recherches : la page de résultats reprend celles
// que la barre a déjà lancées (sur un téléphone en 4G, on gagne une à deux secondes).
const inflight = new Map();
const HANDOFF_MS = 1500; // délai laissé à la page de résultats pour reprendre une recherche de la barre

/**
 * Lance (ou rejoint) la recherche d'une source. Chaque appelant a son propre `signal` :
 * s'il abandonne, la recherche continue pour les autres ; quand plus personne ne l'attend,
 * elle est annulée tout de suite, ou un peu plus tard si l'appelant a marqué son signal
 * `handoff` (la barre de recherche qui passe la main à la page de résultats).
 */
function sharedSearch(source, q, key, signal) {
  let entry = inflight.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    const fresh = { controller, users: 0, timer: null, settled: false };
    fresh.promise = source.search(q, controller.signal).then((list) => { searchCache.set(key, list); return list; });
    fresh.promise.catch(() => {}).finally(() => {
      fresh.settled = true;
      clearTimeout(fresh.timer);
      if (inflight.get(key) === fresh) inflight.delete(key);
    });
    inflight.set(key, fresh);
    entry = fresh;
  }
  const current = entry;
  current.users += 1;
  clearTimeout(current.timer);
  return new Promise((resolve, reject) => {
    let left = false;
    const leave = (grace) => {
      if (left) return;
      left = true;
      signal?.removeEventListener('abort', onAbort);
      current.users -= 1;
      if (current.users > 0 || current.settled) return;
      if (grace) current.timer = setTimeout(() => { if (current.users <= 0) current.controller.abort(); }, grace);
      else current.controller.abort();
    };
    function onAbort() {
      leave(signal?.handoff ? HANDOFF_MS : 0);
      reject(new DOMException('Annulé', 'AbortError'));
    }
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    current.promise.then((list) => { current.settled = true; leave(0); resolve(list); }, (error) => { current.settled = true; leave(0); reject(error); });
  });
}
// Œuvres déjà vues passer (suggestions, fiches) : « source:id » → œuvre.
const known = new Map();

export function remember(item) {
  if (!item?.source) return item;
  const key = `${item.source}:${item.source_id}`;
  const merged = { ...(known.get(key) || {}), ...item };
  known.set(key, merged);
  return merged;
}
export function recall(source, id) { return known.get(`${source}:${id}`) || null; }

/**
 * Note de pertinence d'une œuvre par rapport à ce qui est tapé : on compare
 * au titre français et aux autres titres connus (titre original ou anglais :
 * taper « Up » doit trouver « Là-haut »).
 */
function itemMatch(item, query) {
  const best = Math.max(matchScore(item.title, query), ...(item.altTitles || []).map((t) => matchScore(t, query) - 5));
  // même titre à une faute de frappe près (« gladiater » = « Gladiator ») : presque aussi bon qu'un titre exact
  if (best < 85 && [item.title, ...(item.altTitles || [])].some((t) => t && typoClose(query, t))) return 85;
  return best;
}

/** Titre réduit à ses lettres et chiffres : « M.A.S.K. » = « MASK », « Spider-Man » = « spiderman ». */
const compact = (text) => normalize(text).replace(/[^\p{L}\p{N}]+/gu, '');

/** Note de pertinence d'un titre par rapport à ce qui est tapé (plus c'est haut, mieux c'est). */
function matchScore(title, query) {
  const t = normalize(title);
  const q = normalize(query);
  if (!q) return 0;
  if (t === q || (compact(q) && compact(t) === compact(q))) return 100;
  // article ou nom du studio en tête : « Flash » = « The Flash », « Daredevil » = « Marvel's Daredevil »
  const bare = t.replace(/^(the|le|la|les|l'|un|une|a|an|marvel's|dc's) ?/, '');
  if (bare === q || (compact(q) && compact(bare) === compact(q))) return 95;
  if (t.startsWith(q)) return 80;
  // on ignore l'article de début : « matrix » doit trouver « The Matrix »
  if (bare.startsWith(q)) return 72;
  if (t.includes(` ${q}`)) return 55;
  if (t.includes(q)) return 40;
  return 15;
}

/** Fusionne, dédoublonne et classe les résultats des différentes sources. */
function mergeResults(lists, query) {
  const merged = [];
  const byKey = new Map(); // « source:id » → œuvre déjà retenue
  for (const item of lists.flat()) {
    // Même série trouvée par TVMaze ET par Wikidata (même identifiant TVMaze) :
    // on garde une seule suggestion, avec l'affiche TVMaze et la meilleure
    // popularité des deux (Wikidata la mesure mieux).
    const key = `${item.source}:${item.source_id}`;
    const same = byKey.get(key);
    if (same) {
      const keep = same.poster_url ? same : item;
      const other = keep === same ? item : same;
      // on garde aussi l'autre titre pour le classement : TVMaze dit « The Flash »
      // ou « Marvel's Daredevil », Wikidata « Flash » ou « Daredevil »
      keep.altTitles = [...new Set([...(keep.altTitles || []), other.title, ...(other.altTitles || [])])].filter((t) => t && t !== keep.title);
      keep.popularity = Math.max(keep.popularity || 0, other.popularity || 0);
      keep.wiki = keep.wiki || other.wiki;
      keep.description = keep.description || other.description; // « film de Christopher Nolan, sorti en 2010 »
      keep.fromWikidata = keep.fromWikidata || other.fromWikidata;
      keep.year = keep.year || other.year;
      if (keep !== same) { merged[merged.indexOf(same)] = keep; byKey.set(key, keep); }
      continue;
    }
    // Même film trouvé sur iTunes ET Wikidata : on garde iTunes (affiche HD,
    // résumé français) et on retient l'identifiant Wikidata pour le pays.
    const twin = item.type === 'film' && merged.find((other) => other.type === 'film'
      && other.source !== item.source && normalize(other.title) === normalize(item.title)
      && (!other.year || !item.year || Math.abs(other.year - item.year) <= 1));
    if (twin) {
      if (twin.source === 'itunes') twin.wikidataId = item.source_id;
      else { item.wikidataId = twin.source_id; merged[merged.indexOf(twin)] = item; }
      continue;
    }
    merged.push(item);
    byKey.set(key, item);
  }
  dropSeriesTwins(merged);
  absorbAnimes(merged);
  for (const item of merged) {
    // la notoriété compte beaucoup : « break » doit proposer Breaking Bad avant
    // des films confidentiels qui s'appellent exactement « Break »
    item.score = itemMatch(item, query) + Math.min(item.popularity || 0, 100) * 0.4
      + (item.poster_url || item.wiki?.en ? 3 : 0);
    remember(item);
  }
  // TVMaze propose aussi des séries seulement « proches » à l'écrit (« inception » →
  // « Deception ») : sans rapport avec le texte tapé et jugées peu pertinentes par
  // TVMaze, on les écarte. Une faute de frappe (« breking bad ») reste trouvée.
  return merged
    .filter((item) => item.source !== 'tvmaze' || itemMatch(item, query) > 15 || (item.relevance || 0) >= 0.45 || nearlySame(item.title, query))
    .sort((a, b) => b.score - a.score);
}

/**
 * Une série proposée seulement par son identifiant IMDb (« tvmaze-imdb », venue de Wikidata ou de TMDB)
 * alors qu'une autre suggestion désigne déjà la même série (même titre, même année à un an près) :
 * on ne garde que celle-là, pour ne pas afficher deux fois la même série.
 */
function dropSeriesTwins(merged) {
  for (const item of [...merged]) {
    if (item.type !== 'serie' || item.source !== 'tvmaze-imdb') continue;
    const names = [item.title, ...(item.altTitles || [])].map(compact).filter(Boolean);
    const twin = merged.find((other) => other !== item && other.type === 'serie'
      && [other.title, ...(other.altTitles || [])].map(compact).some((name) => names.includes(name))
      && (!other.year || !item.year || Math.abs(other.year - item.year) <= 1));
    if (!twin) continue;
    twin.altTitles = [...new Set([...(twin.altTitles || []), item.title, ...(item.altTitles || [])])].filter((t) => t && t !== twin.title);
    twin.popularity = Math.max(twin.popularity || 0, item.popularity || 0);
    twin.poster_url = twin.poster_url || item.poster_url;
    twin.thumb_url = twin.thumb_url || item.thumb_url;
    merged.splice(merged.indexOf(item), 1);
  }
}

/**
 * Animes trouvés par Jikan : s'ils correspondent à une série TVMaze ou à un film
 * Wikidata / iTunes déjà proposé (même titre sous un de ses noms, même année à
 * un an près), on garde cette œuvre-là — enrichie des titres japonais et
 * anglais, et marquée « anime » — et on retire le doublon Jikan.
 */
function absorbAnimes(merged) {
  for (const anime of merged.filter((item) => item.source === 'jikan')) {
    const names = new Set((anime.altTitles || [anime.title]).map(compact).filter(Boolean));
    const twin = merged.find((other) => other.source !== 'jikan' && other.type === anime.type
      && [other.title, ...(other.altTitles || [])].some((t) => names.has(compact(t)))
      && (!other.year || !anime.year || Math.abs(other.year - anime.year) <= 1));
    if (!twin) continue;
    twin.altTitles = [...new Set([...(twin.altTitles || []), ...anime.altTitles])].filter((t) => t !== twin.title);
    twin.anime = true;
    if (!(twin.genres || []).includes('Anime')) twin.genres = ['Anime', ...(twin.genres || [])];
    twin.popularity = Math.max(twin.popularity || 0, anime.popularity || 0);
    merged.splice(merged.indexOf(anime), 1);
  }
}

/** Vrai si le titre ne diffère de ce qui est tapé que par une petite faute (1 lettre pour 6). */
function nearlySame(title, query) {
  const a = compact(title);
  const b = compact(query);
  if (b.length < 4) return false;
  const max = Math.max(1, Math.floor(b.length / 6));
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= max;
}

/**
 * Recherche dans toutes les sources en parallèle.
 * `onUpdate({ results, pending, failed })` est appelé dès qu'une source répond,
 * pour afficher les suggestions au fur et à mesure.
 */
export async function searchAll(query, signal, onUpdate = () => {}) {
  const q = query.trim();
  const lists = [];
  const failed = [];
  let pending = SOURCES.length;

  await Promise.all(SOURCES.map(async (source) => {
    const key = `${source.name}|${normalize(q)}`;
    try {
      const list = searchCache.get(key) || await sharedSearch(source, q, key, signal);
      lists.push(list.map((item) => ({ ...item })));
    } catch (error) {
      if (isAbort(error) || signal?.aborted) return;
      console.warn(`[Recherche] ${source.label} indisponible :`, error.message);
      failed.push(source);
    } finally {
      pending -= 1;
      if (!signal?.aborted) onUpdate({ results: mergeResults(lists, q), pending, failed: summarize(failed) });
    }
  }));
  return { results: mergeResults(lists, q), pending: 0, failed: summarize(failed) };
}

/**
 * Décrit les pannes de façon utile. Wikidata fournit presque tous les films
 * (iTunes n'en connaît plus guère) : s'il ne répond pas, la recherche de films
 * est incomplète, même si iTunes a répondu.
 */
function summarize(failed) {
  const names = failed.map((source) => source.name);
  const messages = [];
  if (names.includes('tvmaze')) messages.push('séries');
  if (names.includes('wikidata')) messages.push('films');
  return messages;
}

/** Miniature d'une suggestion (les films Wikidata vont la chercher sur Wikipédia). */
export async function thumbnail(item, signal) {
  if (item.thumb_url || item.poster_url) return item.thumb_url || item.poster_url;
  if (!item.wiki) return null; // seules les œuvres venues de Wikidata ont une page Wikipédia
  const thumb = await wikidata.thumbFor(item, signal).catch(() => null);
  if (thumb) remember({ ...item, thumb_url: thumb });
  return thumb;
}

// ---------------------------------------------------------------------------
//  V7 : préchargement de la fiche dès que le doigt touche une affiche
//  (entre le toucher et le « clic », il se passe 80 à 150 ms : autant de gagné).
// ---------------------------------------------------------------------------
const warming = new Map(); // « source:id » → promesse de la fiche complète (ou null si échec)
const WARM_SOURCES = new Set(['tvmaze', 'jikan', 'wikidata', 'itunes']);

/** Lance le chargement de la fiche (sans l'afficher) ; loadItem() reprendra cette demande. */
export function warmItem(source, id) {
  const key = `${source}:${id}`;
  const cached = recall(source, id);
  if (!WARM_SOURCES.has(source) || warming.has(key) || (cached?.title && cached.offline === false)) return;
  const job = loadItem(source, id).then((item) => (item?.offline ? null : item), () => null);
  warming.set(key, job);
  setTimeout(() => { if (warming.get(key) === job) warming.delete(key); }, 20000); // pas gardé indéfiniment
}

/** Attend une promesse partagée, mais rend la main tout de suite si la page est quittée (signal). */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((value) => { signal.removeEventListener('abort', onAbort); resolve(value); }, (error) => { signal.removeEventListener('abort', onAbort); reject(error); });
  });
}

/**
 * Charge la fiche complète d'une œuvre.
 * En cas de panne de la source, on se rabat sur la copie enregistrée dans la
 * collection (si elle existe) plutôt que d'afficher une erreur.
 */
export async function loadItem(source, id, signal) {
  const saved = findItem(source, id);
  // V7 : fiche déjà demandée quand le doigt s'est posé sur son affiche (warmItem) → on reprend cette demande
  const warm = warming.get(`${source}:${id}`);
  if (warm) {
    warming.delete(`${source}:${id}`);
    const early = await untilAborted(warm, signal);
    if (early) return early;
  }
  try {
    let item;
    if (source === 'tvmaze') item = await loadSeries(id, signal);
    else if (source === 'tvmaze-imdb') item = await loadSeries(await tvmaze.idFromImdb(id, signal), signal);
    else if (source === 'jikan') item = await loadAnime(id, signal);
    else if (source === 'wikidata') item = await wikidata.getFilm(id, signal);
    else if (source === 'itunes') {
      const cached = recall(source, id);
      item = cached?.title ? cached : await itunes.getMovie(id, signal);
    } else throw new Error('Source inconnue');
    return remember({ ...item, offline: false });
  } catch (error) {
    if (isAbort(error)) throw error;
    const fallback = saved || recall(source, id);
    if (fallback?.title) return { ...fallback, offline: true };
    throw error;
  }
}

/**
 * Film iTunes : va chercher sur Wikidata ce qu'iTunes ne donne pas
 * (pays de production, genres détaillés). Renvoie les champs à compléter.
 */
export async function enrichFromWikidata(item, signal) {
  if (item.source !== 'itunes' || item.countries?.length) return null;
  try {
    const facts = item.wikidataId
      ? await wikidata.getFilmFacts(item.wikidataId, signal)
      : await wikidata.findFilmFacts(item.title, item.year, signal);
    if (!facts) return null;
    const patch = {};
    if (facts.countries.length) patch.countries = facts.countries;
    if (facts.genres.length > (item.genres?.length || 0)) patch.genres = facts.genres;
    if (!item.runtime && facts.runtime) patch.runtime = facts.runtime;
    if (!Object.keys(patch).length) return null;
    remember({ ...item, ...patch });
    return patch;
  } catch (error) {
    if (!isAbort(error)) console.warn('[Wikidata] complément indisponible :', error.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
//  Séries : numérotation (origine / Netflix…) et épisodes ajoutés à la main
// ---------------------------------------------------------------------------
const altListsCache = new Map(); // id TVMaze → listes alternatives (pendant la visite)
const altEpisodesCache = new Map(); // id de liste → épisodes alternatifs

async function cached(map, key, load) {
  if (!map.has(key)) map.set(key, load().catch((error) => { map.delete(key); throw error; }));
  return map.get(key);
}

/**
 * Une série déjà chargée pendant la visite est-elle encore rangée comme ma copie enregistrée (même numérotation,
 * mêmes épisodes ajoutés à la main) ? Sinon, ses numéros ne sont plus ceux de mes notes : il faut la recharger.
 */
export function matchesSaved(show, saved) {
  if (!saved || saved.type !== 'serie' || !show?.numbering) return true;
  return (!saved.numbering || saved.numbering === show.numbering)
    && JSON.stringify(saved.custom_episodes || []) === JSON.stringify(show.customs || []);
}

/**
 * Fiche complète d'une série TVMaze, dans la bonne numérotation :
 *   - `numbering` imposé (sélecteur de la fiche), sinon le choix enregistré,
 *     sinon la règle de numbering.js (Netflix par défaut si rien n'est noté) ;
 *   - les épisodes ajoutés à la main (items.custom_episodes) qui manquent à la source.
 * La fiche renvoyée indique :
 *   numbering  : clé choisie ('original' ou 'alt:17')
 *   numberings : [{ key, label, seasonCount, episodeCount }] (au moins l'origine)
 *   originalSeasons : saisons d'origine (pour convertir les notes)
 *   customs    : épisodes ajoutés à la main pris en compte
 * Si les listes alternatives ne répondent pas, on reste sur l'origine ; sauf si c'est l'une d'elles qui est
 * demandée ou enregistrée : on lève une erreur, car mes notes seraient lues avec les mauvais numéros.
 */
export async function loadSeries(id, signal, { numbering = null } = {}) {
  const base = await tvmaze.patient(() => tvmaze.getShow(id, signal), signal);
  const original = withOwnIds(base.seasons);
  const options = [{ key: ORIGINAL, label: 'Diffusion d’origine', streaming: false, list: original }];
  let missing = false; // une liste n'a pas répondu
  try {
    const lists = await cached(altListsCache, String(id), () => tvmaze.patient(() => tvmaze.alternateLists(id, signal), signal));
    for (const list of lists) {
      try {
        const alt = buildAlternate(original, await cached(altEpisodesCache, list.id, () => tvmaze.patient(() => tvmaze.alternateEpisodes(list.id, signal), signal)));
        if (alt) options.push({ key: altKey(list.id), label: list.label, streaming: list.streaming, list: alt });
      } catch (error) { if (isAbort(error)) throw error; missing = true; }
    }
  } catch (error) { if (isAbort(error)) throw error; missing = true; /* numérotations alternatives indisponibles */ }

  const saved = findItem('tvmaze', id);
  const hasRows = !!saved && ratingsOf(saved.id).some((row) => row.season != null && row.season !== 0);
  const kept = numbering || (state.v5 ? saved?.numbering : null);
  if (missing && kept && !options.some((o) => o.key === kept)) throw new Error('La numérotation de cette série ne répond pas pour le moment');
  const wanted = numbering || chooseNumbering({ saved, options, hasRows, canStore: state.v5 });
  const chosen = options.find((o) => o.key === wanted) || options[0];
  const { seasons } = mergeCustom(chosen.list, saved?.custom_episodes);
  return {
    ...base,
    seasons,
    upcomingSeasons: chosen.key === ORIGINAL ? base.upcomingSeasons : [],
    numbering: chosen.key,
    customs: saved?.custom_episodes || null,
    numberings: options.map((o) => ({ key: o.key, label: o.label, seasonCount: describe(o.list).seasons, episodeCount: describe(o.list).episodes })),
    originalSeasons: original,
    alternates: Object.fromEntries(options.map((o) => [o.key, o.list])),
  };
}

// ---------------------------------------------------------------------------
//  Animes trouvés par Jikan
// ---------------------------------------------------------------------------
/**
 * Fiche d'un anime Jikan. Quand l'œuvre existe aussi sur TVMaze (série) ou
 * Wikidata (film), on renvoie { redirect: { source, id } } : la fiche s'ouvre
 * alors à sa vraie adresse (épisodes TVMaze, dates de sortie, acteurs…).
 * Sinon, fiche construite avec Jikan seul (épisodes en une saison).
 */
async function loadAnime(id, signal) {
  const anime = await jikan.getAnime(id, signal);
  const names = new Set(anime.altTitles.map(compact).filter(Boolean));
  const sameYear = (year) => !anime.year || !year || Math.abs(anime.year - year) <= 1;
  if (anime.type === 'serie') {
    for (const title of anime.altTitles.slice(0, 3)) {
      const show = await tvmaze.singleSearch(title, signal).catch((error) => { if (isAbort(error)) throw error; return null; });
      if (show && sameYear(show.year) && (show.genres.includes('Anime') || names.has(compact(show.title)))) {
        return { ...anime, redirect: { source: 'tvmaze', id: show.source_id } };
      }
    }
    const episodes = [];
    for (let page = 1; page <= 12; page += 1) {
      const part = await jikan.animeEpisodes(id, page, signal).catch((error) => { if (isAbort(error)) throw error; return null; });
      if (!part) break;
      episodes.push(...part.episodes);
      if (!part.hasNext) break;
    }
    const list = episodes.length ? episodes : Array.from({ length: anime.episodesCount || 0 }, (_, i) => ({ number: i + 1, title: `Épisode ${i + 1}` }));
    anime.seasons = list.length ? [{ number: 1, name: null, year: anime.year ? String(anime.year) : null, episodes: list.map((ep) => ({
      id: null, ids: [], number: ep.number, title: ep.title, airdate: ep.airdate || null, runtime: anime.runtime, summary: null, recap: ep.recap, filler: ep.filler,
    })) }] : [];
    anime.specials = [];
    anime.upcomingSeasons = [];
    return anime;
  }
  // film d'anime : on préfère la fiche Wikidata (pays, durée, résumé Wikipédia)
  for (const title of anime.altTitles.slice(0, 2)) {
    const found = await wikidata.searchTitles(title, signal).catch((error) => { if (isAbort(error)) throw error; return []; });
    const film = found.find((f) => f.type === 'film' && sameYear(f.year) && [f.title, ...(f.altTitles || [])].some((t) => names.has(compact(t))));
    if (film) return { ...anime, redirect: { source: film.source, id: film.source_id } };
  }
  return anime;
}
