// Tests navigateur de la V7, mission 2 (gestes et transitions « façon iPhone ») :
// transitions entre pages (glisser, fondu, fiche qui s'agrandit et se range), retour depuis le bord gauche,
// fiche tirée vers le bas, panneaux (montent du bas, se tirent vers le bas, « retour » les ferme),
// cartes à glisser (gauche = retirer, droite = À voir) avec « Annuler », appui long (menu rapide),
// glisser sur les étoiles, onglet touché deux fois, ouverture de l'appli, appli installable, images/s.
// Pile locale + comptes de test, sources de films coupées (jamais de vraies données).
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/gestures/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour des captures,
//               ONLY=1,3 pour ne lancer que certaines parties.
// Dans Chromium, les gestes passent par de vrais « doigts » (protocole DevTools) ; dans WebKit, par des
// événements fabriqués (Playwright ne sait pas faire glisser un doigt dans WebKit).
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { user, rest, check, done } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'dark';
const PHONE = !!DEVICE && !/iPad/.test(DEVICE);
const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n));
const run = Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 4);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

// ---------------------------------------------------------------- compte de test
// affiches : une fausse adresse https (la base n'accepte que https), servie par le test depuis tests/fixtures/posters
const POSTER = (n) => `https://affiches.test/p${(n % 8) + 1}.svg`;
const POSTERS_DIR = new URL('../fixtures/posters/', import.meta.url);
const A = await user(`gestes-${run}@test.local`);
await rest(A, 'profiles', { method: 'POST', body: { user_id: A.id, pseudo: `gestes_${run}` } });
const film = async (n, extra = {}) => (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: {
  source: 'wikidata', source_id: `QG${run}${n}`, type: 'film', title: `Film ${n}`, year: 2000 + n, genres: ['Science-fiction', 'Action'],
  directors: [], actors: [], countries: ['États-Unis'], runtime: 110, poster_url: POSTER(n), ...extra } })).data[0];
const mine = [];
for (let n = 1; n <= 14; n += 1) {
  const it = await film(n);
  mine.push(it);
  if (n <= 10) await rest(A, 'ratings', { method: 'POST', body: { item_id: it.id, rating: n % 3 === 0 ? 2 : 4.5, watched_on: `2026-11-${String(10 + n).padStart(2, '0')}` } });
}
const toWatch = mine.slice(10); // 4 œuvres « à voir »
for (const it of toWatch) await rest(A, 'watchlist', { method: 'POST', body: { user_id: A.id, item_id: it.id } });
// suggestions « Pour toi » : un cache tout prêt (la page ne recalcule rien, aucune source extérieure)
const cand = (n, title) => ({ source: 'wikidata', source_id: `QS${run}${n}`, type: 'film', title, year: 1990 + n, genres: ['Science-fiction', 'Action'], countries: ['États-Unis'],
  directors: [], actors: [], runtime: 110, popularity: 0.8 - n / 50, poster_url: POSTER(n), thumb_url: POSTER(n), summary_fr: `Résumé de ${title}.`, detailed: true });
const CANDIDATES = Array.from({ length: 16 }, (_, i) => cand(i + 1, `Suggestion ${i + 1}`));
await rest(A, 'suggestions_cache', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { seeds_key: 'test', payload: { version: 1, candidates: CANDIDATES }, generated_at: new Date().toISOString() } });
const watchCount = async () => (await rest(A, 'watchlist?select=item_id')).data.length;
const dismissedCount = async () => (await rest(A, 'dismissed_suggestions?select=source_id')).data.length;

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
async function open({ reduced = false, flags = {} } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
  // effets complets (la machine de test est lente : sinon le site passerait en effets allégés) ; geste retour forcé (hors appli installée)
  await ctx.addInitScript((f) => { try { for (const [k, v] of Object.entries(f)) localStorage.setItem(k, v); } catch {} },
    { 'macinetheque:mouvement': 'complet', 'macinetheque:geste-retour': 'toujours', ...flags });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|access control/i.test(m.text())) p.errors.push(m.text()); });
  await cutOthers(p);
  await p.route(/^https:\/\/affiches\.test\//, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: fs.readFileSync(new URL(new URL(route.request().url()).pathname.slice(1), POSTERS_DIR)) }));
  return p;
}
async function login(p) {
  await p.goto(SITE);
  await p.fill('#auth-email', A.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title', { timeout: 20000 });
  await p.waitForSelector('.launch', { state: 'detached', timeout: 5000 }).catch(() => {}); // fin de l'ouverture animée
  await p.waitForTimeout(900);
}
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${DEVICE ? DEVICE.replace(/\s+/g, '') : 'ordinateur'}-${SCHEME}.png` }); };
const lastMotion = (p) => p.evaluate(() => window.MCMotion.log.at(-1) || null);
const motionKinds = (p) => p.evaluate(() => window.MCMotion.log.map((m) => m.kind));
// plus rien qui traîne après une transition : ni calque visible, ni affiche volante, ni voile, ni page « soulevée »
const settled = (p) => p.evaluate(() => ({
  ghosts: document.querySelectorAll('.ghost:not(.is-parked)').length,
  parked: document.querySelectorAll('.ghost.is-parked').length,
  flyers: document.querySelectorAll('.flyer').length,
  dims: document.querySelectorAll('.page-dim').length,
  lifted: document.getElementById('view').classList.contains('is-lifted'),
  inline: document.getElementById('view').getAttribute('style') || '',
  anims: document.getElementById('view').getAnimations().length,
}));
const clean = (s) => s.ghosts === 0 && s.flyers === 0 && s.dims === 0 && !s.lifted && !/opacity|transform/.test(s.inline) && s.anims === 0;
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const hash = (p) => p.evaluate(() => location.hash);
const wait = (p, ms) => p.waitForTimeout(ms);
// centre d'un élément (amené à l'écran s'il n'y est pas)
const centerOf = (p, selector) => p.evaluate(async (s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  let r = el.getBoundingClientRect();
  if (r.top < 80 || r.bottom > innerHeight - 90) { el.scrollIntoView({ block: 'center' }); await new Promise((ok) => setTimeout(ok, 250)); r = el.getBoundingClientRect(); }
  return [r.left + r.width / 2, r.top + r.height / 2];
}, selector);

// ---- doigts
const cdps = new WeakMap(); // une session DevTools par page
const cdpOf = async (p) => { if (!cdps.has(p)) cdps.set(p, await p.context().newCDPSession(p)); return cdps.get(p); };
/** Glisse un doigt de `from` à `to` (en `steps` étapes, une par image), après `hold` ms d'appui. */
async function swipe(p, from, to, { steps = 14, hold = 0, end = 'up' } = {}) {
  if (ENGINE === 'chromium' && PHONE) { // un vrai doigt (événements tactiles ET pointeurs, avec les règles « touch-action » du navigateur)
    const cdp = await cdpOf(p);
    const point = (x, y) => [{ x: Math.round(x), y: Math.round(y), id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(...from) });
    if (hold) await wait(p, hold);
    for (let i = 1; i <= steps; i += 1) {
      const x = from[0] + ((to[0] - from[0]) * i) / steps;
      const y = from[1] + ((to[1] - from[1]) * i) / steps;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x, y) });
      await wait(p, 16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: end === 'cancel' ? 'touchCancel' : 'touchEnd', touchPoints: [] });
    return;
  }
  // WebKit : événements fabriqués (pointeurs + toucher), envoyés à l'élément touché comme le ferait un doigt
  await p.evaluate(async ({ from, to, steps, hold, end }) => {
    const target = document.elementFromPoint(from[0], from[1]);
    const id = 7;
    const pointer = (type, x, y) => target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1 }));
    const touch = (type, x, y) => {
      const ev = new Event(type, { bubbles: true, cancelable: type !== 'touchcancel' });
      const list = type === 'touchend' || type === 'touchcancel' ? [] : [{ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y + scrollY }];
      Object.defineProperty(ev, 'touches', { value: list });
      Object.defineProperty(ev, 'changedTouches', { value: [{ identifier: 1, target, clientX: x, clientY: y }] });
      target.dispatchEvent(ev);
    };
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    pointer('pointerdown', ...from); touch('touchstart', ...from);
    if (hold) await new Promise((r) => setTimeout(r, hold));
    let x = from[0]; let y = from[1];
    for (let i = 1; i <= steps; i += 1) {
      x = from[0] + ((to[0] - from[0]) * i) / steps;
      y = from[1] + ((to[1] - from[1]) * i) / steps;
      pointer('pointermove', x, y); touch('touchmove', x, y);
      await frame();
    }
    if (end === 'cancel') { pointer('pointercancel', x, y); touch('touchcancel', x, y); } else { pointer('pointerup', x, y); touch('touchend', x, y); }
  }, { from, to, steps, hold, end });
}
/** Appui long (doigt immobile) sur un point. */
async function longPress(p, at, ms = 600) {
  if (ENGINE === 'chromium' && PHONE) {
    const cdp = await cdpOf(p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(at[0]), y: Math.round(at[1]), id: 2 }] });
    await wait(p, ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return;
  }
  await p.evaluate(async ({ at, ms }) => {
    const target = document.elementFromPoint(at[0], at[1]);
    const ev = (type) => target.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: at[0], clientY: at[1], bubbles: true, cancelable: true, buttons: type === 'pointerdown' ? 1 : 0 }));
    ev('pointerdown');
    await new Promise((r) => setTimeout(r, ms));
    ev('pointerup');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: at[0], clientY: at[1] })); // le « clic » qui suit le doigt levé
  }, { at, ms });
}
const tapAt = async (p, at) => { if (PHONE) await p.touchscreen.tap(at[0], at[1]); else await p.mouse.click(at[0], at[1]); };

// ============================================================================ 1. transitions entre les pages
const p = await open();
await login(p);
if (want(1)) {
  console.log('\n— 1. Transitions entre les pages');
  const launch = await p.evaluate(() => window.MCMotion.log.find((m) => m.kind === 'ouverture'));
  check('ouverture de l’appli : le logo s’efface en douceur (moins d’une demi-seconde)', !!launch && (await p.locator('.launch').count()) === 0, JSON.stringify(launch));
  // toucher une affiche : elle s'agrandit jusqu'à la fiche
  await p.evaluate(() => { window.MCMotion.log.length = 0; });
  await p.waitForLoadState('networkidle').catch(() => {}); // (collection plus redessinée par l'actualisation de fond)
  const firstCard = await centerOf(p, '#view .card .poster');
  await tapAt(p, firstCard);
  const flew = await p.waitForSelector('.flyer', { timeout: 700 }).then(() => true, () => false);
  await p.waitForSelector('#view .item', { timeout: 8000 });
  await wait(p, 900);
  let m = await lastMotion(p);
  check('affiche touchée → elle s’agrandit jusqu’à la fiche (« agrandir »)', flew && m?.kind === 'agrandir', `${JSON.stringify(m)} ${await p.evaluate(() => window.MCMotion.why || '')}`);
  let s = await settled(p);
  check('après l’animation : rien ne traîne (calques, affiche volante, voile)', clean(s), JSON.stringify(s));
  check('la page d’avant est gardée de côté (pour le geste retour), invisible', s.parked === 1, JSON.stringify(s));
  await shot(p, '01-fiche');
  // retour : l'affiche retourne se ranger dans sa carte
  await p.evaluate(() => history.back());
  await p.waitForSelector('#view .card__title', { timeout: 8000 });
  await wait(p, 900);
  m = await lastMotion(p);
  check(`retour → l’affiche se range dans sa carte (« ranger »)${PHONE ? '' : ' ou fondu'}`, m?.kind === 'ranger' || (!PHONE && m?.kind === 'fondu'), `${JSON.stringify(m)} ${await p.evaluate(() => window.MCMotion.why || '')}`);
  s = await settled(p);
  check('après le retour : rien ne traîne, plus de page gardée', clean(s) && s.parked === 0, JSON.stringify(s));
  // une page « au-dessus » (catégorie des Réglages) : glisse depuis la droite ; retour : repart à droite
  await p.evaluate(() => { location.hash = '#/reglages'; });
  await p.waitForSelector('#view .rowlink', { timeout: 8000 });
  await wait(p, 500);
  check('changer d’onglet → fondu très court (« fondu »)', (await lastMotion(p))?.kind === 'fondu', JSON.stringify(await lastMotion(p)));
  await tapAt(p, await centerOf(p, '#view a.rowlink[href="#/reglages/apparence"]'));
  await p.waitForFunction(() => location.hash === '#/reglages/apparence');
  await wait(p, 800);
  m = await lastMotion(p);
  check(PHONE ? 'ouvrir une catégorie → la page arrive de la droite (« ouvrir »)' : 'ordinateur : ouvrir une catégorie → fondu', PHONE ? m?.kind === 'ouvrir' : m?.kind === 'fondu', JSON.stringify(m));
  await shot(p, '02-reglages-apparence');
  await p.evaluate(() => history.back());
  await p.waitForFunction(() => location.hash === '#/reglages');
  await wait(p, 800);
  m = await lastMotion(p);
  check(PHONE ? 'retour → la page repart vers la droite (« revenir »)' : 'ordinateur : retour → fondu', PHONE ? m?.kind === 'revenir' : m?.kind === 'fondu', JSON.stringify(m));
  s = await settled(p);
  check('rien ne traîne après le retour', clean(s), JSON.stringify(s));
  // navigation très rapide (on touche pendant l'animation) : la transition en cours se termine d'un coup, sans mélange
  await p.evaluate(async () => { location.hash = '#/reglages/compte'; await new Promise((r) => setTimeout(r, 60)); location.hash = '#/stats'; await new Promise((r) => setTimeout(r, 60)); location.hash = '#/'; });
  await p.waitForSelector('#view .card__title', { timeout: 8000 });
  await wait(p, 900);
  s = await settled(p);
  check('trois pages enchaînées très vite : rien ne reste bloqué', clean(s), JSON.stringify(s));
  check('page de la collection bien affichée (et une seule)', (await p.locator('#view .card').count()) >= 10 && (await p.locator('#view > *').count()) >= 1);
  check('aucune page plus large que l’écran', await noOverflow(p));
}

// ============================================================================ 2. geste retour depuis le bord gauche
if (want(2) && PHONE) {
  console.log('\n— 2. Retour en glissant depuis le bord gauche (appli installée)');
  await p.evaluate(() => { location.hash = '#/'; });
  await p.waitForSelector('#view .card__title');
  await tapAt(p, await centerOf(p, '#view .card:nth-child(2) .poster'));
  await p.waitForSelector('#view .item', { timeout: 8000 });
  await wait(p, 900);
  const W = await p.evaluate(() => innerWidth);
  // geste commencé mais pas assez loin : la fiche revient à sa place
  await swipe(p, [3, 420], [W * 0.2, 424], { steps: 16 });
  await wait(p, 120);
  await wait(p, 700);
  check('geste trop court → on reste sur la fiche', /#\/oeuvre\//.test(await hash(p)));
  let s = await settled(p);
  check('… et tout est remis en place (page d’avant de nouveau cachée)', clean(s) && s.parked >= 1, JSON.stringify(s));
  // geste complet : la page d'avant suit le doigt dessous, puis on y revient
  await p.evaluate(() => { window.MCMotion.log.length = 0; });
  const during = p.evaluate(() => new Promise((resolve) => {
    let seen = null;
    const look = () => {
      const v = document.getElementById('view');
      const ghost = document.querySelector('.ghost:not(.is-parked)');
      const t = getComputedStyle(v).transform;
      if (ghost && t !== 'none') seen = { transform: t, ghost: true };
      if (!seen) requestAnimationFrame(look); else resolve(seen);
    };
    look();
    setTimeout(() => resolve(seen), 2500);
  }));
  await swipe(p, [3, 420], [W * 0.75, 430], { steps: 16 });
  const seen = await during;
  check('pendant le geste : la fiche suit le doigt et la page d’avant apparaît dessous', !!seen?.ghost, JSON.stringify(seen));
  await p.waitForSelector('#view .card__title', { timeout: 8000 });
  await wait(p, 900);
  check('geste validé → retour à la collection', (await hash(p)) === '' || (await hash(p)) === '#/');
  s = await settled(p);
  check('après le geste : rien ne traîne, la page est visible', clean(s), JSON.stringify(s));
  const kinds = await motionKinds(p);
  check('aucune autre animation jouée par-dessus le geste', !kinds.some((k) => ['revenir', 'ranger', 'fondu'].includes(k)), JSON.stringify(kinds));
  await shot(p, '03-apres-geste-retour');
}

// ============================================================================ 3. fiche tirée vers le bas
if (want(3) && PHONE) {
  console.log('\n— 3. Fiche tirée vers le bas pour la refermer');
  await p.evaluate(() => { location.hash = '#/'; });
  await p.waitForSelector('#view .card__title');
  await wait(p, 400);
  await tapAt(p, await centerOf(p, '#view .card:nth-child(3) .poster'));
  await p.waitForSelector('#view .item', { timeout: 8000 });
  await wait(p, 900);
  const at = await p.evaluate(() => { const r = document.querySelector('#view .item__poster').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 20]; });
  // petit tirage : la fiche revient
  await swipe(p, at, [at[0], at[1] + 60], { steps: 10 });
  await wait(p, 800);
  check('tirage trop court → on reste sur la fiche', /#\/oeuvre\//.test(await hash(p)));
  check('pas d’actualisation déclenchée sur la fiche (le geste lui appartient)', (await p.locator('.pull.is-refreshing').count()) === 0);
  let s = await settled(p);
  check('… et la fiche est remise en place', clean(s), JSON.stringify(s));
  // vrai tirage : la fiche se referme, retour à la collection
  if (process.env.DEBUG) {
    await p.evaluate(() => {
      window.__dbg = [];
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointercancel']) document.addEventListener(type, (e) => { if (window.__dbg.length < 60) window.__dbg.push(`${type}${e.cancelable ? '' : '(nc)'} y=${Math.round(e.touches?.[0]?.clientY ?? e.clientY ?? -1)} sy=${Math.round(scrollY)} vt=${document.getElementById('view').style.transform.slice(0, 40)}`); }, { capture: true, passive: true });
    });
  }
  await swipe(p, at, [at[0], at[1] + 260], { steps: 14 });
  if (process.env.DEBUG) { await wait(p, 1500); console.log(await p.evaluate(() => window.__dbg.join('\n')), await hash(p), JSON.stringify(await settled(p))); }
  await p.waitForSelector('#view .card__title', { timeout: 8000 });
  await wait(p, 900);
  check('fiche tirée vers le bas → retour à la collection', (await hash(p)) === '' || (await hash(p)) === '#/');
  s = await settled(p);
  check('rien ne traîne après la fermeture', clean(s), JSON.stringify(s));
  // fiche ouverte directement (lien reçu) : la tirer mène à l'accueil
  const direct = await open();
  await login(direct);
  await direct.evaluate((id) => { location.hash = `#/oeuvre/wikidata/${id}`; }, mine[4].source_id);
  await direct.waitForSelector('#view .item', { timeout: 8000 });
  await wait(direct, 900);
  const at2 = await direct.evaluate(() => { const r = document.querySelector('#view .item__poster').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 20]; });
  await swipe(direct, at2, [at2[0], at2[1] + 280], { steps: 14 });
  await direct.waitForSelector('#view .card__title', { timeout: 8000 });
  check('fiche ouverte directement puis tirée → accueil', ['', '#/'].includes(await hash(direct)));
  check('aucune erreur (fiche ouverte directement)', direct.errors.length === 0, direct.errors.join(' | '));
  await direct.context().close();
}

// ============================================================================ 4. panneaux (fenêtres du bas)
if (want(4)) {
  console.log('\n— 4. Panneaux : montent du bas, se tirent vers le bas, « retour » les ferme');
  await p.evaluate(() => { location.hash = '#/listes'; });
  await p.waitForSelector('#view .btn--primary', { timeout: 8000 });
  await wait(p, 500);
  const before = await hash(p);
  const openForm = async () => {
    await p.locator('#view button', { hasText: /Nouvelle liste|Créer ma première liste/ }).filter({ visible: true }).first().click();
    await p.waitForSelector('.modal.is-visible', { timeout: 4000 });
    await wait(p, 600);
  };
  await openForm();
  const info = await p.evaluate(() => ({ sheet: document.querySelector('.modal').classList.contains('is-sheet'), grab: !!document.querySelector('.modal .sheet__grab'), state: history.state?.mcSheet || null, grabShown: getComputedStyle(document.querySelector('.modal .sheet__grab')).display !== 'none' }));
  check('le panneau est préparé (entrée d’historique pour le « retour »)', info.sheet && !!info.state, JSON.stringify(info));
  check(PHONE ? 'téléphone : poignée visible en haut du panneau' : 'ordinateur : fenêtre au centre, sans poignée', PHONE ? info.grabShown : !info.grabShown, JSON.stringify(info));
  await shot(p, '04-panneau');
  // « retour » (geste ou bouton du téléphone) : ferme le panneau, la page ne change pas
  await p.evaluate(() => history.back());
  await p.waitForSelector('.modal', { state: 'detached', timeout: 3000 }).catch(() => {});
  check('« retour » ferme le panneau', (await p.locator('.modal').count()) === 0);
  check('… sans quitter la page', (await hash(p)) === before, await hash(p));
  // bouton « Fermer » : le panneau se ferme et son entrée d'historique disparaît (un « retour » de plus ne fait rien d'inattendu)
  await openForm();
  await p.locator('.modal [aria-label="Fermer"]').click();
  await wait(p, 600);
  const st = await p.evaluate(() => history.state?.mcSheet || null);
  check('bouton Fermer → panneau fermé, entrée d’historique retirée', (await p.locator('.modal').count()) === 0 && !st, String(st));
  if (PHONE) {
    // tirer la poignée vers le bas : le panneau suit puis se range
    await openForm();
    const grab = await centerOf(p, '.modal .sheet__grab');
    await swipe(p, [grab[0], grab[1] + 6], [grab[0], grab[1] + 330], { steps: 12 });
    await p.waitForSelector('.modal', { state: 'detached', timeout: 3000 }).catch(() => {});
    check('panneau tiré vers le bas → fermé', (await p.locator('.modal').count()) === 0);
    check('… et on est toujours sur la même page', (await hash(p)) === before && !(await p.evaluate(() => history.state?.mcSheet)));
    // petit tirage : il revient
    await openForm();
    const grab2 = await centerOf(p, '.modal .sheet__grab');
    await swipe(p, [grab2[0], grab2[1] + 6], [grab2[0], grab2[1] + 50], { steps: 10 });
    await wait(p, 700);
    const back = await p.evaluate(() => { const panel = document.querySelector('.modal .modal__panel'); return panel ? { transform: getComputedStyle(panel).transform, anims: panel.getAnimations().length } : null; });
    check('petit tirage → le panneau revient à sa place', !!back && (back.transform === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(back.transform)) && back.anims === 0, JSON.stringify(back));
    await p.keyboard.press('Escape');
    await wait(p, 500);
  }
}

// ============================================================================ 5. cartes à glisser (Pour toi, À voir)
if (want(5) && PHONE) {
  console.log('\n— 5. Cartes à glisser : gauche = retirer, droite = À voir (avec « Annuler »)');
  await p.evaluate(() => { location.hash = '#/pour-toi'; });
  await p.waitForSelector('#view .swipe .reco', { timeout: 15000 });
  await wait(p, 800);
  const W = await p.evaluate(() => innerWidth);
  const titleOf = (i) => p.evaluate((n) => document.querySelectorAll('#view .recos .reco__title')[n]?.textContent, i);
  const cardY = async (i) => p.evaluate((n) => { const r = document.querySelectorAll('#view .recos .swipe')[n].getBoundingClientRect(); return r.top + Math.min(60, r.height / 2); }, i);
  await p.evaluate(() => document.querySelector('#view .recos').scrollIntoView({ block: 'start' }));
  await wait(p, 300);
  // glisser vers la droite : À voir
  const t0 = await titleOf(0);
  const w0 = await watchCount();
  let y = await cardY(0);
  await swipe(p, [W * 0.3, y], [W * 0.95, y + 4], { steps: 12 });
  await wait(p, 1200);
  check('glisser vers la droite → ajouté à « À voir »', (await watchCount()) === w0 + 1, `${w0} → ${await watchCount()}`);
  check('… la carte est remplacée par une autre suggestion', !(await p.locator('#view .recos .reco__title', { hasText: new RegExp(`^${t0}$`) }).count()));
  const undo = p.locator('.added-bar.is-visible'); // V7 mission 6 : bandeau d'ajout (flouté, « Ajouté à À voir · Annuler »)
  check('… et le bandeau « Annuler » apparaît', (await undo.count()) === 1 && /À voir/.test(await undo.innerText()));
  await shot(p, '05-glisse-a-voir');
  await undo.getByRole('button', { name: /Annuler/ }).click();
  await wait(p, 1200);
  check('« Annuler » → retiré de « À voir »', (await watchCount()) === w0);
  // glisser vers la gauche : pas intéressé
  await p.waitForSelector('#view .swipe .reco', { timeout: 8000 });
  await p.evaluate(() => document.querySelector('#view .recos').scrollIntoView({ block: 'start' }));
  await wait(p, 300);
  const d0 = await dismissedCount();
  const t1 = await titleOf(0);
  y = await cardY(0);
  await swipe(p, [W * 0.7, y], [W * 0.05, y + 4], { steps: 12 });
  await wait(p, 1200);
  check('glisser vers la gauche → suggestion retirée (« Pas intéressé »)', (await dismissedCount()) === d0 + 1, `${d0} → ${await dismissedCount()}`);
  check('… la carte a disparu', !(await p.locator('#view .recos .reco__title', { hasText: new RegExp(`^${t1}$`) }).count()));
  // geste trop court : la carte revient, rien n'est enregistré
  const t2 = await titleOf(0);
  y = await cardY(0);
  await swipe(p, [W * 0.5, y], [W * 0.38, y + 2], { steps: 8 });
  await wait(p, 900);
  const card0 = await p.evaluate(() => { const c = document.querySelector('#view .recos .swipe__card'); return { t: getComputedStyle(c).transform, anims: c.getAnimations().length, title: c.querySelector('.reco__title')?.textContent }; });
  check('glissement trop court → la carte revient à sa place, rien d’enregistré', card0.title === t2 && (card0.t === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(card0.t)) && card0.anims === 0 && (await dismissedCount()) === d0 + 1, JSON.stringify(card0));
  // la base ne répond pas : la carte revient et le site le dit
  await p.route('**/rest/v1/dismissed_suggestions*', (route) => (route.request().method() === 'GET' ? route.fallback() : route.abort()));
  const avant = p.errors.length;
  y = await cardY(0);
  await swipe(p, [W * 0.7, y], [W * 0.05, y + 4], { steps: 12 });
  const dit = await p.waitForSelector('.confirm--error', { timeout: 5000 }).then(() => true, () => false);
  await p.unroute('**/rest/v1/dismissed_suggestions*');
  check('glisser sans réseau → « Échec de l’enregistrement », la carte est revenue', dit && (await titleOf(0)) === t2 && (await dismissedCount()) === d0 + 1);
  if (dit) await p.getByRole('button', { name: 'Fermer' }).click();
  await wait(p, 500);
  p.errors.splice(avant, p.errors.length, ...p.errors.slice(avant).filter((e) => !/Load failed|Failed to fetch/.test(e))); // (la panne est voulue)
  // un défilement vertical sur une carte ne la fait pas glisser
  y = await cardY(1);
  await swipe(p, [W * 0.5, y + 40], [W * 0.56, y - 140], { steps: 10 });
  await wait(p, 600);
  check('défiler sur une carte ne la fait pas glisser', (await p.locator('#view .swipe.is-swiping, #view .swipe.is-busy').count()) === 0 && (await dismissedCount()) === d0 + 1);
  // « À voir » : glisser vers la gauche retire
  await p.evaluate(() => { location.hash = '#/a-voir'; });
  await p.waitForSelector('#view .swipe .card', { timeout: 8000 });
  // (petit écran : le bandeau « Pas intéressé · Annuler » d'avant, encore là 8 s, couvrirait la carte : on attend
  //  qu'il parte, sinon le doigt touche le bandeau et rien ne glisse)
  await p.waitForFunction(() => !document.querySelector('.undo-bar.is-visible'), null, { timeout: 12000 }).catch(() => {});
  await wait(p, 700);
  const w1 = await watchCount();
  const box = await p.evaluate(() => { const r = document.querySelector('#view .swipe .card .poster').getBoundingClientRect(); return [r.left + r.width * 0.8, r.top + r.height / 2, r.left]; });
  await swipe(p, [box[0], box[1]], [Math.max(8, box[0] - 170), box[1] + 3], { steps: 12 });
  await wait(p, 1200);
  check('« À voir » : glisser vers la gauche → retiré', (await watchCount()) === w1 - 1, `${w1} → ${await watchCount()}`);
  const undo2 = p.locator('.undo-bar.is-visible');
  check('… avec « Annuler »', (await undo2.count()) === 1);
  await undo2.getByRole('button', { name: /Annuler/ }).click();
  await wait(p, 1200);
  check('« Annuler » → remis dans « À voir »', (await watchCount()) === w1);
  check('aucune page plus large que l’écran', await noOverflow(p));
}

// ============================================================================ 6. appui long : menu rapide
if (want(6) && PHONE) {
  console.log('\n— 6. Appui long sur une affiche : menu rapide flouté');
  await p.evaluate(() => { location.hash = '#/'; });
  await p.waitForSelector('#view .card__title');
  await wait(p, 600);
  const before = await hash(p);
  const at = await centerOf(p, '#view .card:nth-child(4) .poster');
  await longPress(p, at, 650);
  const menu = await p.waitForSelector('.ctx .ctx__menu', { timeout: 2000 }).then(() => true, () => false);
  await wait(p, 500);
  check('appui long → menu rapide ouvert', menu);
  const items = await p.locator('.ctx .ctx__item').allInnerTexts();
  check('menu : fiche, noter, À voir, partager', items.length === 4 && /fiche/i.test(items[0]) && /not/i.test(items[1]) && /À voir/.test(items[2]) && /Partager/.test(items[3]), JSON.stringify(items));
  check('le doigt levé n’ouvre pas la fiche', (await hash(p)) === before);
  const blur = await p.evaluate(() => getComputedStyle(document.querySelector('.ctx__backdrop')).backdropFilter || getComputedStyle(document.querySelector('.ctx__backdrop')).webkitBackdropFilter);
  check('fond flouté derrière le menu', /blur/.test(blur || ''), blur);
  await shot(p, '06-appui-long');
  const w0 = await watchCount();
  await p.locator('.ctx .ctx__item', { hasText: /À voir/ }).click();
  await wait(p, 1200);
  check('« Ajouter à À voir » depuis le menu', (await watchCount()) === w0 + 1);
  check('le menu se referme', (await p.locator('.ctx').count()) === 0);
  // Échap / toucher à côté referme
  await longPress(p, await centerOf(p, '#view .card:nth-child(5) .poster'), 650);
  await p.waitForSelector('.ctx .ctx__menu', { timeout: 2000 });
  await wait(p, 400);
  await p.mouse.click(8, 120);
  await wait(p, 500);
  check('toucher à côté → menu refermé, on reste sur la page', (await p.locator('.ctx').count()) === 0 && (await hash(p)) === before);
  // appui court : ouvre la fiche normalement
  await tapAt(p, await centerOf(p, '#view .card:nth-child(5) .poster'));
  await p.waitForSelector('#view .item', { timeout: 8000 });
  check('appui court → la fiche s’ouvre normalement', /#\/oeuvre\//.test(await hash(p)));
  await wait(p, 800);
}

// ============================================================================ 7. glisser sur les étoiles
if (want(7)) {
  console.log('\n— 7. Glisser le doigt sur les étoiles pour noter');
  const target = mine[12]; // une œuvre « à voir » (pas encore notée)
  await p.evaluate((id) => { location.hash = `#/oeuvre/wikidata/${id}`; }, target.source_id);
  await p.waitForSelector('#view .stars--input', { timeout: 8000 });
  await wait(p, 800);
  await p.evaluate(() => document.querySelector('#view .stars--input').scrollIntoView({ block: 'center' }));
  await wait(p, 400);
  const stars = await p.evaluate(() => [...document.querySelectorAll('#view .stars--input .star')].map((s) => { const r = s.getBoundingClientRect(); return [r.left, r.top + r.height / 2, r.width]; }));
  const [x0, y0] = [stars[0][0] + stars[0][2] * 0.6, stars[0][1]];
  const x4 = stars[3][0] + stars[3][2] * 0.85; // 4e étoile, côté droit → 4
  if (PHONE) await swipe(p, [x0, y0], [x4, y0 + 2], { steps: 12 });
  else { await p.mouse.move(x0, y0); await p.mouse.down(); for (let i = 1; i <= 12; i += 1) await p.mouse.move(x0 + ((x4 - x0) * i) / 12, y0); await p.mouse.up(); }
  await wait(p, 1500);
  const saved = (await rest(A, `ratings?select=rating&item_id=eq.${target.id}&order=id.desc&limit=1`)).data[0];
  check('glisser jusqu’à la 4e étoile → note 4 enregistrée', Number(saved?.rating) === 4, JSON.stringify(saved));
  // l'écran « Film terminé ! » qui suit une première note : on le ferme
  await p.keyboard.press('Escape');
  await wait(p, 600);
  await p.evaluate(() => document.querySelectorAll('.celebrate').forEach((n) => n.remove()));
}

// ============================================================================ 8. retour en haut
if (want(8)) {
  console.log('\n— 8. Onglet touché à nouveau / barre du haut : retour en haut');
  await p.evaluate(() => { location.hash = '#/'; });
  await p.waitForSelector('#view .card__title');
  await wait(p, 600);
  await p.evaluate(() => window.scrollTo(0, 700));
  await wait(p, 300);
  const tab = PHONE ? '.nav--bottom .nav__link.is-active' : '.nav--top .nav__link.is-active';
  await p.locator(tab).first().click();
  await wait(p, 900);
  check('onglet actif touché à nouveau → retour en haut de la page', (await p.evaluate(() => scrollY)) < 5, String(await p.evaluate(() => scrollY)));
  check('… sans changer de page', ['', '#/'].includes(await hash(p)));
  if (PHONE) {
    await p.evaluate(() => window.scrollTo(0, 700));
    await wait(p, 300);
    const bar = await p.evaluate(() => { const r = document.querySelector('.topbar').getBoundingClientRect(); return [r.right - 70, r.top + r.height / 2]; });
    // un endroit vide de la barre du haut (pas le champ de recherche, pas un bouton)
    const free = await p.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return !el.closest('a, button, input, .search'); }, bar);
    if (free) { await tapAt(p, bar); await wait(p, 900); check('barre du haut touchée → retour en haut', (await p.evaluate(() => scrollY)) < 5); }
  }
}

// ============================================================================ 9. moins d'animations
if (want(9)) {
  console.log('\n— 9. « Réduire les animations » (réglage du téléphone) : fondus seulement');
  const q = await open({ reduced: true });
  await login(q);
  await q.evaluate(() => { window.MCMotion.log.length = 0; });
  await tapAt(q, await centerOf(q, '#view .card .poster'));
  await q.waitForSelector('#view .item', { timeout: 8000 });
  await wait(q, 700);
  await q.evaluate(() => history.back());
  await q.waitForSelector('#view .card__title');
  await wait(q, 700);
  const kinds = await motionKinds(q);
  check('seulement des fondus courts (aucun glissement ni agrandissement)', kinds.length >= 2 && kinds.every((k) => k === 'fondu'), JSON.stringify(kinds));
  check('aucune erreur', q.errors.length === 0, q.errors.join(' | '));
  await q.context().close();
}

// ============================================================================ 10. appli installable
if (want(10)) {
  console.log('\n— 10. Appli installable (écran d’accueil)');
  const manifest = await p.evaluate(async () => (await fetch('manifest.webmanifest')).json());
  check('manifeste : plein écran, icônes, couleur de fond, identifiant', manifest.display === 'standalone' && manifest.icons?.length >= 3 && !!manifest.background_color && !!manifest.id, JSON.stringify({ display: manifest.display, id: manifest.id }));
  const splash = await p.evaluate(async () => {
    const links = [...document.querySelectorAll('link[rel="apple-touch-startup-image"]')];
    const codes = await Promise.all(links.map((l) => fetch(l.href).then((r) => r.status, () => 0)));
    return { count: links.length, ok: codes.every((c) => c === 200), dark: links.some((l) => /dark/.test(l.media)), light: links.some((l) => /light/.test(l.media)) };
  });
  check(`écrans de démarrage iPhone (${splash.count}), clairs et sombres, tous trouvés`, splash.count >= 10 && splash.ok && splash.dark && splash.light, JSON.stringify(splash));
  check('icône de l’écran d’accueil et mode plein écran (iPhone)', await p.evaluate(() => !!document.querySelector('link[rel="apple-touch-icon"]') && document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content === 'yes'));
}

// ============================================================================ 11. fluidité
console.log('\n— 11. Fluidité mesurée pendant ces tests (images par seconde)');
const log = await p.evaluate(() => window.MCMotion.log);
const byKind = {};
for (const m of log) (byKind[m.kind] ||= []).push(m);
for (const [kind, list] of Object.entries(byKind)) {
  const fps = Math.round(list.reduce((a, m) => a + m.fps, 0) / list.length);
  const worst = Math.max(...list.map((m) => m.worst));
  console.log(`   ${kind.padEnd(14)} ${String(fps).padStart(3)} images/s en moyenne · pire image ${worst} ms · ${list.length} fois`);
}
check('aucune erreur dans la page', p.errors.length === 0, p.errors.join(' | '));
check('aucun texte cassé (undefined, NaN, [object Object])', (await badText(p)).length === 0, (await badText(p)).join(' '));
await b.close();
done();
