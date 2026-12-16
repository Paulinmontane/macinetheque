// ============================================================================
//  Récap plein écran : toucher après le dernier écran (ou avant le premier)
//  ne doit PAS rejouer l'écran (bug « 2026 affiché deux fois », déc. 2026).
//  Lancement : node tests/recap/story.ui.test.mjs   (aucune base nécessaire)
// ============================================================================
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

// petite page de test : charge le vrai site (styles + story.js) et ouvre un récap d'année fabriqué
const index = await readFile(join(ROOT, 'index.html'), 'utf8');
const css = (index.match(/<link rel="stylesheet" href="css\/[^"]+">/g) || []).join('');
const PAGE = `<!doctype html><meta charset=utf-8><script src="js/theme.js"></script><script src="lib/supabase.js"></script>${css}<body><script type=module>
  import { openStory } from './js/recap/story.js';
  window.st = openStory({ kind: 'year', key: '2026', provisional: true, minutes: 2551, films: 7, series: 1, seasons: 2, episodes: 25, average: 4.2,
    favoriteFilm: { title: 'Film A', rating: 5 }, distribution: [0, 1, 2, 3, 4], top5Films: [], top5Series: [], genres: [], countries: [],
    badges: [{ name: 'Plume', glyph: 'comment', date: '2026-12-16' }] });
</script>`;
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]);
  if (path === '/__story.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(PAGE); return; }
  try { const body = await readFile(join(ROOT, normalize(path).replace(/^(\.\.[/\\])+/, ''))); res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
}).listen(0);
const url = `http://localhost:${server.address().port}/__story.html`;

let failures = 0;
const check = (label, ok) => { console.log(`${ok ? '✅' : '❌'} ${label}`); if (!ok) failures += 1; };

for (const [name, options] of [['iPhone 13, clair', { ...devices['iPhone 13'], colorScheme: 'light' }], ['ordinateur, sombre', { viewport: { width: 1280, height: 800 }, colorScheme: 'dark' }]]) {
  const browser = await chromium.launch();
  const page = await browser.newPage(options);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url); await page.waitForFunction(() => window.st);
  const count = await page.evaluate(() => window.st.count);
  const box = await page.locator('.story__stage').boundingBox();
  const tap = (fx) => page.mouse.click(box.x + box.width * fx, box.y + box.height * 0.2);
  // compte chaque animation d'entrée qui redémarre
  await page.evaluate(() => { window.replays = 0; new MutationObserver((list) => list.forEach((m) => { if (m.oldValue?.includes('is-in') && !m.target.classList.contains('is-in')) window.replays += 1; }))
    .observe(document.querySelector('.story__stage'), { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true }); });
  for (let i = 0; i < count - 1; i += 1) { await tap(0.8); await page.waitForTimeout(120); }
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => window.replays);
  for (let i = 0; i < 3; i += 1) { await tap(0.8); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(250); }
  check(`${name} : écran final atteint (${count} écrans)`, await page.evaluate(() => document.querySelector('.story').dataset.screen) === 'summary');
  check(`${name} : toucher encore sur l'écran final ne le rejoue pas`, await page.evaluate((b) => window.replays === b, before));
  check(`${name} : « 2026 » une seule fois sur l'écran final`, ((await page.locator('.story__screen').innerText()).match(/2026/g) || []).length === 1);
  await tap(0.1); await page.waitForTimeout(300);
  check(`${name} : toucher à gauche revient à l'écran précédent`, await page.evaluate((n) => document.querySelector('.story').dataset.index === String(n - 2), count));
  for (let i = 0; i < count; i += 1) { await tap(0.1); await page.waitForTimeout(80); }
  await page.waitForTimeout(400);
  const atStart = await page.evaluate(() => window.replays);
  await tap(0.1); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(300);
  check(`${name} : sur le 1er écran, revenir en arrière ne le rejoue pas`, await page.evaluate((b) => window.replays === b && document.querySelector('.story').dataset.index === '0', atStart));
  check(`${name} : aucune erreur JavaScript`, errors.length === 0);
  await browser.close();
}
server.close();
console.log(failures ? `\n${failures} contrôle(s) en échec` : '\nTout est bon.');
process.exit(failures ? 1 : 0);
