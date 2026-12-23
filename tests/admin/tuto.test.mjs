// V8 — « qui a vu la visite de départ » : la fonction admin_tuto() (base) et sa colonne (page Admin).
// Pile locale démarrée (avec supabase/schema.sql), puis :
//   KEYS_FILE=<pile>/keys.env node tests/admin/tuto.test.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE } from '../social/ui.lib.mjs';

const run = Date.now().toString(36).slice(-5);
const sql = (text) => execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -q -v ON_ERROR_STOP=1 ${text}`, { stdio: 'pipe' });
const mk = async (name, visit) => {
  const u = await user(`${name}-${run}@test.local`);
  u.pseudo = `${name}_${run}`;
  await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } });
  if (visit) await rest(u, 'user_settings', { method: 'POST', body: { user_id: u.id, prefs: { guide: { start: new Date().toISOString(), visit, news: { v8: 1 } } } } });
  return u;
};
sql('-f supabase/migration_v8_tuto.sql'); sql('-f supabase/migration_v8_tuto.sql'); // rejouable
const at = new Date().toISOString();
const boss = await mk('chef', null);
const finie = await mk('finie', { obligatoire: at, film: at, serie: at, etape: 4 });
const cours = await mk('cours', { etape: 3 });
const sansNotes = await mk('ancienne', { fin: at, obligatoire: at }); // visite de la PR 40 : il manque les notes
const vide = await mk('jamais', null);
const faux = await mk('bizarre', { etape: 'n’importe quoi' });
sql(`-c "insert into public.admins (user_id, permanent) values ('${boss.id}', true)"`);

const rows = (await rpc(boss, 'admin_tuto')).data || [];
const of = (u) => rows.find((r) => r.id === u.id) || {};
check('finie : les deux notes et la visite', of(finie).etat === 'finie', JSON.stringify(of(finie)));
check('en cours, arrêtée à l’écran du film', of(cours).etat === 'en_cours' && of(cours).etape === 3, JSON.stringify(of(cours)));
check('visite vue sans les notes : en cours', of(sansNotes).etat === 'en_cours', JSON.stringify(of(sansNotes)));
check('jamais ouverte : pas vue', of(vide).etat === 'pas_vue', JSON.stringify(of(vide)));
check('valeur abîmée : pas d’erreur', of(faux).etat === 'en_cours' && of(faux).etape === null, JSON.stringify(of(faux)));
check('propriétaire : dispensé', of(boss).etat === 'dispense', JSON.stringify(of(boss)));
check('un compte normal ne lit rien', ((await rpc(finie, 'admin_tuto')).data || []).length === 0);
check('un visiteur non connecté est refusé', (await rpc(null, 'admin_tuto')).status >= 400);

const { webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const b = await webkit.launch();
for (const [label, missing] of [['avec le SQL', false], ['sans le SQL', true]]) {
  const ctx = await b.newContext({ ...devices['iPhone 17 Pro'], serviceWorkers: 'block', locale: 'fr-FR' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
  if (missing) await p.route(/\/rpc\/admin_tuto/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"PGRST202","message":"Could not find the function"}' }));
  await p.addInitScript(() => localStorage.setItem('macinetheque:sans-guide', '1'));
  await p.goto(SITE + '#/admin');
  await p.fill('#auth-email', boss.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.admin__tabs button', { timeout: 30000 });
  await p.getByRole('tab', { name: /Utilisateurs/ }).or(p.locator('.admin__tabs button', { hasText: 'Utilisateurs' })).first().click();
  await p.fill('.admin__toolbar input', `cours_${run}`);
  await p.waitForSelector('.admin__row');
  const table = await p.locator('.admin__table').innerText();
  if (!missing) {
    check(`${label} : colonne « Visite », « En cours (Noter un film) »`, /Visite\b/.test(table) && /En cours \(Noter un film\)/.test(table), table);
    await p.locator('.admin__row').first().click();
    check(`${label} : la fiche du compte le dit aussi`, /Visite de départ\s+En cours \(Noter un film\)/.test(await p.locator('.admin__sheet').innerText()));
  } else check(`${label} : la colonne est cachée, l’admin marche`, !/En cours|Visite$/m.test(table) && /cours_/.test(table), table);
  check(`${label} : aucune erreur JavaScript`, errors.length === 0, errors.join('\n'));
  await ctx.close();
}
await b.close();
sql(`-c "delete from public.admins where user_id = '${boss.id}'"`);
done();
