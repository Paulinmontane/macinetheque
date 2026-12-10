// ============================================================================
//  Profil de goûts et classement des suggestions (calculs purs, sans réseau).
//  Version 2 (V6) : « Pour toi » se base UNIQUEMENT sur mes goûts (mes amis ont
//  leur propre section, voir js/reco/friends.js).
//
//  1. buildProfile : à partir de mes notes, donne un « poids » à chaque genre,
//     réalisateur, acteur, pays, décennie et durée.
//       - une note pèse (note − MA moyenne) : un 4★ ne veut pas dire la même chose
//         pour quelqu'un qui met toujours 4–5 et pour quelqu'un de sévère. Avec moins
//         de 10 notes, la moyenne est mélangée avec 3 (neutre) ; si toutes mes notes
//         sont presque identiques (tout 5★), on garde 3 comme repère, à demi-poids ;
//       - le poids d'une caractéristique est une MOYENNE LISSÉE : somme des poids /
//         (nombre d'œuvres + 2). Vingt films d'action moyens ne battent plus deux
//         drames adorés, et une seule œuvre ne suffit pas à faire un goût ;
//       - un goût s'oublie doucement : la note perd la moitié de son poids tous les
//         18 mois, sans jamais descendre sous 35 % (un classique adoré reste) ;
//       - signaux de comportement : série abandonnée (−0,5), liste « à voir » (+0,5),
//         « Pas intéressé » (−0,5), « Pas mon genre » (−1 sur ses genres seulement),
//         « Plus comme ça » (+1), « Vu, je ne note pas » (aucun effet).
//  2. scoreCandidate : note une œuvre candidate avec ces poids + un bonus de
//     popularité, et dit POURQUOI (jusqu'à deux raisons, uniquement celles qui ont
//     vraiment pesé dans le score).
//  3. mmrOrder : classe en variant les plaisirs (« pertinence marginale maximale »).
//  4. withDiscoveries : une suggestion sur 8 sort de ma zone de confort.
//  5. (V6 mission 3, avec TMDB) THÈMES : les mots-clés des œuvres (« time travel », « heist »…)
//     forment un goût de plus, pondéré TF-IDF (un thème rare compte plus), voir js/reco/themes.js ;
//     la note du public (corrigée par le nombre de votes) ajoute un petit critère « qualité ».
//     Sans TMDB, les œuvres n'ont pas de thème : ces deux critères valent 0 et rien d'autre ne change.
// ============================================================================
import { cleanKeywords, makeIdf, themeMatch, topThemes } from './themes.js';

export const ALGO_VERSION = 4; // fait partie de la clé des suggestions gardées : un changement les invalide
export const WATCHLIST_WEIGHT = 0.5; // une œuvre que je veux voir : léger « j'aime »
export const SKIP_WEIGHT = -0.5; // « Pas intéressé » : léger « je n'aime pas »
export const DISMISSED_WEIGHT = SKIP_WEIGHT; // (ancien nom, gardé)
export const GENRE_NO_WEIGHT = -1; // « Pas mon genre » : sur ses genres seulement
export const MORE_WEIGHT = 1; // « Plus comme ça »
export const ABANDONED_WEIGHT = -0.5; // série laissée de côté
export const MIN_RATED = 3; // en dessous : pas assez de notes pour personnaliser
export const SMOOTHING = 2; // « lissage » : une œuvre = 1/3 d'un goût
export const HALF_LIFE_MONTHS = 18; // la note perd la moitié de son poids tous les 18 mois…
export const DECAY_FLOOR = 0.35; // … sans jamais descendre sous 35 %
export const PERSONAL_MEAN_FROM = 10; // moyenne perso à partir de 10 notes
export const THEME_WEIGHT = 3; // poids maximal du critère « thèmes » dans le score (réalisateur : 3, genres : 2)
export const THEME_SATURATION = 0.35; // ressemblance de thèmes (cosinus) à partir de laquelle le critère est au maximum
export const QUALITY_WEIGHT = 1; // poids maximal de la note du public
export const PUBLIC_PRIOR = 6.5; // note « moyenne » du public, vers laquelle les œuvres peu votées sont ramenées
export const PUBLIC_PRIOR_VOTES = 500; // poids de cette note moyenne, en nombre de votes

const nameKey = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Note du public corrigée par le nombre de votes : (v/(v+500))·note + (500/(v+500))·6,5. null si inconnue. */
export function publicScore(candidate) {
  const rating = Number(candidate.rating_public);
  if (!Number.isFinite(rating) || !(rating > 0)) return null;
  const votes = Math.max(0, Number(candidate.votes_public) || 0);
  return (votes / (votes + PUBLIC_PRIOR_VOTES)) * rating + (PUBLIC_PRIOR_VOTES / (votes + PUBLIC_PRIOR_VOTES)) * PUBLIC_PRIOR;
}

/** Part d'un choix de départ (« Choisis 5 films que tu adores ») : entier avant 10 notes, moitié à 10, plus rien à 40. */
export function startFactor(rated) {
  if (rated < PERSONAL_MEAN_FROM) return 1;
  return Math.max(0, 0.5 * (1 - (rated - PERSONAL_MEAN_FROM) / 30));
}

const MONTH_MS = 30.44 * 24 * 3600 * 1000;

/** Poids d'une note avec le repère neutre 3 (5 → +2 … 1 → −2). Gardé pour les autres écrans. */
export function weightOf(rating) { return rating - 3; }

export const decadeOf = (year) => (year ? Math.floor(year / 10) * 10 : null);

/** Tranche de durée d'un FILM : court (< 95 min), normal, long (> 130 min). */
export function runtimeBand(minutes, type = 'film') {
  if (type !== 'film' || !(minutes > 0)) return null;
  return minutes < 95 ? 'court' : minutes > 130 ? 'long' : 'normal';
}
const BAND_NAMES = { court: 'films courts', normal: 'films de durée moyenne', long: 'films longs' };

/** Part du poids gardée après un certain temps : 1 → 0,35 (demi-vie de 18 mois). */
export function decayOf(dateISO, now = Date.now()) {
  const time = dateISO ? Date.parse(dateISO) : NaN;
  if (!Number.isFinite(time)) return 1;
  const months = (now - time) / MONTH_MS;
  if (!(months > 0)) return 1;
  return Math.max(DECAY_FLOOR, 0.5 ** (months / HALF_LIFE_MONTHS));
}

/**
 * Le repère de MES notes : { center, scale, mode, mean, spread, n }.
 *   poids d'une note = (note − center) × scale
 */
export function ratingCenter(ratings) {
  const n = ratings.length;
  if (!n) return { center: 3, scale: 1, mode: 'neutre', mean: null, spread: 0, n };
  const mean = ratings.reduce((a, b) => a + b, 0) / n;
  const spread = Math.sqrt(ratings.reduce((sum, r) => sum + (r - mean) ** 2, 0) / n);
  if (n < PERSONAL_MEAN_FROM) return { center: (n * mean + (PERSONAL_MEAN_FROM - n) * 3) / PERSONAL_MEAN_FROM, scale: 1, mode: 'mélange', mean, spread, n };
  if (spread < 0.35) return { center: 3, scale: 0.5, mode: 'plat', mean, spread, n }; // toutes les notes se ressemblent : aucune moyenne à tirer
  return { center: mean, scale: 1, mode: 'personnel', mean, spread, n };
}

/** Une série laissée de côté : marquée « abandonnée », ou 1 à 2 épisodes vus il y a plus de 6 mois et rien depuis. */
export function isAbandoned(entry, now = Date.now()) {
  const item = entry.item;
  if (item.type !== 'serie' || entry.rating != null) return false;
  if (item.status === 'abandoned') return true;
  const episodes = (entry.rows || []).filter((row) => row.season != null && row.episode != null);
  if (!episodes.length) return false;
  const last = entry.lastWatched ? Date.parse(entry.lastWatched) : NaN;
  if (!Number.isFinite(last) || now - last < 6 * MONTH_MS) return false;
  const first = item.seasons_meta?.['1'];
  const seen = episodes.filter((row) => row.season === 1).length;
  return Array.isArray(first) && first.length ? seen < 0.4 * first.length : episodes.length <= 2;
}

/**
 * Construit le profil.
 *   entries   : la collection (store.collection()) — { item, rating, rows, lastWatched } par œuvre
 *   watchlist : les œuvres de la liste « à voir »
 *   dismissed : les réactions aux suggestions ({ kind, title, facets, created_at })
 *   now       : date de référence (pour les tests)
 *   keywordsOf: (œuvre) => thèmes TMDB de cette œuvre (la table item_tmdb), ou rien
 *   muted     : (V6 bonus, « Carte des goûts ») ce que j'ai retiré de mes goûts :
 *               { genres: [...], themes: [...], directors: [ids], actors: [ids], countries: [...], decades: [...] }
 *               ces caractéristiques ne comptent plus du tout (ni pour, ni contre)
 */
export function buildProfile({ entries = [], watchlist = [], dismissed = [], now = Date.now(), keywordsOf = null, muted = null }) {
  const profile = {
    version: ALGO_VERSION,
    rated: 0, // nombre d'œuvres ayant une note exploitable
    genres: new Map(), directors: new Map(), actors: new Map(), countries: new Map(), decades: new Map(), bands: new Map(),
    themes: new Map(), // thèmes (mots-clés TMDB) ; vide sans TMDB
    docs: [], // les thèmes de chaque œuvre de ma collection (sert à la rareté TF-IDF)
  };
  const rated = entries.filter((entry) => entry.rating != null);
  const repere = ratingCenter(rated.map((entry) => entry.rating));
  profile.rated = rated.length;
  profile.center = repere.center;
  profile.mean = repere.mean;
  profile.ratingMode = repere.mode;

  /** Thèmes d'une œuvre : ceux de ses fiches enregistrées (item_tmdb), ou ceux gardés avec un « plus comme ça ». */
  const themesOf = (source) => (source.keywords ? cleanKeywords(source.keywords) : keywordsOf ? cleanKeywords(keywordsOf(source)) : []);

  /** Ajoute le poids `w` d'une œuvre à l'une de ses caractéristiques. */
  const bump = (map, key, name, w, title, via) => {
    if (key == null || key === '') return;
    if (!map.has(key)) map.set(key, { w: 0, sum: 0, n: 0, name, liked: null });
    const facet = map.get(key);
    facet.sum += w;
    facet.n += 1;
    // on retient l'œuvre la mieux notée qui a cette caractéristique : elle
    // servira à expliquer la suggestion (« Parce que tu as aimé … »)
    if (title && w > 0 && (!facet.liked || w > facet.liked.w)) facet.liked = { title, w, via };
  };
  const add = (source, w, title, via, { genresOnly = false } = {}) => {
    for (const genre of source.genres || []) bump(profile.genres, genre, genre, w, title, via);
    if (genresOnly) return;
    for (const person of source.directors || []) bump(profile.directors, person.id, person.name, w, title, via);
    for (const person of source.actors || []) bump(profile.actors, person.id, person.name, w, title, via);
    for (const country of source.countries || []) bump(profile.countries, country, country, w, title, via);
    for (const keyword of themesOf(source)) bump(profile.themes, keyword, keyword, w, title, via);
    const decade = decadeOf(source.year);
    if (decade) bump(profile.decades, decade, `années ${decade}`, w, title, via);
    const band = runtimeBand(source.runtime, source.type || 'film');
    if (band) bump(profile.bands, band, BAND_NAMES[band], w, title, via);
  };

  for (const entry of entries) { const own = themesOf(entry.item); if (own.length) profile.docs.push(own); }
  for (const entry of rated) {
    const when = entry.lastWatched || entry.rows?.map((row) => row.updated_at).filter(Boolean).sort().at(-1) || null;
    add(entry.item, (entry.rating - repere.center) * repere.scale * decayOf(when, now), entry.item.title, 'note');
  }
  for (const entry of entries) {
    if (entry.rating == null && isAbandoned(entry, now)) add(entry.item, ABANDONED_WEIGHT, null, 'abandon');
  }
  for (const item of watchlist) add(item, WATCHLIST_WEIGHT, null, 'liste');
  for (const row of dismissed) {
    const facets = { ...(row.facets || {}), type: row.type || 'film' };
    const kind = row.kind || 'skip';
    if (kind === 'seen') continue; // « vu, je ne note pas » : exclu des suggestions, aucun effet sur mes goûts
    if (kind === 'genre') add(facets, GENRE_NO_WEIGHT, null, 'refus', { genresOnly: true });
    else if (kind === 'more') add(facets, MORE_WEIGHT * decayOf(row.created_at, now) * (facets.start ? startFactor(rated.length) : 1), row.title, 'plus');
    else add(facets, SKIP_WEIGHT, null, 'refus');
  }
  // moyenne lissée : une seule œuvre ne fait pas un goût
  for (const map of [profile.genres, profile.directors, profile.actors, profile.countries, profile.decades, profile.bands, profile.themes]) {
    for (const facet of map.values()) facet.w = facet.sum / (facet.n + SMOOTHING);
  }
  // « Retirer de mes goûts » (Carte des goûts) : la caractéristique disparaît du profil
  for (const kind of MUTABLE) {
    for (const key of Array.isArray(muted?.[kind]) ? muted[kind] : []) {
      const map = profile[kind];
      for (const existing of [...map.keys()]) if (String(existing) === String(key)) map.delete(existing);
    }
  }
  // les œuvres de TMDB n'ont pas les identifiants Wikidata de mes réalisateurs et acteurs : on les retrouve par leur nom
  profile.byName = { directors: new Map(), actors: new Map() };
  for (const kind of ['directors', 'actors']) for (const facet of profile[kind].values()) if (facet.name) profile.byName[kind].set(nameKey(facet.name), facet);
  profile.idf = makeIdf(profile.docs);
  return profile;
}

/** Caractéristiques que la « Carte des goûts » permet de retirer. */
export const MUTABLE = ['genres', 'themes', 'directors', 'actors', 'countries', 'decades'];

/** Pays trop courant pour faire une rangée « Cinéma de … » à part (presque tout en vient). */
const COMMON_COUNTRY = 'États-Unis';

/**
 * (V6 bonus) Le pays dont j'aime le cinéma, pour la rangée « Cinéma coréen que tu pourrais aimer » :
 * aimé (poids > 0) sur au moins 2 œuvres, hors États-Unis. null s'il n'y en a pas.
 */
export function favouriteCountry(profile) {
  const best = [...profile.countries.entries()]
    .filter(([name, facet]) => name !== COMMON_COUNTRY && facet.w > 0 && facet.n >= 2)
    .sort((a, b) => b[1].w - a[1].w)[0];
  return best ? best[0] : null;
}

/** (V6 bonus) La décennie d'avant 2000 que j'aime le plus (« Classiques des années 70 »), ou null. */
export function favouriteDecade(profile) {
  const best = [...profile.decades.entries()]
    .filter(([decade, facet]) => Number(decade) < 2000 && facet.w > 0 && facet.n >= 2)
    .sort((a, b) => b[1].w - a[1].w)[0];
  return best ? Number(best[0]) : null;
}

/** Les meilleures entrées (poids > 0) d'une caractéristique, de la plus aimée à la moins aimée. */
function top(map, max, filter = () => true) {
  return [...map.entries()]
    .filter(([key, facet]) => facet.w > 0 && filter(key))
    .sort((a, b) => b[1].w - a[1].w)
    .slice(0, max)
    .map(([key]) => key);
}

/**
 * Les « graines » : ce que j'aime le plus, et dont on va chercher des œuvres proches.
 * `key` résume ces graines : si elle change, les suggestions sont recalculées.
 */
export function seedsOf(profile, genreIds, { tmdb = false } = {}) {
  const seeds = {
    themes: tmdb ? topThemes(profile.themes, profile.idf, 3) : [], // mes thèmes préférés (avec TMDB)
    directors: top(profile.directors, 4, (id) => /^Q\d+$/.test(id)),
    actors: top(profile.actors, 5, (id) => /^Q\d+$/.test(id)), // acteurs de films (identifiants Wikidata)
    tvActors: top(profile.actors, 4, (id) => /^tm\d+$/.test(id)), // acteurs de séries (identifiants TVMaze)
    genres: top(profile.genres, 3, (name) => !!genreIds[name]),
    cold: profile.rated < MIN_RATED,
    country: favouriteCountry(profile), // (V6 bonus) rangée « Cinéma coréen… »
    decade: favouriteDecade(profile), // (V6 bonus) rangée « Classiques des années 70 »
  };
  seeds.key = JSON.stringify([`v${ALGO_VERSION}`, seeds.cold, seeds.directors, seeds.actors, seeds.tvActors, seeds.genres, tmdb ? seeds.themes : 0, seeds.country, seeds.decade]);
  return seeds;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Rareté des thèmes calculée sur ma collection ET les candidats (un thème présent dans presque toutes les
 * œuvres, comme « based on novel or book », compte peu ; un thème rare compte beaucoup).
 * À appeler avant de noter les candidats ; renvoie le profil (modifié).
 */
export function withCorpus(profile, candidates) {
  profile.idf = makeIdf([...profile.docs, ...candidates.map((candidate) => cleanKeywords(candidate.keywords))]);
  return profile;
}
const maxPositive = (map) => Math.max(0.05, ...[...map.values()].map((facet) => facet.w));

/** Noms lisibles des critères (pour « Pourquoi ? »). */
export const PART_LABELS = { themes: 'Thèmes', directors: 'Réalisateur', actors: 'Acteurs', genres: 'Genres', countries: 'Pays', decade: 'Époque', length: 'Durée', quality: 'Note du public', popularity: 'Popularité' };

/**
 * Note une œuvre candidate. Renvoie { score, reasons, reason, reasonKey, parts }.
 *   candidate : { title, type, genres, countries, year, runtime, directors, actors, popularity (0-1) }
 *   reasons   : jusqu'à 2 raisons [{ key, kind, weight, text, liked }], de la plus forte à la moins forte ;
 *               elles viennent des mêmes chiffres que le score (jamais d'explication inventée)
 *   parts     : ce que chaque critère a ajouté (ou retiré) au score
 */
export function scoreCandidate(candidate, profile) {
  const norm = {
    directors: maxPositive(profile.directors), actors: maxPositive(profile.actors), genres: maxPositive(profile.genres),
    countries: maxPositive(profile.countries), decades: maxPositive(profile.decades), bands: maxPositive(profile.bands),
  };
  const weight = (map, key, scale) => (map.has(key) ? map.get(key).w / scale : 0);

  // Réalisateurs et acteurs : on additionne (un film peut réunir deux personnes aimées).
  // (une œuvre venue de TMDB a ses propres identifiants de personnes : on les retrouve par le nom)
  const people = (list, map, byName, scale) => (list || []).map((person) => {
    const facet = map.get(person.id) || (String(person.id).startsWith('tmdb:') ? byName?.get(nameKey(person.name)) : undefined);
    return { ...person, facet, value: facet ? facet.w / scale : 0 };
  });
  const directors = people(candidate.directors, profile.directors, profile.byName?.directors, norm.directors);
  const actors = people(candidate.actors, profile.actors, profile.byName?.actors, norm.actors);
  // Genres : moyenne des genres de l'œuvre (un genre inconnu de mes goûts compte pour 0).
  const genres = (candidate.genres || []).map((name) => ({ name, facet: profile.genres.get(name), value: weight(profile.genres, name, norm.genres) }));
  const band = runtimeBand(candidate.runtime, candidate.type);

  // Thèmes (TMDB) : ressemblance TF-IDF entre les thèmes de l'œuvre et mes goûts ; qualité : note du public corrigée
  const theme = candidate.keywords?.length && profile.themes?.size ? themeMatch(cleanKeywords(candidate.keywords), profile.themes, profile.idf) : { cos: 0, best: null };
  const publicNote = publicScore(candidate);

  const parts = {
    themes: THEME_WEIGHT * clamp(theme.cos / THEME_SATURATION, -1.5, 1.5),
    directors: 3 * clamp(directors.reduce((sum, d) => sum + d.value, 0), -1.5, 1.5),
    actors: 2 * clamp(actors.reduce((sum, a) => sum + a.value, 0), -1.5, 1.5),
    genres: 2 * (genres.length ? genres.reduce((sum, g) => sum + g.value, 0) / genres.length : 0),
    countries: 0.5 * Math.max(0, ...(candidate.countries || []).map((c) => weight(profile.countries, c, norm.countries))),
    decade: 0.4 * weight(profile.decades, decadeOf(candidate.year), norm.decades),
    length: 0.3 * (band ? weight(profile.bands, band, norm.bands) : 0),
    quality: publicNote == null ? 0 : QUALITY_WEIGHT * clamp((publicNote - PUBLIC_PRIOR) / 2, -1, 1),
    popularity: clamp(candidate.popularity ?? 0, 0, 1.3), // bonus : évite les œuvres trop confidentielles
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);

  // Les raisons : seulement ce qui a vraiment ajouté des points, avec l'œuvre aimée qui l'explique.
  const bestOf = (list) => list.filter((x) => x.value > 0 && x.facet?.liked).sort((a, b) => b.value - a.value)[0];
  const director = bestOf(directors);
  const actor = bestOf(actors);
  const genre = bestOf(genres);
  const candidates = [];
  if (theme.best && parts.themes >= 0.3) candidates.push({ key: `thème:${theme.best.keyword}`, kind: 'themes', weight: parts.themes, liked: theme.best.facet.liked, keyword: theme.best.keyword, text: `même thème : ${theme.best.keyword}` });
  if (director && parts.directors >= 0.3) candidates.push({ key: `réal:${director.id}`, kind: 'directors', weight: parts.directors, liked: director.facet.liked, text: `même réalisateur : ${director.name}` });
  if (actor && parts.actors >= 0.3) candidates.push({ key: `acteur:${actor.id}`, kind: 'actors', weight: parts.actors, liked: actor.facet.liked, text: `aussi avec ${actor.name}` });
  if (genre && parts.genres >= 0.3) candidates.push({ key: `genre:${genre.name}`, kind: 'genres', weight: parts.genres, liked: genre.facet.liked, text: `même genre : ${genre.name.toLowerCase()}` });
  const reasons = candidates.sort((a, b) => b.weight - a.weight).slice(0, 2);
  if (!reasons.length) reasons.push({ key: 'populaire', kind: 'popularity', weight: parts.popularity, liked: null, text: candidate.type === 'serie' ? 'Une série très populaire' : 'Un film très populaire' });
  return { score, parts, reasons, reason: reasons[0], reasonKey: reasons[0].key };
}

/**
 * « Pourquoi cette suggestion ? » : la part de chaque critère dans le score.
 * Renvoie { for: [{ key, label, share }], against: [{ key, label }] } (parts en %, de la plus forte à la plus faible).
 */
export function explainParts(parts) {
  const positive = Object.entries(parts).filter(([, value]) => value > 0.02);
  const total = positive.reduce((sum, [, value]) => sum + value, 0) || 1;
  return {
    for: positive.sort((a, b) => b[1] - a[1]).map(([key, value]) => ({ key, label: PART_LABELS[key], share: Math.round((value / total) * 100) })),
    against: Object.entries(parts).filter(([, value]) => value < -0.1).sort((a, b) => a[1] - b[1]).map(([key]) => ({ key, label: PART_LABELS[key] })),
  };
}

// ---------------------------------------------------------------------------
//  Diversité : « pertinence marginale maximale » (MMR)
// ---------------------------------------------------------------------------
const ids = (list) => new Set((list || []).map((p) => p.id));
const overlap = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };

/** Ressemblance entre deux œuvres (0 à 1) : genres, réalisateur et acteurs en commun. */
export function similarity(a, b) {
  const ga = new Set(a.genres || []);
  const gb = new Set(b.genres || []);
  const union = new Set([...ga, ...gb]).size;
  const jaccard = union ? [...ga].filter((g) => gb.has(g)).length / union : 0;
  const sameDirector = overlap(ids(a.directors), ids(b.directors)) ? 1 : 0;
  const sameActor = overlap(ids(a.actors), ids(b.actors)) ? 1 : 0;
  const ka = new Set(a.keywords || []);
  const kb = new Set(b.keywords || []);
  if (ka.size && kb.size) { // avec TMDB : les thèmes comptent aussi dans « se ressemblent »
    const keywordUnion = new Set([...ka, ...kb]).size;
    const themes = [...ka].filter((k) => kb.has(k)).length / keywordUnion;
    return 0.4 * jaccard + 0.3 * themes + 0.2 * sameDirector + 0.1 * sameActor;
  }
  return 0.55 * jaccard + 0.3 * sameDirector + 0.15 * sameActor;
}

/**
 * Classe les candidats en variant les plaisirs : à chaque étape, on prend l'œuvre qui
 * maximise  λ × score − (1 − λ) × ressemblance maximale avec celles déjà choisies  (λ = 0,7).
 *   scored : [{ candidate, score, … }]
 */
export function mmrOrder(scored, { lambda = 0.7 } = {}) {
  if (scored.length < 2) return [...scored];
  const scores = scored.map((entry) => entry.score);
  const low = Math.min(...scores);
  const span = Math.max(...scores) - low;
  const relevance = scored.map((entry) => (span > 0 ? (entry.score - low) / span : 1));
  const closest = new Array(scored.length).fill(0); // ressemblance maximale avec les œuvres déjà retenues
  const left = new Set(scored.keys());
  const ordered = [];
  while (left.size) {
    let best = -1;
    let bestValue = -Infinity;
    for (const i of left) {
      const value = lambda * relevance[i] - (1 - lambda) * closest[i];
      if (value > bestValue) { bestValue = value; best = i; }
    }
    left.delete(best);
    ordered.push(scored[best]);
    for (const i of left) closest[i] = Math.max(closest[i], similarity(scored[i].candidate, scored[best].candidate));
  }
  return ordered;
}

// ---------------------------------------------------------------------------
//  Découverte : une suggestion sur 8 sort de ma zone de confort
// ---------------------------------------------------------------------------
export const DISCOVERY_EVERY = 8;

/** Très apprécié du public ? (popularité Wikidata / TVMaze, note des spectateurs pour les séries) */
const wellRegarded = (candidate) => (candidate.popularity ?? 0) >= 0.6 || (candidate.audienceRating || 0) >= 7.8 || (publicScore(candidate) ?? 0) >= 7.4;

/**
 * Hors de ma zone de confort : aucun de mes 5 genres préférés, aucun réalisateur ni acteur aimé,
 * aucun genre que j'ai écarté — mais très apprécié du public.
 */
export function isDiscovery(candidate, profile) {
  if (!wellRegarded(candidate) || !(candidate.genres || []).length) return false;
  const liked = new Set(top(profile.genres, 5));
  if (candidate.genres.some((g) => liked.has(g))) return false;
  if (candidate.genres.some((g) => (profile.genres.get(g)?.w ?? 0) < -0.1)) return false;
  const known = (list, map) => (list || []).some((p) => (map.get(p.id)?.w ?? 0) > 0.05);
  return !known(candidate.directors, profile.directors) && !known(candidate.actors, profile.actors);
}

/**
 * Place une « découverte » toutes les 8 suggestions (positions 8, 16, 24…), si le choix le permet.
 *   ordered : classement (MMR)  ·  profile  ·  Renvoie un nouveau tableau ; les découvertes sont marquées `discovery: true`.
 */
export function withDiscoveries(ordered, profile, { every = DISCOVERY_EVERY, max = 64 } = {}) {
  if (profile.rated < MIN_RATED) return ordered; // pas assez de goûts connus pour parler de « zone de confort »
  const pool = ordered.filter((entry) => isDiscovery(entry.candidate, profile))
    .sort((a, b) => (b.candidate.popularity ?? 0) + (b.candidate.audienceRating || 0) / 20 - ((a.candidate.popularity ?? 0) + (a.candidate.audienceRating || 0) / 20));
  const chosen = [];
  const slots = [];
  for (let slot = every - 1; slot < Math.min(ordered.length, max) && chosen.length < pool.length; slot += every) { slots.push(slot); chosen.push(pool[chosen.length]); }
  if (!chosen.length) return ordered;
  const rest = ordered.filter((entry) => !chosen.includes(entry));
  const result = [...rest];
  chosen.forEach((entry, i) => {
    const discovery = { ...entry, discovery: true, reasons: [{ key: 'découverte', kind: 'discovery', weight: 0, liked: null, text: 'Sors de ta zone : très apprécié du public' }], reason: null, reasonKey: 'découverte' };
    discovery.reason = discovery.reasons[0];
    result.splice(Math.min(slots[i], result.length), 0, discovery);
  });
  return result;
}
