// ============================================================================
//  Banc de mesure de la vitesse (V6, mission 2). Pile Supabase LOCALE seulement.
//
//    1. bash up.sh <dépôt>                       (pile locale)
//    2. node tests/perf/seed.mjs                 (comptes perf-vide / perf-plein + amis)
//    3. node tests/perf/serve.mjs &              (serveur « comme GitHub Pages », HTTP/2 + gzip)
//    4. node tests/perf/mesure.mjs               (variables ci-dessous)
//
//  PROFIL=ordinateur|iphone   iphone = iPhone 13, réseau 4G lent (150 ms, 1,6 Mbit/s), processeur 4 fois plus lent
//  COMPTE=vide|plein          compte neuf, ou très rempli (1 560 œuvres, 10 946 notes, 12 amis)
//  ETIQUETTE=avant|apres      nom du fichier de résultats : /tmp/perf-<ETIQUETTE>-<profil>-<compte>.json
//  SEULEMENT=a,b              ne rejouer que ces scénarios (id)
//  SOURCES=simulees|reelles   sources de films : réponses simulées (reproductible, par défaut) ou vraies
//
//  Les affiches sont servies par le banc (JPEG de 28 Ko, comme une vignette TVMaze) avec le même débit simulé.
//  Chaque scénario donne : « prêt » (la page n'a plus de rond qui tourne et affiche du contenu),
//  « stable » (plus aucune modification pendant 0,5 s), nombre de requêtes, octets, tâches longues (> 50 ms,
//  elles bloquent l'écran) et nombre d'éléments dans la page.
// ============================================================================
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import https from 'node:https';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');

const PROFIL = process.env.PROFIL || 'iphone';
const COMPTE = process.env.COMPTE || 'plein';
const ETIQ = process.env.ETIQUETTE || 'avant';
const ONLY = process.env.SEULEMENT ? process.env.SEULEMENT.split(',') : null;
const REELLES = process.env.SOURCES === 'reelles';
const SITE = process.env.SITE_URL || 'https://localhost:8443/';
const PHONE = PROFIL === 'iphone';
// réseau simulé
const NET = PHONE ? { latency: 150, down: 1.6e6 / 8, up: 750e3 / 8 } : { latency: 20, down: 20e6 / 8, up: 10e6 / 8 };
const CPU = PHONE ? 4 : 1;
const DB = 'postgresql://postgres:postgres@localhost:54322/postgres';
const psql = (q) => execFileSync('psql', [DB, '-Atqc', q], { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const email = `perf-${COMPTE}@test.local`;
const uid = psql(`select id from auth.users where email = '${email}'`);
if (!uid) throw new Error('Compte de test introuvable : lance d’abord tests/perf/seed.mjs');

// ---------------------------------------------------------------------------
//  Navigateur, réseau, enregistrement des requêtes
// ---------------------------------------------------------------------------
const FAUX = ['static.tvmaze.com', 'api.tvmaze.com', 'itunes.apple.com', 'is1-ssl.mzstatic.com', 'query.wikidata.org', 'fr.wikipedia.org', 'en.wikipedia.org', 'upload.wikimedia.org', 'commons.wikimedia.org', 'api.jikan.moe', 'api.mymemory.translated.net'];
const browser = sansGuide(await chromium.launch({ args: ['--ignore-certificate-errors'] }));
const context = await browser.newContext({ ...(PHONE ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } }), ignoreHTTPSErrors: true, serviceWorkers: 'block', colorScheme: 'dark' });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: NET.latency, downloadThroughput: NET.down, uploadThroughput: NET.up });
if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

const reqs = []; // { id, url, type, host, t0, t1, bytes, status, cache }
const byId = new Map();
cdp.on('Network.requestWillBeSent', (e) => {
  if (e.request.url.startsWith('data:') || e.request.url.startsWith('blob:') || e.type === 'Preflight' || e.request.method === 'OPTIONS') return;
  const url = new URL(e.request.url);
  const r = { id: e.requestId, url: e.request.url, path: url.pathname + url.search, host: url.host, type: e.type, t0: Date.now(), t1: null, bytes: 0, status: 0, cache: false };
  reqs.push(r); byId.set(e.requestId, r);
});
cdp.on('Network.responseReceived', (e) => { const r = byId.get(e.requestId); if (r) { r.status = e.response.status; r.cache = r.cache || !!(e.response.fromDiskCache || e.response.fromServiceWorker); } });
cdp.on('Network.requestServedFromCache', (e) => { const r = byId.get(e.requestId); if (r) r.cache = true; }); // servi par le cache du navigateur : aucun octet sur le réseau
cdp.on('Network.loadingFinished', (e) => { const r = byId.get(e.requestId); if (r) { r.t1 = Date.now(); r.bytes = e.encodedDataLength; } });
cdp.on('Network.loadingFailed', (e) => { const r = byId.get(e.requestId); if (r) { r.t1 = Date.now(); r.status = r.status || -1; } });
const kind = (r) => (r.host.endsWith(':54399') ? (r.path.startsWith('/auth') ? 'auth' : 'supabase')
  : r.host === new URL(SITE).host ? (r.type === 'Script' ? 'js' : r.type === 'Stylesheet' ? 'css' : r.type === 'Document' ? 'html' : 'site')
  : /tvmaze\.com$/.test(r.host) && r.type === 'Image' || /mzstatic|wikimedia/.test(r.host) ? 'image'
  : /fonts\./.test(r.host) ? 'police' : /cloudflare/.test(r.host) ? 'captcha' : 'externe');
function summarize(from, to = Date.now()) {
  const all = reqs.filter((r) => r.t0 >= from && r.t0 <= to);
  const list = all.filter((r) => !r.cache && !simule.cache.has(r.id)); // seulement ce qui passe vraiment par le réseau
  const out = { requetes: list.length, cache: all.length - list.length, octets: 0, supabase: 0, supabaseMs: 0, externes: 0, images: 0, js: 0, css: 0, octetsJs: 0, octetsCss: 0, octetsImages: 0 };
  for (const r of list) {
    const k = kind(r);
    if (simule.bytes.has(r.id)) r.bytes = simule.bytes.get(r.id);
    out.octets += r.bytes || 0;
    if (k === 'supabase') { out.supabase += 1; out.supabaseMs += (r.t1 || to) - r.t0; }
    else if (k === 'externe') out.externes += 1;
    else if (k === 'image') { out.images += 1; out.octetsImages += r.bytes || 0; }
    else if (k === 'js') { out.js += 1; out.octetsJs += r.bytes || 0; }
    else if (k === 'css') { out.css += 1; out.octetsCss += r.bytes || 0; }
  }
  return out;
}

// ---------------------------------------------------------------------------
//  Sources simulées : les requêtes vers TVMaze, iTunes, Wikidata, Wikipédia et leurs images sont
//  interceptées (protocole Chrome « Fetch », qui ne coupe PAS le cache du navigateur, contrairement à
//  page.route) et envoyées au serveur du banc, qui répond toujours pareil (voir tests/perf/serve.mjs).
//  Le réseau simulé est reproduit à la main pour ces réponses : latence + débit partagé entre elles.
//  Les images déjà vues sont « en cache » (aucune requête), comme dans un vrai navigateur.
// ---------------------------------------------------------------------------
const simule = { bytes: new Map(), cache: new Set() };
const imagesVues = new Set();
let tuyau = 0; // instant où la ligne simulée est libre
const askStub = (url, method, accept) => new Promise((resolve, reject) => {
  const u = new URL(url);
  const rq = https.request({ host: 'localhost', port: Number(new URL(SITE).port), path: u.pathname + u.search, method, headers: { 'x-stub-host': u.host, accept: accept || '*/*' }, rejectUnauthorized: false }, (r) => {
    const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c) }));
  });
  rq.on('error', reject); rq.end();
});
if (!REELLES) {
  await cdp.send('Fetch.enable', { patterns: FAUX.map((h) => ({ urlPattern: `https://${h}/*`, requestStage: 'Request' })) });
  cdp.on('Fetch.requestPaused', async (e) => {
    try {
      const enCache = e.resourceType === 'Image' && imagesVues.has(e.request.url);
      const rep = await askStub(e.request.url, e.request.method, e.request.headers.Accept || e.request.headers.accept);
      if (e.resourceType === 'Image') imagesVues.add(e.request.url);
      // + en-têtes ; le JSON des vraies sources arrive compressé (gzip) : on compte sa taille compressée
      const json = /json/.test(rep.headers['content-type'] || '');
      const octets = enCache ? 0 : (json ? zlib.gzipSync(rep.body).length : rep.body.length) + 300;
      if (enCache) simule.cache.add(e.networkId);
      else {
        const debut = Math.max(Date.now() + NET.latency, tuyau);
        tuyau = debut + (octets / NET.down) * 1000;
        const attente = tuyau - Date.now();
        if (attente > 0) await sleep(attente);
      }
      simule.bytes.set(e.networkId, octets);
      const entetes = Object.entries(rep.headers).filter(([k]) => !['content-length', 'transfer-encoding', 'connection', 'keep-alive', 'content-encoding'].includes(k)).map(([name, value]) => ({ name, value: String(value) }));
      await cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: rep.status, responseHeaders: entetes, body: rep.body.toString('base64') });
    } catch (err) { await cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'Failed' }).catch(() => {}); }
  });
}

// ---------------------------------------------------------------------------
//  Instrumentation dans la page : tâches longues + « prêt / stable »
// ---------------------------------------------------------------------------
await page.addInitScript(() => {
  // service worker coupé pendant les mesures : on simule un service worker « prêt » pour que Réglages (notifications) ne
  // attende pas 15 s une réponse qui ne viendra jamais (c'est un défaut du banc, pas du site)
  try { Object.defineProperty(navigator.serviceWorker, 'ready', { get: () => Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(null), permissionState: () => Promise.resolve('prompt') }, showNotification() {} }) }); } catch { /* */ }
  window.__long = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch { /* non pris en charge */ }
  window.__paint = {};
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__paint[e.name] = e.startTime; }).observe({ type: 'paint', buffered: true }); } catch { /* */ }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__paint.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch { /* */ }
  /** Attend que la page soit « prête » puis « stable ». start() lance l'action (navigation, clic…). */
  // moment où le site est utilisable après un chargement de page (barre du haut + page affichée, sans rond qui tourne)
  // « occupé » = un rond qui tourne VISIBLE (un rond caché ne compte pas ; la recherche des acteurs, qui continue en
  // arrière-plan sous les chiffres de la page Stats, non plus : la page est déjà utilisable)
  window.__busy = (v) => {
    const on = [...v.querySelectorAll('.spinner, .skeleton, [aria-busy="true"]')].filter((e) => !e.closest('[hidden], .stats-progress, .panel__empty') && e.getClientRects().length > 0);
    if (on.length) window.__busyWho = on.slice(0, 2).map((e) => (e.parentElement?.className || '') + ' « ' + (e.parentElement?.textContent || '').slice(0, 50) + ' »').join(' | ');
    return on.length > 0;
  };
  window.__boot = null;
  const bootCheck = () => {
    if (window.__boot !== null) return;
    const v = document.querySelector('#view');
    if (document.querySelector('.topbar') && v && v.getElementsByTagName('*').length >= 10 && !window.__busy(v)) window.__boot = performance.now();
  };
  document.addEventListener('DOMContentLoaded', () => new MutationObserver(bootCheck).observe(document.documentElement, { subtree: true, childList: true }));
  window.__watch = ({ start, readySel = null, minNodes = 10, quiet = 500, timeout = 60000, root = '#view' }) => new Promise((resolve) => {
    const t0 = performance.now(); const long0 = window.__long.length;
    let last = t0; let ready = null; let mutations = 0;
    const view = () => document.querySelector(root) || document.body;
    const check = () => {
      if (ready !== null || mutations === 0) return; // « prêt » : après que la page a commencé à changer
      const v = view();
      if (readySel ? v.querySelector(readySel) : (v.getElementsByTagName('*').length >= minNodes && !window.__busy(v))) ready = performance.now() - t0;
    };
    const mo = new MutationObserver(() => { last = performance.now(); mutations += 1; check(); });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'src', 'style'] });
    const now_ = () => performance.now();
    const done = () => {
      mo.disconnect();
      const tasks = window.__long.slice(long0).filter(([s]) => s >= t0);
      const view2 = view();
      resolve({ pret: ready === null ? null : Math.round(ready), stable: Math.round(last - t0 - 0), blocage: Math.round(tasks.reduce((a, [, d]) => a + Math.max(0, d - 50), 0)), plusLongue: Math.round(Math.max(0, ...tasks.map(([, d]) => d))),
        elements: document.getElementsByTagName('*').length, elementsPage: view2.getElementsByTagName('*').length, mutations, ...(now_() - t0 > 3000 && window.__busyWho ? { attendu: window.__busyWho } : {}) });
    };
    const tick = () => {
      check();
      const now = performance.now();
      if ((ready !== null && now - last >= quiet) || now - t0 > timeout) return done();
      setTimeout(tick, 50);
    };
    start();
    check();
    setTimeout(tick, 50);
  });
});

// ---------------------------------------------------------------------------
//  Scénarios
// ---------------------------------------------------------------------------
const results = [];
const wanted = (id) => !ONLY || ONLY.includes(id);
async function record(id, label, group, fn, { always = false } = {}) {
  if (!wanted(id)) { if (always) await fn().catch(() => {}); return null; } // les étapes de connexion se font toujours
  const from = Date.now();
  let res;
  const prof = process.env.PROFIL_CPU === id; // PROFIL_CPU=<id> : enregistre où le processeur passe son temps pendant ce scénario
  if (prof) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
  try { res = await fn(); } catch (e) { res = { erreur: String(e.message).split('\n')[0] }; }
  if (prof) { const { profile } = await cdp.send('Profiler.stop'); fs.writeFileSync(`/tmp/cpu-${id}.json`, JSON.stringify(profile)); }
  const row = { id, groupe: group, nom: label, ...res, ...(res?.sansReseau ? {} : summarize(from)) };
  if (process.env.DETAIL) { // liste des requêtes Supabase (chemin → nombre, durée cumulée)
    const d = {};
    for (const r of reqs.filter((q) => q.t0 >= from && kind(q) === 'supabase')) { const k = r.path.replace(/\?.*$/, '').replace('/rest/v1/', '') + (/select=/.test(r.path) ? '' : ''); d[k] = d[k] || [0, 0]; d[k][0] += 1; d[k][1] += (r.t1 || Date.now()) - r.t0; }
    row.detailSupabase = d;
  }
  if (process.env.EXT) { const d = {}; for (const r of reqs.filter((q) => q.t0 >= from && kind(q) === 'externe' && !q.cache)) { const k = r.host + r.path.replace(/\?.*$/, '').replace(/\d{4,}/g, 'N').slice(0, 60); d[k] = (d[k] || 0) + 1; } row.detailExterne = d; console.log(JSON.stringify(d)); }
  if (process.env.CHRONO) console.log(reqs.filter((q) => q.t0 >= from && kind(q) === 'supabase').map((q) => `${q.path.replace(/^\/(rest\/v1\/)?/, '').replace(/\?.*$/, '')}@${q.t0 - from}+${(q.t1 || Date.now()) - q.t0}`).join(' '));
  if (process.env.JS) console.log(reqs.filter((q) => q.t0 >= from && !['supabase', 'externe', 'image'].includes(kind(q))).map((q) => `${q.path.replace(/^\/js\//, '')}@${q.t0 - from}+${(q.t1 || Date.now()) - q.t0}${q.cache ? 'c' : ''}`).join(' '));
  results.push(row);
  console.log(`${id.padEnd(22)} ${label.padEnd(46)} prêt ${String(row.pret ?? '-').padStart(6)} ms · stable ${String(row.stable ?? '-').padStart(6)} · blocage ${String(row.blocage ?? '-').padStart(5)} · req ${String(row.requetes ?? '-').padStart(3)} (supabase ${row.supabase ?? '-'}, ext ${row.externes ?? '-'}) · ${Math.round((row.octets || 0) / 1024)} Ko ${row.erreur ? '· ERREUR ' + row.erreur : ''}`);
  return row;
}
/** Navigue (changement de #) et mesure. */
const go = (hash, extra = {}) => page.evaluate(({ hash, extra }) => window.__watch({ ...extra, start: () => { location.hash = hash; } }), { hash, extra });
async function away(...avoid) { // page « de passage » : jamais la page qu'on vient de mesurer ni la suivante (sinon rien ne change à l'écran)
  const hash = ['#/importer', '#/compte', '#/reglages'].find((h) => !avoid.includes(h));
  await page.evaluate((h) => { location.hash = h; }, hash); await sleep(700);
}
async function login() {
  await page.goto(SITE, { waitUntil: 'commit' });
  await page.waitForSelector('#auth-email', { timeout: 60000 });
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', 'motdepasse123');
}

// ---- 1. Démarrage et connexion (visite à froid : aucun cache)
await record('demarrage-froid', 'Page de connexion, 1re visite (rien en cache)', 'Démarrage', async () => {
  const t0 = Date.now();
  await page.goto(SITE, { waitUntil: 'commit' });
  await page.waitForSelector('#auth-email', { timeout: 60000 });
  const t1 = Date.now();
  await sleep(1200);
  const nav = await page.evaluate(() => ({ fcp: window.__paint['first-contentful-paint'], lcp: window.__paint.lcp, dcl: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd, load: performance.getEntriesByType('navigation')[0]?.loadEventEnd, elements: document.getElementsByTagName('*').length }));
  const s = summarize(t0);
  return { pret: t1 - t0, stable: Math.round(nav.load || 0), fcp: Math.round(nav.fcp || 0), lcp: Math.round(nav.lcp || 0), elements: nav.elements, sansReseau: true, ...s };
}, { always: true });
await page.fill('#auth-email', email);
await page.fill('#auth-password', 'motdepasse123');
// on attend que le captcha de test (script Cloudflare, vrai réseau) ait donné son jeton : sa durée dépend d'internet, pas du site, et ne doit pas fausser la mesure de la connexion
await page.waitForFunction(() => document.querySelector('input[name="cf-turnstile-response"]')?.value, null, { timeout: 30000 }).catch(() => {});
await sleep(400);
await record('connexion', 'Connexion → collection prête (compte ' + COMPTE + ')', 'Démarrage', () => page.evaluate(() => window.__watch({ root: '#app', readySel: '.topbar ~ .view .toolbar, .topbar ~ .view .empty', quiet: 800, start: () => document.querySelector('button[type=submit]').click() })), { always: true });
await page.waitForSelector('.topbar', { timeout: 60000 }).catch(() => {});
const stats = await page.evaluate(() => ({ elements: document.getElementsByTagName('*').length }));
// on « utilise » le site quelques secondes avant de le fermer : le temps que la copie des données soit
// gardée sur l'appareil (après la V6 ; sans effet sur une version qui n'en garde pas)
await sleep(4000);

/** Recharge la page et mesure : du début de la navigation jusqu'au moment où le site est utilisable. */
async function reloaded() {
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => window.__boot !== null, null, { timeout: 90000, polling: 50 });
  const r = await page.evaluate(() => ({ pret: Math.round(window.__boot), fcp: Math.round(window.__paint['first-contentful-paint'] || 0), lcp: Math.round(window.__paint.lcp || 0), elements: document.getElementsByTagName('*').length }));
  await sleep(1000);
  return { ...r, stable: r.pret };
}
await record('retour-rapide', 'Retour sur le site (cache valable 10 min)', 'Démarrage', reloaded);
const ctl = (n) => execFileSync('curl', ['-sk', `${new URL(SITE).origin}/__ctl/maxage/${n}`]);
ctl(0);
await record('retour-lendemain', 'Retour le lendemain (tout à revérifier, 304)', 'Démarrage', reloaded);
ctl(600);
await page.reload({ waitUntil: 'commit' });
await page.waitForSelector('.topbar', { timeout: 60000 });
await sleep(1500);

// ---- 2. Pages (1re ouverture puis 2e ouverture)
const friend = psql(`select user_id from profiles where pseudo = 'perf_ami1'`);
const list = psql(`select id from lists where user_id = '${uid}' limit 1`);
const PAGES = [
  ['collection', 'Ma collection', '#/'], ['a-voir', 'À voir', '#/a-voir'], ['pour-toi', 'Pour toi (suggestions)', '#/pour-toi'], ['amis-aime', 'Mes amis ont aimé', '#/amis-ont-aime'],
  ['refus', 'Idées écartées', '#/refus'], ['prochainement', 'Prochainement', '#/prochainement'], ['stats', 'Statistiques', '#/stats'], ['recaps', 'Récaps', '#/recaps'],
  ['amis', 'Amis (fil d’activité)', '#/amis'], ['profil-ami', 'Profil d’un ami', `#/profil/${friend}`], ['confidentialite', 'Confidentialité', '#/confidentialite'],
  ['objectifs', 'Objectifs', '#/objectifs'], ['notifications', 'Notifications', '#/notifications'], ['listes', 'Mes listes', '#/listes'], ['liste', 'Une liste (60 titres)', `#/liste/${list}`],
  ['badges', 'Badges', '#/badges'], ['admin', 'Administration', '#/admin'], ['compte', 'Compte', '#/compte'], ['reglages', 'Réglages', '#/reglages'], ['importer', 'Importer', '#/importer'],
  ['fiche-film', 'Fiche d’un film', '#/oeuvre/wikidata/Q900050'], ['fiche-serie', 'Fiche d’une série (3 saisons)', '#/oeuvre/tvmaze/700010'],
  ['fiche-serie-longue', 'Fiche d’une série de 1 100 épisodes', '#/oeuvre/tvmaze/700001'], ['recherche', 'Résultats de recherche « matrix »', '#/recherche/matrix'],
];
for (const [id, label, hash] of PAGES) {
  if (COMPTE === 'vide' && /^(fiche-serie|fiche-serie-longue|fiche-film|liste|profil-ami|admin)$/.test(id)) continue;
  await record(`${id}`, `${label}, 1re ouverture`, 'Pages', () => go(hash));
  await away(hash, PAGES[PAGES.findIndex((p) => p[0] === id) + 1]?.[2]);
  await record(`${id}-2`, `${label}, 2e ouverture`, 'Pages (2e fois)', () => go(hash));
  await away(hash, PAGES[PAGES.findIndex((p) => p[0] === id) + 1]?.[2]);
}

// ---- 3. Actions
if (COMPTE === 'plein') {
  await go('#/'); await sleep(800);
  await record('filtre-type', 'Collection : filtre « Séries »', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view .results', minNodes: 1, quiet: 300, start: () => [...document.querySelectorAll('.segmented__btn')].find((b) => b.textContent === 'Séries').click() })));
  await record('filtre-tout', 'Collection : retour à « Tout »', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view .results', minNodes: 1, quiet: 300, start: () => [...document.querySelectorAll('.segmented__btn')].find((b) => b.textContent === 'Tout').click() })));
  await record('tri-note', 'Collection : tri par note', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view .results', minNodes: 1, quiet: 300, start: () => { const s = document.querySelector('select[aria-label="Trier par"]'); s.value = 'rating'; s.dispatchEvent(new Event('change')); } })));
  await record('texte-collection', 'Collection : taper « Film de test n° 12 »', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view .results', minNodes: 1, quiet: 300, start: () => { const i = document.querySelector('input[aria-label="Rechercher dans ma collection"]'); i.value = 'Film de test n° 12'; i.dispatchEvent(new Event('input')); } })));
  // fluidité du défilement : images par seconde pendant 3 s de défilement de la collection
  await go('#/'); await sleep(1500);
  await record('defilement', 'Collection : défilement sur 3 s (fluidité)', 'Fluidité', async () => {
    const r = await page.evaluate(() => new Promise((resolve) => {
      const frames = []; let last = performance.now(); const t0 = last; let y = 0;
      const step = (now) => { frames.push(now - last); last = now; y += 40; window.scrollTo(0, y); if (now - t0 < 3000) requestAnimationFrame(step); else resolve(frames); };
      requestAnimationFrame(step);
    }));
    const n = r.length; const slow = r.filter((d) => d > 50).length;
    return { pret: Math.round(r.reduce((a, d) => a + d, 0) / n), stable: Math.round(Math.max(...r)), blocage: slow, fps: Math.round(1000 / (r.reduce((a, d) => a + d, 0) / n)), images: n };
  });
  await go('#/'); await sleep(500);
  await page.evaluate(() => window.scrollTo(0, 0));
}
// recherche dans la barre (sources réelles ou simulées : seulement la vitesse de l'interface est comparable)
if (COMPTE === 'plein' || true) {
  await go('#/'); await sleep(500);
  await record('barre-recherche', 'Barre de recherche : taper « matrix »', 'Actions', () => page.evaluate(() => window.__watch({ root: '.search', readySel: '.search__item, .search__row, li[role=option]', quiet: 600, timeout: 20000, start: () => { const i = document.querySelector('.search__input'); i.focus(); i.value = 'matrix'; i.dispatchEvent(new Event('input', { bubbles: true })); } })));
  await page.evaluate(() => { const i = document.querySelector('.search__input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); });
}
// (après la V6) le geste le plus courant : taper un titre puis Entrée tout de suite → page de résultats complète
// (toutes les sources ont répondu). Mesuré à la main : la page de résultats n'a pas de « rond » au départ.
if (wanted('recherche-entree')) {
  await go('#/'); await sleep(500);
  await record('recherche-entree', 'Barre puis Entrée : « inception » → tous les résultats', 'Actions', () => page.evaluate(() => new Promise((resolve) => {
    const t0 = performance.now(); let pret = null; let premiers = null;
    const i = document.querySelector('.search__input'); i.focus(); i.value = 'inception'; i.dispatchEvent(new Event('input', { bubbles: true }));
    setTimeout(() => i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 450); // Entrée juste après les suggestions
    const tick = () => {
      const page = (document.querySelector('#view .page-title')?.textContent || '').startsWith('Résultats pour') && document.querySelector('#view .card:not(.card--skeleton)');
      if (page && premiers === null) premiers = Math.round(performance.now() - t0);
      if (page && !document.querySelector('#view .results__pending')) { pret = Math.round(performance.now() - t0); return resolve({ pret, stable: pret, premiers }); }
      if (performance.now() - t0 > 30000) return resolve({ pret: null, stable: null, premiers });
      setTimeout(tick, 30);
    };
    tick();
  })));
  await page.evaluate(() => { const i = document.querySelector('.search__input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); });
}
// (après la V6) Prochainement quand on revient 7 h plus tard : les copies gardées ont vieilli, il faut revérifier
if (wanted('prochainement-lendemain')) {
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('macinetheque:prochainement:')) continue;
      const copy = JSON.parse(localStorage.getItem(key));
      copy.time -= 7 * 3600000;
      if (key.includes(':mine:')) for (const entry of Object.values(copy.value || {})) if (entry?.t) entry.t -= 7 * 3600000;
      localStorage.setItem(key, JSON.stringify(copy));
    }
  });
  await page.evaluate(() => { location.hash = '#/'; });
  await page.reload({ waitUntil: 'commit' }); // mémoire du site vidée, comme une nouvelle visite
  await page.waitForSelector('.topbar', { timeout: 60000 }); await sleep(2500);
  await record('prochainement-lendemain', 'Prochainement, 7 h plus tard (copies à revérifier)', 'Pages', () => go('#/prochainement'));
}
if (COMPTE === 'plein') {
  // noter un film depuis sa fiche
  await go('#/oeuvre/wikidata/Q900060', {}); await sleep(1500);
  await record('noter-film', 'Fiche film : donner 4 étoiles', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view', readySel: '.is-pop', quiet: 600, start: () => document.querySelector('.stars--input .star:nth-child(4)').click() })));
  await sleep(500);
  // série longue : ouvrir une saison (52 épisodes), marquer un épisode, marquer toute la saison
  await go('#/oeuvre/tvmaze/700001'); await sleep(1500);
  await record('ouvrir-saison', 'Série longue : ouvrir une saison de 52 épisodes', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view', readySel: '.episode', quiet: 400, start: () => document.querySelectorAll('.season__head')[3].click() })));
  await record('ouvrir-saison-2', 'Série longue : ouvrir 5 saisons de plus', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view', minNodes: 5, quiet: 400, start: () => { for (const i of [4, 5, 6, 7, 8]) document.querySelectorAll('.season__head')[i].click(); } })));
  await sleep(500);
  await record('ep-star', 'Série longue : noter un épisode (3 étoiles)', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view', readySel: '.is-pop', quiet: 600, start: () => document.querySelector('.episode .stars--input .star:nth-child(3)').click() })));
  await sleep(500);
  // actualisation complète (⟳) : relecture de toutes les données
  await go('#/'); await sleep(800);
  await record('actualiser', 'Bouton ⟳ : actualisation complète', 'Actions', () => page.evaluate(() => window.__watch({ root: '#view', minNodes: 5, quiet: 800, start: () => document.querySelector('.topbar__refresh').click() })));
  // thème
  await go('#/reglages'); await sleep(800);
  await record('theme', 'Réglages : changer de thème', 'Actions', () => page.evaluate(() => window.__watch({ root: 'html', minNodes: 1, quiet: 400, start: () => { const b = [...document.querySelectorAll('.theme__swatch, .preset, [data-preset]')].find((x) => !x.classList.contains('is-active')); (b || document.querySelector('button')).click(); } })));
}

// ---- Import d'un historique Netflix de 5 000 lignes (lecture du fichier, regroupement, recherche de chaque œuvre)
if (COMPTE === 'plein' && wanted('import-5000')) {
  await go('#/importer'); await sleep(800);
  await record('import-5000', 'Importer : fichier Netflix de 5 000 lignes', 'Actions', async () => {
    const waiting = page.evaluate(() => window.__watch({ root: '#view', readySel: '.import__row', quiet: 2500, timeout: 150000, start: () => {} }));
    await page.setInputFiles('input.import__file', new URL('../fixtures/import/netflix-5000.csv', import.meta.url).pathname);
    return waiting;
  });
}

// ---- Sauvegarde
const out = `/tmp/perf-${ETIQ}-${PROFIL}-${COMPTE}.json`;
let merged = results;
if (ONLY && fs.existsSync(out)) { // rejeu partiel : on remplace seulement les lignes rejouées dans le fichier existant
  const old = JSON.parse(fs.readFileSync(out, 'utf8')).resultats;
  merged = old.map((r) => results.find((n) => n.id === r.id) || r);
  for (const r of results) if (!merged.some((m) => m.id === r.id)) merged.push(r);
}
fs.writeFileSync(out, JSON.stringify({ profil: PROFIL, compte: COMPTE, etiquette: ETIQ, date: new Date().toISOString(), reseau: NET, cpu: CPU, elementsApresConnexion: stats.elements, resultats: merged }, null, 1));
console.log(`\nRésultats : ${out}`);
await browser.close();
