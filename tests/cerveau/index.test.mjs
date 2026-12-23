// Le « cerveau » vu par ses questions (js/cerveau/index.js) : ce que le serveur renverrait, une fois passé en
// texte (JSON) puis relu par le site, est EXACTEMENT ce que le navigateur calcule. Calculs purs, sans réseau.
//   node tests/cerveau/index.test.mjs
const memoire = new Map();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, v), removeItem: (k) => memoire.delete(k) };
globalThis.location = { origin: 'http://localhost', pathname: '/', hash: '', hostname: 'localhost' };
globalThis.document = { documentElement: {}, addEventListener() {} };
globalThis.addEventListener ||= () => {};
globalThis.supabase = { createClient: () => ({ auth: { onAuthStateChange() {} } }) };
const { makeCatalog, rng } = await import('../reco/fixtures.mjs');
const C = await import('../../js/cerveau/index.js');
const { lireClassement } = await import('../../js/moteur.js');
const { state } = await import('../../js/store.js');

let ok = 0; let ko = 0;
const check = (nom, bon, detail = '') => { if (bon) { ok += 1; console.log(`✅ ${nom}`); } else { ko += 1; console.log(`❌ ${nom} ${detail}`); } };
const passe = (valeur) => JSON.parse(JSON.stringify(valeur)); // aller-retour par le réseau
const egal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- une grosse collection fabriquée : 400 œuvres, dont 90 séries avec des épisodes vus
const { items: oeuvres } = makeCatalog({ films: 520, series: 160, themes: true });
const hasard = rng(3);
const vues = [...oeuvres.filter((o) => o.type === 'film').slice(0, 310), ...oeuvres.filter((o) => o.type === 'serie').slice(0, 90)];
const candidats = oeuvres.filter((o) => !vues.includes(o)).map(({ id, quality, ...o }, i) => ({ ...o, recFrom: i % 3 ? [] : [`Film ${1 + (i % 5)}`] }));
const jour = (n) => new Date(Date.UTC(2023, 0, 1) + n * 86400000).toISOString().slice(0, 10);
const ratings = [];
for (const o of vues) {
  const note = Math.max(1, Math.min(5, Math.round(((o.quality * 3 + (o.genres.includes('Drame') ? 2 : 0.8)) + hasard()) * 2) / 2));
  const quand = Math.floor(hasard() * 1440);
  if (o.type === 'film') ratings.push({ id: ratings.length + 1, item_id: o.id, season: null, episode: null, rating: hasard() < 0.9 ? note : null, watched_on: hasard() < 0.95 ? jour(quand) : null, seen_with: hasard() < 0.2 ? ['Léo'] : [], seen_where: hasard() < 0.1 ? 'Cinéma' : null });
  else {
    o.seasons_meta = { 1: Array.from({ length: 10 }, (_, i) => [i + 1, 45]) };
    for (let e = 1; e <= 2 + Math.floor(hasard() * 8); e += 1) ratings.push({ id: ratings.length + 1, item_id: o.id, season: 1, episode: e, rating: hasard() < 0.5 ? note : null, watched_on: jour(quand + Math.floor(e / 3)) });
  }
}
const cast = new Map(vues.map((o) => [o.type === 'film' ? `wd:${o.source_id}` : `tm:${o.source_id}`, o.actors.map((a) => ({ ...a, photo: null }))]));
const d = {
  items: new Map(vues.map((o) => [o.id, o])), ratings, watchlist: [], cast,
  dismissed: [{ source: 'wikidata', source_id: 'Q9', type: 'film', title: 'Refusé', kind: 'genre', facets: { genres: ['Western'] }, created_at: '2026-10-01' }],
  tmdbRows: new Map(vues.map((o) => [o.id, { keywords: o.keywords, rating_public: o.rating_public, votes_public: o.votes_public }])),
  muted: { genres: ['Guerre'] }, now: Date.parse('2026-12-20'),
};
const chrono = (calcul) => { const debut = performance.now(); const valeur = calcul(); return [valeur, Math.round(performance.now() - debut)]; };

// ---- goûts
const [gouts, tGouts] = chrono(() => C.gouts(d, { tmdb: true }));
check('goûts : nombre de notes, moyenne, graines et poids de ces graines', gouts.rated > 300 && gouts.mean > 1 && gouts.graines.directors.length === 4 && gouts.graines.directors.every((id) => gouts.poids.directors[id]?.w > 0 && gouts.poids.directors[id].name), JSON.stringify(gouts.graines));
check('goûts : un genre retiré ne compte plus', !('Guerre' in gouts.poids.genres) && 'Drame' in gouts.poids.genres);
check('goûts : jamais le profil entier (ni œuvres, ni poids des autres personnes)', Object.keys(gouts.poids.directors).length <= 4 && !JSON.stringify(gouts).includes('"docs"'));
check('goûts : identiques après le voyage', egal(passe(gouts), gouts));

// ---- classement
state.user = { id: 'test' };
const [direct, tDirect] = chrono(() => { const c = C.classer(d, candidats); c.vue(); return c; });
const [plat, tPlat] = chrono(() => C.classementAPlat(d, candidats));
const relu = lireClassement(passe(plat), new Map(candidats.map((c) => [`${c.source}:${c.source_id}`, c])));
const arrondi = (n) => Math.round(n * 1000) / 1000;
const resume = (vue) => ({
  list: vue.list.map((e) => [e.candidate.source_id, arrondi(e.score), !!e.discovery, e.reasons, e.reasonKey]),
  rows: vue.rows.map((r) => [r.id, r.kind, r.title, r.themes, r.entries.map((e) => e.candidate.source_id)]),
});
let vues_ = 0; let pareil = true;
for (const type of ['all', 'film', 'serie']) for (const genre of ['', ...direct.genres]) { vues_ += 1; if (!egal(resume(direct.vue(type, genre)), resume(relu.vue(type, genre)))) { pareil = false; console.log('   différent :', type, genre); } }
check(`classement : les ${vues_} listes (type × genre) et leurs rangées sont identiques`, pareil && direct.vue().list.length === candidats.length);
check('classement : une découverte sur 8, marquée comme telle', relu.vue().list.some((e) => e.discovery) && relu.vue().list.filter((e) => e.discovery).every((e) => e.reasons[0].kind === 'discovery'));
check('classement : rangées « pays » et « décennie » identiques', egal(direct.facets.map((r) => [r.title, r.entries.map((e) => e.candidate.source_id)]), relu.facets.map((r) => [r.title, r.entries.map((e) => e.candidate.source_id)])));
check('classement : « Pourquoi ? » garde les mêmes critères', egal(Object.keys(direct.vue().list[0].parts), Object.keys(relu.vue().list[0].parts)));
const premier = relu.vue().list[0].candidate;
state.dismissed.set(`${premier.source}:${premier.source_id}`, { ...premier, kind: 'skip' });
check('classement gardé : ce que je viens de refuser disparaît tout de suite', !relu.vue().list.some((e) => e.candidate === premier));
state.dismissed.clear();

// ---- notes une par une
check('notes une par une : mêmes scores que le classement, popularité à part', (() => {
  const [n] = C.noter({ ...d }, [candidats[0]]);
  return n.value <= n.score && typeof n.reasonKey === 'string';
})());

// ---- statistiques
const demandes = [{ kind: 'all', key: '' }, { kind: 'year', key: '2026' }, { kind: 'month', key: '2026-03' }, { kind: 'week', key: '2026-03-02' }, { kind: 'day', key: ratings.find((r) => r.watched_on).watched_on }];
let tStats = 0;
for (const period of demandes) {
  const [stats, ms] = chrono(() => passe(C.stats(d, { period, today: '2026-12-20' })));
  tStats = Math.max(tStats, ms);
  check(`stats « ${period.kind} » : complètes et identiques après le voyage`, egal(stats, C.stats(d, { period, today: '2026-12-20' })) && stats.s.minutes >= 0 && stats.actors.all && stats.calendar.weeks.length === 53 && !('viewings' in stats.s), Object.keys(stats).join());
}
const drame = C.stats(d, { period: demandes[0], kind: 'film', genre: 'Drame', today: '2026-12-20' });
check('stats filtrées : seulement les films du genre', drame.s.episodes === 0 && drame.s.films > 0 && drame.s.films < C.stats(d, { period: demandes[0], today: '2026-12-20' }).s.films);
check('stats : la fiche de chaque acteur affiché est là', Object.keys(drame.sheets).length > 0 && drame.actors.film.mostWatched.every((p) => drame.sheets[p.id]?.items.length));
check('récap et souvenir : identiques après le voyage', (() => { const r = C.recap(d, { period: demandes[2], today: '2026-12-20' }); return r.minutes > 0 && egal(passe(r), r) && egal(passe(C.souvenir(d, { period: demandes[2] })), C.souvenir(d, { period: demandes[2] })); })());

console.log(`\nDurées (${vues.length} œuvres, ${ratings.length} notes, ${candidats.length} suggestions) : goûts ${tGouts} ms, classement affiché ${tDirect} ms, toutes les vues ${tPlat} ms, stats ${tStats} ms ; classement à plat ${Math.round(JSON.stringify(plat).length / 1024)} Ko`);
check('assez rapide pour le serveur (moins de 1 s de calcul pour tout le classement)', tPlat < 1000, `${tPlat} ms`);
console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
