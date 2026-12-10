// Tests des calculs des idées bonus de la V6 (js/reco/bonus.js + retraits de la carte des goûts dans profile.js).
// Calculs purs, sans réseau ni navigateur.
//   node tests/bonus/core.test.mjs
import * as B from '../../js/reco/bonus.js';
import * as P from '../../js/reco/profile.js';

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };
const NOW = Date.parse('2026-12-01');
let n = 0;
const cand = (title, extra = {}) => ({ source: 'wikidata', source_id: `Q${++n}`, type: 'film', title, genres: ['Drame'], countries: ['France'], year: 2010, runtime: 110, ...extra });
const entryOf = (c, i = 0) => ({ candidate: c, score: 10 - i, reasons: [{ text: 'même genre : drame' }], parts: {} });
const listOf = (cands) => cands.map((c, i) => entryOf(c, i));
const rated = (title, rating, extra = {}) => ({ item: { type: 'film', title, genres: ['Drame'], directors: [], actors: [], countries: [], year: 2010, ...extra }, rating, rows: [], lastWatched: '2026-11-01' });

// ---------------------------------------------------------------- 1. Ce soir
const evening = listOf([
  cand('Long drame', { runtime: 150 }), cand('Comédie courte', { genres: ['Comédie'], runtime: 90 }), cand('Horreur', { genres: ['Horreur'], runtime: 95 }),
  cand('Série drôle', { type: 'serie', genres: ['Comédie'], runtime: 25 }), cand('Sans durée', { runtime: null, genres: ['Comédie'] }), cand('Aventure', { genres: ['Aventure', 'Action'], runtime: 120 }),
]);
let out = B.tonightOrder(evening, { short: true });
check('Ce soir « court » : seulement les films de 1 h 40 au plus, et les séries (un épisode suffit)', out.list.map((e) => e.candidate.title).join('|') === 'Comédie courte|Horreur|Série drôle', out.list.map((e) => e.candidate.title).join('|'));
check('Ce soir « court » : un film sans durée connue n’est pas promis comme court', !out.list.some((e) => e.candidate.title === 'Sans durée'));
out = B.tonightOrder(evening, { mood: 'rire' });
check('Ce soir « rire » : les comédies passent devant, dans l’ordre de mes goûts', out.list.slice(0, 3).map((e) => e.candidate.title).join('|') === 'Comédie courte|Série drôle|Sans durée' && out.matched === 3, out.list.map((e) => e.candidate.title).join('|'));
check('Ce soir : rien n’est retiré par une humeur (seul l’ordre change)', out.list.length === evening.length);
out = B.tonightOrder(evening, { mood: 'frissons' });
check('Ce soir « frissons » : l’horreur en tête', out.list[0].candidate.title === 'Horreur' && out.matched === 1);
out = B.tonightOrder(evening, { company: 'groupe' });
check('Ce soir « à plusieurs » : les films grand public (aventure, comédie) en tête', ['Aventure', 'Comédie courte'].includes(out.list[0].candidate.title), out.list.map((e) => e.candidate.title).join('|'));
out = B.tonightOrder(evening, { company: 'seul' });
check('Ce soir « seul » : le bouton change l’ordre (drame, horreur et séries en tête)', out.list.slice(0, 3).map((e) => e.candidate.title).join('|') === 'Long drame|Horreur|Série drôle' && out.matched === 3, out.list.map((e) => e.candidate.title).join('|'));
check('Ce soir « seul » : rien n’est retiré (seul l’ordre change)', out.list.length === evening.length);
check('Ce soir « seul » ≠ sans choix', out.list.map((e) => e.candidate.title).join('|') !== evening.map((e) => e.candidate.title).join('|'));
check('Ce soir « seul » : un film pour toute la famille ne passe pas devant', B.companyFit(cand('Dessin animé', { genres: ['Animation', 'Famille'] }), 'seul') === 0 && B.companyFit(cand('Docu', { genres: ['Documentaire'] }), 'seul') > 0);
out = B.tonightOrder(evening, { mood: 'rire', company: 'seul' });
check('Ce soir « rire » + « seul » : les comédies restent en tête, la série d’abord (à son rythme)', out.list[0].candidate.title === 'Série drôle' && out.matched === 3, out.list.map((e) => e.candidate.title).join('|'));
check('Ce soir sans choix : la liste ne bouge pas', B.tonightOrder(evening, {}).list === evening);
check('humeur : les thèmes TMDB comptent aussi (« parody » = rire)', B.moodFit(cand('X', { genres: [], keywords: ['parody'] }), 'rire') > 0);

// ---------------------------------------------------------------- 7. week-end
check('week-end : le vendredi de la semaine (un mercredi → le vendredi d’avant)', B.weekendKey(new Date(2026, 11, 9)) === '2026-12-04');
check('week-end : un vendredi est son propre début de semaine', B.weekendKey(new Date(2026, 11, 11)) === '2026-12-11');
check('week-end : un dimanche → le vendredi d’avant', B.weekendKey(new Date(2026, 11, 13)) === '2026-12-11');
const pool = listOf([
  cand('Court 1', { runtime: 85, genres: ['Comédie'] }), cand('Long 1', { runtime: 140, genres: ['Comédie'] }), cand('Long 2', { runtime: 150, genres: ['Drame'] }),
  cand('Série 1', { type: 'serie', runtime: 45, genres: ['Drame'] }), cand('Court 2', { runtime: 95, genres: ['Thriller'] }), cand('Série 2', { type: 'serie', runtime: 30, genres: ['Policier'] }),
]);
const picks = B.weekendPicks(pool, '2026-12-04');
check('week-end : 3 œuvres variées (film court, grand film, série)', picks.map((p) => p.slot).join(',') === 'court,long,serie' && picks[0].entry.candidate.runtime <= 100 && picks[1].entry.candidate.runtime > 100 && picks[2].entry.candidate.type === 'serie', JSON.stringify(picks.map((p) => p.entry.candidate.title)));
check('week-end : les mêmes choix toute la semaine (même semaine → mêmes œuvres)', JSON.stringify(B.weekendPicks(pool, '2026-12-04').map((p) => p.entry.candidate.title)) === JSON.stringify(picks.map((p) => p.entry.candidate.title)));
check('week-end : pas deux fois le même genre principal quand on peut l’éviter', new Set(picks.map((p) => p.entry.candidate.genres[0])).size === 3, JSON.stringify(picks.map((p) => p.entry.candidate.genres[0])));
const weeks = new Set(['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08'].map((w) => B.weekendPicks(pool, w).map((p) => p.entry.candidate.title).join('|')));
check('week-end : la playlist change d’une semaine à l’autre', weeks.size >= 2, [...weeks].join(' / '));
check('week-end : pas de « découverte hors zone » dans la playlist', !B.weekendPicks([{ ...entryOf(cand('D', { runtime: 80 })), discovery: true }], 'x').length);
const light = B.lightCandidate({ ...pool[0].candidate, summary_fr: 'long texte', parts: {} });
check('week-end : on ne garde que l’essentiel d’une œuvre (réglages légers)', !('summary_fr' in light) && light.title === 'Court 1' && light.source_id);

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

// ---------------------------------------------------------------- 6. soirée à deux
const wishes = [
  { key: 'a', candidate: cand('A'), base: 0.9, from: 'suggestion' }, { key: 'b', candidate: cand('B'), base: 0.8, from: 'liste' },
  { key: 'c', candidate: cand('C'), base: 0.85, from: 'suggestion' }, { key: 'd', candidate: cand('D'), base: 0.5, from: 'suggestion' },
];
const duo = B.duoBlend(wishes, new Map([['a', 40], ['b', 90], ['d', 70]]));
check('à deux : une œuvre que l’ami a vue (absente de la réponse) est écartée', !duo.some((d) => d.key === 'c'));
check('à deux : un accord trop faible (< 45) est écarté', !duo.some((d) => d.key === 'a'));
check('à deux : classé par mélange 55 % moi / 45 % l’ami', duo.map((d) => d.key).join(',') === 'b,d' && Math.abs(duo[0].score - (0.55 * 0.8 + 0.45 * 0.9)) < 1e-9);
check('à deux : niveau d’accord en mots', B.agreementLabel(75) === 'très bon accord' && B.agreementLabel(60) === 'bon accord' && B.agreementLabel(46) === 'accord moyen');

// ---------------------------------------------------------------- 9. rattrapage
const actor = { id: 'Q37079', name: 'Tom Cruise' };
profile = P.buildProfile({ entries: [...fans, rated('MI', 5, { actors: [actor] }), rated('Top Gun', 4, { actors: [actor] }), rated('Solo', 5, { directors: [{ id: 'Q1', name: 'Une fois' }] })], now: NOW });
const people = B.catchUpPeople(profile);
check('rattrapage : mes réalisateurs puis mes acteurs préférés (vus dans au moins 2 œuvres)', people[0]?.id === 'Q25191' && people[0].role === 'realisateur' && people.some((p) => p.id === 'Q37079' && p.role === 'acteur') && !people.some((p) => p.id === 'Q1'), JSON.stringify(people));
const works = [
  { source: 'wikidata', source_id: 'Q1', type: 'film', title: 'Inception', year: 2010, roles: ['realisateur'] },
  { source: 'wikidata', source_id: 'Q2', type: 'film', title: 'Memento', year: 2000, roles: ['realisateur'] },
  { source: 'wikidata', source_id: 'Q3', type: 'film', title: 'Following', year: 1998, roles: ['realisateur'] },
  { source: 'wikidata', source_id: 'Q4', type: 'film', title: 'Caméo', year: 2015, roles: ['acteur'] },
  { source: 'wikidata', source_id: 'Q5', type: 'film', title: 'Pas encore sorti', year: 2031, roles: ['realisateur'] },
  { source: 'tvmaze', source_id: '9', type: 'serie', title: 'Série', year: 2012, roles: ['realisateur'] },
];
const left = B.remainingWorks(works, 'realisateur', (w) => w.title === 'Inception', { year: 2026 });
check('rattrapage : les films réalisés pas encore vus, les plus récents d’abord', left.remaining.map((w) => w.title).join('|') === 'Memento|Following' && left.seen === 1, JSON.stringify(left));
check('rattrapage : ni les rôles d’acteur, ni les séries, ni les films pas encore sortis', !left.remaining.some((w) => ['Caméo', 'Série', 'Pas encore sorti'].includes(w.title)));
check('rattrapage : « Il te reste 2 films de Christopher Nolan à voir »', B.catchUpTitle(people[0], 2) === 'Il te reste 2 films de Christopher Nolan à voir' && B.catchUpTitle({ name: 'X', role: 'acteur' }, 1) === 'Il te reste 1 film avec X à voir');

// ---------------------------------------------------------------- 2. sagas
const links = [
  { from: 'Q10', qid: 'Q11', rel: 'suite', saga: null }, { from: 'Q10', qid: 'Q11', rel: 'saga', saga: 'Dune' },
  { from: 'Q10', qid: 'Q9', rel: 'avant', saga: null }, { from: 'Q10', qid: 'Q12', rel: 'saga', saga: 'Dune' },
  { from: 'Q10', qid: 'Q13', rel: 'saga', saga: 'Dune' }, { from: 'Q14', qid: 'Q10', rel: 'saga', saga: 'Dune' },
];
const sp = B.sagaPicks(links, new Map([['Q10', 'Dune'], ['Q14', 'Dune 3']]), (qid) => qid === 'Q13');
check('sagas : une œuvre une seule fois, avec la relation la plus proche (suite > avant > saga)', sp.map((p) => `${p.qid}:${p.rel}`).join(',') === 'Q11:suite,Q9:avant,Q12:saga', sp.map((p) => `${p.qid}:${p.rel}`).join(','));
check('sagas : ni mes films (déjà dans ma collection), ni ce que j’ai vu ou mis de côté', !sp.some((p) => ['Q10', 'Q13'].includes(p.qid)));
check('sagas : « Suite de Dune », « Avant Dune », « Saga Dune »', B.sagaLabel(sp[0]) === 'Suite de Dune' && B.sagaLabel(sp[1]) === 'Avant Dune' && B.sagaLabel(sp[2]) === 'Saga Dune');

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
