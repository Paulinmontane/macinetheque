// ============================================================================
//  Revue complète, passe 3 (vitesse et pannes). Pile Supabase LOCALE seulement.
//    node tests/revue/vitesse.test.mjs          (NAVIGATEUR=webkit pour Safari, THEME=dark)
//  1. Statistiques : la distribution des œuvres n'est lue qu'une fois par visite
//  2. Journal des erreurs : les avertissements sans gravité du navigateur n'y vont pas
//  3. Récaps : préparés ensemble, relus en une fois, et un film ajouté ne recalcule que son mois
//  4. Serveur des calculs en panne : chaque page le dit, rien ne tourne sans fin, tout revient ensuite
// ============================================================================
import { createRequire } from 'node:module';
import { sansGuide } from '../social/sans-guide.mjs';
import { user, rest } from '../social/lib.mjs';
import { cutOthers, installFake } from '../tmdb/fake.mjs';
const pw = createRequire('/opt/node22/lib/node_modules/')('playwright');
const SITE = process.env.SITE_URL || 'http://localhost:8080/';
const webkit = process.env.NAVIGATEUR === 'webkit';
let bons = 0; let rates = 0;
const ok = (quoi, vrai, detail = '') => { if (vrai) bons += 1; else rates += 1; console.log(`${vrai ? '✓' : '✗'} ${quoi}${vrai || !detail ? '' : ` → ${detail}`}`); };

const compte = await user(`vitesse-${Date.now()}@test.local`);
const base = Date.now();
for (let i = 0; i < 6; i++) {
  const [film] = (await rest(compte, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${base}${i}`, type: 'film', title: `Film vitesse ${i}`, year: 2015 + i, runtime: 100, meta_at: new Date().toISOString(), cast_at: new Date().toISOString(), credits_at: new Date().toISOString(), genres: ['Drame'], directors: [], actors: [], countries: ['France'] } })).data;
  await rest(compte, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 4, watched_on: `2026-11-1${i}` } });
}
const noter = async (i, jour) => { const [film] = (await rest(compte, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${base}${i}`, type: 'film', title: `Film vitesse ${i}`, year: 2000, runtime: 100, meta_at: new Date().toISOString(), cast_at: new Date().toISOString(), credits_at: new Date().toISOString(), genres: ['Drame'], directors: [], actors: [], countries: ['France'] } })).data; await rest(compte, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 3, watched_on: jour } }); };
for (const [i, jour] of [[20, '2026-10-05'], [21, '2026-09-05'], [22, '2026-08-05']]) await noter(i, jour);
// un film sur les six a ses acteurs dans la base
await rest(compte, 'people', { method: 'POST', body: { id: `tm${base % 1000000000}`, name: 'Actrice Connue' } });
await rest(compte, 'item_cast', { method: 'POST', body: { work: `wd:Q${base}0`, person_id: `tm${base % 1000000000}`, ord: 0 } });

const navigateur = sansGuide(await (webkit ? pw.webkit : pw.chromium).launch());
const contexte = await navigateur.newContext({ ...pw.devices[webkit ? 'iPhone 15 Pro' : 'Galaxy S24'], ...(webkit ? { viewport: { width: 402, height: 874 } } : {}), deviceScaleFactor: 1, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris', colorScheme: process.env.THEME === 'dark' ? 'dark' : 'light' });
const page = await contexte.newPage();
const erreurs = []; page.on('pageerror', (e) => { if (!/ResizeObserver loop/.test(e.message)) erreurs.push(e.message); }); // (avertissement sans gravité de Safari)
await cutOthers(page); await installFake(page);
let acteurs = 0; let journal = []; let recaps = { lus: 0, ecrits: 0, serveur: 0 };
page.on('request', (r) => {
  if (r.method() === 'OPTIONS') return;
  if (r.url().includes('/rest/v1/item_cast?')) acteurs += 1;
  if (r.url().includes('/rpc/log_error')) journal.push(r.postData());
  if (r.url().includes('/rest/v1/recaps?')) recaps[r.method() === 'GET' ? 'lus' : 'ecrits'] += 1;
  if (r.url().includes('/functions/v1/moteur')) recaps.serveur += 1;
});
const aller = async (hash, attente = 1500) => { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForTimeout(attente); };
const texte = () => page.evaluate(() => document.getElementById('view').innerText.replace(/\s+/g, ' '));

await page.goto(SITE);
await page.fill('#auth-email', compte.email); await page.fill('#auth-password', 'motdepasse123');
await page.click('button[type=submit]'); await page.waitForSelector('.topbar'); await page.waitForTimeout(1000);

// --- 1
await aller('#/stats', 2500);
ok('Statistiques : les acteurs connus sont lus à la 1re ouverture', acteurs >= 1, `${acteurs} demande`);
const premiers = acteurs;
ok('Statistiques : l’actrice enregistrée est comptée', (await texte()).includes('Actrice Connue') || (await page.evaluate(async (cle) => { const { loadCast } = await import('./js/store.js'); return (await loadCast([cle])).get(cle)?.[0]?.name; }, `wd:Q${base}0`)) === 'Actrice Connue');
await aller('#/compte', 800); await aller('#/stats', 2000);
ok('Statistiques : rien n’est relu à la 2e ouverture', acteurs === premiers, `${acteurs - premiers} demande(s) de plus`);
const sansActeur = await page.evaluate(async (cle) => { const { loadCast } = await import('./js/store.js'); return (await loadCast([cle])).has(cle); }, `wd:Q${base}1`);
ok('Une œuvre sans acteur enregistré reste « à compléter »', sansActeur === false);
const ajoute = await page.evaluate(async ({ cle, id }) => {
  const { loadCast, saveCast } = await import('./js/store.js');
  await saveCast(cle, [{ id, name: 'Actrice Connue', photo: null }]);
  return (await loadCast([cle])).get(cle)?.[0]?.name;
}, { cle: `wd:Q${base}1`, id: `tm${base % 1000000000}` });
ok('Des acteurs enregistrés pendant la visite sont connus tout de suite', ajoute === 'Actrice Connue');

// --- 2
journal = [];
await page.evaluate(() => {
  window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
  window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }));
  for (let i = 0; i < 12; i++) window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop limit exceeded' }));
  window.dispatchEvent(new ErrorEvent('error', { message: 'Vraie erreur de test' }));
});
await page.waitForTimeout(500);
ok('Journal : pas d’avertissement « ResizeObserver »', !journal.some((j) => /ResizeObserver/.test(j)), `${journal.length} envoyé(s)`);
ok('Journal : une vraie erreur part toujours', journal.some((j) => /Vraie erreur/.test(j)));

// --- 3
const compter = async (hash, attente = 3000) => { recaps = { lus: 0, ecrits: 0, serveur: 0 }; await aller(hash, attente); return JSON.stringify(recaps); };
await aller('#/compte', 800);
let vu = await compter('#/recaps');
const cartes = await page.locator('#view .recap-card').count();
ok('Récaps : quatre mois prêts, avec leur résumé', cartes === 4 && (await page.locator('#view .recap-card__meta', { hasText: 'film' }).count()) === 4, `${cartes} cartes`);
ok('Récaps : préparés en un seul envoi au serveur', recaps.serveur === 1 && recaps.ecrits === 4, vu);
await aller('#/compte', 800); vu = await compter('#/recaps', 1500);
ok('Récaps : rien n’est relu à la 2e ouverture', recaps.lus + recaps.ecrits + recaps.serveur === 0, vu);
await noter(30, '2026-10-20'); // un film de plus en octobre, dont les acteurs sont connus
await rest(compte, 'item_cast', { method: 'POST', body: { work: `wd:Q${base}30`, person_id: `tm${base % 1000000000}`, ord: 0 } });
await aller('#/compte', 800); await page.reload(); await page.waitForSelector('.topbar'); await page.waitForTimeout(1500);
vu = await compter('#/recaps');
ok('Récaps : un film ajouté en octobre ne recalcule qu’octobre', recaps.ecrits === 1, vu);
ok('Récaps : les autres sont relus de la base en une fois', recaps.lus === 1, vu);
ok('Récaps : octobre compte le nouveau film', /Octobre 2026 [^N]*2 films/.test(await texte()), (await texte()).slice(0, 200));
await rest(compte, 'recaps?kind=eq.month', { method: 'DELETE' });

// --- 4
await page.route(/functions\/v1\/moteur/, (r) => r.abort());
await page.reload(); await page.waitForSelector('.topbar'); await page.waitForTimeout(1000);
const attendu = { '#/stats': /Statistiques/, '#/pour-toi': /Pour toi/, '#/recaps': /Récaps/, '#/ce-soir': /Ce soir/, '#/explorer': /Explorer/, '#/gouts': /Mes goûts/, '#/prochainement': /Prochainement/, '#/recherche/matrix': /ne répond pas|incomplets/ };
for (const [hash, motif] of Object.entries(attendu)) {
  await aller(hash, 2500);
  const ronds = await page.evaluate(() => [...document.querySelectorAll('#view .spinner')].filter((x) => x.getClientRects().length).length);
  const lu = await texte();
  ok(`Serveur en panne : ${hash} s’affiche, rien ne tourne sans fin`, motif.test(lu) && ronds === 0, `${ronds} rond(s), « ${lu.slice(0, 80)} »`);
}
await aller('#/recaps', 2000);
await page.locator('#view .recap-card').first().click(); await page.waitForTimeout(1500);
ok('Serveur en panne : toucher un récap dit pourquoi il ne s’ouvre pas', /ne peut pas être préparé/.test(await texte()), (await texte()).slice(0, 160));
await page.unroute(/functions\/v1\/moteur/);
await aller('#/', 600); await aller('#/stats', 2500);
ok('Serveur revenu : les Statistiques se chargent', !/ne se chargent pas/.test(await texte()));
ok('Aucune erreur dans la page', erreurs.length === 0, erreurs.join(' | '));

await navigateur.close();
console.log(`\n${bons} bons, ${rates} ratés`);
process.exit(rates ? 1 : 0);
