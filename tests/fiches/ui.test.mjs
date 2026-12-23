// V8 mission 3 : bande-annonce sur la fiche, feuille d'une suggestion (Pour toi et Ce soir).
// Pile locale + comptes de test ; AUCUN appel à TMDB ni à YouTube (faux dans tests/tmdb/fake.mjs).
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/fiches/ui.test.mjs
//   Android / ordinateur      : ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour des captures.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';
import { installFake, cutOthers, WORLD } from '../tmdb/fake.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
const phone = !!DEVICE && /iPhone|Galaxy|Pixel/.test(DEVICE);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const qid = (id) => `Q${9100000 + id}`;
const QIDS = Object.fromEntries(WORLD.movies.map((m) => [m.id, qid(m.id)]));
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Science-fiction'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 110, credits_at: new Date().toISOString(), ...o } })).data[0];
const rate = (u, it, rating) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01' } });

// ---------------------------------------------------------------- les données
const A = await mk('fa'); const B = await mk('leo');
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: null } });
await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: null } }); // (sinon l'écran « choix à faire » couvre la page)
await rest(B, `profiles?user_id=eq.${B.id}`, { method: 'PATCH', body: { share_notes: true } });
const mineFilm = async (id, rating) => {
  const m = WORLD.movies.find((x) => x.id === id);
  const it = await item(A, { source_id: qid(id), title: m.title, year: Number(m.release_date.slice(0, 4)) });
  await rate(A, it, rating);
  return it;
};
for (const [id, note] of [[101, 5], [102, 5], [103, 4], [104, 4], [106, 2]]) await mineFilm(id, note);
for (let i = 0; i < 7; i += 1) { const it = await item(A, { source_id: `QF${i}${run}`, title: `Bouche-trou ${i}`, genres: ['Drame'] }); await rate(A, it, 3); }
const leoPick = await item(B, { source_id: qid(201), title: 'Paprika Test', year: 2006 }); await rate(B, leoPick, 4.5);

const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const counts = {};
const errors = [];
async function open(mode = 'ok') {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|Load failed|Failed to fetch|NetworkError/i.test(m.text())) errors.push(m.text()); });
  await cutOthers(p);
  await installFake(p, { mode, qids: QIDS, counts: mode === 'ok' ? counts : {} });
  return p;
}
const p = await open();
const SHOTS = process.env.SHOTS;
const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}-${SCHEME}.png` }); };
const go = async (hash, selector) => { await p.evaluate((x) => { location.hash = x; }, hash); if (selector) await p.waitForSelector(selector, { timeout: 30000 }); await p.waitForTimeout(600); };
const noOverflow = () => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const hashNow = () => p.evaluate(() => location.hash);
const visibleModals = () => p.locator('body > .modal.is-visible').count();
const settle = () => p.waitForTimeout(700);

await p.goto(SITE);
await p.fill('#auth-email', A.email);
await p.fill('#auth-password', 'motdepasse123');
await p.click('button[type=submit]');
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.waitForSelector('#view .card__title, #view .empty', { timeout: 20000 });

// ================================================================ 1. la fiche
console.log('— 1. bande-annonce sur la fiche');
await go(`#/oeuvre/wikidata/${qid(101)}`, '#view .item__trailer:visible');
const first = await p.evaluate(() => document.querySelector('.item__actions').firstElementChild.className);
check('« Bande-annonce » est le premier bouton, plein (noir et blanc)', /item__trailer/.test(first) && /btn--primary/.test(first), first);
check('son texte : « Bande-annonce »', (await p.locator('#view .item__trailer').innerText()).trim() === 'Bande-annonce');
if (phone) {
  const [bw, aw] = await p.evaluate(() => [document.querySelector('.item__trailer').offsetWidth, document.querySelector('.item__actions').offsetWidth]);
  check('sur téléphone : toute la largeur', bw >= aw - 2, `${bw}/${aw}`);
}
check('le lecteur YouTube n’est pas chargé avant le toucher', !counts.youtube && (await p.locator('iframe.trailer__frame').count()) === 0);
await p.locator('#view .item__actions').scrollIntoViewIfNeeded(); await p.evaluate(() => window.scrollBy(0, 260)); await settle();
await shot('1-fiche');
await p.locator('#view .item__trailer').click();
await p.waitForSelector('.modal--trailer.is-visible iframe.trailer__frame');
const src = await p.locator('iframe.trailer__frame').getAttribute('src');
check('lecteur sans cookie, bande-annonce FRANÇAISE (pas le « Clip »)', src.startsWith('https://www.youtube-nocookie.com/embed/frTrailer101?'), src);
check('pas de sous-titres forcés en français', !/cc_load_policy/.test(src));
check('« Version française. »', /Version française/.test(await p.locator('.trailer__note').innerText()));
await settle();
check('le lecteur est bien demandé (la règle de sécurité l’autorise)', counts.youtube >= 1, String(counts.youtube));
const box = await p.locator('.trailer__box').boundingBox();
check('vidéo au format 16/9, dans l’écran', box && Math.abs(box.width / box.height - 16 / 9) < 0.05 && box.width <= (await p.viewportSize()).width, JSON.stringify(box));
check('pas de débordement', await noOverflow());
await shot('2-bande-annonce');
await p.locator('.modal--trailer .icon-btn').click();
await p.waitForSelector('.modal--trailer', { state: 'detached' });
check('fermeture : plus de lecteur (le son s’arrête)', (await p.locator('iframe.trailer__frame').count()) === 0);
check('on est toujours sur la fiche', (await hashNow()).includes(qid(101)));

await go(`#/oeuvre/wikidata/${qid(102)}`, '#view .item__trailer:visible');
await p.locator('#view .item__trailer').click();
await p.waitForSelector('.modal--trailer.is-visible');
const vo = await p.locator('iframe.trailer__frame').getAttribute('src');
check('pas de français : version originale avec sous-titres français', vo.includes('/enTrailer102?') && /cc_load_policy=1/.test(vo), vo);
check('« Version originale. »', /Version originale/.test(await p.locator('.trailer__note').innerText()));
if (phone) {
  await p.goBack();
  await p.waitForSelector('.modal--trailer', { state: 'detached' });
  check('geste « retour » : ferme la vidéo sans quitter la fiche', (await hashNow()).includes(qid(102)));
} else {
  await p.keyboard.press('Escape');
  await p.waitForSelector('.modal--trailer', { state: 'detached' });
  check('Échap ferme la vidéo', true);
}

await go(`#/oeuvre/wikidata/${qid(103)}`, '#view .item__actions');
await p.waitForTimeout(2500);
check('aucune vidéo (seulement des coulisses) : aucun bouton', (await p.locator('#view .item__trailer:visible').count()) === 0);

// ================================================================ 2. Pour toi
console.log('— 2. la feuille d’une suggestion (Pour toi)');
await go('#/pour-toi', '#view .reco');
await p.waitForTimeout(2500);
const titleOf = async (locator) => (await locator.locator('.reco__title').innerText()).trim();
const openCard = async () => {
  const card = p.locator('#view .recos .reco').first();
  const title = await titleOf(card);
  await card.locator('.reco__title a').click();
  await p.waitForSelector('.modal--sugg.is-visible');
  return { card, title };
};
let { title } = await openCard();
check('toucher une suggestion ouvre la feuille (sans changer de page)', (await hashNow()) === '#/pour-toi', await hashNow());
await p.waitForSelector('.sugg__pitch p', { timeout: 20000 });
const pitch = await p.locator('.sugg__pitch').innerText();
check('résumé qui donne envie : 2 premières phrases, pas la 3e', /Première phrase de/.test(pitch) && /Deuxième phrase ici\./.test(pitch) && !/Troisième/.test(pitch), pitch);
check('« Pourquoi pour toi » avec une raison', /Pourquoi pour toi/.test(await p.locator('.sugg__why').innerText()) && (await p.locator('.sugg__why').innerText()).length > 30);
check('titre affiché', (await p.locator('.sugg .modal__title').innerText()).trim() === title);
await p.waitForSelector('.sugg__play:visible', { timeout: 20000 });
const acts = await p.locator('.sugg__acts button:visible').allInnerTexts();
check('boutons : Déjà vu, À voir, Bande-annonce', JSON.stringify(acts.map((t) => t.trim())) === '["Déjà vu","À voir","Bande-annonce"]', JSON.stringify(acts));
check('pas de texte cassé', (await badText(p)).length === 0, JSON.stringify(await badText(p)));
check('pas de débordement', await noOverflow());
await settle();
await shot('3-suggestion');

// bande-annonce par-dessus la feuille
const before = counts.youtube || 0;
await p.locator('.sugg__play').click();
await p.waitForSelector('.modal--trailer.is-visible');
check('bande-annonce par-dessus la feuille', (await visibleModals()) === 2);
await settle();
check('… lecteur demandé au toucher seulement', (counts.youtube || 0) > before);
if (phone) await p.goBack(); else await p.keyboard.press('Escape');
await p.waitForSelector('.modal--trailer', { state: 'detached' });
await settle();
check('on revient à la feuille (elle reste ouverte)', (await visibleModals()) === 1 && (await p.locator('.modal--sugg.is-visible').count()) === 1);
if (phone) await p.goBack(); else await p.keyboard.press('Escape');
await p.waitForSelector('.modal--sugg', { state: 'detached' });
await settle();
check('fermer la feuille : on reste sur « Pour toi »', (await hashNow()) === '#/pour-toi', await hashNow());

if (phone) {
  ({ title } = await openCard());
  await settle();
  const head = await p.locator('.sugg__meta').boundingBox();
  const x = head.x + 5; const y = head.y + 4; // (pas sur l’affiche : c’est un lien)
  await p.mouse.move(x, y); await p.mouse.down();
  for (let i = 1; i <= 10; i += 1) await p.mouse.move(x, y + i * 40);
  await p.mouse.up();
  await p.waitForSelector('.modal--sugg', { state: 'detached' }).catch(() => {});
  check('tirer la feuille vers le bas la ferme', (await p.locator('.modal--sugg').count()) === 0);
  await settle();
}

// la carte aussi (hors boutons), et les boutons de la carte ne l'ouvrent pas
const card1 = p.locator('#view .recos .reco').first();
await card1.locator('.reco__whybtn').click();
check('« Pourquoi ? » de la carte n’ouvre pas la feuille', (await p.locator('.modal--sugg').count()) === 0 && (await card1.locator('.reco__explain').isVisible()));
await card1.locator('.reco__summary').click();
await p.waitForSelector('.modal--sugg.is-visible');
check('toucher le reste de la carte ouvre la feuille', true);

// « Voir la fiche »
await p.locator('.sugg__more').click();
await p.waitForSelector('#view .item__title', { timeout: 20000 });
await settle();
check('« Voir la fiche » : la fiche s’ouvre, la feuille est partie', (await hashNow()).startsWith('#/oeuvre/') && (await p.locator('body > .modal').count()) === 0, await hashNow());
await p.goBack();
await p.waitForSelector('#view .reco', { timeout: 20000 });
await settle();
check('retour : on revient sur « Pour toi », sans feuille fantôme', (await hashNow()) === '#/pour-toi' && (await p.locator('body > .modal').count()) === 0, await hashNow());

// la rangée d'affiches
const tiles = p.locator('#view .reco-row .reco-tile');
if (await tiles.count()) {
  const name = (await tiles.first().locator('.reco-tile__title').innerText()).trim();
  await tiles.first().click();
  await p.waitForSelector('.modal--sugg.is-visible');
  check(`toucher une affiche d’une rangée ouvre aussi la feuille (${name})`, (await p.locator('.sugg .modal__title').innerText()).trim() === name && (await hashNow()) === '#/pour-toi');
  await p.locator('.modal--sugg .icon-btn').click();
  await p.waitForSelector('.modal--sugg', { state: 'detached' });
}

// « Léo lui a mis 4,5 » (Paprika est dans la liste ou dans une rangée)
const paprika = p.locator('#view .reco-row .reco-tile, #view .recos .reco__title a').filter({ hasText: 'Paprika Test' }).first();
if (await paprika.count()) {
  await paprika.scrollIntoViewIfNeeded();
  await paprika.click();
  await p.waitForSelector('.modal--sugg.is-visible');
  await p.waitForSelector('.sugg__why p:not([hidden]):has-text("lui a mis 4,5")', { timeout: 15000 }).catch(() => {});
  check('note d’un ami citée : « … lui a mis 4,5 »', /lui a mis 4,5/.test(await p.locator('.sugg__why').innerText()), await p.locator('.sugg__why').innerText());
  await shot('4-suggestion-ami');
  await p.locator('.modal--sugg .icon-btn').click();
  await p.waitForSelector('.modal--sugg', { state: 'detached' });
} else check('Paprika est proposé sur la page', false);

// « À voir » depuis la feuille
const { card, title: wanted } = await openCard();
const key = await card.getAttribute('data-key');
await p.locator('.sugg__acts button', { hasText: 'À voir' }).click();
await p.waitForSelector('.modal--sugg', { state: 'detached', timeout: 15000 });
await p.waitForTimeout(1500);
const listed = (await rest(A, 'watchlist?select=items(title)')).data.map((w) => w.items?.title);
check(`« À voir » : « ${wanted} » est dans la liste`, listed.includes(wanted), JSON.stringify(listed));
check('la carte quitte la liste', (await p.locator(`#view .recos .reco[data-key="${key}"]`).count()) === 0);

// « Déjà vu » depuis la feuille
const { card: card2, title: seenTitle } = await openCard();
const key2 = await card2.getAttribute('data-key');
await p.locator('.sugg__acts button', { hasText: 'Déjà vu' }).click();
await p.waitForFunction(() => document.querySelectorAll('body > .modal.is-visible').length === 2, null, { timeout: 10000 }).catch(() => {});
check('« Déjà vu » : la fenêtre de note s’ouvre par-dessus', (await visibleModals()) === 2);
await p.locator('.modal__panel .modal__foot .btn--primary').last().click();
await p.waitForSelector('.modal--sugg', { state: 'detached', timeout: 15000 });
await p.waitForTimeout(1500);
const rated = (await rest(A, 'items?select=title,ratings(rating)')).data.filter((i) => i.ratings.length).map((i) => i.title);
check(`« Déjà vu » : « ${seenTitle} » est dans ma collection`, rated.includes(seenTitle), JSON.stringify(rated));
check('la carte quitte la liste (vue)', (await p.locator(`#view .recos .reco[data-key="${key2}"]`).count()) === 0);
check('plus aucune fenêtre ouverte', (await p.locator('body > .modal').count()) === 0);
if (phone) {
  await p.goBack(); await settle();
  check('après une note, « retour » quitte bien la page (pas d’entrée fantôme)', (await hashNow()) !== '#/pour-toi', await hashNow());
}

// ================================================================ 3. Ce soir
console.log('— 3. la feuille d’une suggestion (Ce soir)');
await go('#/ce-soir', '#view .tn-card');
await p.waitForTimeout(1500);
const pick = p.locator('#view .tn-card').first();
const pickTitle = (await pick.locator('.tn-card__title').innerText()).trim();
await pick.locator('.tn-card__title a').click();
await p.waitForSelector('.modal--sugg.is-visible');
check('Ce soir : toucher une idée ouvre la feuille', (await hashNow()) === '#/ce-soir' && (await p.locator('.sugg .modal__title').innerText()).trim() === pickTitle, pickTitle);
check('… avec la raison dans « Pourquoi pour toi »', /Pourquoi pour toi/.test(await p.locator('.sugg__why').innerText()));
await settle();
await shot('5-ce-soir');
check('pas de débordement', await noOverflow());
await p.locator('.modal--sugg .icon-btn').click();
await p.waitForSelector('.modal--sugg', { state: 'detached' });
await pick.locator('.tn-no').click();
await settle();
check('les boutons d’une idée n’ouvrent pas la feuille', (await p.locator('.modal--sugg').count()) === 0);

// ================================================================ 4. sans TMDB, ou TMDB en panne
for (const mode of ['absent', 'panne']) {
  console.log(`— 4. TMDB ${mode === 'absent' ? 'sans clé' : 'en panne'}`);
  const q = await open(mode);
  await q.goto(SITE);
  await q.fill('#auth-email', A.email); await q.fill('#auth-password', 'motdepasse123'); await q.click('button[type=submit]');
  await q.waitForSelector('.topbar', { timeout: 20000 });
  await q.evaluate(() => { location.hash = '#/pour-toi'; });
  await q.waitForSelector('#view .recos .reco', { timeout: 30000 });
  await q.waitForTimeout(1500);
  await q.locator('#view .recos .reco .reco__title a').first().click();
  await q.waitForSelector('.modal--sugg.is-visible');
  await q.waitForSelector('.sugg__pitch p', { timeout: 25000 });
  const text = await q.locator('.modal--sugg .modal__panel').innerText();
  check('la feuille s’ouvre quand même, avec un résumé ou « Pas de résumé »', /Première phrase|Résumé de|Pas de résumé/.test(await q.locator('.sugg__pitch').innerText()), await q.locator('.sugg__pitch').innerText());
  check('pas de bouton « Bande-annonce » (et aucun texte cassé)', (await q.locator('.sugg__play:visible').count()) === 0 && !/\b(null|undefined|NaN)\b|\[object /.test(text), text);
  await q.locator('.modal--sugg .icon-btn').click();
  await q.waitForSelector('.modal--sugg', { state: 'detached' });
  await q.evaluate((h) => { location.hash = h; }, `#/oeuvre/wikidata/${qid(101)}`);
  await q.waitForSelector('#view .item__actions', { timeout: 20000 });
  await q.waitForTimeout(1500);
  check('fiche : aucun bouton « Bande-annonce »', (await q.locator('#view .item__trailer:visible').count()) === 0);
  await q.context().close();
}

check('aucune erreur', errors.length === 0, JSON.stringify(errors.slice(0, 4)));
await b.close();
done();
