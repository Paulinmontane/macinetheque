// Test des transitions (V8, mission 8) : chaque bouton répond, rien ne saute, rien ne clignote, rien n'est coupé.
// La sonde (sonde.js) relève la page image par image pendant l'action ; ce test vérifie les règles :
//  1. une fenêtre part en entier (jamais retirée encore visible) et arrive sans apparaître d'un coup ;
//  2. le retour en arrière retrouve la même place dans la page, sans une seule image de travers ;
//  3. les blocs déplacés par un bouton glissent, et tout est joué par la carte graphique ;
//  4. deux ajouts de suite : le même bandeau change de texte ;
//  5. un bouton qui attend la base ne pâlit pas aussitôt ; chaque bouton répond au doigt ;
//  6. une page déjà ouverte se réaffiche tout de suite, et un bouton ne fait jamais remonter la page ;
//  7. effets allégés (réglage ou « Réduire les animations ») : fondus simples, rien ne glisse, rien ne reste.
// Pile locale + compte de test (jamais les vraies données), sources de films coupées.
//   PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/transitions/ui.test.mjs
//   Variables : ENGINE (webkit | chromium), DEVICE (« iPhone 17 Pro » ; vide = ordinateur), SCHEME (light | dark), ONLY=2,3
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { sansGuide } from '../social/sans-guide.mjs';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const { ENGINE = 'chromium', SCHEME = 'light' } = process.env;
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const POSTERS = new URL('../fixtures/posters/', import.meta.url);
const run = `${ENGINE[0]}${SCHEME[0]}${Math.random().toString(36).slice(2, 7)}`;
const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n));
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

// ---------------------------------------------------------------- les données (comptes de test)
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const [A, B] = await Promise.all([mk('trans'), mk('pote')]);
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: { notes: true, stats: true, watchlist: true } } });
await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: { notes: true } } });
const film = (i, more = {}) => ({ source: 'wikidata', source_id: `QT${run}${i}`, type: 'film', title: `Film ${i}`, year: 1990 + i, genres: [['Drame', 'Action', 'Comédie'][i % 3]], directors: [], actors: [], countries: [['France', 'Italie'][i % 2]], runtime: 100, poster_url: `https://affiches.test/p${(i % 8) + 1}.svg`, credits_at: new Date().toISOString(), ...more });
const add = async (u, list) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: list })).data;
const mine = await add(A, Array.from({ length: 30 }, (_, i) => film(i)));
await rest(A, 'ratings', { method: 'POST', body: mine.map((it, i) => ({ item_id: it.id, rating: [4, 5, 2, 3.5][i % 4], watched_on: `2026-0${1 + (i % 9)}-10` })) });
const [fresh] = await add(A, [film(60, { title: 'Pas encore vu' })]);
const theirs = await add(B, Array.from({ length: 12 }, (_, i) => film(i)));
await rest(B, 'ratings', { method: 'POST', body: theirs.map((it) => ({ item_id: it.id, rating: 4, watched_on: '2026-05-10' })) });
const listId = crypto.randomUUID();
await rest(A, 'lists', { method: 'POST', body: { id: listId, user_id: A.id, name: 'Films de Noël' } });
await rest(A, 'list_items', { method: 'POST', body: mine.slice(0, 5).map((it, i) => ({ list_id: listId, source: it.source, source_id: it.source_id, type: 'film', title: it.title, poster_url: it.poster_url, position: i + 1 })) });
const fiche = (it) => `#/oeuvre/${it.source}/${it.source_id}`;

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ motion = 'complet', reduced = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', locale: 'fr-FR', ...(reduced ? { reducedMotion: 'reduce' } : {}) });
  await ctx.addInitScript(([scheme, m]) => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: scheme, v: 7 })); if (m) localStorage.setItem('macinetheque:mouvement', m); } catch { /* rien */ } }, [SCHEME, reduced ? null : motion]);
  await ctx.addInitScript({ path: new URL('../fluidite/sonde.js', import.meta.url).pathname });
  await ctx.addInitScript({ path: new URL('./sonde.js', import.meta.url).pathname });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver|access control checks/.test(e.message)) p.errors.push(e.message); });
  p.on('dialog', (d) => d.accept().catch(() => {}));
  await p.route(/^https?:\/\/(?!localhost|affiches\.test|challenges\.cloudflare\.com)/, (route) => route.abort());
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'max-age=3600' }, body: fs.readFileSync(new URL(new URL(route.request().url()).pathname.slice(1), POSTERS)) }));
  await p.route(/localhost:54321\/rest\/v1\//, async (route) => { await new Promise((ok) => setTimeout(ok, 200)); await route.continue().catch(() => {}); }); // la base répond en 200 ms
  await p.goto(SITE);
  await p.fill('#auth-email', A.email); await p.fill('#auth-password', 'motdepasse123'); await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card .poster img', { timeout: 20000 });
  await p.waitForTimeout(1200);
  return p;
}
const go = async (p, hash, ready) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.locator(ready).first().waitFor({ timeout: 15000 }); await p.waitForTimeout(900); };
const push = (l) => (DEVICE ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 }));
/** Fait l'action pendant que les deux sondes regardent. */
async function watch(p, act, ms = 900) {
  await p.evaluate(() => { window.__trans.start(null); window.__fluid.start('x'); });
  await act();
  await p.waitForTimeout(ms);
  return p.evaluate(() => { const r = window.__trans.stop(); const f = window.__fluid.stop(); return { ...r, soft: r.glides, slow: f.anims.filter((a) => !a.color && !a.gpu).map((a) => `${a.target} ${a.name || ''} ${a.why}`) }; });
}
const tapWatch = (p, l, ms) => l.evaluate((e) => e.scrollIntoView({ block: 'center' })).then(() => p.waitForTimeout(200)).then(() => watch(p, () => push(l), ms));
const jumps = (r) => r.jumps.filter((j) => j.n > 1).map((j) => `${j.max} px à ${j.t} ms : ${j.some[0]}`); // (un seul repère : un texte qui change)
const steady = (name, r) => { check(`${name} : rien ne saute`, !jumps(r).length, jumps(r).join(' | ')); check(`${name} : rien ne reste, rien de coupé`, !r.left.length && !r.cuts.length, [...r.left, ...r.cuts].join(' | ')); };

const p = await open();

// ---------------------------------------------------------------- 1. fenêtres
if (want(1)) {
  await go(p, fiche(mine[0]), '#ma-note');
  let r = await tapWatch(p, p.locator('#view .list-add').first());
  check('Fenêtre « Ajouter à une liste » : elle arrive en glissant', await p.locator('.modal.is-visible').count() === 1 && !r.pops.length, r.pops.join());
  r = await watch(p, () => push(p.locator('.modal button[aria-label="Fermer"]').first()));
  check('Fermeture : la fenêtre descend jusqu’au bout avant de partir', !r.cuts.length && await p.locator('.modal').count() === 0, r.cuts.join());
  r = await tapWatch(p, p.locator('#view .list-add').first());
  await watch(p, () => p.keyboard.press('Escape'));
  check('Échap ferme aussi', await p.locator('.modal').count() === 0);
  check('Le fond ne bouge pas derrière la fenêtre', !jumps(r).length, jumps(r).join());
}

// ---------------------------------------------------------------- 2. retour en arrière
if (want(2)) {
  await go(p, '#/', '#view .card');
  await p.evaluate(() => window.scrollTo(0, 700)); await p.waitForTimeout(400);
  const y = await p.evaluate(() => Math.round(window.scrollY));
  const link = p.locator('#view .card__link').nth(DEVICE ? 6 : 12);
  await link.evaluate((e) => e.scrollIntoView({ block: 'nearest' })); await p.waitForTimeout(200);
  const at = await p.evaluate(() => Math.round(window.scrollY));
  await push(link); await p.waitForSelector('#ma-note', { timeout: 15000 }); await p.waitForTimeout(900);
  await p.evaluate(() => { window.__ys = []; const t0 = performance.now(); const loop = () => { if (location.hash === '#/' || location.hash === '') window.__ys.push(Math.round(window.scrollY)); if (performance.now() - t0 < 1500) requestAnimationFrame(loop); }; requestAnimationFrame(loop); setTimeout(() => history.back(), 30); });
  await p.waitForTimeout(1700);
  const ys = await p.evaluate(() => window.__ys);
  check(`Retour : la page revient à sa place (${at}) dès la première image`, ys.length > 1 && ys.every((v) => Math.abs(v - at) <= 2), `départ ${y}, ${ys.length} images : ${[...new Set(ys)].join(', ')}`);
  const left = await p.evaluate(() => [...document.querySelectorAll('.ghost:not(.is-parked), .page-dim, .flyer, .view.is-lifted')].map((e) => e.className));
  check('Retour : ni calque ni voile oubliés', !left.length, left.join());
}

// ---------------------------------------------------------------- 3. blocs déplacés
if (want(3)) {
  await go(p, '#/amis', '.friend-row__more');
  let r = await tapWatch(p, p.locator('.friend-row__more').first());
  steady('Amis, « Plus d’actions »', r); check('Amis : la suite de la page glisse', r.soft > 0, r.soft);
  check('Amis : tout est joué par la carte graphique', !r.slow.length, r.slow.join(' | '));
  r = await tapWatch(p, p.locator('.friend-row__more').first()); steady('Amis, « Plus d’actions » refermé', r);
  await go(p, `#/liste/${listId}`, '.lrow__remove');
  r = await tapWatch(p, p.locator('.lrow__remove').nth(1)); steady('Liste, retirer une œuvre', r); check('Liste : les lignes remontent en glissant', r.soft > 0, r.soft);
  await go(p, '#/objectifs', '.chip-btn');
  r = await tapWatch(p, p.locator('#view .chip-btn:visible').first()); steady('Objectifs, un modèle', r);
  await go(p, '#/reglages/notifications', '.nset__name');
  r = await tapWatch(p, p.locator('.nset__name').first()); steady('Notifications, une catégorie dépliée', r); check('Notifications : la suite glisse', r.soft > 0, r.soft);
}

// ---------------------------------------------------------------- 4. bandeau « Ajouté · Annuler »
if (want(4)) {
  await go(p, fiche(fresh), '#ma-note');
  await push(p.locator('#ma-note .star').nth(3)); await p.waitForSelector('.added-bar.is-visible', { timeout: 5000 }); await p.waitForTimeout(700);
  await p.evaluate(() => { window.__bar = document.querySelector('.added-bar'); });
  const r = await watch(p, () => push(p.locator('#ma-note .star').nth(1)), 1000);
  check('Deux notes de suite : c’est le même bandeau qui change', await p.evaluate(() => window.__bar.isConnected && document.querySelectorAll('.added-bar').length === 1));
  check('… sans être coupé ni clignoter', !r.cuts.length && !r.blinks.some((x) => /added-bar/.test(x.k)), [...r.cuts, ...r.blinks.map((x) => x.k)].join());
}

// ---------------------------------------------------------------- 5. réponse au doigt
if (want(5)) {
  await go(p, fiche(mine[1]), '#ma-note');
  await p.locator('#ma-note .star').nth(2).evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await p.evaluate(() => { window.__op = []; const loop = () => { const s = document.querySelector('#ma-note .star'); window.__op.push(s ? Number(getComputedStyle(s).opacity) : 1); if (window.__op.length < 40) requestAnimationFrame(loop); }; requestAnimationFrame(loop); });
  await push(p.locator('#ma-note .star').nth(2)); await p.waitForTimeout(900);
  const low = await p.evaluate(() => Math.min(...window.__op));
  check('Étoiles : elles ne pâlissent pas pendant l’enregistrement', low > 0.9, low);
  if (DEVICE) {
    const mute = new Set();
    for (const h of ['#/', '#/a-voir', '#/amis', '#/stats', '#/recaps', '#/reglages', '#/reglages/apparence', '#/reglages/notifications', '#/profil', '#/profil/partage', '#/aide', '#/aide/nouveautes', '#/listes', `#/liste/${listId}`, '#/objectifs', '#/classement', '#/notifications', '#/gouts', fiche(mine[1])]) {
      await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(700);
      for (const m of await p.evaluate(() => {
        const rules = [];
        const walk = (list) => { for (const r of list) { if (r.selectorText && /:active/.test(r.selectorText)) for (const s of r.selectorText.split(/,(?![^(]*\))/)) if (/:active/.test(s)) rules.push(s.replace(/:active/g, '').trim()); if (r.cssRules) walk(r.cssRules); } };
        for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* autre site */ } }
        const hit = new Set(rules.flatMap((s) => { try { return [...document.querySelectorAll(s)]; } catch { return []; } }));
        return [...document.querySelectorAll('button, a[href], summary, label.switch')].filter((e) => e.getClientRects().length && !e.disabled && !e.closest('.ghost') && !hit.has(e) && ![...hit].some((x) => e.contains(x))).map((e) => `${e.localName}.${String(e.className).split(' ')[0]}`);
      })) mute.add(m);
    }
    check('Chaque bouton change sous le doigt', !mute.size, [...mute].join(', '));
  }
}

// ---------------------------------------------------------------- 6. pages déjà ouvertes, place dans la page
if (want(6)) {
  for (const [name, hash, ready] of [['Mes listes', '#/listes', '.lrowlink'], ['Une liste', `#/liste/${listId}`, '.lrow'], ['Amis', '#/amis', '.friend-row'], ['Profil d’un ami', `#/profil/${B.id}`, '.profile__head']]) {
    await go(p, hash, ready); await go(p, '#/', '#view .card');
    const first = await p.evaluate(async ([h, q]) => { location.hash = h; await new Promise((ok) => window.addEventListener('mc:page', ok, { once: true })); return !!document.querySelector(`#view ${q}`) && !document.querySelector('#view .spinner'); }, [hash, ready]);
    check(`${name} : rouverte, elle est là tout de suite, sans « Chargement… »`, first);
    await p.waitForTimeout(700);
  }
  await go(p, '#/gouts', '.taste__remove');
  if (!DEVICE) await p.setViewportSize({ width: 1280, height: 520 }); // (petite fenêtre : la page doit pouvoir défiler)
  await p.evaluate(() => window.scrollTo(0, 60)); await p.waitForTimeout(400);
  const y = await p.evaluate(() => Math.round(window.scrollY));
  const r = await watch(p, () => push(p.locator('.taste__remove').first()), 1300);
  const after = await p.evaluate(() => Math.round(window.scrollY));
  check('Mes goûts, « Retirer » : la page ne remonte pas toute seule', y > 0 && Math.abs(after - y) <= 2, `${y} → ${after}`);
  check('Mes goûts, « Retirer » : rien ne saute', !jumps(r).length, jumps(r).join(' | '));
}

// ---------------------------------------------------------------- 7. effets allégés
if (want(7)) {
  for (const [name, options] of [['Animations légères', { motion: 'leger' }], ['Réduire les animations', { reduced: true }]]) {
    const q = await open(options);
    check(`${name} : la feuille de style suit le réglage`, await q.evaluate(() => document.documentElement.classList.contains('is-lite')));
    await go(q, '#/amis', '.friend-row__more');
    let r = await tapWatch(q, q.locator('.friend-row__more').first());
    check(`${name} : rien ne glisse`, r.soft === 0, r.soft);
    await go(q, fiche(mine[2]), '#ma-note');
    r = await q.evaluate(async () => { document.querySelector('#view .list-add').click(); const seen = new Set(); const t0 = performance.now(); while (performance.now() - t0 < 500) { await new Promise(requestAnimationFrame); const box = document.querySelector('.modal__panel'); if (box) { const st = getComputedStyle(box); seen.add(`${st.transform} ${st.translate}`); } } return [...seen]; });
    check(`${name} : une fenêtre apparaît en fondu, sans glisser`, r.length === 1 && /^(none|matrix\(1, 0, 0, 1, 0, 0\)) none$/.test(r[0]), r.slice(0, 3).join(' | '));
    const c = await watch(q, () => q.keyboard.press('Escape'), 700);
    check(`${name} : elle repart, rien ne reste`, await q.locator('.modal').count() === 0 && !c.cuts.length, c.cuts.join());
    check(`${name} : aucune erreur`, !q.errors.length, q.errors.join(' | '));
    await q.context().close();
  }
}
check('Aucune erreur dans la page', !p.errors.length, p.errors.join(' | '));
await b.close();
done();
