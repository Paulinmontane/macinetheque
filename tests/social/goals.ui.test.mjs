// Tests navigateur V5 : célébrations (6a), objectifs et défis (6b), « Mes amis ont aimé » (5c, V6).
import { user, rest, rpc, check, done } from './lib.mjs';
import { browser, open, login, badText, SITE } from './ui.lib.mjs';
import fs from 'node:fs';
const CSS = fs.readFileSync(new URL('../../css/goals.css', import.meta.url), 'utf8');
const shots = process.env.SHOTS_DIR || '/tmp/macinetheque-shots'; fs.mkdirSync(shots, { recursive: true });
const run = Date.now().toString(36).slice(-5);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const all = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const A = await mk('paul'), B = await mk('jorys'), C = await mk('romain');
for (const F of [B, C]) {
  await rpc(A, 'friend_request', { target_pseudo: F.pseudo }); await rpc(F, 'friend_accept', { other: A.id });
  await rest(F, 'friend_shares', { method: 'POST', body: { owner: F.id, friend: A.id, shares: all } });
  await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: F.id, shares: all } });
}
const item = async (u, body) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body })).data[0];
const rate = (u, it, extra) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, ...extra } });
// A : Dark (S1E1 vu), Dune noté 4 en novembre, objectif V4 de 10 films
const dark = await item(A, { source: 'tvmaze', source_id: '17861', type: 'serie', title: 'Dark', seasons_meta: { 1: [[1, 50], [2, 50]], 2: [[1, 40]] } });
await rate(A, dark, { season: 1, episode: 1, rating: 4, watched_on: '2026-11-25' });
const dune = await item(A, { source: 'wikidata', source_id: `QD${run}`, type: 'film', title: 'Dune', year: 2021 });
await rate(A, dune, { rating: 4, watched_on: '2026-11-20' });
await rest(A, 'user_settings', { method: 'POST', body: { user_id: A.id, prefs: { goal: { films: 10 } } } });
// B et C : Dune noté 4 (compatibilité 100 %), Interstellar noté 5 (A ne l'a pas vu)
for (const F of [B, C]) {
  await rate(F, await item(F, { source: 'wikidata', source_id: `QD${run}`, type: 'film', title: 'Dune', year: 2021 }), { rating: 4, watched_on: '2026-11-01' });
  await rate(F, await item(F, { source: 'wikidata', source_id: `QI${run}`, type: 'film', title: 'Interstellar', year: 2014, genres: ['Science-fiction'] }), { rating: 5, watched_on: '2026-11-02' });
}

const b = await browser();
const p = await open(b);
await login(p, A);
await p.addStyleTag({ content: CSS });
await p.waitForTimeout(2500);
const goals0 = (await rest(A, 'goals')).data;
check('objectif V4 repris une fois en « films / an »', goals0.length === 1 && goals0[0].kind === 'films' && goals0[0].period === 'year' && goals0[0].target === 10, JSON.stringify(goals0));
check('… et retenu dans les préférences', (await rest(A, 'user_settings')).data[0]?.prefs?.goalsMigrated === true);

// ---- 6a : saison 1 terminée
const save = (target, patch, data = null) => p.evaluate(async ([target, patch, data]) => {
  const s = await import('/js/store.js'); const c = await import('/js/ui/confirm.js');
  const it = data || [...s.state.items.values()].find((i) => i.title === 'Dark');
  await s.saveRating(it, target, patch);
  c.showSaved({ title: it.title, rating: patch.rating ?? null });
}, [target, patch, data]);
await save({ season: 1, episode: 2 }, {});
await p.waitForSelector('.celebrate.is-visible', { timeout: 8000 });
let txt = await p.locator('.celebrate').innerText();
check('« Saison 1 terminée ! » après le dernier épisode de la saison', /Saison 1 terminée/.test(txt), txt);
check('… temps passé et épisodes de la saison (1 h 40, 2 épisodes)', /1 h 40/.test(txt) && /2\s+épisodes/.test(txt), txt);
check('… attend la fin de « Note enregistrée »', (await p.locator('.confirm').count()) === 0);
await p.screenshot({ path: `${shots}/saison-ordi.png` });
await p.keyboard.press('Escape');
await p.waitForSelector('.celebrate', { state: 'detached', timeout: 3000 });
check('Échap ferme l’écran', true);
// ---- série terminée
await save({ season: 2, episode: 1 }, { rating: 5 });
await p.waitForSelector('.celebrate.is-visible', { timeout: 8000 });
txt = await p.locator('.celebrate').innerText();
check('« Série terminée ! » (et pas « Saison 2 »)', /Série terminée/.test(txt) && !/Saison 2/.test(txt), txt);
check('… 3 épisodes, 2 h 20, note moyenne 4,5★', /3\s+épisodes/.test(txt) && /2 h 20/.test(txt) && /4,5★/.test(txt), txt);
check('… bouton « Noter la série »', await p.getByRole('link', { name: 'Noter la série' }).isVisible());
await p.screenshot({ path: `${shots}/serie-ordi.png` });
await p.getByRole('link', { name: 'Noter la série' }).click();
await p.waitForTimeout(600);
check('« Noter la série » ouvre la fiche avec ?noter et ferme l’écran', p.url().endsWith('#/oeuvre/tvmaze/17861?noter') && (await p.locator('.celebrate').count()) === 0, p.url());
await p.waitForTimeout(800);
let act = (await rest('service', `activity?user_id=eq.${A.id}&order=id`)).data;
check('fil : season 1, season 2, finished', ['season:1', 'season:2', 'finished:'].every((k) => act.some((a) => `${a.kind}:${a.season ?? ''}` === k)), JSON.stringify(act.map((a) => a.kind + a.season)));
check('fil : pas de « started » (déjà commencée avant)', !act.some((a) => a.kind === 'started'));
// ---- film noté pour la première fois (moins d'animations)
await p.goto(`${SITE}#/`);
// V7 mission 6 : réglage par défaut (animation d'ajout légère) → plus de grand écran « Film terminé ! »
await save({}, { rating: 4 }, { source: 'wikidata', source_id: `QL${run}`, type: 'film', title: 'Film Léger', year: 2015, runtime: 100 });
await p.waitForTimeout(2500);
check('animation légère (par défaut) : pas d’écran « Film terminé ! »', (await p.locator('.celebrate').count()) === 0);
await p.evaluate(async (run) => { const s = await import('/js/store.js'); const it = s.findItem('wikidata', `QL${run}`); if (it) await s.deleteRating(it.id); }, run); // (ne compte pas dans la suite)
// … il revient avec le réglage « Grand écran »
await p.evaluate(() => localStorage.setItem('macinetheque:ajout', 'grand'));
await p.emulateMedia({ reducedMotion: 'reduce' });
await save({}, { rating: 5 }, { source: 'wikidata', source_id: `QA${run}`, type: 'film', title: 'Premier Contact', year: 2016, runtime: 116 });
await p.waitForSelector('.celebrate.is-visible', { timeout: 8000 });
txt = await p.locator('.celebrate').innerText();
check('« Film terminé ! » avec 1 h 56 et la note', /Film terminé/.test(txt) && /1 h 56/.test(txt) && /5★/.test(txt), txt);
check('… pas de bouton « Noter » (déjà noté)', (await p.getByRole('link', { name: /Noter le film/ }).count()) === 0);
check('… moins d’animations : pas d’étincelles', (await p.locator('.celebrate__spark').count()) === 0);
await p.locator('.celebrate').click({ position: { x: 5, y: 5 } });
await p.waitForSelector('.celebrate', { state: 'detached', timeout: 3000 });
check('un tap ferme l’écran', true);
await p.emulateMedia({ reducedMotion: 'no-preference' });
await p.evaluate(() => localStorage.removeItem('macinetheque:ajout'));
await p.waitForTimeout(800);
act = (await rest('service', `activity?user_id=eq.${A.id}&kind=eq.rated`)).data;
check('fil : « rated » 5★ pour le film', act.some((a) => a.rating === 5 && a.title === 'Premier Contact'), JSON.stringify(act));
// ---- import : jamais de célébration
await p.evaluate(async (run) => {
  const s = await import('/js/store.js');
  await s.importViewings({ source: 'tvmaze', source_id: '1', type: 'serie', title: 'Import', seasons_meta: { 1: [[1, 30]] } }, [{ season: 1, episode: 1, watched_on: '2026-12-01' }]);
  await s.importViewings({ source: 'wikidata', source_id: `QX${run}`, type: 'film', title: 'Film importé' }, [{ watched_on: '2026-12-01' }]);
}, run);
await p.waitForTimeout(2200);
check('import : aucune célébration', (await p.locator('.celebrate').count()) === 0);
check('import : rien dans le fil', !(await rest('service', `activity?user_id=eq.${A.id}&title=eq.Import`)).data.length);

// ---- 6b : page Objectifs
const showGoals = (page) => page.evaluate(async () => { const m = await import('/js/views/goals.js'); window.__stopGoals?.(); window.__stopGoals = m.renderGoals(document.getElementById('view')); });
await showGoals(p);
await p.waitForSelector('.goal-item');
txt = await p.locator('.goal-items').first().innerText();
check('objectif de l’année affiché (3 / 10 films cette année, import compris)', /Objectif de l’année/.test(txt) && /3 \/ 10 films cette année/.test(txt), txt);
await p.getByRole('button', { name: '1 film par soirée' }).click();
await p.waitForSelector('.goal-pop.is-visible', { timeout: 8000 });
check('« Objectif atteint ! » (film vu aujourd’hui)', /Objectif atteint/.test(await p.locator('.goal-pop').innerText()));
await p.screenshot({ path: `${shots}/objectif-atteint.png` });
await p.waitForSelector('.goal-pop', { state: 'detached', timeout: 6000 });
await p.waitForTimeout(800);
const soiree = (await rest(A, 'goals?period=eq.day')).data[0];
check('instantané goals.progress écrit', soiree?.progress?.period === today && soiree.progress.done === 1 && soiree.progress.target === 1 && soiree.progress.streak === 1, JSON.stringify(soiree?.progress));
const notif = (await rest(A, 'notifications?kind=eq.goals')).data;
check('notification « objectif atteint » créée et déjà lue', notif.length === 1 && notif[0].read_at, JSON.stringify(notif));
check('fil : objectif privé → pas d’activité « goal »', !(await rest('service', `activity?user_id=eq.${A.id}&kind=eq.goal`)).data.length);
// personnalisé : 20 épisodes par mois
await p.locator('details.goal-form > summary', { hasText: 'Personnalisé' }).click();
await p.selectOption('#goal-kind', 'episodes');
await p.fill('#goal-target', '20');
await p.selectOption('#goal-period', 'month');
await p.getByRole('button', { name: 'Créer l’objectif' }).click();
await p.waitForTimeout(1000);
check('objectif personnalisé créé (20 épisodes par mois)', (await rest(A, 'goals?kind=eq.episodes')).data[0]?.target === 20);
check('… progression affichée (3 / 20 épisodes ce mois-ci)', /3 \/ 20 épisodes ce mois-ci/.test(await p.locator('.goal-items').first().innerText()));
// visible par mes amis
await p.locator('.goal-item', { hasText: '20 épisodes' }).locator('.switch').click();
await p.waitForTimeout(800);
check('interrupteur « Visible par mes amis »', (await rest(A, 'goals?kind=eq.episodes')).data[0]?.visible === true);
const pv = (await rpc(B, 'profile_view', { target: A.id })).data;
check('l’ami voit l’objectif visible et sa progression', pv?.goals?.some((g) => g.kind === 'episodes' && g.progress?.done === 3), JSON.stringify(pv?.goals));
// archiver
await p.locator('.goal-item', { hasText: 'Objectif de l’année' }).getByRole('button', { name: 'Archiver' }).click();
await p.waitForTimeout(900);
check('archiver : objectif rangé dans « archivés »', (await p.locator('.goals-archived__box summary').innerText()).includes('(1)') && !!(await rest(A, 'goals?kind=eq.films&period=eq.year')).data[0]?.archived_at);
// défi entre amis
await p.locator('details.challenge-new > summary').click();
await p.getByRole('button', { name: 'Ce mois-ci', exact: true }).click();
check('« Ce mois-ci » remplit les dates', (await p.inputValue('#challenge-start')).endsWith('-01') && (await p.inputValue('#challenge-title')).length > 5);
await p.locator('.chip-check', { hasText: B.pseudo }).click();
await p.locator('.chip-check', { hasText: C.pseudo }).click();
await p.getByRole('button', { name: 'Lancer le défi' }).click();
await p.waitForSelector('.challenge', { timeout: 6000 });
txt = await p.locator('.challenge').innerText();
check('défi créé : classement avec moi et 2 invités', /Moi/.test(txt) && (txt.match(/invité/g) || []).length === 2, txt);
const ch = (await rpc(A, 'my_challenges')).data[0];
check('mon score enregistré (2 films ce mois-ci)', ch?.members.find((m) => m.user_id === A.id)?.score === 2, JSON.stringify(ch?.members));
check('l’ami reçoit la notification d’invitation', (await rest(B, 'notifications?kind=eq.friends')).data.some((n) => /défie/.test(n.body)));
await p.screenshot({ path: `${shots}/objectifs-ordi.png`, fullPage: true });

// ---- accueil : carte compacte
await p.evaluate(() => window.__stopGoals?.());
await p.goto(`${SITE}#/a-voir`);
await p.goto(`${SITE}#/`);
await p.waitForSelector('.goals-card', { timeout: 6000 });
check('accueil : carte compacte des objectifs', /1 film par soirée/.test(await p.locator('.goals-card').innerText()));

// ---- 5c : « Mes amis ont aimé » (V6 : section à part ; « Pour toi » ne dépend plus que de mes goûts)
await p.goto(`${SITE}#/pour-toi`);
await p.waitForSelector('.recos .reco, .recos .empty, .reco-note', { timeout: 10000 });
check('« Pour toi » : plus de rangée « Tes amis ont adoré »', !(await p.locator('.friends-loved').count()) && !/Tes amis ont adoré/.test(await p.locator('#view').innerText()));
await p.goto(`${SITE}#/amis-ont-aime`);
await p.waitForSelector('.friend-fans', { timeout: 10000 });
txt = await p.locator('#view').innerText();
check('« Mes amis ont aimé » : Interstellar', /Interstellar/.test(txt), txt);
check('… raison : « les deux amis : 5★ »', new RegExp(`(${B.pseudo} et ${C.pseudo}|${C.pseudo} et ${B.pseudo}) : 5★`).test(txt), txt);
check('… la carte ouvre la fiche', (await p.locator('.reco__title a', { hasText: 'Interstellar' }).first().getAttribute('href')) === `#/oeuvre/wikidata/QI${run}`);
await p.screenshot({ path: `${shots}/pour-toi-ordi.png` });
await p.getByRole('button', { name: 'Coupé' }).click();
await p.waitForTimeout(900);
check('poids « Coupé » enregistré (savePrefs) et section désactivée', (await rest(A, 'user_settings')).data[0]?.prefs?.friendsWeight === 0 && /Section désactivée/.test(await p.locator('#view').innerText()));
check('poids coupé : plus d’Interstellar', !/Interstellar/.test(await p.locator('#view').innerText()));
await p.getByRole('button', { name: 'Normal' }).click();
await p.waitForTimeout(700);
check('textes interdits (ordinateur)', !(await badText(p)).length, (await badText(p)).join());
check('aucune erreur JavaScript (ordinateur)', !p.errors.length, p.errors.join(' | '));

// ---- iPhone 13, mode clair : B accepte le défi, voit une célébration
const q = await open(b, { phone: true, light: true });
await login(q, B);
await q.addStyleTag({ content: CSS });
await q.waitForTimeout(1500);
await showGoals(q);
await q.waitForSelector('.challenge.is-invited', { timeout: 8000 });
await q.screenshot({ path: `${shots}/defi-invitation-iphone-clair.png`, fullPage: true });
await q.getByRole('button', { name: 'Accepter' }).click();
await q.waitForTimeout(1500);
check('iPhone : invitation acceptée', (await rpc(B, 'my_challenges')).data[0]?.my_status === 'joined');
const overflow = () => q.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check('iPhone : pas de défilement horizontal (objectifs)', (await overflow()) <= 0, String(await overflow()));
await q.getByRole('button', { name: '3 films par semaine' }).click();
await q.waitForTimeout(1500);
await q.screenshot({ path: `${shots}/objectifs-iphone-clair.png`, fullPage: true });
await q.evaluate(() => window.__stopGoals?.());
await q.evaluate(() => localStorage.setItem('macinetheque:ajout', 'grand')); // V7 mission 6 : « Film terminé ! » seulement avec « Grand écran »
await q.evaluate(async (run) => {
  const s = await import('/js/store.js');
  await s.saveRating({ source: 'wikidata', source_id: `QB${run}`, type: 'film', title: 'Le Voyage de Chihiro', year: 2001, runtime: 125, genres: ['Anime'] }, {}, {});
}, run);
await q.waitForSelector('.celebrate.is-visible', { timeout: 8000 });
txt = await q.locator('.celebrate').innerText();
check('iPhone : « Film terminé ! » vu sans note → bouton « Noter le film »', /Film terminé/.test(txt) && /Noter le film/.test(txt), txt);
check('iPhone : la célébration tient dans l’écran', (await q.evaluate(() => { const r = document.querySelector('.celebrate__box').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })));
await q.waitForTimeout(1200);
await q.screenshot({ path: `${shots}/film-iphone-clair.png` });
check('textes interdits (iPhone)', !(await badText(q)).length, (await badText(q)).join());
check('aucune erreur JavaScript (iPhone, mode clair)', !q.errors.length, q.errors.join(' | '));
await b.close();
done();
