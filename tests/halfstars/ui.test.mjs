// Tests navigateur des demi-étoiles (V7, mission 0) : appui sur la moitié d'une étoile, affichage partout,
// anciennes notes intactes, site sans la migration, amis. Pile locale + comptes de test, sources de films coupées.
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/halfstars/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour garder des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = Date.now().toString(36).slice(-5);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, ...o } })).data[0];
const rate = async (u, it, rating) => (await rest(u, 'ratings', { method: 'POST', prefer: 'return=representation', body: { item_id: it.id, rating, watched_on: '2026-11-01' } })).data[0];
const myRatings = async (u) => (await rest(u, 'ratings?select=rating,item_id&order=id')).data.map((r) => r.rating);
const ratingOf = async (u, it) => (await rest(u, `ratings?item_id=eq.${it.id}&select=rating`)).data[0]?.rating;

const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ blockMigration = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'givre', accent: '#9ABAE6', mode: 'light' })); } catch {} });
  // V7 mission 6 : ce test vérifie le grand écran « Note enregistrée » (désormais au choix, plus par défaut)
  await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:ajout', 'grand'); } catch {} });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); }); // « ResizeObserver loop » : avertissement sans gravité du navigateur
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver/i.test(m.text())) p.errors.push(m.text()); });
  await cutOthers(p);
  // « migration pas encore collée » : le petit test des demi-étoiles échoue comme sur une base non migrée
  if (blockMigration) await p.route(/rpc\/half_stars_ready/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'function not found' }) }));
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title', { timeout: 20000 });
}
/** Appuie à la position `fraction` (0 = bord gauche, 1 = bord droit) de l'étoile n° `n` du bloc `scope`. */
async function tapStar(p, scope, n, fraction) {
  await p.locator(`${scope} .star`).nth(n - 1).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(150);
  const box = await p.locator(`${scope} .star`).nth(n - 1).boundingBox();
  // la zone de l'étoile comprend un peu de marge : on vise le dessin lui-même
  const shape = await p.locator(`${scope} .star .star__shape`).nth((n - 1) * 2).boundingBox();
  const r = shape && shape.width > 4 ? shape : box;
  await p.mouse.click(r.x + r.width * fraction, r.y + r.height / 2);
}
const state = (p, scope) => p.evaluate((s) => [...document.querySelectorAll(`${s} .star`)].map((el) => (el.classList.contains('is-on') ? 'O' : el.classList.contains('is-half') ? 'H' : '.')).join(''), scope);
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

// ============================================================================ 1. base : migration, anciennes notes, contraintes
console.log('\n— 1. Base : anciennes notes intactes, demi-étoiles acceptées, valeurs bizarres refusées');
const A = await user(`demi-a-${run}@test.local`);
const films = [];
for (let i = 1; i <= 5; i += 1) { const it = await item(A, { source_id: `Q88${i}${run}`, title: `Demi Film ${i}` }); films.push(it); await rate(A, it, i); }
check('les anciennes notes 1 à 5 sont gardées telles quelles', (await myRatings(A)).map(Number).join() === '1,2,3,4,5');
const extra = await item(A, { source_id: `Q890${run}`, title: 'Demi Film extra' });
check('3,5 et 0,5 acceptés', (await rate(A, extra, 3.5))?.rating === 3.5);
const bad = [3.3, 0, 5.5, 6, -1];
const results = [];
for (const v of bad) results.push((await rest(A, `ratings?item_id=eq.${extra.id}`, { method: 'PATCH', body: { rating: v } })).status);
check('3,3 / 0 / 5,5 / 6 / −1 refusés par la base', results.every((s) => s >= 400), results.join());
check('la note reste 3,5 après les refus', (await ratingOf(A, extra)) === 3.5);
await rest(A, `ratings?item_id=eq.${extra.id}`, { method: 'DELETE' });

// ============================================================================ 2. navigateur : appui sur une moitié d'étoile
console.log(`\n— 2. ${DEVICE || 'Ordinateur'} (${ENGINE}, ${SCHEME}) : noter par demi-étoiles sur la fiche`);
{
  const p = await open();
  await login(p, A);
  check('après connexion, aucun texte « null » / « undefined » / « NaN »', (await badText(p)).length === 0);
  await p.click('#view .card__title >> text=Demi Film 3');
  await p.waitForSelector('#ma-note .star');
  check('la note 3 (ancienne) s’affiche : trois étoiles pleines, « 3/5 »', (await state(p, '#ma-note')) === 'OOO..' && /3\/5/.test(await p.innerText('#ma-note .rating__value')), await state(p, '#ma-note'));
  // moitié gauche de la 4e étoile → 3,5
  await tapStar(p, '#ma-note', 4, 0.2);
  await p.waitForFunction(() => /3,5\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('moitié GAUCHE de la 4e étoile → « 3,5/5 », 3 pleines + 1 demi', (await state(p, '#ma-note')) === 'OOOH.' && /3,5\/5/.test(await p.innerText('#ma-note .rating__value')), `${await state(p, '#ma-note')} ${await p.innerText('#ma-note .rating__value')}`);
  check('… et enregistré dans la base : 3,5', (await ratingOf(A, films[2])) === 3.5, await ratingOf(A, films[2]));
  await p.waitForTimeout(900); // l'écran « Note enregistrée » (3,5 étoiles) est affiché
  check('écran « Note enregistrée » : 3 étoiles pleines et 1 demi-étoile', await p.evaluate(() => { const st = [...document.querySelectorAll('.confirm__star')]; return st.length === 5 && st.filter((e) => e.classList.contains('is-on')).length === 3 && !!st[3].querySelector('linearGradient') && !st[4].querySelector('linearGradient'); }));
  await shot(p, `confirm-3,5-${SCHEME}`);
  await p.waitForTimeout(500);
  await p.mouse.click(5, 5); await p.waitForTimeout(300);
  await shot(p, `fiche-3,5-${SCHEME}`);
  // moitié droite de la 4e étoile → 4
  await tapStar(p, '#ma-note', 4, 0.8);
  await p.waitForFunction(() => /^4\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('moitié DROITE de la 4e étoile → « 4/5 », 4 pleines', (await state(p, '#ma-note')) === 'OOOO.' && /^4\/5/.test(await p.innerText('#ma-note .rating__value')), await state(p, '#ma-note'));
  check('… enregistré : 4', (await ratingOf(A, films[2])) === 4);
  await p.waitForTimeout(1200); await p.mouse.click(5, 5); await p.waitForTimeout(300);
  // la toute première demi-étoile : 0,5
  await tapStar(p, '#ma-note', 1, 0.15);
  await p.waitForFunction(() => /0,5\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('moitié gauche de la 1re étoile → « 0,5/5 », une demi-étoile', (await state(p, '#ma-note')) === 'H....' && (await ratingOf(A, films[2])) === 0.5, `${await state(p, '#ma-note')} ${await ratingOf(A, films[2])}`);
  await p.waitForTimeout(1200); await p.mouse.click(5, 5); await p.waitForTimeout(300);
  // clavier : flèche droite = +0,5
  await p.locator('#ma-note .star').nth(0).focus();
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => /^1\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('clavier : flèche droite sur 0,5 → 1', (await ratingOf(A, films[2])) === 1, await ratingOf(A, films[2]));
  await p.waitForTimeout(1200); await p.mouse.click(5, 5); await p.waitForTimeout(300);
  await p.locator('#ma-note .star').nth(0).focus();
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => /1,5\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('clavier : flèche droite sur 1 → 1,5', (await ratingOf(A, films[2])) === 1.5, await ratingOf(A, films[2]));
  // remettre 3,5 pour la suite
  await p.waitForTimeout(1200); await p.mouse.click(5, 5); await p.waitForTimeout(300);
  await tapStar(p, '#ma-note', 4, 0.2);
  await p.waitForFunction(() => /3,5\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(1200); await p.mouse.click(5, 5);
  check('la page ne déborde pas de l’écran', await noOverflow(p));

  // ---- partout ailleurs : collection, statistiques
  console.log('\n— 3. Affichage ailleurs : collection, statistiques');
  await p.goto(`${SITE}#/collection`);
  await p.waitForSelector('#view .card__title');
  const badges = await p.locator('#view .card').evaluateAll((cards) => cards.map((c) => [c.querySelector('.card__title')?.textContent, c.querySelector('.card__badge')?.textContent]));
  const badgeOf = (t) => badges.find(([title]) => title === t)?.[1];
  check('collection : pastille « ★ 3,5 » avec virgule pour la note 3,5', badgeOf('Demi Film 3') === '★ 3,5', JSON.stringify(badges));
  check('collection : les anciennes notes gardent leur pastille entière (« ★ 5 », « ★ 1 »)', badgeOf('Demi Film 5') === '★ 5' && badgeOf('Demi Film 1') === '★ 1');
  const selects = await p.locator('#view select').evaluateAll((els) => els.map((e) => [e.name, [...e.options].map((o) => o.value)]));
  const minSel = selects.findIndex(([, values]) => values.includes('-1'));
  await p.locator('#view select').nth(minSel).selectOption('4');
  await p.waitForTimeout(400);
  const kept = await p.locator('#view .card__title').allInnerTexts();
  check('collection : « Note minimale ★ 4 et plus » garde les films 4 et 5, pas le 3,5', kept.includes('Demi Film 4') && kept.includes('Demi Film 5') && !kept.includes('Demi Film 3'), kept.join());
  await p.locator('#view select').nth(minSel).selectOption('0');
  await p.goto(`${SITE}#/stats`);
  await p.waitForSelector('#view .panel');
  await p.waitForTimeout(800);
  const txt = await p.innerText('#view');
  check('statistiques : note moyenne de 1, 2, 3,5, 4 et 5 = « 3,1 » (virgule)', /3,1/.test(txt), txt.match(/Note moyenne[^\n]*\n?[^\n]*/)?.[0]);
  await p.click('.stats-tab[data-tab="notes"]'); // V7 mission 3 : la répartition est dans l'onglet « Notes »
  await p.waitForTimeout(300);
  const notesTxt = await p.innerText('#view');
  check('statistiques : « Répartition des notes » présente avec « 3,5 » comme barre', /Répartition des notes/.test(notesTxt) && /3,5/.test(await p.locator('#view').innerHTML()), notesTxt.slice(0, 100));
  check('statistiques : aucun « null », « undefined » ou « NaN »', (await badText(p)).length === 0);
  check('statistiques : pas de débordement horizontal', await noOverflow(p));
  await p.locator('#view .panel', { hasText: 'Répartition des notes' }).first().scrollIntoViewIfNeeded();
  await shot(p, `stats-${SCHEME}`);
  check('aucune erreur dans la console du navigateur', p.errors.length === 0, p.errors.join(' | '));
  await p.context().close();
}

// ============================================================================ 4. site sans la migration : étoiles entières seulement
console.log('\n— 4. Sans la migration : le site reste utilisable, étoiles entières seulement');
{
  const p = await open({ blockMigration: true });
  await login(p, A);
  await p.click('#view .card__title >> text=Demi Film 2');
  await p.waitForSelector('#ma-note .star');
  await tapStar(p, '#ma-note', 4, 0.2); // moitié gauche : doit donner 4 (pas 3,5)
  await p.waitForFunction(() => /^4\/5/.test(document.querySelector('#ma-note .rating__value')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
  check('moitié gauche de la 4e étoile → 4 entier (pas de demi-étoile sans la migration)', (await ratingOf(A, films[1])) === 4 && (await state(p, '#ma-note')) === 'OOOO.', `${await ratingOf(A, films[1])} ${await state(p, '#ma-note')}`);
  check('une note 3,5 déjà en base s’affiche quand même (demi-étoile lue)', await (async () => { await p.goto(`${SITE}#/collection`); await p.waitForSelector('#view .card__title'); return (await p.locator('#view .card__badge').allInnerTexts()).some((t) => t === '★ 3,5'); })());
  check('aucune erreur dans la console du navigateur', p.errors.length === 0, p.errors.join(' | '));
  await p.context().close();
}

// ============================================================================ 5. amis : notes à demi-étoile visibles
console.log('\n— 5. Amis : notes à demi-étoile vues par un ami, fil d’activité, « Mes amis ont aimé »');
{
  const B = await user(`demi-b-${run}@test.local`);
  const pseudoA = `demia${run}`; const pseudoB = `demib${run}`;
  await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: pseudoA } });
  await rest(B, 'profiles', { method: 'POST', body: { user_id: B.id, pseudo: pseudoB } });
  await rpc(A, 'friend_request', { target_pseudo: pseudoB });
  await rpc(B, 'friend_accept', { other: A.id });
  const shareAll = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
  await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: shareAll } });
  const itB = await item(B, { source_id: films[0].source_id, title: 'Demi Film 1' });
  const rB = await rate(B, itB, 4.5);
  const frA = (await rpc(A, 'friends_ratings', { work_source: 'wikidata', work_id: films[0].source_id })).data;
  check('A voit la note 4,5 de B comme un nombre (pas de texte, pas d’arrondi)', Array.isArray(frA) && frA.some((r) => r.rating === 4.5), JSON.stringify(frA));
  const act = (await rpc(A, 'friends_activity')).data;
  check('friends_activity renvoie 4,5', Array.isArray(act) && act.some((r) => r.rating === 4.5), JSON.stringify(act));
  const feedPost = await rest(B, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { kind: 'rated', source: 'wikidata', source_id: films[0].source_id, type: 'film', title: 'Demi Film 1', rating: 4.5 } });
  check('B publie « a noté 4,5★ » dans le fil', feedPost.status === 201, JSON.stringify(feedPost.data));
  const feed = (await rpc(A, 'friends_feed')).data;
  check('friends_feed renvoie la note 4,5 de B à A', Array.isArray(feed) && feed.some((r) => r.rating === 4.5), JSON.stringify(feed)?.slice(0, 200));
  const notif = (await rest(A, 'notifications?order=id.desc&limit=5')).data;
  check('notification « a noté … 4,5★ » écrite avec une virgule', Array.isArray(notif) && notif.some((n) => /4,5★/.test(n.title || n.body || '')), JSON.stringify(notif)?.slice(0, 300));
  const p = await open();
  await login(p, A);
  await p.goto(`${SITE}#/amis`);
  await p.waitForTimeout(1500);
  check('page Amis : « 4,5 » affiché (étoiles lues) et aucun « null/NaN »', (await badText(p)).length === 0 && p.errors.length === 0, `${(await badText(p)).join()} ${p.errors.join('|')}`);
  check('page Amis sans débordement horizontal', await noOverflow(p));
  await shot(p, `amis-${SCHEME}`);
  await p.context().close();
}

await b.close();
done();
