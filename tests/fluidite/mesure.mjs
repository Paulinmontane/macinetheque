// ============================================================================
//  Fluidité du parcours « j'ajoute / je note un film » et des transitions voisines :
//  mesures AVANT / APRÈS, sur la pile locale (compte de test, jamais les vraies données).
//   « avant » : le site d'avant la correction (git worktree add /tmp/avant origin/main ; servi sur :8081)
//   « après » : la pile locale (http://localhost:8080/)
//   KEYS_FILE=…/keys.env ENGINE=chromium DEVICE="iPhone 17 Pro" RUNS=3 node tests/fluidite/mesure.mjs
//   Variables : ENGINE (chromium | webkit), DEVICE, CPU (processeur ralenti, Chromium), NET=4g (réseau de téléphone, Chromium), RUNS,
//               VERSIONS (« avant,apres » par défaut), OUT (fichier JSON des résultats).
//  Pour chaque scène, la sonde (tests/fluidite/sonde.js) relève :
//    - les animations qui démarrent, jugées avec les règles de Safari sur iPhone (carte graphique ou non) ;
//    - les images du processeur principal (écarts, pire image), les longues tâches ;
//    - le délai entre le toucher et le premier retour visible.
//  MACHINE AU REPOS : rien d'autre ne doit tourner pendant la mesure.
// ============================================================================
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest } from '../social/lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const CPU = Number(process.env.CPU || 1);
const NET = process.env.NET === '4g'; // Chromium : réseau de téléphone (4G)
const RUNS = Number(process.env.RUNS || 3);
const SITES = { avant: process.env.AVANT_URL || 'http://localhost:8081/', apres: process.env.SITE_URL || 'http://localhost:8080/' };
const VERSIONS = (process.env.VERSIONS || 'avant,apres').split(',');
const POSTERS_DIR = new URL('../fixtures/posters/', import.meta.url);
const PROBE = new URL('./sonde.js', import.meta.url).pathname;
const run = Date.now().toString(36).slice(-5);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---- compte de test : 96 films notés (comme le vrai compte de Paulin) + des films « À voir » à noter
const A = await user(`fluide-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `fluide_${run}` } });
const film = (i, extra = {}) => ({ source: 'wikidata', source_id: `QF${run}${i}`, type: 'film', title: `Film ${i}`, year: 1980 + (i % 45), genres: ['Drame'], directors: [], actors: [], countries: ['France'], runtime: 100 + (i % 30), poster_url: `https://affiches.test/p${(i % 8) + 1}.svg`, ...extra });
const rated = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: Array.from({ length: 96 }, (_, i) => film(i)) })).data;
await rest(A, 'ratings', { method: 'POST', body: rated.map((it, i) => ({ item_id: it.id, rating: 1 + (i % 9) / 2, watched_on: `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}` })) });
// à noter (« À voir ») et à ajouter (pas encore dans la liste) : un lot par passage et par version
const perRun = VERSIONS.length * RUNS;
const toRate = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: Array.from({ length: perRun }, (_, i) => film(500 + i, { title: `À noter ${i + 1}` })) })).data;
await rest(A, 'watchlist', { method: 'POST', body: toRate.map((it) => ({ item_id: it.id })) });
const toAdd = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: Array.from({ length: perRun }, (_, i) => film(700 + i, { title: `À ajouter ${i + 1}` })) })).data;
// (une œuvre enregistrée sans note ni liste : sa fiche s'ouvre depuis la base, le bouton « Ajouter à ma liste à voir » est là)
console.log(`Compte de mesure : ${rated.length} films notés · moteur ${ENGINE} · ${DEVICE || 'ordinateur'} · processeur ÷${CPU}${NET ? ' · réseau 4G' : ''}`);

const browser = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
let slot = 0;

async function session(version) {
  const ctx = await browser.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), serviceWorkers: 'block', colorScheme: 'dark' });
  // effets complets (sinon une machine de test sans carte graphique passerait en « effets allégés »)
  await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:mouvement', 'complet'); } catch {} });
  await ctx.addInitScript({ path: PROBE });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); });
  await p.route(/^https?:\/\/(?!localhost|affiches\.test|challenges\.cloudflare\.com)/, (route) => route.abort());
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fs.readFileSync(new URL(new URL(route.request().url()).pathname.slice(1), POSTERS_DIR)) }));
  if (ENGINE === 'chromium' && (CPU > 1 || NET)) {
    const cdp = await ctx.newCDPSession(p);
    if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    // réseau de téléphone (4G moyenne : 120 ms d'aller-retour) : la base répond comme en vrai, pas instantanément
    if (NET) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 120, downloadThroughput: 1200000, uploadThroughput: 400000 }); }
  }
  await p.goto(SITES[version]);
  await p.fill('#auth-email', A.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('#view .card .poster img', { timeout: 30000 });
  await wait(3000); // préchargements, copie sur l'appareil… au calme
  return { p, ctx };
}

const center = (p, selector) => p.evaluate(async (s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  await new Promise((ok) => setTimeout(ok, 350));
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2, r.width];
}, selector);
const tap = async (p, x, y) => { if (DEVICE) await p.touchscreen.tap(x, y); else await p.mouse.click(x, y); };

/** Une scène : sonde lancée, action, puis `ms` millisecondes d'observation. */
async function scene(p, label, action, ms = 1400) {
  await p.evaluate((l) => window.__fluid.start(l), label);
  await action();
  await wait(ms);
  return p.evaluate(() => window.__fluid.stop());
}

const results = [];
for (const version of VERSIONS) {
  for (let r = 0; r < RUNS; r += 1) {
    const i = slot++;
    const { p, ctx } = await session(version);
    const out = { version, run: r };
    // 1. ouvrir une fiche depuis la collection (l'affiche s'agrandit)
    const card = await center(p, '#view .card:nth-child(3) .poster img');
    out.ouvrir = await scene(p, 'ouvrir une fiche', () => tap(p, card[0], card[1]), 1100);
    await p.waitForSelector('#view .item', { timeout: 10000 });
    await wait(1200);
    // 2. revenir à la collection (l'affiche retourne à sa place)
    out.revenir = await scene(p, 'revenir', () => p.evaluate(() => history.back()), 1100);
    await wait(1200);
    // 3. noter un film de « À voir » (il entre dans la collection : coche, affiche qui file, bandeau)
    await p.evaluate((h) => { location.hash = h; }, `#/oeuvre/wikidata/${toRate[i].source_id}`);
    await p.waitForSelector('#view #ma-note .star', { timeout: 15000 });
    await wait(1500);
    const star = await center(p, '#view #ma-note .star:nth-child(5)');
    out.noter = await scene(p, 'noter un nouveau film', () => tap(p, star[0] - star[2] * 0.3, star[1]), 1800);
    await wait(5000); // le bandeau s'en va
    // 4. ajouter un film à « À voir » depuis sa fiche
    await p.evaluate((h) => { location.hash = h; }, `#/oeuvre/wikidata/${toAdd[i].source_id}`);
    await p.waitForFunction(() => [...document.querySelectorAll('#view button')].some((b) => /Ajouter à ma liste à voir/.test(b.textContent)), null, { timeout: 15000 });
    await wait(1500);
    const add = await p.evaluate(async () => {
      const b = [...document.querySelectorAll('#view button')].find((x) => /Ajouter à ma liste à voir/.test(x.textContent));
      b.scrollIntoView({ block: 'center' });
      await new Promise((ok) => setTimeout(ok, 350));
      const rc = b.getBoundingClientRect();
      return [rc.left + rc.width / 2, rc.top + rc.height / 2];
    });
    out.avoir = await scene(p, 'ajouter à À voir', () => tap(p, add[0], add[1]), 1800);
    await wait(5000);
    // 5. revenir en arrière depuis cette fiche (glissement de page)
    out.retour = await scene(p, 'retour (bouton)', () => p.evaluate(() => history.back()), 1100);
    out.lite = await p.evaluate(() => window.MCMotion?.liteMotion?.() ?? null);
    out.meter = await p.evaluate(() => (window.MCMotion?.log || []).map((l) => `${l.kind}:${l.fps}/${l.worst}`));
    out.errors = p.errors;
    results.push(out);
    await ctx.close();
    console.log(`  ${version} #${r + 1} : fait`);
  }
}
await browser.close();
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify({ engine: ENGINE, device: DEVICE, cpu: CPU, results }, null, 2));

// ---- tableau
const SCENES = [['ouvrir', 'Ouvrir une fiche'], ['revenir', 'Revenir (affiche qui se range)'], ['noter', 'Noter un nouveau film'], ['avoir', 'Ajouter à « À voir »'], ['retour', 'Retour en arrière']];
const median = (list) => { const s = list.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
for (const [key, name] of SCENES) {
  console.log(`\n=== ${name}`);
  for (const version of VERSIONS) {
    const rows = results.filter((x) => x.version === version).map((x) => x[key]).filter(Boolean);
    if (!rows.length) continue;
    const anims = rows[0].anims.filter((a) => !a.color); // (les simples changements de couleur ne sont pas des mouvements)
    const gpu = anims.filter((a) => a.gpu).length;
    const fb = median(rows.map((x) => (x.feedback != null && x.tap != null ? x.feedback - x.tap : null)));
    console.log(`  ${version.padEnd(5)} : ${gpu}/${anims.length} mouvements sur la carte graphique (iPhone) · images ${median(rows.map((x) => x.fps))}/s · pire image ${median(rows.map((x) => x.worst))} ms · images ratées ${median(rows.map((x) => x.dropped))} · à-coups ${median(rows.map((x) => x.hitches))}${fb != null ? ` · toucher → retour ${fb} ms` : ''}${rows[0].longTasks ? ` · longues tâches ${rows[0].longTasks.join('+') || 'aucune'}` : ''}${rows[0].shift != null ? ` · sauts de mise en page ${median(rows.map((x) => x.shift))}${rows[0].shifted?.length ? ` (${rows[0].shifted.slice(0, 4).join(', ')})` : ''}` : ''}`);
    const seenWhy = new Set();
    for (const a of anims.filter((x) => !x.gpu)) {
      const line = `      ✗ ${a.kind} ${a.name ? `« ${a.name} » ` : ''}sur ${a.target} (${a.props.join(', ')}, ${a.easing.slice(0, 40)}) : ${a.why}`;
      if (!seenWhy.has(line)) { seenWhy.add(line); console.log(line); }
    }
  }
}
for (const version of VERSIONS) {
  const rows = results.filter((x) => x.version === version);
  console.log(`\n${version} : effets allégés déclenchés tout seuls ${rows.filter((x) => x.lite).length}/${rows.length} · compteur d'images : ${rows[0]?.meter.join(' ')}${rows.some((x) => x.errors.length) ? ` · ERREURS : ${rows.flatMap((x) => x.errors).join(' | ')}` : ''}`);
}
