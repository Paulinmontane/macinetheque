// ============================================================================
//  TMDB pour « Pour toi » (V6 mission 3). Trois rôles, tous en arrière-plan et sans jamais
//  bloquer le site : si TMDB est coupé ou si la clé manque, rien de tout ça ne tourne et
//  le moteur d'avant (Wikidata + TVMaze) fait son travail.
//
//  1. ensureTmdb : pour chaque œuvre ENREGISTRÉE, retrouve son fiche TMDB une seule fois
//     (identifiant, thèmes = mots-clés, note du public) et la range dans la table item_tmdb.
//  2. fetchTmdbCandidates : de nouvelles œuvres à proposer — les « œuvres proches » de mes
//     films préférés (tournantes d'un rafraîchissement à l'autre), les œuvres de mes thèmes
//     préférés et les mieux notées de mes genres. Chaque candidat est ramené à une identité
//     que le site connaît déjà (film → identifiant Wikidata, série → identifiant TVMaze),
//     pour que notes, liste « à voir » et amis restent cohérents.
//  3. popularPicks / resolveLight : la grille « Choisis 5 films que tu adores » (démarrage à froid).
// ============================================================================
import * as tmdb from '../api/tmdb.js';
import * as tvmaze from '../api/tvmaze.js';
import { state, collection, loadTmdbRows, saveTmdbRows } from '../store.js';
import { remembered, rememberedEach, isAbort } from '../utils.js';
import { cleanKeywords } from './themes.js';
import { publicScore } from './profile.js';

/** Thèmes (mots-clés) d'une œuvre enregistrée, ou []. */
export const keywordsOf = (item) => state.tmdbRows.get(item.id)?.keywords || [];

export const SERIE_POOL = 12; // séries TMDB dont on charge la fiche (TVMaze limite le rythme)
export const FILM_POOL = 36; // films TMDB dont on charge la fiche
export const SEED_COUNT = 8; // « œuvres proches » de combien de mes œuvres préférées, par calcul
const KEYWORDS_ON_CARD = 12; // thèmes gardés par suggestion (le cache de suggestions reste léger)

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleepy = (signal) => { if (signal?.aborted) throw new DOMException('Annulé', 'AbortError'); };

// ---------------------------------------------------------------------------
//  1. Mes œuvres : thèmes et note du public, une seule fois par œuvre
// ---------------------------------------------------------------------------
let enrichRun = null;

/**
 * Complète, en arrière-plan, les œuvres qui n'ont pas encore de fiche TMDB (les mieux notées d'abord).
 * Une œuvre « introuvable » n'est pas redemandée avant 30 jours, une trouvée est mise à jour tous les 90 jours.
 * `onProgress(fait, total)` : avancement. Ne lève jamais d'erreur.
 */
export function ensureTmdb(onProgress = () => {}) {
  if (!tmdb.isEnabled()) return Promise.resolve(0);
  if (!enrichRun) enrichRun = enrich(onProgress).catch((error) => { console.warn('[TMDB] enrichissement interrompu :', error.message); return 0; }).finally(() => { enrichRun = null; });
  return enrichRun;
}

async function enrich(onProgress) {
  await loadTmdbRows();
  if (state.tmdb !== true) return 0; // migration pas collée : le site garde le moteur sans thèmes
  const now = Date.now();
  const stale = (row) => !row || now - Date.parse(row.checked_at) > (row.tmdb_id ? 90 : 30) * 86400000;
  const rating = new Map(collection().map((entry) => [entry.item.id, entry.rating ?? 0]));
  const todo = [...state.items.values()]
    .filter((item) => stale(state.tmdbRows.get(item.id)))
    .sort((a, b) => (rating.get(b.id) ?? -1) - (rating.get(a.id) ?? -1));
  if (!todo.length) return 0;
  let done = 0;
  let next = 0;
  let stop = false;
  const buffer = [];
  const flush = async () => { const rows = buffer.splice(0); if (rows.length) await saveTmdbRows(rows).catch((error) => console.warn('[TMDB] fiches non enregistrées :', error.message)); };
  onProgress(0, todo.length);
  const uid = state.user?.id; // déconnexion (ou autre compte) pendant l'enrichissement : on s'arrête
  const worker = async () => {
    while (next < todo.length && !stop && state.user?.id === uid) {
      const item = todo[next++];
      try {
        const found = await tmdb.findId(item);
        let row = { item_id: item.id, tmdb_id: null, keywords: [], rating_public: null, votes_public: null };
        if (found) {
          const details = await tmdb.getDetails(found.type, found.id, { credits: false }); // (thèmes et note seulement)
          const qid = item.wikidata_id || (item.source === 'wikidata' ? item.source_id : null);
          // les deux sources donnent un identifiant Wikidata et ils diffèrent : ce n'est pas la même œuvre
          if (!(qid && details.wikidata_id && details.wikidata_id !== qid)) {
            row = { item_id: item.id, tmdb_id: details.tmdb_id, keywords: cleanKeywords(details.keywords), rating_public: details.rating, votes_public: details.votes };
          }
        }
        buffer.push(row);
        if (buffer.length >= 10) await flush();
      } catch (error) {
        if (error.tmdbDown || error.status === 401) stop = true; // clé refusée ou source en pause : on réessaiera plus tard
        // autre panne passagère : cette œuvre sera réessayée une autre fois
      }
      done += 1;
      onProgress(done, todo.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await flush();
  return done;
}

// ---------------------------------------------------------------------------
//  Une fiche TMDB → un candidat que le site sait afficher et enregistrer
// ---------------------------------------------------------------------------
const popularityOf = (votes) => Math.min(1, Math.log1p(votes || 0) / Math.log1p(15000));
const shorten = (text, max) => (text && text.length > max ? `${text.slice(0, max - 1)}…` : text || '');

/** Fiche TMDB gardée 7 jours dans le navigateur (par paquets : une seule écriture pour tout un lot). */
async function detailsOf(type, ids, signal) {
  const found = await rememberedEach(`tmdb:fiches-${type}`, ids, 7, async (missing) => {
    const result = new Map();
    await Promise.all(missing.map(async (id) => {
      try {
        const details = await tmdb.getDetails(type, id, { signal });
        result.set(id, { ...details, overview: shorten(details.overview, 400), keywords: details.keywords.slice(0, 20) });
      } catch (error) { if (isAbort(error) && signal?.aborted) throw error; /* cette œuvre sera redemandée */ }
    }));
    return result;
  }, { max: 200 }).catch((error) => { if (isAbort(error)) throw error; return new Map(); });
  return found;
}

/** Champs ajoutés à chaque candidat qui vient de TMDB. */
function tmdbFields(details, extra = {}) {
  return {
    tmdb_id: details.tmdb_id,
    keywords: cleanKeywords(details.keywords).slice(0, KEYWORDS_ON_CARD),
    rating_public: details.rating,
    votes_public: details.votes,
    ...extra,
  };
}

/** Série TVMaze à partir de sa fiche TMDB (par IMDb, sinon TVDB) ; null si TVMaze ne la connaît pas. */
async function tvmazeShow(details, signal) {
  const keys = [['imdb', details.imdb_id], ['thetvdb', details.tvdb_id]].filter(([, value]) => value);
  for (const [kind, value] of keys) {
    const id = await remembered(`tmdb:tvmaze:${kind}:${value}`, 90, async () => { // l'identifiant d'une série ne change pas
      try { return await tvmaze.lookupShowId(kind, value, signal); } catch (error) { if (error.status === 404) return null; throw error; }
    }).catch((error) => { if (isAbort(error)) throw error; return undefined; });
    if (id) return remembered(`tvmaze:serie:${id}`, 3, () => tvmaze.getShowLight(id, signal));
  }
  return null;
}

/**
 * Fiche TMDB → candidat { source, source_id, … } ou null si on ne sait pas retrouver l'œuvre sous une identité
 * connue du site (film : identifiant Wikidata ; série : TVMaze). `extra` : champs à ajouter (recFrom…).
 */
export async function toCandidate(details, signal, extra = {}) {
  sleepy(signal);
  if (details.type === 'film') {
    if (!/^Q\d+$/.test(details.wikidata_id || '') || !details.poster_path || !details.title) return null;
    return {
      source: 'wikidata', source_id: details.wikidata_id, wikidata_id: details.wikidata_id, type: 'film',
      title: details.title, year: details.year, countries: details.countries, genres: details.genres,
      directors: details.directors, actors: details.actors, runtime: details.runtime,
      poster_url: tmdb.imageUrl(details.poster_path, 'w500'), thumb_url: tmdb.imageUrl(details.poster_path, 'w342'),
      summary_fr: details.overview || null, summary_original: null, detailed: true, // affiche et résumé viennent déjà de TMDB
      popularity: popularityOf(details.votes), audienceRating: details.rating,
      ...tmdbFields(details, extra),
    };
  }
  const show = await tvmazeShow(details, signal);
  if (!show?.source_id) return null;
  if (!['Scripted', 'Animation'].includes(show.showType) || (show.genres || []).includes('Adulte')) return null; // comme le moteur d'avant : pas d'émissions
  if (show.runtime && show.runtime < 15) return null;
  const poster = show.poster_url || tmdb.imageUrl(details.poster_path, 'w500');
  if (!poster) return null;
  return {
    ...show, directors: details.directors, actors: details.actors,
    poster_url: poster, thumb_url: show.thumb_url || tmdb.imageUrl(details.poster_path, 'w342'),
    summary_fr: details.overview || show.summary_fr || null,
    popularity: popularityOf(details.votes), audienceRating: show.audienceRating ?? details.rating,
    ...tmdbFields(details, extra),
  };
}

// ---------------------------------------------------------------------------
//  2. Candidats : œuvres proches, thèmes aimés, meilleures de mes genres
// ---------------------------------------------------------------------------
/** Mélange (Fisher–Yates) avec un générateur au choix : les tests le fixent. */
function shuffled(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
  return copy;
}

/** Mes œuvres préférées qui ont une fiche TMDB : [{ tmdb_id, type, title }], les mieux notées d'abord. */
export function favouriteSeeds(profile, rng = Math.random, count = SEED_COUNT) {
  const liked = collection()
    .filter((entry) => entry.rating != null && entry.rating > (profile.center ?? 3) + 0.4 && state.tmdbRows.get(entry.item.id)?.tmdb_id)
    .sort((a, b) => b.rating - a.rating || String(b.lastWatched).localeCompare(String(a.lastWatched)))
    .slice(0, count * 2)
    .map((entry) => ({ tmdb_id: state.tmdbRows.get(entry.item.id).tmdb_id, type: entry.item.type, title: entry.item.title }));
  // + les œuvres de départ choisies avec « plus comme ça » (écran « Choisis 5 films »)
  const picked = [...state.dismissed.values()]
    .filter((row) => row.kind === 'more' && row.facets?.tmdb_id)
    .map((row) => ({ tmdb_id: row.facets.tmdb_id, type: row.type, title: row.title }));
  const seen = new Set();
  return shuffled([...liked, ...picked], rng).filter((seed) => !seen.has(`${seed.type}:${seed.tmdb_id}`) && seen.add(`${seed.type}:${seed.tmdb_id}`)).slice(0, count);
}

/** Identifiants TMDB (« film:550 », « serie:1396 » : films et séries ont leur propre numérotation) de tout ce que je connais déjà. */
export function knownTmdbIds() {
  const known = new Set();
  for (const [itemId, row] of state.tmdbRows) { const item = state.items.get(itemId); if (row.tmdb_id && item) known.add(`${item.type}:${row.tmdb_id}`); }
  for (const row of state.dismissed.values()) if (row.facets?.tmdb_id) known.add(`${row.type}:${row.facets.tmdb_id}`);
  return known;
}

/**
 * Cherche des candidats chez TMDB.
 *   profile : mon profil (profile.js)     seeds : { genres, themes, cold } (seedsOf)
 *   options : { signal, rng, defaultGenres }
 * Renvoie { candidates, failures }. Ne lève pas d'erreur sauf annulation : TMDB en panne → { candidates: [], failures: 1 }.
 */
export async function fetchTmdbCandidates(profile, seeds, { signal, rng = Math.random, defaultGenres = [] } = {}) {
  if (!tmdb.isEnabled() || tmdb.isDown()) return { candidates: [], failures: 0 };
  let failures = 0;
  const safe = async (promise) => { try { return await promise; } catch (error) { if (isAbort(error) && signal?.aborted) throw error; failures += 1; return []; } };
  const known = knownTmdbIds();
  const pool = new Map(); // « type:id » → { …liste, hits, from: [titres de mes œuvres] }
  const add = (list, from) => {
    for (const entry of list) {
      const key = `${entry.type}:${entry.tmdb_id}`;
      if (known.has(key) || !entry.poster_path || entry.votes < 100) continue;
      const old = pool.get(key) || { ...entry, hits: 0, from: [] };
      old.hits += 1;
      if (from && !old.from.includes(from)) old.from.push(from);
      pool.set(key, old);
    }
  };

  // a) les œuvres proches de mes œuvres préférées (une partie différente à chaque calcul)
  const favourites = favouriteSeeds(profile, rng);
  const genreNames = seeds.cold || !seeds.genres.length ? defaultGenres : seeds.genres;
  const tasks = favourites.map((seed) => safe(tmdb.recommendations(seed.type, seed.tmdb_id, { signal })).then((list) => add(list, seed.title)));
  // b) les œuvres de mes thèmes préférés
  for (const theme of seeds.themes || []) {
    tasks.push(safe((async () => {
      const id = await remembered(`tmdb:motcle:${theme}`, 60, () => tmdb.keywordId(theme, { signal }));
      if (!id) return [];
      const [films, series] = await Promise.all(['film', 'serie'].map((type) => tmdb.discover(type, { keyword: id, minVotes: 200 }, { signal }).catch((error) => { if (isAbort(error) && signal?.aborted) throw error; failures += 1; return []; })));
      return [...films, ...series];
    })()).then((list) => add(list, null)));
  }
  // c) les mieux notées de mes genres préférés
  for (const name of genreNames) {
    for (const type of ['film', 'serie']) {
      const id = tmdb.genreId(name, type);
      if (id) tasks.push(safe(tmdb.discover(type, { genre: id, minVotes: type === 'film' ? 1500 : 500 }, { signal })).then((list) => add(list, null)));
    }
  }
  await Promise.all(tasks);
  sleepy(signal);
  if (!pool.size) return { candidates: [], failures };

  // On ne charge la fiche que des plus prometteurs : cités par plusieurs de mes œuvres, de mes genres, bien notés.
  const maxGenre = Math.max(0.05, ...[...profile.genres.values()].map((facet) => facet.w));
  const pre = (entry) => {
    const genre = entry.genres.length ? entry.genres.reduce((sum, name) => sum + (profile.genres.get(name)?.w ?? 0) / maxGenre, 0) / entry.genres.length : 0;
    const quality = publicScore({ rating_public: entry.rating, votes_public: entry.votes }) ?? 6.5;
    return entry.hits * 0.8 + 1.5 * genre + (quality - 6.5) / 2 + popularityOf(entry.votes) * 0.5;
  };
  const best = (type, max) => [...pool.values()].filter((entry) => entry.type === type).sort((a, b) => pre(b) - pre(a)).slice(0, max);
  const picks = { film: best('film', FILM_POOL), serie: best('serie', SERIE_POOL) };
  const details = { film: await detailsOf('film', picks.film.map((entry) => entry.tmdb_id), signal), serie: await detailsOf('serie', picks.serie.map((entry) => entry.tmdb_id), signal) };

  const candidates = [];
  let slow = 0;
  for (const type of ['film', 'serie']) {
    for (const entry of picks[type]) {
      sleepy(signal);
      const fiche = details[type].get(entry.tmdb_id);
      if (!fiche) { failures += 1; continue; }
      try {
        if (type === 'serie' && slow++) await wait(160); // TVMaze accepte ~20 requêtes par 10 secondes
        const candidate = await toCandidate(fiche, signal, { recFrom: entry.from.slice(0, 3) });
        if (candidate) candidates.push(candidate);
      } catch (error) { if (isAbort(error)) throw error; failures += 1; }
    }
  }
  return { candidates, failures };
}

// ---------------------------------------------------------------------------
//  3. Démarrage à froid : « Choisis 5 films ou séries que tu adores »
// ---------------------------------------------------------------------------
/**
 * Des œuvres très connues à proposer au premier lancement (un genre au choix, ou tous).
 * Renvoie [{ tmdb_id, type, title, year, poster_path, genres }] (affiches seulement, rien n'est encore enregistré).
 */
export async function popularPicks(genre = '', { signal } = {}) {
  if (!tmdb.isEnabled()) return [];
  const load = async (type, pages) => {
    const genreId = genre ? tmdb.genreId(genre, type) : undefined;
    if (genre && !genreId) return []; // genre sans équivalent TMDB de ce côté (Horreur, Thriller, Romance en séries) : pas de liste « tous genres » à la place
    const lists = await Promise.all(Array.from({ length: pages }, (_, i) => tmdb.discover(type, {
      genre: genreId, minVotes: type === 'film' ? 3000 : 1000, sort: 'vote_count.desc', page: i + 1,
    }, { signal }).catch((error) => { if (isAbort(error) && signal?.aborted) throw error; return []; })));
    const seen = new Set(); // (le classement peut bouger entre deux pages : une œuvre peut revenir)
    return lists.flat().filter((entry) => !seen.has(entry.tmdb_id) && seen.add(entry.tmdb_id));
  };
  const [films, series] = await Promise.all([load('film', 2), load('serie', 1)]);
  const out = [];
  for (let i = 0; i < Math.max(films.length, series.length); i += 1) {
    if (films[i]) out.push(films[i]);
    if (i % 2 === 0 && series[i / 2]) out.push(series[i / 2]);
  }
  return out.slice(0, 30);
}

/** Une œuvre choisie dans la grille → candidat complet (avec son identité Wikidata / TVMaze), ou null. */
export async function resolveLight(light, { signal } = {}) {
  const details = await tmdb.getDetails(light.type, light.tmdb_id, { signal });
  return toCandidate(details, signal, { start: true });
}
