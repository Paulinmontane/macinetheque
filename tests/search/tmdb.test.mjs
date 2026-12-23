// Test de la recherche avec TMDB (films Netflix, secours quand Wikidata ne répond pas, pas de doublon).
// Tout est simulé : aucune vraie source, aucune donnée de Paulin. Lancer : node tests/search/tmdb.test.mjs
import { sansGuide } from '../social/sans-guide.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(0);
const base = `http://localhost:${server.address().port}`;

let ok = 0; let bad = 0;
const check = (name, cond, detail = '') => { if (cond) { ok += 1; console.log(`✓ ${name}`); } else { bad += 1; console.log(`✗ ${name} ${detail}`); } };

const json = (route, body, status = 200) => route.fulfill({ status, body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });

/** Ouvre une page vierge (même origine que le site) avec des sources simulées. */
async function run(browser, fakes, query) {
  const page = await (await browser.newContext()).newPage();
  await page.route(`${base}/__vide.html`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="/lib/supabase.js"></script>' }));
  await page.route(/^https:\/\/(?!image\.tmdb)/, async (route) => {
    const url = new URL(route.request().url());
    const answer = fakes(url);
    if (answer === 'down') return route.abort();
    return json(route, answer?.body ?? answer ?? {}, answer?.status || 200);
  });
  await page.goto(`${base}/__vide.html`);
  const out = await page.evaluate(async (q) => {
    const catalog = await import('/js/catalog.js');
    const { results, failed } = await catalog.searchAll(q);
    return { failed, list: results.map((r) => `${r.source}:${r.source_id}|${r.title}|${r.year}|${r.type}`), first: results[0] };
  }, query);
  await page.context().close();
  return out;
}

const PP = { id: 605116, media_type: 'movie', title: 'Project Power', original_title: 'Project Power', release_date: '2020-08-14', vote_count: 3216, poster_path: '/p.jpg', genre_ids: [28, 878] };
const tmdbFake = (extra = {}) => (url) => {
  if (url.hostname === 'api.themoviedb.org') {
    if (url.pathname === '/3/search/multi') return { results: [PP, { id: 7, media_type: 'person', name: 'Quelqu’un' }, { id: 8, media_type: 'movie', title: 'Sans date', vote_count: 0 }, { id: 9, media_type: 'movie', title: 'Project Power 2', release_date: '2021-01-01' }, ...(extra.more || [])] };
    if (url.pathname === '/3/movie/605116/external_ids') return { imdb_id: 'tt6334354', wikidata_id: 'Q57246586' };
    if (url.pathname === '/3/movie/9/external_ids') return { imdb_id: 'tt1', wikidata_id: null }; // pas d'identité Wikidata → ignoré
    if (url.pathname === '/3/tv/55/external_ids') return { imdb_id: 'tt0944947', wikidata_id: null };
    if (url.pathname === '/3/tv/66/external_ids') return { imdb_id: null, wikidata_id: null };
  }
  return extra.others?.(url) ?? 'down';
};

const browser = sansGuide(await chromium.launch());
try {
  // 1. Wikidata, iTunes et TVMaze en panne : le film Netflix est quand même trouvé
  let r = await run(browser, tmdbFake(), 'Project Power');
  check('film trouvé quand toutes les autres sources sont en panne', r.list[0] === 'wikidata:Q57246586|Project Power|2020|film', JSON.stringify(r.list));
  check('affiche TMDB présente', /image\.tmdb\.org.*\/p\.jpg/.test(r.first?.poster_url || ''), r.first?.poster_url);
  check('les personnes, fiches sans date et films sans identité Wikidata sont ignorés', r.list.length === 1, JSON.stringify(r.list));

  // 2. faute de frappe : TMDB répond quand même
  r = await run(browser, tmdbFake(), 'projet power');
  check('« projet power » trouve le film', r.list.includes('wikidata:Q57246586|Project Power|2020|film'));

  // 3. Wikidata répond aussi : une seule suggestion (pas de doublon), avec la description de Wikidata
  const wikidata = (url) => {
    if (url.hostname !== 'query.wikidata.org') return null;
    return { results: { bindings: [{ item: { value: 'http://www.wikidata.org/entity/Q57246586' }, itemLabel: { value: 'Project Power' }, itemDescription: { value: 'film américain' }, d: { value: '2020-08-14T00:00:00Z' }, links: { value: '30' } }] } };
  };
  r = await run(browser, tmdbFake({ others: (url) => wikidata(url) ?? 'down' }), 'Project Power');
  check('pas de doublon avec Wikidata', r.list.filter((x) => x.includes('Q57246586')).length === 1, JSON.stringify(r.list));
  check('la description de Wikidata est gardée', r.first?.description === 'film américain', String(r.first?.description));

  // 4. TMDB en panne : les autres sources suffisent, aucun message d'erreur en plus
  r = await run(browser, (url) => (url.hostname === 'api.themoviedb.org' ? { status: 500, body: {} } : wikidata(url) ?? 'down'), 'Project Power');
  check('TMDB en panne : le film vient de Wikidata', r.list[0]?.startsWith('wikidata:Q57246586'), JSON.stringify(r.list));
  check('TMDB en panne : pas de message d’erreur ajouté', !r.failed.includes('tmdb'), JSON.stringify(r.failed));

  // 5. série : TMDB la propose par son IMDb, et TVMaze la connaît déjà → une seule suggestion
  const got = { id: 55, media_type: 'tv', name: 'Game of Thrones', original_name: 'Game of Thrones', first_air_date: '2011-04-17', vote_count: 20000, poster_path: '/g.jpg', genre_ids: [18] };
  const noImdb = { id: 66, media_type: 'tv', name: 'Sans imdb', first_air_date: '2015-01-01' };
  const tv = (url) => (url.hostname === 'api.tvmaze.com' && url.pathname === '/search/shows'
    ? [{ score: 1, show: { id: 82, name: 'Game of Thrones', premiered: '2011-04-17', genres: [], image: null, externals: { imdb: 'tt0944947' }, type: 'Scripted', language: 'English', summary: '' } }] : null);
  r = await run(browser, tmdbFake({ more: [got, noImdb], others: (url) => tv(url) ?? 'down' }), 'Game of Thrones');
  check('série vue par TVMaze et TMDB : une seule suggestion', r.list.filter((x) => x.includes('Game of Thrones')).length === 1, JSON.stringify(r.list));
  check('série TMDB sans IMDb : ignorée', !r.list.some((x) => x.includes('Sans imdb')));

  // 6. série trouvée seulement par TMDB : ouverte via son IMDb (fiche TVMaze retrouvée à l'ouverture)
  r = await run(browser, tmdbFake({ more: [got] }), 'Game of Thrones');
  check('série trouvée seulement par TMDB : source tvmaze-imdb', r.list.includes('tvmaze-imdb:tt0944947|Game of Thrones|2011|serie'), JSON.stringify(r.list));

  // 7. fautes de frappe (TMDB ne corrige pas : on relance avec le début des mots, et avec la correction de Wikipédia)
  const film = (id, title, original, year) => ({ id, media_type: 'movie', title, original_title: original, release_date: `${year}-01-01`, vote_count: 9000, poster_path: '/x.jpg' });
  const INCEPTION = film(27205, 'Inception', 'Inception', 2010);
  const LION = film(8587, 'Le Roi lion', 'The Lion King', 1994);
  const PIRATES = film(22, 'Pirates des Caraïbes : La Malédiction du Black Pearl', 'Pirates of the Caribbean: The Curse of the Black Pearl', 2003);
  const asked = [];
  const typoFake = (wikipedia = {}) => (url) => {
    if (url.hostname.endsWith('wikipedia.org')) { const s = wikipedia[url.searchParams.get('srsearch')]; return { query: { searchinfo: s ? { suggestion: s } : {}, search: [] } }; }
    if (url.hostname !== 'api.themoviedb.org') return 'down';
    const m = url.pathname.match(/^\/3\/movie\/(\d+)\/external_ids/);
    if (m) return { imdb_id: 'tt1', wikidata_id: `Q${m[1]}` };
    if (url.pathname !== '/3/search/multi') return {};
    const query = url.searchParams.get('query'); asked.push(query);
    const table = { incept: [INCEPTION], 'le roi lion': [LION], 'pirates of the carib': [PIRATES], 'pirates of the caribbean': [PIRATES] };
    return { results: table[query] || [] };
  };
  r = await run(browser, typoFake(), 'inceptoin');
  check('« inceptoin » (lettres échangées) trouve Inception', r.list[0]?.startsWith('wikidata:Q27205|Inception'), JSON.stringify(r.list));
  r = await run(browser, typoFake({ 'le roi lyon': 'le roi lion' }), 'le roi lyon');
  check('« le roi lyon » trouve Le Roi lion grâce à la correction de Wikipédia', r.list[0]?.startsWith('wikidata:Q8587|Le Roi lion'), JSON.stringify(r.list));
  r = await run(browser, typoFake(), 'pirates of the caribean');
  check('faute + titre long (« … : La Malédiction du Black Pearl ») : trouvé', r.list[0]?.startsWith('wikidata:Q22|'), JSON.stringify(r.list));
  r = await run(browser, typoFake(), 'zzqxv');
  check('un texte sans rapport ne ramène rien', r.list.length === 0, JSON.stringify(r.list));

  // 8. calcul des fautes
  const page = await (await browser.newContext()).newPage();
  await page.route(`${base}/__vide.html`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`${base}/__vide.html`);
  const d = await page.evaluate(async () => {
    const u = await import('/js/utils.js');
    return [u.typoDistance('inceptoin', 'Inception'), u.typoDistance('gladiater', 'Gladiator'), u.typoDistance('Spider-Man', 'spiderman'), u.typoDistance('avatr', 'Avatar'),
      u.typoClose('pirates of the caribean', 'Pirates of the Caribbean: The Curse of the Black Pearl'), u.typoClose('up', 'Upside'), u.typoClose('heat', 'Hear'), u.typoClose('heat', 'Hello')];
  });
  check('distances : échange = 1 faute, majuscules/tirets ignorés', d[0] === 1 && d[1] === 1 && d[2] === 0 && d[3] === 1, JSON.stringify(d));
  check('typoClose : sous-titre ignoré, mots courts stricts', d[4] === true && d[5] === false && d[6] === true && d[7] === false, JSON.stringify(d));
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${ok} réussis, ${bad} échoués`);
process.exit(bad ? 1 : 0);
