// Tests navigateur de la revue complète (décembre 2026), partie « interface » : liens dans une fenêtre, geste retour,
// place retrouvée au retour, boutons « Retour », messages au-dessus des fenêtres, clavier, connexion.
// Pile locale + comptes de test, sources de films coupées ou fausses (jamais de vraies données).
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env SITE_URL=http://localhost:8080/ node tests/revue/interface.test.mjs
//   Android / ordinateur      : ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), ONLY=1,4 pour ne lancer que certaines parties.
import { createRequire } from 'node:module';
import { sansGuide } from '../social/sans-guide.mjs';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { cutOthers, installFake } from '../tmdb/fake.mjs';
import { SITE } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'dark';
const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n));
const run = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

// ---------------------------------------------------------------- comptes de test
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const mk = async (name) => { const u = await user(`rv-${name}-${run}@test.local`); u.pseudo = `rv${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const add = async (u, n, extra = {}) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `QR${run}${n}`, type: 'film', title: `Film ${n}`, year: 2010, runtime: 110, genres: ['Drame'], directors: [], actors: [], countries: ['France'], credits_at: new Date().toISOString(), ...extra } })).data[0];
const rate = (u, it, rating, watched_on, more = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on, ...more } });
const befriend = async (a, b) => { await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id }); };
const shares = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
const share = (a, b) => rest(a, 'friend_shares', { method: 'POST', body: { owner: a.id, friend: b.id, shares } });

const A = await mk('a');
const F = await mk('f');
await befriend(A, F);
await share(A, F);
await share(F, A);
for (let i = 0; i < 14; i += 1) await rate(A, await add(A, i), [4, 4.5, 3, 5][i % 4], day(1 + i * 5));
for (let i = 0; i < 24; i += 1) await rate(F, await add(F, `f${i}`, { title: `Film ami ${i}` }), 5, day(i));
const SERIE = '#/oeuvre/tvmaze/169';
const serie = await add(A, 's', { source: 'tvmaze', source_id: '169', type: 'serie', title: 'Série de test', runtime: 47, seasons_meta: { 1: [[1, 58], [2, 48], [3, 48]], 2: [[1, 47], [2, 47]] } });
await rate(A, serie, 4, day(6), { season: 1, episode: 1 });
const LIST = crypto.randomUUID();
await rest(A, 'lists', { method: 'POST', body: { id: LIST, user_id: A.id, name: 'Liste de test' } });
await rest(A, 'suggestions_cache', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { seeds_key: 'test', payload: { version: 1, candidates: Array.from({ length: 30 }, (_, i) => ({ source: 'wikidata', source_id: `QT${run}${i}`, type: 'film', title: `Suggestion ${i}`, year: 1980 + i, genres: [['Thriller', 'Action'], ['Science-fiction'], ['Drame'], ['Comédie']][i % 4], countries: ['États-Unis'], directors: [], actors: [], runtime: 110, popularity: 0.3 + (i % 7) / 10, poster_url: null, thumb_url: null, summary_fr: `Résumé ${i}.`, detailed: true })) }, generated_at: new Date().toISOString() } });
await rest('service', 'notifications', { method: 'POST', body: Array.from({ length: 40 }, (_, i) => ({ user_id: A.id, kind: 'series', ref: `rv${i}`, title: `Titre ${i}`, body: 'Corps', url: SERIE, created_at: new Date(Date.now() - (i + 1) * 3 * 3600000).toISOString() })) });

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const errors = [];
async function context(flags = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  await ctx.addInitScript((f) => { try { for (const [k, v] of Object.entries(f)) if (!localStorage.getItem(k)) localStorage.setItem(k, v); } catch {} }, { 'macinetheque:mouvement': 'complet', ...flags });
  return ctx;
}
async function open(ctx) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver|access control checks/.test(e.message)) errors.push(e.message); });
  await cutOthers(p);
  await installFake(p);
  return p;
}
const signIn = async (p, u) => { await p.fill('#auth-email', u.email); await p.fill('#auth-password', 'motdepasse123'); await p.click('button[type=submit]'); };
async function login(p, u) { await p.goto(SITE); await signIn(p, u); await p.waitForSelector('.topbar', { timeout: 20000 }); await p.waitForTimeout(1200); }
const go = async (p, hash, wait = 900) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForTimeout(wait); };
const back = async (p, wait = 1100) => { await p.goBack().catch(() => {}); await p.waitForTimeout(wait); };
const hashOf = (p) => p.evaluate(() => location.hash || '#/').catch(() => 'site quitté');
const has = (p, selector) => p.evaluate((s) => !!document.querySelector(s), selector).catch(() => null);
const scrollOf = (p) => p.evaluate(() => Math.round(window.scrollY));
const tapOn = (p, x, y) => (DEVICE ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
const openResume = async (p) => { await p.waitForSelector('.resume-card:not(.is-loading)', { timeout: 15000 }); await p.click('.resume-card'); await p.waitForSelector('.modal.is-visible'); await p.waitForTimeout(700); };

const ctx = await context();
const p = await open(ctx);
await login(p, A);
/** Une partie : si elle s'arrête en route, c'est un échec, et la suivante repart d'une page neuve. */
async function part(n, title, run) {
  if (!want(n)) return;
  console.log(`\n— ${n}. ${title}`);
  if (await p.evaluate(() => location.hash).catch(() => 'site quitté') !== '#/' || !(await has(p, '.topbar'))) { await p.goto(`${SITE}?${n}#/`); await p.waitForSelector('.topbar', { timeout: 20000 }); await p.waitForTimeout(1200); }
  try { await run(); } catch (error) { check(`partie ${n} jusqu’au bout`, false, String(error.message).split('\n')[0]); }
}

await part(1, 'Un lien touché dans une fenêtre ouvre bien sa page', async () => {
  await openResume(p);
  await p.click('.resume-sheet__foot a');
  await p.waitForTimeout(1500);
  check('« À reprendre » › « Ouvrir la fiche » : la fiche s’ouvre, la fenêtre se ferme', (await hashOf(p)) === SERIE && !(await has(p, '.modal')), await hashOf(p));
  await back(p);
  check('un seul retour ramène à l’accueil', (await hashOf(p)) === '#/' && await has(p, '.resume-card'), await hashOf(p));
  await openResume(p);
  await back(p);
  check('retour du téléphone, fenêtre ouverte : elle se ferme, la page reste', (await hashOf(p)) === '#/' && !(await has(p, '.modal')), await hashOf(p));
  const L = await mk('l'); // sans ami : le partage d'une liste propose « Mes amis »
  const own = crypto.randomUUID();
  await rest(L, 'lists', { method: 'POST', body: { id: own, user_id: L.id, name: 'À moi' } });
  const c = await context();
  const q = await open(c);
  await login(q, L);
  await go(q, `#/liste/${own}`, 1500);
  await q.click('#view button:has-text("Partager")');
  await q.waitForSelector('.picker a.btn');
  await q.waitForTimeout(500);
  await q.click('.picker a.btn');
  await q.waitForTimeout(1200);
  check('partage d’une liste › « Mes amis » : la page Amis s’ouvre', (await hashOf(q)) === '#/amis', await hashOf(q));
  await c.close();
});

await part(2, 'Vérification anti-robot : pas chargée une fois, redemandée à l’essai suivant', async () => {
  const c = await context();
  const q = await open(c);
  let cut = true;
  await q.unroute(/\/js\/config\.js(\?.*)?$/);
  await q.route(/\/js\/config\.js(\?.*)?$/, async (r) => { const t = await (await r.fetch()).text(); await r.fulfill({ contentType: 'text/javascript', body: t.replace(/TURNSTILE_SITE_KEY = [^;]+;/, "TURNSTILE_SITE_KEY = 'essai';") }); });
  await q.route(/challenges\.cloudflare\.com/, (r) => (cut ? r.abort() : r.fulfill({ contentType: 'text/javascript', body: "window.turnstile = { render: (el, o) => { setTimeout(() => o.callback('XXXX.DUMMY.TOKEN.XXXX'), 50); return 1; }, reset() {} };" })));
  await q.goto(SITE);
  await q.waitForSelector('#auth-email');
  await q.waitForTimeout(500);
  await signIn(q, A);
  await q.waitForTimeout(1200);
  check('sans réseau : le message le dit', /anti-robot/.test(await q.evaluate(() => document.querySelector('.auth')?.innerText || '')));
  await signIn(q, A);
  await q.waitForTimeout(1200);
  check('toujours sans réseau : même message, tout de suite (le bouton ne tourne pas dans le vide)', await q.evaluate(() => /anti-robot/.test(document.querySelector('.auth')?.innerText || '') && !document.querySelector('.auth button[type=submit]').disabled));
  cut = false;
  await signIn(q, A);
  await q.waitForSelector('.topbar', { timeout: 8000 }).catch(() => {});
  check('réseau revenu : la connexion marche sans quitter l’écran', await has(q, '.topbar'));
  await c.close();
});

await part(3, 'Message d’erreur visible par-dessus une fenêtre', async () => {
  await openResume(p);
  await p.route('**/rest/v1/items*', (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"panne"}' }) : r.fallback()));
  await p.click('.resume-sheet__drop');
  await p.waitForSelector('.toast.is-visible');
  await p.waitForTimeout(400);
  const layers = await p.evaluate(() => { const z = (node) => Number(getComputedStyle(node).zIndex); const story = document.createElement('div'); story.className = 'story'; const confirm = document.createElement('div'); confirm.className = 'confirm'; document.body.append(story, confirm); const out = { toast: z(document.querySelector('.toast')), modal: z(document.querySelector('.modal')), story: z(story), confirm: z(confirm) }; story.remove(); confirm.remove(); return out; });
  check('le message passe devant la fenêtre et le récap, derrière la confirmation en grand', layers.toast > layers.modal && layers.toast > layers.story && layers.toast < layers.confirm, JSON.stringify(layers));
  await p.unroute('**/rest/v1/items*');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(700);
});

await part(4, 'Fenêtres plein écran : le retour du téléphone les ferme, la page ne change pas', async () => {
  const cycle = async (page, name, show, selector, button, hash) => {
    await show();
    await page.waitForSelector(`${selector}.is-visible`, { timeout: 15000 });
    await page.waitForTimeout(500);
    await back(page);
    check(`${name} : le retour la ferme, on reste sur la page`, (await hashOf(page)) === hash && !(await has(page, selector)), `${await hashOf(page)} ${await has(page, selector)}`);
    await show();
    await page.waitForSelector(`${selector}.is-visible`, { timeout: 15000 });
    await page.waitForTimeout(500);
    await page.click(button);
    await page.waitForTimeout(900);
    check(`${name} : fermée par son bouton, on reste sur la page`, (await hashOf(page)) === hash && !(await has(page, selector)), await hashOf(page));
  };
  await go(p, '#/reglages');
  await go(p, '#/recaps', 2500);
  await cycle(p, 'Récap', () => p.click('.recap-card'), '.story', '.story__close', '#/recaps');
  await back(p);
  check('ensuite, un seul retour ramène à la page d’avant', (await hashOf(p)) === '#/reglages', await hashOf(p));
  await go(p, '#/stats', 1500);
  await cycle(p, 'Explication des notifications', () => p.evaluate(() => { import('/js/views/notify-settings.js').then((m) => m.explainPush('install')); }), '.nexplain', '.nexplain .btn--primary', '#/stats');
  await back(p);
  check('ensuite, un seul retour ramène à la page d’avant (bis)', (await hashOf(p)) === '#/reglages', await hashOf(p));

  // deux amis à qui répondre, l'un après l'autre
  const N = await mk('n');
  const [X, Y] = [await mk('x'), await mk('y')];
  await befriend(N, X);
  await befriend(N, Y);
  const c = await context();
  const q = await open(c);
  await login(q, N);
  const asked = () => q.evaluate(() => { const list = [...document.querySelectorAll('.fullsheet.is-visible .fullsheet__title')]; return list.length === 1 ? list[0].textContent : `${list.length} fenêtres`; }).catch(() => 'site quitté');
  await q.waitForSelector('.fullsheet.is-visible', { timeout: 15000 });
  await q.waitForTimeout(500);
  const first = await asked();
  await q.click('.fullsheet__foot .btn--ghost');
  await q.waitForTimeout(1800);
  const second = await asked();
  check('« Que pourra voir cet ami ? » : après « Plus tard », la question du 2e ami reste affichée', /pourra voir/.test(second) && second !== first, second);
  await back(q);
  check('le retour ferme la question du 2e ami, le site reste ouvert', (await hashOf(q)) === '#/' && !(await has(q, '.fullsheet')), await hashOf(q));
  await go(q, '#/stats');
  await go(q, '#/amis');
  await back(q);
  check('la navigation d’après est normale', (await hashOf(q)) === '#/stats' && !(await has(q, '.fullsheet')), await hashOf(q));
  await c.close();
  await go(p, '#/', 1200);
});

await part(5, 'Au retour d’une fiche, on retrouve sa place dans la liste', async () => {
  for (const page of ['#/pour-toi', '#/amis-ont-aime', '#/notifications', '#/a-voir']) {
    await go(p, page, 2500);
    await p.evaluate(() => window.scrollTo(0, 500));
    await p.waitForTimeout(400);
    const y = await scrollOf(p);
    await go(p, SERIE, 900);
    await back(p, 2200);
    check(`${page} : même place (${y} px)`, Math.abs((await scrollOf(p)) - y) <= 3, `${await scrollOf(p)} px`);
  }
  // la page est encore courte (réponse retenue) : un doigt posé, ou une autre page, arrêtent la remise en place
  const slow = async (then) => {
    await go(p, '#/notifications', 2500);
    await p.evaluate(() => window.scrollTo(0, 500));
    await p.waitForTimeout(400);
    await go(p, SERIE, 900);
    await p.route('**/rest/v1/notifications*', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => {}); });
    await back(p, 500);
    await then();
    await p.waitForTimeout(2500);
    await p.unroute('**/rest/v1/notifications*');
  };
  await slow(async () => { await tapOn(p, 200, 330); });
  const touched = await scrollOf(p);
  check('écran touché avant la fin : la page ne bouge plus toute seule', touched < 300, `${touched} px`);
  await slow(async () => { await p.evaluate(() => { location.hash = '#/reglages'; }); });
  check('autre page ouverte avant la fin : elle reste en haut', (await hashOf(p)) === '#/reglages' && (await scrollOf(p)) === 0, `${await scrollOf(p)} px`);
});

await part(6, 'Fiche : place retrouvée au retour, mais toujours en haut quand on l’ouvre', async () => {
  await go(p, '#/', 1200);
  await go(p, SERIE, 2200);
  await p.evaluate(() => window.scrollTo(0, 400));
  await p.waitForTimeout(400);
  const y = await scrollOf(p);
  await go(p, '#/stats', 1200);
  await back(p, 2200);
  check(`retour sur la fiche : même place (${y} px)`, y > 100 && Math.abs((await scrollOf(p)) - y) <= 3, `${await scrollOf(p)} px`);
  await go(p, '#/', 1200);
  await go(p, SERIE, 2000);
  check('fiche ouverte de nouveau : en haut', (await scrollOf(p)) === 0, `${await scrollOf(p)} px`);
});

await part(7, 'Couleur choisie sans réseau : gardée, puis enregistrée en ligne à l’ouverture suivante', async () => {
  const T = await mk('t');
  await rest(T, 'user_settings', { method: 'POST', body: { user_id: T.id, theme: { preset: 'violet', mode: 'dark', v: 8 } } });
  const c = await context();
  const q = await open(c);
  await login(q, T);
  const preset = () => q.evaluate(() => window.MCTheme.get().preset);
  check('départ : la couleur enregistrée en ligne', (await preset()) === 'violet', await preset());
  await q.route('**/rest/v1/user_settings*', (r) => (r.request().method() === 'POST' ? r.abort() : r.fallback()));
  await go(q, '#/reglages/apparence', 1500);
  await q.click('#view .perso [data-preset="jaune"], #view .perso [aria-label="Jaune"]');
  await q.click('#view .perso button:has-text("Enregistrer")');
  await q.waitForTimeout(1200);
  await q.unroute('**/rest/v1/user_settings*');
  await q.reload();
  await q.waitForSelector('.topbar', { timeout: 20000 });
  await q.waitForTimeout(2500);
  check('relancé avec du réseau : la couleur choisie est toujours là', (await preset()) === 'jaune', await preset());
  const online = (await rest(T, 'user_settings?select=theme')).data?.[0]?.theme?.preset;
  check('et elle est maintenant enregistrée en ligne', online === 'jaune', online);
  check('plus rien en attente', await q.evaluate(() => localStorage.getItem('macinetheque:theme-attente') === null));
  await c.close();
});

await part(8, 'Mot de passe oublié : réseau coupé juste après le code, le même code reste bon', async () => {
  const c = await context();
  const q = await open(c);
  let checks = 0;
  let changes = 0;
  const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await q.route(/auth\/v1\/recover/, (r) => r.fulfill(json(200, {})));
  await q.route(/auth\/v1\/verify/, async (r) => {
    checks += 1;
    if (checks > 1) { await r.fulfill(json(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' })); return; }
    const t = await fetch('http://localhost:54321/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: r.request().headers().apikey, 'content-type': 'application/json' }, body: JSON.stringify({ email: F.email, password: 'motdepasse123', gotrue_meta_security: { captcha_token: 'XXXX.DUMMY.TOKEN.XXXX' } }) });
    await r.fulfill({ status: 200, contentType: 'application/json', body: await t.text() });
  });
  await q.route(/auth\/v1\/user(\?|$)/, (r) => { if (r.request().method() !== 'PUT') return r.continue(); changes += 1; return changes === 1 ? r.abort() : r.fulfill(json(200, { id: F.id, email: F.email, aud: 'authenticated', role: 'authenticated' })); });
  await q.goto(SITE);
  await q.waitForSelector('#auth-email');
  await q.fill('#auth-email', F.email);
  await q.click('text=/oublié/i');
  await q.waitForTimeout(700);
  if (await q.$('#auth-email')) { await q.fill('#auth-email', F.email); await q.click('button[type=submit]').catch(() => {}); }
  await q.waitForSelector('#auth-code', { timeout: 10000 });
  await q.fill('#auth-code', '123456');
  for (const f of await q.$$('input[autocomplete="new-password"]')) await f.fill('Nouveau-passe-1');
  await q.click('button[type=submit]');
  await q.waitForTimeout(1500);
  check('1er essai, réseau coupé : le message parle de la connexion', /connexion/i.test(await q.evaluate(() => document.querySelector('.form__message')?.textContent || '')));
  await q.click('button[type=submit]');
  await q.waitForSelector('.topbar', { timeout: 10000 }).catch(() => {});
  check('2e essai avec le même code : mot de passe envoyé, connecté', changes === 2 && checks === 1 && await has(q, '.topbar'), `vérifications ${checks}, envois ${changes}`);
  await c.close();
});

await part(9, '« Se déconnecter » ne déconnecte que cet appareil', async () => {
  const D = await mk('d');
  const c = await context();
  const q = await open(c);
  await login(q, D);
  const other = await fetch('http://localhost:54321/auth/v1/user', { headers: { apikey: (await import('../social/lib.mjs')).env.ANON, authorization: `Bearer ${D.token}` } });
  check('l’autre appareil est connecté au départ', other.status === 200, String(other.status));
  let asked = '';
  q.on('request', (r) => { if (/auth\/v1\/logout/.test(r.url())) asked = r.url(); });
  await go(q, '#/compte', 1200);
  await q.click('button:has-text("Se déconnecter")');
  await q.waitForSelector('#auth-email', { timeout: 8000 });
  const after = await fetch('http://localhost:54321/auth/v1/user', { headers: { apikey: (await import('../social/lib.mjs')).env.ANON, authorization: `Bearer ${D.token}` } });
  check('écran de connexion ici, l’autre appareil reste connecté', after.status === 200 && /scope=local/.test(asked), `${after.status} ${asked}`);
  await c.close();
});

await part(10, 'Boutons « Retour » : jamais morts, ne quittent jamais le site', async () => {
  const c = await context();
  const first = await open(c);
  await login(first, A);
  await first.close();
  const trip = async (start, next, label) => {
    const q = await open(c);
    await q.goto(SITE + start);
    await q.waitForSelector('.topbar', { timeout: 20000 });
    await q.waitForTimeout(1800);
    await go(q, next, 1300);
    if (label === 'lien') { await q.click('.back'); await q.waitForTimeout(1200); } else await back(q, 1200); // on revient sur la 1re page de l'historique
    const here = await hashOf(q);
    await q.click('.back');
    await q.waitForTimeout(1300);
    const there = q.url().startsWith(SITE) ? await hashOf(q) : 'site quitté';
    await q.close();
    return `${here} → ${there}`;
  };
  const list = await trip('#/listes', `#/liste/${LIST}`, 'lien');
  check('ouvert sur « Mes listes », une liste, « Listes », puis « Retour » : va aux Réglages', list === '#/listes → #/reglages', list);
  const fiche = await trip(SERIE, '#/stats', 'téléphone');
  check('ouvert sur une fiche, Stats, retour, puis « Retour » : va à l’accueil', fiche === `${SERIE} → #/`, fiche);
  const q = await open(c);
  await q.goto(SITE);
  await q.waitForSelector('.topbar', { timeout: 20000 });
  await q.waitForTimeout(1500);
  await go(q, '#/stats');
  await go(q, SERIE, 1500);
  await q.click('.back');
  await q.waitForTimeout(1200);
  check('cas ordinaire : « Retour » d’une fiche ramène à la page d’avant', (await hashOf(q)) === '#/stats', await hashOf(q));
  await c.close();
});

await part(11, 'Double toucher sur une carte : la fenêtre reste ouverte', async () => {
  await p.waitForSelector('.resume-card:not(.is-loading)', { timeout: 15000 });
  await p.evaluate(() => window.scrollTo(0, 0));
  for (const gap of [60, 150]) {
    const r = await (await p.$('.resume-card')).boundingBox();
    const [x, y] = [r.x + r.width / 2, Math.max(r.y + 20, 150)];
    await tapOn(p, x, y);
    await p.waitForTimeout(gap);
    await tapOn(p, x, y);
    await p.waitForTimeout(1000);
    check(`deux touchers à ${gap} ms d’écart`, await has(p, '.modal.is-visible'));
    await tapOn(p, 20, 70); // puis le voile la ferme toujours
    await p.waitForTimeout(900);
    check('toucher le voile la ferme toujours', !(await has(p, '.modal')));
  }
});

await part(13, 'Clavier : Tab reste dans la fenêtre ouverte', async () => {
  await p.waitForSelector('.resume-card:not(.is-loading)', { timeout: 15000 });
  await p.focus('.resume-card');
  await p.keyboard.press('Enter');
  await p.waitForSelector('.modal.is-visible');
  await p.waitForTimeout(700);
  const where = () => p.evaluate(() => { const a = document.activeElement; return a.closest('.modal') ? 'fenêtre' : a.closest('#app') ? 'page' : '-'; });
  const seen = [];
  for (let i = 0; i < 24; i += 1) { await p.keyboard.press('Tab'); seen.push(await where()); }
  for (let i = 0; i < 24; i += 1) { await p.keyboard.press('Shift+Tab'); seen.push(await where()); }
  check('24 Tab puis 24 Maj+Tab : jamais dans la page cachée', !seen.includes('page'), seen.join(' '));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(800);
  check('fenêtre fermée : on revient sur la carte, Tab circule de nouveau dans la page', (await p.evaluate(() => document.activeElement.className)).includes('resume-card'), await p.evaluate(() => document.activeElement.outerHTML.slice(0, 80)));
  await p.keyboard.press('Tab');
  check('la page n’est pas restée bloquée', (await where()) !== 'fenêtre' && !(await p.evaluate(() => document.getElementById('app').inert)));
});

await part(14, 'Lien reçu par email : il n’ouvre jamais un autre compte à la place du mien', async () => {
  const S = await mk('s');
  const session = async (u) => (await fetch('http://localhost:54321/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: (await import('../social/lib.mjs')).env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: u.email, password: 'motdepasse123', gotrue_meta_security: { captcha_token: 'XXXX.DUMMY.TOKEN.XXXX' } }) })).json();
  const link = async (u, type) => { const t = await session(u); return `${SITE}?l=${Math.random()}#access_token=${t.access_token}&refresh_token=${t.refresh_token}&expires_in=3600&token_type=bearer&type=${type}`; };
  const c = await context();
  const q = await open(c);
  await login(q, S);
  const who = () => q.evaluate(() => JSON.parse(localStorage.getItem('sb-localhost-auth-token') || 'null')?.user?.id || null);
  for (const type of ['magiclink', 'recovery']) {
    await q.goto(await link(F, type));
    await q.waitForSelector('.topbar', { timeout: 20000 });
    check(`lien « ${type} » d’un autre compte : le mien reste ouvert, et c’est dit`, (await who()) === S.id && await q.evaluate(() => /autre compte/.test(document.querySelector('.toast.is-visible')?.textContent || '') && !location.hash.includes('token')), await who());
  }
  await q.goto(await link(S, 'recovery'));
  await q.waitForSelector('input[autocomplete="new-password"]', { timeout: 15000 });
  check('mon propre lien de mot de passe oublié marche toujours', (await who()) === S.id);
  await c.close();
  const c2 = await context();
  const q2 = await open(c2);
  await q2.goto(await link(S, 'signup'));
  await q2.waitForSelector('.topbar', { timeout: 20000 });
  check('personne de connecté : le lien d’un email connecte comme avant', await has(q2, '.topbar'));
  await c2.close();
});

check('aucune erreur dans la page', !errors.length, errors.join(' | '));
await b.close();
done();
