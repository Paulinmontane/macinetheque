// Tests navigateur de TMDB (V6 mission 3) : thèmes, rangées, écran de départ, « où regarder », abonnements, À propos.
// AUCUN appel à la vraie API TMDB : un faux TMDB répond à la place (tests/tmdb/fake.mjs). Pile locale + comptes de test.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/tmdb/ui.test.mjs
//   ONLY=3 pour un seul groupe.
import { execFileSync } from 'node:child_process';
import { user, rest, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';
import { installFake, cutOthers, KEY, WORLD } from './fake.mjs';

const run = Date.now().toString(36).slice(-5);
const qid = (id) => `Q${9100000 + id}`; // l'identifiant Wikidata que le faux TMDB donne à chaque film
const QIDS = Object.fromEntries(WORLD.movies.map((m) => [m.id, qid(m.id)]));
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', genres: [], directors: [], actors: [], credits_at: new Date().toISOString(), ...o } })).data[0];
const rate = (u, it, rating) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01' } });
const psql = (sql) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString();

/** Mes œuvres : 6 films du faux monde, un film iTunes, un film que TMDB ne connaît pas, une série, et des « bouche-trous ». */
async function seed(tag, { filler = 3, withSerie = true } = {}) {
  const u = await mk(`tm${tag}`);
  const mine = {};
  const film = async (id, rating, extra = {}) => {
    const m = WORLD.movies.find((x) => x.id === id);
    const it = await item(u, { source: 'wikidata', source_id: qid(id), title: m.title, year: Number(m.release_date.slice(0, 4)), genres: m.genres.map((g) => ({ 878: 'Science-fiction', 28: 'Action', 18: 'Drame', 10752: 'Guerre', 53: 'Thriller', 9648: 'Mystère', 35: 'Comédie' })[g.id]).filter(Boolean), runtime: 110, ...extra });
    await rate(u, it, rating); mine[id] = it; return it;
  };
  await film(101, 5); await film(102, 5); await film(103, 4); await film(104, 4);
  await film(105, 5, { source: 'itunes', source_id: `it${run}105` }); // film iTunes : retrouvé par son titre et son année
  await film(106, 2);
  mine.lost = await item(u, { source: 'wikidata', source_id: 'Q9199999', title: WORLD.unknownTitle, year: 2001, genres: ['Drame'] }); await rate(u, mine.lost, 3);
  for (let i = 0; i < filler; i += 1) { const f = await item(u, { source: 'wikidata', source_id: `Q91999${i}${tag}`, title: `Bouche-trou ${i}`, year: 2000 + i, genres: ['Drame'] }); await rate(u, f, 3); }
  if (withSerie) { mine.serie = await item(u, { type: 'serie', source: 'tvmaze', source_id: '7150', title: 'Série Test', year: 2015, genres: ['Science-fiction', 'Drame'] }); await rate(u, mine.serie, 5); }
  return { u, mine };
}
const rows = async (u, q = '') => (await rest(u, `item_tmdb?select=*${q ? `&${q}` : ''}`)).data;
const dismissed = async (u) => (await rest(u, 'dismissed_suggestions?select=*')).data;

const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n));
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const b = await browser();
const page = async (opts, mode = 'ok', counts = {}) => { const p = await open(b, opts); await cutOthers(p); await installFake(p, { mode, qids: QIDS, counts }); return p; };
const cardOf = (p, title) => p.locator('.reco').filter({ has: p.locator('.reco__title', { hasText: new RegExp(`^${title}$`) }) });
const view = (p) => p.locator('#view').innerText();

// =================================================================== 1. ordinateur : thèmes, candidats, rangées
if (want(1)) {
  const { u, mine } = await seed('a');
  const counts = {};
  const p = await page({}, 'ok', counts);
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco', { timeout: 30000 });
  await p.waitForTimeout(1500);

  // ---- enrichissement des œuvres enregistrées (item_tmdb)
  const saved = await rows(u);
  const byItem = new Map(saved.map((r) => [r.item_id, r]));
  check('chaque œuvre enregistrée a sa fiche TMDB gardée une fois (item_tmdb)', saved.length >= 9, `${saved.length} lignes`);
  check('Inception : identifiant TMDB 101, thèmes nettoyés (le bruit « based on novel », « duringcreditsstinger » est retiré)',
    byItem.get(mine[101].id)?.tmdb_id === 101 && byItem.get(mine[101].id).keywords.includes('time travel') && !byItem.get(mine[101].id).keywords.some((k) => /duringcredits|based on novel/i.test(k)), JSON.stringify(byItem.get(mine[101].id)));
  check('la note du public et le nombre de votes sont gardés', byItem.get(mine[101].id)?.rating_public === 7.4 && byItem.get(mine[101].id)?.votes_public === 8000);
  check('film iTunes retrouvé par son titre et son année', byItem.get(mine[105].id)?.tmdb_id === 105, JSON.stringify(byItem.get(mine[105].id)));
  check('film inconnu de TMDB : enregistré « introuvable » (tmdb_id vide), pas de fausse fiche', byItem.has(mine.lost.id) && byItem.get(mine.lost.id).tmdb_id === null && !byItem.get(mine.lost.id).keywords.length, JSON.stringify(byItem.get(mine.lost.id)));
  check('série retrouvée par son titre et son année', byItem.get(mine.serie.id)?.tmdb_id === 150, JSON.stringify(byItem.get(mine.serie.id)));
  const firstRound = counts.total;

  // ---- suggestions venues de TMDB
  const cache = (await rest(u, 'suggestions_cache?select=payload')).data[0]?.payload?.candidates || [];
  const titles = cache.map((c) => c.title);
  check('le cache de suggestions contient des candidats TMDB complets (thèmes, note du public, identifiant)', cache.length >= 12 && cache.filter((c) => c.tmdb_id && c.keywords?.length && c.rating_public).length >= 10, `${cache.length} candidats`);
  check('suggestions : des œuvres proches de TMDB (Paprika, Looper, Arrival…)', ['Paprika Test', 'Looper Test', 'Arrival Test'].every((t) => titles.includes(t)), JSON.stringify(titles));
  check('jamais mes œuvres déjà notées', !titles.some((t) => /^(Inception|Interstellar|Tenet|Dunkerque|Memento) Test$/.test(t)), JSON.stringify(titles));
  check('jamais une œuvre sans identité connue du site (pas d’identifiant Wikidata)', !titles.includes('Sans Wikidata Test'));
  check('jamais une œuvre à peine votée (20 votes)', !titles.includes('Peu Voté Test'));
  check('jamais une série que TVMaze ne connaît pas', !titles.includes('Série Sans TVMaze Test'));
  check('une série proche est proposée (Dark)', titles.includes('Dark Test'), JSON.stringify(titles));
  // (après la V6) une œuvre n'est qu'à un endroit de la page : Paprika peut être dans une rangée d'affiches ;
  // on prend la 1re carte de la liste dont la raison est un thème commun (Paprika, Looper, Arrival… ou un « Thème … Test »)
  const themedCard = p.locator('.recos .reco').filter({ has: p.locator('.reco__why', { hasText: 'même thème' }) }).first();
  const themedTitle = await themedCard.locator('.reco__title').innerText().catch(() => '(aucune)');
  const why = await themedCard.locator('.reco__why').innerText().catch(() => '');
  check('raison « même thème » en français (« voyage dans le temps » ou « rêve »), ex. ' + themedTitle, /même thème/.test(why) && /(voyage dans le temps|rêve)/i.test(why) && !/time travel/.test(why), why);
  check('au plus deux raisons par suggestion', (await p.locator('.reco__why').allInnerTexts()).every((t) => t.replace('Pourquoi ?', '').split(' · ').length <= 2));
  await themedCard.locator('.reco__whybtn').click();
  const explain = await themedCard.locator('.reco__explain').innerText();
  check('« Pourquoi ? » : un critère « Thèmes » en pourcentage, et la note du public', /Thèmes/.test(explain) && /%/.test(explain), explain);

  // ---- rangées
  const rowTitles = await p.locator('.reco-row__title').allInnerTexts();
  check('rangée « Parce que tu as aimé … » (œuvres proches d’un de mes films)', rowTitles.some((t) => /^Parce que tu as aimé .+ Test$/.test(t)), JSON.stringify(rowTitles));
  check('rangée « Dans tes thèmes préférés »', rowTitles.includes('Dans tes thèmes préférés'), JSON.stringify(rowTitles));
  check('rangée « Pépites peu connues »', rowTitles.includes('Pépites peu connues'), JSON.stringify(rowTitles));
  const tiles = await p.locator('.reco-tile').evaluateAll((els) => els.map((el) => el.dataset.key));
  check('une œuvre n’est que dans une seule rangée', new Set(tiles).size === tiles.length, JSON.stringify(tiles));
  check('chaque rangée a au moins 4 œuvres', (await p.locator('.reco-row').evaluateAll((els) => els.map((el) => el.querySelectorAll('.reco-tile').length))).every((n) => n >= 4));
  const listKeys = async () => p.locator('.recos .reco[data-key]').evaluateAll((els) => els.map((el) => el.dataset.key));
  const tileKeys = async () => p.locator('.reco-tile').evaluateAll((els) => els.map((el) => el.dataset.key));
  let inList = await listKeys();
  check('pas de doublon : une œuvre de la liste n’est jamais aussi dans une rangée d’affiches', inList.length > 0 && !inList.some((k) => tiles.includes(k)), JSON.stringify(inList.filter((k) => tiles.includes(k))));
  await p.locator('.recos .reco').first().locator('button', { hasText: 'À voir' }).click().catch(() => {});
  await p.waitForTimeout(1200);
  inList = await listKeys();
  const tilesAfter = await tileKeys();
  check('pas de doublon après « À voir » sur une carte (la suivante quitte sa rangée)', inList.length > 0 && !inList.some((k) => tilesAfter.includes(k)) && new Set(tilesAfter).size === tilesAfter.length, JSON.stringify(inList.filter((k) => tilesAfter.includes(k))));
  await p.locator('.reco-more').click().catch(() => {});
  await p.waitForTimeout(400);
  inList = await listKeys();
  const tilesMore = await tileKeys();
  check('pas de doublon après « Voir plus de suggestions »', !inList.some((k) => tilesMore.includes(k)), JSON.stringify(inList.filter((k) => tilesMore.includes(k))));
  const gems = await p.locator('.reco-row[data-row="gems"] .reco-tile__title').allInnerTexts();
  check('pépites : très bien notées et peu votées (Pépite Test…), jamais une œuvre très connue (Heat, Gravity, Arrival)', gems.length >= 4 && gems.includes('Pépite Test') && !gems.some((t) => /^(Heat|Gravity|Arrival|Looper) Test$/.test(t)), JSON.stringify(gems));
  const themed = await p.locator('.reco-row[data-row="themes"] .reco-tile__title').allInnerTexts();
  // (après la V6) sans doublon, les meilleures de ces œuvres restent dans la liste : on les compte aux deux endroits
  const listTitles = await p.locator('.recos .reco .reco__title').allInnerTexts();
  const themedAll = [...themed, ...listTitles].filter((t) => /^Thème .+ Test$/.test(t));
  check('« Dans tes thèmes préférés » : les œuvres des thèmes que j’aime (Thème … Test), dans la rangée ou en tête de liste', themed.some((t) => /^Thème .+ Test$/.test(t)) && new Set(themedAll).size >= 3, JSON.stringify({ rangée: themed, liste: listTitles.filter((t) => /^Thème/.test(t)) }));
  const sub = await p.locator('.reco-row[data-row="themes"] .reco-row__sub').innerText().catch(() => '');
  check('la rangée des thèmes dit lesquels (en français)', /Autour de/.test(sub) && !/time travel/.test(sub), sub);
  await p.locator('.reco-tile').first().click(); // V8 : d'abord la feuille de la suggestion, puis « Voir la fiche »
  await p.locator('.sugg__more').click({ timeout: 15000 });
  await p.waitForSelector('.item', { timeout: 15000 });
  check('un clic sur une affiche puis « Voir la fiche » ouvre la fiche de l’œuvre', /#\/oeuvre\//.test(p.url()) || (await p.locator('.item__title').count()) > 0, p.url());
  await p.goBack(); await p.waitForSelector('.reco');

  // ---- nombre de requêtes TMDB : les fiches ne sont pas redemandées
  await p.reload(); await p.waitForSelector('.reco'); await p.waitForTimeout(1200);
  check('au rechargement, mes œuvres ne sont pas redemandées à TMDB (aucune requête « find »)', (counts['/find/' + qid(101)] || 0) <= 1, JSON.stringify(Object.entries(counts).filter(([k]) => k.startsWith('/find'))));
  check('TMDB : pas d’emballement de requêtes (moins de 120 au total, 2 chargements)', counts.total < 120, String(counts.total));

  // ---- fiche : où regarder
  await p.goto(`${SITE}#/oeuvre/wikidata/${qid(101)}`);
  await p.waitForSelector('#view .where', { timeout: 15000 });
  await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 15000 });
  const where = await p.locator('#view .where').innerText();
  check('fiche d’Inception : « Où regarder en France », Abonnement (Netflix) et Location (Apple TV)', /Où regarder en France/i.test(where) && (await p.locator('#view .where img[alt="Netflix"]').count()) === 1 && (await p.locator('#view .where img[alt="Apple TV"]').count()) === 1 && /abonnement/i.test(where) && /location/i.test(where), where);
  check('fiche : « Données fournies par JustWatch » + « Vérifié le … » + lien TMDB', /Données fournies par JustWatch/.test(where) && /Vérifié le/.test(where) && (await p.locator('#view .where a[href^="https://www.themoviedb.org"]').count()) === 1, where);
  await p.goto(`${SITE}#/oeuvre/wikidata/${qid(106)}`);
  await p.waitForSelector('#view .where');
  await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 15000 });
  check('film sans plateforme connue : « Disponibilité inconnue », rien d’inventé', /Disponibilité inconnue/.test(await p.locator('#view .where').innerText()) && (await p.locator('#view .where img').count()) === 0, await p.locator('#view .where').innerText());
  await p.goto(`${SITE}#/oeuvre/wikidata/${mine.lost.source_id}`);
  await p.waitForSelector('#view .where');
  await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 15000 });
  check('film inconnu de TMDB : « Disponibilité inconnue » aussi (jamais une fiche au hasard)', /Disponibilité inconnue/.test(await p.locator('#view .where').innerText()), await p.locator('#view .where').innerText());
  check('aucun texte « null/undefined/NaN » ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  void firstRound;
  await p.context().close();
}

// =================================================================== 2. écran de départ « Choisis 5 films »
if (want(2)) {
  const { u } = await seed('b', { filler: 0, withSerie: false }); // 7 notes seulement (moins de 10)
  const p = await page();
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.start', { timeout: 30000 });
  await p.waitForSelector('.start__tile:not(.skeleton)', { timeout: 15000 });
  check('moins de 10 notes : l’écran « Choisis 5 films ou séries » s’affiche', /Choisis 5 films ou séries/.test(await p.locator('.start').innerText()));
  const picks = await p.locator('.start__tile:not(.skeleton) .start__title').allInnerTexts();
  check('une grille d’œuvres très connues (Le Parrain, Matrix, Pulp)', ['Le Parrain Test', 'Matrix Test', 'Pulp Test'].every((t) => picks.includes(t)), JSON.stringify(picks));
  check('« C’est mon choix » est grisé tant que rien n’est choisi', await p.locator('.start .btn--primary').isDisabled());
  for (const t of ['Le Parrain Test', 'Matrix Test', 'Pulp Test']) await p.locator('.start__tile', { hasText: t }).click();
  check('le compteur dit « 3 choisis (5 conseillés) »', /3 choisis \(5 conseillés\)/.test(await p.locator('.start__count').innerText()), await p.locator('.start__count').innerText());
  check('une œuvre choisie est marquée (aria-pressed)', (await p.locator('.start__tile[aria-pressed="true"]').count()) === 3);
  await p.locator('.start .btn--primary').click();
  await p.waitForSelector('.start', { state: 'detached', timeout: 20000 });
  const refused = await dismissed(u);
  check('3 choix enregistrés comme « Plus comme ça » (kind more), repérés « départ »', refused.length === 3 && refused.every((r) => r.kind === 'more' && r.facets?.start === true && r.facets?.tmdb_id), JSON.stringify(refused));
  check('le choix est gardé dans mes réglages (recoStart)', (await rest(u, 'user_settings?select=prefs')).data[0]?.prefs?.recoStart === 'done');
  await p.reload();
  await p.waitForSelector('.reco, .cold, .reco-note', { timeout: 30000 });
  await p.waitForTimeout(800);
  check('rechargement : l’écran de départ ne revient pas', (await p.locator('.start').count()) === 0);
  check('aucun texte « null/undefined/NaN » ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();

  // passer l'écran
  const s = await seed('c', { filler: 0, withSerie: false });
  const q = await page();
  await login(q, s.u);
  await q.goto(`${SITE}#/pour-toi`);
  await q.waitForSelector('.start .link', { timeout: 30000 });
  await q.locator('.start .link', { hasText: 'Passer' }).click();
  await q.waitForSelector('.start', { state: 'detached' });
  check('« Passer » : rien n’est enregistré, l’écran ne revient plus', !(await dismissed(s.u)).length && (await rest(s.u, 'user_settings?select=prefs')).data[0]?.prefs?.recoStart === 'skip');
  await q.context().close();
}

// =================================================================== 3. « À voir » : pastilles, abonnements, filtre ; Réglages ; À propos
if (want(3)) {
  const { u, mine } = await seed('d');
  // à voir : Paprika (gratuit Canal+), Dark (Netflix), Heat (Prime), Comédie Proche (rien), film inconnu
  const wl = [];
  const addToWatch = async (it) => { await rest(u, 'watchlist', { method: 'POST', body: { item_id: it.id } }); wl.push(it); };
  const film = async (id) => { const m = WORLD.movies.find((x) => x.id === id); return item(u, { source: 'wikidata', source_id: qid(id), title: m.title, year: Number(m.release_date.slice(0, 4)), genres: ['Science-fiction'] }); };
  for (const id of [201, 204, 211]) await addToWatch(await film(id));
  await addToWatch(await item(u, { type: 'serie', source: 'tvmaze', source_id: '7301', title: 'Dark Test', year: 2017, genres: ['Mystère'] }));
  void mine;
  const p = await page();
  await login(p, u);
  await p.goto(`${SITE}#/reglages/abonnements`); // V7 : une page par catégorie de réglages
  await p.waitForSelector('.subs__item', { timeout: 20000 });
  check('Réglages : « Mes abonnements » avec les plateformes de France', (await p.locator('.subs__item').count()) === 5 && /Mes abonnements/.test(await view(p)));
  await p.locator('.subs__item', { hasText: 'Netflix' }).click();
  await p.waitForFunction(() => /1 abonnement enregistré/.test(document.querySelector('.subs__grid')?.parentElement?.innerText || ''), null, { timeout: 8000 });
  check('un clic sur Netflix : abonnement enregistré dans mes réglages (prefs.providers)', JSON.stringify((await rest(u, 'user_settings?select=prefs')).data[0]?.prefs?.providers?.map((x) => x.name)) === '["Netflix"]', JSON.stringify((await rest(u, 'user_settings?select=prefs')).data));
  await p.goto(`${SITE}#/reglages/apropos`); // V7 : « À propos » a sa page
  await p.waitForSelector('#view .about__logo', { timeout: 20000 });
  await p.waitForTimeout(600);
  const about = await p.locator('#view .about').innerText();
  check('À propos : phrase obligatoire de TMDB, logo TMDB, mention de JustWatch', /This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB\./.test(about) && (await p.locator('#view .about__logo').count()) === 1 && /JustWatch/.test(about), about);
  check('le logo TMDB s’affiche vraiment (image chargée)', await p.locator('#view .about__logo').evaluate((img) => img.complete && img.naturalWidth > 0));

  await p.goto(`${SITE}#/a-voir`);
  await p.waitForSelector('.watch-grid .card', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('.card__where .where__badge').length >= 2, null, { timeout: 15000 });
  const cardsText = await p.locator('.watch-grid .card').allInnerTexts();
  check('À voir : 4 œuvres', cardsText.length === 4, JSON.stringify(cardsText));
  check('pastille Netflix sur Dark, « Gratuit » sur Paprika, rien sur Comédie Proche', (await p.locator('.card', { hasText: 'Dark Test' }).locator('.where__badge img[alt="Netflix"]').count()) === 1
    && (await p.locator('.card', { hasText: 'Paprika Test' }).locator('.where__free').count()) === 1
    && (await p.locator('.card', { hasText: 'Comédie Proche Test' }).locator('.where__badge').count()) === 0);
  await p.locator('.watch-filter .chip-btn').click();
  await p.waitForFunction(() => /sur 4 disponible/.test(document.querySelector('.reco-note')?.innerText || ''), null, { timeout: 15000 });
  const kept = await p.locator('.watch-grid .card').allInnerTexts();
  check('filtre « Seulement ce que je peux regarder » : Dark (Netflix) et Paprika (gratuit), pas Heat (Prime) ni les inconnues', kept.length === 2 && kept.some((t) => /Dark Test/.test(t)) && kept.some((t) => /Paprika Test/.test(t)), JSON.stringify(kept));
  check('le filtre explique les œuvres masquées', /Les 2 autres sont masquées/.test(await p.locator('.reco-note').innerText()), await p.locator('.reco-note').innerText());
  await p.locator('.watch-filter .chip-btn').click();
  await p.waitForFunction(() => document.querySelectorAll('.watch-grid .card').length === 4);
  check('on décoche : les 4 œuvres reviennent', (await p.locator('.watch-grid .card').count()) === 4);
  check('aucun texte « null/undefined/NaN » ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();
}

// =================================================================== 4. TMDB en panne : le site marche, avec des messages clairs
if (want(4)) {
  const { u, mine } = await seed('e');
  const counts = {};
  const p = await page({}, 'panne', counts);
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco-bar, .cold, .reco-note, .reco', { timeout: 30000 });
  await p.waitForTimeout(2500);
  check('panne TMDB : « Pour toi » s’affiche quand même (sans erreur JavaScript)', (await p.locator('.reco-bar').count()) === 1 && !p.errors.length, p.errors.join('|'));
  check('panne TMDB : aucune fiche TMDB enregistrée à tort (pas de « introuvable » fabriqué)', (await rows(u)).length === 0, JSON.stringify(await rows(u)));
  check('panne TMDB : pas de rangées ni d’écran de départ cassés', (await p.locator('.reco-row').count()) === 0 && !(await badText(p)).length);
  check('panne TMDB : pause automatique, pas d’emballement (moins de 60 requêtes)', counts.total < 60, String(counts.total));
  await p.goto(`${SITE}#/oeuvre/wikidata/${qid(101)}`);
  await p.waitForSelector('#view .where', { timeout: 15000 });
  await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 20000 });
  check('panne TMDB : fiche d’un film → « Disponibilité inconnue : TMDB ne répond pas pour le moment »', /TMDB ne répond pas pour le moment/.test(await p.locator('#view .where').innerText()), await p.locator('#view .where').innerText());
  check('panne TMDB : le reste de la fiche (titre, étoiles) est là', (await p.locator('.item__title, h1').count()) >= 1);
  await p.goto(`${SITE}#/reglages/abonnements`);
  await p.waitForSelector('.subs__grid', { timeout: 15000 });
  await p.waitForFunction(() => !document.querySelector('.subs__grid .spinner'), null, { timeout: 25000 });
  check('panne TMDB : Réglages → message clair pour la liste des plateformes', /ne se charge pas pour le moment/.test(await p.locator('.subs__grid').innerText()), await p.locator('.subs__grid').innerText());
  check('panne TMDB : aucun texte « null/undefined/NaN », aucune erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  void mine;
  await p.context().close();
}

// =================================================================== 5. sans clé TMDB : le site est exactement celui d'avant
if (want(5)) {
  const { u } = await seed('f', { filler: 0 });
  const counts = {};
  const p = await page({}, 'absent', counts);
  await login(p, u);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco-bar, .cold, .reco-note, .reco', { timeout: 30000 });
  await p.waitForTimeout(1500);
  check('sans clé : aucune requête vers TMDB', !counts.total, JSON.stringify(counts));
  check('sans clé : ni écran de départ, ni rangées', (await p.locator('.start').count()) === 0 && (await p.locator('.reco-row').count()) === 0);
  check('sans clé : aucune fiche TMDB enregistrée', (await rows(u)).length === 0);
  await p.goto(`${SITE}#/oeuvre/wikidata/${qid(101)}`);
  await p.waitForSelector('.item__title, h1', { timeout: 15000 });
  await p.waitForTimeout(500);
  check('sans clé : pas de bloc « Où regarder » sur la fiche', (await p.locator('#view .where').count()) === 0);
  await p.goto(`${SITE}#/reglages`);
  await p.waitForSelector('.settings--home', { timeout: 15000 });
  const noSubs = (await p.locator('.rowlink[data-section="abonnements"]').count()) === 0;
  await p.goto(`${SITE}#/reglages/apropos`);
  await p.waitForSelector('.about', { timeout: 15000 });
  const text = noSubs ? await view(p) : 'Mes abonnements';
  check('sans clé : pas de « Mes abonnements » ; « À propos » sans mention de TMDB', !/Mes abonnements/.test(text) && /À propos et sources/.test(text) && !/TMDB/.test(await p.locator('.about').innerText()));
  await p.goto(`${SITE}#/a-voir`);
  await p.waitForSelector('.panel, .empty, .watch-grid, h1', { timeout: 15000 });
  check('sans clé : « À voir » sans filtre de plateformes', (await p.locator('.watch-filter').count()) === 0);
  check('aucun texte « null/undefined/NaN », aucune erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();
  // le long « jeton » (eyJ…) collé à la place de la clé de 32 caractères : TMDB reste éteint (au lieu d'échouer partout)
  const counts2 = {};
  const p2 = await page({}, 'jeton', counts2);
  const warnings = [];
  p2.on('console', (msg) => { if (msg.type() === 'warning') warnings.push(msg.text()); });
  await login(p2, u);
  await p2.goto(`${SITE}#/pour-toi`);
  await p2.waitForSelector('.reco-bar, .cold, .reco-note, .reco', { timeout: 30000 });
  await p2.waitForTimeout(1500);
  check('mauvaise clé (jeton eyJ…) : aucune requête vers TMDB, ni écran de départ, ni rangées', !counts2.total && (await p2.locator('.start').count()) === 0 && (await p2.locator('.reco-row').count()) === 0, JSON.stringify(counts2));
  check('mauvaise clé : un avertissement clair dans la console', warnings.some((w) => /TMDB_API_KEY/.test(w)), warnings.join(' | '));
  await p2.context().close();
}

// =================================================================== 6. iPhone + mode clair
if (want(6)) {
  const { u } = await seed('g');
  for (const [label, opts] of [['iPhone sombre', { phone: true }], ['iPhone clair', { phone: true, light: true }], ['ordinateur clair', { light: true }]]) {
    const p = await page(opts);
    await login(p, u);
    await p.goto(`${SITE}#/pour-toi`);
    await p.waitForSelector('.reco-row', { timeout: 30000 });
    await p.waitForTimeout(800);
    check(`${label} : « Pour toi » sans débordement horizontal`, (await overflow(p)) <= 1, String(await overflow(p)));
    check(`${label} : les rangées ne dépassent pas de l’écran (elles défilent sur le côté si elles sont longues)`, await p.locator('.reco-row__scroll').evaluateAll((els) => els.every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && (el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflowX === 'auto'))));
    check(`${label} : la première affiche de chaque rangée commence dans la marge de la page (pas collée au bord)`, await p.locator('.reco-row').evaluateAll((els) => els.every((el) => el.querySelector('.reco-tile').getBoundingClientRect().left >= 12)), JSON.stringify(await p.locator('.reco-row').evaluateAll((els) => els.map((el) => el.querySelector('.reco-tile').getBoundingClientRect().left))));
    if (label === 'iPhone clair') { await p.locator('.reco-row').first().scrollIntoViewIfNeeded(); await p.evaluate(() => window.scrollBy(0, -120)); await p.screenshot({ path: '/tmp/tmdb-pourtoi-iphone-clair.png' }); }
    await p.goto(`${SITE}#/oeuvre/wikidata/${qid(101)}`);
    await p.waitForSelector('#view .where');
    await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 15000 });
    check(`${label} : fiche et « Où regarder » sans débordement`, (await overflow(p)) <= 1 && (await p.locator('#view .where img').count()) >= 1, String(await overflow(p)));
    await p.goto(`${SITE}#/reglages/abonnements`);
    await p.waitForSelector('.subs__item');
    check(`${label} : Réglages (abonnements, À propos) sans débordement`, (await overflow(p)) <= 1, String(await overflow(p)));
    check(`${label} : aucun texte « null/undefined/NaN », aucune erreur JavaScript`, !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
    if (label === 'iPhone clair') await p.screenshot({ path: '/tmp/tmdb-reglages-iphone-clair.png' });
    await p.context().close();
  }
  // écran de départ sur iPhone
  const s = await seed('h', { filler: 0, withSerie: false });
  const q = await page({ phone: true, light: true });
  await login(q, s.u);
  await q.goto(`${SITE}#/pour-toi`);
  await q.waitForSelector('.start__tile:not(.skeleton)', { timeout: 30000 });
  check('iPhone clair : écran de départ sans débordement, grille lisible', (await overflow(q)) <= 1 && (await q.locator('.start__tile').first().evaluate((el) => el.getBoundingClientRect().width)) > 70, String(await overflow(q)));
  await q.screenshot({ path: '/tmp/tmdb-depart-iphone-clair.png' });
  await q.context().close();
}

// =================================================================== 7. sans la migration : le site garde le moteur d'avant
if (want(7)) {
  const { u } = await seed('i', { filler: 3 });
  psql('drop table public.item_tmdb');
  try {
    const counts = {};
    const p = await page({}, 'ok', counts);
    await login(p, u);
    await p.goto(`${SITE}#/pour-toi`);
    await p.waitForSelector('.reco-bar, .cold, .reco-note, .reco', { timeout: 30000 });
    await p.waitForTimeout(2000);
    check('sans la table item_tmdb : « Pour toi » marche, aucune erreur JavaScript', (await p.locator('.reco-bar').count()) === 1 && !p.errors.length, p.errors.join('|'));
    check('sans la table : ni rangées ni suggestions TMDB (thèmes coupés)', (await p.locator('.reco-row').count()) === 0 && !(await p.locator('.reco__title').allInnerTexts()).includes('Paprika Test'));
    await p.goto(`${SITE}#/oeuvre/wikidata/${qid(101)}`);
    await p.waitForSelector('#view .where', { timeout: 15000 });
    await p.waitForFunction(() => !document.querySelector('#view .where .spinner'), null, { timeout: 15000 });
    check('sans la table : « Où regarder » marche quand même (il n’en a pas besoin)', (await p.locator('#view .where img[alt="Netflix"]').count()) === 1);
    check('aucun texte « null/undefined/NaN »', !(await badText(p)).length);
    await p.context().close();
  } finally {
    // on remet la table (la migration est rejouable)
    execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-f', new URL('../../supabase/migration_v6_tmdb.sql', import.meta.url).pathname], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' }, stdio: 'ignore' });
  }
}

await b.close();
void KEY;
done();
