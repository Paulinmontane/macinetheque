// Demi-étoiles (V7) : règles de js/rating.js, répartition, moyennes de la renumérotation et
// sauvegardes (sans navigateur ni réseau).   node tests/unit/rating.test.mjs
globalThis.location = { origin: 'http://localhost', pathname: '/', hash: '' };
globalThis.window = { supabase: { createClient: () => ({}) } };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const R = await import('../../js/rating.js');
const { convertRows } = await import('../../js/numbering.js');
const { normalizeBackup } = await import('../../js/backup.js');
const { state } = await import('../../js/store.js');
const { summarizeRatings, periodStats, buildViewings } = await import('../../js/stats/core.js');

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };

// ---- règles de la note
check('roundHalf : 4,3 → 4,5 ; 4,2 → 4 ; 2,75 → 3 ; 0 → 0,5 ; 7 → 5 ; null → null', R.roundHalf(4.3) === 4.5 && R.roundHalf(4.2) === 4 && R.roundHalf(2.75) === 3 && R.roundHalf(0) === 0.5 && R.roundHalf(7) === 5 && R.roundHalf(null) === null);
check('validRating : 0,5 / 3,5 / 5 valides ; 0, 3,3, 5,5, « abc », vide refusés',
  [0.5, 1, 3.5, 5, '4.5'].every((v) => R.validRating(v) != null) && [0, 3.3, 5.5, 'abc', '', null, undefined, NaN].every((v) => R.validRating(v) === null));
check('formatRating : 4 → « 4 », 3,5 → « 3,5 », 0,5 → « 0,5 »', R.formatRating(4) === '4' && R.formatRating(3.5) === '3,5' && R.formatRating(0.5) === '0,5', [R.formatRating(3.5)]);
check('splitRating : 3,5 → 3 pleines + moitié ; 4 → 4 pleines ; 0,5 → 0 + moitié ; null → rien',
  JSON.stringify([R.splitRating(3.5), R.splitRating(4), R.splitRating(0.5), R.splitRating(null)]) === JSON.stringify([{ full: 3, half: true }, { full: 4, half: false }, { full: 0, half: true }, { full: 0, half: false }]));
check('ratingFromFraction : moitié gauche → demi-étoile, moitié droite → entière ; sans demi-étoiles toujours entière',
  R.ratingFromFraction(4, 0.2) === 3.5 && R.ratingFromFraction(4, 0.5) === 4 && R.ratingFromFraction(4, 0.9) === 4 && R.ratingFromFraction(4, 0.1, false) === 4 && R.ratingFromFraction(1, 0.1) === 0.5);

// ---- répartition : 10 barres, une par demi-étoile ; ancien format de récap (5 barres) lu comme avant
const dist = R.distributionOf([1, 3.5, 3.5, 5, 0.5, null, 7, 3.3]);
check('distributionOf : 10 barres, 0,5→1, 1→1, 3,5→2, 5→1, le reste ignoré', dist.length === 10 && dist[0] === 1 && dist[1] === 1 && dist[6] === 2 && dist[9] === 1 && dist.reduce((a, b) => a + b, 0) === 5, dist);
check('binValue : barre 0 = 0,5 et barre 9 = 5 (10 barres) ; barre 0 = 1 et barre 4 = 5 (ancien récap, 5 barres)', R.binValue(0, 10) === 0.5 && R.binValue(9, 10) === 5 && R.binValue(0, 5) === 1 && R.binValue(4, 5) === 5);

// ---- statistiques : moyenne et répartition avec des demi-étoiles, anciennes notes intactes
const items = new Map([[1, { id: 1, type: 'film', title: 'A', runtime: 100 }], [2, { id: 2, type: 'film', title: 'B', runtime: 100 }], [3, { id: 3, type: 'film', title: 'C', runtime: 100 }]]);
const rows = [
  { id: 1, item_id: 1, season: null, episode: null, rating: 3.5, watched_on: '2026-03-01' },
  { id: 2, item_id: 2, season: null, episode: null, rating: 5, watched_on: '2026-03-02' },
  { id: 3, item_id: 3, season: null, episode: null, rating: 2, watched_on: '2026-03-03' },
];
const stats = periodStats(buildViewings(items, rows), rows, items, { kind: 'all', key: '' }, '2026-12-16');
check('moyenne de 3,5 / 5 / 2 = 3,5 ; répartition sur 10 barres', stats.average === 3.5 && stats.distributionWorks.length === 10 && stats.distributionWorks[6] === 1 && stats.distributionWorks[9] === 1 && stats.distributionWorks[3] === 1, [stats.average, stats.distributionWorks]);
check('note de la série = moyenne de ses saisons (3,5 et 4 → 3,75), sans arrondi', summarizeRatings([{ season: 1, episode: null, rating: 3.5 }, { season: 2, episode: null, rating: 4 }]).value === 3.75);

// ---- renumérotation : la moyenne de notes fusionnées garde le demi-point seulement si les demi-étoiles existent
const original = [{ number: 1, episodes: [1, 2].map((n) => ({ id: 10 + n, number: n, ids: [10 + n], runtime: 50 })) }];
const merged = [{ number: 1, episodes: [{ id: 99, number: 1, ids: [11, 12], runtime: 100 }] }];
const noted = [{ season: 1, episode: 1, rating: 4, watched_on: '2026-01-01' }, { season: 1, episode: 2, rating: 5, watched_on: '2026-01-02' }];
const withHalves = convertRows(noted, original, merged, { halves: true }).find((r) => r.episode === 1);
const withoutHalves = convertRows(noted, original, merged).find((r) => r.episode === 1);
check('(4 + 5) / 2 = 4,5 avec les demi-étoiles', withHalves?.rating === 4.5, withHalves);
check('(4 + 5) / 2 = 5 sans la migration (colonne entière)', withoutHalves?.rating === 5, withoutHalves);

// ---- sauvegardes : 3,5 accepté seulement si la base sait le garder
const file = (rating) => ({ format: 'macinetheque', version: 4, oeuvres: [{ id: 1, type: 'film', source: 'wikidata', source_id: 'Q1', title: 'A', year: 2000 }], notes: [{ id: 1, item_id: 1, season: null, episode: null, rating, comment: null, watched_on: '2026-03-01', runtime: 100 }], watchlist: [], listes: [] });
const kept = (rating) => normalizeBackup(file(rating)).notes?.[0]?.rating;
state.v7 = false;
check('sans la migration : 4 gardé, 3,5 écarté', kept(4) === 4 && kept(3.5) === undefined, [kept(4), kept(3.5)]);
state.v7 = true;
check('avec la migration : 3,5 et 0,5 gardés, 3,3 / 0 / 5,5 / 6 écartés', kept(3.5) === 3.5 && kept(0.5) === 0.5 && kept(3.3) === undefined && kept(0) === undefined && kept(5.5) === undefined && kept(6) === undefined, [kept(3.5), kept(3.3)]);

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
