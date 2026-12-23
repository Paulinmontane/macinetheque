// Tests navigateur de la V8, mission 2 : Réglages > Notifications rangés par thème, bulle dans le site,
// page Admin > Santé (frise 7 jours, « quoi faire », « Copier pour Claude ») et mise à jour forcée.
// Pile locale + comptes de test, jamais de vraies données.
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/v8notif/ui.test.mjs
//   Android / ordinateur      : ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'dark';
const run = Date.now().toString(36).slice(-5);
const sql = (q) => execFileSync('psql', ['-qtA', '-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', q], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: `${name}_${run}`.slice(0, 24) } }); return u; };
const A = await mk('paulin');
sql(`delete from public.admins where permanent; insert into public.admins (user_id, permanent) values ('${A.id}', true)`);
// santé : des résultats sur 7 jours, dont une panne en cours
sql(`delete from public.health_checks`);
const h = (name, status, hoursAgo, message = '') => sql(`insert into public.health_checks (at, check_name, status, ms, message) values (now() - interval '${hoursAgo} hours', '${name}', '${status}', 120, '${message}')`);
for (let i = 1; i < 160; i += 6) h('site', 'ok', i);
h('tvmaze', 'ok', 30); h('tvmaze', 'error', 2, 'HTTP 503'); h('site', 'warning', 50, 'lent');

const prefsOf = async () => (await rest('service', `notification_prefs?user_id=eq.${A.id}`)).data[0];
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const errors = [];
const device = () => (DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } });
async function open({ sw = false, noV8 = false } = {}) {
  const ctx = await b.newContext({ ...device(), colorScheme: SCHEME, serviceWorkers: sw ? 'allow' : 'block' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|400|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver/i.test(m.text())) errors.push(m.text()); });
  if (!sw) await cutOthers(p);
  if (noV8) await p.route(/push_subscriptions\?select=tz/, (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '42703', message: 'column push_subscriptions.tz does not exist' }) }));
  // le SQL « entre potes » se colle après celui-là : il manque donc aussi
  if (noV8) await p.route(/rpc\/potes_ready/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'function not found' }) }));
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title, #view .empty', { timeout: 20000 });
}
const go = async (p, hash, selector) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForSelector(selector, { timeout: 15000 }); await p.waitForTimeout(600); };
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name, full = true) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png`, fullPage: full }); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('\n— 1. Réglages > Notifications, rangés par thème');
{
  const p = await open();
  await login(p, A);
  await go(p, '#/reglages/notifications', '.nset .nset__type');
  const groups = await p.locator('.nset__group-title').allInnerTexts();
  check('quatre thèmes : Cinéma, Amis, Mes rappels, MaCinéthèque', groups.join() === 'Cinéma,Amis,Mes rappels,MaCinéthèque', groups.join());
  check('11 types, dont série de jours et rappels de retour', await p.locator('.nset__type').count() === 11 && await p.locator('.nset__type[data-kind=streak]').count() === 1 && await p.locator('.nset__type[data-kind=comeback]').count() === 1);
  const sub = await p.locator('.nset .panel__sub').innerText();
  check('texte des nouvelles règles (10 par jour, une raison)', /10 par jour/.test(sub) && /Une raison/.test(sub), sub);
  check('détails repliés au départ', await p.locator('.nset__details:not([hidden])').count() === 0);
  const series = p.locator('.nset__type[data-kind=series]');
  await series.locator('.nset__name').click();
  check('toucher le nom ouvre les détails (fréquence, canal, Tester)', await series.locator('.nset__details').isVisible() && await series.getByRole('button', { name: 'Résumé du jour' }).count() === 1 && await series.getByRole('button', { name: 'Tester' }).count() === 1);
  await series.getByRole('button', { name: 'Résumé du jour' }).click();
  await wait(1200);
  check('fréquence enregistrée, et les détails restent ouverts', (await prefsOf())?.types?.series?.freq === 'daily' && await p.locator('.nset__type[data-kind=series] .nset__details').isVisible());
  await p.locator('.nset__type[data-kind=comeback] .switch').click();
  await wait(1200);
  check('rappels de retour coupés d’un toucher', (await prefsOf())?.types?.comeback?.on === false && await p.locator('.nset__type[data-kind=comeback].is-off').count() === 1);
  const fit = await p.evaluate(() => [...document.querySelectorAll('.nset__type')].every((li) => { const r = li.getBoundingClientRect(); const t = li.querySelector('.switch__track').getBoundingClientRect(); return t.right <= r.right + 1 && t.left >= r.left && r.height >= 44; }));
  check('lignes d’au moins 44 px, interrupteurs dans la carte', fit);
  check('pas de défilement horizontal', await noOverflow(p));
  check('aucun null/undefined affiché', (await badText(p)).length === 0, (await badText(p)).join());
  await shot(p, '1-reglages-notifications');

  console.log('\n— 2. Bulle : une notification arrive pendant que le site est ouvert');
  await go(p, '#/collection', '#view');
  await rpc('service', 'notify', { uid: A.id, kind: 'series', ref: `bulle-${run}`, title: 'Nouvel épisode · Dark', body: 'S02E01 est sorti.', url: '#/prochainement' });
  const [row] = (await rest('service', `notifications?user_id=eq.${A.id}&ref=eq.bulle-${run}`)).data;
  await p.evaluate(async (r) => (await import('./js/views/notifications.js')).showBubble(r), row);
  await p.waitForSelector('.nbubble-zone.is-visible', { timeout: 5000 });
  await wait(500);
  const box = await p.locator('.nbubble').boundingBox();
  check('bulle en haut de l’écran, dans la largeur', box.y >= 0 && box.y < 200 && box.x >= 0 && box.x + box.width <= p.viewportSize().width + 1, box);
  await shot(p, '2-bulle', false);
  await p.locator('.nbubble').click();
  await p.waitForFunction(() => location.hash === '#/prochainement', null, { timeout: 5000 }).catch(() => {});
  await wait(900);
  check('toucher la bulle ouvre son écran et la marque lue', await p.evaluate(() => location.hash) === '#/prochainement' && !!(await rest('service', `notifications?id=eq.${row.id}`)).data[0].read_at);
  await p.evaluate(async () => (await import('./js/views/notifications.js')).showBubble({ kind: 'comeback', title: 'x', body: 'y' }));
  await wait(400);
  check('pas de bulle pour un rappel « reviens »', await p.locator('.nbubble-zone.is-visible').count() === 0);

  console.log('\n— 3. Admin > Santé');
  await go(p, '#/admin?onglet=sante', '.health__row');
  const bad = p.locator('.health__row[data-test=tvmaze]');
  check('la panne est en tête, avec « quoi faire » et deux boutons', (await p.locator('.health__row').first().getAttribute('data-test')) === 'tvmaze' && /Que faire/.test(await bad.innerText()) && await bad.getByRole('button').count() === 2);
  check('les tests qui vont bien n’ont pas de bouton', await p.locator('.health__row[data-test=site] button').count() === 0);
  check('frise : 28 cases par test', await bad.locator('.health__slot').count() === 28 && await bad.locator('.health__slot--error').count() === 1);
  if (ENGINE === 'chromium') await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.evaluate(() => { window.__copy = ''; const write = navigator.clipboard?.writeText?.bind(navigator.clipboard); if (navigator.clipboard) navigator.clipboard.writeText = async (t) => { window.__copy = t; try { await write(t); } catch {} }; });
  await bad.getByRole('button', { name: 'Copier pour Claude' }).click();
  await wait(300);
  const copied = await p.evaluate(() => window.__copy);
  check('« Copier pour Claude » : test, état, message et demande', /TVMaze \(séries\)/.test(copied) && /En panne/.test(copied) && /HTTP 503/.test(copied) && /corriger/.test(copied), copied);
  await bad.getByRole('button', { name: 'Relancer le test' }).click();
  await p.waitForFunction(() => !document.querySelector('.health__row[data-test=tvmaze] button.is-loading'), null, { timeout: 30000 });
  await wait(1500);
  const after = (await rest('service', 'health_checks?check_name=eq.tvmaze&order=at.desc&limit=1')).data[0];
  check('« Relancer le test » : seul ce test repasse', Date.now() - Date.parse(after.at) < 60000, after);
  check('pas de défilement horizontal (santé)', await noOverflow(p));
  check('aucun null/undefined affiché (santé)', (await badText(p)).length === 0, (await badText(p)).join());
  await shot(p, '3-sante');
  await p.context().close();
}

console.log('\n— 4. Sans la migration V8 : rien de neuf ne s’affiche, rien ne casse');
{
  const p = await open({ noV8: true });
  await login(p, A);
  await go(p, '#/reglages/notifications', '.nset .nset__type');
  const groups = await p.locator('.nset__group-title').allInnerTexts();
  check('les types d’avant seulement (7), rangés par thème', await p.locator('.nset__type').count() === 7 && groups.join() === 'Cinéma,Amis,Mes rappels,MaCinéthèque', groups.join());
  check('texte d’avant (3 par jour)', /3 par jour/.test(await p.locator('.nset .panel__sub').innerText()));
  await go(p, '#/admin?onglet=sante', '.health__row');
  check('santé : « toutes les 6 heures »', /toutes les 6 heures/.test(await p.locator('#view').innerText()));
  await p.context().close();
}

console.log('\n— 5. Nouvelle version : elle s’installe au retour, sans rien toucher');
{
  const file = new URL('../../sw.js', import.meta.url).pathname;
  const original = fs.readFileSync(file, 'utf8');
  const p = await open({ sw: true });
  try {
    await login(p, A);
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload(); // la page est maintenant contrôlée par le service worker
    await p.waitForSelector('.topbar', { timeout: 20000 });
    await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
    await go(p, '#/a-voir', '#view');
    await p.evaluate(() => { window.__old = true; });
    fs.writeFileSync(file, `${original}\n// nouvelle version (test)\n`);
    // « retour dans l'appli » : la page redevient visible
    await p.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await p.waitForFunction(() => !window.__old, null, { timeout: 30000, polling: 250 }).catch(() => {});
    await p.waitForSelector('.topbar', { timeout: 20000 });
    check('mise à jour appliquée toute seule au retour', await p.evaluate(() => !window.__old));
    check('on reste sur la même page', await p.evaluate(() => location.hash) === '#/a-voir');
    await p.waitForFunction(() => /Site mis à jour/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
    check('petit message « Site mis à jour »', /Site mis à jour/.test(await p.evaluate(() => document.querySelector('#toast')?.textContent || '')));
  } finally {
    fs.writeFileSync(file, original);
    await p.context().close();
  }
}

check('aucune erreur JavaScript', errors.length === 0, errors.slice(0, 5).join(' | '));
sql(`delete from public.admins where user_id = '${A.id}'; delete from public.health_checks`);
await b.close();
done();
