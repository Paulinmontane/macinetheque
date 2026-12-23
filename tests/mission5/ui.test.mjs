// V7 mission 5 : pages juridiques, anti-copie (verrou d'adresse, porte piège),
// tableau de bord admin « Aujourd'hui ».
// Pile locale (up.sh) + site local, migration_v7_admin.sql collée, puis :
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/mission5/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier des captures,
//   ONLY=db (seulement la base, sans navigateur).
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
const sql = (q) => execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -Atqc "${q.replace(/"/g, '\\"')}"`).toString().trim();
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };

const ADM = await mk('chef');
const U = await mk('pote');
sql(`insert into public.admins (user_id, permanent) values ('${ADM.id}', true) on conflict (user_id) do update set permanent = true`);
// un peu d'activité aujourd'hui chez U (l'admin ne doit voir que les titres, jamais qui)
for (let i = 0; i < 3; i += 1) {
  const it = (await rest(U, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', source_id: `QM5${i}${run}`, title: `Film du jour ${i + 1} ${run}`, year: 2020 + i, poster_url: 'https://affiches.test/a.jpg' } })).data[0];
  await rest(U, 'ratings', { method: 'POST', body: { item_id: it.id, rating: 4, watched_on: new Date().toISOString().slice(0, 10) } });
}
await rpc(U, 'log_error', { page: '#/stats', message: `Erreur de test ${run}`, agent: 'test' });
await rpc(U, 'log_error', { page: '#/stats', message: `Erreur de test ${run}`, agent: 'test' });

// ============================================================================ 1. base
console.log('\n— 1. Base : porte piège et tableau « Aujourd’hui »');
const before = Number(sql('select count(*) from public.canary_hits'));
const trap = await rest(null, 'rpc/export_all_users', { method: 'POST', body: { api_key: 'nimporte-quoi' } });
check('porte piège : répond un refus banal, aucune donnée', trap.data?.code === 401 && !JSON.stringify(trap.data).includes('@'), JSON.stringify(trap.data));
check('porte piège : le passage est noté', Number(sql('select count(*) from public.canary_hits')) === before + 1);
check('porte piège : le propriétaire reçoit une notification « Alerte copie »', ((await rest(ADM, 'notifications?title=eq.Alerte%20copie')).data || []).length >= 1);
check('un simple utilisateur ne lit pas les alertes copie', ((await rest(U, 'canary_hits')).data || []).length === 0);
check('canary_trip n’est pas appelable directement', (await rpc(U, 'canary_trip', { p_door: 'x' })).status >= 400);
const notAdmin = await rpc(U, 'admin_today_data');
check('admin_today_data : rien pour un non-admin', notAdmin.data === null, JSON.stringify(notAdmin.data).slice(0, 80));
const t = (await rpc(ADM, 'admin_today_data')).data || {};
check('admin_today_data : ajouts et notes du jour comptés', t.ajouts >= 3 && t.notes >= 3, `${t.ajouts} ${t.notes}`);
check('derniers ajouts : les titres, sans personne', (t.derniers_ajouts || []).some((a) => a.titre === `Film du jour 3 ${run}`) && !JSON.stringify(t.derniers_ajouts).includes(U.id) && !JSON.stringify(t.derniers_ajouts).includes(U.email));
check('erreurs regroupées (× 2)', (t.erreurs_groupees || []).some((g) => g.message === `Erreur de test ${run}` && Number(g.n) === 2));
check('24 heures et 14 jours d’erreurs', (t.par_heure || []).length === 24 && (t.erreurs_par_jour || []).length === 14);
check('alerte copie visible de l’admin', (t.alertes_copie || []).length >= 1);
if (process.env.ONLY === 'db') done();

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function open() {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  const p = await ctx.newPage();
  p.ctx = ctx;
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|Load failed|Failed to fetch|NetworkError|internet/i.test(m.text())) p.errors.push(m.text()); });
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await p.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com|affiches\.test)/, (route) => route.abort());
  return p;
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}-${ENGINE}-${(DEVICE || 'ordi').replace(/\W/g, '')}-${SCHEME}.png` }); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

console.log(`\n— 2. Écran de connexion (${ENGINE}, ${DEVICE || 'ordinateur'}, ${SCHEME})`);
const p = await open();
await p.goto(SITE);
await p.waitForSelector('#auth-email', { timeout: 20000 });
check('liens Conditions · Vie privée · Mentions légales sous la connexion', (await p.locator('.auth__legal button').allInnerTexts()).join('|') === 'Conditions|Vie privée|Mentions légales');
await p.getByRole('button', { name: 'Créer un compte' }).click();
await p.waitForSelector('.auth__consent');
check('inscription : « tu acceptes les conditions… Moins de 15 ans »', /tu acceptes les conditions d’utilisation.*Moins de 15 ans/s.test(await p.locator('.auth__consent').innerText()));
await p.locator('.auth__consent button', { hasText: 'politique de vie privée' }).click();
await p.waitForSelector('.legal');
const priv = await p.locator('.legal').innerText();
check('Vie privée s’ouvre sans compte : responsable, données, droits, CNIL, 15 ans', ['Qui est responsable', 'Ce qui est gardé', 'Tes droits', 'CNIL', 'Moins de 15 ans', 'Union européenne'].every((x) => priv.includes(x)));
check('pas de débordement horizontal (Vie privée)', !(await overflow(p)));
await shot(p, 'vie-privee');
await p.locator('.legal__more button', { hasText: 'Mentions légales' }).click();
const ment = await p.locator('.legal').innerText();
check('Mentions légales : hébergeurs, droits réservés, TMDB, TVMaze CC BY-SA', ['GitHub, Inc.', 'Supabase', 'tous droits réservés', 'not endorsed', 'CC BY-SA'].every((x) => ment.includes(x)));
await p.getByRole('button', { name: '‹ Retour' }).click();
await p.waitForSelector('#auth-email');
check('« Retour » ramène à l’inscription', (await p.locator('.auth__title').innerText()) === 'Créer un compte');
check('aucun texte cassé (null, undefined…)', (await badText(p)).length === 0, (await badText(p)).join());

console.log('\n— 3. Connecté : pages juridiques depuis Réglages → À propos');
await p.getByRole('button', { name: 'J’ai déjà un compte' }).click();
await p.fill('#auth-email', U.email);
await p.fill('#auth-password', 'motdepasse123');
await p.click('button[type=submit]');
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.goto(`${SITE}#/reglages/apropos`);
await p.waitForSelector('.about .legal__links', { timeout: 15000 });
check('À propos : liens vers les 3 pages + © tous droits réservés', (await p.locator('.about .legal__links a').count()) === 3 && /tous droits réservés/.test(await p.locator('.about').innerText()));
await p.locator('.about .legal__links a', { hasText: 'Conditions' }).click();
await p.waitForSelector('#view .legal');
check('Conditions d’utilisation (connecté) avec lien retour', /Les règles/.test(await p.locator('#view .legal').innerText()) && (await p.locator('#view .back, #view a[href="#/reglages/apropos"]').count()) >= 1);
check('onglet « Moi » allumé sur une page juridique', (await p.locator('.nav__link.is-active').first().getAttribute('href').catch(() => '')) === '#/reglages');
await shot(p, 'conditions');
check('aucune erreur JavaScript (utilisateur)', p.errors.length === 0, p.errors.join(' | '));

console.log('\n— 4. Administration : onglet « Aujourd’hui »');
const a = await open();
await a.goto(`${SITE}admin.html`);
await a.waitForSelector('#admin-email', { timeout: 20000 });
await a.fill('#admin-email', ADM.email);
await a.fill('#admin-password', 'motdepasse123');
await a.locator('form button[type=submit]').click();
await a.waitForSelector('.admin__hello', { timeout: 20000 });
check('« Bonjour <pseudo> » en ouvrant l’admin', (await a.locator('.admin__hello-title').innerText()).startsWith(`Bonjour ${ADM.pseudo}`));
check('onglet « Aujourd’hui » choisi par défaut', (await a.locator('.admin__tabs [aria-selected=true]').innerText()).startsWith('Aujourd’hui'));
const tiles = await a.locator('.admin__tiles').innerText();
check('tuiles : visites, actifs, œuvres ajoutées, notes, nouveaux comptes, erreurs', ['Visites', 'Actifs aujourd’hui', 'Œuvres ajoutées', 'Notes données', 'Nouveaux comptes', 'Erreurs (24 h)'].every((x) => tiles.includes(x)));
check('bandeau « Alerte copie » (essai de la porte piège)', /Alerte copie/.test(await a.locator('.admin__alert--danger').innerText().catch(() => '')));
check('graphique « Quand ils viennent »', (await a.locator('.panel', { hasText: 'Quand ils viennent' }).locator('svg').count()) === 1);
check('derniers ajouts : affiches et titres', (await a.locator('.admin__add', { hasText: `Film du jour 1 ${run}` }).count()) === 1);
check('… sans le pseudo de qui les a ajoutés', !(await a.locator('.admin__adds').innerText()).includes(U.pseudo));
check('bloc Notifications (appareils, envois, dernier passage)', /Dernier passage automatique/.test(await a.locator('.panel', { hasText: 'Notifications' }).innerText()));
check('pas de débordement horizontal (admin)', !(await overflow(a)));
await shot(a, 'admin-aujourdhui');
await a.locator('.admin__tile-link').click();
await a.waitForSelector('.panel', { hasText: 'Erreurs regroupées' });
check('tuile Erreurs → onglet Erreurs : regroupées « × 2 »', (await a.locator('.admin__errors li', { hasText: `Erreur de test ${run}` }).first().innerText()).includes('× 2'));
await a.locator('.admin__tabs button', { hasText: 'Journal' }).click();
check('Journal : panneau « Alertes copie » avec l’essai', (await a.locator('.panel', { hasText: 'Alertes copie' }).locator('li').count()) >= 1);
check('aucun texte cassé (admin)', (await badText(a)).length === 0, (await badText(a)).join());
check('aucune erreur JavaScript (admin)', a.errors.length === 0, a.errors.join(' | '));

console.log('\n— 5. Verrou d’adresse (copie hébergée ailleurs)');
const c = await open();
await c.route(/^http:\/\/copie\.test\//, async (route) => { // le même site, servi à une autre adresse
  const url = new URL(route.request().url());
  const r = await fetch(`${SITE.replace(/\/$/, '')}${url.pathname}`);
  return route.fulfill({ status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'text/html' }, body: Buffer.from(await r.arrayBuffer()) });
});
await c.goto('http://copie.test/');
await c.waitForSelector('.auth__title', { timeout: 15000 });
check('copie ailleurs : « Copie non autorisée », pas d’écran de connexion', (await c.locator('.auth__title').innerText()) === 'Copie non autorisée' && (await c.locator('#auth-email').count()) === 0);
await shot(c, 'copie');

await b.close();
done();
