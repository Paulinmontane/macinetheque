// Tests de fluidité (après la V7) : les animations d'ajout et les transitions voisines restent fluides sur iPhone.
//  - chaque mouvement est d'un type que Safari confie à la carte graphique de l'iPhone (sonde : tests/fluidite/sonde.js) ;
//  - la coche répond dès le toucher, même quand la base met du temps à répondre (300 ms simulées ici) ;
//  - rien ne saute : les étoiles restent à leur place, la suite de la fiche glisse, le bouton « À voir » garde sa largeur ;
//  - si la base refuse, la coche et le bouton reviennent comme avant ;
//  - le mode économie d'énergie de l'iPhone (30 images/s) ne fait plus passer le site en « effets allégés ».
// Pile locale + compte de test (jamais les vraies données), sources de films coupées.
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/fluidite/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), ONLY=2,3 pour certaines parties.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const PROBE = new URL('./sonde.js', import.meta.url).pathname;
const POSTERS_DIR = new URL('../fixtures/posters/', import.meta.url);
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);
const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n)); // ONLY=2,3 : seulement ces parties
const LATENCY = 300; // la base répond en 300 ms à chaque enregistrement (réseau de téléphone moyen)

// ---------------------------------------------------------------- les données (compte de test)
const A = await user(`fluide-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `fl_${run}` } });
const film = (i, extra = {}) => ({ source: 'wikidata', source_id: `QL${run}${i}`, type: 'film', title: `Film ${i}`, year: 1990 + i, genres: ['Drame'], directors: [], actors: [], countries: ['France'], runtime: 100, poster_url: `https://affiches.test/p${(i % 8) + 1}.svg`, ...extra });
const rated = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: Array.from({ length: 12 }, (_, i) => film(i)) })).data;
await rest(A, 'ratings', { method: 'POST', body: rated.map((it, i) => ({ item_id: it.id, rating: i < 4 ? 4.5 : 3, watched_on: `2026-0${1 + (i % 9)}-10` })) });
const [toRate, toFail] = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: [film(50, { title: 'À noter' }), film(51, { title: 'Panne note' })] })).data;
await rest(A, 'watchlist', { method: 'POST', body: [{ item_id: toRate.id }, { item_id: toFail.id }] });
const [toAdd, addFail] = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: [film(60, { title: 'À ajouter' }), film(61, { title: 'Panne liste' })] })).data;
const [calm] = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: [film(70, { title: 'Calme' })] })).data; // (partie 6)
await rest(A, 'watchlist', { method: 'POST', body: [{ item_id: calm.id }] });
const ratingOf = async (it) => ((await rest(A, `ratings?item_id=eq.${it.id}&select=rating`)).data || [])[0]?.rating ?? null;
const inList = async (it) => ((await rest(A, `watchlist?item_id=eq.${it.id}`)).data || []).length === 1;

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ reduced = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', ...(reduced ? { reducedMotion: 'reduce' } : {}) });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  // (machine de test sans carte graphique : sans ce forçage, le site passerait tout seul en « effets allégés »)
  if (!reduced) await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:mouvement', 'complet'); } catch {} });
  await ctx.addInitScript({ path: PROBE });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); });
  // sources de films coupées ; affiches de test ; la base répond lentement aux enregistrements
  await p.route(/^https?:\/\/(?!localhost|affiches\.test|challenges\.cloudflare\.com)/, (route) => route.abort());
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fs.readFileSync(new URL(new URL(route.request().url()).pathname.slice(1), POSTERS_DIR)) }));
  p.failNext = null; // table dont le prochain enregistrement échoue (panne simulée)
  await p.route(/localhost:54321\/rest\/v1\//, async (route) => {
    const req = route.request();
    if (req.method() === 'GET' || req.method() === 'HEAD') return route.continue();
    if (p.failNext && req.url().includes(`/rest/v1/${p.failNext}`)) {
      p.failNext = null;
      await new Promise((ok) => setTimeout(ok, LATENCY));
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'panne simulée' }) });
    }
    await new Promise((ok) => setTimeout(ok, LATENCY));
    return route.continue();
  });
  await p.goto(SITE);
  await p.fill('#auth-email', A.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card .poster img', { timeout: 20000 });
  await p.waitForTimeout(1500);
  return p;
}
const go = async (p, hash, ready) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForFunction(ready, null, { timeout: 15000 }); await p.waitForTimeout(1200); };
const start = (p, label) => p.evaluate((l) => window.__fluid.start(l), label);
const stop = (p) => p.evaluate(() => window.__fluid.stop());
const moves = (r) => r.anims.filter((a) => !a.color);
const notGpu = (r) => moves(r).filter((a) => !a.gpu).map((a) => `${a.kind} ${a.name || ''} ${a.target} (${a.props.join('+')}) : ${a.why}`);
const tap = async (p, x, y) => { if (DEVICE) await p.touchscreen.tap(x, y); else await p.mouse.click(x, y); };
const center = (p, selector, fx = 0.5) => p.evaluate(async ({ s, fx }) => {
  const el = typeof s === 'string' ? document.querySelector(s) : null;
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  await new Promise((ok) => setTimeout(ok, 350));
  const r = el.getBoundingClientRect();
  return [r.left + r.width * fx, r.top + r.height / 2];
}, { s: selector, fx });
const watchButton = (p) => p.evaluate(async () => {
  const el = [...document.querySelectorAll('#view .item__actions .btn')].find((x) => /ma liste à voir/.test(x.textContent));
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  await new Promise((ok) => setTimeout(ok, 350));
  const r = el.getBoundingClientRect();
  const row = el.parentElement.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, rowHeight: row.height, text: el.textContent };
});
/** Suit à chaque image la position à l'écran d'un élément pendant `ms` millisecondes (après l'action). */
const follow = (p, selector) => p.evaluate((s) => {
  window.__follow = [];
  const t0 = performance.now();
  const loop = () => {
    const el = document.querySelector(s);
    if (el) window.__follow.push(Math.round(el.getBoundingClientRect().top * 10) / 10);
    if (performance.now() - t0 < 1600) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}, selector);
const followed = (p) => p.evaluate(() => window.__follow);

const p = await open();

// ---------------------------------------------------------------- 1. moteur d'animation (dans la page)
console.log('\n— 1. Moteur d’animation : ressorts découpés pour la carte graphique, blocs qui glissent');
if (want(1)) {
  const r = await p.evaluate(async () => {
    const m = await import(new URL('js/ui/motion.js', document.baseURI).href);
    const s = m.spring({ response: 0.5, damping: 1 });
    const up = s.points.every((v, i) => i === 0 || v >= s.points[i - 1] - 1e-9);
    const frames = m.sampleKeyframes({ transform: 'translate3d(0px,40px,0) scale(2)', opacity: 0 }, { transform: 'translate3d(0px,0px,0) scale(1)', opacity: 1 }, s.points);
    const el = document.createElement('div');
    document.body.append(el);
    const done = m.play(el, [{ transform: 'translate3d(0,0,0)' }, { transform: 'translate3d(0,100px,0)' }], m.spring({ response: 0.4, damping: 0.86 }));
    const anim = el.getAnimations()[0];
    const timing = anim.effect.getTiming();
    const kf = anim.effect.getKeyframes();
    anim.finish(); await done; el.remove();
    return {
      first: s.points[0], last: s.points[s.points.length - 1], count: s.points.length, up, noLinearFn: !/linear\(/.test(JSON.stringify(s)),
      frames: frames?.length, mid: frames ? frames[Math.floor(frames.length / 2)] : null, offsets: frames ? frames[0].offset === 0 && frames[frames.length - 1].offset === 1 : false,
      playEasing: timing.easing, playFrames: kf.length, kfLinearFn: kf.some((k) => /linear\(/.test(k.easing || '')),
    };
  });
  check('ressort : de 0 à 1, sans revenir en arrière, 16 à 48 étapes', r.first === 0 && r.last === 1 && r.up && r.count >= 17 && r.count <= 49, JSON.stringify(r));
  check('ressort : plus aucune courbe « linear() » (Safari la laisse au processeur principal)', r.noLinearFn);
  check('découpage : une image clé par étape, valeurs intermédiaires calculées', r.frames === r.count && r.offsets && /translate3d\(0px,\s?[\d.]+px,\s?0\) scale\([\d.]+\)/.test(r.mid?.transform || '') && r.mid.opacity > 0 && r.mid.opacity < 1, JSON.stringify(r.mid));
  check('play() avec un ressort : étapes droites (« linear »), jouables par la carte graphique', r.playEasing === 'linear' && r.playFrames > 2 && !r.kfLinearFn, JSON.stringify(r));

  // glide : l'élément touché reste à sa place, les blocs déplacés glissent
  const g = await p.evaluate(async () => {
    const m = await import(new URL('js/ui/motion.js', document.baseURI).href);
    const box = document.createElement('div');
    box.style.cssText = 'position:relative;padding:1px 0';
    const make = (h) => { const d = document.createElement('div'); d.style.height = `${h}px`; return d; };
    const above = make(600); const anchor = make(40); const below = make(200); const hidden = make(50); hidden.style.display = 'none';
    box.append(above, anchor, below, hidden, make(2400));
    document.querySelector('#view').append(box);
    anchor.scrollIntoView({ block: 'center' });
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const top0 = anchor.getBoundingClientRect().top; const y0 = scrollY;
    // un bloc de 150 px apparaît AU-DESSUS de l'élément touché, un autre de 120 px juste en dessous
    m.glide([above, below, hidden], () => { above.before(make(150)); anchor.after(make(120)); hidden.style.display = ''; }, { anchor });
    const top1 = anchor.getBoundingClientRect().top; const y1 = scrollY;
    const gl = (el) => el.getAnimations().filter((a) => a.id === 'mc-glide').length;
    const startY = below.getBoundingClientRect().top - anchor.getBoundingClientRect().bottom;
    const r = { moved: Math.round((top1 - top0) * 10) / 10, scrolled: Math.round(y1 - y0), belowGlides: gl(below), hiddenGlides: gl(hidden), startY: Math.round(startY) };
    box.remove();
    return r;
  });
  check('glide : l’élément touché ne bouge pas à l’écran quand un bloc apparaît au-dessus (la page défile d’autant)', Math.abs(g.moved) <= 1 && Math.abs(g.scrolled - 150) <= 1, JSON.stringify(g));
  check('glide : le bloc poussé vers le bas glisse depuis son ancienne place (pas de saut)', g.belowGlides === 1 && Math.abs(g.startY) <= 1, JSON.stringify(g));
  check('glide : un bloc qui était caché apparaît sans glisser depuis un coin', g.hiddenGlides === 0, JSON.stringify(g));
  // tout en bas de la page : si la page raccourcit, le navigateur la remonterait (la fiche « saute »)
  const g2 = await p.evaluate(async () => {
    const m = await import(new URL('js/ui/motion.js', document.baseURI).href);
    const make = (h) => { const d = document.createElement('div'); d.style.height = `${h}px`; return d; };
    const box = document.createElement('div');
    const anchor = make(40); const tail = make(300);
    box.append(make(1500), anchor, tail);
    document.querySelector('#view').append(box);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const top0 = anchor.getBoundingClientRect().top;
    m.glide([], () => { tail.style.height = '100px'; }, { anchor });
    const top1 = anchor.getBoundingClientRect().top;
    const spacer = document.querySelector('#view > .glide-spacer');
    const r = { moved: Math.round((top1 - top0) * 10) / 10, spacer: spacer ? Math.round(parseFloat(spacer.style.height)) : 0 };
    box.remove(); spacer?.remove();
    return r;
  });
  check('glide : tout en bas de la page, la page qui raccourcit ne fait pas sauter l’élément touché (cale en bas)', Math.abs(g2.moved) <= 1 && g2.spacer > 0, JSON.stringify(g2));

  // mode économie d'énergie de l'iPhone : 30 images/s → PAS d'effets allégés ; vraies saccades (80 ms) 3 fois → allégés
  const e = await p.evaluate(async () => {
    const m = await import(new URL('js/ui/motion.js', document.baseURI).href);
    const visible = document.visibilityState === 'visible';
    const real = window.requestAnimationFrame;
    const meter = async (gap) => {
      let t = performance.now();
      window.requestAnimationFrame = (cb) => setTimeout(() => { t += gap; cb(t); }, 1);
      const meterRun = m.frameMeter('essai');
      await new Promise((ok) => setTimeout(ok, 120));
      const stats = meterRun.stop();
      window.requestAnimationFrame = real;
      return stats;
    };
    m.setMotionPreference('auto');
    const low = [];
    for (let i = 0; i < 4; i += 1) low.push(await meter(33.4));
    const afterLow = m.liteMotion();
    for (let i = 0; i < 3; i += 1) await meter(80);
    const afterJank = m.liteMotion();
    m.setMotionPreference('complet');
    return { visible, fps: low[0]?.fps, frames: low[0]?.frames, afterLow, afterJank, restored: m.liteMotion() };
  });
  check('30 images/s (mode économie d’énergie) : pas d’effets allégés', e.afterLow === false && e.fps >= 28 && e.fps <= 31, JSON.stringify(e));
  check('vraies saccades 3 fois d’affilée : effets allégés (protection des téléphones lents gardée)', !e.visible || e.afterJank === true, JSON.stringify(e));
  check('réglage remis sur « complet »', e.restored === false);
}

// ---------------------------------------------------------------- 2. noter un film de « À voir »
console.log('\n— 2. Noter un film de « À voir » (la base répond en 300 ms)');
if (want(2)) {
  await go(p, `#/oeuvre/wikidata/${toRate.source_id}`, () => document.querySelectorAll('#view #ma-note .star').length === 5);
  const width0 = (await watchButton(p))?.width;
  const star = await center(p, '#view #ma-note .star:nth-child(5)', 0.2);
  // (on suit le titre « Ma note », juste au-dessus des étoiles : les étoiles, elles, rebondissent exprès)
  await follow(p, '#view #ma-note .panel__title');
  await start(p, 'noter');
  await tap(p, star[0], star[1]);
  await p.waitForTimeout(1600);
  const r = await stop(p);
  const track = await followed(p);
  const fb = r.feedback != null && r.tap != null ? r.feedback - r.tap : null;
  check('la coche apparaît tout de suite, sans attendre la base (< 100 ms)', fb != null && fb < 100, `${fb} ms`);
  check('tous les mouvements sont jouables par la carte graphique de l’iPhone', notGpu(r).length === 0 && moves(r).length >= 6, JSON.stringify(notGpu(r)));
  const drift = track.length ? Math.max(...track) - Math.min(...track) : 99;
  check('les étoiles ne bougent pas à l’écran (rien ne saute)', drift <= 1, `écart ${drift} px sur ${track.length} images`);
  if (r.shift != null) check('aucun saut de mise en page (hors petits textes)', r.shift <= 0.01, `${r.shift} ${JSON.stringify(r.shifted)}`);
  const refine = await p.evaluate(() => ({ prompt: !!document.querySelector('#view .refine-slot > *') }));
  check('l’encadré « Tu as préféré lequel ? » s’est ouvert', refine.prompt);
  check('… la suite de la fiche a glissé pour lui faire de la place', moves(r).some((a) => /rating__fields/.test(a.target) && a.gpu), JSON.stringify(moves(r).map((a) => a.target)));
  check('la note est dans la base (4,5)', Number(await ratingOf(toRate)) === 4.5);
  check('… et le film est sorti de « À voir »', !(await inList(toRate)));
  const width1 = (await watchButton(p))?.width;
  check('le bouton « À voir » a gardé sa largeur', width0 && width1 && Math.abs(width0 - width1) < 0.6, `${width0} → ${width1}`);
}

// ---------------------------------------------------------------- 3. la coche s'efface en fondu (avant : disparition d'un coup)
console.log('\n— 3. Ajouter à « À voir » depuis la fiche');
if (want(3)) {
  await p.waitForTimeout(4500);
  await go(p, `#/oeuvre/wikidata/${toAdd.source_id}`, () => [...document.querySelectorAll('#view .item__actions .btn')].some((x) => /Ajouter à ma liste à voir/.test(x.textContent)));
  const before = await watchButton(p);
  await start(p, 'avoir');
  await tap(p, before.x, before.y);
  await p.waitForTimeout(1600);
  const r = await stop(p);
  const after = await watchButton(p);
  const fb = r.feedback != null && r.tap != null ? r.feedback - r.tap : null;
  check('le bouton répond tout de suite (< 100 ms)', fb != null && fb < 100, `${fb} ms`);
  check('tous les mouvements sont jouables par la carte graphique', notGpu(r).length === 0 && moves(r).length >= 4, JSON.stringify(notGpu(r)));
  check('le bouton change de texte sans changer de largeur', /Dans ma liste à voir/.test(after.text) && Math.abs(after.width - before.width) < 0.6, `${before.width} → ${after.width}`);
  check('… et la rangée de boutons garde sa hauteur', Math.abs(after.rowHeight - before.rowHeight) < 0.6, `${before.rowHeight} → ${after.rowHeight}`);
  check('… son texte ne contient que le libellé visible', after.text.trim() === 'Dans ma liste à voir · Retirer', JSON.stringify(after.text));
  if (r.shift != null) check('aucun saut de mise en page', r.shift <= 0.01, `${r.shift} ${JSON.stringify(r.shifted)}`);
  check('dans la base', await inList(toAdd));
}

// ---------------------------------------------------------------- 4. la base refuse : tout revient comme avant
console.log('\n— 4. La base refuse l’enregistrement : la coche dessinée au toucher est retirée');
if (want(4)) {
  await p.waitForTimeout(4500);
  await go(p, `#/oeuvre/wikidata/${addFail.source_id}`, () => [...document.querySelectorAll('#view .item__actions .btn')].some((x) => /Ajouter à ma liste à voir/.test(x.textContent)));
  const btn = await watchButton(p);
  p.failNext = 'watchlist';
  await tap(p, btn.x, btn.y);
  await p.waitForTimeout(1500);
  const back = await p.evaluate(() => {
    const el = [...document.querySelectorAll('#view .item__actions .btn')].find((x) => /ma liste à voir/.test(x.textContent));
    return { text: el?.textContent, check: !!el?.querySelector('.added-check'), fly: document.querySelectorAll('.added-fly').length, bar: !!document.querySelector('.added-bar.is-visible'), toast: document.body.innerText.includes('Impossible d’enregistrer') };
  });
  check('« À voir » refusé : le bouton revient à « Ajouter à ma liste à voir », sans coche', /Ajouter à ma liste à voir/.test(back.text) && !back.check, JSON.stringify(back));
  check('… pas de bandeau « Ajouté », un message d’erreur', !back.bar && back.toast, JSON.stringify(back));
  check('… rien dans la base', !(await inList(addFail)));

  await p.waitForTimeout(3500);
  await go(p, `#/oeuvre/wikidata/${toFail.source_id}`, () => document.querySelectorAll('#view #ma-note .star').length === 5);
  const star = await center(p, '#view #ma-note .star:nth-child(3)', 0.8);
  p.failNext = 'ratings';
  await tap(p, star[0], star[1]);
  await p.waitForTimeout(1500);
  const failed = await p.evaluate(() => ({ badge: document.querySelectorAll('.added-badge').length, fly: document.querySelectorAll('.added-fly').length, text: document.body.innerText }));
  check('note refusée : écran « Échec de l’enregistrement » avec « Réessayer »', /chec de l’enregistrement|Réessayer/.test(failed.text), failed.text.slice(0, 200));
  check('… la coche et l’affiche qui file sont retirées', failed.badge === 0 && failed.fly === 0, JSON.stringify({ badge: failed.badge, fly: failed.fly }));
  check('… rien dans la base', (await ratingOf(toFail)) === null);
  await p.getByRole('button', { name: 'Fermer' }).click();
  await p.waitForTimeout(600);
}

// ---------------------------------------------------------------- 5. transitions voisines
console.log('\n— 5. Ouvrir une fiche, revenir, retour en arrière');
if (want(5)) {
  await go(p, '#/', () => document.querySelectorAll('#view .card .poster img').length > 3);
  const card = await center(p, '#view .card:nth-child(2) .poster img');
  await start(p, 'ouvrir');
  await tap(p, card[0], card[1]);
  await p.waitForTimeout(1100);
  const o = await stop(p);
  await p.waitForSelector('#view .item', { timeout: 10000 });
  await p.waitForTimeout(1000);
  check('ouvrir une fiche (l’affiche s’agrandit) : tout sur la carte graphique', notGpu(o).length === 0 && moves(o).length >= 2, JSON.stringify(notGpu(o)));
  await start(p, 'revenir');
  await p.evaluate(() => history.back());
  await p.waitForTimeout(1100);
  const back = await stop(p);
  check('revenir (l’affiche se range) : tout sur la carte graphique', notGpu(back).length === 0, JSON.stringify(notGpu(back)));
  check('… sans faire réapparaître en fondu les dizaines d’affiches déjà chargées', moves(back).length <= 8, `${moves(back).length} animations`);
  await p.waitForTimeout(800);
  // retour en arrière depuis une fiche ouverte par un lien (glissement de page)
  await go(p, `#/oeuvre/wikidata/${toAdd.source_id}`, () => !!document.querySelector('#view .item'));
  await start(p, 'retour');
  await p.evaluate(() => history.back());
  await p.waitForTimeout(1100);
  const ret = await stop(p);
  check('retour en arrière (la page glisse) : tout sur la carte graphique', notGpu(ret).length === 0, JSON.stringify(notGpu(ret)));
  check('… aucune animation qui redémarre dans la page qui s’en va', !ret.anims.some((a) => /^added-|draw|pop/.test(a.name || '')), JSON.stringify(ret.anims.map((a) => a.name).filter(Boolean)));
  check('aucun texte « null / undefined / NaN »', (await badText(p)).length === 0, JSON.stringify(await badText(p)));
  check('aucune erreur JavaScript', p.errors.length === 0, JSON.stringify(p.errors.slice(0, 3)));
}
await p.context().close();

// ---------------------------------------------------------------- 6. « Réduire les animations » du téléphone
console.log('\n— 6. Réglage « Réduire les animations » du téléphone');
if (want(6)) {
  const q = await open({ reduced: true });
  const extra = calm;
  await go(q, `#/oeuvre/wikidata/${extra.source_id}`, () => document.querySelectorAll('#view #ma-note .star').length === 5);
  const star = await center(q, '#view #ma-note .star:nth-child(5)', 0.8);
  await follow(q, '#view #ma-note .panel__title');
  await start(q, 'calme');
  await tap(q, star[0], star[1]);
  await q.waitForTimeout(1600);
  const r = await stop(q);
  const track = await followed(q);
  check('pas de glissement de blocs, d’affiche qui file ni de rebond d’étoile', !r.anims.some((a) => /rating__|added-fly|item__|star/.test(a.target) && /transform/.test(a.props.join()) && a.duration > 1), JSON.stringify(r.anims.map((a) => `${a.target}:${a.props}:${a.duration}`)));
  const drift = track.length ? Math.max(...track) - Math.min(...track) : 99;
  check('… et les étoiles restent quand même à leur place', drift <= 1, `écart ${drift} px`);
  check('… note enregistrée (5)', Number(await ratingOf(extra)) === 5);
  check('aucune erreur JavaScript', q.errors.length === 0, JSON.stringify(q.errors.slice(0, 3)));
  await q.context().close();
}

await b.close();
done();
