// ============================================================================
//  Serveur de test « comme GitHub Pages » (V6, mission 2) : sert le site en
//  HTTP/2 + HTTPS (certificat de test), fichiers compressés (gzip), mis en cache
//  10 minutes (cache-control: max-age=600) avec ETag → 304, exactement ce que
//  fait GitHub Pages. Le site pointe vers la pile Supabase LOCALE.
//
//    KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env node tests/perf/serve.mjs
//    → https://localhost:8443/
//
//  Commande de test : GET /__ctl/maxage/0 (puis /600) change la durée de cache
//  en cours de route (simule « je reviens le lendemain » : tout est à revérifier).
// ============================================================================
import http2 from 'node:http2';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = process.env.REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const keys = Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
const PORT = Number(process.env.PORT || 8443);
const DIR = '/tmp/macinetheque-perf-cert';
if (!fs.existsSync(`${DIR}/key.pem`)) {
  fs.mkdirSync(DIR, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${DIR}/key.pem`, '-out', `${DIR}/cert.pem`, '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
}
const API = 'https://localhost:54399'; // passerelle « comme Supabase en ligne » : HTTP/2, réponses compressées (voir plus bas)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const compressible = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg']);
let maxAge = 600;
const cache = new Map(); // fichier → { mtime, body, gz, etag }

function load(file) {
  const stat = fs.statSync(file);
  const known = cache.get(file);
  if (known && known.mtime === stat.mtimeMs) return known;
  const ext = path.extname(file);
  let body = fs.readFileSync(file);
  const rel = path.relative(REPO, file);
  if (rel === 'js/config.js') {
    body = Buffer.from(body.toString('utf8').replace(/SUPABASE_URL = '[^']*'/, `SUPABASE_URL = '${API}'`).replace(/SUPABASE_PUBLISHABLE_KEY = '[^']*'/, `SUPABASE_PUBLISHABLE_KEY = '${keys.ANON}'`)
      .replace(/TURNSTILE_SITE_KEY = '[^']*'/, "TURNSTILE_SITE_KEY = '1x00000000000000000000AA'"));
  }
  if (ext === '.html') body = Buffer.from(body.toString('utf8').replaceAll('https://axwampplnhieyjaddrhw.supabase.co', API).replaceAll('wss://axwampplnhieyjaddrhw.supabase.co', 'ws://localhost:54321'));
  const entry = { mtime: stat.mtimeMs, body, gz: compressible.has(ext) ? zlib.gzipSync(body, { level: 6 }) : null, etag: `"${crypto.createHash('md5').update(body).digest('hex').slice(0, 16)}"`, type: types[ext] || 'application/octet-stream' };
  cache.set(file, entry);
  return entry;
}

// ---------------------------------------------------------------------------
//  Fausses sources de films (le banc de mesure intercepte les requêtes vers TVMaze, iTunes, Wikidata,
//  Wikipédia et leurs images et les envoie ici, avec l'en-tête x-stub-host) : réponses fixes, donc mesures reproductibles.
//  Les séries du banc (identifiants 700001 à 700260) ont les saisons créées par seed.mjs.
// ---------------------------------------------------------------------------
const poster = fs.readFileSync(new URL('./affiche.jpg', import.meta.url)); // vignette de ~27 Ko, comme TVMaze
const seasonsOf = (g) => (g === 1 ? [21, 52] : g <= 6 ? [5, 30] : g <= 260 ? [1 + g % 4, 6 + (g % 14)] : [2, 10]);
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

// ---- Réponses « comme les vraies » (après la V6) : même taille compressée et même temps de réponse
//  que les vraies sources (mesurés le 10/12/2026), pour que les mesures de Prochainement, de la
//  recherche et de l'import ne soient pas faussées par des réponses trop grosses, vides ou instantanées.
//  Le texte est tiré au hasard (graine fixe) pour se compresser comme du vrai texte.
const WORDS = ('the a of and to in is it you that he was for on are with as his they be at one have this from or had by '
  + 'word but what some we can out other were all there when up use your how said an each she which do their time if '
  + 'will way about many then them write would like so these her long make thing see him two has look more day could go '
  + 'come did number sound no most people my over know water than call first who may down side been now find any new '
  + 'work part take get place made live where after back little only round man year came show every good me give our '
  + 'under name very through just form sentence great think say help low line differ turn cause much mean before move '
  + 'right boy old too same tell does set three want air well also play small end put home read hand port large spell '
  + 'add even land here must big high such follow act why ask men change went light kind off need house picture try us '
  + 'again animal point mother world near build self earth father head stand own page should country found answer school').split(' ');
const seeded = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const hash = (text) => [...String(text)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1000003, 7);
const words = (r, n) => Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ');
const todayISO = () => new Date().toISOString().slice(0, 10);
const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const daysFromToday = (iso) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${todayISO()}T00:00:00Z`)) / 86400000);
const CHANNELS = { global: { id: 1, name: 'Netflix', country: null }, US: { id: 2, name: 'Peacock', country: { name: 'United States', code: 'US', timezone: 'America/New_York' } },
  GB: { id: 3, name: 'BBC iPlayer', country: { name: 'United Kingdom', code: 'GB', timezone: 'Europe/London' } },
  KR: { id: 4, name: 'TVING', country: { name: 'Korea, Republic of', code: 'KR', timezone: 'Asia/Seoul' } },
  FI: { id: 5, name: 'Ruutu+', country: { name: 'Finland', code: 'FI', timezone: 'Europe/Helsinki' } } };
/** Une série au format TVMaze (~1,7 Ko comme /shows/{id}). */
function fakeShow(id, { name = null, weight = 60, status = 'Running', channel = 'global', r = seeded(id) } = {}) {
  return { id, url: `https://www.tvmaze.com/shows/${id}/x`, name: name || `Série de test n° ${id - 700000}`, type: 'Scripted', language: 'English', genres: ['Drama', 'Thriller'],
    status, runtime: 45, averageRuntime: 45, premiered: '2018-03-02', ended: status === 'Ended' ? '2021-05-01' : null, officialSite: `https://www.example.com/${id}`,
    schedule: { time: '21:00', days: ['Thursday'] }, rating: { average: 7.4 }, weight, network: null, webChannel: CHANNELS[channel], dvdCountry: null,
    externals: { tvrage: null, thetvdb: 300000 + (id % 1000), imdb: `tt${String(1000000 + id).slice(-7)}` },
    image: { medium: `https://static.tvmaze.com/uploads/images/medium_portrait/1/${id}.jpg`, original: `https://static.tvmaze.com/uploads/images/original_untouched/1/${id}.jpg` },
    summary: `<p>${words(r, 90)}</p>`, updated: 1765000000, _links: { self: { href: `https://api.tvmaze.com/shows/${id}` }, previousepisode: { href: `https://api.tvmaze.com/episodes/${id * 10}`, name: 'Previous' } } };
}
/** Un épisode au format TVMaze, avec sa série (programme du jour). */
function fakeEpisode(show, { season, number, date, r }) {
  return { id: show.id * 1000 + season * 50 + number, url: `https://www.tvmaze.com/episodes/${show.id}`, name: words(r, 3), season, number, type: 'regular', airdate: date, airtime: '',
    airstamp: `${date}T12:00:00+00:00`, runtime: 45, rating: { average: null }, image: null, summary: `<p>${words(r, 40)}</p>`, _links: { self: { href: `https://api.tvmaze.com/episodes/${show.id}` } }, _embedded: { show } };
}
/** Programme web d'un jour : 37 épisodes « mondiaux », 10 américains, 3 britanniques, 44 d'ailleurs (~38 Ko compressés en tout). */
function fakeWebSchedule(date, country) {
  const n = daysFromToday(date);
  const r = seeded(hash(date));
  const groups = [['global', 37], ['US', 10], ['GB', 3], ['KR', 30], ['FI', 14]];
  const out = [];
  for (const [where, count] of groups) {
    for (let i = 0; i < count; i += 1) {
      // premières très attendues : une série mondiale un jour sur deux, une américaine (jour 3), une britannique (jour 8), une finlandaise (jour 5)
      const premiere = i === 0 && ((where === 'global' && n % 2 === 0) || (where === 'US' && n === 3) || (where === 'GB' && n === 8) || (where === 'FI' && n === 5));
      const id = 800000 + hash(`${date}|${where}|${i}`) % 90000;
      const show = fakeShow(id, { name: `${where === 'global' ? 'Nouveauté' : 'Série'} ${where} ${id}`, weight: premiere ? 92 : 40 + Math.floor(r() * 35), channel: where, r });
      out.push({ where, ep: fakeEpisode(show, premiere ? { season: 1, number: 1, date, r } : { season: 1 + Math.floor(r() * 3), number: 2 + Math.floor(r() * 8), date, r }) });
    }
  }
  if (country === null) return out.map((e) => e.ep);
  return out.filter((e) => (country === '' ? e.where === 'global' : e.where === country)).map((e) => e.ep);
}
/** Ligne de résultat Wikidata (format SPARQL JSON, verbeux comme le vrai). */
const lit = (value, extra = {}) => ({ type: 'literal', value: String(value), ...extra });
const uri = (value) => ({ type: 'uri', value });
function wdSearchRows(text) {
  const r = seeded(hash(text));
  const base = 9500000 + hash(text) % 90000;
  const title = text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  const names = [title, `${title} 2`, `${title} : la suite`, `Le ${title}`, `${title} Origins`, `${title} (documentaire)`, `${title} et moi`, `Retour à ${title}`];
  return names.map((name, i) => ({
    item: uri(`http://www.wikidata.org/entity/Q${base + i}`), itemLabel: lit(name, { 'xml:lang': 'fr' }), itemDescription: lit(`film de ${words(r, 2)} sorti en ${1990 + i * 3}`, { 'xml:lang': 'fr' }),
    n: lit(i, { datatype: 'http://www.w3.org/2001/XMLSchema#integer' }), d: lit(`${1990 + i * 3}-05-05T00:00:00Z`, { datatype: 'http://www.w3.org/2001/XMLSchema#dateTime' }),
    links: lit(i === 0 ? 45 : 12 - i, { datatype: 'http://www.w3.org/2001/XMLSchema#integer' }), en: lit(`${name} (film)`), fr: lit(name),
    enLabel: lit(`${name} EN`, { 'xml:lang': 'en' }),
  }));
}
/** Sorties de films des 120 prochains jours (1re requête de Prochainement) : ~300 films. */
function wdUpcomingDates() {
  const today = todayISO();
  return Array.from({ length: 300 }, (_, i) => ({ film: uri(`http://www.wikidata.org/entity/Q97${String(10000 + i)}`), first: lit(`${shift(today, i % 120)}T00:00:00Z`, { datatype: 'http://www.w3.org/2001/XMLSchema#dateTime' }) }));
}
/** Détails des films retenus (2e requête) : seuls ~1 film sur 8 est assez connu (≥ 8 Wikipédias). */
function wdUpcomingDetails(href) {
  const qids = [...href.matchAll(/wd:(Q97\d{5})/g)].map((m) => m[1]).filter((q) => Number(q.slice(3)) % 8 === 0);
  return qids.map((q) => ({ film: uri(`http://www.wikidata.org/entity/${q}`), filmLabel: lit(`Film à venir ${q.slice(3)}`, { 'xml:lang': 'fr' }), links: lit(8 + Number(q.slice(-2)) % 30),
    en: lit(`Upcoming film ${q.slice(3)}`), frn: lit(`Film à venir ${q.slice(3)}`) }));
}
// temps de réponse des vraies sources (hors réseau, déjà simulé par le banc)
const DELAY = { 'api.tvmaze.com': 60, 'query.wikidata.org': 350, 'itunes.apple.com': 150, 'api.jikan.moe': 200 };

function stub(host, url, req, res) {
  const send = (obj, type = 'application/json') => setTimeout(() => {
    res.writeHead(200, { 'content-type': type, ...CORS, 'cache-control': 'max-age=60' });
    res.end(typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj));
  }, /wikipedia\.org$/.test(host) ? 80 : DELAY[host] || 0);
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'access-control-max-age': '86400' }); return res.end(); }
  const href = decodeURIComponent(url.pathname + url.search);
  if (/static\.tvmaze\.com|wikimedia\.org|mzstatic\.com/.test(host)) { res.writeHead(200, { 'content-type': 'image/jpeg', ...CORS, 'cache-control': 'max-age=86400' }); return res.end(poster); }
  if (host === 'api.tvmaze.com') {
    let m;
    if ((m = /^\/shows\/(7\d{5})\/(alternatelists|cast)/.exec(href))) return send([]);
    // prochain épisode d'une série (Prochainement) : petite réponse (~1 Ko compressé), comme la vraie.
    // Une série sur trois a un épisode annoncé, une sur trois est terminée.
    if ((m = /^\/shows\/(\d+)\?embed\[\]=nextepisode$/.exec(href))) {
      const id = Number(m[1]);
      const show = fakeShow(id, { status: id % 3 === 1 ? 'Ended' : 'Running' });
      if (id % 3 === 0) show._embedded = { nextepisode: { id: id * 10 + 1, name: 'Prochain épisode', season: 3, number: 1 + (id % 8), airdate: shift(todayISO(), id % 40), runtime: 45 } };
      return send(show);
    }
    if ((m = /^\/shows\/(7\d{5})/.exec(href))) {
      const id = Number(m[1]); const [seasons, per] = seasonsOf(id - 700000);
      const eps = []; const ss = [];
      for (let sn = 1; sn <= seasons; sn += 1) {
        ss.push({ id: id * 100 + sn, number: sn, name: '', episodeOrder: per, premiereDate: `${2000 + sn}-01-01` });
        for (let e = 1; e <= per; e += 1) eps.push({ id: id * 10000 + sn * 100 + e, name: `Épisode ${e} de la saison ${sn}`, season: sn, number: e, airdate: `${2000 + sn}-02-${String(1 + e % 27).padStart(2, '0')}`, runtime: 20 + (id + e) % 40, summary: `<p>Résumé de l'épisode ${e}. ${'Il se passe des choses. '.repeat(3)}</p>` });
      }
      return send({ id, name: `Série de test n° ${id - 700000}`, premiered: '2000-01-01', genres: ['Drama'], image: { medium: `https://static.tvmaze.com/uploads/images/medium_portrait/1/${id}.jpg`, original: `https://static.tvmaze.com/uploads/images/original_untouched/1/${id}.jpg` }, summary: '<p>Une série de test.</p>', averageRuntime: 40, status: 'Ended', _embedded: { seasons: ss, episodes: eps } });
    }
    // programmes du jour (Prochainement) : web (tous pays, mondial seul ou un pays) et télévision française
    if (url.pathname === '/schedule/web') return send(fakeWebSchedule(url.searchParams.get('date') || todayISO(), url.searchParams.has('country') ? url.searchParams.get('country') : null));
    if (url.pathname === '/schedule') return send([]);
    // séries mises à jour (jour : ~2,8 Ko compressés ; semaine : ~13 Ko) : une série du banc sur dix vient de changer
    if (url.pathname === '/updates/shows') {
      const week = url.searchParams.get('since') === 'week';
      const now = Math.floor(Date.now() / 1000);
      const out = {};
      const r = seeded(week ? 2 : 1);
      for (let i = 0; i < (week ? 2600 : 560); i += 1) out[1000 + Math.floor(r() * 90000)] = now - Math.floor(r() * (week ? 604800 : 86400));
      for (let id = 700001; id <= 700260; id += 1) if (id % 10 === 0) out[id] = now - 1800;
      return send(out);
    }
    // recherche : le 1er résultat porte exactement le titre cherché (comme le vrai TVMaze pour un vrai titre)
    if (href.startsWith('/search/shows')) {
      const q = url.searchParams.get('q') || 'Série';
      const title = q.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
      const base = 700300 + hash(q) % 600;
      return send(Array.from({ length: 10 }, (_, i) => ({ score: 0.9 - i / 12, show: fakeShow(base + i, { name: i === 0 ? title : `${title} ${['Legacy', 'Files', 'Origins', 'Kids', 'Reloaded', 'Stories', 'Club', 'Show', 'Tonight'][i - 1]}`, weight: 90 - i * 6, status: 'Ended' }) })));
    }
    return send([]);
  }
  if (host === 'itunes.apple.com') {
    if (href.startsWith('/search')) return send({ resultCount: 8, results: Array.from({ length: 8 }, (_, i) => ({ wrapperType: 'track', kind: 'feature-movie', trackId: 5000 + i, trackName: `${url.searchParams.get('term') || 'Film'} ${i + 1}`, releaseDate: `${2000 + i}-05-05T07:00:00Z`, primaryGenreName: 'Drame', artworkUrl100: `https://is1-ssl.mzstatic.com/image/thumb/Video/${i}/100x100bb.jpg`, longDescription: 'Un film de test. '.repeat(8), trackTimeMillis: 6600000, country: 'FRA' })) });
    return send({ resultCount: 0, results: [] });
  }
  if (host === 'query.wikidata.org') {
    const type = 'application/sparql-results+json';
    const vars = (rows) => ({ head: { vars: [...new Set(rows.flatMap((row) => Object.keys(row)))] }, results: { bindings: rows } });
    // recherche par début de titre : ~8 œuvres, dont le titre exact (comme le vrai Wikidata) ; en plein texte : rien de plus
    const search = /mwapi:search "([^"]*)"/.exec(href);
    if (search && href.includes('EntitySearch')) return send(vars(wdSearchRows(search[1])), type);
    if (href.includes('mwapi:srsearch')) return send(vars([]), type);
    if (href.includes('hint:rangeSafe') && href.includes('wdt:P577')) return send(vars(wdUpcomingDates()), type);
    if (href.includes('?filmLabel') && href.includes('VALUES ?film')) return send(vars(wdUpcomingDetails(href)), type);
    const g = Number(/wd:Q9(\d{5})/.exec(href)?.[1]);
    if (Number.isFinite(g)) return send({ results: { bindings: [{ itemLabel: { value: `Film de test n° ${g}` }, d: { value: '2001-05-05T00:00:00Z' }, countries: { value: 'france' }, genres: { value: 'drame|comédie' }, duration: { value: '110' }, en: { value: `Test film ${g}` }, fr: { value: `Film de test ${g}` } }] } }, type);
    return send({ results: { bindings: [] } }, type);
  }
  if (/wikipedia\.org$/.test(host) && href.includes('/page/summary')) return send({ extract: 'Un film de test, avec des acteurs de test. '.repeat(8), thumbnail: { source: 'https://upload.wikimedia.org/x/thumb.jpg' }, originalimage: { source: 'https://upload.wikimedia.org/x/full.jpg' } });
  if (host === 'api.jikan.moe') return send({ data: [] });
  if (/mymemory/.test(host)) return send({ responseData: { translatedText: 'Traduction de test.' }, responseStatus: 200 });
  return send({});
}

const server = http2.createSecureServer({ key: fs.readFileSync(`${DIR}/key.pem`), cert: fs.readFileSync(`${DIR}/cert.pem`), allowHTTP1: true }, (req, res) => {
  const host = (req.headers['x-stub-host'] || req.headers[':authority'] || req.headers.host || 'localhost').replace(/:\d+$/, '');
  const url = new URL(req.url, 'https://localhost');
  if (host !== 'localhost') return stub(host, url, req, res);
  const ctl = /^\/__ctl\/maxage\/(\d+)$/.exec(url.pathname);
  if (ctl) { maxAge = Number(ctl[1]); res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`max-age=${maxAge}`); }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(REPO, path.normalize(p));
  if (!file.startsWith(REPO) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('404'); }
  const entry = load(file);
  const headers = { 'content-type': entry.type, 'cache-control': `max-age=${maxAge}`, etag: entry.etag, 'last-modified': new Date(entry.mtime).toUTCString(), vary: 'Accept-Encoding' };
  if (req.headers['if-none-match'] === entry.etag) { res.writeHead(304, headers); return res.end(); }
  const gz = entry.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, { ...headers, ...(gz ? { 'content-encoding': 'gzip' } : {}), 'content-length': (gz ? entry.gz : entry.body).length });
  res.end(gz ? entry.gz : entry.body);
});
server.listen(PORT, () => console.log(`Serveur de test (HTTP/2, gzip, cache 10 min) : https://localhost:${PORT}/`));

// ---------------------------------------------------------------------------
//  Passerelle API : https://localhost:54399 → pile locale (http://localhost:54321).
//  Comme Supabase en ligne : HTTP/2, JSON compressé (gzip), préparation CORS gardée 24 h
//  (PostgREST répond « access-control-max-age: 86400 »). Sans elle, la pile locale
//  enverrait des mégaoctets non compressés, ce qui fausserait les mesures sur téléphone.
//  Le temps réel (websocket) passe toujours par ws://localhost:54321.
// ---------------------------------------------------------------------------
import http from 'node:http';
const gate = http2.createSecureServer({ key: fs.readFileSync(`${DIR}/key.pem`), cert: fs.readFileSync(`${DIR}/cert.pem`), allowHTTP1: true }, (req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': req.headers['access-control-request-headers'] || '*', 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS', 'access-control-expose-headers': '*', 'access-control-max-age': '86400' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(':') && !['host', 'connection', 'accept-encoding'].includes(k)));
  const up = http.request({ host: 'localhost', port: 54321, path: req.url, method: req.method, headers }, (r) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => {
      let body = Buffer.concat(chunks);
      const out = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !['content-length', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'proxy-connection', 'access-control-allow-origin', 'access-control-expose-headers'].includes(k)));
      if (body.length > 1024 && /json|text/.test(r.headers['content-type'] || '') && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body, { level: 6 }); out['content-encoding'] = 'gzip'; }
      res.writeHead(r.statusCode, { ...out, ...cors, 'content-length': body.length });
      res.end(body);
    });
  });
  up.on('error', (e) => { res.writeHead(502, cors); res.end(String(e)); });
  req.pipe(up);
});
if (!process.env.NO_GATEWAY) gate.listen(54399, () => console.log('Passerelle API (HTTP/2, gzip) : https://localhost:54399'));
