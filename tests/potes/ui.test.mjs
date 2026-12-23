// V8 mission 4 : recommander à un ami, soirée ciné, « avec qui, où », bandeau « au cinéma »,
// « Tu te souviens ? » dans les récaps, interrupteurs, et le site SANS la migration.
// Pile locale + comptes de test ; faux TMDB (tests/tmdb/fake.mjs), aucune vraie donnée.
//   iPhone (moteur de Safari) : PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit KEYS_FILE=…/keys.env node tests/potes/ui.test.mjs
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
console.log(`\nMoteur : ${ENGINE} · appareil : ${DEVICE || 'ordinateur'} · mode ${SCHEME}`);

const qid = (id) => `Q${9100000 + id}`;
const QIDS = Object.fromEntries(WORLD.movies.map((m) => [m.id, qid(m.id)]));
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const day = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const thisYear = Number(day(0).slice(0, 4));
const addItem = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: [], actors: [], countries: ['France'], year: 2010, runtime: 110, credits_at: new Date().toISOString(), poster_url: null, ...o } })).data[0];
const rate = (u, it, rating, watched_on) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on } });
const film = (id, extra = {}) => { const m = WORLD.movies.find((x) => x.id === id); return { source: 'wikidata', source_id: qid(id), type: 'film', title: m.title, year: Number(m.release_date.slice(0, 4)), ...extra }; };

// ---------------------------------------------------------------- les données
const [A, L, S] = await Promise.all(['paul', 'leo', 'seul'].map(mk));
await rpc(A, 'friend_request', { target_pseudo: L.pseudo }); await rpc(L, 'friend_accept', { other: A.id });
for (const [o, f] of [[A, L], [L, A]]) await rest(o, 'friend_shares', { method: 'POST', body: { owner: o.id, friend: f.id, shares: null } });
await rate(A, await addItem(A, film(101)), 4, day(20));
// le mois dernier (récap prêt) et le même mois un an plus tôt (souvenir)
const last = new Date(Date.UTC(thisYear, Number(day(0).slice(5, 7)) - 2, 14)).toISOString().slice(0, 10);
const yearAgo = `${Number(last.slice(0, 4)) - 1}${last.slice(4)}`;
await rate(A, await addItem(A, film(103)), 4, last);
await rate(A, await addItem(A, film(102)), 5, yearAgo);
// À voir : un film sorti il y a 3 jours, un autre pas encore sorti, un vieux
const wish = async (id, extra) => { const it = await addItem(A, film(id, extra)); await rest(A, 'watchlist', { method: 'POST', body: { item_id: it.id, added_at: `${thisYear - 1}-03-04T10:00:00Z` } }); };
await wish(207, { title: 'Sunshine Test', year: thisYear }); await wish(208, { year: thisYear }); await wish(204);
const CINEMA = { 207: day(3), 208: day(-20) };

const b = sansGuide(await (ENGINE === 'webkit' ? webkit : chromium).launch());
const errors = [];
async function open(u, { noMigration = false } = {}) {
  const ctx = await b.newContext({ ...(DEVICE ? devices[DEVICE] : { viewport: { width: 1280, height: 900 } }), colorScheme: SCHEME, serviceWorkers: 'block', locale: 'fr-FR', timezoneId: 'Europe/Paris' });
  await ctx.addInitScript((mode) => { try { localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode, v: 7 })); } catch {} navigator.share = undefined; }, SCHEME);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { if (!/ResizeObserver/.test(e.message)) errors.push(e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|favicon|404|wikidata|tvmaze|itunes|jikan|translate|mymemory|realtime|websocket|ResizeObserver|Load failed|Failed to fetch|NetworkError/i.test(m.text())) errors.push(m.text()); });
  await cutOthers(p);
  await installFake(p, { qids: QIDS, cinema: CINEMA });
  if (noMigration) { // base sans migration_v8_potes.sql
    const names = /\/rpc\/(potes_ready|recommend_work|my_recos|recos_seen|night_\w+|my_nights)(\?|$)/;
    p.asked = [];
    await p.route(names, (route) => { p.asked.push(new URL(route.request().url()).pathname.split('/').pop()); return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }) }); });
    await p.route(/\/rest\/v1\/ratings/, (route) => (/seen_w/.test(route.request().postData() || '') ? (p.asked.push('seen_with'), route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST204', message: 'column does not exist' }) })) : route.fallback()));
  }
  await p.goto(SITE);
  await p.fill('#auth-email', u.email);
  await p.fill('#auth-password', 'motdepasse123');
  await p.click('button[type=submit]');
  await p.waitForSelector('.topbar', { timeout: 20000 });
  await p.waitForSelector('#view .card__title, #view .empty', { timeout: 20000 });
  p.go = async (hash, selector) => { await p.evaluate((x) => { location.hash = x; }, hash); if (selector) await p.waitForSelector(selector, { timeout: 30000 }); await p.waitForTimeout(600); };
  p.shot = async (name) => { if (process.env.SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${process.env.SHOTS}/${name}-${SCHEME}.png` }); } };
  p.fits = () => p.evaluate(() => { const x = document.querySelector('body > .modal.is-visible .modal__panel'); return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && (!x || x.scrollWidth <= x.clientWidth + 1); });
  return p;
}
const SHEET = 'body > .modal.is-visible .sheet';
const p = await open(A);
const text = (sel, page = p) => page.locator(sel).first().innerText();
const gone = (page = p) => page.waitForSelector('body > .modal', { state: 'detached' });

console.log('— 1. recommander à un ami');
await p.go(`#/oeuvre/wikidata/${qid(101)}`, '#view .item__actions');
check('la fiche n’a aucun bouton en plus', !/Recommander/.test(await text('#view .item__actions')));
await p.locator('#view .item__actions button', { hasText: 'Partager' }).click();
await p.waitForSelector(SHEET);
check('« Partager Inception Test » : 2 lignes', /Partager Inception Test/.test(await text(SHEET)) && (await p.locator(`${SHEET} .prow`).count()) === 2 && /Messages, WhatsApp/.test(await text(SHEET)) && /Dans MaCinéthèque/.test(await text(SHEET)));
await p.shot('1-partager');
await p.locator(`${SHEET} .prow`, { hasText: 'Recommander' }).click();
await p.waitForSelector(`${SHEET} .tn-mate`);
check('« Recommander… à » : Léo déjà coché (seul ami), bouton « Envoyer à »', (await p.locator(`${SHEET} .tn-mate[aria-pressed=true]`).count()) === 1 && (await text(`${SHEET} .btn--primary`)) === `Envoyer à ${L.pseudo}`, await text(SHEET));
await p.locator(`${SHEET} .tn-mate`).click();
check('décoché : bouton éteint', await p.locator(`${SHEET} .btn--primary`).isDisabled());
await p.locator(`${SHEET} .tn-mate`).click();
await p.fill(`${SHEET} input`, 'Regarde la fin sans pause.');
check('pas de débordement', await p.fits());
await p.shot('2-recommander');
await p.locator(`${SHEET} .btn--primary`).click();
await gone();
check('envoyé : la feuille se ferme, message', (await rpc(L, 'my_recos')).data[0]?.message === 'Regarde la fin sans pause.' && /Recommandé à/.test(await p.evaluate(() => document.body.innerText)));
check('on est toujours sur la fiche', (await p.evaluate(() => location.hash)).includes(qid(101)));

const q = await open(L);
await q.go('#/amis', '#view .recos .prow');
check('chez Léo, dans Amis : UNE ligne « 1 film recommandé / Inception Test, par… »', (await q.locator('.recos .prow').count()) === 1 && /1 film recommandé\s+Inception Test, par paul/.test(await text('.recos', q)), await text('.recos', q));
await q.shot('3-amis');
await q.locator('.recos .prow').click();
await q.waitForSelector(`${SHEET} a.prow`);
check('la liste montre le petit mot', /« Regarde la fin sans pause\. »/.test(await text(SHEET, q)));
await q.shot('4-recos');
await q.locator(`${SHEET} a.prow`).click();
await q.waitForSelector('#view .item__title, #view .item__actions');
await gone(q);
await q.waitForTimeout(500);
check('toucher ouvre la fiche et la marque vue', (await rpc(L, 'my_recos')).data.length === 0 && (await q.evaluate(() => location.hash)).includes(qid(101)));
await q.go('#/amis', '#view .friends__list');
check('tout est vu : la ligne disparaît', (await q.locator('.recos .prow').count()) === 0);
await q.go('#/pour-toi');
check('rien dans Pour toi', !/recommand[ée]+ par|te recommande/i.test(await text('#view', q)));

console.log('— 2. soirée ciné');
await p.go('#/ce-soir', '#view .tn-seg');
check('en « Seul » : rien du tout', (await p.locator('.night-line').count()) === 0 && !/Soirée ciné/i.test(await text('#view')));
await p.locator('.tn-seg button', { hasText: 'Entre potes' }).click();
await p.waitForSelector('.night-line');
check('« Entre potes » : une petite ligne tout en bas', /Soirée ciné\s+Faire voter tes potes/.test(await text('.night-line')) && await p.evaluate(() => document.querySelector('.tonight-page').lastElementChild.classList.contains('night-line')));
await p.waitForFunction(() => !/Préparation des idées/.test(document.querySelector('.tonight-page')?.innerText || ''), null, { timeout: 60000 });
await p.waitForTimeout(800);
await p.evaluate(() => document.querySelector('.night-line').scrollIntoView({ block: 'end' }));
await p.shot('5-ce-soir');
await p.locator('.night-line .prow').click();
await p.waitForSelector(`${SHEET} .night-slot`);
check('« Nouvelle soirée ciné » : 3 cases, dates, « Inviter » éteint', (await p.locator(`${SHEET} .night-slot`).count()) === 3 && (await p.locator(`${SHEET} .chipbtn[aria-pressed=true]`).count()) === 1 && await p.locator(`${SHEET} .btn--primary`).isDisabled(), await text(SHEET));
await p.locator(`${SHEET} .night-slot`).first().click();
await p.waitForSelector(`${SHEET} .night-pick__item`);
check('ma liste « À voir » d’abord (3 films)', (await p.locator(`${SHEET} .night-pick__item`).count()) === 3);
await p.shot('6-choisir');
await p.locator(`${SHEET} .night-pick__item`, { hasText: 'Heat' }).click();
await p.waitForSelector(`${SHEET} .night-film`);
await p.locator(`${SHEET} .night-slot`).first().click();
check('un film déjà pris n’est plus proposé', (await p.locator(`${SHEET} .night-pick__item`).count()) === 2);
await p.fill(`${SHEET} input[type=search]`, 'Paprika Test');
await p.waitForFunction(() => /Paprika Test/.test(document.querySelector('body > .modal .night-pick')?.innerText || ''), null, { timeout: 20000 });
await p.locator(`${SHEET} .night-pick__item`, { hasText: 'Paprika' }).first().click();
await p.locator(`${SHEET} .night-slot`).first().click();
await p.locator(`${SHEET} .night-pick__item`, { hasText: 'Sunshine' }).click();
await p.waitForSelector(`${SHEET} .night-film:nth-child(3)`);
await p.locator(`${SHEET} .chipbtn`, { hasText: 'Demain 20 h 30' }).click();
check('tout est rempli : « Inviter » s’allume', await p.locator(`${SHEET} .btn--primary`).isEnabled() && await p.fits());
await p.shot('7-nouvelle-soiree');
await p.locator(`${SHEET} .btn--primary`).click();
await gone();
await p.waitForFunction(() => /Ta soirée ciné/.test(document.querySelector('.night-line')?.innerText || ''));
check('elle apparaît dans la ligne', /À toi de voter · Demain 20 h 30/.test(await text('.night-line')), await text('.night-line'));

const note = (await rest(L, 'notifications?kind=eq.soiree')).data[0];
await q.go(note.url, SHEET);
await q.waitForSelector(`${SHEET} .night-vote`);
check('Léo touche la notification : le vote s’ouvre', new RegExp(`Soirée ciné de ${A.pseudo}`).test(await text(SHEET, q)) && /Demain 20 h 30 · vote ouvert jusqu’à 18 h/.test(await text(SHEET, q)) && /Personne n’a encore voté/.test(await text(SHEET, q)), await text(SHEET, q));
await q.locator(`${SHEET} .night-vote`, { hasText: 'Heat' }).click();
check('film choisi entouré, bouton « Voter pour Heat Test »', (await q.locator(`${SHEET} .night-vote[aria-pressed=true]`).count()) === 1 && (await text(`${SHEET} .btn--primary`, q)) === 'Voter pour Heat Test');
await q.locator(`${SHEET} .btn--primary`).click();
await q.waitForFunction(() => /Tu as voté pour Heat Test/.test(document.querySelector('body > .modal')?.innerText || ''));
check('« Tu as voté, on attend… » et modifiable', new RegExp(`Tu as voté, on attend ${A.pseudo}`).test(await text(SHEET, q)) && /changer d’avis/.test(await text(SHEET, q)), await text(SHEET, q));
check('pas de débordement', await q.fits());
await q.shot('8-vote');
check('adresse redevenue simple (pas de réouverture au rechargement)', (await q.evaluate(() => location.hash)) === '#/ce-soir');
await q.locator(`${SHEET} .night-vote`, { hasText: 'Paprika' }).click();
await q.locator(`${SHEET} .btn--primary`).click();
await q.waitForFunction(() => /Tu as voté pour Paprika/.test(document.querySelector('body > .modal')?.innerText || ''));
await p.locator('.night-line .prow').first().click();
await p.waitForSelector(`${SHEET} .night-vote`);
await p.waitForFunction(() => /a voté/.test(document.querySelector('body > .modal .night-who')?.innerText || ''), null, { timeout: 5000 }).catch(() => {});
check('je vois que Léo a voté, pas pour quoi', new RegExp(`${L.pseudo} a voté, on attend toi`, 'i').test(await text(SHEET)) && !/1 vote/.test(await text(SHEET)), await text(SHEET));
await p.locator(`${SHEET} .night-vote`, { hasText: 'Paprika' }).click();
await p.locator(`${SHEET} .btn--primary`).click();
await p.waitForSelector(`${SHEET} .night-win`);
check('tout le monde a voté : « Paprika Test gagne », avec Léo, barres', /Paprika Test gagne/.test(await text(SHEET)) && new RegExp(`Demain 20 h 30, avec ${L.pseudo}`).test(await text(SHEET)) && /2 votes/.test(await text(SHEET)) && /l’organisateur qui tranche/.test(await text(SHEET)), await text(SHEET));
check('pas de débordement', await p.fits());
await p.shot('9-resultat');
await p.keyboard.press('Escape');
await gone();

console.log('— 3. avec qui, où');
await p.go(`#/oeuvre/wikidata/${qid(101)}`, '#view .rating .ww');
check('replié : une seule petite ligne', (await text('#view .rating .ww')).trim() === 'Ajouter avec qui, où');
await p.locator('#view .ww__toggle').click();
await p.waitForFunction((x) => document.querySelector('#view .ww')?.innerText.includes(x), L.pseudo);
check('déplié : amis, Famille, Maison, Cinéma, Autre', ['Avec qui', 'Famille', 'Où', 'Maison', 'Cinéma', 'Autre'].every((x) => x) && /Famille[\s\S]*Autre[\s\S]*Maison[\s\S]*Cinéma[\s\S]*Autre/.test(await text('#view .ww')) && /Une seule des deux infos suffit/.test(await text('#view .ww')));
await p.locator('#view .ww .chipbtn', { hasText: L.pseudo }).click();
await p.locator('#view .ww .chipbtn', { hasText: 'Cinéma' }).click();
await p.locator('#view .ww').scrollIntoViewIfNeeded();
check('pas de débordement', await p.fits());
await p.shot('10-avec-qui');
const saved = async () => (await rest(A, `ratings?select=rating,seen_with,seen_where,items!inner(source_id)&items.source_id=eq.${qid(101)}`)).data[0];
await p.waitForTimeout(2600);
let row = await saved();
check('un seul enregistrement, note intacte', row.rating === 4 && row.seen_with?.[0] === L.pseudo && row.seen_where === 'Cinéma', JSON.stringify(row));
await p.locator('#view .ww .chipbtn', { hasText: 'Autre' }).first().click();
await p.locator('#view .ww__other').fill('Mamie');
await p.locator('#view .ww__other').press('Enter');
await p.go('#/', '#view .card__title'); // on quitte tout de suite : rien ne se perd
await p.waitForTimeout(1200);
row = await saved();
check('mot libre « Mamie », gardé même en quittant la page aussitôt', row.seen_with?.includes('Mamie') && row.seen_with.length === 2, JSON.stringify(row));
await p.go(`#/oeuvre/wikidata/${qid(101)}`, '#view .rating .ww');
check('au retour : résumé en une ligne', (await text('#view .ww')).trim() === `Avec ${L.pseudo} et Mamie · Cinéma`, await text('#view .ww'));
await p.go(`#/oeuvre/wikidata/${qid(204)}`, '#view .rating');
check('œuvre pas encore vue : pas de ligne', !(await p.locator('#view .rating .ww').isVisible()));
await p.go('#/stats', '#view .stats-with');
check('stats : « Vu le plus avec » et « Au cinéma »', /Vu le plus avec\s+\S+\s+1 film[\s\S]*Au cinéma\s+1\s+film cette année/i.test(await text('.stats-with')), await text('.stats-with'));
await p.locator('.stats-with').scrollIntoViewIfNeeded();
await p.shot('11-stats');

console.log('— 4. au cinéma, souvenirs, réglages');
await p.go('#/a-voir', '#view .cine .prow');
const banner = await text('#view .cine');
const weekday = new Date(`${day(3)}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long' });
check('bandeau en haut de À voir, un seul film', (await p.locator('#view .cine .prow').count()) === 1 && banner.includes('Sunshine Test est au cinéma') && banner.includes(`Sorti ${weekday}, dans ta liste depuis mars ${thisYear - 1}`), banner);
check('au-dessus de la liste', await p.evaluate(() => document.querySelector('.cine').getBoundingClientRect().top < document.querySelector('.watch-grid').getBoundingClientRect().top) && await p.fits());
await p.shot('12-au-cine');
await p.go('#/recaps', '#view .recap, #view .recaps__grid, #view button');
await p.go(`#/recaps?ouvrir=month:${last.slice(0, 7)}`, '.story.is-visible');
const total = Number(/sur (\d+)/.exec(await text('.story__nav-pos'))[1]);
const screens = [];
for (let i = 0; i < total; i += 1) {
  const name = await p.evaluate(() => document.querySelector('.story').dataset.screen);
  screens.push(name);
  if (name === 'memory') { check('« Tu te souviens ? Il y a un an… Tu notais Interstellar Test »', /Tu te souviens \?[\s\S]*Il y a un an, le 14 \S+ \d{4}[\s\S]*Tu notais Interstellar Test/.test(await text('.story__stage')), await text('.story__stage')); await p.shot('13-souvenir'); }
  if (i < total - 1) { await p.locator('[data-story=next]').click(); await p.waitForTimeout(80); }
}
check('la page souvenir est juste avant la fin', screens.at(-2) === 'memory' && screens.at(-1) === 'summary', screens.join(','));
await p.locator('.story__close').click();
await p.go('#/reglages/statistiques', '#pref-recap-memories');
check('réglage « Tu te souviens ? » allumé au départ', await p.locator('#pref-recap-memories').isChecked());
await p.locator('label[for=pref-recap-memories]').click();
await p.waitForTimeout(700);
await p.go(`#/recaps?ouvrir=month:${last.slice(0, 7)}`, '.story.is-visible');
check('coupé : plus de page souvenir', Number(/sur (\d+)/.exec(await text('.story__nav-pos'))[1]) === total - 1);
await p.locator('.story__close').click();
await p.go('#/reglages/notifications', '#view .switch__input');
const kinds = await text('#view');
check('interrupteurs : Recommandations, Soirée ciné, Sorties au cinéma, Plateformes', ['Recommandations', 'Soirée ciné', 'Sorties au cinéma', 'Plateformes'].every((x) => kinds.includes(x)), kinds.slice(0, 500));
await p.shot('14-rappels');
for (const page of [p, q]) check('aucun texte cassé', !(await badText(page)).length, (await badText(page)).join());

console.log('— 5. sans ami, puis sans la migration');
await rate(S, await addItem(S, film(101)), 4, day(2));
const s = await open(S);
await s.go(`#/oeuvre/wikidata/${qid(101)}`, '#view .item__actions');
await s.locator('#view .item__actions button', { hasText: 'Partager' }).click();
await s.locator(`${SHEET} .prow`, { hasText: 'Recommander' }).click();
await s.waitForSelector(`${SHEET} a[href="#/amis"]`);
check('sans ami : on propose d’en ajouter un', /Ajouter un ami/.test(await text(SHEET, s)));
await s.context().close();
const w = await open(A, { noMigration: true });
await w.go(`#/oeuvre/wikidata/${qid(101)}`, '#view .rating');
check('sans la migration : pas de « avec qui, où »', (await w.locator('.ww').count()) === 0);
await w.locator('#view .item__actions button', { hasText: 'Partager' }).click();
await w.waitForTimeout(500);
check('« Partager » marche comme avant (pas de feuille)', (await w.locator('body > .modal').count()) === 0);
await w.locator('#view .rating .stars').first().scrollIntoViewIfNeeded();
await w.locator('#view .rating textarea').fill('Un avis');
await w.locator('#view .rating textarea').blur();
await w.waitForTimeout(1500);
check('noter et commenter marche', (await rest(A, `ratings?select=comment,seen_where,items!inner(source_id)&items.source_id=eq.${qid(101)}`)).data[0].comment === 'Un avis');
await w.go('#/amis', '#view .friends__list');
await w.go('#/ce-soir', '#view .tn-seg');
await w.locator('.tn-seg button', { hasText: 'Entre potes' }).click();
await w.waitForTimeout(900);
check('Ce soir « Entre potes » : pas de soirée ciné', (await w.locator('.night-line').count()) === 0);
await w.go('#/stats', '#view .stats-tabs');
check('stats : pas de carte vide', (await w.locator('.stats-with').count()) === 0);
await w.go('#/reglages/notifications', '#view .switch__input');
check('réglages : pas d’interrupteur sans effet, « Sorties au cinéma » bien là', !/Recommandations|Soirée ciné/.test(await text('#view', w)) && /Sorties au cinéma/.test(await text('#view', w)));
await w.go('#/a-voir', '#view .cine .prow');
check('le bandeau « au cinéma » marche sans la migration', true);
check('seule question posée à la base : potes_ready', new Set(w.asked).size === 1 && w.asked[0] === 'potes_ready', w.asked.join());
check('aucun texte cassé', !(await badText(w)).length);
check('aucune erreur JavaScript', errors.length === 0, errors.join(' | '));
await b.close();
done();
