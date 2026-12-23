// ============================================================================
//  Faux TMDB pour les tests (V6 mission 3) : AUCUN appel à la vraie API, aucune vraie clé.
//  On fabrique un petit monde de films et de séries, puis on répond à la place de
//  api.themoviedb.org (et de la recherche TVMaze par IMDb) dans le navigateur de test (Playwright).
//    installFake(page, { mode })   mode : 'ok' (défaut) · 'panne' (erreur 500 partout) · 'absent' (pas de clé dans config.js)
//  Les formes de réponse suivent la documentation officielle de TMDB (v3) :
//    /movie/{id}?append_to_response=keywords,credits,external_ids  ·  /tv/{id}…  ·  /find/{id}  ·  /search/movie|tv|keyword
//    /movie/{id}/recommendations  ·  /discover/movie|tv  ·  /movie|tv/{id}/watch/providers  ·  /watch/providers/movie|tv
// ============================================================================

export const KEY = 'aaaabbbbccccddddeeeeffff00001111'; // fausse clé : 32 caractères
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// ---- le monde : films (id 100+ pour les miens, 200+ pour les candidats), séries (300+)
const kw = (...names) => names.map((name, i) => ({ id: 9000 + i, name }));
const movie = (id, title, year, genres, keywords, extra = {}) => ({
  id, title, original_title: title, release_date: `${year}-06-01`, genres: genres.map((g) => ({ id: g })), runtime: 110, overview: `Résumé de ${title}.`,
  poster_path: `/p${id}.jpg`, vote_average: 7.4, vote_count: 8000, popularity: 50, original_language: 'en',
  production_countries: [{ iso_3166_1: 'US', name: 'United States of America' }], keywords: { keywords: keywords.map((name, i) => ({ id: id * 10 + i, name })) },
  credits: { cast: [{ id: id * 100 + 1, name: `Acteur ${id}`, order: 0 }], crew: [{ id: id * 100 + 2, name: `Réalisateur ${id}`, job: 'Director' }] },
  external_ids: { imdb_id: `tt${id}`, wikidata_id: `Q${9100000 + id}` }, ...extra,
});
const tv = (id, title, year, genres, keywords, extra = {}) => ({
  id, name: title, original_name: title, first_air_date: `${year}-01-10`, genres: genres.map((g) => ({ id: g })), episode_run_time: [45], overview: `Résumé de ${title}.`,
  poster_path: `/p${id}.jpg`, vote_average: 8.1, vote_count: 3000, popularity: 30, original_language: 'en', origin_country: ['US'],
  keywords: { results: keywords.map((name, i) => ({ id: id * 10 + i, name })) }, credits: { cast: [{ id: id * 100 + 1, name: `Comédien ${id}`, order: 0 }], crew: [] },
  created_by: [{ id: id * 100 + 3, name: `Créateur ${id}` }], external_ids: { imdb_id: `tt${id}`, tvdb_id: 5000 + id }, ...extra,
});

export const WORLD = {
  // mes œuvres (retrouvées par /find avec leur identifiant Wikidata, sauf 105 : recherche par titre, 150 : série, 199 : inconnue de TMDB)
  movies: [
    movie(101, 'Inception Test', 2010, [878, 28], ['time travel', 'dream', 'heist', 'based on novel or book', 'duringcreditsstinger']),
    movie(102, 'Interstellar Test', 2014, [878, 18], ['space', 'time travel', 'dystopia', 'based on novel or book']),
    movie(103, 'Tenet Test', 2020, [878, 28], ['time travel', 'spy', 'heist', 'based on novel or book']),
    movie(104, 'Dunkerque Test', 2017, [10752, 28], ['world war ii', 'survival', 'based on true story']),
    movie(105, 'Memento Test', 2000, [53, 9648], ['amnesia', 'revenge', 'nonlinear timeline']),
    movie(106, 'Comédie Test', 2005, [35], ['friendship', 'wedding'], { vote_average: 5.9 }),
    // candidats « œuvres proches » (200+), avec leur identifiant Wikidata
    movie(201, 'Paprika Test', 2006, [878, 16], ['dream', 'time travel', 'animation'], { vote_average: 8.3, vote_count: 900 }),
    movie(202, 'Looper Test', 2012, [878, 28], ['time travel', 'assassin'], { vote_average: 7.4, vote_count: 6000 }),
    movie(203, 'Primer Test', 2004, [878, 53], ['time travel', 'based on novel or book'], { vote_average: 8.4, vote_count: 700 }),
    movie(204, 'Heat Test', 1995, [28, 80], ['heist', 'police'], { vote_average: 7.9, vote_count: 9000 }),
    movie(205, 'Ocean Test', 2001, [80, 35], ['heist', 'friendship'], { vote_average: 7.1, vote_count: 8000 }),
    movie(206, 'Gravity Test', 2013, [878, 53], ['space', 'survival'], { vote_average: 7.2, vote_count: 9500 }),
    movie(207, 'Sunshine Test', 2007, [878, 53], ['space', 'dystopia'], { vote_average: 7.0, vote_count: 3000 }),
    movie(208, 'Arrival Test', 2016, [878, 18], ['space', 'alien', 'time travel'], { vote_average: 7.6, vote_count: 11000 }),
    movie(209, 'Sans Wikidata Test', 2011, [18], ['drama'], { external_ids: { imdb_id: 'tt209', wikidata_id: null } }), // pas d'identité connue du site : jamais proposé
    movie(210, 'Peu Voté Test', 2019, [18], ['drama'], { vote_count: 20 }), // trop peu de votes : écarté
    movie(211, 'Comédie Proche Test', 2015, [35], ['friendship', 'wedding'], { vote_average: 6.2, vote_count: 4000 }),
    movie(212, 'Pépite Test', 2018, [18], ['loneliness'], { vote_average: 8.6, vote_count: 400 }),
    movie(213, 'Pépite Deux Test', 2016, [18], ['loneliness', 'grief'], { vote_average: 8.5, vote_count: 500 }),
    movie(214, 'Pépite Trois Test', 2014, [18], ['grief'], { vote_average: 8.5, vote_count: 500 }),
    movie(215, 'Pépite Quatre Test', 2013, [18], ['small town'], { vote_average: 8.5, vote_count: 500 }),
    movie(216, 'Pépite Cinq Test', 2012, [18], ['small town', 'loneliness'], { vote_average: 8.5, vote_count: 500 }),
    movie(217, 'Moon Test', 2009, [878, 18], ['space', 'loneliness'], { vote_average: 7.8, vote_count: 6000 }),
    // les œuvres de mes thèmes préférés (trouvées seulement par la recherche par thème)
    movie(222, 'Thème Un Test', 2011, [878], ['time travel', 'dream', 'heist'], { vote_average: 7.5, vote_count: 5000 }),
    movie(223, 'Thème Deux Test', 2012, [878, 28], ['time travel', 'heist'], { vote_average: 7.4, vote_count: 5000 }),
    movie(224, 'Thème Trois Test', 2013, [878], ['dream', 'time travel'], { vote_average: 7.6, vote_count: 5000 }),
    movie(225, 'Thème Quatre Test', 2014, [28, 878], ['heist', 'time travel', 'dream'], { vote_average: 7.3, vote_count: 5000 }),
    // choix de départ (démarrage à froid)
    movie(251, 'Le Parrain Test', 1972, [18, 80], ['mafia', 'family'], { vote_count: 20000 }),
    movie(252, 'Matrix Test', 1999, [878, 28], ['dystopia', 'artificial intelligence (a.i.)'], { vote_count: 22000 }),
    movie(253, 'Pulp Test', 1994, [80, 53], ['gangster', 'nonlinear timeline'], { vote_count: 21000 }),
  ],
  series: [
    tv(150, 'Série Test', 2015, [10765, 18], ['time travel', 'dystopia', 'based on novel or book']),
    tv(301, 'Dark Test', 2017, [10765, 9648], ['time travel', 'small town', 'mystery']),
    tv(302, 'Lost Test', 2004, [10759, 9648], ['island', 'survival', 'time travel']),
    tv(303, 'Série Sans TVMaze Test', 2012, [18], ['family'], { external_ids: { imdb_id: 'tt303', tvdb_id: 5303 } }), // TVMaze ne la connaît pas : jamais proposée
    tv(351, 'Breaking Test', 2008, [18, 80], ['drug dealer', 'family']),
  ],
  // mes œuvres ↔ identifiants externes (le test choisit les identifiants Wikidata de ses items)
  unknownTitle: 'Film Introuvable Test',
};

/** Les plateformes (JustWatch) : Netflix 8, Disney+ 337, Prime Video 119, Apple TV 350, Canal+ 381. */
export const PROVIDERS = [
  { provider_id: 8, provider_name: 'Netflix', logo_path: '/netflix.jpg', display_priority: 1 },
  { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/prime.jpg', display_priority: 2 },
  { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/disney.jpg', display_priority: 3 },
  { provider_id: 381, provider_name: 'Canal+', logo_path: '/canal.jpg', display_priority: 4 },
  { provider_id: 350, provider_name: 'Apple TV', logo_path: '/apple.jpg', display_priority: 5 },
];
const P = (id) => PROVIDERS.find((p) => p.provider_id === id);
/** Où regarder (France) : 101 Netflix + location Apple ; 102 Disney+ ; 201 gratuit ; 106 rien ; 150 Netflix + Prime ; le reste : vide. */
const WATCH = {
  'movie:101': { link: 'https://www.themoviedb.org/movie/101/watch?locale=FR', flatrate: [P(8)], rent: [P(350)] },
  'movie:102': { link: 'https://www.themoviedb.org/movie/102/watch?locale=FR', flatrate: [P(337)] },
  'movie:103': { link: 'https://www.themoviedb.org/movie/103/watch?locale=FR', flatrate: [P(119)], buy: [P(350)] },
  'movie:201': { link: 'https://www.themoviedb.org/movie/201/watch?locale=FR', free: [P(381)] },
  'tv:150': { link: 'https://www.themoviedb.org/tv/150/watch?locale=FR', flatrate: [P(8), P(119)] },
  'tv:301': { link: 'https://www.themoviedb.org/tv/301/watch?locale=FR', flatrate: [P(8)] },
  'movie:204': { link: 'https://www.themoviedb.org/movie/204/watch?locale=FR', flatrate: [P(119)] },
};

/** Bandes-annonces (V8) : 101 en français et en anglais ; 102 en anglais seulement ; 103 aucune ; le reste en français. */
const video = (key, lang, extra = {}) => ({ site: 'YouTube', key, iso_639_1: lang, type: 'Trailer', official: true, published_at: '2020-01-01', ...extra });
const VIDEOS = {
  101: [video('enTrailer101', 'en'), video('frClip101xx', 'fr', { type: 'Clip' }), video('frTrailer101', 'fr')],
  102: [video('enTrailer102', 'en')],
  103: [video('clipOnly103', 'fr', { type: 'Featurette' })],
};

const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' };
const json = (route, body, status = 200) => route.fulfill({ status, headers: CORS, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });

const listMovie = (m) => ({ id: m.id, title: m.title, original_title: m.original_title, release_date: m.release_date, genre_ids: m.genres.map((g) => g.id), poster_path: m.poster_path, vote_average: m.vote_average, vote_count: m.vote_count, popularity: m.popularity, original_language: m.original_language, overview: m.overview });
const listTv = (t) => ({ id: t.id, name: t.name, original_name: t.original_name, first_air_date: t.first_air_date, genre_ids: t.genres.map((g) => g.id), poster_path: t.poster_path, vote_average: t.vote_average, vote_count: t.vote_count, popularity: t.popularity, original_language: t.original_language, overview: t.overview });

/**
 * Installe le faux TMDB (et le faux TVMaze « par IMDb ») sur une page.
 *   options.qids : { 101: 'Q…', … } — l'identifiant Wikidata de MES œuvres (propre à chaque test) ; sert à /find
 *   options.cinema : { 101: 'AAAA-MM-JJ' } — sortie au cinéma en France (V8) ; absent = pas de sortie en France
 *   options.counts : objet qui compte les appels par chemin (pour vérifier le nombre de requêtes)
 */
export async function installFake(page, { mode = 'ok', qids = {}, counts = {}, cinema = {} } = {}) {
  const qidToId = Object.fromEntries(Object.entries(qids).map(([id, qid]) => [qid, Number(id)]));
  const allMovies = new Map(WORLD.movies.map((m) => [m.id, m]));
  const allTv = new Map(WORLD.series.map((t) => [t.id, t]));
  // la clé est posée dans config.js (le vrai fichier reste vide)
  { // « absent » : clé vidée (le vrai config.js en contient une depuis la V6)
    await page.route(/\/js\/config\.js(\?.*)?$/, async (route) => {
      // on part du config.js que sert le serveur de test (Supabase local, captcha de test), et on y met la fausse clé
      const response = await route.fetch();
      // mode « jeton » : le long jeton « eyJ… » collé à la place de la clé (erreur facile) → TMDB doit rester éteint
      const key = mode === 'absent' ? '' : mode === 'jeton' ? 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJmYXV4In0.faux-jeton-de-lecture' : KEY;
      const text = (await response.text()).replace(/export const TMDB_API_KEY = '[^']*';/, `export const TMDB_API_KEY = '${key}';`);
      await route.fulfill({ response, body: text });
    });
  }
  // lecteur YouTube : jamais un vrai appel, et on compte (il ne doit être demandé qu'au toucher)
  await page.route(/^https:\/\/www\.youtube-nocookie\.com\//, (route) => { counts.youtube = (counts.youtube || 0) + 1; return route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><p>lecteur</p>' }); });
  await page.route(/^https:\/\/image\.tmdb\.org\//, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route(/^https:\/\/api\.tvmaze\.com\/(lookup\/shows|shows\/\d+)/, (route) => {
    const url = new URL(route.request().url());
    const show = (id, name) => ({ id, name, type: 'Scripted', genres: ['Drama'], premiered: '2017-01-01', image: { medium: 'https://static.tvmaze.com/m.jpg', original: 'https://static.tvmaze.com/o.jpg' }, summary: '<p>Résumé.</p>', averageRuntime: 45, weight: 80, rating: { average: 8 }, network: { country: { code: 'US', name: 'United States' } } });
    const imdb = url.searchParams.get('imdb');
    const tvdb = url.searchParams.get('thetvdb');
    if (url.pathname.endsWith('/lookup/shows')) {
      const t = WORLD.series.find((s) => `tt${s.id}` === imdb || String(5000 + s.id) === tvdb);
      return t && t.id !== 303 ? json(route, show(7000 + t.id, t.name)) : json(route, null, 404);
    }
    const id = Number(url.pathname.split('/').pop());
    const t = WORLD.series.find((s) => 7000 + s.id === id);
    return t ? json(route, show(id, t.name)) : json(route, null, 404);
  });
  await page.route(/^https:\/\/api\.themoviedb\.org\//, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/3/, '');
    counts[path] = (counts[path] || 0) + 1;
    counts.total = (counts.total || 0) + 1;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*' } });
    if (mode === 'panne') return json(route, { status_code: 11, status_message: 'Internal error' }, 500);
    if (url.searchParams.get('api_key') !== KEY) return json(route, { status_code: 7, status_message: 'Invalid API key' }, 401);
    const q = url.searchParams;
    let m;
    if ((m = path.match(/^\/(movie|tv)\/(\d+)\/watch\/providers$/))) {
      const found = WATCH[`${m[1]}:${m[2]}`];
      return json(route, { id: Number(m[2]), results: found ? { FR: found } : {} });
    }
    if ((m = path.match(/^\/movie\/(\d+)\/release_dates$/))) {
      const day = cinema[m[1]];
      return json(route, { id: Number(m[1]), results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2010-07-16T00:00:00.000Z' }] }, ...(day ? [{ iso_3166_1: 'FR', release_dates: [{ type: 3, release_date: `${day}T00:00:00.000Z` }] }] : [])] });
    }
    if ((m = path.match(/^\/(movie|tv)\/(\d+)\/recommendations$/))) {
      const id = Number(m[2]);
      const near = { 101: [201, 202, 203, 204, 208], 102: [206, 207, 208, 202, 203, 217], 103: [204, 205, 209, 210], 104: [205, 211], 105: [212, 209], 106: [211], 150: [301, 302, 303] }[id] || [];
      return json(route, { results: near.map((n) => (allMovies.has(n) ? listMovie(allMovies.get(n)) : listTv(allTv.get(n)))) });
    }
    if ((m = path.match(/^\/(movie|tv)\/(\d+)$/))) {
      const id = Number(m[2]);
      const thing = (m[1] === 'movie' ? allMovies : allTv).get(id);
      if (!thing) return json(route, { status_code: 34, status_message: 'The resource you requested could not be found.' }, 404);
      const copy = JSON.parse(JSON.stringify(thing));
      if (m[1] === 'movie' && qids[id] && copy.external_ids.wikidata_id) copy.external_ids.wikidata_id = qids[id]; // l'identifiant Wikidata de MON œuvre
      if (String(q.get('append_to_response') || '').split(',').includes('videos')) { // fiche « vivante » (V8)
        copy.videos = { results: VIDEOS[id] || [video(`frTr${id}xyz`, 'fr')] };
        copy.tagline = id === 101 || id >= 200 ? `Phrase officielle de ${copy.title || copy.name}.` : '';
        copy.overview = `Première phrase de ${copy.title || copy.name}. Deuxième phrase ici. Troisième phrase cachée.`;
      }
      return json(route, copy);
    }
    if ((m = path.match(/^\/find\/(.+)$/))) {
      const id = qidToId[m[1]];
      const found = id && allMovies.get(id);
      const tvFound = id && allTv.get(id);
      return json(route, { movie_results: found ? [listMovie(found)] : [], tv_results: tvFound ? [listTv(tvFound)] : [] });
    }
    if (path === '/search/movie' || path === '/search/tv') {
      const text = String(q.get('query') || '').toLowerCase();
      const list = path === '/search/movie' ? WORLD.movies.map(listMovie) : WORLD.series.map(listTv);
      const found = list.filter((entry) => String(entry.title || entry.name).toLowerCase() === text);
      if (text === WORLD.unknownTitle.toLowerCase()) return json(route, { results: [{ ...list[0], id: 99999, title: 'Tout autre titre', name: 'Tout autre titre', release_date: '1950-01-01', first_air_date: '1950-01-01' }] });
      return json(route, { results: found });
    }
    if (path === '/search/multi') { // barre de recherche : films et séries dont le titre contient la saisie
      const text = String(q.get('query') || '').toLowerCase();
      const pick = (list, media_type) => list.filter((entry) => String(entry.title || entry.name).toLowerCase().includes(text)).map((entry) => ({ ...entry, media_type }));
      return json(route, { results: [...pick(WORLD.movies.map(listMovie), 'movie'), ...pick(WORLD.series.map(listTv), 'tv')] });
    }
    if ((m = path.match(/^\/(movie|tv)\/(\d+)\/external_ids$/))) return json(route, (m[1] === 'movie' ? allMovies : allTv).get(Number(m[2]))?.external_ids || {});
    if (path === '/search/keyword') return json(route, { results: [{ id: 4379, name: String(q.get('query')) }] });
    if ((m = path.match(/^\/discover\/(movie|tv)$/))) {
      const pool = m[1] === 'movie' ? WORLD.movies : WORLD.series;
      let list = (m[1] === 'movie' ? pool.filter((x) => x.id >= 200) : pool.filter((x) => x.id >= 300)).map(m[1] === 'movie' ? listMovie : listTv);
      if (q.get('sort_by') === 'vote_count.desc') list = (m[1] === 'movie' ? pool.filter((x) => x.id >= 250) : pool).map(m[1] === 'movie' ? listMovie : listTv); // la grille de départ
      if (q.get('with_keywords')) list = (m[1] === 'movie' ? pool.filter((x) => x.id >= 222 && x.id <= 225) : []).map(listMovie);
      const page = Number(q.get('page') || 1);
      return json(route, { page, results: page > 1 ? [] : list }); // une seule page de résultats
    }
    if ((m = path.match(/^\/watch\/providers\/(movie|tv)$/))) return json(route, { results: PROVIDERS.map((p) => ({ ...p, display_priorities: { FR: p.display_priority } })) });
    return json(route, { status_code: 34, status_message: `Fake TMDB : route inconnue ${path}` }, 404);
  });
}

/** Coupe toutes les autres sources externes (Wikidata, iTunes, Wikipédia…), sauf le captcha de test et les faux. */
export async function cutOthers(page) {
  await page.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com|api\.themoviedb\.org|image\.tmdb\.org|api\.tvmaze\.com\/(lookup|shows\/\d+))/, (route) => route.abort());
}
