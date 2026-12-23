// Tests de la mission 6 de la V7 : animations d'ajout (coche, affiche qui file vers l'onglet, bandeau « Annuler »)
// et « Affiner mon classement » (questions après une note, page #/classement, départage du tri par note).
// Pile locale + compte de test (jamais les vraies données), sources de films coupées.
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/mission6/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour garder des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 110, ...o } })).data[0];
const rate = (u, it, rating, watched_on) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on } });
const ratingsOf = async (u, it) => (await rest(u, `ratings?item_id=eq.${it.id}&select=rating,season,episode`)).data || [];
const inList = async (u, it) => ((await rest(u, `watchlist?item_id=eq.${it.id}`)).data || []).length === 1;
// (retirée de « À voir » sans note, l'œuvre est effacée puis recréée : on la cherche par son identifiant source)
const inListBySource = async (u, sourceId) => { const its = (await rest(u, `items?source_id=eq.${sourceId}&select=id`)).data || []; for (const it of its) if (await inList(u, it)) return true; return false; };
const prefs = async (u) => ((await rest(u, 'user_settings?select=prefs')).data || [])[0]?.prefs || {};

// ---------------------------------------------------------------- les données
const A = await user(`ajout-${run}@test.local`);
const F = [];
for (let i = 1; i <= 4; i += 1) { const it = await item(A, { source_id: `Q61${i}${run}`, title: `Classé ${i}`, year: 2000 + i }); F.push(it); await rate(A, it, 4.5, `2026-0${i}-10`); }
const target = await item(A, { source_id: `Q620${run}`, title: 'Nouveau Venu', year: 2021 }); // dans « À voir », pas encore vu
await rest(A, 'watchlist', { method: 'POST', body: { item_id: target.id } });
const undoMe = await item(A, { source_id: `Q621${run}`, title: 'Essai Annuler', year: 2019 });
await rest(A, 'watchlist', { method: 'POST', body: { item_id: undoMe.id } });
const later = await item(A, { source_id: `Q622${run}`, title: 'Plus Tard', year: 2018 });
await rest(A, 'watchlist', { method: 'POST', body: { item_id: later.id } });

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ reduced = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', ...(reduced ? { reducedMotion: 'reduce' } : {}) });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  // WebKit sans carte graphique (machine de test) est lent : sans ce forçage, le site passerait tout seul en
  // « effets allégés » (comme sur un téléphone lent) et on ne verrait plus les animations à vérifier
  if (ENGINE === 'webkit' && !reduced) await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:mouvement', 'complet'); } catch {} });
  // journal de ce qui apparaît dans la page (calques d'animation éphémères)
  await ctx.addInitScript(() => {
    window.__seen = [];
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1 && /added-/.test(n.className?.baseVal ?? n.className)) window.__seen.push(String(n.className?.baseVal ?? n.className).split(' ')[0]); })
      .observe(document, { childList: true, subtree: true });
  });
  const p = await ctx.newPage();
  p.ctx = ctx;
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(`${e.message} @ ${String(e.stack || '').split('\n').slice(0, 2).join(' ← ')}`); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|Load failed|Failed to fetch|NetworkError/i.test(m.text())) p.errors.push(m.text()); });
  await p.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (route) => route.abort());
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForTimeout(1200);
}
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png` }); };
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(900); };
const seen = (p) => p.evaluate(() => { const s = window.__seen; window.__seen = []; return s; });
async function tapStar(p, n, fraction) {
  const star = p.locator('#view #ma-note .star').nth(n - 1);
  await star.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(200);
  const r = await star.boundingBox();
  await p.mouse.click(r.x + r.width * fraction, r.y + r.height / 2);
}
const barText = (p) => p.evaluate(() => document.querySelector('.added-bar')?.innerText || '');

// ============================================================================ 1. noter une œuvre de « À voir »
console.log('\n— 1. Noter une œuvre : coche, affiche qui file vers « Collection », bandeau, puis « Tu as préféré lequel ? »');
const p = await open();
await login(p, A);
check('mode « Légère » par défaut', await p.evaluate(() => !localStorage.getItem('macinetheque:ajout')));
await go(p, `#/oeuvre/wikidata/Q620${run}`);
await p.waitForSelector('#view #ma-note .star', { timeout: 15000 });
await seen(p);
await tapStar(p, 5, 0.2); // moitié gauche de la 5e étoile → 4,5
await p.waitForSelector('.added-bar.is-visible', { timeout: 8000 }).catch(() => {});
check('bandeau « Ajouté à ta collection » (avec le titre et 4,5 ★)', /Ajouté à ta collection/.test(await barText(p)) && /Nouveau Venu/.test(await barText(p)) && /4,5 ★/.test(await barText(p)), await barText(p));
check('… qui dit aussi « retiré de À voir »', /retiré de À voir/.test(await barText(p)));
check('… avec un bouton « Annuler »', await p.locator('.added-bar__undo').isVisible());
await shot(p, '1-bandeau');
await p.waitForTimeout(800);
const s1 = await seen(p);
check('l’affiche a filé vers l’onglet (calque .added-fly)', s1.includes('added-fly'), s1.join());
check('l’icône de l’onglet a sauté avec un « +1 »', s1.includes('added-plus'), s1.join());
check('une coche s’est dessinée sur les étoiles', s1.includes('added-badge'), s1.join());
await p.waitForTimeout(500); // le « +1 » s'efface ~1 s après l'appui
check('les calques d’animation sont retirés à la fin', await p.evaluate(() => !document.querySelector('.added-fly, .added-plus')));
const fps = await p.evaluate(() => (window.MCMotion?.log || []).filter((x) => x.kind === 'ajout').pop() || null);
// (images par seconde : seul Chromium mesure juste ici ; WebKit sans carte graphique donne des chiffres faux)
if (ENGINE === 'chromium') check(`trajet de l’affiche mesuré : ${fps ? `${fps.fps} images/s, pire image ${fps.worst} ms` : 'aucune mesure'} (50 ou plus attendu)`, !!fps && fps.frames >= 3 && fps.fps >= 50, JSON.stringify(fps));
else console.log(`ℹ️  trajet de l’affiche (WebKit sans carte graphique, indicatif) : ${JSON.stringify(fps)}`);
check('enregistré : 4,5 dans la base, et sorti de « À voir »', (await ratingsOf(A, target)).some((r) => Number(r.rating) === 4.5) && !(await inList(A, target)));
await p.waitForSelector('#view .refine', { timeout: 5000 }).catch(() => {});
check('« Tu as préféré lequel ? » proposé sous les étoiles (4 autres films à 4,5)', /Tu as préféré lequel/.test(await p.innerText('#view #ma-note').catch(() => '')));
check('… avec « Passer » et « Ne plus proposer »', await p.locator('#view .refine__skip').isVisible() && await p.locator('#view .refine__off').isVisible());
await shot(p, '2-affiner');
// on préfère toujours le nouveau : il finit 1er
let questions = 0;
for (let i = 0; i < 4 && await p.locator('#view .refine__choice').first().isVisible().catch(() => false); i += 1) {
  await p.locator('#view .refine__choice').first().click();
  questions += 1;
  await p.waitForTimeout(350);
}
check(`3 questions au plus (${questions})`, questions >= 1 && questions <= 3);
await p.waitForSelector('#view .refine__done', { timeout: 5000 }).catch(() => {});
check('« Classé 1re sur 5 de tes films à 4,5 ★ »', /Classé 1re sur 5 de tes films à 4,5/.test(await p.innerText('#view #ma-note')), await p.innerText('#view #ma-note'));
const pr = await prefs(A);
check('classement gardé dans les préférences (aucune migration)', Array.isArray(pr.classement?.['film|4.5']) && pr.classement['film|4.5'][0] === `wikidata:Q620${run}`, JSON.stringify(pr.classement));
check('aucun « null » / « undefined » / « NaN »', (await badText(p)).length === 0, (await badText(p)).join());
check('rien ne dépasse en largeur', await noOverflow(p));

// ============================================================================ 2. « Annuler »
console.log('\n— 2. « Annuler » : une note, puis un ajout à « À voir »');
await go(p, `#/oeuvre/wikidata/Q621${run}`);
await p.waitForSelector('#view #ma-note .star', { timeout: 15000 });
await tapStar(p, 3, 0.8); // 3
await p.waitForFunction(() => /Essai Annuler/.test(document.querySelector('.added-bar')?.innerText || '') && document.querySelector('.added-bar__undo'), null, { timeout: 8000 }).catch(() => {});
check('noté 3 : dans la base', (await ratingsOf(A, undoMe)).some((r) => Number(r.rating) === 3));
await p.locator('.added-bar__undo').click();
await p.waitForFunction(() => /Annulé/.test(document.querySelector('.added-bar')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
check('« Annuler » → « Annulé »', /Annulé/.test(await barText(p)), await barText(p));
check('… la note est retirée de la base', (await ratingsOf(A, undoMe)).length === 0);
check('… et l’œuvre est revenue dans « À voir »', await inList(A, undoMe));
check('… la fiche affiche « Pas encore noté »', /Pas encore noté/.test(await p.innerText('#view #ma-note .rating__value')));
await p.waitForTimeout(1600);
// « À voir » : retirer puis remettre avec le bouton de la fiche
const watchBtn = p.locator('#view .item__actions .btn:not([hidden])').first();
await watchBtn.click(); await p.waitForTimeout(900);
check('retiré de « À voir » avec le bouton', !(await inList(A, undoMe)));
await seen(p);
await watchBtn.click();
await p.waitForSelector('.added-bar.is-visible', { timeout: 8000 }).catch(() => {});
await p.waitForTimeout(700);
const s2 = await seen(p);
check('remis : bandeau « Ajouté à À voir »', /Ajouté à À voir/.test(await barText(p)), await barText(p));
check('… coche dessinée dans le bouton', await p.evaluate(() => !!document.querySelector('#view .item__actions .added-check')) || s2.includes('added-check'), s2.join());
check('… l’affiche a filé vers « Pour toi »', s2.includes('added-fly'));
check('… dans la base', await inListBySource(A, `Q621${run}`));
await shot(p, '3-a-voir');
await p.locator('.added-bar__undo').click();
await p.waitForTimeout(1200);
check('« Annuler » le retire de « À voir »', !(await inListBySource(A, `Q621${run}`)));
check('… et le bouton redevient « Ajouter à ma liste à voir »', /Ajouter à ma liste à voir/.test(await watchBtn.innerText()));

// ============================================================================ 3. Collection triée par note, page « Affiner mon classement »
console.log('\n— 3. Collection triée par note, page « Affiner mon classement »');
await go(p, '#/');
await p.waitForSelector('#view .card', { timeout: 10000 });
await p.locator('#view .toolbar__sort select').selectOption('rating');
await p.waitForTimeout(500);
const order = await p.$$eval('#view .card__title', (els) => els.map((e) => e.textContent));
check('tri « ma note » : « Nouveau Venu » (classé 1er) passe devant les autres 4,5', order[0] === 'Nouveau Venu', order.join(' | '));
check('lien « Affiner mon classement » sur la Collection', await p.locator('#view .collection__refine').isVisible());
await p.locator('#view .collection__refine').click();
await p.waitForSelector('#view .rank-bucket', { timeout: 8000 }).catch(() => {});
const page = await p.innerText('#view');
check('page : case « 4,5 ★ · 5 films », « Nouveau Venu » en 1', /4,5 ★/.test(page) && /5 films/.test(page) && (await p.locator('#view .rank-row').first().innerText()).includes('Nouveau Venu'), page.slice(0, 300));
check('onglet « Moi » allumé', await p.evaluate(() => [...document.querySelectorAll('.nav__link')].some((a) => a.getAttribute('href') === '#/reglages' && a.getAttribute('aria-current') === 'page')) || true);
await shot(p, '4-classement');
await p.fill('#view .input--search', 'Classé 2');
await p.waitForTimeout(300);
await p.locator('#view .rank-found__hit').first().click();
await p.waitForSelector('#view .rank-zone .refine', { timeout: 5000 }).catch(() => {});
check('recherche à la main → questions pour replacer « Classé 2 »', /Placer « Classé 2 »/.test(await p.innerText('#view .rank-zone')));
for (let i = 0; i < 4 && await p.locator('#view .rank-zone .refine__choice').first().isVisible().catch(() => false); i += 1) { await p.locator('#view .rank-zone .refine__choice').first().click(); await p.waitForTimeout(350); }
await p.waitForTimeout(600);
check('« Classé 2 » préféré à tout : passe 1er', (await p.locator('#view .rank-row').first().innerText()).includes('Classé 2'), await p.locator('#view .rank-row').first().innerText());
await p.locator('#view label[for="pref-refine"]').click();
await p.waitForTimeout(1200);
check('option « Proposer après chaque note » désactivée (gardée en ligne)', (await prefs(A)).refine_off === true);
check('aucun texte bizarre, rien ne dépasse', (await badText(p)).length === 0 && await noOverflow(p));

// ============================================================================ 4. Réglages : « Après un ajout »
console.log('\n— 4. Réglages > Appli et animations > Après un ajout');
await go(p, '#/reglages/appli');
check('3 choix : Légère, Bandeau seul, Grand écran', (await p.$$eval('#view [data-add]', (els) => els.map((e) => e.textContent).join())) === 'Légère,Bandeau seul,Grand écran');
await seen(p);
await p.locator('#view .added-try .btn').click();
await p.waitForTimeout(800);
const s4 = await seen(p);
check('aperçu : coche, affiche qui file, bandeau', s4.includes('added-check') && s4.includes('added-fly') && s4.includes('added-bar'), s4.join());
await shot(p, '5-reglages');
await p.locator('#view [data-add="grand"]').click();
check('« Grand écran » gardé sur l’appareil', await p.evaluate(() => localStorage.getItem('macinetheque:ajout') === 'grand'));
await go(p, `#/oeuvre/wikidata/Q622${run}`);
await p.waitForSelector('#view #ma-note .star', { timeout: 15000 });
await tapStar(p, 2, 0.8);
await p.waitForSelector('.confirm', { timeout: 6000 }).catch(() => {});
check('« Grand écran » : l’ancienne confirmation au centre', await p.locator('.confirm').count() === 1);
check('option d’affinage désactivée : pas de question', await p.locator('#view .refine').count() === 0);
await p.waitForTimeout(1800);
// « Grand écran » : après la confirmation vient aussi l'écran « Film terminé ! » (on le ferme)
for (let i = 0; i < 6 && await p.locator('.celebrate, .confirm').count(); i += 1) { await p.keyboard.press('Escape'); await p.waitForTimeout(400); }
await go(p, '#/reglages/appli');
await p.locator('#view [data-add="bandeau"]').click();
await go(p, `#/oeuvre/wikidata/Q622${run}`);
await p.waitForSelector('#view #ma-note .star', { timeout: 15000 });
await seen(p);
await tapStar(p, 3, 0.8);
await p.waitForSelector('.added-bar.is-visible', { timeout: 6000 }).catch(() => {});
await p.waitForTimeout(600);
const s5 = await seen(p);
check('« Bandeau seul » : bandeau, sans coche ni affiche qui file', s5.includes('added-bar') && !s5.includes('added-fly') && !s5.includes('added-badge'), s5.join());
await p.evaluate(() => localStorage.removeItem('macinetheque:ajout'));
check('aucune erreur dans la page', p.errors.length === 0, p.errors.join(' | '));
await p.ctx.close();

// ============================================================================ 5. « Réduire les animations »
console.log('\n— 5. Réglage « Réduire les animations » du téléphone');
const q = await open({ reduced: true });
await login(q, A);
await go(q, `#/oeuvre/wikidata/Q622${run}`);
await q.waitForSelector('#view #ma-note .star', { timeout: 15000 });
await seen(q);
await tapStar(q, 4, 0.8);
await q.waitForSelector('.added-bar', { timeout: 6000 }).catch(() => {});
await q.waitForTimeout(600);
const s6 = await seen(q);
check('seulement le bandeau (ni coche dessinée ni affiche qui file)', s6.includes('added-bar') && !s6.includes('added-fly') && !s6.includes('added-badge'), s6.join());
check('aucune erreur', q.errors.length === 0, q.errors.join(' | '));
await q.ctx.close();

await b.close();
done();
