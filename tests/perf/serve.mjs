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
function stub(host, url, req, res) {
  const send = (obj, type = 'application/json') => { res.writeHead(200, { 'content-type': type, ...CORS, 'cache-control': 'max-age=60' }); res.end(typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'access-control-max-age': '86400' }); return res.end(); }
  const href = decodeURIComponent(url.pathname + url.search);
  if (/static\.tvmaze\.com|wikimedia\.org|mzstatic\.com/.test(host)) { res.writeHead(200, { 'content-type': 'image/jpeg', ...CORS, 'cache-control': 'max-age=86400' }); return res.end(poster); }
  if (host === 'api.tvmaze.com') {
    let m;
    if ((m = /^\/shows\/(7\d{5})\/(alternatelists|cast)/.exec(href))) return send([]);
    if ((m = /^\/shows\/(7\d{5})/.exec(href))) {
      const id = Number(m[1]); const [seasons, per] = seasonsOf(id - 700000);
      const eps = []; const ss = [];
      for (let sn = 1; sn <= seasons; sn += 1) {
        ss.push({ id: id * 100 + sn, number: sn, name: '', episodeOrder: per, premiereDate: `${2000 + sn}-01-01` });
        for (let e = 1; e <= per; e += 1) eps.push({ id: id * 10000 + sn * 100 + e, name: `Épisode ${e} de la saison ${sn}`, season: sn, number: e, airdate: `${2000 + sn}-02-${String(1 + e % 27).padStart(2, '0')}`, runtime: 20 + (id + e) % 40, summary: `<p>Résumé de l'épisode ${e}. ${'Il se passe des choses. '.repeat(3)}</p>` });
      }
      return send({ id, name: `Série de test n° ${id - 700000}`, premiered: '2000-01-01', genres: ['Drama'], image: { medium: `https://static.tvmaze.com/uploads/images/medium_portrait/1/${id}.jpg`, original: `https://static.tvmaze.com/uploads/images/original_untouched/1/${id}.jpg` }, summary: '<p>Une série de test.</p>', averageRuntime: 40, status: 'Ended', _embedded: { seasons: ss, episodes: eps } });
    }
    if (href.startsWith('/search/shows')) return send(Array.from({ length: 8 }, (_, i) => ({ score: 1 - i / 10, show: { id: 700010 + i, name: `${(url.searchParams.get('q') || 'Série')} série ${i + 1}`, premiered: `${2000 + i}-01-01`, genres: ['Drama'], image: { medium: `https://static.tvmaze.com/uploads/images/medium_portrait/1/${700010 + i}.jpg` }, summary: '<p>Résumé.</p>', weight: 90 - i } })));
    return send([]);
  }
  if (host === 'itunes.apple.com') {
    if (href.startsWith('/search')) return send({ resultCount: 8, results: Array.from({ length: 8 }, (_, i) => ({ wrapperType: 'track', kind: 'feature-movie', trackId: 5000 + i, trackName: `${url.searchParams.get('term') || 'Film'} ${i + 1}`, releaseDate: `${2000 + i}-05-05T07:00:00Z`, primaryGenreName: 'Drame', artworkUrl100: `https://is1-ssl.mzstatic.com/image/thumb/Video/${i}/100x100bb.jpg`, longDescription: 'Un film de test. '.repeat(8), trackTimeMillis: 6600000, country: 'FRA' })) });
    return send({ resultCount: 0, results: [] });
  }
  if (host === 'query.wikidata.org') {
    const g = Number(/wd:Q9(\d{5})/.exec(href)?.[1]);
    if (Number.isFinite(g)) return send({ results: { bindings: [{ itemLabel: { value: `Film de test n° ${g}` }, d: { value: '2001-05-05T00:00:00Z' }, countries: { value: 'france' }, genres: { value: 'drame|comédie' }, duration: { value: '110' }, en: { value: `Test film ${g}` }, fr: { value: `Film de test ${g}` } }] } }, 'application/sparql-results+json');
    return send({ results: { bindings: [] } }, 'application/sparql-results+json');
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
