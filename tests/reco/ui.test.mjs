// Tests navigateur de la V6 (import sans doublon, « Pour toi », réactions, « Idées écartées », « Mes amis ont aimé »).
// Pile locale + comptes de test uniquement. Les sources externes (Wikidata, TVMaze…) sont coupées :
// les suggestions viennent d'un cache fabriqué.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/reco/ui.test.mjs
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { browser, open, login, badText, SITE } from '../social/ui.lib.mjs';

const run = Date.now().toString(36).slice(-5);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', genres: [], credits_at: new Date().toISOString(), ...o } })).data[0];
const rate = (u, it, rating, extra = {}) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01', ...extra } });
const befriend = async (a, b) => {
  await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id });
  await rest(b, 'friend_shares', { method: 'POST', body: { owner: b.id, friend: a.id, shares: { notes: true } } });
  await rest(a, 'friend_shares', { method: 'POST', body: { owner: a.id, friend: b.id, shares: null } }); // choix déjà fait : pas d'écran « confidentialité »
};
const count = async (u, table, q = '') => (await rest(u, `${table}?select=*${q ? `&${q}` : ''}`)).data.length;

// ------------------------------------------------------------------ jeu de données
const NOLAN = { id: 'Q900', name: 'Christopher Nolan' };
const ACTOR = { id: 'Q910', name: 'Marion Test' };
const LIKED = [ // films aimés (5, 5, 4, 4) et moins aimés
  ['Inception', 2010, ['Action', 'Science-fiction', 'Thriller'], 5, [NOLAN], [ACTOR]],
  ['Interstellar', 2014, ['Science-fiction', 'Aventure'], 5, [NOLAN], []],
  ['Tenet', 2020, ['Action', 'Science-fiction'], 4, [NOLAN], []],
  ['Dunkerque', 2017, ['Guerre', 'Action'], 4, [NOLAN], []],
  ['Le Rire jaune', 2005, ['Comédie'], 2, [], []],
  ['Cri dans la nuit', 2008, ['Horreur'], 1, [], []],
  ['Maison hantée', 2012, ['Horreur'], 2, [], []],
];
const cand = (n, title, year, genres, extra = {}) => ({
  source: 'wikidata', source_id: `QC${run}${n}`, type: 'film', title, year, genres, countries: ['États-Unis'], directors: [], actors: [],
  runtime: 110, popularity: 0.3, poster_url: null, thumb_url: null, summary_fr: `Résumé de ${title}.`, detailed: true, ...extra,
});
const CANDIDATES = [
  cand(1, 'Memento', 2000, ['Thriller', 'Action'], { directors: [NOLAN], popularity: 0.7 }),
  cand(2, 'Le Prestige', 2006, ['Thriller', 'Science-fiction'], { directors: [NOLAN], actors: [ACTOR], popularity: 0.6 }),
  cand(3, 'Matrix', 1999, ['Science-fiction', 'Action'], { popularity: 0.8 }),
  cand(4, 'Blade Runner', 1982, ['Science-fiction'], { popularity: 0.6 }),
  cand(5, 'Mad Max', 2015, ['Action', 'Aventure'], { popularity: 0.6 }),
  cand(6, 'Alien', 1979, ['Science-fiction', 'Horreur'], { popularity: 0.5 }),
  cand(7, 'Gravity', 2013, ['Science-fiction', 'Thriller'], { popularity: 0.5 }),
  cand(8, 'Heat', 1995, ['Action', 'Thriller'], { popularity: 0.5 }),
  cand(9, 'Les Dents de la mer', 1975, ['Aventure', 'Thriller'], { popularity: 0.5 }),
  cand(10, 'Ça', 2017, ['Horreur'], { popularity: 0.4 }),
  cand(11, 'Un doc très aimé', 2019, ['Documentaire'], { popularity: 0.95 }),
  cand(12, 'Un western culte', 1966, ['Western'], { popularity: 0.9 }),
  cand(13, 'Comédie du dimanche', 2012, ['Comédie'], { popularity: 0.4 }),
  cand(14, 'Top Gun', 1986, ['Action'], { popularity: 0.5 }),
  cand(15, 'Le Pont de la rivière Kwaï', 1957, ['Guerre', 'Aventure'], { popularity: 0.4 }),
  cand(16, 'Jurassic Park', 1993, ['Aventure', 'Science-fiction'], { popularity: 0.7 }),
];

/** Un compte avec ses notes, un cache de suggestions fabriqué, et deux amis qui partagent leurs notes. */
async function seed(tag) {
  const [A, B, F] = await Promise.all([`moi${tag}`, `romain${tag}`, `fanny${tag}`].map(mk));
  const mineItems = [];
  for (const [i, [title, year, genres, rating, directors, actors]] of LIKED.entries()) {
    const it = await item(A, { source: 'wikidata', source_id: `QL${run}${tag}${i}`, title, year, genres, directors, actors, countries: ['États-Unis'], runtime: 120 });
    await rate(A, it, rating); mineItems.push([it, rating]);
  }
  await befriend(A, B); await befriend(A, F);
  // Romain a vu les mêmes films avec les mêmes notes (compatibilité élevée) ; Fanny n'en a vu aucun en commun
  for (const [i, [it, rating]] of mineItems.entries()) await rate(B, await item(B, { source: it.source, source_id: it.source_id, title: it.title, year: it.year, genres: it.genres }), rating);
  const parasite = ['wikidata', `QP${run}${tag}`, 'Parasite', 2019]; const joker = ['wikidata', `QJ${run}${tag}`, 'Joker', 2019]; const nope = ['wikidata', `QN${run}${tag}`, 'Mauvais plan', 2016];
  const mkF = (u, [source, source_id, title, year]) => item(u, { source, source_id, title, year, genres: ['Drame', 'Thriller'] });
  await rate(B, await mkF(B, parasite), 5); await rate(B, await mkF(B, joker), 5);
  await rate(F, await mkF(F, parasite), 4); await rate(F, await mkF(F, nope), 5);
  await rate(B, await mkF(B, nope), 1);
  // le cache de suggestions : frais (la page ne recalcule rien)
  await rest(A, 'suggestions_cache', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { seeds_key: 'test', payload: { version: 1, candidates: CANDIDATES }, generated_at: new Date().toISOString() } });
  return { A, B, F };
}

// ------------------------------------------------------------------ sorties
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function cut(p) { // sources externes coupées, plus vite et sans dépendre du réseau
  await p.route(/^https?:\/\/(?!localhost|challenges\.cloudflare\.com)/, (route) => route.abort()); // (le captcha de test de Cloudflare reste autorisé)
}
const cardOf = (p, title) => p.locator('.reco').filter({ has: p.locator('.reco__title', { hasText: new RegExp(`^${title}$`) }) });

const want = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n)); // ONLY=4 : un seul groupe
const b = await browser();

// =================================================================== 1. ordinateur : Pour toi + réactions
if (want(1)) {
  const { A } = await seed('d');
  const p = await open(b);
  await cut(p);
  await login(p, A);
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco', { timeout: 20000 });
  await p.waitForTimeout(600);
  const cards = await p.locator('.reco').count();
  check('Pour toi : une dizaine de suggestions affichées', cards >= 10, String(cards));
  check('Pour toi : plus de rangée « Tes amis ont adoré » (section à part)', !(await p.locator('.friends-loved').count()) && !/Tes amis ont adoré/i.test(await p.locator('#view').innerText()));
  const whys = await p.locator('.reco__why').allInnerTexts();
  check('chaque suggestion dit pourquoi elle est là', whys.length === cards && whys.every((t) => t.replace('Pourquoi ?', '').trim().length > 8), JSON.stringify(whys.slice(0, 3)));
  const memento = cardOf(p, 'Memento');
  check('Memento : « Parce que tu as aimé … même réalisateur : Christopher Nolan »', /Parce que tu as aimé/.test(await memento.locator('.reco__why').innerText()) && /Nolan/.test(await memento.locator('.reco__why').innerText()), await memento.locator('.reco__why').innerText());
  check('au plus deux raisons par suggestion', (await Promise.all(whys.map((t) => t.split(' · ').length))).every((n) => n <= 2));
  check('une suggestion sur 8 « Sors de ta zone »', (await p.locator('.badge--discovery').count()) >= 1);
  const discoveryIndex = await p.locator('.reco').evaluateAll((els) => els.findIndex((el) => el.querySelector('.badge--discovery')));
  check('la découverte est à la 8e place', discoveryIndex === 7, String(discoveryIndex));
  // « Pourquoi ? »
  await memento.locator('.reco__whybtn').click();
  check('« Pourquoi ? » ouvre le détail des critères en pourcentages', (await memento.locator('.explain__row').count()) >= 1 && /%/.test(await memento.locator('.reco__explain').innerText()), await memento.locator('.reco__explain').innerText());
  await memento.locator('.reco__whybtn').click();
  check('« Pourquoi ? » se referme', await memento.locator('.reco__explain').isHidden());
  await p.locator('.badge--discovery').first().locator('xpath=ancestor::article').locator('.reco__whybtn').click();
  check('« Pourquoi ? » d’une découverte : explication honnête (hors de ma zone)', /zone de confort/.test(await p.locator('.badge--discovery').first().locator('xpath=ancestor::article').locator('.reco__explain').innerText()));

  // ---- Réagir : les 4 choix (on prend des cartes réellement affichées, hors découverte)
  const shownTitles = (await p.locator('.reco').evaluateAll((els) => els.filter((el) => !el.querySelector('.badge--discovery')).map((el) => el.querySelector('.reco__title').textContent)));
  const [T1, T2, T3, T4, T5] = shownTitles.slice(2, 7);
  const react = async (title, label) => {
    const card = cardOf(p, title);
    await card.locator('.react__toggle').click();
    await card.locator('.react__item', { hasText: label }).click();
    await p.waitForSelector('.undo-bar.is-visible', { timeout: 5000 });
  };
  await p.locator('.reco').first().locator('.react__toggle').click();
  const items = await p.locator('.reco').first().locator('.react__item').allInnerTexts();
  check('le menu Réagir propose 4 choix', items.length === 4 && /Pas intéressé/.test(items[0]) && /Pas mon genre/.test(items[1]) && /Plus comme ça/.test(items[2]) && /Vu, je ne note pas/.test(items[3]), JSON.stringify(items));
  await p.keyboard.press('Escape');
  check('Échap ferme le menu', await p.locator('.reco').first().locator('.react__menu').isHidden());

  await react(T1, 'Pas mon genre');
  let rows = (await rest(A, 'dismissed_suggestions?select=title,kind')).data;
  check('« Pas mon genre » : refus de type genre enregistré', rows.some((r) => r.title === T1 && r.kind === 'genre'), JSON.stringify(rows));
  check('la carte disparaît après le refus', await cardOf(p, T1).count() === 0 || (await p.locator('.reco.is-leaving').count()) >= 1);
  check('la barre « Annuler » apparaît', /Compris : moins de ce genre/.test(await p.locator('.undo-bar').innerText()), await p.locator('.undo-bar').innerText());
  await p.locator('.undo-bar__btn').click();
  await p.waitForTimeout(900);
  rows = (await rest(A, 'dismissed_suggestions?select=title,kind')).data;
  check('Annuler : le refus est supprimé et la suggestion revient', !rows.length && (await cardOf(p, T1).count()) === 1, JSON.stringify(rows));

  await p.waitForTimeout(500);
  await react(T2, 'Plus comme ça');
  await p.waitForTimeout(500);
  await react(T3, 'Vu, je ne note pas');
  await p.waitForTimeout(500);
  await react(T4, 'Pas intéressé');
  await p.waitForTimeout(500);
  rows = (await rest(A, 'dismissed_suggestions?select=title,kind')).data;
  const kinds = Object.fromEntries(rows.map((r) => [r.title, r.kind]));
  check('les 3 autres types sont enregistrés (more, seen, skip)', kinds[T2] === 'more' && kinds[T3] === 'seen' && kinds[T4] === 'skip', JSON.stringify(kinds));
  check('porte « Idées écartées 2 » (« Plus comme ça » n’est pas une idée écartée)', /Idées écartées\s*2/.test(await p.locator('.door[href="#/refus"]').innerText()), await p.locator('.door[href="#/refus"]').innerText());
  check('la barre d’annulation disparaît seule après 8 s', await (async () => { await p.waitForTimeout(8500); return (await p.locator('.undo-bar').count()) === 0; })());

  // ---- Idées écartées
  await p.locator('.door[href="#/refus"]').click();
  await p.waitForSelector('.refused__row');
  const refused = await p.locator('.refused__row').allInnerTexts();
  check('Idées écartées : 3 lignes avec le type de réaction', refused.length === 3 && refused.some((t) => t.includes(T2) && /Plus comme ça/.test(t)) && refused.some((t) => t.includes(T3) && /Vu, sans note/.test(t)) && refused.some((t) => t.includes(T4) && /Pas intéressé/.test(t)), JSON.stringify(refused));
  await p.locator('.refused__row', { hasText: T4 }).locator('button').click();
  await p.waitForTimeout(800);
  check('Idées écartées : « Annuler le refus » retire la ligne et la base', (await p.locator('.refused__row').count()) === 2 && (await count(A, 'dismissed_suggestions')) === 2);
  check('Idées écartées : sans texte cassé ni erreur', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.goto(`${SITE}#/pour-toi`);
  await p.waitForSelector('.reco');
  check('Pour toi : l’œuvre dont j’ai annulé le refus revient, pas celles encore refusées',
    (await cardOf(p, T4).count()) === 1 && (await cardOf(p, T2).count()) === 0 && (await cardOf(p, T3).count()) === 0);
  // « À voir » et filtres
  await cardOf(p, T5).locator('button', { hasText: 'À voir' }).click();
  await p.waitForTimeout(900);
  check('« À voir » : l’œuvre est ajoutée à ma liste puis quitte les suggestions', (await count(A, 'watchlist')) === 1 && (await cardOf(p, T5).count()) === 0);
  await p.locator('.segmented__btn', { hasText: 'Séries' }).click();
  check('filtre « Séries » : plus de suggestion de film', (await p.locator('.reco').count()) === 0);
  await p.locator('.segmented__btn', { hasText: 'Tout' }).click();
  check('Pour toi : aucun texte « null/undefined/NaN » ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();
}

// =================================================================== 2. Mes amis ont aimé
if (want(2)) {
  const { A, B, F } = await seed('a');
  const p = await open(b);
  await cut(p);
  await login(p, A);
  await p.goto(`${SITE}#/pour-toi`); await p.waitForSelector('.subnav');
  check('onglet « Mes amis ont aimé » visible à côté de « Suggestions »', (await p.locator('.subnav__link', { hasText: 'Mes amis ont aimé' }).count()) === 1);
  await p.locator('.subnav__link', { hasText: 'Mes amis ont aimé' }).click();
  await p.waitForSelector('.friend-fans', { timeout: 15000 });
  const titles = await p.locator('.reco__title').allInnerTexts();
  check('amis : Parasite et Joker proposés (jamais mes propres films)', ['Parasite', 'Joker'].every((t) => titles.includes(t)) && !titles.includes('Inception'), JSON.stringify(titles));
  const parasite = cardOf(p, 'Parasite');
  const line = await parasite.locator('.friend-fans__line').innerText();
  check('Parasite : « Romain … Fanny » avec les notes', new RegExp(`romain_?\\w*`, 'i').test(line) && /fanny/i.test(line) && /★/.test(line), line);
  const consText = await cardOf(p, 'Mauvais plan').locator('.reco__cons').allInnerTexts().catch(() => []);
  check('Mauvais plan : adoré par Fanny, « n’a pas aimé » de Romain (ami compatible)', /n.a pas aimé/i.test(consText.join(' ')) && /romain/i.test(consText.join(' ')), JSON.stringify(consText));
  // niveaux
  const level = (name) => p.locator('.friends-page__level .segmented__btn', { hasText: name });
  await level('Faible').click(); await p.waitForTimeout(700);
  const faible = await p.locator('.reco__title').allInnerTexts();
  const faibleLine = await cardOf(p, 'Parasite').locator('.friend-fans__line').innerText().catch(() => '');
  check('niveau « Faible » : seuls les amis très compatibles (Romain) comptent, pas Fanny', faible.includes('Parasite') && /romain/i.test(faibleLine) && !/fanny/i.test(faibleLine) && !faible.includes('Mauvais plan'), `${JSON.stringify(faible)} / ${faibleLine}`);
  await level('Coupé').click(); await p.waitForTimeout(500);
  check('niveau « Coupé » : section désactivée, plus aucune carte', (await p.locator('.reco').count()) === 0 && /Section désactivée/.test(await p.locator('#view').innerText()));
  check('le réglage est enregistré dans mon compte (user_settings.prefs)', (await rest(A, 'user_settings?select=prefs')).data[0]?.prefs?.friendsWeight === 0, JSON.stringify((await rest(A, 'user_settings?select=prefs')).data));
  await level('Fort').click(); await p.waitForTimeout(700);
  check('niveau « Fort » : tout revient', (await p.locator('.reco').count()) >= 3);
  await level('Normal').click(); await p.waitForTimeout(500);
  // filtres
  await p.locator('select[aria-label="Filtrer par ami"]').selectOption({ label: F.pseudo });
  await p.waitForTimeout(400);
  check('filtre « par ami » : seulement les avis de Fanny', (await p.locator('.reco').allInnerTexts()).every((t) => /fanny/i.test(t)) && (await p.locator('.reco').count()) >= 1);
  await p.locator('select[aria-label="Filtrer par ami"]').selectOption('');
  await p.locator('.segmented__btn', { hasText: 'Séries' }).first().click();
  await p.waitForTimeout(300);
  check('filtre « Séries » : rien (ce sont des films)', (await p.locator('.reco').count()) === 0);
  await p.locator('.segmented__btn', { hasText: 'Tout' }).first().click();
  // réaction depuis cette page
  await cardOf(p, 'Joker').locator('.react__toggle').click();
  await cardOf(p, 'Joker').locator('.react__item', { hasText: 'Pas intéressé' }).click();
  await p.waitForTimeout(700);
  check('amis : « Pas intéressé » enregistre le refus et retire la carte', (await rest(A, 'dismissed_suggestions?select=title')).data.some((r) => r.title === 'Joker') && (await cardOf(p, 'Joker').count()) === 0);
  await p.locator('.undo-bar__btn').click(); await p.waitForTimeout(700);
  check('amis : « Annuler » le remet', (await cardOf(p, 'Joker').count()) === 1);
  // « Déjà vu → noter » : la carte quitte la liste
  await cardOf(p, 'Joker').locator('button', { hasText: 'À voir' }).click();
  await p.waitForTimeout(800);
  check('amis : « À voir » ajoute à ma liste et la carte disparaît', (await count(A, 'watchlist')) === 1 && (await cardOf(p, 'Joker').count()) === 0);
  // Pour toi n'est plus influencé par mes amis : Parasite (aimé par mes amis) n'y est pas poussé
  await p.goto(`${SITE}#/pour-toi`); await p.waitForSelector('.reco');
  check('Pour toi : aucun avis d’ami affiché', !/romain|fanny/i.test(await p.locator('#view').innerText()));
  await p.goto(`${SITE}#/amis-ont-aime`); await p.waitForTimeout(800);
  check('amis : aucun texte cassé ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();
  void B;
}

// =================================================================== 3. sans la migration V6
if (want(3)) {
  const { A } = await seed('n');
  const p = await open(b);
  await cut(p);
  let blocked = 0;
  await p.route('**/rest/v1/dismissed_suggestions**', (route) => {
    const url = route.request().url();
    if (/kind/.test(url) || /kind/.test(route.request().postData() || '')) {
      blocked++;
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '42703', message: 'column dismissed_suggestions.kind does not exist' }) });
    }
    return route.continue();
  });
  await login(p, A);
  await p.goto(`${SITE}#/pour-toi`); await p.waitForSelector('.reco', { timeout: 15000 });
  check('sans migration V6 : Pour toi s’affiche', (await p.locator('.reco').count()) >= 8);
  check('sans migration V6 : un seul bouton « Pas intéressé » (pas de menu)', (await p.locator('.react__toggle').count()) === 0 && (await p.locator('.reco').first().locator('button', { hasText: 'Pas intéressé' }).count()) === 1);
  check('sans migration V6 : pas de découverte « Sors de ta zone » cassée', !(await badText(p)).length);
  await cardOf(p, 'Memento').locator('button', { hasText: 'Pas intéressé' }).click();
  await p.waitForSelector('.undo-bar.is-visible', { timeout: 5000 });
  const rows = (await rest(A, 'dismissed_suggestions?select=title,kind')).data;
  check('sans migration V6 : le refus est quand même enregistré (sans type, « skip » par défaut)', rows.length === 1 && rows[0].title === 'Memento', JSON.stringify(rows));
  await p.goto(`${SITE}#/refus`); await p.waitForSelector('.refused__row');
  check('sans migration V6 : Idées écartées fonctionne', (await p.locator('.refused__row').count()) === 1 && /Pas intéressé/.test(await p.locator('.refused__row').innerText()));
  await p.goto(`${SITE}#/amis-ont-aime`); await p.waitForTimeout(1500);
  check('sans migration V6 : Mes amis ont aimé fonctionne', (await p.locator('.reco').count()) >= 1 && (await p.locator('.react__toggle').count()) === 0);
  check('sans migration V6 : aucune erreur JavaScript', !p.errors.length && blocked > 0, `${p.errors.join('|')} bloqués=${blocked}`);
  await p.context().close();
}

// =================================================================== 4. import / export
if (want(4)) {
  const S = await mk('source'); const T = await mk('cible'); const U = await mk('doublons');
  const it = (o) => item(S, { source: 'wikidata', ...o });
  const dune = await it({ source_id: `QD1${run}`, title: 'Dune', year: 2021, genres: ['Science-fiction'] });
  const dune84 = await it({ source_id: `QD0${run}`, title: 'Dune', year: 1984, genres: ['Science-fiction'] }); // remake : autre œuvre
  const heat = await it({ source_id: `QR1${run}`, title: 'Heat', year: 1995 });
  const alien = await it({ source_id: `QW1${run}`, title: 'Alien', year: 1979 });
  const sev = await item(S, { source: 'tvmaze', source_id: `${900000 + parseInt(run, 36) % 9999}`, type: 'serie', title: 'Severance', year: 2022, genres: ['Drame'] });
  await rate(S, dune, 5, { comment: 'Superbe' }); await rate(S, dune84, 3); await rate(S, heat, 4);
  await rate(S, sev, 5, { season: 1, episode: 1 }); await rate(S, sev, 4, { season: 1, episode: 2 });
  await rest(S, 'watchlist', { method: 'POST', body: { item_id: alien.id } });

  const login2 = async (conf, u) => { const p = await open(b, conf); await cut(p); await login(p, u); await p.goto(`${SITE}#/reglages/donnees`); await p.waitForSelector('.data'); return p; };
  const fileOf = (json) => ({ name: 'sauvegarde.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });

  // -- export réel depuis le site (téléchargement)
  const ps = await login2({}, S);
  const [dl] = await Promise.all([ps.waitForEvent('download'), ps.locator('button', { hasText: 'Exporter tout (JSON)' }).click()]);
  const exported = JSON.parse(await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8'));
  check('export : 5 œuvres, 5 notes, 1 à voir', exported.oeuvres.length === 5 && exported.notes.length === 5 && exported.a_voir.length === 1, `${exported.oeuvres.length}/${exported.notes.length}/${exported.a_voir.length}`);
  await ps.context().close();

  // -- 1. import dans un compte vide
  const pt = await login2({}, T);
  const modalText = () => pt.locator('.modal__panel').innerText();
  await pt.locator('input[type=file]').setInputFiles(fileOf(exported));
  await pt.waitForSelector('.modal__panel .verify');
  let t = await modalText();
  check('compte vide : résumé « 5 œuvres : 5 nouvelles, 0 déjà présentes »', /Œuvres\s*5 œuvres : 5 nouvelles, 0 déjà présente/.test(t) || /5 œuvres : 5 nouvelle/.test(t), t);
  check('compte vide : « 5 notes : 5 nouvelles, 0 déjà présente, 0 différente »', /5 notes : 5 nouvelles, 0 déjà présente, 0 différente/.test(t), t);
  check('compte vide : pas de choix de règle (aucune différence)', (await pt.locator('.verify__rule').count()) === 0);
  await pt.locator('.modal__panel button', { hasText: 'Importer' }).last().click();
  await pt.waitForSelector('.verify__progress.is-done', { timeout: 30000 });
  check('compte vide : « Terminé : 5 œuvres ajoutées, 5 notes ajoutées »', /5 œuvres ajoutées, 5 notes ajoutées/.test(await pt.locator('.verify__progress').innerText()), await pt.locator('.verify__progress').innerText());
  check('base : 5 œuvres, 5 notes, 1 œuvre à voir', (await count(T, 'items')) === 5 && (await count(T, 'ratings')) === 5 && (await count(T, 'watchlist')) === 1);
  check('les deux « Dune » (1984 et 2021) restent deux œuvres', (await rest(T, 'items?title=eq.Dune&select=year')).data.length === 2);
  check('les notes d’épisodes de la série sont bien rattachées (S1E1 = 5★, S1E2 = 4★)', (await rest(T, 'ratings?season=eq.1&select=episode,rating&order=episode')).data.map((r) => `${r.episode}:${r.rating}`).join() === '1:5,2:4');
  await pt.locator('.modal__panel button', { hasText: 'Fermer' }).click();
  await pt.waitForTimeout(400);

  // -- 2. double import : rien ne change
  await pt.locator('input[type=file]').setInputFiles(fileOf(exported));
  await pt.waitForSelector('.modal__panel .verify');
  t = await modalText();
  check('même fichier réimporté : « rien à importer », pas de bouton Importer', /Tout est déjà dans ton compte/.test(t) && (await pt.locator('.modal__panel button:visible', { hasText: 'Importer' }).count()) === 0, t);
  check('même fichier réimporté : « 5 notes : 0 nouvelle, 5 déjà présentes »', /5 notes : 0 nouvelle, 5 déjà présentes, 0 différente/.test(t), t);
  check('base inchangée après le double import', (await count(T, 'items')) === 5 && (await count(T, 'ratings')) === 5);
  await pt.locator('.modal__panel button', { hasText: 'Annuler' }).click();
  await pt.waitForTimeout(400);

  // -- 3. conflits : la note de Dune passe de 5 à 2 dans le fichier, plus récente
  const changed = JSON.parse(JSON.stringify(exported));
  const duneId = changed.oeuvres.find((o) => o.title === 'Dune' && o.year === 2021).id;
  const n = changed.notes.find((x) => x.item_id === duneId && x.season == null);
  n.rating = 2; n.comment = 'Finalement bof'; n.updated_at = new Date(Date.now() + 3600e3).toISOString();
  await pt.locator('input[type=file]').setInputFiles(fileOf(changed));
  await pt.waitForSelector('.modal__panel .verify');
  t = await modalText();
  check('conflit : « 1 différente », choix de règle affiché, « garder la plus récente » coché', /5 notes : 0 nouvelle, 4 déjà présentes, 1 différente/.test(t) && (await pt.locator('.verify__rule').count()) === 1 && await pt.locator('input[name=merge-rule][value=recent]').isChecked(), t);
  await pt.locator('.verify__diff summary').click();
  check('conflit : le détail montre « 5★ (toi) · 2★ (fichier) »', /5★ \(toi\) · 2★ \(fichier\)/.test(await pt.locator('.verify__diff').innerText()), await pt.locator('.verify__diff').innerText());
  check('conflit : la note de sécurité est annoncée', /sauvegarde de sécurité/.test(await modalText()));
  await pt.locator('input[name=merge-rule][value=mine]').check();
  await pt.waitForTimeout(200);
  check('règle « Garder la mienne » : aucune note remplacée, plus d’annonce de sauvegarde de sécurité', !/sera remplacée/.test(await modalText()) && /→ toi/.test(await pt.locator('.verify__diff').textContent()));
  await pt.locator('input[name=merge-rule][value=recent]').check();
  await pt.locator('.modal__panel button', { hasText: 'Importer' }).last().click();
  await pt.waitForSelector('.verify__progress.is-done', { timeout: 30000 });
  const dunes = (await rest(T, `ratings?item_id=in.(${(await rest(T, 'items?title=eq.Dune&year=eq.2021&select=id')).data.map((r) => r.id).join()})&select=rating,comment`)).data;
  check('règle « plus récente » : la note du fichier (2★, « Finalement bof ») a gagné', dunes.length === 1 && dunes[0].rating === 2 && dunes[0].comment === 'Finalement bof', JSON.stringify(dunes));
  const safeties = (await rest(T, 'backups?select=kind,size_kb')).data;
  check('une sauvegarde de sécurité a été faite juste avant le remplacement', safeties.length >= 1, JSON.stringify(safeties));
  check('toujours 5 notes (pas de doublon créé)', (await count(T, 'ratings')) === 5);
  await pt.locator('.modal__panel button', { hasText: 'Fermer' }).click();
  check('compte : aucun texte cassé ni erreur JavaScript', !(await badText(pt)).length && !pt.errors.length, (await badText(pt)).join(',') + pt.errors.join('|'));
  await pt.context().close();

  // -- 4. fichier avec des doublons internes (œuvre, note, à voir) importé dans un 3e compte
  const dirty = JSON.parse(JSON.stringify(exported));
  dirty.oeuvres.push({ ...dirty.oeuvres.find((o) => o.title === 'Heat'), id: 'copie-heat' });
  dirty.notes.push({ ...dirty.notes.find((x) => x.rating === 4 && x.season == null), item_id: 'copie-heat' });
  dirty.notes.push({ ...dirty.notes.find((x) => x.rating === 4 && x.season == null) });
  dirty.a_voir.push({ ...dirty.a_voir[0] });
  const pu = await login2({}, U);
  await pu.locator('input[type=file]').setInputFiles(fileOf(dirty));
  await pu.waitForSelector('.modal__panel .verify');
  t = await pu.locator('.modal__panel').innerText();
  check('doublons dans le fichier : annoncés et comptés une seule fois', /Le fichier contenait des doublons/.test(t) && /5 œuvres : 5 nouvelles/.test(t) && /5 notes : 5 nouvelles/.test(t), t);
  await pu.locator('.modal__panel button', { hasText: 'Importer' }).last().click();
  await pu.waitForSelector('.verify__progress.is-done', { timeout: 30000 });
  check('doublons dans le fichier : base = 5 œuvres, 5 notes, 1 à voir (aucun doublon)', (await count(U, 'items')) === 5 && (await count(U, 'ratings')) === 5 && (await count(U, 'watchlist')) === 1, `${await count(U, 'items')}/${await count(U, 'ratings')}`);
  await pu.context().close();

  // -- 5. iPhone + mode clair : l'écran de vérification tient dans l'écran
  const pp = await login2({ phone: true, light: true }, T);
  await pp.locator('input[type=file]').setInputFiles(fileOf(changed));
  await pp.waitForSelector('.modal__panel .verify');
  await pp.waitForTimeout(600);
  check('iPhone clair : écran de vérification sans débordement horizontal', (await overflow(pp)) <= 1 && (await pp.locator('.modal__panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)));
  await pp.screenshot({ path: '/tmp/v6-import-iphone.png' });
  check('iPhone clair : aucun texte cassé ni erreur JavaScript', !(await badText(pp)).length && !pp.errors.length, (await badText(pp)).join(',') + pp.errors.join('|'));
  await pp.context().close();
}

// =================================================================== 5. iPhone + mode clair : les écrans de la V6
if (want(5)) {
  const { A } = await seed('p');
  const p = await open(b, { phone: true, light: true });
  await cut(p);
  await login(p, A);
  await p.goto(`${SITE}#/pour-toi`); await p.waitForSelector('.reco', { timeout: 15000 }); await p.waitForTimeout(500);
  check('iPhone clair : Pour toi sans débordement horizontal', (await overflow(p)) <= 1, String(await overflow(p)));
  await p.locator('.reco').first().locator('.react__toggle').click();
  const menu = await p.locator('.reco').first().locator('.react__menu').boundingBox();
  const vp = p.viewportSize();
  check('iPhone clair : le menu Réagir reste dans l’écran', menu && menu.x >= 0 && menu.x + menu.width <= vp.width + 1, JSON.stringify(menu));
  await p.screenshot({ path: '/tmp/v6-pourtoi-iphone.png' });
  await p.keyboard.press('Escape');
  // un menu ouvert sur une carte du bas de l'écran ne passe pas sous la barre d'onglets
  const low = p.locator('.reco').nth(5);
  await low.scrollIntoViewIfNeeded();
  await p.evaluate(() => { const el = document.querySelectorAll('.reco')[5]; window.scrollBy(0, el.getBoundingClientRect().bottom - (window.innerHeight - 150)); });
  await low.locator('.react__toggle').click();
  const bottom = await low.locator('.react__menu').boundingBox();
  const tab = await p.locator('.nav--bottom').boundingBox();
  check('iPhone clair : le menu Réagir ne passe pas sous la barre d’onglets du bas', bottom && tab && bottom.y + bottom.height <= tab.y + 1 && bottom.y >= 0, JSON.stringify({ bottom, tab }));
  await p.keyboard.press('Escape');
  await p.locator('.reco').first().locator('.reco__whybtn').click();
  check('iPhone clair : « Pourquoi ? » sans débordement', (await overflow(p)) <= 1);
  await p.goto(`${SITE}#/amis-ont-aime`); await p.waitForSelector('.reco', { timeout: 15000 }); await p.waitForTimeout(400);
  check('iPhone clair : Mes amis ont aimé sans débordement', (await overflow(p)) <= 1, String(await overflow(p)));
  await p.screenshot({ path: '/tmp/v6-amis-iphone.png' });
  await p.goto(`${SITE}#/refus`); await p.waitForTimeout(500);
  check('iPhone clair : Idées écartées (vide) sans débordement', (await overflow(p)) <= 1 && /Aucune idée écartée/.test(await p.locator('#view').innerText()));
  check('iPhone clair : aucun texte cassé ni erreur JavaScript', !(await badText(p)).length && !p.errors.length, (await badText(p)).join(',') + p.errors.join('|'));
  await p.context().close();
}

await b.close();
done();
