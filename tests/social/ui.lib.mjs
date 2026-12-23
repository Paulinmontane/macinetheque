// Aide Playwright : navigateur, connexion, erreurs console, textes interdits
import { sansGuide } from './sans-guide.mjs';
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
export const SITE = process.env.SITE_URL || 'http://localhost:8080/';
export async function browser() { return sansGuide(await chromium.launch()); }
export async function open(b, { phone = false, light = false } = {}) {
  const ctx = await b.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } }), colorScheme: light ? 'light' : 'dark', serviceWorkers: 'block' });
  // mode clair : thème « auto » (suit le système, ici clair)
  if (light) await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'givre', accent: '#9ABAE6', mode: 'light' })); } catch {} });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket/i.test(m.text())) page.errors.push(m.text()); });
  return page;
}
export async function login(page, u) {
  await page.goto(SITE);
  await page.fill('#auth-email', u.email);
  await page.fill('#auth-password', 'motdepasse123');
  await page.click('button[type=submit]');
  await page.waitForSelector('.topbar', { timeout: 20000 });
}
/** Aucun « null », « undefined », « NaN », « [object » affiché. */
export async function badText(page) {
  const text = await page.evaluate(() => document.body.innerText);
  return (text.match(/\b(null|undefined|NaN)\b|\[object /g) || []);
}
