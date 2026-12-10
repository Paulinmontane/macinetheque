// ============================================================================
//  Profils fabriqués pour mesurer les suggestions (V6, étape 1).
//
//  Un « catalogue » de faux films (genres, réalisateurs, acteurs, pays, années,
//  durées) et des « spectateurs » fabriqués avec un goût caché (genres préférés,
//  réalisateurs, époque…). Chaque spectateur note des films selon son goût vrai,
//  avec du bruit, sa façon à lui de noter (généreux, sévère, tout 5★…) et des
//  goûts qui changent avec le temps. On peut alors cacher un film qu'il adore et
//  regarder où le moteur le place : c'est la mesure de départ (tests/reco/hide-film.mjs).
//  Tout est tiré au hasard avec une graine fixe : les résultats sont reproductibles.
//  ATTENTION : c'est un monde simulé. Il sert à comparer deux moteurs, pas à prédire
//  le plaisir réel de quelqu'un : le dernier mot revient aux suggestions vues sur le site.
// ============================================================================

/** Générateur pseudo-aléatoire à graine (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const GENRES = ['Action', 'Comédie', 'Drame', 'Science-fiction', 'Horreur', 'Thriller', 'Romance', 'Animation', 'Aventure', 'Policier', 'Fantastique', 'Documentaire', 'Guerre', 'Western'];
const COUNTRIES = ['États-Unis', 'France', 'Royaume-Uni', 'Japon', 'Corée du Sud', 'Italie', 'Allemagne', 'Espagne'];

const pick = (r, list) => list[Math.floor(r() * list.length)];
const sample = (r, list, n) => { const copy = [...list]; const out = []; while (out.length < n && copy.length) out.push(copy.splice(Math.floor(r() * copy.length), 1)[0]); return out; };

// Thèmes (mots-clés TMDB) fabriqués : chaque genre a ses thèmes typiques ; quelques thèmes « banals » sont partout.
const THEMES_BY_GENRE = Object.fromEntries(GENRES.map((genre) => [genre, Array.from({ length: 7 }, (_, i) => `${genre.toLowerCase()} thème ${i}`)]));
export const GENERIC_THEMES = ['based on novel or book', 'friendship', 'love', 'family', 'murder', 'city'];
export const ALL_THEMES = [...Object.values(THEMES_BY_GENRE).flat(), ...GENERIC_THEMES];

/** Un faux catalogue : `films` films et `series` séries. Avec `themes: true`, chaque œuvre a des mots-clés et une note du public. */
export function makeCatalog({ films = 420, series = 120, seed = 7, themes = false } = {}) {
  const r = rng(seed);
  const directors = Array.from({ length: 70 }, (_, i) => ({ id: `Q${1000 + i}`, name: `Réalisateur ${i}`, home: sample(r, GENRES, 2) }));
  const actors = Array.from({ length: 160 }, (_, i) => ({ id: `Q${2000 + i}`, name: `Acteur ${i}`, home: sample(r, GENRES, 3) }));
  const tvActors = Array.from({ length: 60 }, (_, i) => ({ id: `tm${300 + i}`, name: `Comédien ${i}`, home: sample(r, GENRES, 2) }));
  const items = [];
  for (let i = 0; i < films + series; i += 1) {
    const type = i < films ? 'film' : 'serie';
    const director = type === 'film' ? pick(r, directors) : null;
    // un réalisateur tourne surtout dans ses genres ; les acteurs aussi
    const genres = sample(r, [...(director ? director.home : []), ...GENRES], 1 + Math.floor(r() * 2.6));
    const cast = type === 'film' ? actors : tvActors;
    const mine = sample(r, cast.filter((a) => a.home.some((g) => genres.includes(g))).concat(sample(r, cast, 4)), 2 + Math.floor(r() * 3));
    const year = 1960 + Math.floor(r() * 65);
    // thèmes : surtout ceux de ses genres (très reliés au genre), quelques-uns au hasard, 1 ou 2 banals ; qualité cachée → note du public
    let keywords; let quality;
    if (themes) {
      const typical = [...new Set(genres)].flatMap((g) => THEMES_BY_GENRE[g] || []);
      keywords = [...new Set([...sample(r, typical, 2 + Math.floor(r() * 3)), ...sample(r, ALL_THEMES, 1 + Math.floor(r() * 2)), ...sample(r, GENERIC_THEMES, 1 + Math.floor(r() * 2))])];
      quality = r();
    }
    items.push({
      ...(themes ? { keywords, quality } : {}),
      id: i + 1, type, source: type === 'film' ? 'wikidata' : 'tvmaze', source_id: type === 'film' ? `Q${5000 + i}` : String(i), title: `${type === 'film' ? 'Film' : 'Série'} ${i + 1}`,
      genres: [...new Set(genres)], directors: director ? [{ id: director.id, name: director.name }] : [], actors: mine.map((a) => ({ id: a.id, name: a.name })),
      countries: sample(r, COUNTRIES, 1 + Math.floor(r() * 1.4)), year,
      runtime: type === 'film' ? 70 + Math.floor(r() * 90) : 20 + Math.floor(r() * 45),
      popularity: Math.min(1.2, Math.max(0, 0.15 + r() * 0.85 + (year > 2000 ? 0.1 : 0))),
    });
    if (themes) { // note du public : reflet (bruité) de la qualité cachée, sur 10, avec plus ou moins de votes
      const item = items[items.length - 1];
      const votes = Math.round(80 + 15000 * item.popularity ** 2 * r());
      item.rating_public = Math.round((4.8 + 4.2 * item.quality + (r() - 0.5) * 1.2) * 10) / 10;
      item.votes_public = votes;
    }
  }
  return { items, directors, actors, tvActors };
}

/** Affinité VRAIE d'un spectateur pour une œuvre (de −2 à +2 environ) : son goût caché, jamais vu par le moteur. */
export function truth(taste, item) {
  const g = item.genres.length ? item.genres.reduce((s, name) => s + (taste.genres[name] ?? 0), 0) / item.genres.length : 0;
  const d = item.directors.reduce((s, p) => s + (taste.directors[p.id] ?? 0), 0);
  const a = Math.min(1.2, item.actors.reduce((s, p) => s + (taste.actors[p.id] ?? 0), 0));
  const era = taste.era ? (Math.abs(item.year - taste.era) < 12 ? 0.3 : -0.1) : 0;
  const len = taste.length ? (item.type === 'film' && (taste.length === 'long' ? item.runtime > 125 : item.runtime < 100) ? 0.3 : 0) : 0;
  // thèmes aimés / détestés (seulement dans les catalogues avec thèmes) et un peu de qualité
  const t = item.keywords?.length && taste.themes ? item.keywords.reduce((sum, k) => sum + (taste.themes[k] ?? 0), 0) / Math.sqrt(item.keywords.length) : 0;
  const q = item.quality != null ? 0.5 * (item.quality - 0.5) : 0;
  return g * 1.2 + d * 0.8 + a * 0.5 + era + len + t * 1.1 + q;
}

/**
 * Les spectateurs fabriqués (voir le prompt V6, 2.8).
 *   rating(affinité, rand) : la note qu'il donne (1 à 5) ; `n` : combien d'œuvres il a notées ;
 *   `bias` : 'frequence' (beaucoup de films moyens d'un genre + quelques drames adorés), 'derive' (goûts changés).
 */
export function viewers(catalog, { seed = 11 } = {}) {
  const r = rng(seed);
  const likes = (names, v = 1.1) => Object.fromEntries(names.map((n) => [n, v]));
  const dislikes = (names, v = -0.9) => Object.fromEntries(names.map((n) => [n, v]));
  const favDirectors = (n) => Object.fromEntries(sample(r, catalog.directors, n).map((d) => [d.id, 0.9]));
  const favActors = (n, list = catalog.actors) => Object.fromEntries(sample(r, list, n).map((a) => [a.id, 0.8]));
  const normal = (center, spread) => (a, rand) => Math.round(Math.max(1, Math.min(5, center + a * spread + (rand() - 0.5) * 1.1)));
  return [
    { name: '(a) 2 notes seulement', n: 2, taste: { genres: { ...likes(['Science-fiction', 'Thriller']), ...dislikes(['Romance']) }, directors: favDirectors(3), actors: favActors(8) }, rating: normal(3.4, 1.0) },
    { name: '(b) 150 notes variées', n: 150, taste: { genres: { ...likes(['Drame', 'Policier', 'Science-fiction'], 0.9), ...dislikes(['Horreur', 'Western'], -0.8) }, directors: favDirectors(10), actors: favActors(20), era: 1995 }, rating: normal(3.3, 1.1) },
    { name: '(c) fan d’horreur', n: 45, taste: { genres: { ...likes(['Horreur'], 1.6), ...likes(['Thriller', 'Fantastique'], 0.7), ...dislikes(['Comédie', 'Romance', 'Animation']) }, directors: favDirectors(5), actors: favActors(10) }, rating: normal(3.2, 1.2) },
    { name: '(d) fan d’animes et de séries', n: 60, series: true, taste: { genres: { ...likes(['Animation', 'Aventure', 'Fantastique'], 1.3), ...dislikes(['Guerre', 'Western']) }, directors: favDirectors(4), actors: favActors(12, catalog.tvActors) }, rating: normal(3.5, 1.0) },
    { name: '(e) note tout 5★', n: 40, taste: { genres: { ...likes(['Comédie', 'Romance', 'Drame'], 1.0), ...dislikes(['Horreur', 'Guerre']) }, directors: favDirectors(6), actors: favActors(12) }, rating: (a, rand) => (rand() < 0.93 ? 5 : 4) },
    { name: '(f) note tout 2★–3★ (sévère)', n: 50, taste: { genres: { ...likes(['Policier', 'Thriller', 'Guerre'], 1.0), ...dislikes(['Comédie', 'Animation']) }, directors: favDirectors(6), actors: favActors(12) }, rating: (a, rand) => (a > 1.1 ? 3 : rand() < 0.5 ? 2 : 3) },
    { name: '(g) goûts opposés aux autres', n: 70, taste: { genres: { ...likes(['Documentaire', 'Western', 'Guerre'], 1.3), ...dislikes(['Action', 'Science-fiction', 'Animation'], -1.1) }, directors: favDirectors(6), actors: favActors(12) }, rating: normal(3.2, 1.1) },
    { name: '(h) beaucoup de films d’action moyens, quelques drames adorés', n: 60, bias: 'frequence', taste: { genres: { ...likes(['Drame'], 1.4), Action: 0.1, ...dislikes(['Horreur']) }, directors: favDirectors(4), actors: favActors(8) }, rating: normal(3.2, 1.3) },
    { name: '(i) goûts qui ont changé (il y a 2 ans)', n: 80, bias: 'derive', taste: { genres: { ...likes(['Science-fiction', 'Thriller'], 1.2), ...dislikes(['Comédie']) }, old: { ...likes(['Comédie', 'Romance'], 1.2), ...dislikes(['Science-fiction']) }, directors: favDirectors(6), actors: favActors(10) }, rating: normal(3.3, 1.2) },
  ].map((v, k) => {
    // catalogue avec thèmes : chacun a ses thèmes adorés (liés à ses genres ou non) et quelques thèmes détestés
    if (!catalog.items[0]?.keywords) return { ...v, seed: seed * 100 + k };
    const liked = Object.keys(v.taste.genres).filter((g) => v.taste.genres[g] > 0);
    const themes = {};
    for (const keyword of sample(r, liked.flatMap((g) => THEMES_BY_GENRE[g] || []), 3)) themes[keyword] = 1.1;
    for (const keyword of sample(r, ALL_THEMES.filter((t) => !GENERIC_THEMES.includes(t)), 4)) themes[keyword] = 1.2;
    for (const keyword of sample(r, ALL_THEMES.filter((t) => !GENERIC_THEMES.includes(t) && !(t in themes)), 4)) themes[keyword] = -1;
    return { ...v, taste: { ...v.taste, themes }, seed: seed * 100 + k };
  });
}

/** Les œuvres vues et notées par un spectateur : [{ item, rating, rows, lastWatched, loved }] (loved = vraiment adoré, jamais montré au moteur). */
export function history(catalog, viewer, { now = Date.parse('2026-12-01') } = {}) {
  const r = rng(viewer.seed);
  const pool = catalog.items.filter((item) => (viewer.series ? true : item.type === 'film'));
  const scored = pool.map((item) => {
    const drift = viewer.bias === 'derive';
    const a = truth(viewer.taste, item);
    const old = drift ? truth({ ...viewer.taste, genres: viewer.taste.old }, item) : a;
    return { item, a, old, weight: Math.exp(1.1 * a) * (viewer.series && item.type === 'serie' ? 3 : 1) };
  });
  const watched = [];
  const left = [...scored];
  const total = Math.min(viewer.n, left.length);
  while (watched.length < total && left.length) {
    // on regarde plutôt ce qu'on aime (probabilité ∝ goût), mais pas seulement
    let target;
    if (viewer.bias === 'frequence') target = r() < 0.7 ? left.filter((e) => e.item.genres.includes('Action')) : left.filter((e) => e.item.genres.includes('Drame'));
    const from = target?.length ? target : left;
    const sum = from.reduce((s, e) => s + e.weight, 0);
    let t = r() * sum;
    let chosen = from[0];
    for (const e of from) { t -= e.weight; if (t <= 0) { chosen = e; break; } }
    left.splice(left.indexOf(chosen), 1);
    watched.push(chosen);
  }
  return watched.map((e, i) => {
    // les plus anciennes œuvres ont été vues il y a 4 ans ; pour (i), les premières avec l'ancien goût
    const monthsAgo = Math.round(((watched.length - i) / watched.length) * 48 * r() + (i < watched.length / 2 && viewer.bias === 'derive' ? 24 : 0));
    const date = new Date(now - monthsAgo * 30.44 * 86400000).toISOString().slice(0, 10);
    const affinity = viewer.bias === 'derive' && monthsAgo > 24 ? e.old : e.a;
    const rating = viewer.bias === 'frequence' && e.item.genres.includes('Action') && !e.item.genres.includes('Drame') ? (r() < 0.8 ? 3 : 4) : viewer.rating(affinity, r);
    return { item: e.item, rating, rows: [{ item_id: e.item.id, season: null, episode: null, rating, watched_on: date, updated_at: `${date}T12:00:00Z` }], lastWatched: date, trueAffinity: e.a, loved: false };
  });
}
