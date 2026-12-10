// Tests navigateur des 9 idées bonus de la V6 : « Ce soir », plateformes, Explorer (week-end, la suite, pépites,
// rattrapage), carte des goûts, soirée à deux, Prochainement (réalisateurs / acteurs préférés).
// AUCUN appel aux vraies sources : faux Wikidata (tests/bonus/fake-wikidata.mjs), faux TMDB (tests/tmdb/fake.mjs),
// tout le reste coupé. Pile locale + comptes de test.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/bonus/ui.test.mjs
//   ONLY=3 pour un seul groupe.
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';
import { installFake, cutOthers } from '../tmdb/fake.mjs';
import { installFakeWikidata, PEOPLE, QIDS } from './fake-wikidata.mjs';
import { weekendKey } from '../../js/reco/bonus.js';

const run = Date.now().toString(36).slice(-5);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', genres: [], directors: [], actors: [], countries: [], credits_at: new Date().toISOString(), ...o } })).data[0];
const rate = (u, it, rating, extra = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01', ...extra } });
const P = PEOPLE;
const ref = (p) => ({ id: p.id, name: p.name });

// Les suggestions gardées (le site les affiche sans rien recalculer) : pays, années 70, courts, séries…
let n = 0;
const c = (title, extra = {}) => ({ source: 'wikidata', source_id: `Q${8810000 + (++n)}`, wikidata_id: `Q${8810000 + n}`, type: 'film', title, year: 2015, genres: ['Drame'], countries: ['États-Unis'], runtime: 120, directors: [], actors: [], popularity: 0.6, poster_url: null, thumb_url: null, ...extra });
const CANDIDATES = [
  c('Old Test', { countries: ['Corée du Sud'], genres: ['Thriller'], year: 2003 }), c('Burning Test', { countries: ['Corée du Sud'], runtime: 148, year: 2018 }),
  c('Train Test', { countries: ['Corée du Sud'], genres: ['Action'], year: 2016 }), c('Host Test', { countries: ['Corée du Sud'], genres: ['Science-fiction'], year: 2006 }),
  c('Rocky Test', { year: 1976 }), c('Alien Test', { year: 1979, genres: ['Science-fiction'], runtime: 117 }), c('Jaws Test', { year: 1975, genres: ['Thriller'], runtime: 124 }),
  c('Annie Test', { year: 1977, genres: ['Comédie'], runtime: 93 }),
  c('Rire Court Test', { genres: ['Comédie'], runtime: 88, tmdb_id: 101 }), c('Frisson Test', { genres: ['Horreur'], runtime: 95, tmdb_id: 102 }),
  c('Gratuit Test', { genres: ['Drame'], runtime: 105, tmdb_id: 201 }), c('Long Test', { genres: ['Science-fiction'], runtime: 165, directors: [ref(P.villeneuve)] }),
  { source: 'tvmaze', source_id: '880500', type: 'serie', title: 'Série Drôle Test', year: 2019, genres: ['Comédie'], countries: ['États-Unis'], runtime: 25, directors: [], actors: [], popularity: 0.7 },
  { source: 'tvmaze', source_id: '880501', type: 'serie', title: 'Série Sombre Test', year: 2020, genres: ['Drame'], countries: ['États-Unis'], runtime: 50, directors: [], actors: [], popularity: 0.7 },
];

/** Un compte : 9 films notés (Villeneuve ×3, Corée ×2, années 70 ×2, 2 navets), une série en cours (saison 2 sortie). */
async function seed(tag) {
  const u = await mk(`bo${tag}`);
  const mine = {};
  const film = async (title, rating, extra) => { const it = await item(u, { source: 'wikidata', source_id: QIDS[title], wikidata_id: QIDS[title], title, ...extra }); await rate(u, it, rating); mine[title] = it; };
  await film('Dune Test', 5, { year: 2021, genres: ['Science-fiction'], directors: [ref(P.villeneuve)], actors: [ref(P.lea)] });
  await film('Arrival Test', 5, { year: 2016, genres: ['Science-fiction'], directors: [ref(P.villeneuve)], actors: [ref(P.lea)] });
  await film('Sicario Test', 4, { year: 2015, genres: ['Thriller'], directors: [ref(P.villeneuve)] });
  await film('Parasite Test', 5, { year: 2019, genres: ['Drame'], countries: ['Corée du Sud'], directors: [ref(P.bong)] });
  await film('Memories Test', 5, { year: 2003, genres: ['Policier'], countries: ['Corée du Sud'], directors: [ref(P.bong)] });
  await film('Parrain Test', 5, { year: 1972, genres: ['Drame'] });
  await film('Taxi Test', 5, { year: 1976, genres: ['Drame'] });
  await film('Navet Test', 1, { year: 2012, genres: ['Comédie'], countries: ['France'] });
  await film('Navet Deux Test', 2, { year: 2013, genres: ['Comédie'], countries: ['France'] });
  // une série dont j'ai vu la saison 1 (3 épisodes) : la saison 2 est sortie
  const serie = await item(u, { type: 'serie', source: 'tvmaze', source_id: `8899${tag.charCodeAt(0)}`, title: 'Série Suite Test', year: 2018, genres: ['Drame'], seasons_meta: { 1: [[1, 45], [2, 45], [3, 45]], 2: [[1, 45], [2, 45]] } });
  const today = new Date().toISOString().slice(0, 10);
  for (const ep of [1, 2, 3]) await rate(u, serie, 4, { season: 1, episode: ep, watched_on: today });
  mine.serie = serie;
  await rest(u, 'suggestions_cache', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { seeds_key: 'test', payload: { version: 1, candidates: CANDIDATES }, generated_at: new Date().toISOString() } });
  return { u, mine };
}
const prefsOf = async (u) => (await rest(u, 'user_settings?select=prefs')).data[0]?.prefs || {};

const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(k));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const b = await browser();
/** Une page : sans TMDB (clé absente) ou avec le faux TMDB ; faux Wikidata ; tout le reste coupé. */
const page = async (opts = {}, { tmdb = false, wd = {} } = {}) => {
  const p = await open(b, opts);
  await cutOthers(p);
  await installFake(p, { mode: tmdb ? 'ok' : 'absent' });
  await installFakeWikidata(p, wd);
  // faux TVMaze pour « Série Suite Test » (8899…) : saison 1 (3 ép.) et saison 2 déjà diffusées, S2E3 annoncé pour plus tard
  await p.route(/^https:\/\/api\.tvmaze\.com\/shows\/8899\d+/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/alternatelists')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    const id = Number(url.pathname.split('/')[2]);
    const ep = (season, number, airdate) => ({ id: id * 100 + season * 10 + number, season, number, name: `Épisode ${season}.${number}`, airdate, runtime: 45, summary: null });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      id, name: 'Série Suite Test', type: 'Scripted', genres: ['Drama'], premiered: '2018-01-01', averageRuntime: 45, weight: 50, rating: { average: 8 }, image: null, summary: null,
      _embedded: { seasons: [{ number: 1, premiereDate: '2018-01-01' }, { number: 2, premiereDate: '2026-01-05' }],
        episodes: [ep(1, 1, '2018-01-01'), ep(1, 2, '2018-01-08'), ep(1, 3, '2018-01-15'), ep(2, 1, '2026-01-05'), ep(2, 2, '2026-01-12'), ep(2, 3, '2099-01-01')] },
    }) });
  });
  return p;
};
const titles = (p, sel = '.reco .reco__title') => p.locator(sel).allInnerTexts();

// =================================================================== 1. « Ce soir, je regarde… » (ordinateur, sans TMDB)
if (want(1)) {
  const { u } = await seed('a');
  const p = await page();
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco', { timeout: 20000 });
  check('Ce soir : le bouton « Ce soir… » est dans la barre, le panneau est fermé', await p.locator('.reco-bar__tonight').isVisible() && await p.locator('#reco-tonight').isHidden());
  await p.click('.reco-bar__tonight');
  check('Ce soir : le panneau s’ouvre (durée, humeur, avec qui)', await p.locator('#reco-tonight').isVisible() && (await p.locator('#reco-tonight .tonight__group').count()) === 3);
  const before = await titles(p);
  await p.click('#reco-tonight [data-mood="rire"]');
  let after = await titles(p);
  check('Ce soir « Rire » : les comédies passent en tête', ['Rire Court Test', 'Annie Test', 'Série Drôle Test'].every((t) => after.slice(0, 3).includes(t)), JSON.stringify(after.slice(0, 5)));
  check('Ce soir « Rire » : une phrase dit combien d’idées correspondent', /3 idées pour « rire » en tête de liste/.test(await p.locator('.tonight__note').innerText()), await p.locator('.tonight__note').innerText());
  check('Ce soir : le bouton montre qu’un choix est actif', await p.locator('.reco-bar__tonight.btn--active').count() === 1);
  await p.click('#reco-tonight [data-tonight="short"]');
  after = await titles(p);
  check('Ce soir « Moins de 1 h 40 » : plus aucun film long (séries gardées : un épisode suffit)', after.length > 0 && !after.some((t) => ['Burning Test', 'Long Test', 'Rocky Test', 'Jaws Test'].includes(t)) && after.includes('Série Drôle Test'), JSON.stringify(after));
  check('Ce soir : la durée est affichée sur les cartes', (await p.locator('.reco__runtime').first().innerText()).includes('min'));
  await p.click('#reco-tonight [data-mood="frissons"]');
  after = await titles(p);
  check('Ce soir « Frissons » + court : l’horreur courte en tête', after[0] === 'Frisson Test', JSON.stringify(after));
  await p.click('.tonight__reset');
  after = await titles(p);
  check('Ce soir « Tout effacer » : la liste revient comme avant', JSON.stringify(after) === JSON.stringify(before), `${JSON.stringify(after)} / ${JSON.stringify(before)}`);
  await p.click('#reco-tonight [data-company="groupe"]');
  after = await titles(p);
  check('Ce soir « À plusieurs » : des films grand public (comédie, action, science-fiction) en tête', after.slice(0, 3).every((t) => !/Série|Burning|Old/.test(t)), JSON.stringify(after.slice(0, 5)));
  // (après la V6) « Seul » : séries et films prenants (drame, thriller, série) devant les comédies familiales
  const groupOrder = after;
  await p.click('#reco-tonight [data-company="seul"]');
  after = await titles(p);
  const seulNote = await p.locator('.tonight__note').innerText();
  check('Ce soir « Seul » : la phrase le dit (« à savourer seul »)', /à savourer seul en tête de liste/.test(seulNote), seulNote);
  check('Ce soir « Seul » : la liste change vraiment (séries, drames, thrillers devant), rien n’est retiré', JSON.stringify(after) !== JSON.stringify(groupOrder) && after.length === groupOrder.length
    && after.slice(0, 4).some((t) => /^Série (Sombre|Drôle) Test$/.test(t)) && !after.slice(0, 3).includes('Annie Test'), JSON.stringify(after.slice(0, 6)));
  await p.click('#reco-tonight [data-company="seul"]'); // on enlève le choix
  check('Ce soir : rien d’enregistré dans la base (simple tri à l’écran)', !('tonight' in await prefsOf(u)));
  check('Pour toi : lien « Ma carte des goûts »', await p.locator('a[href="#/gouts"]').count() >= 1);
  check('Ce soir : sans TMDB, pas de filtre plateformes', await p.locator('.reco-bar__mine').count() === 0);
  check('Ce soir : aucun « null/undefined » affiché, aucune erreur', !(await badText(p)).length && !p.errors.length, JSON.stringify([await badText(p), p.errors]));
  await p.context().close();
}

// =================================================================== 2. Plateformes (avec le faux TMDB)
if (want(2)) {
  const { u } = await seed('b');
  await rest(u, 'user_settings', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: u.id, prefs: { providers: [{ id: 8, name: 'Netflix', logo: '/netflix.jpg' }] } } });
  const p = await page({}, { tmdb: true });
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco', { timeout: 20000 });
  await p.waitForTimeout(1500);
  const card = (title) => p.locator('.reco').filter({ has: p.locator('.reco__title', { hasText: new RegExp(`^${title}$`) }) });
  // les plateformes d'une carte sont demandées quand elle arrive à l'écran (les comédies, que ce compte aime peu, sont en fin de liste)
  if (await p.locator('.reco-more').isVisible()) await p.click('.reco-more');
  await card('Rire Court Test').scrollIntoViewIfNeeded();
  await card('Rire Court Test').locator('.where__badge').waitFor({ timeout: 10000 }).catch(() => {});
  check('plateformes : les logos apparaissent sur une suggestion (Netflix pour « Rire Court »)', await card('Rire Court Test').locator('.where__badge img[alt="Netflix"]').count() === 1);
  await card('Gratuit Test').scrollIntoViewIfNeeded();
  await card('Gratuit Test').locator('.where__badge').waitFor({ timeout: 10000 }).catch(() => {});
  check('plateformes : « Gratuit » quand c’est gratuit', (await card('Gratuit Test').locator('.where__badge').innerText().catch(() => '')).includes('Gratuit'));
  check('plateformes : le filtre « Seulement sur mes plateformes » est proposé (abonnements choisis)', await p.locator('.reco-bar__mine').isVisible());
  await p.check('.reco-bar__mine input');
  await p.waitForFunction(() => document.querySelectorAll('.reco').length > 0 && document.querySelectorAll('.reco').length < 6, null, { timeout: 15000 }).catch(() => {});
  const kept = await titles(p);
  check('filtre : seulement ce qui est sur Netflix ou gratuit', kept.length === 2 && kept.includes('Rire Court Test') && kept.includes('Gratuit Test'), JSON.stringify(kept));
  check('filtre : les rangées sont masquées pendant le filtre', await p.locator('.reco-rows .reco-row').count() === 0);
  await p.uncheck('.reco-bar__mine input');
  check('filtre retiré : toutes les suggestions reviennent', (await titles(p)).length >= 12);
  check('plateformes : aucune erreur', !p.errors.length, JSON.stringify(p.errors));
  await p.context().close();
}

// =================================================================== 3. Explorer (ordinateur) : week-end, la suite, pépites, rattrapage
if (want(3)) {
  const { u } = await seed('c');
  const counts = {};
  const p = await page({}, { wd: { counts } });
  await login(p, u);
  await p.goto(`${SITE}#/explorer`);
  await p.waitForSelector('.weekend__card', { timeout: 20000 });
  check('Explorer : un onglet « Explorer » dans « Pour toi »', await p.locator('.subnav a[href="#/explorer"][aria-current="page"]').count() === 1);
  const slots = await p.locator('.weekend__card').evaluateAll((cards) => cards.map((card) => card.dataset.slot));
  check('Week-end : 3 œuvres (film court, grand film, série)', slots.join(',') === 'court,long,serie', JSON.stringify(slots));
  const picked = await p.locator('.weekend__title').allInnerTexts();
  const stored = (await prefsOf(u)).weekend;
  check('Week-end : gardée dans mes réglages pour toute la semaine (vendredi)', stored?.week === weekendKey() && stored.picks.length === 3 && stored.picks.every((x) => x.candidate.title && !x.candidate.summary_fr), JSON.stringify(stored));
  check('Week-end : texte « Nouvelle playlist chaque vendredi »', /chaque vendredi/.test(await p.locator('.weekend .explore-head').innerText()));
  await p.reload();
  await p.waitForSelector('.weekend__card', { timeout: 20000 });
  check('Week-end : la même playlist après rechargement', JSON.stringify(await p.locator('.weekend__title').allInnerTexts()) === JSON.stringify(picked));
  // ajouter la série du week-end à « À voir »
  await p.locator('.weekend__card[data-slot="serie"] .weekend__actions button', { hasText: 'À voir' }).click();
  await p.waitForSelector('.weekend__card[data-slot="serie"] .weekend__done', { timeout: 10000 });
  check('Week-end : « À voir » ajoute à ma liste et la carte l’indique', (await p.locator('.weekend__card[data-slot="serie"] .weekend__done').innerText()).includes('Dans ta liste'));

  // la suite
  await p.waitForSelector('[data-row="suite-series"] .reco-tile', { timeout: 10000 });
  check('La suite : ma série en cours, « Nouvelle saison : S02E01 »', (await p.locator('[data-row="suite-series"] .reco-tile').first().innerText()).includes('Nouvelle saison : S02E01'), await p.locator('[data-row="suite-series"]').innerText());
  await p.waitForSelector('[data-row="suite-films"] .reco-tile', { timeout: 15000 });
  const sagas = await p.locator('[data-row="suite-films"] .reco-tile').allInnerTexts();
  check('La suite : « Suite de Dune Test » (Dune Deux)', sagas.some((t) => t.includes('Dune Deux Test') && t.includes('Suite de Dune Test')), JSON.stringify(sagas));
  check('La suite : la saga (Dune Messie, « Saga Dune Saga Test »)', sagas.some((t) => t.includes('Dune Messie Test') && t.includes('Saga Dune Saga Test')), JSON.stringify(sagas));
  check('La suite : « Suite de Parrain Test » (Parrain Deux)', sagas.some((t) => t.includes('Parrain Deux Test') && t.includes('Suite de Parrain Test')));
  check('La suite : jamais un film déjà vu (Dune Test, Arrival Test)', !sagas.some((t) => /^(Dune Test|Arrival Test)\n/.test(t)));

  // pépites
  const rowTitles = await p.locator('.explore-facets .reco-row__title').allInnerTexts();
  check('Pépites : « Cinéma coréen que tu pourrais aimer »', rowTitles.includes('Cinéma coréen que tu pourrais aimer'), JSON.stringify(rowTitles));
  check('Pépites : « Classiques des années 70 »', rowTitles.includes('Classiques des années 70'), JSON.stringify(rowTitles));
  const korean = await p.locator('[data-row="pays:Corée du Sud"] .reco-tile__title').allInnerTexts();
  check('Pépites : la rangée coréenne ne montre que des films coréens', korean.length === 4 && korean.every((t) => ['Old Test', 'Burning Test', 'Train Test', 'Host Test'].includes(t)), JSON.stringify(korean));

  // rattrapage
  await p.locator('.explore-catch').scrollIntoViewIfNeeded();
  await p.waitForSelector('[data-row^="rattrapage:"]', { timeout: 15000 });
  await p.waitForTimeout(800);
  const catchTitles = await p.locator('.explore-catch .reco-row__title').allInnerTexts();
  check('Rattrapage : « Il te reste 4 films de Denis Villeneuve à voir »', catchTitles.includes('Il te reste 4 films de Denis Villeneuve à voir'), JSON.stringify(catchTitles));
  const villeneuve = await p.locator(`[data-row="rattrapage:${P.villeneuve.id}"] .reco-tile__title`).allInnerTexts();
  check('Rattrapage : les films pas vus, les plus récents d’abord, sans celui qui n’est pas sorti (Rama, 2028)', villeneuve.join('|') === 'Dune Deux Test|Prisoners Test|Incendies Test|Polytechnique Test', JSON.stringify(villeneuve));
  check('Rattrapage : Bong, sans son film pas encore sorti (« Il te reste 1 film de Bong Test à voir »)', catchTitles.includes('Il te reste 1 film de Bong Test à voir'));
  check('Rattrapage : « Tu en as déjà vu 3, dont … »', /Tu en as déjà vu 3, dont (Dune|Arrival) Test/.test(await p.locator(`[data-row="rattrapage:${P.villeneuve.id}"] .reco-row__sub`).innerText()));
  check('Rattrapage : aussi pour un acteur (« … avec Léa Test à voir »)', catchTitles.includes('Il te reste 1 film avec Léa Test à voir'), JSON.stringify(catchTitles));
  check('Explorer : lien vers « Ma carte des goûts »', await p.locator('.explore-map[href="#/gouts"]').isVisible());
  check('Explorer : la page ne déborde pas', await overflow(p) <= 0);
  check('Explorer : aucun « null/undefined », aucune erreur', !(await badText(p)).length && !p.errors.length, JSON.stringify([await badText(p), p.errors]));
  const firstCounts = { ...counts };
  await p.goto(`${SITE}#/pour-toi`); await p.waitForSelector('.reco');
  await p.goto(`${SITE}#/explorer`); await p.waitForSelector('.explore-catch'); await p.locator('.explore-catch').scrollIntoViewIfNeeded();
  await p.waitForSelector('[data-row^="rattrapage:"]', { timeout: 15000 });
  check('Explorer : 2e visite sans nouvelle requête Wikidata (réponses gardées)', (counts.suites || 0) === (firstCounts.suites || 0) && (counts.filmographie || 0) === (firstCounts.filmographie || 0), JSON.stringify([firstCounts, counts]));
  await p.context().close();

  // ---- Wikidata en panne : la page s'affiche quand même
  const q = await page({}, { wd: { mode: 'panne' } });
  await login(q, u);
  await q.goto(`${SITE}#/explorer`);
  await q.waitForSelector('.weekend__card', { timeout: 20000 });
  await q.locator('.explore-catch').scrollIntoViewIfNeeded().catch(() => {});
  await q.waitForTimeout(2500);
  const text = await q.locator('#view').innerText();
  check('Wikidata en panne : week-end, série en cours et pépites restent là', (await q.locator('.weekend__card').count()) === 3 && text.includes('Nouvelle saison') && text.includes('Cinéma coréen'));
  check('Wikidata en panne : messages clairs (suites, rattrapage), pas d’erreur', /Wikidata ne répond pas/.test(text) && !q.errors.length, JSON.stringify(q.errors));
  await q.context().close();
}

// =================================================================== 4. Carte des goûts
if (want(4)) {
  const { u } = await seed('d');
  const p = await page();
  await login(p, u);
  await p.goto(`${SITE}#/gouts`);
  await p.waitForSelector('.taste__section', { timeout: 20000 });
  const kinds = await p.locator('.taste__section').evaluateAll((s) => s.map((x) => x.dataset.kind));
  check('Carte : genres, réalisateurs, acteurs, pays, époques', ['genres', 'directors', 'actors', 'countries', 'decades'].every((k) => kinds.includes(k)), JSON.stringify(kinds));
  const directors = await p.locator('[data-kind="directors"] .taste__row').allInnerTexts();
  check('Carte : mes réalisateurs préférés (Bong Test, Denis Villeneuve) avec leur nombre d’œuvres', directors.length === 2 && directors.some((t) => t.includes('Denis Villeneuve') && t.includes('3 œuvres')) && directors.some((t) => t.includes('Bong Test')), JSON.stringify(directors));
  check('Carte : ce que j’aime moins (Comédie)', (await p.locator('[data-kind="genres"] .taste__less').innerText()).includes('Comédie'));
  check('Carte : l’onglet « Pour toi » reste actif dans la navigation', await p.locator('.nav--top .nav__link.is-active[href="#/pour-toi"]').count() === 1);
  // un AUTRE appareil change un réglage pendant que cette page est ouverte (objectif de l'année)
  const other = await prefsOf(u);
  await rest(u, 'user_settings', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: u.id, prefs: { ...other, goal: { films: 42 } } } });
  await p.click(`[data-kind="directors"] .taste__row[data-key="${P.villeneuve.id}"] .taste__remove`);
  await p.waitForSelector('.taste__muted', { timeout: 10000 });
  let prefs = await prefsOf(u);
  check('Retirer : le réglage changé entre-temps sur un autre appareil n’est pas écrasé (objectif 42 gardé)', prefs.goal?.films === 42, JSON.stringify(prefs));
  check('Retirer : enregistré dans mes réglages (tasteMuted)', prefs.tasteMuted?.directors?.includes(P.villeneuve.id) && prefs.tasteNames?.[P.villeneuve.id] === 'Denis Villeneuve', JSON.stringify(prefs));
  check('Retirer : il disparaît de la carte et apparaît dans « Retirés de tes goûts »', !(await p.locator('[data-kind="directors"]').innerText().catch(() => '')).includes('Denis Villeneuve') && (await p.locator('.taste__muted').innerText()).includes('Réalisateurs : Denis Villeneuve'));
  // effet sur les autres pages : le rattrapage ne propose plus Villeneuve
  const q = await page();
  await login(q, u);
  await q.goto(`${SITE}#/explorer`);
  await q.locator('.explore-catch').scrollIntoViewIfNeeded().catch(() => {});
  await q.waitForSelector('[data-row^="rattrapage:"]', { timeout: 15000 }).catch(() => {});
  check('Retirer : le rattrapage ne propose plus ce réalisateur', await q.locator(`[data-row="rattrapage:${P.villeneuve.id}"]`).count() === 0 && await q.locator(`[data-row="rattrapage:${P.bong.id}"]`).count() === 1);
  await q.context().close();
  await p.click('.taste__muted button');
  await p.waitForFunction(() => !document.querySelector('.taste__muted'), null, { timeout: 10000 });
  prefs = await prefsOf(u);
  check('Remettre : il revient dans la carte et dans mes goûts', !prefs.tasteMuted?.directors?.length && (await p.locator('[data-kind="directors"]').innerText()).includes('Denis Villeneuve') && !Object.keys(prefs.tasteNames || {}).length, JSON.stringify(prefs));
  check('Carte : aucune erreur', !p.errors.length && !(await badText(p)).length, JSON.stringify(p.errors));
  await p.context().close();
}

// =================================================================== 5. Soirée à deux + Prochainement
if (want(5)) {
  const { u } = await seed('e');
  const lea = await mk(`le${run}`.slice(0, 10));
  const neuf = await mk(`ne${run}`.slice(0, 10));
  await rpc(u, 'friend_request', { target_pseudo: lea.pseudo }); await rpc(lea, 'friend_accept', { other: u.id });
  await rpc(u, 'friend_request', { target_pseudo: neuf.pseudo }); await rpc(neuf, 'friend_accept', { other: u.id });
  // Léa adore la science-fiction et Villeneuve, déteste les comédies ; elle ne me montre PAS ses notes
  for (const [i, [genres, r]] of [[['Science-fiction'], 5], [['Science-fiction'], 5], [['Science-fiction'], 4], [['Comédie'], 1], [['Comédie'], 1], [['Thriller'], 4]].entries()) {
    await rate(lea, await item(lea, { source: 'wikidata', source_id: `Q88200${i}${run.length}`, title: `Film de Léa ${i}`, genres, directors: i === 0 ? [ref(P.villeneuve)] : [] }), r);
  }
  const p = await page();
  await login(p, u);
  await p.goto(`${SITE}#/amis-ont-aime`);
  await p.waitForSelector('.duo', { timeout: 20000 });
  check('Soirée à deux : la section est en haut de « Mes amis ont aimé »', await p.locator('.duo summary').innerText().then((t) => t.includes('Soirée à deux')));
  await p.click('.duo summary');
  await p.waitForFunction(() => document.querySelectorAll('.duo select option').length >= 3, null, { timeout: 10000 });
  await p.selectOption('.duo select', { label: lea.pseudo });
  await p.click('.duo .btn--primary');
  await p.waitForSelector('.duo__card', { timeout: 15000 });
  const duo = await p.locator('.duo__title').allInnerTexts();
  const why = await p.locator('.duo__why').allInnerTexts();
  check('Soirée à deux : des idées communes (science-fiction en tête)', duo.length >= 2 && ['Long Test', 'Alien Test', 'Host Test'].includes(duo[0]), JSON.stringify(duo));
  check('Soirée à deux : pas de comédie (Léa ne les aime pas)', !duo.some((t) => ['Rire Court Test', 'Annie Test', 'Série Drôle Test'].includes(t)), JSON.stringify(duo));
  check('Soirée à deux : le niveau d’accord en mots, jamais une note de Léa', why.every((t) => /accord( moyen)? avec les goûts de/.test(t) && !/★|\d\/5/.test(t)), JSON.stringify(why));
  await p.locator('.duo__card').first().locator('button', { hasText: 'À voir' }).click();
  await p.waitForSelector('.duo__card .duo__tag', { timeout: 10000 });
  check('Soirée à deux : « À voir » ajoute à ma liste', (await rest(u, 'watchlist?select=item_id')).data.length >= 1);
  await p.selectOption('.duo select', { label: neuf.pseudo });
  await p.click('.duo .btn--primary');
  await p.waitForFunction(() => /pas encore noté assez/.test(document.querySelector('.duo__out')?.innerText || ''), null, { timeout: 10000 }).catch(() => {});
  check('Soirée à deux : ami avec trop peu de notes → message clair', /pas encore noté assez/.test(await p.locator('.duo__out').innerText()), await p.locator('.duo__out').innerText());

  // Prochainement : de mes réalisateurs et acteurs préférés
  await p.goto(`${SITE}#/prochainement`);
  await p.waitForSelector('.up-people .up-card', { timeout: 20000 });
  const people = await p.locator('.up-people .up-card').allInnerTexts();
  check('Prochainement : le prochain film de Villeneuve (année seule : « En 2028 »)', people.some((t) => t.includes('Rama Test') && t.includes('En 2028') && t.includes('Nouveau film de Denis Villeneuve')), JSON.stringify(people));
  check('Prochainement : le prochain film de Bong (date exacte)', people.some((t) => t.includes('Mickey Test') && t.includes('Nouveau film de Bong Test')), JSON.stringify(people));
  check('Prochainement : l’explication du rappel (« À voir » → prévenu le jour de la sortie)', /prévenu le jour de leur sortie/.test(await p.locator('.up-people').innerText()));
  // (après la V6) le site s'ouvre tout de suite (copie sur l'appareil) : la question « Qu'est-ce que … pourra voir ? »
  // pour l'ami ajouté plus haut (choix pas encore fait, c'est normal) peut maintenant arriver avant ce clic → « Plus tard »
  // (une question par ami en attente : Léa et l'ami qui a trop peu de notes)
  const later = p.locator('.fullsheet.is-visible button', { hasText: 'Plus tard' });
  await later.first().waitFor({ timeout: 5000 }).catch(() => {});
  for (let i = 0; i < 5 && await later.count(); i += 1) { await later.first().click().catch(() => {}); await p.waitForTimeout(900); }
  await p.locator('.up-people .up-card', { hasText: 'Mickey Test' }).locator('.up-card__btn').click();
  await p.waitForSelector('.up-people .up-card__btn.btn--active', { timeout: 10000 }).catch(() => {});
  check('Prochainement : « À voir » sur un film à venir (rappel le jour de sa sortie)', await p.locator('.up-people .up-card__btn.btn--active').count() === 1);
  check('Soirée à deux / Prochainement : aucune erreur', !p.errors.length && !(await badText(p)).length, JSON.stringify(p.errors));
  await p.context().close();
}

// =================================================================== 6. iPhone, mode clair
if (want(6)) {
  const { u } = await seed('f');
  const p = await page({ phone: true, light: true });
  await login(p, u);
  for (const hash of ['#/pour-toi', '#/explorer', '#/gouts', '#/amis-ont-aime', '#/prochainement']) {
    await p.goto(`${SITE}${hash}`);
    await p.waitForTimeout(2500);
    check(`iPhone clair ${hash} : rien ne déborde`, await overflow(p) <= 0, String(await overflow(p)));
  }
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco');
  await p.click('.reco-bar__tonight');
  await p.click('#reco-tonight [data-mood="reconfort"]');
  check('iPhone : « Ce soir » utilisable (panneau visible, liste réordonnée)', await p.locator('#reco-tonight').isVisible() && (await p.locator('.reco').count()) > 0);
  check('iPhone : « Ce soir » ne déborde pas', await overflow(p) <= 0);
  const subnav = await p.evaluate(() => { const nav = document.querySelector('.subnav'); return { scroll: nav.scrollWidth, width: nav.clientWidth, labels: [...nav.querySelectorAll('a')].map((a) => a.textContent) }; });
  check('iPhone : les 5 sous-onglets sont là (défilement si besoin, sans déborder de la page)', subnav.labels.join('|') === 'Suggestions|Explorer|Mes amis ont aimé|À voir|Prochainement', JSON.stringify(subnav));
  await p.goto(`${SITE}#/explorer`);
  await p.waitForSelector('.weekend__card', { timeout: 20000 });
  const box = await p.locator('.weekend__card').first().boundingBox();
  check('iPhone : la playlist du week-end en une colonne', box && box.width > 300, JSON.stringify(box));
  await p.screenshot({ path: '/tmp/bonus-explorer-iphone-clair.png', fullPage: false });
  check('iPhone clair : aucune erreur', !p.errors.length && !(await badText(p)).length, JSON.stringify(p.errors));
  await p.context().close();
}

// =================================================================== 7. migration_v6_bonus.sql pas encore collée
if (want(7)) {
  const { execFileSync } = await import('node:child_process');
  const psql = (args) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', ...args], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } });
  psql(['-c', "drop function if exists public.duo_match(uuid, jsonb); notify pgrst, 'reload schema';"]);
  try {
    const { u } = await seed('g');
    const amie = await mk(`am${run}`.slice(0, 10));
    await rpc(u, 'friend_request', { target_pseudo: amie.pseudo }); await rpc(amie, 'friend_accept', { other: u.id });
    await new Promise((r) => setTimeout(r, 1500));
    const p = await page();
    await login(p, u);
    await p.goto(`${SITE}#/amis-ont-aime`);
    await p.waitForSelector('.duo', { timeout: 20000 });
    await p.click('.duo summary');
    await p.waitForFunction(() => document.querySelectorAll('.duo select option').length >= 2, null, { timeout: 10000 });
    await p.selectOption('.duo select', { label: amie.pseudo });
    await p.click('.duo .btn--primary');
    await p.waitForFunction(() => /migration_v6_bonus/.test(document.querySelector('.duo__out')?.innerText || ''), null, { timeout: 10000 }).catch(() => {});
    check('sans la migration : « Soirée à deux » explique quoi coller', /migration_v6_bonus\.sql/.test(await p.locator('.duo__out').innerText()), await p.locator('.duo__out').innerText());
    await p.goto(`${SITE}#/explorer`);
    await p.waitForSelector('.weekend__card', { timeout: 20000 });
    check('sans la migration : Explorer et le reste marchent', (await p.locator('.weekend__card').count()) === 3 && !p.errors.length, JSON.stringify(p.errors));
    await p.context().close();
  } finally {
    psql(['-f', new URL('../../supabase/migration_v6_bonus.sql', import.meta.url).pathname]);
  }
}

await b.close();
done();
