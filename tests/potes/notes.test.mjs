// Tests V9 « Tes amis » : leurs notes dans le bandeau, juste APRÈS la mienne (js/ui/friendsline.js).
// Pile locale + comptes de test (jamais les vraies données), sources de films coupées.
//   PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/potes/notes.test.mjs
//   Variables : DEVICE (« iPhone 17 Pro » par défaut, vide = ordinateur), SCHEME (light | dark), SHOTS=dossier.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

// ---------------------------------------------------------------- les données : moi, 4 amis qui partagent, 1 qui ne partage rien
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo, share_notes: true } }); return u; };
const item = async (u, id, title) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', source_id: id, title, year: 2020, genres: ['Drame'], directors: [], actors: [], countries: ['France'], runtime: 110, credits_at: new Date().toISOString() } })).data[0];
const rate = (u, it, rating) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-05-01' } });
const ID = { vu: `Q71${run}`, seul: `Q72${run}`, annuler: `Q73${run}`, grand: `Q74${run}` };

const A = await mk('moi');
const friends = await Promise.all(['leo', 'ines', 'sam', 'tom', 'cache'].map(mk));
for (const [i, f] of friends.entries()) {
  await rpc(A, 'friend_request', { target_pseudo: f.pseudo }); await rpc(f, 'friend_accept', { other: A.id });
  await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: f.id, shares: null } });
  await rest(f, 'friend_shares', { method: 'POST', body: { owner: f.id, friend: A.id, shares: i === 4 ? { notes: false } : null } });
  for (const id of i === 4 ? [ID.vu] : [ID.vu, ID.annuler, ID.grand]) await rate(f, await item(f, id, 'Film'), [4.5, 3, 4, 2.5, 1][i]);
}
for (const [id, title] of [[ID.vu, 'Vu Ensemble'], [ID.seul, 'Vu Seul'], [ID.annuler, 'À Annuler'], [ID.grand, 'Grand Écran']]) {
  const it = await item(A, id, title);
  await rest(A, 'watchlist', { method: 'POST', body: { item_id: it.id } });
}

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
if (ENGINE === 'webkit') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:mouvement', 'complet'); } catch {} });
const p = await ctx.newPage();
const errors = [];
p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
await p.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (route) => route.abort());
await p.goto(SITE);
await p.fill('#auth-email', A.email);
await p.fill('#auth-password', 'motdepasse123');
await p.click('button[type=submit]');
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.waitForTimeout(1200);

const go = async (hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(900); };
const open = (id) => go(`#/oeuvre/wikidata/${id}`);
async function tapStar(n) {
  const star = p.locator('#view #ma-note .star').nth(n - 1);
  await star.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(200);
  const r = await star.boundingBox();
  await p.mouse.click(r.x + r.width * 0.9, r.y + r.height / 2);
}
const line = () => p.evaluate(() => document.querySelector('.friendsline')?.innerText.replace(/\s+/g, ' ') || '');
const bar = () => p.evaluate(() => document.querySelector('.added-bar')?.innerText.replace(/\s+/g, ' ') || '');
const shot = async (name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png` }); };

// ---- depuis la fiche
await open(ID.vu);
check('avant de noter : aucune ligne « Tes amis » dans un bandeau', !(await line()));
await tapStar(4); await p.waitForTimeout(1200);
const text = await line();
check('après la note : 3 amis et « +1 »', /Tes amis/.test(text) && /\+1/.test(text) && (text.match(/★/g) || []).length === 3, text);
check('l’ami qui ne partage pas ses notes est absent', !text.includes('cache_'), text);
check('rien ne dépasse de l’écran', await p.evaluate(() => { const r = document.querySelector('.added-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth + 1; }));
await shot('bandeau');
await p.waitForTimeout(3800);
check('le bandeau reste plus longtemps (5 s après l’arrivée de la ligne)', !!(await line()));
await p.waitForTimeout(1800);
check('puis il s’en va tout seul', !(await bar()));

// ---- toucher le bandeau : la fiche, au bloc « Tes amis l'ont noté »
await tapStar(5); await p.waitForTimeout(900);
await p.locator('.added-bar__label').click(); await p.waitForTimeout(1200);
check('toucher le bandeau descend jusqu’aux avis et le ferme', !(await bar()) && await p.evaluate(() => { const r = document.querySelector('#view .friendsrate')?.getBoundingClientRect(); return !!r && r.top < innerHeight && r.bottom > 0; }));

// ---- aucun ami n'a noté
await open(ID.seul);
await tapStar(4); await p.waitForTimeout(1200);
check('aucun ami n’a noté : bandeau habituel, sans ligne', !!(await bar()) && !(await line()), await bar());

// ---- fenêtre de notation, depuis une autre page, puis « Annuler » et toucher
await go('#/a-voir');
const quick = (id, title) => p.evaluate(async ([i, t]) => {
  const { openQuickRate } = await import('./js/ui/quickrate.js');
  openQuickRate({ type: 'film', source: 'wikidata', source_id: i, title: t, year: 2020 });
}, [id, title]);
async function noteQuick(id, title) {
  await quick(id, title); await p.waitForTimeout(800);
  check('fenêtre de notation : aucune note d’ami avant d’enregistrer', !(await p.evaluate(() => /leo_|Tes amis/.test(document.querySelector('.modal')?.innerText || '??'))));
  const r = await p.locator('.modal .star').nth(3).boundingBox();
  await p.mouse.click(r.x + r.width * 0.9, r.y + r.height / 2);
  await p.locator('.modal__foot .btn--primary').click(); await p.waitForTimeout(1400);
}
await noteQuick(ID.annuler, 'À Annuler');
check('après la fenêtre : la ligne « Tes amis »', /Tes amis/.test(await line()), await bar());
await p.locator('.added-bar .friendsline').click(); await p.waitForTimeout(1200);
check('toucher la ligne ouvre la fiche', (await p.evaluate(() => location.hash)).includes(ID.annuler) && !(await bar()));

await go('#/a-voir');
await p.evaluate(() => localStorage.setItem('macinetheque:ajout', 'grand'));
await quick(ID.grand, 'Grand Écran'); await p.waitForTimeout(800);
const r = await p.locator('.modal .star').nth(3).boundingBox();
await p.mouse.click(r.x + r.width * 0.9, r.y + r.height / 2);
await p.locator('.modal__foot .btn--primary').click(); await p.waitForTimeout(1500);
check('réglage « Grand écran » : la ligne sous les étoiles', await p.evaluate(() => !!document.querySelector('.confirm__box .friendsline')));
await shot('grand');
await p.waitForTimeout(3500);
check('le grand écran se ferme ensuite', await p.evaluate(() => !document.querySelector('.confirm')));
await p.evaluate(() => localStorage.removeItem('macinetheque:ajout'));

check('aucune erreur JavaScript', !errors.length, errors.join(' | '));
await b.close();

// ---- « Annuler » retire aussi la ligne
{
  const b2 = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
  const c = await b2.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  const q = await c.newPage();
  await q.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (route) => route.abort());
  await rest(A, `items?source_id=eq.${ID.annuler}`, { method: 'DELETE' });
  await q.goto(SITE);
  await q.fill('#auth-email', A.email); await q.fill('#auth-password', 'motdepasse123'); await q.click('button[type=submit]');
  await q.waitForSelector('.topbar', { timeout: 20000 }); await q.waitForTimeout(1200);
  await q.evaluate(async ([i]) => { const { openQuickRate } = await import('./js/ui/quickrate.js'); openQuickRate({ type: 'film', source: 'wikidata', source_id: i, title: 'À Annuler', year: 2020 }); }, [ID.annuler]);
  await q.waitForTimeout(800);
  const s = await q.locator('.modal .star').nth(3).boundingBox();
  await q.mouse.click(s.x + s.width * 0.9, s.y + s.height / 2);
  await q.locator('.modal__foot .btn--primary').click(); await q.waitForTimeout(1400);
  await q.locator('.added-bar__undo').click(); await q.waitForTimeout(600);
  check('« Annuler » : la ligne des amis disparaît avec l’ajout', await q.evaluate(() => /Annulé/.test(document.querySelector('.added-bar')?.innerText || '') && !document.querySelector('.friendsline')));
  await b2.close();
}
done();
