// Aide des tests « notes et avis : rien ne se perd » (relecture de décembre 2026).
// Pile Supabase LOCALE seulement, comptes de test neufs à chaque lancement, faux TVMaze et faux TMDB.
import { createRequire } from 'node:module';
import { user, rest, check as tick } from '../social/lib.mjs';
import { installFake, cutOthers } from '../tmdb/fake.mjs';
export { rest, rpc, done } from '../social/lib.mjs';
export const pw = createRequire('/opt/node22/lib/node_modules/')('playwright');
export const SITE = process.env.SITE_URL || 'http://localhost:8080/';
const run = Date.now().toString(36).slice(-6);
let count = 0;
/** Une vérification : vraie = ✅ */
export const check = (ok, label) => tick(label, !!ok);

/** Compte de test neuf, avec son profil. */
export async function account(name) {
  count += 1;
  const u = await user(`don-${name}${count}-${run}@test.local`);
  await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: `don_${name}${count}_${run}`.slice(0, 20) } });
  return u;
}
/** « L'autre appareil » : écrit directement dans la base, sans passer par la page ouverte. */
export async function addItem(u, more) {
  const now = new Date().toISOString();
  const r = await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], countries: ['France'], year: 2010, runtime: 110, credits_at: now, refreshed_at: now, ...more } });
  if (!r.data?.[0]) throw new Error(JSON.stringify(r.data));
  return r.data[0];
}
export async function addNote(u, item, rating, more = {}) {
  const r = await rest(u, 'ratings', { method: 'POST', prefer: 'return=representation', body: { item_id: item.id, rating, watched_on: '2026-12-01', ...more } });
  if (r.status >= 300) throw new Error(JSON.stringify(r.data));
  return r.data[0];
}
export const notes = async (u, id) => (await rest(u, `ratings?select=*&order=season,episode${id ? `&item_id=eq.${id}` : ''}`)).data;
export const toWatch = (u, item) => rest(u, 'watchlist', { method: 'POST', body: { item_id: item.id } });

// Série « Casa Test » : à l'origine 7 épisodes (S1E1 à E7) ; chez « Netflix », 2 parties de 3 (l'épisode 7 n'y est pas)
export const CASA = 27436;
export const ORIGIN = { 1: [1, 2, 3, 4, 5, 6, 7].map((n) => [n, 50]) };
export const NETFLIX = { 1: [[1, 50], [2, 50], [3, 50]], 2: [[1, 50], [2, 50], [3, 50]] };
export const casaItem = (more) => ({ type: 'serie', source: 'tvmaze', source_id: String(CASA), title: 'Casa Test', numbering: 'original', seasons_meta: ORIGIN, ...more });
export const tvmaze = { alt: 'ok', show: 'ok', delay: 0 };
async function fakeTvmaze(page) {
  await page.route(/^https:\/\/api\.tvmaze\.com\//, async (route) => {
    const { pathname } = new URL(route.request().url());
    const send = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (tvmaze.delay) await new Promise((resolve) => setTimeout(resolve, tvmaze.delay));
    if (pathname === `/shows/${CASA}/alternatelists`) return tvmaze.alt === 'ok' ? send([{ id: 17, webChannel: { name: 'Netflix' } }]) : send({}, 500);
    if (pathname === '/alternatelists/17/alternateepisodes') {
      return tvmaze.alt === 'ok' ? send([1, 2, 3, 4, 5, 6].map((n) => ({ season: n <= 3 ? 1 : 2, number: n <= 3 ? n : n - 3, airdate: '2020-01-01', runtime: 50, _embedded: { episodes: [{ id: 10 + n }] } }))) : send({}, 500);
    }
    if (pathname === `/shows/${CASA}`) {
      if (tvmaze.show !== 'ok') return send({}, tvmaze.show);
      return send({
        id: CASA, name: 'Casa Test', type: 'Scripted', genres: ['Drama'], premiered: '2017-01-01', averageRuntime: 50, weight: 90, rating: { average: 8 }, image: null, summary: null, network: { country: { code: 'ES', name: 'Spain' } },
        _embedded: { seasons: [{ number: 1, premiereDate: '2017-01-01' }], episodes: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: 10 + n, season: 1, number: n, name: `Orig ${n}`, airdate: '2020-01-01', runtime: 50, summary: null })) },
      });
    }
    return send([], 404);
  });
}

/** Un « appareil » : un navigateur à part (ses propres données gardées). */
export async function device(b, more = {}) {
  const ctx = await b.newContext({ ...(process.env.DEVICE ? pw.devices[process.env.DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: process.env.SCHEME || 'dark', serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris', ...more });
  await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:sans-guide', '1'); } catch { /* indisponible */ } });
  return ctx;
}
export async function tab(ctx) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => console.log(`   erreur dans la page : ${e.message}`));
  page.on('dialog', (d) => d.accept());
  await cutOthers(page); await installFake(page); await fakeTvmaze(page);
  return page;
}
export async function login(page, u) {
  await page.goto(SITE);
  await page.fill('#auth-email', u.email); await page.fill('#auth-password', 'motdepasse123'); await page.click('button[type=submit]');
  await page.waitForSelector('.topbar', { timeout: 20000 });
  await page.waitForTimeout(700);
}
/** Deuxième onglet du même appareil (déjà connecté). */
export async function second(ctx) { const page = await tab(ctx); await page.goto(SITE); await page.waitForSelector('.topbar'); await page.waitForTimeout(1200); return page; }
export const go = async (page, hash, ms = 700) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForTimeout(ms); };
/** Exécute `fn(store, arg)` dans la page, avec js/store.js. */
export const inStore = (page, fn, arg) => page.evaluate(`(async () => { const st = await import('/js/store.js'); return (${fn})(st, ${JSON.stringify(arg ?? null)}); })()`);
export const save = (page, id, target, patch) => inStore(page, `async (st, a) => { const r = await st.saveRating(st.state.items.get(a.id), a.target, a.patch); return { offline: !!r.offline, rating: r.rating.rating }; }`, { id, target, patch });
export const shown = (page, id, season = null, episode = null) => inStore(page, '(st, a) => { const r = st.getRating(...a); return r ? { rating: r.rating, comment: r.comment, pending: !!r.pending } : null; }', [id, season, episode]);
/** Les notes qui attendent sur l'appareil. */
export const waiting = (page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('macinetheque:attente:')).flatMap(([, v]) => JSON.parse(v).map((e) => ({ key: e.key, patch: e.patch }))));
export const bar = (page) => page.evaluate(() => { const x = document.querySelector('.offbar'); return x && !x.hidden ? x.innerText.replace(/\s+/g, ' ').trim() : ''; });
/** Les écritures de notes de cette page : `answer(route, n)` répond à la n-ième (faux pour laisser passer). */
export async function onWrite(page, answer, table = 'ratings') {
  let n = 0;
  await page.route(new RegExp(`/rest/v1/${table}\\b`), (route) => (['POST', 'PATCH'].includes(route.request().method()) && answer(route, n++) !== false ? undefined : route.fallback()));
}
export const reply = (route, status, body) => { route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }); };
export const same = (label, got, wanted) => check(JSON.stringify(got) === JSON.stringify(wanted), `${label}${JSON.stringify(got) === JSON.stringify(wanted) ? '' : ` → ${JSON.stringify(got)} au lieu de ${JSON.stringify(wanted)}`}`);
/** Lance les parties demandées (ONLY=1,2…), chacune dans un navigateur neuf ; une erreur n'arrête pas les autres. */
export async function parts(list) {
  const only = process.env.ONLY?.split(',');
  const b = await pw[process.env.ENGINE || 'chromium'].launch();
  for (const [name, title, fn] of list) {
    if (only && !only.includes(name)) continue;
    console.log(`\n[${name}] ${title}`);
    try { await fn(b); } catch (error) { check(false, `partie ${name} interrompue : ${String(error.message).split('\n')[0]}`); }
  }
  await b.close();
}
