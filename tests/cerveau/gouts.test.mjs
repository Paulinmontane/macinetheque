// Tests du moteur de suggestions v2 (calculs purs, sans réseau) : profil, lissage, oubli,
// retours, raisons vraies, variété (MMR), découverte 1 sur 8, profils fabriqués.
//   node tests/cerveau/gouts.test.mjs
import { makeCatalog, viewers, history } from '../reco/fixtures.mjs';
import * as P from '../../js/cerveau/gouts.js';

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };
const NOW = Date.parse('2026-12-01');
const entry = (title, rating, extra = {}, date = '2026-11-01') => ({
  item: { type: 'film', title, genres: ['Drame'], directors: [], actors: [], countries: [], year: 2010, ...extra }, rating, rows: [], lastWatched: date,
});
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// ---- le repère de mes notes
check('moins de 10 notes : la moyenne est mélangée avec 3', P.ratingCenter([5, 5]).mode === 'mélange' && near(P.ratingCenter([5, 5]).center, (2 * 5 + 8 * 3) / 10));
check('10 notes ou plus : ma moyenne', near(P.ratingCenter([5, 4, 5, 4, 5, 4, 5, 4, 5, 4]).center, 4.5) && P.ratingCenter([5, 4, 5, 4, 5, 4, 5, 4, 5, 4]).mode === 'personnel');
check('toutes les notes identiques : repère 3 à demi-poids', (() => { const c = P.ratingCenter(Array(12).fill(5)); return c.mode === 'plat' && c.center === 3 && c.scale === 0.5; })());

// ---- lissage : 20 films d'action moyens ne battent pas 2 drames adorés
const many = [
  ...Array.from({ length: 20 }, (_, i) => entry(`Action ${i}`, 3, { genres: ['Action'] })),
  entry('Drame A', 5, { genres: ['Drame'] }), entry('Drame B', 5, { genres: ['Drame'] }),
  ...Array.from({ length: 4 }, (_, i) => entry(`Comédie ${i}`, 2, { genres: ['Comédie'] })),
];
let profile = P.buildProfile({ entries: many, now: NOW });
check('lissage : 2 drames adorés pèsent plus que 20 films d’action moyens', profile.genres.get('Drame').w > profile.genres.get('Action').w && profile.genres.get('Drame').w > 0);
check('lissage : une seule œuvre adorée ne fait pas un goût complet', (() => { const p = P.buildProfile({ entries: [entry('X', 5, { genres: ['Western'] })], now: NOW }); return p.genres.get('Western').w < 0.7; })());
check('moyenne perso : le même 4★ pèse moins chez un généreux que chez un sévère', (() => {
  const gen = P.buildProfile({ entries: [...Array.from({ length: 12 }, (_, i) => entry(`G${i}`, 5, { genres: ['A'] })), entry('X', 4, { genres: ['Z'] }), entry('Y', 3, { genres: ['Y'] })], now: NOW });
  const sev = P.buildProfile({ entries: [...Array.from({ length: 12 }, (_, i) => entry(`G${i}`, 2, { genres: ['A'] })), entry('X', 4, { genres: ['Z'] }), entry('Y', 1, { genres: ['Y'] })], now: NOW });
  return gen.genres.get('Z').w < sev.genres.get('Z').w;
})());

// ---- oubli : demi-vie 18 mois, plancher 35 %
check('oubli : une note de 18 mois pèse la moitié', near(P.decayOf('2025-06-01', Date.parse('2026-12-01')), 0.5 ** (18.0 / 18), 0.03));
check('oubli : jamais sous 35 %', P.decayOf('2010-01-01', NOW) === 0.35 && P.decayOf('2026-11-30', NOW) > 0.99);
check('oubli : une note récente pèse plus qu’une ancienne', (() => {
  const p = P.buildProfile({ entries: [entry('Vieux', 5, { genres: ['A'] }, '2021-01-01'), entry('Récent', 5, { genres: ['B'] }, '2026-11-01'), entry('Neutre', 3, { genres: ['C'] })], now: NOW });
  return p.genres.get('B').w > p.genres.get('A').w && p.genres.get('A').w > 0;
})());

// ---- retours
const row = (kind, genres = ['Horreur'], extra = {}) => ({ kind, title: 'Film refusé', type: 'film', facets: { genres, directors: [{ id: 'Q1', name: 'Un réal' }], year: 2000 }, created_at: '2026-11-20T00:00:00Z', ...extra });
const base = [entry('Fond', 4, { genres: ['Drame'] }), entry('Fond2', 4, { genres: ['Drame'] }), entry('Fond3', 2, { genres: ['Comédie'] })];
const dis = (kind) => P.buildProfile({ entries: base, dismissed: [row(kind)], now: NOW });
check('« Pas intéressé » : signal négatif léger', dis('skip').genres.get('Horreur').w < 0 && dis('skip').directors.get('Q1').w < 0);
check('« Pas mon genre » : plus négatif, sur ses genres seulement', dis('genre').genres.get('Horreur').w < dis('skip').genres.get('Horreur').w && !dis('genre').directors.has('Q1'));
check('« Plus comme ça » : signal positif (genres et réalisateur)', dis('more').genres.get('Horreur').w > 0 && dis('more').directors.get('Q1').w > 0);
check('« Vu, je ne note pas » : aucun effet sur mes goûts', !dis('seen').genres.has('Horreur') && !dis('seen').directors.has('Q1'));
check('refus sans type (avant la migration) : traité comme « Pas intéressé »', P.buildProfile({ entries: base, dismissed: [row(undefined)], now: NOW }).genres.get('Horreur').w < 0);

// ---- série abandonnée
const serie = (status, seen, lastWatched) => ({
  item: { type: 'serie', title: 'Série', status, genres: ['Anime'], seasons_meta: { 1: Array.from({ length: 10 }, (_, i) => [i + 1, 24]) }, directors: [], actors: [], countries: [], year: 2020 },
  rating: null, lastWatched, rows: Array.from({ length: seen }, (_, i) => ({ season: 1, episode: i + 1 })),
});
check('série marquée « abandonnée » = signal négatif', P.isAbandoned(serie('abandoned', 3, '2026-11-01'), NOW));
check('2 épisodes sur 10 vus il y a 8 mois = abandonnée', P.isAbandoned(serie(null, 2, '2026-04-01'), NOW));
check('série en cours (vue récemment) : pas abandonnée', !P.isAbandoned(serie(null, 2, '2026-11-20'), NOW));
check('série presque finie : pas abandonnée', !P.isAbandoned(serie(null, 8, '2025-01-01'), NOW));
check('la série abandonnée pèse −0,5 sur ses genres', P.buildProfile({ entries: [...base, serie('abandoned', 1, '2026-01-01')], now: NOW }).genres.get('Anime').w < 0);
check('vue mais non notée et pas abandonnée : aucun effet', !P.buildProfile({ entries: [...base, serie(null, 2, '2026-11-20')], now: NOW }).genres.has('Anime'));

// ---- raisons vraies et explication
const rich = P.buildProfile({ entries: [
  entry('Inception', 5, { genres: ['Science-fiction'], directors: [{ id: 'Q25191', name: 'Christopher Nolan' }], actors: [{ id: 'Q1', name: 'Léo' }] }),
  entry('Memento', 5, { genres: ['Thriller'], directors: [{ id: 'Q25191', name: 'Christopher Nolan' }] }),
  entry('Navet', 1, { genres: ['Comédie'] }), entry('Moyen', 3, { genres: ['Western'] }),
], now: NOW });
const cand = { type: 'film', title: 'Interstellar', genres: ['Science-fiction'], directors: [{ id: 'Q25191', name: 'Christopher Nolan' }], actors: [{ id: 'Q1', name: 'Léo' }], countries: [], year: 2014, runtime: 169, popularity: 0.9 };
const s = P.scoreCandidate(cand, rich);
check('raisons : jusqu’à 2, la plus forte d’abord (réalisateur aimé)', s.reasons.length === 2 && s.reasons[0].kind === 'directors' && s.reasons[0].text.includes('Nolan') && ['Inception', 'Memento'].includes(s.reasons[0].liked.title));
check('raisons : chacune correspond à un critère qui a vraiment ajouté des points', s.reasons.every((r) => r.kind === 'popularity' || s.parts[r.kind] >= 0.3));
const why = P.explainParts(s.parts);
check('« Pourquoi ? » : les parts font 100 % et sont classées', Math.abs(why.for.reduce((t, x) => t + x.share, 0) - 100) <= 2 && why.for.every((x, i, a) => i === 0 || a[i - 1].share >= x.share));
check('un genre détesté apparaît « contre » et jamais dans les raisons', (() => {
  const bad = P.scoreCandidate({ ...cand, genres: ['Comédie'], directors: [], actors: [] }, rich);
  return P.explainParts(bad.parts).against.some((x) => x.key === 'genres') && bad.reasons.every((r) => r.kind !== 'genres');
})());
check('sans aucun goût en commun : « très populaire », pas d’explication inventée', (() => {
  const x = P.scoreCandidate({ type: 'film', title: 'Autre', genres: ['Documentaire'], directors: [], actors: [], countries: [], year: 1990, popularity: 0.5 }, rich);
  return x.reasons.length === 1 && x.reasons[0].kind === 'popularity';
})());

// ---- profils fabriqués (a à i) : variété, découvertes, aucune œuvre vue
const catalog = makeCatalog({ seed: 7 });
for (const viewer of viewers(catalog, { seed: 11 })) {
  const hist = history(catalog, viewer, { now: NOW });
  const seen = new Set(hist.map((h) => h.item.id));
  const pool = catalog.items.filter((item) => !seen.has(item.id)).slice(0, 160);
  const profile = P.buildProfile({ entries: hist, now: NOW });
  const scored = pool.map((candidate) => ({ candidate, ...P.scoreCandidate(candidate, profile) }));
  const list = P.withDiscoveries(P.mmrOrder(scored), profile);
  const top20 = list.slice(0, 20);
  const genres = new Set(top20.flatMap((e) => e.candidate.genres));
  check(`${viewer.name} : ni doublon ni œuvre déjà vue`, new Set(list.map((e) => e.candidate.id)).size === list.length && list.every((e) => !seen.has(e.candidate.id)));
  check(`${viewer.name} : au moins 3 genres dans les 20 premières`, genres.size >= 3, [...genres].join(','));
  const discoveries = list.map((e, i) => (e.discovery ? i : -1)).filter((i) => i >= 0);
  if (profile.rated >= P.MIN_RATED) check(`${viewer.name} : découvertes seulement aux places 8, 16, 24…`, discoveries.every((i) => (i + 1) % 8 === 0), discoveries.join(','));
  else check(`${viewer.name} : pas de « zone de confort » avec si peu de notes (pas de découverte)`, discoveries.length === 0);
  const streak = list.slice(0, 12).filter((e) => e.candidate.directors[0] && e.candidate.directors[0].id === list[0].candidate.directors[0]?.id).length;
  check(`${viewer.name} : pas dix films du même réalisateur à la suite`, streak <= 4, String(streak));
  check(`${viewer.name} : chaque raison citée désigne une œuvre que j'ai vraiment notée`, top20.every((e) => e.discovery || e.reasons.every((r) => !r.liked || hist.some((h) => h.item.title === r.liked.title))));
}
check('une découverte est étiquetée « Sors de ta zone »', (() => {
  const v = viewers(catalog, { seed: 11 })[2];
  const hist = history(catalog, v, { now: NOW });
  const seen = new Set(hist.map((h) => h.item.id));
  const profile = P.buildProfile({ entries: hist, now: NOW });
  const list = P.withDiscoveries(P.mmrOrder(catalog.items.filter((i) => !seen.has(i.id)).map((candidate) => ({ candidate, ...P.scoreCandidate(candidate, profile) }))), profile);
  const d = list.find((e) => e.discovery);
  return !!d && d.reasons[0].text.startsWith('Sors de ta zone') && d.reasonKey === 'découverte';
})());

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
