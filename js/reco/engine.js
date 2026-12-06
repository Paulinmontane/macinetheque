// ============================================================================
//  Moteur de suggestions (page « Pour toi »). Aucune clé API : il n'utilise
//  que les sources déjà employées par le site.
//
//  1. ensureCredits : complète les œuvres déjà enregistrées avec leurs
//     réalisateurs et acteurs principaux (une seule fois par œuvre).
//  2. loadSuggestions : calcule mon profil de goûts, puis va chercher des
//     œuvres candidates —
//       films  : Wikidata (même réalisateur, mêmes acteurs, mêmes genres),
//       séries : TVMaze (autres séries de mes acteurs préférés) + les séries
//                les plus connues, triées selon mes genres.
//     Le résultat est gardé ~24 h dans Supabase pour une ouverture rapide.
//  3. rank : classe les candidats avec le profil du moment (recalculé à
//     chaque nouvelle note), en retirant ce que j'ai déjà vu, mis « à voir »
//     ou refusé.
//  4. (V5 « social ») avis des amis : les œuvres notées 4–5★ par mes amis
//     (fonction friends_loved, pondérée par notre compatibilité) donnent un
//     bonus aux candidats, et rejoignent la liste. Poids réglable :
//     state.prefs.friendsWeight = 0 (coupé), 1 (faible), 2 (normal), 3 (fort).
// ============================================================================
import * as wikidata from '../api/wikidata.js';
import * as tvmaze from '../api/tvmaze.js';
import { normalize, isAbort, remembered } from '../utils.js';
import { sb } from '../supabase.js';
import { state, collection, updateItem, readSuggestionsCache, writeSuggestionsCache } from '../store.js';
import { buildProfile, seedsOf, scoreCandidate, diversify } from './profile.js';

const CACHE_HOURS = 24;
const FILM_POOL = 48; // nombre de films candidats dont on charge la fiche
const SERIE_POOL = 14; // nombre de séries « populaires » dont on charge la fiche
// Sans assez de notes : genres servant à proposer des films populaires variés.
const DEFAULT_GENRES = ['Action', 'Comédie', 'Science-fiction', 'Aventure'];
// Genres très vastes : on exige des films plus connus (requête plus rapide).
const BIG_GENRES = new Set(['Drame', 'Comédie']);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const keyOf = (item) => `${item.source}:${item.source_id}`;

/** Mon profil de goûts du moment. */
export function currentProfile() {
  return buildProfile({
    entries: collection(),
    watchlist: [...state.watchlist.keys()].map((id) => state.items.get(id)).filter(Boolean),
    dismissed: [...state.dismissed.values()],
  });
}

// ---------------------------------------------------------------------------
//  1. Réalisateurs / acteurs / identifiant Wikidata des œuvres enregistrées
// ---------------------------------------------------------------------------
let creditsRun = null;

/**
 * Complète les œuvres qui n'ont pas encore ces informations (credits_at vide).
 * `onProgress(fait, total)` permet d'afficher l'avancement.
 */
export function ensureCredits(signal, onProgress = () => {}) {
  if (!creditsRun) creditsRun = completeCredits(signal, onProgress).finally(() => { creditsRun = null; });
  return creditsRun;
}

async function completeCredits(signal, onProgress) {
  const todo = [...state.items.values()].filter((item) => !item.credits_at);
  if (!todo.length) return;
  let done = 0;
  const step = () => { done += 1; onProgress(done, todo.length); };
  const stamp = () => new Date().toISOString();
  onProgress(0, todo.length);

  // ---- films : identifiant Wikidata, puis réalisateurs + acteurs en une requête groupée
  const films = todo.filter((item) => item.type === 'film');
  const ids = new Map(); // id de l'œuvre → identifiant Wikidata
  for (const film of films) {
    if (signal?.aborted) return;
    let qid = film.wikidata_id || (film.source === 'wikidata' ? film.source_id : null);
    if (!qid) { // film venu d'iTunes : on le retrouve par son titre et son année
      try { qid = await wikidata.findFilmId(film.title, film.year, signal); } catch (error) { if (isAbort(error)) return; qid = undefined; }
    }
    if (qid === undefined) { step(); continue; } // panne passagère : on réessaiera une autre fois
    if (!qid) { await updateItem(film.id, { credits_at: stamp() }).catch(() => {}); step(); continue; } // introuvable : inutile d'insister
    ids.set(film.id, qid);
  }
  if (ids.size) {
    try {
      const credits = await wikidata.getCredits([...new Set(ids.values())], signal);
      for (const [itemId, qid] of ids) {
        const found = credits.get(qid);
        if (!found) { step(); continue; } // son paquet n'a pas répondu : on réessaiera une autre fois
        await updateItem(itemId, { wikidata_id: qid, directors: found.directors, actors: found.actors, credits_at: stamp() }).catch(() => {});
        step();
      }
    } catch (error) {
      if (isAbort(error)) return;
      console.warn('[Suggestions] réalisateurs/acteurs indisponibles pour le moment :', error.message);
      for (let i = 0; i < ids.size; i += 1) step();
    }
  }

  // ---- séries : acteurs principaux (TVMaze), 3 à la fois avec une petite pause (TVMaze limite le rythme)
  const series = todo.filter((item) => item.type === 'serie' && item.source === 'tvmaze');
  let next = 0;
  const worker = async () => {
    while (next < series.length && !signal?.aborted) {
      const serie = series[next++];
      try {
        const actors = await tvmaze.getCast(serie.source_id, signal);
        await updateItem(serie.id, { actors, credits_at: stamp() }).catch(() => {});
      } catch (error) {
        if (isAbort(error)) return;
        if (error.status === 404) await updateItem(serie.id, { credits_at: stamp() }).catch(() => {});
      }
      step();
      await wait(250);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  // séries venues d'ailleurs (animes Jikan) : pas d'acteurs connus, on n'insiste pas
  for (const other of todo.filter((item) => item.type === 'serie' && item.source !== 'tvmaze')) {
    await updateItem(other.id, { credits_at: stamp() }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
//  2. Recherche des œuvres candidates
// ---------------------------------------------------------------------------

/** Vrai si l'œuvre est déjà notée, déjà « à voir » ou déjà refusée. */
export function isExcluded(candidate) {
  if (state.dismissed.has(keyOf(candidate))) return true;
  const title = normalize(candidate.title);
  for (const item of state.items.values()) {
    if (item.source === candidate.source && item.source_id === String(candidate.source_id)) return true;
    if (candidate.wikidata_id && (item.wikidata_id === candidate.wikidata_id || (item.source === 'wikidata' && item.source_id === candidate.wikidata_id))) return true;
    // même titre, même type, même année à un an près (ex. film enregistré depuis iTunes)
    if (item.type === candidate.type && normalize(item.title) === title
      && (!item.year || !candidate.year || Math.abs(item.year - candidate.year) <= 1)) return true;
  }
  return false;
}

/** Lance plusieurs recherches en parallèle ; une recherche en panne ne bloque pas les autres. */
async function settle(tasks, signal) {
  const results = await Promise.allSettled(tasks);
  if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
  let failures = 0;
  const values = results.map((result) => {
    if (result.status === 'fulfilled') return result.value;
    failures += 1;
    console.warn('[Suggestions] une source ne répond pas :', result.reason?.message);
    return [];
  });
  return { values, failures };
}

/** Films candidats (Wikidata). */
async function fetchFilms(profile, seeds, signal) {
  const genreNames = seeds.cold || !seeds.genres.length ? DEFAULT_GENRES : seeds.genres;
  const { values, failures } = await settle([
    wikidata.filmsBySeeds('director', seeds.directors, signal, { minLinks: 10, limit: 50 }),
    wikidata.filmsBySeeds('actor', seeds.actors, signal, { minLinks: 20, limit: 50 }),
    ...genreNames.map((name) => wikidata.filmsBySeeds('genre', [wikidata.GENRE_IDS[name]], signal, { minLinks: BIG_GENRES.has(name) ? 80 : 55, limit: 30 })),
  ], signal);

  // Un même film peut sortir de plusieurs recherches : on fusionne.
  const found = new Map(); // identifiant Wikidata → { links, actors: [identifiants des acteurs aimés] }
  const note = (rows, kind) => {
    for (const row of rows) {
      if (!found.has(row.qid)) found.set(row.qid, { qid: row.qid, links: row.links, directors: new Set(), actors: new Set() });
      const film = found.get(row.qid);
      film.links = Math.max(film.links, row.links);
      if (kind === 'director') film.directors.add(row.seed);
      if (kind === 'actor') film.actors.add(row.seed);
    }
  };
  note(values[0], 'director');
  note(values[1], 'actor');
  values.slice(2).forEach((rows) => note(rows, 'genre'));

  // On ne charge la fiche que des plus prometteurs : ceux liés à un réalisateur
  // ou un acteur aimé d'abord, puis les plus connus.
  const weightOf = (map, id) => Math.max(0, map.get(id)?.w || 0);
  const shortlist = [...found.values()]
    .filter((film) => !isExcluded({ source: 'wikidata', source_id: film.qid, wikidata_id: film.qid, type: 'film', title: '' }))
    .map((film) => ({
      ...film,
      rough: 3 * [...film.directors].reduce((sum, id) => sum + weightOf(profile.directors, id), 0)
        + 2 * [...film.actors].reduce((sum, id) => sum + weightOf(profile.actors, id), 0)
        + Math.min(film.links, 120) / 120,
    }))
    .sort((a, b) => b.rough - a.rough)
    .slice(0, FILM_POOL);

  const facts = await wikidata.getFilmsFacts(shortlist.map((film) => film.qid), signal, { keep: true });
  const films = [];
  for (const film of shortlist) {
    const fact = facts.get(film.qid);
    if (!fact) continue;
    films.push({
      source: 'wikidata', source_id: film.qid, wikidata_id: film.qid, type: 'film',
      title: fact.title, year: fact.year, countries: fact.countries, genres: fact.genres,
      directors: fact.directors.slice(0, 3),
      // acteurs : ceux que j'aime et qui jouent dans ce film (la distribution
      // complète sera ajoutée si j'enregistre l'œuvre)
      actors: [...film.actors].map((id) => ({ id, name: profile.actors.get(id)?.name || '' })),
      runtime: fact.runtime, poster_url: fact.commonsImage, thumb_url: fact.commonsImage,
      summary_fr: null, summary_original: null, wiki: fact.wiki,
      popularity: Math.min(fact.links, 120) / 120,
    });
  }
  return { films, failures };
}

/** Séries candidates (TVMaze + séries les plus connues). */
async function fetchSeries(profile, seeds, signal) {
  const series = new Map(); // identifiant TVMaze → série
  let failures = 0;
  const keep = (show, extra = {}) => {
    if (!show?.source_id || series.has(show.source_id) || isExcluded(show)) return;
    if (!['Scripted', 'Animation'].includes(show.showType)) return; // pas d'émissions, de documentaires…
    if (!show.poster_url || (show.genres || []).includes('Adulte')) return;
    if (show.runtime && show.runtime < 15) return; // pas de mini-épisodes ni de bonus
    series.set(show.source_id, {
      ...show, directors: [], actors: [],
      // popularité : poids TVMaze (0-100) et note des spectateurs (sur 10)
      popularity: (extra.links ? Math.min(extra.links, 120) / 120 : (show.popularity || 0) / 40 * 0.7)
        + (show.audienceRating ? Math.max(0, show.audienceRating - 7) * 0.15 : 0),
      ...extra,
    });
  };

  // Les fiches TVMaze bougent peu : elles sont gardées 3 jours dans le navigateur
  // (« Rafraîchir » ne redemande rien). On ne patiente entre deux demandes que
  // si TVMaze a vraiment été appelé.
  let asked = false;
  const fromTvmaze = (key, load) => remembered(`tvmaze:${key}`, 3, () => { asked = true; return load(); });
  const politeWait = async (ms) => { if (asked) await wait(ms); asked = false; };

  // a) les autres séries des acteurs de mes séries préférées
  for (const actorId of seeds.tvActors) {
    try {
      const shows = await fromTvmaze(`acteur:${actorId}`, () => tvmaze.castCredits(actorId, signal));
      for (const show of shows) {
        if ((show.audienceRating || 0) < 6.5) continue; // « bien notées » seulement
        keep(show, { actors: [{ id: actorId, name: profile.actors.get(actorId)?.name || '' }] });
        const known = series.get(show.source_id);
        if (known && !known.actors.some((a) => a.id === actorId)) known.actors.push({ id: actorId, name: profile.actors.get(actorId)?.name || '' });
      }
    } catch (error) {
      if (isAbort(error)) throw error;
      failures += 1;
    }
    await politeWait(120);
  }

  // b) les séries les plus connues, triées d'abord selon mes genres préférés
  try {
    const pool = await wikidata.popularSeries(signal);
    const rough = pool
      .filter((serie) => !serie.forKids && !series.has(serie.tvmazeId)
        && !isExcluded({ source: 'tvmaze', source_id: serie.tvmazeId, type: 'serie', title: serie.title, year: serie.year }))
      .map((serie) => ({ serie, score: scoreCandidate({ ...serie, type: 'serie', popularity: Math.min(serie.links, 120) / 120 }, profile).score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, SERIE_POOL);
    for (const { serie } of rough) {
      if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
      try {
        keep(await fromTvmaze(`serie:${serie.tvmazeId}`, () => tvmaze.getShowLight(serie.tvmazeId, signal)), { links: serie.links });
      } catch (error) {
        if (isAbort(error)) throw error;
        failures += 1;
      }
      await politeWait(160); // TVMaze accepte ~20 requêtes par 10 secondes
    }
  } catch (error) {
    if (isAbort(error)) throw error;
    console.warn('[Suggestions] séries populaires indisponibles :', error.message);
    failures += 1;
  }
  return { series: [...series.values()], failures };
}

// Copie des dernières suggestions dans le navigateur : la page « Pour toi »
// s'affiche tout de suite, avant même la réponse de Supabase.
const localKey = () => `macinetheque:suggestions:${state.user?.id || ''}`;
function readLocal() {
  try {
    const data = JSON.parse(localStorage.getItem(localKey()) || 'null');
    return data?.payload?.candidates?.length ? data : null;
  } catch { return null; }
}
function writeLocal(row) {
  try { localStorage.setItem(localKey(), JSON.stringify(row)); } catch { /* stockage plein ou indisponible */ }
}

/**
 * Dernières suggestions gardées (navigateur, sinon Supabase), même anciennes :
 * { candidates, generatedAt, seedsKey } ou null. Jamais d'erreur.
 */
export async function cachedSuggestions() {
  let row = readLocal();
  if (!row) {
    try {
      row = await readSuggestionsCache();
      if (row?.payload?.candidates?.length) writeLocal(row); else row = null;
    } catch (error) { console.warn('[Suggestions] cache illisible :', error.message); row = null; }
  }
  return row ? { candidates: row.payload.candidates, generatedAt: row.generated_at, seedsKey: row.seeds_key } : null;
}

/**
 * Vrai si des suggestions gardées sont encore bonnes : moins de 24 h, et mes
 * goûts principaux n'ont pas changé depuis. (Complète d'abord les réalisateurs
 * et acteurs des œuvres enregistrées, en arrière-plan.)
 */
export async function isCacheFresh(cached, signal) {
  if (!cached) return false;
  await ensureCredits(signal);
  const seeds = seedsOf(currentProfile(), wikidata.GENRE_IDS);
  const age = (Date.now() - new Date(cached.generatedAt).getTime()) / 3600000;
  return age < CACHE_HOURS && cached.seedsKey === seeds.key;
}

/**
 * Calcule de nouvelles suggestions en interrogeant les sources (films et
 * séries en parallèle), puis les garde (navigateur + Supabase).
 *   onStep   : (texte) => … pour afficher où on en est
 *   onUpdate : ({ candidates }) => … appelé dès qu'une partie est prête
 */
// champs complétés après coup sur les cartes (affiche, résumé, traduction)
const DETAIL_FIELDS = ['poster_url', 'thumb_url', 'summary_fr', 'summary_original', 'blurb_fr', 'detailed'];
let running = null; // calcul en cours : il continue même si on quitte la page
const watchers = new Set(); // pages qui suivent le calcul en cours
let last = { step: null, partial: null }; // où en est le calcul (pour une page qui le rejoint)

export function loadSuggestions({ signal, onStep = () => {}, onUpdate = () => {} } = {}) {
  const watcher = { onStep, onUpdate };
  watchers.add(watcher);
  signal?.addEventListener('abort', () => watchers.delete(watcher), { once: true });
  // Un seul calcul à la fois. Quitter la page ne l'arrête pas : il se termine
  // en arrière-plan et garde son résultat, prêt pour la prochaine visite.
  if (running) { // on rejoint un calcul déjà lancé : on montre tout de suite où il en est
    if (last.step) onStep(last.step);
    if (last.partial?.candidates.length) onUpdate(last.partial);
  } else {
    last = { step: null, partial: null };
    running = compute().finally(() => { running = null; watchers.clear(); });
  }
  if (!signal) return running;
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Annulé', 'AbortError')), { once: true });
    running.then(resolve, reject);
  });
}

async function compute() {
  const step = (text) => { last.step = text; watchers.forEach((w) => w.onStep(text)); };
  const onUpdate = (partial) => { last.partial = partial; watchers.forEach((w) => w.onUpdate(partial)); };
  const uid = state.user?.id;
  const signal = undefined; // pas d'annulation : le calcul va jusqu'au bout
  // Affiches et résumés déjà récupérés pour les suggestions précédentes : ils sont
  // repris tels quels (sinon chaque carte les redemanderait à Wikipédia et au
  // traducteur après « Rafraîchir », ce qui prenait de longues secondes).
  const previous = new Map((readLocal()?.payload?.candidates || []).map((c) => [keyOf(c), c]));
  const withDetails = (list) => {
    for (const candidate of list) {
      const old = previous.get(keyOf(candidate));
      if (!old) continue;
      for (const field of DETAIL_FIELDS) if (candidate[field] == null && old[field] != null) candidate[field] = old[field];
    }
    return list;
  };
  await ensureCredits(signal, (done, total) => step(`Analyse de ta collection… ${done}/${total}`));
  const onStep = step;
  const profile = currentProfile();
  const seeds = seedsOf(profile, wikidata.GENRE_IDS);

  onStep('Recherche de films et de séries qui pourraient te plaire…');
  let films = [];
  let series = [];
  let failures = 0;
  const filmsJob = fetchFilms(profile, seeds, signal).catch((error) => {
    if (isAbort(error)) throw error;
    console.warn('[Suggestions] films indisponibles :', error.message);
    return { films: [], failures: 1 };
  }).then((result) => { films = withDetails(result.films); failures += result.failures; onUpdate({ candidates: films.concat(series) }); });
  const seriesJob = fetchSeries(profile, seeds, signal).then((result) => { series = withDetails(result.series); failures += result.failures; onUpdate({ candidates: films.concat(series) }); });
  await Promise.all([filmsJob, seriesJob]);
  const candidates = films.concat(series);

  const generatedAt = new Date().toISOString();
  if (candidates.length && state.user?.id === uid) await saveCache(seeds.key, candidates, generatedAt); // (pas si on s'est déconnecté entre-temps)
  return { candidates, generatedAt, seedsKey: seeds.key, fromCache: false, failures };
}

/** Enregistre les candidats (avec les affiches et résumés déjà récupérés). */
export async function saveCache(seedsKey, candidates, generatedAt = new Date().toISOString()) {
  const payload = { version: 1, candidates };
  writeLocal({ seeds_key: seedsKey, payload, generated_at: generatedAt });
  try {
    await writeSuggestionsCache(seedsKey, payload, generatedAt);
  } catch (error) { console.warn('[Suggestions] cache non enregistré :', error.message); }
}


// ---------------------------------------------------------------------------
//  3. Classement
// ---------------------------------------------------------------------------

/**
 * Classe les candidats pour l'affichage.
 *   type  : 'all' | 'film' | 'serie'      genre : '' ou un genre
 * Renvoie { list: [{ candidate, score, reason }], profile, genres }.
 */
export function rank(candidates, { type = 'all', genre = '' } = {}) {
  const profile = currentProfile();
  const friends = friendsSignal(candidates);
  const available = candidates.concat(friends.extra).filter((candidate) => !isExcluded(candidate));
  const genres = [...new Set(available.flatMap((candidate) => candidate.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  const scored = available
    .filter((candidate) => (type === 'all' || candidate.type === type) && (!genre || (candidate.genres || []).includes(genre)))
    .map((candidate) => friends.apply(candidate, scoreCandidate(candidate, profile)));
  return { list: diversify(scored), profile, genres };
}

// ---------------------------------------------------------------------------
//  4. Avis des amis (« Tes amis ont adoré »)
// ---------------------------------------------------------------------------
/** Poids de l'avis des amis selon le réglage 0 (coupé) à 3 (fort). */
export const FRIENDS_WEIGHTS = [0, 0.6, 1.2, 2.2];
export const FRIENDS_WEIGHT_LABELS = ['Coupé', 'Faible', 'Normal', 'Fort'];

/** Réglage choisi (2 = normal par défaut). */
export function friendsWeight() {
  const value = Number(state.prefs?.friendsWeight);
  return [0, 1, 2, 3].includes(value) ? value : 2;
}

let loved = { uid: null, at: 0, rows: [] };
const LOVED_MINUTES = 10; // la liste des amis est relue au plus toutes les 10 minutes

/**
 * Œuvres adorées par mes amis (fonction friends_loved de la base) :
 * [{ source, source_id, type, title, year, poster_url, genres, fans: [{ pseudo, rating, compat }], score }].
 * Liste vide sans la migration « social ». Lève une erreur si la base ne répond pas.
 */
export async function loadFriendsLoved({ force = false } = {}) {
  if (!state.social || !state.user) return [];
  const uid = state.user.id;
  if (!force && loved.uid === uid && Date.now() - loved.at < LOVED_MINUTES * 60000) return loved.rows;
  const { data, error } = await sb.rpc('friends_loved');
  if (error) throw new Error(error.message);
  loved = { uid, at: Date.now(), rows: Array.isArray(data) ? data : [] };
  return loved.rows;
}

/** Dernière liste lue (sans requête). */
export function friendsLovedNow() {
  return state.social && loved.uid === state.user?.id ? loved.rows : [];
}

/** « Jorys », « Jorys et Romain », « Jorys, Romain et 2 autres » */
function names(list) {
  if (list.length <= 2) return list.join(' et ');
  if (list.length === 3) return `${list[0]}, ${list[1]} et ${list[2]}`;
  return `${list[0]}, ${list[1]} et ${list.length - 2} autres`;
}

/** Raison affichée : « Noté 5★ par Jorys et Romain (85 % de compatibilité) ». */
export function friendsReason(fans) {
  const list = (Array.isArray(fans) ? fans : []).filter((f) => f?.rating != null);
  if (!list.length) return 'Adoré par tes amis';
  const top = Math.max(...list.map((f) => f.rating));
  const group = list.filter((f) => f.rating === top);
  const compat = Math.round(group.reduce((sum, f) => sum + (Number(f.compat) || 0), 0) / group.length);
  return `Noté ${top}★ par ${names(group.map((f) => f.pseudo || 'un ami'))} (${compat} % de compatibilité)`;
}

/**
 * Le signal « amis » pour un classement : bonus des candidats adorés par mes
 * amis, et ces œuvres ajoutées aux candidats si elles n'y sont pas déjà.
 * Avec le poids 0 (ou sans la migration), rien ne change.
 */
function friendsSignal(candidates) {
  const weight = FRIENDS_WEIGHTS[friendsWeight()];
  const rows = weight ? friendsLovedNow() : [];
  if (!rows.length) return { extra: [], apply: (candidate, scored) => ({ candidate, ...scored }) };
  // même œuvre : même source et identifiant, sinon même type, même titre, même année à un an près
  const byKey = new Map(rows.map((row) => [keyOf(row), row]));
  const byTitle = new Map(rows.map((row) => [`${row.type}|${normalize(row.title)}`, row]));
  const find = (candidate) => {
    const row = byKey.get(keyOf(candidate)) || byTitle.get(`${candidate.type}|${normalize(candidate.title)}`);
    if (row && keyOf(row) !== keyOf(candidate) && row.year && candidate.year && Math.abs(row.year - candidate.year) > 1) return null;
    return row || null;
  };
  const matched = new Set(candidates.map(find).filter(Boolean));
  const extra = rows.filter((row) => !matched.has(row)).map((row) => ({
    source: row.source, source_id: String(row.source_id), type: row.type, title: row.title, year: row.year || null,
    poster_url: row.poster_url || null, thumb_url: row.poster_url || null, genres: row.genres || [], countries: [],
    directors: [], actors: [], popularity: 0.5, detailed: true, summary_fr: null, summary_original: null, fromFriends: true,
  }));
  const apply = (candidate, scored) => {
    const row = find(candidate);
    if (!row) return { candidate, ...scored };
    // score de la base : somme de (note − 3) × compatibilité ; une note 5★ à 85 % ≈ 1,7
    const bonus = weight * (Math.min(Math.max(Number(row.score) || 0, 0), 3) / 1.5);
    const strong = bonus >= 1 || scored.reasonKey === 'populaire' || candidate.fromFriends;
    return {
      candidate,
      ...scored,
      score: scored.score + bonus,
      parts: { ...scored.parts, friends: bonus },
      ...(strong ? { reason: { liked: null, text: friendsReason(row.fans) }, reasonKey: 'amis' } : {}),
    };
  };
  return { extra, apply };
}

// ---------------------------------------------------------------------------
//  Affiche et résumé d'un film candidat (Wikipédia), chargés à l'affichage
// ---------------------------------------------------------------------------
export async function loadFilmDetails(candidate, signal) {
  if (candidate.type !== 'film' || candidate.detailed) return false;
  const [fr, en] = await Promise.all([
    wikidata.wikipediaSummary('fr', candidate.wiki?.fr, signal),
    wikidata.wikipediaSummary('en', candidate.wiki?.en, signal),
  ]);
  if (fr?.failed || en?.failed) return false; // Wikipédia ne répond pas : on réessaiera
  candidate.poster_url = candidate.poster_url || en?.image || fr?.image || null;
  candidate.thumb_url = candidate.thumb_url || en?.thumb || fr?.thumb || candidate.poster_url;
  if (fr?.extract) candidate.summary_fr = fr.extract;
  else if (en?.extract) candidate.summary_original = en.extract;
  candidate.detailed = true;
  return true;
}
