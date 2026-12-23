// Tests des calculs du cerveau pour Explorer et « Mes goûts » : rangées pays / époque, carte des goûts et
// retraits, personnes à rattraper. Calculs purs, sans réseau ni navigateur.
//   node tests/cerveau/bonus.test.mjs
import * as bonus from '../../js/reco/bonus.js';
import * as rangees from '../../js/cerveau/rangees.js';
import * as P from '../../js/cerveau/gouts.js';

const B = { ...bonus, ...rangees };
let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };
const NOW = Date.parse('2026-12-01');
let n = 0;
const cand = (title, extra = {}) => ({ source: 'wikidata', source_id: `Q${++n}`, type: 'film', title, genres: ['Drame'], countries: ['France'], year: 2010, runtime: 110, ...extra });
const entryOf = (c, i = 0) => ({ candidate: c, score: 10 - i, reasons: [{ text: 'même genre : drame' }], parts: {} });
const listOf = (cands) => cands.map((c, i) => entryOf(c, i));
const rated = (title, rating, extra = {}) => ({ item: { type: 'film', title, genres: ['Drame'], directors: [], actors: [], countries: [], year: 2010, ...extra }, rating, rows: [], lastWatched: '2026-11-01' });

// ---------------------------------------------------------------- 5. pays / décennies
const korean = Array.from({ length: 5 }, (_, i) => rated(`Coréen ${i}`, 5, { countries: ['Corée du Sud'], year: 2005 + i }));
const seventies = Array.from({ length: 3 }, (_, i) => rated(`Seventies ${i}`, 5, { countries: ['États-Unis'], year: 1972 + i }));
const usa = Array.from({ length: 6 }, (_, i) => rated(`US ${i}`, 5, { countries: ['États-Unis'], year: 2015 }));
const others = Array.from({ length: 6 }, (_, i) => rated(`Moyen ${i}`, 2, { countries: ['France'], year: 2012 }));
let profile = P.buildProfile({ entries: [...korean, ...seventies, ...usa, ...others], now: NOW });
check('pays préféré : la Corée du Sud (les États-Unis, trop courants, ne comptent pas)', P.favouriteCountry(profile) === 'Corée du Sud', P.favouriteCountry(profile));
check('époque préférée : les années 70 (seulement avant 2000)', P.favouriteDecade(profile) === 1970, P.favouriteDecade(profile));
const facetList = listOf([
  ...Array.from({ length: 5 }, (_, i) => cand(`KR ${i}`, { countries: ['Corée du Sud'], year: 2010 + i })),
  ...Array.from({ length: 4 }, (_, i) => cand(`70 ${i}`, { countries: ['Italie'], year: 1971 + i })),
  cand('Autre', {}),
]);
let rows = B.facetRows(facetList, profile);
check('rangées : « Cinéma coréen que tu pourrais aimer » et « Classiques des années 70 »', rows.map((r) => r.title).join('|') === 'Cinéma coréen que tu pourrais aimer|Classiques des années 70', rows.map((r) => r.title).join('|'));
check('rangées : chacune ne montre que son pays / son époque', rows[0].entries.every((e) => e.candidate.countries.includes('Corée du Sud')) && rows[1].entries.every((e) => e.candidate.year >= 1970 && e.candidate.year < 1980));
check('rangées : moins de 4 œuvres → pas de rangée', B.facetRows(facetList.slice(0, 3), profile).every((r) => r.kind !== 'country'));
check('rangées : une œuvre déjà dans une autre rangée n’est pas répétée', B.facetRows(facetList, profile, { used: new Set(facetList.slice(0, 2).map((e) => `wikidata:${e.candidate.source_id}`)) }).every((r) => r.kind !== 'country'));
check('titre : pays sans adjectif connu', B.countryTitle('Islande') === 'Cinéma de ce pays : Islande');
const seedsKr = P.seedsOf(profile, {});
check('graines : le pays et l’époque aimés font partie de la clé (nouvelles suggestions quand ils changent)', seedsKr.country === 'Corée du Sud' && seedsKr.decade === 1970 && seedsKr.key.includes('Corée du Sud'));

// ---------------------------------------------------------------- 8. carte des goûts + retraits
const nolan = { id: 'Q25191', name: 'Christopher Nolan' };
const fans = [
  rated('Inception', 5, { genres: ['Science-fiction'], directors: [nolan], keywords: ['dream', 'heist'] }),
  rated('Interstellar', 5, { genres: ['Science-fiction'], directors: [nolan], keywords: ['space', 'dream'] }),
  rated('Tenet', 4, { genres: ['Action'], directors: [nolan], keywords: ['heist'] }),
  rated('Navet', 1, { genres: ['Comédie'], keywords: ['wedding'] }),
  rated('Navet 2', 1, { genres: ['Comédie'] }),
];
profile = P.buildProfile({ entries: fans, now: NOW });
const map = B.tasteMap(profile);
const genres = map.find((s) => s.kind === 'genres');
check('carte : les genres aimés d’abord, le plus aimé à 100 %', genres.liked[0].name === 'Science-fiction' && genres.liked[0].share === 100, JSON.stringify(genres.liked));
check('carte : les genres moins aimés à part', genres.disliked.some((e) => e.name === 'Comédie'));
check('carte : réalisateur préféré', map.find((s) => s.kind === 'directors').liked[0]?.name === 'Christopher Nolan');
check('carte : un thème d’une seule œuvre n’est pas montré (bruit)', !map.find((s) => s.kind === 'themes').liked.some((e) => e.key === 'space'), JSON.stringify(map.find((s) => s.kind === 'themes').liked));
let muted = B.toggleMuted({}, 'directors', 'Q25191');
muted = B.toggleMuted(muted, 'genres', 'Science-fiction');
const without = P.buildProfile({ entries: fans, now: NOW, muted });
check('retrait : un réalisateur retiré ne compte plus du tout', !without.directors.has('Q25191') && !without.byName.directors.size);
check('retrait : un genre retiré ne compte plus', !without.genres.has('Science-fiction') && without.genres.has('Action'));
const film = { type: 'film', title: 'Nouveau Nolan', genres: ['Science-fiction'], directors: [nolan], actors: [], countries: [], year: 2024 };
check('retrait : le score d’une œuvre de ce réalisateur et de ce genre baisse', P.scoreCandidate(film, without).score < P.scoreCandidate(film, profile).score);
check('retrait : « Remettre » le rend', P.buildProfile({ entries: fans, now: NOW, muted: B.toggleMuted(muted, 'directors', 'Q25191', { remove: true }) }).directors.has('Q25191'));
check('retrait : une sorte inconnue est ignorée (rien d’autre n’est touché)', JSON.stringify(B.toggleMuted({ genres: ['A'] }, 'pirate', 'x')) === JSON.stringify({ genres: ['A'] }));
check('retrait : au plus 60 par sorte (les réglages restent petits)', B.toggleMuted({ genres: Array.from({ length: 60 }, (_, i) => `G${i}`) }, 'genres', 'Nouveau').genres.length === 60);

// ---------------------------------------------------------------- 9. rattrapage
const actor = { id: 'Q37079', name: 'Tom Cruise' };
profile = P.buildProfile({ entries: [...fans, rated('MI', 5, { actors: [actor] }), rated('Top Gun', 4, { actors: [actor] }), rated('Solo', 5, { directors: [{ id: 'Q1', name: 'Une fois' }] })], now: NOW });
const people = B.catchUpPeople(profile);
check('rattrapage : mes réalisateurs puis mes acteurs préférés (vus dans au moins 2 œuvres)', people[0]?.id === 'Q25191' && people[0].role === 'realisateur' && people.some((p) => p.id === 'Q37079' && p.role === 'acteur') && !people.some((p) => p.id === 'Q1'), JSON.stringify(people));
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
