// Tests sans navigateur des calculs de la page Statistiques (V7, mission 3) : js/cerveau/stats.js
//   node tests/cerveau/stats.test.mjs
import {
  calendarHeatmap, weekdayStats, longestStreak, peakTimes, periodStats, recordsOf, peopleAndDecades, publicGap, yearProjection, minutesByDay,
} from '../../js/cerveau/stats.js';
import { buildViewings, viewingsOf } from '../../js/stats/core.js';

let ok = 0; let ko = 0;
const check = (name, cond, extra = '') => { if (cond) { ok += 1; console.log(`✅ ${name}`); } else { ko += 1; console.log(`❌ ${name} ${extra}`); } };

const item = (id, o = {}) => ({ id, type: 'film', title: `Film ${id}`, year: 2000 + id, source: 'wikidata', source_id: `Q${id}`, genres: [], directors: [], runtime: 100, ...o });
const items = new Map([1, 2, 3, 4, 5, 6].map((id) => [id, item(id, { directors: [{ id: `d${id % 2}`, name: `Réal ${id % 2}` }], year: id <= 3 ? 1995 : 2012, runtime: 80 + id * 10 })]));
const view = (id, date, minutes = 100, extra = {}) => ({ itemId: id, item: items.get(id), kind: 'film', date, minutes, estimated: false, rating: null, season: null, episode: null, ...extra });
const views = [view(1, '2026-12-10'), view(2, '2026-12-11'), view(3, '2026-12-12'), view(4, '2026-12-15', 200), view(5, '2026-11-01')];

// calendrier
const cal = calendarHeatmap(views, '2026-12-18', 53);
check('calendrier : 53 colonnes de 7 jours', cal.weeks.length === 53 && cal.weeks.every((w) => w.days.length === 7));
check('calendrier : chaque colonne commence un lundi', cal.weeks.every((w) => new Date(`${w.start}T12:00:00Z`).getUTCDay() === 1));
const flat = cal.weeks.flatMap((w) => w.days);
check('calendrier : aujourd’hui est dans la dernière colonne, après lui « futur »', flat.find((d) => d.date === '2026-12-18') && flat.filter((d) => d.future).length === 2); // sam. 19, dim. 20
check('calendrier : niveaux 0 à 4, 0 = rien de vu', flat.every((d) => d.level >= 0 && d.level <= 4) && flat.find((d) => d.date === '2026-12-14').level === 0 && flat.find((d) => d.date === '2026-12-10').level > 0);
check('calendrier : le jour le plus chargé est au niveau 4', flat.find((d) => d.date === '2026-12-15').level === 4);
check('calendrier : un mois par étiquette', cal.months.length >= 12 && cal.months.every((m) => m.week >= 0 && m.week < 53));

// jours, série, pics
const wd = weekdayStats(views);
check('jours de la semaine : 7 cases, minutes cohérentes', wd.length === 7 && wd.reduce((a, d) => a + d.minutes, 0) === 600);
check('jeudi 10 déc. = jeudi (index 3)', wd[3].days === 1);
const st = longestStreak(views);
check('plus longue série : 3 jours d’affilée du 10 au 12', st.days === 3 && st.from === '2026-12-10' && st.to === '2026-12-12', JSON.stringify(st));
check('série : aucun visionnage → 0', longestStreak([]).days === 0);
check('série : jours sans date ignorés', longestStreak([view(1, null)]).days === 0);
const peak = peakTimes(views);
check('pic : décembre est le mois le plus chargé', peak.month === '2026-12' && peak.monthMinutes === 500);
check('minutes par jour : plusieurs visionnages le même jour s’additionnent', minutesByDay([view(1, '2026-01-01', 30), view(2, '2026-01-01', 45)]).get('2026-01-01') === 75);

// records
const ratings = [{ item_id: 1, season: null, episode: null, rating: 5 }, { item_id: 2, season: null, episode: null, rating: 1.5 }, { item_id: 3, season: null, episode: null, rating: 3 }];
const rec = recordsOf(views, ratings, items);
check('records : le plus long (200 min) = film 4', rec.longest?.id === 4 && rec.longest.minutes === 200);
check('records : le plus ancien = année 1995', rec.oldest?.year === 1995);
check('records : mieux noté 5, moins bien noté 1,5', rec.best?.rating === 5 && rec.worst?.rating === 1.5);
check('records : jour record = le 15 décembre', rec.topDay?.date === '2026-12-15');
const eps = [view(6, '2026-12-01', 40, { kind: 'episode', season: 1, episode: 1 }), view(6, '2026-12-01', 40, { kind: 'episode', season: 1, episode: 2 }), view(6, '2026-12-01', 40, { kind: 'episode', season: 1, episode: 3 }), view(6, '2026-12-02', 40, { kind: 'episode', season: 1, episode: 4 })];
check('records : série bingée = 3 épisodes le même jour', recordsOf(eps, [], items).binge?.episodes === 3);
check('records : rien de vu → tout vide, sans erreur', (() => { const r = recordsOf([], [], items); return !r.longest && !r.best && !r.binge && !r.topDay; })());

// réalisateurs et décennies
const pd = peopleAndDecades(views, ratings, items);
check('réalisateurs : classés par nombre d’œuvres', pd.directors.length === 2 && pd.directors[0].value >= pd.directors[1].value);
check('décennies : « Années 2010 » avant « Années 1990 »', pd.decades.map((d) => d.label).join() === 'Années 2010,Années 1990', pd.decades.map((d) => d.label).join());

// toi contre le public
const tmdb = new Map([[1, { rating_public: 6 }], [2, { rating_public: 6 }], [3, { rating_public: 6 }], [4, { rating_public: 6 }], [5, { rating_public: 6 }]]);
const rated = [1, 2, 3, 4, 5].map((id) => ({ item_id: id, season: null, episode: null, rating: 4.5 }));
const gap = publicGap(views, rated, items, tmdb);
check('public : 5 œuvres comparables → écart +1,5 « généreux »', gap && gap.count === 5 && Math.abs(gap.delta - 1.5) < 1e-9 && gap.verdict === 'genereux');
check('public : note du public ramenée sur 5', gap && gap.public === 3);
check('public : moins de 5 œuvres → null', publicGap(views.slice(0, 3), rated, items, tmdb) === null);
check('public : pas de table TMDB → null', publicGap(views, rated, items, new Map()) === null);
const sev = publicGap(views, rated.map((r) => ({ ...r, rating: 1.5 })), items, tmdb);
check('public : plus bas que le public → « sévère »', sev?.verdict === 'severe');
check('public : écarts triés du plus grand au plus petit', gap.gaps.every((g, i, a) => i === 0 || Math.abs(a[i - 1].gap) >= Math.abs(g.gap)));

// projection
check('projection : 100 films au 1er juillet (182 j) → 201 au 31 décembre', yearProjection(100, '2026-07-01', 2026) === 201, String(yearProjection(100, '2026-07-01', 2026)));
check('projection : jamais en dessous de ce qui est déjà vu', yearProjection(120, '2026-12-30', 2026) >= 120);
check('projection : une année passée → null', yearProjection(50, '2026-12-18', 2025) === null);
check('projection : trop tôt dans l’année (janvier) → null', yearProjection(3, '2026-01-10', 2026) === null);

{ // (un bloc à part : ses œuvres ne se mélangent pas aux précédentes)
  // ---- statistiques : moyenne et répartition avec des demi-étoiles, anciennes notes intactes
  const items = new Map([[1, { id: 1, type: 'film', title: 'A', runtime: 100 }], [2, { id: 2, type: 'film', title: 'B', runtime: 100 }], [3, { id: 3, type: 'film', title: 'C', runtime: 100 }]]);
  const rows = [
    { id: 1, item_id: 1, season: null, episode: null, rating: 3.5, watched_on: '2026-03-01' },
    { id: 2, item_id: 2, season: null, episode: null, rating: 5, watched_on: '2026-03-02' },
    { id: 3, item_id: 3, season: null, episode: null, rating: 2, watched_on: '2026-03-03' },
  ];
  const stats = periodStats(buildViewings(items, rows), rows, items, { kind: 'all', key: '' }, '2026-12-16');
  check('moyenne de 3,5 / 5 / 2 = 3,5 ; répartition sur 10 barres', stats.average === 3.5 && stats.distributionWorks.length === 10 && stats.distributionWorks[6] === 1 && stats.distributionWorks[9] === 1 && stats.distributionWorks[3] === 1, [stats.average, stats.distributionWorks]);
}

{ // ---- (audit après la V8) visionnages gardés tant que rien n'a changé
  const items = new Map([[1, { id: 1, type: 'film', title: 'A', runtime: 100 }]]);
  const rows = [{ id: 1, item_id: 1, season: null, episode: null, rating: 3.5, watched_on: '2026-03-01' }];
  const premier = viewingsOf(items, rows, 1);
  check('même version des données : le calcul n’est pas refait', viewingsOf(items, rows, 1) === premier && premier.viewings.length === 1);
  items.set(1, { ...items.get(1), runtime: 120 }); // (le site modifie la même Map et augmente state.rev)
  check('nouvelle version : tout est recalculé', viewingsOf(items, rows, 2).viewings[0].minutes === 120);
  check('autres notes, même version : recalculé', viewingsOf(items, [], 2).viewings.length === 0);
  check('sans numéro de version (serveur) : jamais gardé', viewingsOf(items, rows) !== viewingsOf(items, rows));
}

console.log(`\n${ok} réussis, ${ko} échoués`);
process.exit(ko ? 1 : 0);
