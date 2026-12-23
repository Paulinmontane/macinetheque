// Mesures AVANT / APRÈS la V7, mission 2 (gestes et transitions), sur un téléphone simulé :
// iPhone 13 (Chromium), processeur 4 fois plus lent, 4G lente (150 ms, 1,6 Mbit/s), compte de 400 œuvres.
//   « avant » : la version d'avant la mission (git worktree add /tmp/avant d89f043 ; node /tmp/serve-avant.mjs → http://localhost:8081/)
//   « après » : la pile locale (http://localhost:8080/)
//   KEYS_FILE=…/keys.env node tests/gestures/mesure.mjs      (MACHINE AU REPOS : rien d'autre ne doit tourner)
// Mesures (médiane de 3) : connexion → collection ; retour sur le site ; fiche ouverte ; retour à la collection ;
// changement d'onglet ; images par seconde au défilement de la collection et pendant les transitions.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';

const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const VERSIONS = { avant: process.env.AVANT_URL || 'http://localhost:8081/', apres: process.env.SITE_URL || 'http://localhost:8080/' };
const RUNS = Number(process.env.RUNS || 3);
const POSTERS_DIR = new URL('../fixtures/posters/', import.meta.url);
const run = Date.now().toString(36).slice(-5);

// ---- compte de 400 œuvres notées (pile locale)
const A = await user(`mesure-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `mesure_${run}` } });
const rows = Array.from({ length: 400 }, (_, i) => ({ source: 'wikidata', source_id: `QM${run}${i}`, type: i % 4 ? 'film' : 'serie', title: `Œuvre ${i + 1}`, year: 1970 + (i % 55), genres: ['Drame'], directors: [], actors: [], countries: ['France'], runtime: 100, poster_url: `https://affiches.test/p${(i % 8) + 1}.svg` }));
const items = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: rows })).data;
await rest(A, 'ratings', { method: 'POST', body: items.map((it, i) => ({ item_id: it.id, rating: 1 + (i % 5), watched_on: `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}` })) });
console.log(`Compte de mesure : ${items.length} œuvres notées`);

const b = sansGuide(await chromium.launch());
const median = (list) => { const s = [...list].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

async function measure(name, site) {
  const ctx = await b.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:mouvement', 'complet'); } catch {} });
  const p = await ctx.newPage();
  await cutOthers(p);
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fs.readFileSync(new URL(new URL(route.request().url()).pathname.slice(1), POSTERS_DIR)) }));
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 94000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const time = async (action, selector) => { const t0 = Date.now(); await action(); await p.waitForSelector(selector, { timeout: 60000 }); return Date.now() - t0; };
  const out = {};
  out.connexion = await time(async () => {
    await p.goto(site);
    await p.fill('#auth-email', A.email);
    await p.fill('#auth-password', 'motdepasse123');
    await p.click('button[type=submit]');
  }, '#view .card__title');
  await p.waitForTimeout(2500);
  out.retour = await time(() => p.reload(), '#view .card__title');
  await p.waitForTimeout(2500);
  // fiche : toucher une affiche → la fiche est là ; (si la collection se redessinait pile pendant le toucher,
  // le navigateur ignore ce toucher : on retouche, et on mesure depuis le dernier toucher)
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.evaluate(() => { if (window.MCMotion) window.MCMotion.log.length = 0; });
  for (let attempt = 0; attempt < 3 && !out.fiche; attempt += 1) {
    const box = await p.evaluate(async () => {
      const el = document.querySelector('#view .card:nth-child(2) .poster');
      el.scrollIntoView({ block: 'center' });
      await new Promise((ok) => setTimeout(ok, 400));
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    });
    const t0 = Date.now();
    await p.touchscreen.tap(box[0], box[1]);
    if (await p.waitForSelector('#view .item', { timeout: 8000 }).then(() => true, () => false)) out.fiche = Date.now() - t0;
    else if (process.env.DEBUG) { console.log('pas de fiche :', await p.evaluate(() => location.hash), await p.evaluate(() => document.querySelector('#view')?.innerText.slice(0, 300))); await p.screenshot({ path: `/tmp/mesure-${name}.png` }); }
  }
  if (!out.fiche) throw new Error(`${name} : la fiche ne s'ouvre pas`);
  await p.waitForTimeout(1500);
  out.retourCollection = await time(() => p.evaluate(() => history.back()), '#view .card__title');
  await p.waitForTimeout(1500);
  out.onglet = await time(() => p.evaluate(() => { location.hash = '#/stats'; }), '#view .page-title, #view h1');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { location.hash = '#/'; });
  await p.waitForSelector('#view .card__title');
  await p.waitForTimeout(1500);
  // défilement de la collection : 2 secondes, un pas par image
  const scroll = await p.evaluate(() => new Promise((resolve) => {
    const times = [];
    const start = performance.now();
    const step = (t) => { times.push(t); window.scrollBy(0, 24); if (t - start < 2000) requestAnimationFrame(step); else { const gaps = times.slice(1).map((x, i) => x - times[i]); resolve({ fps: Math.round((1000 * gaps.length) / gaps.reduce((a, g) => a + g, 0)), slow: Math.round((100 * gaps.filter((g) => g > 34).length) / gaps.length) }); } };
    requestAnimationFrame(step);
  }));
  out.defilementFps = scroll.fps;
  out.defilementLentes = scroll.slow;
  out.transitions = await p.evaluate(() => (window.MCMotion ? window.MCMotion.log.map((m) => ({ kind: m.kind, fps: m.fps, worst: m.worst })) : []));
  await ctx.close();
  return out;
}

const results = { avant: [], apres: [] };
for (let i = 0; i < RUNS; i += 1) {
  for (const name of ['avant', 'apres']) {
    const r = await measure(name, VERSIONS[name]);
    results[name].push(r);
    console.log(`${name} #${i + 1} : connexion ${r.connexion} ms · retour ${r.retour} ms · fiche ${r.fiche} ms · retour collection ${r.retourCollection} ms · onglet ${r.onglet} ms · défilement ${r.defilementFps} images/s (${r.defilementLentes} % lentes)${r.transitions.length ? ` · transitions ${r.transitions.map((t) => `${t.kind} ${t.fps}/s`).join(', ')}` : ''}`);
  }
}
await b.close();

const lines = [
  '| Mesure (iPhone 13 simulé, processeur ÷4, 4G lente) | Avant | Après |',
  '|---|---|---|',
];
const row = (label, key, unit = 'ms') => lines.push(`| ${label} | ${median(results.avant.map((r) => r[key]))} ${unit} | ${median(results.apres.map((r) => r[key]))} ${unit} |`);
row('Connexion → collection affichée', 'connexion');
row('Retour sur le site (copie de l’appareil)', 'retour');
row('Affiche touchée → fiche affichée', 'fiche');
row('Retour à la collection', 'retourCollection');
row('Changer d’onglet (Stats)', 'onglet');
row('Défilement de la collection', 'defilementFps', 'images/s');
row('… images trop lentes (> 34 ms)', 'defilementLentes', '%');
const kinds = {};
for (const r of results.apres) for (const t of r.transitions) (kinds[t.kind] ||= []).push(t);
for (const [kind, list] of Object.entries(kinds)) lines.push(`| Transition « ${kind} » (après) | — | ${median(list.map((t) => t.fps))} images/s, pire image ${Math.max(...list.map((t) => t.worst))} ms |`);
console.log(`\n${lines.join('\n')}`);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, `${lines.join('\n')}\n`);
