// Tests navigateur de la V7, mission 1 (design sobre et mobile) : thème « Noir et blanc », aucun emoji,
// barre du bas à 5 onglets (Moi), Réglages et Profil en 2 onglets rangés comme sur l'iPhone (une page par
// catégorie, bouton retour partout), page Amis aérée et triée.
// Pile locale + comptes de test, sources de films coupées (jamais de vraies données).
//   WebKit (moteur de Safari, iPhone) :  PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/design/ui.test.mjs
//   Chromium (Android, ordinateur)    :  ENGINE=chromium DEVICE="Galaxy S24" …   (DEVICE vide = ordinateur)
//   Variables : DEVICE (« iPhone 17 Pro » par défaut), SCHEME (light | dark), SHOTS=dossier pour garder des captures.
import { createRequire } from 'node:module';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { cutOthers } from '../tmdb/fake.mjs';
import { SITE, badText } from '../social/ui.lib.mjs';

const { chromium, webkit, devices } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const ENGINE = process.env.ENGINE || 'chromium';
const DEVICE = process.env.DEVICE === undefined ? 'iPhone 17 Pro' : process.env.DEVICE;
const SCHEME = process.env.SCHEME || 'dark';
const run = Date.now().toString(36).slice(-5);
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

// emojis (pictogrammes en couleur) : aucun ne doit rester affiché ; ★ ☆ (caractères typographiques des notes) sont permis
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2607}-\u{26FF}\u{2700}-\u{27BF}\u{2B50}\u{2B06}\u{2194}-\u{21FF}\u{23E9}-\u{23FA}\u{FE0F}]/u;

// ---------------------------------------------------------------- comptes de test
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const A = await mk('paulin'), B = await mk('bastien'), C = await mk('chloe'), D = await mk('dora');
const friends = async (x, y) => { await rpc(x, 'friend_request', { target_pseudo: y.pseudo }); await rpc(y, 'friend_accept', { other: x.id }); };
for (const f of [D, C, B]) await friends(A, f); // ordre d'arrivée volontairement différent du tri attendu
const ALL = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: ALL } }); // B partage tout
await rest(C, 'friend_shares', { method: 'POST', body: { owner: C.id, friend: A.id, shares: { notes: true, recent: true, stats: true } } }); // C : 3
// D n'a rien choisi : ne partage rien. A a déjà choisi pour ses 3 amis (pas d'écran de choix pendant le test).
for (const f of [B, C, D]) await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: f.id, shares: null } });
const film = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `QD${run}`, type: 'film', title: 'Dune', year: 2021, genres: ['Science-fiction'], directors: [], actors: [], countries: ['États-Unis'] } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 4, watched_on: '2026-11-20' } });

// ---------------------------------------------------------------- navigateur
// (V7 mission 2 : pendant une transition, et pour le geste retour, la page d'avant reste dans le document,
//  cachée : les contrôles cherchent donc dans la page affichée, #view)
const b = await (ENGINE === 'webkit' ? webkit : chromium).launch();
async function open({ oldTheme = null, noSharingFn = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block' });
  if (oldTheme) await ctx.addInitScript((t) => { try { localStorage.setItem('macinetheque:theme', JSON.stringify(t)); } catch {} }, oldTheme);
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) p.errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver/i.test(m.text())) p.errors.push(m.text()); });
  await cutOthers(p);
  // « migration_v7_design pas encore collée » : la fonction de tri n'existe pas
  if (noSharingFn) await p.route(/rpc\/friends_sharing/, (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'function not found' }) }));
  return p;
}
async function login(p, u) {
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title, #view .empty', { timeout: 20000 });
}
const go = async (p, hash, selector) => { await p.evaluate((x) => { location.hash = x; }, hash); await p.waitForSelector(selector, { timeout: 15000 }); await p.waitForTimeout(400); };
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const shot = async (p, name, full = false) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png`, fullPage: full }); };
const emojisOn = (p) => p.evaluate((src) => { const re = new RegExp(src, 'u'); return [...document.body.innerText].filter((ch) => re.test(ch)).join(''); }, EMOJI.source);
const cssVar = (p, name) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const isGray = (hex) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex); if (!m) return false; const [r, g, bl] = m.slice(1).map((x) => parseInt(x, 16)); return Math.max(r, g, bl) - Math.min(r, g, bl) <= 6; };

// ============================================================================ 1. thème « Noir et blanc »
console.log('\n— 1. Thème « Noir et blanc » (aucune couleur d’accent) et passage des anciens thèmes');
const p = await open({ oldTheme: { preset: 'givre', accent: '#9ABAE6', mode: SCHEME } });
await login(p, A);
const theme = await p.evaluate(() => window.MCTheme.get());
check('ancien thème « Bleu givré » → « Noir et blanc », mode gardé', theme.preset === 'sobre' && theme.mode === SCHEME, JSON.stringify(theme));
for (const v of ['--accent', '--bg', '--surface', '--text', '--muted', '--accent-ink']) {
  const value = await cssVar(p, v);
  check(`${v} est un gris neutre (${value})`, isGray(value));
}
check(`mode ${SCHEME} appliqué`, (await p.evaluate(() => document.documentElement.dataset.mode)) === SCHEME);
const contrast = await p.evaluate(() => window.MCTheme.contrast(getComputedStyle(document.documentElement).getPropertyValue('--text').trim(), getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()));
check(`texte bien lisible (contraste ${contrast.toFixed(1)} ≥ 7)`, contrast >= 7);
await shot(p, '01-collection');

// ============================================================================ 2. navigation
console.log('\n— 2. Navigation : 5 onglets, « Moi » remplace la roue dentée et le bonhomme');
const phone = !!DEVICE && (devices[DEVICE]?.viewport?.width || 1280) < 860;
const navSel = phone ? '.nav--bottom' : '.nav--top';
const labels = await p.$$eval(`${navSel} .nav__link`, (n) => n.map((x) => x.getAttribute('aria-label')));
check(`barre ${phone ? 'du bas' : 'du haut'} : Collection, Pour toi, Amis, Stats, Moi`, labels.join(',') === 'Collection,Pour toi,Amis,Stats,Moi', labels.join(','));
check('plus de roue dentée ni de bonhomme dans l’en-tête', (await p.locator('.topbar__settings, .topbar__account').count()) === 0);
if (phone) {
  const bar = await p.locator('.nav--bottom').boundingBox();
  const vp = p.viewportSize();
  check('barre du bas collée en bas de l’écran', bar && Math.abs(bar.y + bar.height - vp.height) <= 2, JSON.stringify(bar));
  const sizes = await p.$$eval('.nav--bottom .nav__link', (n) => n.map((x) => x.getBoundingClientRect().width));
  check('5 onglets assez larges pour le doigt (≥ 44 px)', sizes.every((w) => w >= 44), sizes.map(Math.round).join(','));
}
await p.locator(`${navSel} .nav__link[aria-label="Moi"]`).click();
await p.waitForSelector('#view .subnav--two');
check('« Moi » ouvre Réglages, onglet actif', (await p.locator('#view .subnav--two [aria-current="page"]').textContent()) === 'Réglages');
check('« Moi » est l’onglet actif de la barre', await p.locator(`${navSel} .nav__link[aria-label="Moi"]`).evaluate((n) => n.classList.contains('is-active')));

// ============================================================================ 3. Réglages
console.log('\n— 3. Onglet Réglages : rangé comme sur l’iPhone (courte liste, une page par catégorie)');
await p.waitForSelector('#view .settings--home');
const cats = await p.$$eval('#view .settings--home .rowlink', (n) => n.map((x) => x.dataset.section || x.getAttribute('href')));
for (const id of ['apparence', 'notifications', 'objectif', 'statistiques', 'actualisation', 'compte', 'donnees', 'apropos']) check(`ligne « ${id} » présente`, cats.includes(id));
check('« Mon espace » : objectifs, listes, badges, import', ['#/listes', '#/badges', '#/importer'].every((x) => cats.includes(x)), cats.join(','));
check('rien n’est déplié sur la page principale (pas de thèmes, pas d’interrupteurs)', (await p.locator('#view .settings--home .swatch, #view .settings--home .switch, #view .settings--home .subs__grid').count()) === 0);
const homeH = await p.evaluate(() => document.documentElement.scrollHeight);
check(`page Réglages courte (${homeH} px)`, homeH < 1900, String(homeH));
check('valeur affichée à droite d’Apparence (« Noir et blanc · … »)', /Noir et blanc/.test(await p.locator('#view .rowlink[data-section="apparence"] .rowlink__value').textContent()));
check('Réglages : pas de débordement sur le côté', await noOverflow(p));
check('Réglages : aucun emoji', !(await emojisOn(p)), await emojisOn(p));
await shot(p, '02-reglages', true);
// Apparence : sa propre page, avec un retour
await p.locator('#view .rowlink[data-section="apparence"]').click();
await p.waitForSelector('#reglages-apparence .swatches-band');
check('Apparence s’ouvre sur sa page (#/reglages/apparence)', /#\/reglages\/apparence$/.test(p.url()), p.url());
check('page d’une catégorie : lien « Réglages » en haut, pas de sous-onglets', (await p.locator('#view .settings--page > .back').textContent()).includes('Réglages') && (await p.locator('#view .subnav--two').count()) === 0);
const band = await p.locator('#view .swatches-band').evaluate((n) => ({ scroll: n.scrollWidth, width: n.clientWidth, count: n.querySelectorAll('.swatch').length }));
check(`thèmes dans un bandeau qu’on fait défiler (${band.count} thèmes)`, band.count >= 11 && (!phone || band.scroll > band.width), JSON.stringify(band));
check('« Noir et blanc » coché', await p.locator('#view .swatch[data-preset="sobre"]').getAttribute('aria-checked') === 'true');
await shot(p, '02b-apparence');
await p.locator('#view .swatch[data-preset="givre"]').scrollIntoViewIfNeeded();
await p.locator('#view .swatch[data-preset="givre"]').click();
await p.waitForTimeout(300);
check('ancienne apparence « Bleu givré » toujours au choix (accent bleu)', !isGray(await cssVar(p, '--accent')));
await p.locator('#view .settings__actions .btn').first().click();
await p.waitForTimeout(300);
check('« Revenir au Noir et blanc »', (await p.evaluate(() => window.MCTheme.get().preset)) === 'sobre' && isGray(await cssVar(p, '--accent')));
await p.locator('#view .settings--page > .back').click();
await p.waitForSelector('#view .settings--home');
check('« ‹ Réglages » ramène à la liste, onglets de Moi revenus', /#\/reglages$/.test(p.url()) && (await p.locator('#view .subnav--two').count()) === 1, p.url());
// Statistiques : bilan de l'année désactivé par défaut, s'enregistre
await p.locator('#view .rowlink[data-section="statistiques"]').click();
await p.waitForSelector('#pref-year-recap', { state: 'attached' });
const recap = p.locator('#pref-year-recap');
check('« Ton année ciné » désactivé par défaut', !(await recap.isChecked()));
await p.locator('#view label[for="pref-year-recap"]').click();
await p.waitForTimeout(1200);
const prefs = (await rest(A, 'user_settings?select=prefs')).data[0]?.prefs || {};
check('« Ton année ciné » activé et enregistré dans la base', prefs.year_recap === true, JSON.stringify(prefs));
// Notifications : sa page (plus de longue liste dépliée dans Réglages)
await go(p, '#/reglages/notifications', '#reglages-notifications .panel');
check('Notifications : page à part avec retour', (await p.locator('#view .settings--page > .back').count()) === 1 && !(await emojisOn(p)) && await noOverflow(p));
await shot(p, '02c-notifications');
// anciennes adresses
await go(p, '#/compte', '#reglages-compte');
check('#/compte → page Compte (avec retour)', (await p.locator('#view .settings--page > .back').count()) === 1);
check('l’adresse du compte est affichée', (await p.locator('#view .account__email').textContent()) === A.email);
await go(p, '#/reglages?section=donnees', '#reglages-donnees');
check('#/reglages?section=donnees → page Mes données', (await p.locator('#reglages-donnees .data').count()) === 1);

// ============================================================================ 4. Profil
console.log('\n— 4. Onglet Profil : en-tête + courte liste, une page par réglage');
await go(p, '#/reglages', '#view .settings--home');
await p.locator('#view .subnav--two a', { hasText: 'Profil' }).click();
await p.waitForSelector('#view .me--home', { timeout: 15000 });
check('onglet Profil actif', (await p.locator('#view .subnav--two [aria-current="page"]').textContent()) === 'Profil');
check('mon pseudo en titre', (await p.locator('#view .me__head .page-title').textContent()) === A.pseudo);
const profRows = await p.$$eval('#view .me--home .rowlink', (n) => n.map((x) => x.dataset.section));
check('lignes : favoris, aperçu, partage, ami par ami, visibilité, fin d’année, bloqués', ['favoris', 'partage', 'ami-par-ami', 'visibilite', 'fin-annee', 'bloques'].every((x) => profRows.includes(x)), profRows.join(','));
check('rien n’est déplié sur le Profil', (await p.locator('#view .me--home .switch').count()) === 0);
check('Profil : pas de débordement', await noOverflow(p));
check('Profil : aucun emoji', !(await emojisOn(p)), await emojisOn(p));
await shot(p, '03-profil', true);
await p.locator('#view .rowlink[data-section="partage"]').click();
await p.waitForSelector('#profil-partage', { timeout: 15000 });
check('« Pour tous mes amis » : sa page, avec « ‹ Profil »', (await p.locator('#view .me--page > .back').textContent()).includes('Profil') && (await p.locator('#view .subnav--two').count()) === 0);
check('9 catégories avec une icône fine (aucun emoji)', (await p.locator('#profil-partage .privacy__emoji svg').count()) === 9);
check('« Mes statistiques » fait partie des choix', (await p.locator('#profil-partage .privacy__row', { hasText: 'Mes statistiques' }).count()) === 1);
await p.locator('#profil-partage label[for="share-stats"]').click();
await p.waitForTimeout(1200);
check('catégorie « statistiques » partagée → enregistrée', (await rest(A, `profiles?user_id=eq.${A.id}&select=share_stats`)).data[0]?.share_stats === true);
await shot(p, '03b-partage');
await p.locator('#view .me--page > .back').click();
await p.waitForSelector('#view .me--home');
check('« ‹ Profil » ramène à la liste du Profil', /#\/profil$/.test(p.url()), p.url());
await p.locator('#view .rowlink[data-section="fin-annee"]').click();
await p.waitForSelector('#view label[for="pref-year-ranking"]');
await p.locator('#view label[for="pref-year-ranking"]').click();
await p.waitForTimeout(1200);
const prefs2 = (await rest(A, 'user_settings?select=prefs')).data[0]?.prefs || {};
check('classement de fin d’année activé (et bilan gardé)', prefs2.year_ranking === true && prefs2.year_recap === true, JSON.stringify(prefs2));
await go(p, '#/profil/ami-par-ami', '#profil-ami-par-ami');
check('« Ami par ami » : page à part', (await p.locator('#profil-ami-par-ami .person').count()) === 3);
await go(p, '#/confidentialite', '#profil-partage');
check('#/confidentialite → « Pour tous mes amis »', (await p.locator('#view .me--page > .back').count()) === 1);
await p.locator('#view [data-testid="preview"]').click();
await p.waitForSelector('#view .profile__preview');
check('« Voir mon profil comme un ami » : aperçu, sans les onglets de Moi', (await p.locator('#view .subnav--two').count()) === 0);

// ============================================================================ 4b. bouton retour partout
console.log('\n— 4b. Un bouton retour sur chaque page ouverte depuis Moi (et Notifications, Mes refus, Carte des goûts)');
for (const [hash, label] of [['#/objectifs', 'Réglages'], ['#/listes', 'Réglages'], ['#/badges', 'Réglages'], ['#/importer', 'Réglages'], ['#/notifications', 'Collection'], ['#/refus', 'Pour toi'], ['#/gouts', 'Pour toi']]) {
  const r = await p.context().newPage(); // adresse ouverte directement (nouvel onglet, même session) : le retour mène à la page parente
  await r.goto(`${SITE}${hash}`);
  await r.waitForSelector('#view .back', { timeout: 20000 });
  const text = (await r.locator('#view .back').first().textContent()).trim();
  check(`${hash} : bouton retour « ${label} »`, text === label, text);
  await r.close();
}
await go(p, '#/reglages', '#view .settings--home');
await p.locator('#view .rowlink[href="#/objectifs"]').click();
await p.waitForSelector('#view .back');
await shot(p, '05-objectifs');
await p.locator('#view .back').first().click();
await p.waitForSelector('#view .settings--home');
check('Objectifs → « ‹ Réglages » revient aux Réglages', /#\/reglages$/.test(p.url()), p.url());
await go(p, '#/profil', '#view .me--home');
await go(p, '#/objectifs', '#view .back');
check('ouvert depuis le Profil : le bouton s’appelle « Retour »', (await p.locator('#view .back').first().textContent()).trim() === 'Retour');
await p.locator('#view .back').first().click();
await p.waitForSelector('#view .me--home');
check('« Retour » ramène au Profil', /#\/profil$/.test(p.url()), p.url());

// ============================================================================ 5. Amis
console.log('\n— 5. Page Amis : aérée, triée (qui me partage le plus en haut)');
await go(p, '#/amis', '#view .friend-row');
await p.waitForTimeout(600);
const order = await p.$$eval('#view .friend-row__name', (n) => n.map((x) => x.textContent));
check('ordre : Bastien (tout) > Chloé (3) > Dora (rien)', order.join(',') === [B.pseudo, C.pseudo, D.pseudo].join(','), order.join(','));
const lines = await p.$$eval('#view .friend-row__line', (n) => n.map((x) => x.textContent));
check('« Te partage tout » / « 3 catégories » / « rien »', lines[0] === 'Te partage tout' && /3 catégories sur 9/.test(lines[1]) && lines[2] === 'Ne te partage rien', lines.join(' | '));
const rowH = await p.$$eval('#view .friend-row__link', (n) => n.map((x) => x.getBoundingClientRect().height));
check('lignes aérées (≥ 64 px de haut)', rowH.every((v) => v >= 64), rowH.map(Math.round).join(','));
const noteSize = await p.locator('#view .friend-row__sees').first().evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
check(`infos de confidentialité en petit (${noteSize} px)`, noteSize <= 13);
check('plus de gros bloc « Ce que mes amis voient » : un simple raccourci', (await p.locator('#view .friends__top').count()) === 0 && (await p.locator('#view .friends__privacy').count()) === 1);
check('« Retirer » caché derrière « … »', !(await p.locator('#view .friend-row__menu').first().isVisible()));
await p.locator('#view .friend-row__more').first().click();
check('« … » montre Retirer et Bloquer', await p.locator('#view .friend-row__menu').first().isVisible() && (await p.locator('#view .friend-row__menu').first().locator('button').count()) === 2);
check('Amis : pas de débordement', await noOverflow(p));
check('Amis : aucun emoji', !(await emojisOn(p)), await emojisOn(p));
await shot(p, '04-amis');
await p.locator('#view .friend-row__link').first().click();
await p.waitForSelector('#view .profile__head');
check('toucher la ligne ouvre le profil de l’ami (onglet Amis actif)', /#\/profil\//.test(p.url()) && await p.locator(`${navSel} .nav__link[aria-label="Amis"]`).evaluate((n) => n.classList.contains('is-active')));

// ============================================================================ 6. toutes les pages : sans emoji, sans débordement
console.log('\n— 6. Toutes les pages principales : aucun emoji, rien qui dépasse');
for (const [hash, sel] of [['#/', '#view .card__title'], ['#/pour-toi', '#view .subnav'], ['#/stats', '#view .subnav'], ['#/recaps', '#view .subnav'], ['#/listes', '#view .page-title'], ['#/badges', '#view .page-title'], ['#/objectifs', '#view .page-title'], [`#/oeuvre/wikidata/QD${run}`, '#view .item__title'], ['#/notifications', '#view .page-title']]) {
  await go(p, hash, sel);
  const e = await emojisOn(p);
  check(`${hash} : aucun emoji, pas de débordement`, !e && await noOverflow(p), e);
}
// formulaire de liste : choix d'une icône fine
await go(p, '#/listes', '#view .page-title');
await p.locator('#view button', { hasText: /Nouvelle liste|Créer/ }).first().click();
await p.waitForSelector('.emojis__btn');
check('nouvelle liste : 12 icônes fines au choix, aucun emoji', (await p.locator('.emojis__btn svg').count()) === 12 && !(await emojisOn(p)));
await p.locator('.modal__form input').first().fill('Soirées frissons');
await p.locator('.emojis__btn[aria-label="Fantôme"]').click();
await p.locator('.modal__form button[type=submit]').click();
await p.waitForTimeout(1200);
const list = (await rest(A, 'lists?select=name,emoji')).data.find((l) => l.name === 'Soirées frissons');
check('icône de la liste enregistrée (« ghost »)', list?.emoji === 'ghost', JSON.stringify(list));
check('aucun texte « null / undefined »', !(await badText(p)).length);
check('aucune erreur JavaScript', !p.errors.length, p.errors.join(' | '));
await p.context().close();

// ============================================================================ 7. sans la migration V7 « design »
console.log('\n— 7. Sans migration_v7_design.sql : la page Amis est triée quand même');
const q = await open({ noSharingFn: true });
await login(q, A);
await go(q, '#/amis', '#view .friend-row');
await q.waitForTimeout(800);
const order2 = await q.$$eval('#view .friend-row__name', (n) => n.map((x) => x.textContent));
check('même ordre sans la fonction de tri (repli)', order2.join(',') === [B.pseudo, C.pseudo, D.pseudo].join(','), order2.join(','));
check('aucune erreur JavaScript (repli)', !q.errors.length, q.errors.join(' | '));
await q.context().close();

// ============================================================================ 8. base : la fonction de tri ne montre rien de privé
console.log('\n— 8. Base : friends_sharing ne renvoie que mes amis et des nombres');
const rows = (await rpc(A, 'friends_sharing')).data;
check('3 amis, nombres 9 / 3 / 0', Array.isArray(rows) && rows.length === 3 && rows.find((r) => r.friend === B.id)?.shared === 9 && rows.find((r) => r.friend === C.id)?.shared === 3 && rows.find((r) => r.friend === D.id)?.shared === 0, JSON.stringify(rows));
const E = await mk('eve');
const rowsE = (await rpc(E, 'friends_sharing')).data;
check('quelqu’un sans ami ne voit personne', Array.isArray(rowsE) && rowsE.length === 0, JSON.stringify(rowsE));
const anon = await rpc(null, 'friends_sharing');
check('visiteur non connecté : refusé', anon.status >= 400 || (Array.isArray(anon.data) && !anon.data.length), JSON.stringify(anon));

await b.close();
done();
