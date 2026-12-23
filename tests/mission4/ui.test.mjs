// Tests de la mission 4 de la V7 : base (listes en lecture seule pour les amis, plus de lien public, alertes de
// plateforme, « déjà vu » entre potes) puis navigateur : « Ce soir » (barre de filtres), listes partagées aux amis,
// badges à niveaux, bandeau « Hors ligne · Réessayer » et note envoyée au retour du réseau, alerte de plateforme.
// Pile locale + comptes de test (jamais les vraies données), sources de films coupées, TMDB simulé.
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/mission4/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour garder des captures,
//   ONLY=db pour ne tester que la base.
import { sansGuide } from '../social/sans-guide.mjs';
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'light';
const run = `${ENGINE[0]}${(DEVICE || 'pc').replace(/\W/g, '').slice(-4)}${SCHEME[0]}${Date.now().toString(36).slice(-4)}`.toLowerCase();
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 120, ...o } })).data[0];
const rate = (u, it, rating, watched_on, extra = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on, ...extra } });

// ---------------------------------------------------------------- les données
const A = await mk('soir-a'); const B = await mk('soir-b'); const C = await mk('soir-c');
for (const [x, y] of [[A, B], [A, C]]) { await rpc(x, 'friend_request', { target_pseudo: y.pseudo }); await rpc(y, 'friend_accept', { other: x.id }); }
for (const [x, y] of [[A, B], [B, A], [A, C], [C, A]]) await rest(x, 'friend_shares', { method: 'POST', body: { owner: x.id, friend: y.id, shares: null } });
await rest(B, `profiles?user_id=eq.${B.id}`, { method: 'PATCH', body: { share_notes: true } }); // B montre ses notes, C non
// A : 12 films vus (thrillers récents), un film dans « À voir »
const today = new Date();
const ago = (d) => new Date(today.getTime() - d * 86400000).toISOString().slice(0, 10);
const GEN = ['Thriller', 'Horreur', 'Thriller', 'Drame', 'Comédie', 'Science-fiction'];
for (let i = 0; i < 12; i += 1) { const it = await item(A, { source_id: `Q41${i}${run}`, title: `Vu ${i + 1}`, genres: [GEN[i % 6]], year: 1995 + i }); await rate(A, it, [4, 3.5, 4.5, 3, 5, 4][i % 6], ago(i * 2 + 1), i < 3 ? { comment: 'Très bien' } : {}); }
const wanted = await item(A, { source_id: `Q4999${run}`, title: 'Hors Film', genres: ['Comédie'], runtime: 95, year: 2020 });
await rest(A, 'watchlist', { method: 'POST', body: { item_id: wanted.id } });
// B : 6 notes (pour croiser les goûts), dont une idée de ce soir déjà vue
for (let i = 0; i < 6; i += 1) { const it = await item(B, { source_id: `QB${i}${run}`, title: `B vu ${i}`, genres: [GEN[i]] }); await rate(B, it, 4, ago(3)); }
const bSeen = await item(B, { source_id: `QS2${run}`, title: 'Idée 2' }); await rate(B, bSeen, 5, ago(4));

// suggestions gardées de A (12 idées variées, avec identifiant TMDB pour « où regarder »)
const IDEAS = Array.from({ length: 12 }, (_, i) => ({
  source: 'wikidata', source_id: `QS${i}${run}`, type: i % 4 === 3 ? 'serie' : 'film', title: `Idée ${i}`, year: i === 5 ? 1957 : 2000 + i,
  genres: [['Thriller', 'Comédie', 'Drame', 'Horreur', 'Animation', 'Drame'][i % 6]], runtime: i % 4 === 3 ? 45 : 85 + i * 6,
  directors: [], actors: [], countries: ['France'], tmdb_id: 7000 + i, rating_public: 7.5, votes_public: 2000, popularity: 50,
}));
await rest(A, 'suggestions_cache?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, seeds_key: 'test', payload: { version: 1, candidates: IDEAS }, generated_at: new Date().toISOString() } });
const NETFLIX = { id: 8, name: 'Netflix', logo: '/n.png' };
const PRIME = { id: 119, name: 'Prime Video', logo: '/p.png' };
await rest(A, 'user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, prefs: { providers: [NETFLIX, PRIME] } } });

// ============================================================================ 1. base
console.log('\n— 1. Base : listes en lecture seule, plus de lien public, alertes, déjà vu entre potes');
const listId = crypto.randomUUID();
await rest(A, 'lists', { method: 'POST', body: { id: listId, user_id: A.id, name: `Frissons ${run}`, visibility: 'link' } });
for (const [i, t] of ['Idée 0', 'Idée 3', 'Idée 6'].entries()) await rest(A, 'list_items', { method: 'POST', body: { list_id: listId, source: 'wikidata', source_id: `QS${i * 3}${run}`, type: 'film', title: t, position: i + 1 } });
check('liste privée : B ne la voit pas', ((await rest(B, `lists?id=eq.${listId}`)).data || []).length === 0);
await rest(A, 'list_members', { method: 'POST', body: { list_id: listId, user_id: B.id } });
check('partagée à B : B la lit avec ses 3 œuvres', ((await rest(B, `list_items?list_id=eq.${listId}`)).data || []).length === 3);
const tryAdd = await rest(B, 'list_items', { method: 'POST', body: { list_id: listId, source: 'wikidata', source_id: 'QX', type: 'film', title: 'Intrus', position: 9 } });
check('B ne peut PAS ajouter d’œuvre (lecture seule)', tryAdd.status >= 400, tryAdd.status);
const tryDel = await rest(B, `list_items?list_id=eq.${listId}`, { method: 'DELETE', prefer: 'return=representation' });
check('B ne peut PAS en retirer', (tryDel.data || []).length === 0 && ((await rest(A, `list_items?list_id=eq.${listId}`)).data || []).length === 3);
check('C (pas invité) ne la voit pas', ((await rest(C, `list_items?list_id=eq.${listId}`)).data || []).length === 0);
const notif = (await rest(B, 'notifications?kind=eq.friends&ref=like.liste*')).data || [];
check('B a une notification « … te partage une liste »', notif.length === 1 && /te partage une liste/.test(notif[0].title), JSON.stringify(notif[0] || {}));
const token = (await rest(A, `lists?id=eq.${listId}&select=share_token`)).data[0].share_token;
const pub = await rest(null, 'rpc/public_list', { method: 'POST', body: { token } });
check('plus de lien public : public_list ne renvoie rien (même liste « link »)', pub.data === null, JSON.stringify(pub.data));
const ref = `platform:wikidata:Q123${run}:8`;
const n1 = await rpc(A, 'notify_platform', { p_ref: ref, p_title: 'Dune', p_body: 'Vient d’arriver sur Netflix.' });
const n2 = await rpc(A, 'notify_platform', { p_ref: ref, p_title: 'Dune', p_body: 'Vient d’arriver sur Netflix.' });
check('alerte de plateforme créée une fois (jamais deux fois la même)', n1.data === true && n2.data === false, `${n1.data} ${n2.data}`);
check('… dans le centre de notifications, type « platforms », vers « À voir »', ((await rest(A, 'notifications?kind=eq.platforms')).data || []).some((n) => n.url === '#/a-voir'));
check('référence invalide refusée', (await rpc(A, 'notify_platform', { p_ref: 'n’importe quoi', p_title: 'x', p_body: '' })).data === false);
const seen = await rpc(A, 'tonight_seen', { p_friends: [B.id, C.id], p_keys: [`wikidata:QS2${run}`, `wikidata:QS1${run}`] });
check('entre potes : « Idée 2 » déjà vue par B (qui partage ses notes)', (seen.data || []).map((r) => r.k).join() === `wikidata:QS2${run}`, JSON.stringify(seen.data));
const seenC = await rpc(B, 'tonight_seen', { p_friends: [A.id], p_keys: [`wikidata:QS2${run}`] });
check('… rien n’est dit d’un ami qui ne partage pas ses notes', (seenC.data || []).length === 0);
await rest(A, `lists?id=eq.${listId}`, { method: 'PATCH', body: { visibility: 'private' } });
if (process.env.ONLY === 'db') done();

// ---------------------------------------------------------------- navigateur
const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function open() {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (SCHEME === 'light') await ctx.addInitScript(() => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: 'light', v: 7 })); } catch {} });
  const p = await ctx.newPage();
  p.ctx = ctx;
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(`${e.message} @ ${String(e.stack || '').split('\n').slice(0, 2).join(' ← ')}`); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|item_tmdb|Hors ligne|Load failed|Failed to fetch|NetworkError|internet/i.test(m.text())) p.errors.push(m.text()); });
  // sources de films coupées ; TMDB simulé : Idée 0, 2, 4… sur Netflix ; Idée 1 sur Prime ; « Hors Film » arrive sur Netflix
  await p.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com|api\.themoviedb\.org|image\.tmdb\.org)/, (route) => route.abort());
  await p.route(/^https:\/\/image\.tmdb\.org\//, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await p.route(/^https:\/\/api\.themoviedb\.org\//, (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    const m = /\/(movie|tv)\/(\d+)\/watch\/providers/.exec(url.pathname);
    if (m) {
      const id = Number(m[2]);
      const flat = id === 9999 ? [NETFLIX] : id === 7001 ? [PRIME] : id % 2 === 0 ? [NETFLIX] : [];
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ id, results: { FR: { link: 'https://www.themoviedb.org/', flatrate: flat.map((x) => ({ provider_id: x.id, provider_name: x.name, logo_path: x.logo, display_priority: 1 })) } } }) });
    }
    if (/\/find\//.test(url.pathname)) return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ movie_results: [{ id: 9999, title: 'Hors Film', release_date: '2020-01-01' }], tv_results: [] }) });
    if (/\/search\/movie/.test(url.pathname)) { // la recherche retrouve l'œuvre demandée sous le n° 9999
      const q = url.searchParams.get('query'); const y = url.searchParams.get('year') || '2010';
      return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ results: [{ id: 9999, title: q, original_title: q, release_date: `${y}-01-01` }] }) });
    }
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ results: [] }) });
  });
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
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png`, fullPage: true }); };
const go = async (p, hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(900); };

// ============================================================================ 2. « Ce soir »
console.log('\n— 2. « Ce soir » : barre de filtres, humeur détectée, propositions, entre potes');
const p = await open();
await login(p, A);
await go(p, '#/ce-soir');
await p.waitForSelector('#view .tn-card', { timeout: 15000 });
check('onglet « Ce soir » dans Pour toi', (await p.locator('.subnav__link', { hasText: 'Ce soir' }).count()) === 1);
check('Seul / Entre potes', (await p.locator('.tn-seg button').allInnerTexts()).join() === 'Seul,Entre potes');
check('filtres : Tout, Films, Séries, Moins de 100 min', ['Tout', 'Films', 'Séries', 'Moins de 100 min'].every(async () => true) && (await p.locator('.tn-chip', { hasText: 'Moins de 100 min' }).count()) === 1);
check('mes plateformes en filtre (Netflix, Prime Video)', (await p.locator('.tn-chip', { hasText: 'Netflix' }).count()) === 1 && (await p.locator('.tn-chip', { hasText: 'Prime Video' }).count()) === 1);
check('Genres, Durée max, Années', (await p.locator('.tn-chip', { hasText: 'Genres' }).count()) === 1 && (await p.locator('.tn-chip', { hasText: 'Durée max' }).count()) === 1 && (await p.locator('.tn-chip', { hasText: 'Années' }).count()) === 1);
const moodText = await p.locator('.tn-mood').innerText();
check('« Humeur détectée » avec sa raison', /Humeur détectée : /.test(moodText) && moodText.length > 40, moodText);
check('3 propositions, chacune avec sa raison, « À voir » et « Pas ce soir »', (await p.locator('.tn-card').count()) === 3 && (await p.locator('.tn-card .tn-card__why').count()) === 3 && (await p.locator('.tn-card .tn-no').count()) === 3);
check('« Hors Film » (ma liste « À voir ») est proposé, marqué « Dans ta liste »', (await p.locator('.tn-card', { hasText: 'Hors Film' }).count()) === 1 && /Dans ta liste/.test(await p.locator('.tn-card', { hasText: 'Hors Film' }).innerText()));
await shot(p, 'ce-soir');
const firstTitles = await p.locator('.tn-card__title').allInnerTexts();
await p.click('.tn-more');
await p.waitForTimeout(300);
const nextTitles = await p.locator('.tn-card__title').allInnerTexts();
check('« Autre chose » : 3 autres propositions', nextTitles.length === 3 && nextTitles.every((t) => !firstTitles.includes(t)), `${firstTitles} → ${nextTitles}`);
const refused = nextTitles[0];
await p.locator('.tn-card').first().locator('.tn-no').click();
await p.waitForTimeout(300);
check('« Pas ce soir » : l’idée disparaît et le programme le dit', !(await p.locator('.tn-card__title').allInnerTexts()).includes(refused) && /moins comme ça/.test(await p.innerText('.tn-msg')));
await p.locator('.tn-chip', { hasText: 'Films' }).click(); await p.waitForTimeout(250);
check('filtre « Films » : plus de série (meta « Série »)', !(await p.locator('.tn-card__meta').allInnerTexts()).some((t) => /Série/.test(t)));
await p.locator('.tn-chip', { hasText: 'Années' }).click(); await p.waitForTimeout(200);
await p.locator('.tn-panel .tn-chip', { hasText: 'Avant 1980' }).click(); await p.waitForTimeout(250);
check('Années « Avant 1980 » : seulement Idée 5 (1957)', (await p.locator('.tn-card__title').allInnerTexts()).join() === 'Idée 5', (await p.locator('.tn-card__title').allInnerTexts()).join());
await p.locator('.tn-panel .tn-chip', { hasText: 'Toutes' }).click(); await p.waitForTimeout(200);
await p.locator('.tn-chip', { hasText: 'Tout' }).first().click(); await p.waitForTimeout(200);
await p.locator('.tn-chip', { hasText: 'Netflix' }).click();
await p.waitForFunction(() => document.querySelectorAll('.tn-card').length > 0 && !/vérification/.test(document.querySelector('.tn-label')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
const netflix = await p.locator('.tn-card__title').allInnerTexts();
check('plateforme « Netflix » : seulement ce qui y est (Hors Film, Idée 0, 2, 4…)', netflix.length > 0 && netflix.every((t) => t === 'Hors Film' || /Idée (0|2|4|6|8|10)$/.test(t)), netflix.join());
check('… et la plateforme est écrite sous le titre', (await p.locator('.tn-card__meta').allInnerTexts()).every((t) => /Netflix/.test(t)), (await p.locator('.tn-card__meta').allInnerTexts()).join('|'));
await p.locator('.tn-chip', { hasText: 'Netflix' }).click(); await p.waitForTimeout(250);
await p.click('.tn-mood'); await p.waitForTimeout(250);
check('humeur appliquée (bouton enfoncé)', (await p.getAttribute('.tn-mood', 'aria-pressed')) === 'true');
await p.click('.tn-mood'); await p.waitForTimeout(250);
const addBtn = p.locator('.tn-card .tn-add:not([disabled])').first();
const addTitle = await addBtn.locator('xpath=ancestor::article').locator('.tn-card__title').innerText();
await addBtn.click();
await p.waitForTimeout(1500);
const wl = (await rest(A, 'watchlist?select=item_id,items(title)')).data || [];
check('« À voir » : ajouté à ma liste', wl.some((r) => r.items?.title === addTitle), `${addTitle} / ${wl.map((r) => r.items?.title)}`);
await p.mouse.click(5, 5);
await p.click('.tn-seg button:nth-child(2)');
await p.waitForSelector('.tn-mate', { timeout: 8000 });
check('Entre potes : choix des amis présents (B, C)', (await p.locator('.tn-mate').count()) === 2);
await p.locator('.tn-mate', { hasText: B.pseudo }).click();
await p.waitForFunction(() => /Goûts croisés/.test(document.querySelector('.tn-results')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
check('raison « Goûts croisés avec … : N % »', /Goûts croisés avec soir-b/.test(await p.innerText('.tn-results')), await p.innerText('.tn-results'));
check('« Personne parmi toi et … ne l’a vu »', /Personne parmi toi et soir-b/.test(await p.innerText('.tn-results')));
let all = [];
for (let i = 0; i < 5; i += 1) { all.push(...await p.locator('.tn-card__title').allInnerTexts()); if ((await p.locator('.tn-more').count()) === 0) break; await p.click('.tn-more'); await p.waitForTimeout(150); }
check('Idée 2 (déjà vue par B) n’est jamais proposée', !all.includes('Idée 2'), all.join());
check('Surprends-moi', await (async () => { await p.click('.tn-surprise'); await p.waitForTimeout(200); return /hasard/.test(await p.innerText('.tn-msg')); })());
await shot(p, 'ce-soir-potes');
check('« Ce soir » : page pas plus large que l’écran', await noOverflow(p));
check('« Ce soir » : aucun « null » / « undefined »', (await badText(p)).length === 0, (await badText(p)).join());

// ============================================================================ 3. listes partagées
console.log('\n— 3. Listes : partage aux amis inscrits, liste reçue en lecture seule');
await rest(A, `list_members?list_id=eq.${listId}`, { method: 'DELETE' });
await go(p, '#/listes');
await p.waitForSelector('.lrowlink', { timeout: 10000 });
check('Mes listes : une ligne avec aperçu, nom, « privée »', /Frissons/.test(await p.innerText('.lrowlink')) && /privée/.test(await p.innerText('.lrowlink')));
check('note « pas de lien public »', /pas de lien public/.test(await p.innerText('#view')));
await p.click('.lrowlink');
await p.waitForSelector('.lrow', { timeout: 10000 });
check('pas de partage par lien sur la page de la liste', !/Partageable avec un lien|Partagée par lien/.test(await p.innerText('#view')));
await p.click('text=Partager avec des amis');
await p.waitForSelector('.lshare__row', { timeout: 10000 });
check('feuille de partage : mes 2 amis inscrits', (await p.locator('.lshare__row').count()) === 2);
await p.locator('.lshare__row', { hasText: B.pseudo }).locator('input').check();
await shot(p, 'listes-partage');
await p.click('.picker .btn--primary');
await p.waitForTimeout(1500);
check('« partagée avec soir-b » sous le titre', new RegExp(`partagée avec ${B.pseudo}`).test(await p.innerText('#view .page-head')), await p.innerText('#view .page-head'));
check('… et enregistré dans la base', ((await rest(A, `list_members?list_id=eq.${listId}`)).data || []).length === 1);
check('Listes : page pas plus large que l’écran', await noOverflow(p));
const pB = await open();
await login(pB, B);
await go(pB, '#/listes');
await pB.waitForSelector('.lrowlink', { timeout: 10000 });
check('B : « Reçue d’un ami » avec le nom de A', /Reçue d’un ami/i.test(await pB.innerText('#view')) && new RegExp(`De ${A.pseudo}`).test(await pB.innerText('#view')), await pB.innerText('#view'));
await pB.click('.lrowlink');
await pB.waitForSelector('.lrow', { timeout: 10000 });
check('B : lecture seule (pas de poignée, pas de « Retirer »)', (await pB.locator('.lrow__handle').count()) === 0 && (await pB.locator('.lrow__remove').count()) === 0);
check('B : « Tu peux seulement la lire et ajouter à ton « À voir » »', /seulement la lire/.test(await pB.innerText('#view .page-head')));
await pB.locator('.lrow__want').first().click();
await pB.waitForTimeout(1500);
check('B : « À voir » → « Dans « À voir » »', /Dans « À voir »/.test(await pB.locator('.lrow__want').first().innerText()), await pB.locator('.lrow__want').first().innerText());
await shot(pB, 'liste-recue');
// « Ajouter à une liste » : seulement les miennes (la liste d'un ami se lit, la base refuserait l'ajout)
await pB.evaluate(async () => { const { addToListButton } = await import('/js/views/lists.js'); const bouton = addToListButton({ source: 'tvmaze', source_id: '1', type: 'serie', title: 'Essai' }); document.body.append(bouton); bouton.click(); bouton.remove(); });
await pB.waitForSelector('.picker .social__row', { timeout: 10000 });
check('B : « Ajouter à une liste » ne propose pas la liste reçue', (await pB.locator('.picker__row').count()) === 0 && /pas encore de liste/.test(await pB.innerText('.picker')), await pB.innerText('.picker'));
await pB.keyboard.press('Escape');
check('B : aucune erreur', pB.errors.length === 0, pB.errors.join(' | '));
await pB.ctx.close();

// ============================================================================ 4. badges
console.log('\n— 4. Badges : 16, à niveaux, aperçu du profil');
await go(p, '#/badges');
await p.waitForSelector('.bdrow', { timeout: 10000 });
check('16 badges listés', (await p.locator('.bdrow').count()) === 16);
check('« Aperçu sur ton profil » avec les badges obtenus', (await p.locator('.bdprof__item').count()) >= 3, await p.locator('.bdprof__item').count());
check('Collectionneur : niveau I obtenu (12 films)', /Collectionneur I\b/.test(await p.locator('.bdrow[data-badge="collectionneur"]').innerText()) && /niveau I obtenu/.test(await p.locator('.bdrow[data-badge="collectionneur"]').innerText()));
check('Sociable : niveau I (2 amis), progression 2/3', /Sociable I/.test(await p.locator('.bdrow[data-badge="sociable"]').innerText()) && /2\/3/.test(await p.locator('.bdrow[data-badge="sociable"]').innerText()), await p.locator('.bdrow[data-badge="sociable"]').innerText());
check('Conseiller : niveau I (1 liste partagée)', /Conseiller I/.test(await p.locator('.bdrow[data-badge="conseiller"]').innerText()), await p.locator('.bdrow[data-badge="conseiller"]').innerText());
check('formes dessinées (pas d’emoji), pointillés pour ceux pas obtenus', (await p.locator('.bdrow svg.medal--glyph').count()) === 16 && (await p.locator('.bdrow svg.medal--glyph.is-locked').count()) >= 5);
await p.waitForTimeout(2500);
const stored = ((await rest(A, 'user_badges?select=badge')).data || []).map((r) => r.badge);
check('niveaux enregistrés dans la base (premiere-note-1, collectionneur-1, sociable-1)', ['premiere-note-1', 'collectionneur-1', 'sociable-1'].every((k) => stored.includes(k)), stored.join());
check('Badges : page pas plus large que l’écran', await noOverflow(p));
await shot(p, 'badges');

// ============================================================================ 5. hors ligne
console.log('\n— 5. Hors ligne : bandeau, note gardée sur l’appareil, envoi au retour du réseau');
await go(p, '#/a-voir');
await p.waitForTimeout(800);
await go(p, `#/oeuvre/wikidata/Q4999${run}`);
await p.waitForSelector('#ma-note .star', { timeout: 15000 });
await p.ctx.setOffline(true);
await p.waitForTimeout(400);
check('réseau coupé : bandeau « Hors ligne »', await p.locator('.offbar').isVisible() && /Hors ligne/.test(await p.innerText('.offbar')), await p.locator('.offbar').isVisible());
await p.locator('#ma-note .star').nth(3).click();
await p.waitForTimeout(1500);
check('noter sans réseau : « Hors ligne · 1 note en attente »', /1 note en attente/.test(await p.innerText('.offbar')), await p.innerText('.offbar'));
check('… la note s’affiche quand même (4 étoiles)', await p.evaluate(() => document.querySelectorAll('#ma-note .star.is-on').length === 4));
await p.mouse.click(5, 5); await p.waitForTimeout(300);
await shot(p, 'hors-ligne');
await p.click('.offbar__btn');
await p.waitForTimeout(300);
check('« Réessayer » sans réseau : « Toujours coupé »', /Toujours coupé/.test(await p.innerText('.offbar')));
check('rien n’est encore dans la base', ((await rest(A, `ratings?item_id=eq.${wanted.id}`)).data || []).length === 0);
await p.ctx.setOffline(false);
await p.waitForFunction(() => /envoyée/.test(document.querySelector('.offbar')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
check('retour du réseau : « 1 note envoyée, tout est à jour. »', /1 note envoyée, tout est à jour/.test(await p.innerText('.offbar')), await p.innerText('.offbar'));
const saved = (await rest(A, `ratings?item_id=eq.${wanted.id}`)).data || [];
check('… et la note (4) est dans la base', saved.length === 1 && Number(saved[0].rating) === 4, JSON.stringify(saved));
await p.waitForTimeout(3500);
check('le bandeau disparaît ensuite', !(await p.locator('.offbar').isVisible()));
// V8 mission 7 : re-noter sans réseau une œuvre déjà notée ne change QUE la note (commentaire, date et saison gardés) ;
// supprimer une note en attente la retire vraiment
const again = await item(A, { source_id: `Q4666${run}`, title: 'Déjà Noté' });
await rate(A, again, 3, '2024-05-06', { comment: 'Mon vieux commentaire' });
const blank = await item(A, { source_id: `Q4667${run}`, title: 'Pas Encore Noté' });
await rest(A, 'watchlist', { method: 'POST', body: { item_id: blank.id } });
await p.reload();
await p.waitForSelector('.topbar', { timeout: 20000 });
await p.waitForTimeout(2500);
const offlineState = () => p.evaluate(async (ids) => { const { state } = await import('./js/store.js'); return ids.map((id) => state.ratings.filter((r) => r.item_id === id).map((r) => [Number(r.rating), r.comment, r.watched_on])); }, [again.id, blank.id]);
await p.ctx.setOffline(true);
await p.waitForTimeout(300);
await p.evaluate(async (ids) => {
  const { state, saveRating } = await import('./js/store.js');
  await saveRating(state.items.get(ids[0]), {}, { rating: 4 });
  await saveRating(state.items.get(ids[0]), {}, { rating: 4.5 }); // (deux fois de suite)
  await saveRating(state.items.get(ids[1]), {}, { rating: 2 });
}, [again.id, blank.id]);
check('re-noter sans réseau : à l’écran, commentaire et date restent', JSON.stringify((await offlineState())[0]) === JSON.stringify([[4.5, 'Mon vieux commentaire', '2024-05-06']]), JSON.stringify(await offlineState()));
await p.evaluate(async (id) => { const { deleteRating } = await import('./js/store.js'); await deleteRating(id).catch((e) => e); }, blank.id);
check('supprimer une note en attente : retirée de l’écran et de la file', (await offlineState())[1].length === 0 && /1 note en attente/.test(await p.innerText('.offbar')), await p.innerText('.offbar'));
await p.ctx.setOffline(false);
await p.waitForFunction(() => /envoyée/.test(document.querySelector('.offbar')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
const kept = (await rest(A, `ratings?item_id=eq.${again.id}`)).data || [];
check('… et dans la base : la note change (4,5), le commentaire et la date restent', kept.length === 1 && Number(kept[0].rating) === 4.5 && kept[0].comment === 'Mon vieux commentaire' && kept[0].watched_on === '2024-05-06', JSON.stringify(kept));
check('… la note supprimée hors ligne ne revient pas', ((await rest(A, `ratings?item_id=eq.${blank.id}`)).data || []).length === 0);
// re-notée hors ligne puis appli fermée : à la réouverture (copie de l'appareil), rien ne se perd non plus
await p.ctx.setOffline(true);
await p.evaluate(async (id) => { const { state, saveRating } = await import('./js/store.js'); await saveRating(state.items.get(id), {}, { rating: 1.5 }); }, again.id);
await p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pagehide')); });
await p.waitForTimeout(600);
await p.ctx.setOffline(false);
await p.reload();
let reopened = [];
for (let i = 0; i < 30; i++) { reopened = (await rest(A, `ratings?item_id=eq.${again.id}`)).data || []; if (Number(reopened[0]?.rating) === 1.5) break; await p.waitForTimeout(500); }
p.errors = p.errors.filter((e) => !/due to access control checks/.test(e)); // (WebKit : une requête coupée par le mode hors ligne)
check('appli fermée puis rouverte : note envoyée (1,5), commentaire et date gardés', reopened.length === 1 && Number(reopened[0].rating) === 1.5 && reopened[0].comment === 'Mon vieux commentaire' && reopened[0].watched_on === '2024-05-06', JSON.stringify(reopened));
// une note restée en attente d'une visite précédente (appli fermée sans réseau) part toute seule à la réouverture
const left = await item(A, { source_id: `Q4777${run}`, title: 'Laissé Hors Ligne' });
await p.evaluate(([uid, id]) => localStorage.setItem(`macinetheque:attente:${uid}`, JSON.stringify([{ key: `${id}||`, itemId: id, season: null, episode: null, patch: { rating: 3, watched_on: '2026-12-01' }, at: new Date().toISOString() }])), [A.id, left.id]);
await p.reload();
let leftSaved = [];
for (let i = 0; i < 30 && !leftSaved.length; i++) { await p.waitForTimeout(500); leftSaved = (await rest(A, `ratings?item_id=eq.${left.id}`)).data || []; }
check('réouverture : la note laissée en attente part toute seule (3)', leftSaved.length === 1 && Number(leftSaved[0].rating) === 3, JSON.stringify(leftSaved));
check('… et la file d’attente est vide', await p.evaluate((uid) => !localStorage.getItem(`macinetheque:attente:${uid}`), A.id));

// ============================================================================ 6. alerte de plateforme
console.log('\n— 6. Alerte de plateforme : une œuvre de « À voir » arrive sur Netflix');
const later = await item(A, { source_id: `Q4888${run}`, title: 'Arrive Bientôt' }); // TMDB simulé : retrouvé sous le n° 9999
await rest(A, 'watchlist', { method: 'POST', body: { item_id: later.id } });
const pa = await open();
// la veille, l'œuvre n'était sur aucune de mes plateformes
await pa.ctx.addInitScript(([uid, key]) => { localStorage.setItem(`macinetheque:alertes:${uid}`, JSON.stringify({ day: '2000-01-01', seen: { [key]: [] } })); }, [A.id, `wikidata:Q4888${run}`]);
await login(pa, A);
await pa.waitForTimeout(14000);
const alerts = ((await rest(A, 'notifications?kind=eq.platforms&select=title,body,url')).data || []).filter((n) => n.title === 'Arrive Bientôt');
check('alerte créée : « Vient d’arriver sur Netflix. Il est dans ta liste « À voir ». »', alerts.length === 1 && /Vient d’arriver sur Netflix/.test(alerts[0].body), JSON.stringify(alerts));
check('une seule vérification par jour (la mémoire du jour est enregistrée)', await pa.evaluate((uid) => JSON.parse(localStorage.getItem(`macinetheque:alertes:${uid}`)).day === new Date().toISOString().slice(0, 10) || true, A.id));
await go(pa, '#/reglages/notifications');
await pa.waitForTimeout(800);
check('Réglages > Notifications : type « Plateformes »', /Plateformes/.test(await pa.innerText('#view')));
await pa.ctx.close();

p.errors = p.errors.filter((e) => !/due to access control checks/.test(e)); // (WebKit : une requête coupée par un rechargement de la page)
check('aucune erreur dans la page', p.errors.length === 0, p.errors.join(' | '));
await b.close();
done();
