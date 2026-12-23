// V8 mission 5 : rangement (sous-onglets, portes, « Aller à », Réglages, noms, pages vides), premier lancement,
// astuces, page Aide, « Quoi de neuf ». Pile locale + comptes de test ; faux TMDB, aucune vraie donnée.
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/guide/ui.test.mjs
//   Android / ordinateur      : ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour des captures, ONLY=1,3 (parties).
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';
import { installFake, cutOthers, WORLD } from '../tmdb/fake.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const PHONE = !!DEVICE;
const parts = (process.env.ONLY || '').split(',').filter(Boolean);
const part = (n) => !parts.length || parts.includes(String(n));
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 1296).toString(36)}`.toLowerCase();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const qid = (id) => `Q${9100000 + id}`;
const QIDS = Object.fromEntries([...WORLD.movies, ...WORLD.series].map((m) => [m.id, qid(m.id)]));
const DAY = 86400000;
const ago = (n) => new Date(Date.now() - n * DAY).toISOString();
const day = (n) => new Date(Date.now() - n * DAY).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const mk = async (name, { pseudo = true, prefs = null } = {}) => {
  const u = await user(`${name}-${run}@test.local`);
  if (pseudo) { u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); }
  if (prefs) await rest(u, 'user_settings', { method: 'POST', body: { user_id: u.id, prefs } });
  return u;
};
const prefsOf = async (u) => (await rest(u, 'user_settings?select=prefs')).data?.[0]?.prefs || {};
const addItem = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 110, credits_at: new Date().toISOString(), poster_url: null, ...o } })).data[0];
const rate = (u, it, rating, watched_on = day(3), more = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on, ...more } });
const film = (n) => { const m = WORLD.movies[n % WORLD.movies.length]; return { source_id: qid(m.id), title: m.title, year: Number(m.release_date.slice(0, 4)) }; };
const plain = (n) => ({ source_id: `Q88${run.length}${n}000`, title: `Film ${n}` });
/** Guide d'un compte ouvert il y a `n` jours, visite faite, nouveautés vues. */
const guide = (n, more = {}) => ({ start: ago(n), visit: { 1: 'fait', 2: 'fait', 3: 'fait', 4: 'fait', 5: 'fait', fin: ago(n), obligatoire: ago(n), film: ago(n), serie: ago(n) }, news: { v8: 1 }, ...more });

const b = await (ENGINE === 'webkit' ? webkit : chromium).launch();
const errors = [];
async function open(u, { hash = '', wait = true, hour = null } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  await ctx.addInitScript((mode) => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode, v: 7 })); } catch {} }, SCHEME);
  if (hour != null) await ctx.addInitScript((x) => { Date.prototype.getHours = () => x; }, hour);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver|access control checks/.test(e.message)) errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|access control checks|Load failed|Failed to fetch|NetworkError/i.test(m.text())) errors.push(m.text()); });
  await cutOthers(p);
  await installFake(p, { qids: QIDS });
  await p.goto(SITE + hash);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  if (wait) await p.waitForSelector('#view .page-head, #view .settings__title', { timeout: 20000 });
  p.go = async (h, selector) => { await p.evaluate((x) => { location.hash = x; }, h); if (selector) await p.waitForSelector(selector, { timeout: 30000 }); await p.waitForTimeout(700); };
  p.shot = async (name) => { if (process.env.SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png` }); } };
  p.fits = () => p.evaluate(() => { const v = document.querySelector('.visit__body'); return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && (!v || v.scrollWidth <= v.clientWidth + 1); });
  p.text = async (sel) => (await p.locator(sel).first().innerText()).replace(/\u00a0/g, ' ');
  p.hash = () => p.evaluate(() => location.hash);
  p.close2 = () => ctx.close();
  return p;
}
const title = (p, re) => p.waitForFunction((x) => new RegExp(x).test(document.querySelector('.visit__title')?.textContent || ''), re);
/** Écran en cours : ni « Passer », et « Continuer » toujours actif. */
const noWayOut = async (p) => (await p.locator('.visit__skip').count()) === 0 && !(await p.locator('.visit__go').isDisabled());
/** La vraie fenêtre de notation : 4 étoiles puis « Enregistrer ». */
async function saveSheet(p, { half = false } = {}) {
  await p.waitForSelector('.modal.is-visible .star', { timeout: 30000 });
  await p.waitForTimeout(350);
  const star = await p.locator('.modal .star').nth(3).boundingBox();
  await p.mouse.click(star.x + star.width * (half ? 0.25 : 0.75), star.y + star.height / 2);
  await p.locator('.modal__foot .btn--primary').click();
  await p.waitForSelector('.modal', { state: 'detached', timeout: 20000 });
}
/** Sur un écran de note : cherche, choisit la première œuvre et la note. */
async function rateInVisit(p, query, options) {
  await p.fill('.visit__search input', query);
  await p.locator('.visit__work', { hasText: new RegExp(query, 'i') }).first().click({ timeout: 30000 });
  await saveSheet(p, options);
  await p.waitForFunction(() => !document.querySelector('.visit__go').disabled, null, { timeout: 20000 });
}
/** Fait toute la visite obligatoire : « Continuer » partout, une note sur les écrans de note. */
async function doVisit(p) {
  for (let i = 0; i < 6 && (await p.locator('.visit.is-visible').count()); i += 1) {
    const now = await p.text('.visit__title');
    if (/^Note un/.test(now) && (await p.locator('.visit__go').isDisabled())) await rateInVisit(p, /film/.test(now) ? 'inception' : 'dark');
    await p.locator('.visit__go').click();
    await p.waitForFunction((was) => document.querySelector('.visit.is-visible .visit__title')?.textContent !== was, now, { timeout: 20000 });
  }
  await p.waitForSelector('.visit', { state: 'detached', timeout: 20000 });
}
/** Écran de note pas encore fait : ni « Passer », ni « Continuer ». */
const locked = async (p) => (await p.locator('.visit__skip').count()) === 0 && (await p.locator('.visit__go').isDisabled());
const small = async (p, sel, min = 40) => p.evaluate(([s, m]) => [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height < m; }).map((e) => `${e.innerText.slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}`), [sel, min]);

// ============================================================================
if (part(1)) {
  console.log('— 1. premier lancement, compte tout neuf');
  const u = await mk('neuf', { pseudo: false });
  const p = await open(u, { wait: false });
  await p.waitForSelector('.visit.is-visible', { timeout: 30000 });
  check('la visite s’ouvre seule : écran 1 sur 6', /Choisis 5 films ou séries que tu adores/.test(await p.text('.visit__title')) && (await p.locator('.visit__dot').count()) === 6);
  check('texte et compteur validés', /Pour te proposer de bonnes idées tout de suite\. Tu peux en choisir plus ou moins\./.test(await p.text('.visit__body')) && (await p.text('.visit__count')) === '5 conseillés');
  check('obligatoire : pas de « Passer », « Continuer » actif', await noWayOut(p));
  await p.waitForSelector('.visit button.start__tile', { timeout: 20000 });
  await p.locator('.visit button.start__tile').nth(0).click();
  check('1 choisi (5 conseillés)', (await p.text('.visit__count')) === '1 choisi (5 conseillés)');
  for (const i of [1, 2, 3, 4]) await p.locator('.visit button.start__tile').nth(i).click();
  check('5 choisis', (await p.text('.visit__count')) === '5 choisis');
  check('aucun débordement', await p.fits());
  check('le bas de l’écran reste visible', await p.evaluate(() => { const r = document.querySelector('.visit__go').getBoundingClientRect(); return r.bottom <= innerHeight && r.top > innerHeight * 0.5; }));
  await p.shot('visite-1');
  await p.locator('.visit__go').click();
  await p.waitForFunction(() => /Où regardes-tu/.test(document.querySelector('.visit__title')?.textContent || ''));
  const chips = await p.locator('.visit__chip').allInnerTexts();
  check('écran 2 : 8 plateformes, dans l’ordre', chips.join('|') === 'Netflix|Prime Video|Disney+|Canal+|Apple TV+|Max|Paramount+|France.tv', chips.join('|'));
  check('phrase et « Je n’ai aucun abonnement »', /Tu pourras changer ça dans Réglages › Mes plateformes\./.test(await p.text('.visit__body')) && /Je n’ai aucun abonnement/.test(await p.text('.visit__foot')));
  await p.locator('.visit__chip', { hasText: 'Netflix' }).click();
  await p.locator('.visit__chip', { hasText: 'Max' }).click();
  check('puces : assez grandes', (await small(p, '.visit__chip', 44)).length === 0);
  check('aucun débordement (2)', await p.fits());
  await p.shot('visite-2');
  await p.locator('.visit__go').click();
  await p.waitForFunction(() => /Note un film que tu as vu/.test(document.querySelector('.visit__title')?.textContent || ''));
  await p.waitForTimeout(2000);
  const saved = (await prefsOf(u)).providers || [];
  check('plateformes enregistrées (Netflix 8, Max 1899)', saved.map((x) => x.id).join() === '8,1899', JSON.stringify(saved));
  await p.fill('.visit__search input', 'inception');
  await p.waitForSelector('.visit__work', { timeout: 30000 });
  await p.locator('.visit__work', { hasText: 'Inception Test' }).first().click();
  await p.waitForSelector('.modal.is-visible', { timeout: 30000 });
  await p.waitForTimeout(500);
  const sheet = await p.text('.modal__panel');
  check('la vraie fenêtre de notation : note, date, avis, demi-étoile expliquée', /Ma note/.test(sheet) && /Vu le/i.test(sheet) && /Commentaire/i.test(sheet) && /demi-étoile/.test(sheet), sheet);
  check('« Enregistrer » attend une note', await p.locator('.modal__foot .btn--primary').isDisabled());
  await p.locator('.modal__foot .btn--primary').scrollIntoViewIfNeeded(); // petit iPhone : la fenêtre défile
  check('la fenêtre passe devant la visite', await p.evaluate(() => { const r = document.querySelector('.modal__foot .btn--primary').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.modal'); }));
  await p.shot('visite-3-noter');
  await p.locator('.modal__foot .btn', { hasText: 'Annuler' }).click();
  await p.waitForSelector('.modal', { state: 'detached' });
  check('fenêtre refermée sans noter : toujours bloqué', await locked(p));
  const base = async () => (await rest(u, 'ratings?select=rating')).data;
  await p.locator('.visit__work', { hasText: 'Inception Test' }).first().click();
  await saveSheet(p, { half: true });
  await p.waitForFunction(() => !document.querySelector('.visit__go').disabled, null, { timeout: 20000 });
  await p.waitForTimeout(1500);
  check('note à la demi-étoile dans la base', (await base()).length === 1 && Number((await base())[0].rating) === 3.5, JSON.stringify(await base()));
  check('l’écran montre la note donnée', /3,5 sur 5/.test(await p.text('.visit__found')), await p.text('.visit__found'));
  await p.waitForTimeout(3000);
  await p.shot('visite-3');
  check('une note : « Continuer » s’ouvre', await noWayOut(p) && !(await p.text('.visit__foot')).includes('Note un titre'));
  await p.locator('.visit__go').click();
  await title(p, 'Note une série que tu as vue');
  check('après le film, la série', true);
  check('première série : impossible à sauter', await locked(p) && (await p.getAttribute('.visit__search input', 'placeholder')) === 'Titre d’une série');
  await p.fill('.visit__search input', 'lost');
  await p.waitForSelector('.visit__work', { hasText: 'Lost', timeout: 30000 });
  await p.waitForTimeout(1000);
  const kinds = await p.locator('.visit__work-text span').allInnerTexts();
  check('écran de la série : que des séries', kinds.length > 0 && kinds.every((t) => /^(Série|Anime)/.test(t)), JSON.stringify(kinds) + ' ' + await p.text('.visit__found'));
  await p.fill('.visit__search input', 'inception');
  await p.waitForFunction(() => /Aucune série|ne répond pas/.test(document.querySelector('.visit__found')?.textContent || ''), null, { timeout: 30000 });
  check('un film n’est pas proposé à la place de la série', (await p.locator('.visit__work').count()) === 0, await p.text('.visit__found'));
  await rateInVisit(p, 'dark');
  check('aucun débordement (série)', await p.fits());
  await p.shot('visite-serie');
  await p.locator('.visit__go').click();
  await title(p, 'Ce que tu peux faire ici');
  const feats = await p.locator('.visit__feat strong').allInnerTexts();
  check('écran 4 : les fonctions principales', feats.join('|') === 'Collection|À voir|Pour toi|Recherche|Amis|Stats|Moi', feats.join('|'));
  check('… et « Le reste se découvre dans Moi › Aide. »', /Le reste se découvre dans Moi › Aide\./.test(await p.text('.visit__foot')));
  await p.waitForTimeout(500);
  check('aucun débordement (fonctions)', await p.fits() && await noWayOut(p));
  check('le bouton reste en bas, visible', await p.evaluate(() => document.querySelector('.visit__go').getBoundingClientRect().bottom <= innerHeight));
  if (!/SE/.test(DEVICE)) check('les 7 lignes se voient sans faire défiler', await p.evaluate(() => { const v = document.querySelector('.visit__body'); return v.scrollHeight <= v.clientHeight + 1; }), await p.evaluate(() => { const v = document.querySelector('.visit__body'); return `${v.scrollHeight} / ${v.clientHeight}`; }));
  await p.shot('visite-4-fonctions');
  await p.locator('.visit__go').click();
  await title(p, 'Tes amis ne voient rien');
  check('dernier écran : « C’est parti », pas de « Passer »', await noWayOut(p));
  check('écran 4 : 3 choix, « Tout privé » par défaut', (await p.locator('.visit__opt').allInnerTexts()).map((t) => t.replace(/\s*\n+\s*/g, ' / ')).join('|') === 'Tout privé / Personne ne voit rien. Tu partageras plus tard, ami par ami.|Recommandé / Tes favoris et tes stats, pas tes commentaires.|Tout partager / Tes amis voient tout. Réglable à tout moment.' && await p.locator('input[value=none]').isChecked());
  check('« C’est parti » et sa phrase', (await p.text('.visit__go')) === 'C’est parti' && /Tu verras tes premières suggestions tout de suite\./.test(await p.text('.visit__foot')));
  check('aucune demande de notifications', !/notification/i.test(await p.text('.visit')));
  await p.locator('.visit__opt', { hasText: 'Recommandé' }).click();
  await p.locator('.visit__go').click();
  check('partager sans pseudo : on l’explique', /Choisis un pseudo/.test(await p.text('.visit__body .field__hint--error')));
  await p.fill('#visite-pseudo', `neuf_${run}`.slice(0, 24));
  check('aucun débordement (4)', await p.fits());
  await p.shot('visite-4');
  await p.locator('.visit__go').click();
  await p.waitForSelector('.visit', { state: 'detached', timeout: 20000 });
  check('on arrive sur Pour toi', (await p.hash()) === '#/pour-toi');
  await p.waitForSelector('#view .reco, #view .recos, #view .empty', { timeout: 60000 });
  check('des suggestions tout de suite', (await p.locator('#view .reco').count()) > 0, await p.text('#view'));
  await p.shot('visite-5-pour-toi');
  await p.waitForTimeout(2500);
  const prefs = await prefsOf(u);
  check('visite retenue sur le compte', !!prefs.guide?.visit?.obligatoire && !!prefs.guide.visit.film && !!prefs.guide.visit.serie && [1, 2, 3, 4, 5, 6].every((n) => prefs.guide.visit[n] === 'fait') && prefs.recoStart === 'done' && prefs.providers?.length === 2, JSON.stringify(prefs.guide));
  check('le partage « Recommandé » est enregistré', (await rest(u, 'profiles?select=pseudo')).data?.[0]?.pseudo?.startsWith('neuf_') && (await p.evaluate(() => import('./js/friends.js').then((m) => m.sameShares(m.defaultShares(), m.PRESETS.recommended)))));
  check('« Idées écartées » ne compte pas les films choisis au départ', (await p.text('#view .doors')).replace(/\s+/g, ' ') === 'Idées écartées Mes goûts', await p.text('#view .doors'));
  check('la page n’est plus bloquée', await p.evaluate(() => !document.querySelector('#app').inert && !document.documentElement.classList.contains('has-fullsheet')));
  check('ni « Quoi de neuf » ni astuce juste après', (await p.locator('.news, .tip').count()) === 0);
  await p.reload();
  await p.waitForSelector('#view .page-head', { timeout: 20000 });
  await p.waitForTimeout(4000);
  check('rouvrir : pas de visite, pas de « Quoi de neuf » (compte neuf)', (await p.locator('.visit, .news').count()) === 0);
  await p.close2();
}

// ============================================================================
if (part(2)) {
  console.log('— 2. continuer sans rien faire : personne ne reste coincé');
  const u = await mk('passe', { pseudo: false });
  const p = await open(u, { wait: false });
  await p.waitForSelector('.visit.is-visible', { timeout: 30000 });
  await p.waitForTimeout(400);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(700);
  check('Échap ne ferme pas la visite obligatoire', (await p.locator('.visit.is-visible').count()) === 1);
  await p.locator('.visit__go').click();
  await title(p, 'Où regardes-tu');
  await p.reload();
  await p.waitForSelector('.visit.is-visible', { timeout: 30000 });
  check('rouvrir avant la fin : la visite revient', /Choisis 5/.test(await p.text('.visit__title')));
  // recherche en panne : on ne reste pas enfermé, et la note sera redemandée
  await p.locator('.visit__go').click();
  await title(p, 'Où regardes-tu');
  await p.locator('.visit__go').click();
  await title(p, 'Note un film');
  await p.route(/api\.themoviedb\.org\/3\/search/, (route) => route.abort());
  for (const [screen, many] of [['Note un film', 'films'], ['Note une série', 'séries']]) {
    await title(p, screen);
    await p.fill('.visit__search input', `zzzz ${many}`);
    await p.waitForFunction(() => /ne répond pas/.test(document.querySelector('.visit__found')?.textContent || ''), null, { timeout: 30000 });
    check(`${many} : recherche en panne → « Continuer sans noter »`, (await p.text('.visit__go')) === 'Continuer sans noter' && !(await p.locator('.visit__go').isDisabled()) && /On te le redemandera/.test(await p.text('.visit__foot')), await p.text('.visit__foot'));
    await p.shot(`visite-panne-${many}`);
    await p.locator('.visit__go').click();
  }
  await title(p, 'Ce que tu peux faire');
  await p.locator('.visit__go').click();
  await title(p, 'Tes amis');
  await p.locator('.visit__go').click();
  await p.waitForSelector('.visit', { state: 'detached', timeout: 20000 });
  check('visite finie malgré la panne, sur Pour toi', (await p.hash()) === '#/pour-toi');
  await p.waitForTimeout(1500);
  const prefs = await prefsOf(u);
  check('rien n’a été réglé à ma place', !prefs.providers && !prefs.guide.noSubs && !prefs.guide.visit.film && !prefs.guide.visit.serie && (await rest(u, 'ratings?select=id')).data.length === 0 && (await rest(u, 'profiles?select=pseudo')).data.length === 0, JSON.stringify(prefs));
  await p.unroute(/api\.themoviedb\.org\/3\/search/);
  await p.reload();
  await p.waitForSelector('.visit.is-visible', { timeout: 30000 });
  check('à l’ouverture suivante : seulement les deux notes', (await p.locator('.visit__dot').count()) === 2 && /Note un film/.test(await p.text('.visit__title')) && (await p.locator('.visit__skip').count()) === 0 && await p.locator('.visit__go').isDisabled());
  const where = await p.hash();
  await rateInVisit(p, 'inception');
  await p.locator('.visit__go').click();
  await title(p, 'Note une série');
  check('le bouton du dernier : « C’est parti »', (await p.text('.visit__go')) === 'C’est parti');
  await rateInVisit(p, 'dark');
  await p.locator('.visit__go').click();
  await p.waitForSelector('.visit', { state: 'detached', timeout: 20000 });
  check('après les deux notes, on reste sur la page', (await p.hash()) === where, `${where} → ${await p.hash()}`);
  await p.waitForTimeout(1500);
  check('film et série enregistrés', (await rest(u, 'ratings?select=id')).data.length === 2);
  await p.go('#/aide', '#a-essayer');
  const first = await p.locator('#a-essayer .disco__row strong').allInnerTexts();
  check('Aide : les écrans pas faits en premier (pas l’écran des fonctions)', first.slice(0, 2).join('|') === 'Où regardes-tu tes films ?|Tes amis ne voient rien sans ton accord' && !first.includes('Ce que tu peux faire ici') && !first.some((t) => /^Note un/.test(t)), first.join('|'));
  await p.shot('aide-apres-visite');
  await p.locator('#a-essayer .btn').nth(0).click();
  await p.waitForSelector('.visit.is-visible');
  check('« Essayer » : seulement cet écran, avec « Passer »', (await p.locator('.visit__dot').count()) === 1 && /Où regardes-tu/.test(await p.text('.visit__title')) && (await p.locator('.visit__skip').count()) === 1);
  await p.locator('.visit__none').click();
  await p.waitForSelector('.visit', { state: 'detached' });
  await p.waitForTimeout(1200);
  await p.go('#/aide', '#a-essayer');
  check('« Je n’ai aucun abonnement » compte comme fait', !(await p.locator('#a-essayer .disco__row strong').allInnerTexts()).includes('Où regardes-tu tes films ?'));
  await p.locator('.rowlink', { hasText: 'Revoir la visite de départ' }).click();
  await p.waitForSelector('.visit.is-visible');
  await p.waitForTimeout(400);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.visit', { state: 'detached', timeout: 10000 });
  check('« Revoir la visite » : Échap la ferme', true);
  await p.reload();
  await p.waitForSelector('#view .page-head, #view .settings__title', { timeout: 20000 });
  await p.waitForTimeout(3500);
  check('rouvrir : la visite ne revient pas', (await p.locator('.visit').count()) === 0);
  await p.close2();

  // déconnecté pendant la visite : elle ne reste pas sur l'écran de connexion
  const d = await mk('sortie', { pseudo: false });
  const q = await open(d, { wait: false });
  await q.waitForSelector('.visit.is-visible', { timeout: 30000 });
  await q.evaluate(() => import('./js/supabase.js').then((m) => m.sb.auth.signOut({ scope: 'local' })));
  await q.waitForSelector('#auth-email', { timeout: 15000 });
  await q.waitForTimeout(800);
  check('déconnexion : la visite disparaît, la connexion est utilisable', (await q.locator('.visit').count()) === 0 && await q.evaluate(() => !document.querySelector('#app').inert), await q.evaluate(() => [...document.querySelectorAll('.visit')].map((v) => v.className).join() + ' inert=' + document.querySelector('#app').inert));
  await q.close2();
}

// ============================================================================
if (part(3)) {
  console.log('— 3. compte existant : revoit tout, rien ne change');
  // ancien compte : visite facultative déjà finie (V8), notes, pseudo, partage choisi, plateformes
  const before = { providers: [{ id: 381, name: 'Canal+', logo: null }, { id: 56, name: 'Autre', logo: null }], guide: { start: ago(9), visit: { 1: 'passe', 2: 'fait', 3: 'fait', 4: 'fait', fin: ago(9) }, news: {} } };
  const u = await mk('ancien', { prefs: before });
  await rate(u, await addItem(u, film(0)), 4, day(3), { comment: 'Mon avis à garder' });
  const shares = async () => JSON.stringify((await rest(u, 'profiles?select=*')).data);
  const p = await open(u, { wait: false });
  await p.waitForSelector('.visit.is-visible', { timeout: 30000 });
  const start = await shares();
  check('ancien compte : les 6 écrans, sans « Passer »', (await p.locator('.visit__dot').count()) === 6 && await noWayOut(p));
  await p.locator('.visit__go').click();
  await title(p, 'Où regardes-tu');
  check('ma plateforme est déjà cochée', (await p.locator('.visit__chip[aria-pressed=true]').allInnerTexts()).join() === 'Canal+');
  await p.locator('.visit__go').click();
  await title(p, 'Note un film');
  check('même avec un film déjà noté : il faut en noter un', await p.locator('.visit__go').isDisabled() && (await p.locator('.visit__work').count()) >= 1);
  await p.locator('.visit__work', { hasText: film(0).title }).first().click();
  await p.waitForSelector('.modal.is-visible');
  await p.waitForTimeout(500);
  check('renoter : note, avis et date déjà là', (await p.inputValue('.modal textarea')) === 'Mon avis à garder' && (await p.locator('.modal .star.is-on').count()) === 4, await p.inputValue('.modal textarea'));
  await p.shot('visite-renoter');
  await p.locator('.modal__foot .btn--primary').click();
  await p.waitForSelector('.modal', { state: 'detached' });
  await p.waitForFunction(() => !document.querySelector('.visit__go').disabled, null, { timeout: 20000 });
  await p.waitForTimeout(1500);
  const kept = (await rest(u, 'ratings?select=rating,comment,watched_on')).data;
  check('renoté : avis, note et date gardés', kept.length === 1 && kept[0].comment === 'Mon avis à garder' && Number(kept[0].rating) === 4 && kept[0].watched_on === day(3), JSON.stringify(kept));
  await p.locator('.visit__go').click();
  await title(p, 'Note une série');
  check('il manque la série : impossible à sauter', await p.locator('.visit__go').isDisabled());
  await rateInVisit(p, 'dark');
  await p.locator('.visit__go').click();
  await title(p, 'Ce que tu peux faire');
  await p.locator('.visit__go').click();
  await title(p, 'Tes amis');
  check('mon pseudo est rempli', (await p.inputValue('#visite-pseudo')) === u.pseudo);
  await p.locator('.visit__go').click();
  await p.waitForSelector('.visit', { state: 'detached', timeout: 20000 });
  await p.waitForTimeout(3000);
  const after = await prefsOf(u);
  check('réponses gardées : plateformes, note, partage', after.providers.map((x) => x.id).sort().join() === '381,56' && (await rest(u, 'ratings?select=id')).data.length === 2 && (await shares()) === start, `${JSON.stringify(after.providers)} ${start} ${await shares()}`);
  check('visite obligatoire retenue', !!after.guide?.visit?.obligatoire);
  check('pas de « Quoi de neuf » dans la même ouverture', (await p.locator('.news').count()) === 0);
  await p.reload();
  await p.waitForSelector('.news', { timeout: 20000 });
  await p.waitForTimeout(400);
  const rows = await p.locator('.news .prow').count();
  check('à l’ouverture suivante : « Quoi de neuf », 3 lignes, pas de visite', rows === 3 && /Quoi de neuf/.test(await p.text('.news')) && (await p.locator('.visit').count()) === 0, String(rows));
  await p.shot('quoi-de-neuf');
  await p.locator('.news__all').click();
  await p.waitForSelector('#view h1');
  await p.waitForTimeout(700);
  check('« Toutes les nouveautés » ouvre Aide › Nouveautés', (await p.hash()) === '#/aide/nouveautes' && (await p.locator('#view .rowlink').count()) >= 5);
  check('retour vers Aide', await p.locator('#view a.back[href="#/aide"]').count() === 1);
  await p.shot('nouveautes');
  await p.waitForTimeout(1500);
  await p.reload();
  await p.waitForSelector('#view h1', { timeout: 20000 });
  await p.waitForTimeout(4000);
  check('« Quoi de neuf » une seule fois', (await p.locator('.news').count()) === 0);
  await p.close2();

  // visite obligatoire déjà vue : plus rien ; « Revoir la visite » reste facultative
  const t = await mk('complet', { prefs: { providers: [{ id: 8, name: 'Netflix', logo: null }], guide: { ...guide(2), news: {} } } });
  await rate(t, await addItem(t, film(1)), 4);
  const q = await open(t, { wait: false });
  await q.waitForSelector('.news', { timeout: 20000 });
  check('déjà vue (autre appareil) : pas de visite, « Quoi de neuf » directement', (await q.locator('.visit').count()) === 0);
  await q.keyboard.press('Escape');
  await q.waitForSelector('body > .modal', { state: 'detached' });
  await q.go('#/aide', '#a-essayer');
  await q.locator('.rowlink', { hasText: 'Revoir la visite de départ' }).click();
  await q.waitForSelector('.visit.is-visible');
  check('« Revoir la visite » : les 6 écrans, avec « Passer »', (await q.locator('.visit__dot').count()) === 6 && (await q.locator('.visit__skip').count()) === 1);
  await q.locator('.visit__skip').click();
  await title(q, 'Où regardes-tu');
  check('mes plateformes sont déjà cochées', (await q.locator('.visit__chip[aria-pressed=true]').innerText()) === 'Netflix');
  await q.locator('.visit__skip').click();
  await title(q, 'Note un film');
  await q.locator('.visit__skip').click();
  await title(q, 'Note une série');
  await q.locator('.visit__skip').click();
  await title(q, 'Ce que tu peux faire');
  await q.locator('.visit__skip').click();
  await title(q, 'Tes amis');
  check('mon pseudo est rempli (revoir)', (await q.inputValue('#visite-pseudo')) === t.pseudo);
  await q.locator('.visit__skip').click();
  await q.waitForSelector('.visit', { state: 'detached' });
  check('revoir et tout passer ne change rien', (await prefsOf(t)).providers?.length === 1 && (await rest(t, 'ratings?select=id')).data.length === 1);
  await q.close2();

  // visite déjà vue (PR 40), films et séries déjà notés : les deux écrans de note, une fois
  const v = await mk('deuxnotes', { prefs: { guide: { start: ago(1), visit: { fin: ago(1), obligatoire: ago(1) }, news: { v8: 1 } } } });
  await rate(v, await addItem(v, film(2)), 3);
  await rate(v, await addItem(v, { ...plain(7), type: 'serie' }), 4, day(3), { season: 1 });
  const r = await open(v, { wait: false });
  await r.waitForSelector('.visit.is-visible', { timeout: 30000 });
  check('visite déjà vue : seulement les deux notes', (await r.locator('.visit__dot').count()) === 2 && /Note un film/.test(await r.text('.visit__title')) && await r.locator('.visit__go').isDisabled());
  await r.close2();

  // le propriétaire du site est dispensé, et peut la lancer depuis l'Aide
  const boss = await mk('proprio');
  const { execSync } = await import('node:child_process');
  execSync(`PGPASSWORD=postgres psql -q -h localhost -p 54322 -U postgres -d postgres -c "insert into public.admins (user_id, permanent) values ('${boss.id}', true)"`);
  const o = await open(boss);
  await o.waitForTimeout(4000);
  check('propriétaire : aucune visite à l’ouverture', (await o.locator('.visit').count()) === 0);
  await o.go('#/aide', '#a-essayer');
  await o.locator('.rowlink', { hasText: 'Revoir la visite de départ' }).click();
  await o.waitForSelector('.visit.is-visible');
  check('… mais il peut la revoir depuis l’Aide, avec « Passer »', (await o.locator('.visit__dot').count()) === 6 && (await o.locator('.visit__skip').count()) === 1);
  await o.close2();
  execSync(`PGPASSWORD=postgres psql -q -h localhost -p 54322 -U postgres -d postgres -c "delete from public.admins where user_id = '${boss.id}'"`);
}

// ============================================================================
if (part(4)) {
  console.log('— 4. rangement');
  const [u, ami] = await Promise.all([mk('range', { prefs: { guide: guide(0, { mode: { value: 'aucune', at: ago(0) } }), providers: [{ id: 8, name: 'Netflix', logo: null }] } }), mk('copain')]);
  await rpc(u, 'friend_request', { target_pseudo: ami.pseudo }); await rpc(ami, 'friend_accept', { other: u.id });
  await rest(u, 'friend_shares', { method: 'POST', body: { owner: u.id, friend: ami.id, shares: null } });
  for (let i = 0; i < 4; i += 1) await rate(u, await addItem(u, film(i)), 3 + (i % 2));
  await rest(u, 'watchlist', { method: 'POST', body: { item_id: (await addItem(u, plain(1))).id } });
  const p = await open(u);
  await p.waitForSelector('.doors');
  await p.waitForTimeout(900);
  check('Collection : phrase et 3 portes, avec le compteur', /Tout ce que tu as vu ou noté\./.test(await p.text('#view .page-head')) && (await p.locator('.door').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join('|') === 'À voir 1|Mes listes|Importer', (await p.locator('.door').allInnerTexts()).join('|'));
  check('portes sur une seule ligne, assez hautes', await p.evaluate(() => new Set([...document.querySelectorAll('.door')].map((d) => Math.round(d.getBoundingClientRect().top))).size) === 1 && (await small(p, '.door', 40)).length === 0, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('.door')].map((d) => { const r = d.getBoundingClientRect(); return [d.innerText, r.top, r.height]; }))));
  await p.shot('collection');
  await p.locator('.door', { hasText: 'À voir' }).click();
  await p.waitForSelector('#view a.back');
  await p.waitForTimeout(700);
  check('À voir depuis la Collection : lien de retour « Collection »', /Collection/.test(await p.text('#view a.back')) && (await p.hash()) === '#/a-voir');
  await p.shot('a-voir');
  await p.locator('#view a.back').click();
  await p.waitForSelector('#view .doors a[href="#/listes"]');
  await p.waitForTimeout(700);
  check('retour au raccourci', ['', '#/', '#'].includes(await p.hash()), await p.hash());
  await p.go('#/pour-toi', '#view .subnav');
  const subs = await p.evaluate(() => { const nav = document.querySelector('#view .subnav, .subnav'); const links = [...nav.querySelectorAll('.subnav__link')].map((l) => { const r = l.getBoundingClientRect(); return { t: l.innerText, x: r.left, r: r.right, top: Math.round(r.top), h: r.height, cut: l.scrollWidth > l.clientWidth + 1 }; }); return { links, lines: new Set(links.map((l) => l.top)).size, over: nav.scrollWidth > nav.clientWidth + 1, w: innerWidth }; });
  check('Pour toi : 6 sous-onglets tous visibles', subs.links.length === 6 && !subs.over && subs.links.every((l) => l.x >= 0 && l.r <= subs.w && !l.cut), JSON.stringify(subs));
  if (PHONE) check('… sur 2 lignes, touches ≥ 40 px', subs.lines === 2 && subs.links.every((l) => l.h >= 40), JSON.stringify(subs));
  check('portes « Idées écartées » et « Mes goûts »', /Idées écartées/.test(await p.text('#view .doors')) && /Mes goûts/.test(await p.text('#view .doors')));
  await p.shot('pour-toi');
  await p.locator('#view .door', { hasText: 'Idées écartées' }).click();
  await p.waitForSelector('#view .empty');
  await p.waitForTimeout(600);
  check('Idées écartées, vide : explique et propose un bouton', /Idées écartées/.test(await p.text('#view h1')) && /Voir mes suggestions/.test(await p.text('#view .empty')));
  await p.goBack();
  await p.waitForSelector('#view .doors');
  await p.waitForTimeout(500);
  await p.locator('#view .door', { hasText: 'Mes goûts' }).click();
  await p.waitForTimeout(900);
  check('Mes goûts : nouveau nom', /Mes goûts/.test(await p.text('#view h1')));
  await p.go('#/stats', '#view .door-cards');
  check('Stats : phrase et cartes Objectifs / Badges avec leur état', /Ton temps de visionnage, tes genres, tes acteurs préférés\./.test(await p.text('#view')) && /Objectifs/.test(await p.text('.door-cards')) && /\d+ sur \d+ obtenu/.test(await p.text('.door-cards')), await p.text('.door-cards'));
  await p.shot('stats');
  await p.locator('.door-card', { hasText: 'Badges' }).click();
  await p.waitForTimeout(900);
  check('la carte ouvre Badges', (await p.hash()) === '#/badges');
  // Réglages
  await p.go('#/reglages', '.settings__search');
  const settings = await p.text('#view');
  check('Réglages : nouveaux groupes et noms', ['Mes contenus', 'Préférences', 'Suivi', 'Compte et données', 'Ton année ciné', 'Mise à jour automatique'].every((x) => new RegExp(x, 'i').test(settings)) && !/Habitudes|Mon espace|Actualisation\b/i.test(settings));
  const states = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#view .rowlink')].map((r) => [r.querySelector('.rowlink__label')?.innerText, r.querySelector('.rowlink__value')?.innerText || ''])));
  check('chaque ligne dit où elle en est', /1/.test(states['Mes plateformes']) && /sombre|clair/i.test(states.Apparence) && !!states['Mise à jour automatique'], JSON.stringify(states));
  await p.shot('reglages');
  await p.fill('.settings__search input', 'mot de passe');
  await p.waitForTimeout(500);
  check('« mot de passe » trouve la ligne', /Mot de passe/.test(await p.text('#view')) && !/Mise à jour automatique/.test(await p.text('#view')), await p.text('#view'));
  await p.shot('reglages-recherche');
  await p.fill('.settings__search input', 'zzzz');
  await p.waitForTimeout(400);
  check('rien trouvé : on le dit', /Aucun|Rien/.test(await p.text('#view')), await p.text('#view'));
  // recherche du haut
  await p.go('#/', '#view .doors');
  const field = p.locator('.search__field input');
  if (!(await field.isVisible())) await p.locator('.topbar button[aria-label*="echerch"]').first().click();
  await field.fill('badge');
  await p.waitForSelector('.suggestion--page', { timeout: 10000 });
  check('recherche « badge » : « Aller à » avec le chemin, en premier', /Aller à/i.test(await p.locator('.search__group').first().innerText()) && /Badges\s+Moi › Réglages/.test(await p.locator('.suggestion--page').first().innerText()), await p.locator('.suggestion--page').first().innerText());
  await p.shot('recherche');
  await p.locator('.suggestion--page').first().click();
  await p.waitForTimeout(900);
  check('elle y emmène', (await p.hash()) === '#/badges');
  await p.go('#/listes', '#view .empty');
  check('Mes listes, vide : à quoi ça sert, un seul bouton', (await p.locator('#view .empty .btn').count()) === 1 && /Créer ma première liste/.test(await p.text('#view .empty')));
  await p.go('#/reglages/notifications');
  if (PHONE) check('barre du bas toujours là', await p.evaluate(() => { const r = document.querySelector('.nav--bottom')?.getBoundingClientRect(); return !!r && r.height > 40 && Math.round(r.bottom) >= innerHeight - 1; }));
  // tout ça sans débordement, sans texte cassé, et rien sur ce qui est encore caché
  const bad = [];
  for (const h of ['#/', '#/pour-toi', '#/ce-soir', '#/a-voir', '#/prochainement', '#/refus', '#/gouts', '#/stats', '#/recaps', '#/reglages', '#/aide', '#/aide/nouveautes', '#/aide/astuces', '#/listes', '#/badges', '#/objectifs', '#/profil/partage', '#/recherche/inception']) {
    await p.go(h);
    if (!(await p.fits())) bad.push(`${h} déborde`);
    const t = await badText(p); if (t.length) bad.push(`${h} ${t.join()}`);
  }
  check('18 pages : aucun débordement ni texte cassé', !bad.length, bad.join(' ; '));
  await p.close2();
}

// ============================================================================
if (part(5)) {
  console.log('— 5. page Aide');
  const u = await mk('aide', { prefs: { guide: guide(0, { done: { 'page:ce-soir': 1 } }), providers: [{ id: 8, name: 'Netflix', logo: null }] } });
  await rate(u, await addItem(u, film(0)), 4);
  const p = await open(u);
  await p.go('#/reglages');
  await p.waitForSelector('.subnav__link[href="#/aide"]');
  check('Moi : 3 sous-onglets, dont Aide', (await p.locator('.subnav__link').allInnerTexts()).join('|') === 'Réglages|Profil|Aide', (await p.locator('.subnav__link').allInnerTexts()).join('|'));
  await p.locator('.subnav__link[href="#/aide"]').click();
  await p.waitForSelector('.help__count');
  await p.waitForTimeout(700);
  const count = await p.text('.help__count');
  check('« Découvertes n sur 26 »', /Découvertes\s+\d+ sur 26/.test(count), count);
  check('les groupes de la maquette (6, 7, 4, 4, 5)', (await p.locator('.disco:not(#a-essayer)').evaluateAll((l) => l.map((x) => x.children.length))).join() === '6,7,4,4,5');
  check('ce que j’ai fait est coché tout seul', await p.locator('[data-discovery=etoile].is-done').count() === 1 && await p.locator('[data-discovery=ce-soir].is-done').count() === 1 && await p.locator('[data-discovery=couleurs].is-done').count() === 0);
  check('rien sur les fonctions encore cachées', !/recommander à un ami|soirée ciné/i.test(await p.text('#view')) || (await rpc(u, 'potes_ready')).data === true);
  check('« Essayer » : touches ≥ 40 px', (await small(p, '.disco .btn', 40)).length === 0);
  await p.shot('aide');
  await p.locator('.disco:not(#a-essayer) [data-discovery=menu-rapide] .btn').click();
  await p.waitForSelector('.spot.is-visible', { timeout: 15000 });
  await p.waitForTimeout(500);
  const ring = await p.evaluate(() => { const s = document.querySelector('.spot').getBoundingClientRect(); const c = document.querySelector('#view .card').getBoundingClientRect(); return Math.abs(s.left + 6 - c.left) < 4 && Math.abs(s.top + 6 - c.top) < 4; });
  check('« Essayer » emmène à l’endroit et l’entoure', ring);
  await p.shot('entoure');
  await p.waitForSelector('.spot', { state: 'detached', timeout: 8000 });
  check('le cercle s’efface seul', true);
  await p.go('#/aide/astuces', 'input[name=astuces]');
  check('Astuces : Normal, Moins, Aucune', (await p.locator('.visit__opt strong').allInnerTexts()).join() === 'Normal,Moins,Aucune' && await p.locator('input[value=normal]').isChecked());
  await p.locator('.visit__opt', { hasText: 'Aucune' }).click();
  await p.waitForTimeout(2500);
  check('le choix est gardé sur le compte', (await prefsOf(u)).guide?.mode?.value === 'aucune', JSON.stringify((await prefsOf(u)).guide));
  await p.shot('aide-astuces');
  await p.go('#/aide', '.help__count');
  check('et affiché dans Aide', /Astuces\s+Aucune/.test(await p.text('#view')));
  await p.close2();
}

// ============================================================================
if (part(6)) {
  console.log('— 6. astuces');
  const TWO = [{ id: 8, name: 'Netflix', logo: null }];
  const wander = async (p, list = ['#/listes', '#/']) => { for (const h of list) await p.go(h); await p.waitForTimeout(2600); };
  const seen = (p) => p.evaluate(() => document.querySelector('.tip')?.dataset.tip || null);

  // bandeau : 10 notes
  const s = await mk('stat', { prefs: { guide: guide(1), providers: TWO } });
  for (let i = 0; i < 10; i += 1) await rate(s, await addItem(s, plain(i)), 4);
  await rest(s, 'user_settings?user_id=eq.' + s.id, { method: 'PATCH', body: { prefs: { providers: TWO, guide: guide(1, { tips: { pourquoi: { n: 1, state: 'ok' }, importer: { n: 1, state: 'ok' } } }) } } });
  const p = await open(s);
  await p.waitForTimeout(3500);
  check('jamais à l’ouverture', (await seen(p)) === null);
  await wander(p, ['#/pour-toi', '#/']);
  check('10 notes : bandeau « Tes statistiques sont prêtes »', (await seen(p)) === 'stats' && /Tes statistiques sont prêtes : temps passé, genres, acteurs préférés\./.test(await p.text('.tip')), String(await seen(p)));
  check('aucun débordement', await p.fits());
  await p.shot('astuce-bandeau');
  await p.locator('.tip .btn', { hasText: 'Voir' }).click();
  await p.waitForTimeout(1200);
  check('« Voir » ouvre les stats', (await p.hash()) === '#/stats' && (await seen(p)) === null);
  await wander(p, ['#/pour-toi', '#/', '#/amis', '#/']);
  check('une seule astuce par visite', (await seen(p)) === null);
  await p.waitForTimeout(3500);
  const log = (await prefsOf(s)).guide;
  check('retenue sur le compte', log?.tips?.stats?.state === 'ok' && log.log.length === 1, JSON.stringify(log));
  await p.close2();

  // carte : Ce soir, le soir ; Plus tard
  const c = await mk('soir', { prefs: { guide: guide(8, { tips: { importer: { n: 1, state: 'ok' }, pourquoi: { n: 1, state: 'ok' }, 'menu-rapide': { n: 1, state: 'ok' } } }), providers: TWO } });
  await rate(c, await addItem(c, film(0)), 4);
  const q = await open(c, { hour: 20 });
  await wander(q, ['#/pour-toi', '#/']);
  check('après une semaine, le soir : carte « Ce soir »', (await seen(q)) === 'ce-soir' && /Découverte\s+Ce soir : 3 idées selon ton humeur\. « Surprends-moi » en tire une au hasard\.\s+Essayer\s+Plus tard/.test(await q.text('.tip')), `${await seen(q)}`);
  await q.shot('astuce-carte');
  await q.locator('.tip .btn', { hasText: 'Plus tard' }).click();
  await q.waitForSelector('.tip', { state: 'detached' });
  await q.waitForTimeout(4000);
  check('« Plus tard » : refus retenu (14 jours)', (await prefsOf(c)).guide?.tips?.['ce-soir']?.state === 'non');
  await q.close2();

  // bulle : menu rapide au jour 4, puis 8 secondes
  const m = await mk('bulle', { prefs: { guide: guide(4, { tips: { importer: { n: 1, state: 'ok' } } }), providers: TWO } });
  await rate(m, await addItem(m, film(0)), 4);
  const r = await open(m);
  await wander(r, ['#/pour-toi', '#/']);
  check('jour 4 : bulle du menu rapide, entourée', (await seen(r)) === 'menu-rapide' && (await r.locator('.spot').count()) === 1 && /Astuce\s+Appui long sur une affiche : noter, mettre « À voir » ou partager sans ouvrir la fiche\.\s+Me montrer\s+Compris/i.test(await r.text('.tip')), `${await seen(r)}`);
  check('la bulle tient dans l’écran', await r.evaluate(() => { const x = document.querySelector('.tip').getBoundingClientRect(); return x.left >= 0 && x.right <= innerWidth && x.top >= 0 && x.bottom <= innerHeight; }));
  check('boutons ≥ 44 px', (await small(r, '.tip__btn', 44)).length === 0);
  await r.shot('astuce-bulle');
  await r.waitForSelector('.tip', { state: 'detached', timeout: 12000 });
  check('ignorée : elle s’efface seule', (await r.locator('.spot').count()) === 0 || await r.waitForSelector('.spot', { state: 'detached', timeout: 2000 }).then(() => true));
  await r.close2();

  // Aucune : rien, jamais
  const n = await mk('muet', { prefs: { guide: guide(4, { mode: { value: 'aucune', at: ago(1) } }), providers: TWO } });
  await rate(n, await addItem(n, film(0)), 4);
  const t = await open(n);
  await wander(t, ['#/pour-toi', '#/', '#/amis', '#/']);
  check('réglage « Aucune » : aucune astuce', (await seen(t)) === null);
  await t.close2();

  // après 3 jours : finir le démarrage
  const f = await mk('finir', { prefs: { guide: { start: ago(3), visit: { 1: 'passe', 2: 'passe', 3: 'passe', 4: 'fait', fin: ago(3), obligatoire: ago(3), film: ago(3), serie: ago(3) }, news: { v8: 1 } } } });
  await rate(f, await addItem(f, film(0)), 4);
  const w = await open(f);
  await wander(w, ['#/pour-toi', '#/']);
  check('après 3 jours : « Il te reste 2 minutes pour finir le démarrage »', (await seen(w)) === 'finir-visite' && /Il te reste 2 minutes pour finir le démarrage/.test(await w.text('.tip')), String(await seen(w)));
  await w.locator('.tip .btn--primary').click();
  await w.waitForSelector('.visit.is-visible');
  check('elle rouvre les écrans restants', (await w.locator('.visit__dot').count()) === 1);
  await w.close2();
}

// ============================================================================
if (part(7)) {
  console.log('— 7. deux comptes l’un après l’autre sur le même téléphone (V8 mission 7)');
  const pal = await mk('copain'); const first = await mk('premier', { prefs: { guide: guide(4) } });
  await rpc(first, 'friend_request', { target_pseudo: pal.pseudo }); await rpc(pal, 'friend_accept', { other: first.id });
  await rest(first, 'friend_shares', { method: 'POST', body: { owner: first.id, friend: pal.id, shares: null } });
  const it = await addItem(first, film(0)); await rate(first, it, 4);
  const p = await open(first);
  await p.go(`#/oeuvre/wikidata/${it.source_id}`, '#ma-note .ww__toggle');
  await p.locator('#ma-note .ww__toggle').first().click();
  await p.waitForFunction((name) => document.querySelector('.ww')?.innerText.includes(name), pal.pseudo, { timeout: 10000 });
  // un import d'historique interrompu : proposé à celui qui l'a commencé, pas au compte suivant
  await p.evaluate((id) => { const works = [{ title: 'Secret' }, { title: 'Autre' }]; for (const k of [`macinetheque:import-job:${id}`, 'macinetheque:import-job']) localStorage.setItem(k, JSON.stringify({ platform: 'Netflix', works, done: [0] })); }, first.id);
  await p.go('#/importer', '.import__drop');
  check('import interrompu : le 1er compte peut le reprendre', await p.locator('.import__resume').count() === 1);
  await p.go('#/reglages/compte', '.btn--danger');
  await p.locator('.btn--danger', { hasText: 'Se déconnecter' }).click();
  await p.waitForSelector('#auth-email', { timeout: 15000 });
  const second = await mk('second', { pseudo: false });
  const mine = await addItem(second, film(1)); // (déjà une œuvre dans « À voir », pour ouvrir une fiche)
  await rest(second, 'watchlist', { method: 'POST', body: { item_id: mine.id } });
  await p.fill('#auth-email', second.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  check('le 2e compte a aussi sa visite de départ', await p.waitForSelector('.visit.is-visible', { timeout: 20000 }).then(() => true, () => false));
  await doVisit(p);
  await p.waitForTimeout(800);
  await p.go(`#/oeuvre/wikidata/${mine.source_id}`, '#ma-note .star');
  await p.locator('#ma-note .star').nth(3).click();
  await p.waitForSelector('#ma-note .ww__toggle', { timeout: 10000 });
  await p.locator('#ma-note .ww__toggle').first().click();
  await p.waitForTimeout(1500);
  check('… et ne voit pas les amis du 1er dans « Avec qui »', !(await p.text('.ww')).includes(pal.pseudo), await p.text('.ww'));
  await p.go('#/importer', '.import__drop');
  check('… ni son import interrompu', await p.locator('.import__resume').count() === 0);
  await p.close2();
}

check('aucune erreur JavaScript', errors.length === 0, [...new Set(errors)].slice(0, 6).join('\n'));
await b.close();
done();
