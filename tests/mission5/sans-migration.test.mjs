// V7 mission 5 : l'administration et le site marchent SANS migration_v7_admin.sql.
// La fonction admin_today_data est retirée le temps du test (pile LOCALE seulement), puis remise.
//   KEYS_FILE=…/keys.env node tests/mission5/sans-migration.test.mjs
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { user, rest, check, done } from '../social/lib.mjs';
import { SITE } from '../social/ui.lib.mjs';
const { chromium, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const psql = (q) => execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -Atqc "${q}"`).toString();
const run = Date.now().toString(36).slice(-5);
const ADM = await user(`sansmig-${run}@test.local`);
await rest(ADM, 'profiles', { method: 'POST', body: { user_id: ADM.id, pseudo: `sansmig_${run}` } });
psql(`insert into public.admins (user_id, permanent) values ('${ADM.id}', true) on conflict do nothing`);
psql("drop function if exists public.admin_today_data(); notify pgrst, 'reload schema';");
await new Promise((r) => setTimeout(r, 1500));
try {
  const b = sansGuide(await chromium.launch());
  const ctx = await b.newContext({ ...devices['iPhone 17 Pro'], serviceWorkers: 'block' });
  const a = await ctx.newPage();
  const errors = [];
  a.on('pageerror', (e) => errors.push(e.message));
  await a.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (route) => route.abort());
  await a.goto(`${SITE}admin.html`);
  await a.fill('#admin-email', ADM.email);
  await a.fill('#admin-password', 'motdepasse123');
  await a.locator('form button[type=submit]').click();
  await a.waitForSelector('.admin__hello', { timeout: 20000 });
  check('sans migration : « Bonjour » et une note « Colle supabase/migration_v7_admin.sql »', /migration_v7_admin\.sql/.test(await a.locator('.admin').innerText()));
  await a.locator('.admin__tabs button', { hasText: 'Tableau de bord' }).click();
  check('sans migration : l’ancien tableau de bord marche', (await a.locator('.admin__tiles .tile').count()) >= 8);
  await a.locator('.admin__tabs button', { hasText: 'Erreurs' }).click();
  check('sans migration : l’onglet Erreurs marche', /Erreurs techniques/.test(await a.locator('.admin').innerText()));
  check('sans migration : aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
  await b.close();
} finally {
  execSync('PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -qf supabase/migration_v7_admin.sql 2>/dev/null');
}
done();
