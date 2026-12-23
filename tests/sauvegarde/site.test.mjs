// Après un retour complet de la base, le site affiche de nouveau tout.
// Pile locale déjà lancée (up.sh) + compte de test.
//   PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb PILE=…/pile-locale node tests/sauvegarde/site.test.mjs
import { sansGuide } from '../social/sans-guide.mjs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const PILE = process.env.PILE || '/mnt/project-files/outils/pile-locale';
process.env.KEYS_FILE = `${PILE}/keys.env`;
const { user, rest, check, done } = await import('../social/lib.mjs');
const { SITE, badText, login } = await import('../social/ui.lib.mjs');
const { webkit, chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const psql = (args) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', ...args], { env: { ...process.env, PGPASSWORD: 'postgres' } }).toString();

const run = Date.now().toString(36);
const u = await user(`retour-${run}@test.local`);
for (const [i, title] of ['Film Gardé', 'Film Retrouvé'].entries()) {
  const it = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', source_id: `Q${run}${i}`, title, genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 100 } })).data[0];
  await rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating: 4.5, watched_on: '2026-02-01' } });
}
psql(['-f', path.resolve(import.meta.dirname, '../../supabase/sauvegarde/outils.sql')]);
psql(['-c', `select * from sauvegarde_outils.copier('site_${run}')`]);
await rest(u, `items?user_id=eq.${u.id}`, { method: 'DELETE' }); // tout a disparu
psql(['-c', `select * from sauvegarde_outils.restaurer('site_${run}')`]);

const engines = [['webkit', webkit, 'iPhone 17 Pro', 'light'], ['webkit', webkit, 'iPhone 17 Pro', 'dark'], ['chromium', chromium, 'Galaxy S24', 'light'], ['chromium', chromium, null, 'dark']];
for (const [name, engine, device, scheme] of engines) {
  const b = sansGuide(await engine.launch(name === 'chromium' && process.env.PLAYWRIGHT_BROWSERS_PATH ? { executablePath: '/opt/pw-browsers/chromium' } : {}));
  const ctx = await b.newContext({ ...(device ? devices[device] : { viewport: { width: 1280, height: 900 } }), colorScheme: scheme, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (r) => r.abort()); // sources de films coupées
  await login(page, u);
  await page.waitForFunction(() => document.querySelector('#view')?.innerText.includes('Film Retrouvé'), null, { timeout: 20000 }).catch(() => {});
  const text = await page.evaluate(() => document.querySelector('#view')?.innerText || '');
  const bad = await badText(page);
  check(`${name} ${device || 'ordinateur'} ${scheme} : les films remis s'affichent sur ${SITE}`, text.includes('Film Gardé') && text.includes('Film Retrouvé') && !errors.length && !bad.length, `${errors.join(' | ')} ${bad} ${text.slice(0, 200)}`);
  await b.close();
}
done();
