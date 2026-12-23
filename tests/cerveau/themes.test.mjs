// Tests des thèmes TMDB dans le moteur (calculs purs, sans réseau, sans clé) : nettoyage des mots-clés,
// rareté TF-IDF, critère « thèmes », note du public corrigée, choix de départ, rangées, raisons vraies.
//   node tests/cerveau/themes.test.mjs
import * as noms from '../../js/reco/themes.js';
import * as calculs from '../../js/cerveau/themes.js';
import * as P from '../../js/cerveau/gouts.js';
import { buildRows, ROW_MIN, ROW_MAX } from '../../js/cerveau/rangees.js';
import { mergeCandidates } from '../../js/reco/merge.js';

const T = { ...noms, ...calculs };

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => { if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; console.log(`❌ ${name} ${extra}`); } };
const NOW = Date.parse('2026-12-01');
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const film = (title, extra = {}) => ({ type: 'film', title, genres: ['Drame'], directors: [], actors: [], countries: [], year: 2010, ...extra });
const mine = (title, rating, keywords, extra = {}) => ({ item: film(title, { id: title, ...extra }), rating, rows: [], lastWatched: '2026-11-01', keywords });
const kwOf = (item) => mine.table.get(item.title) || [];
mine.table = new Map();
const entry = (title, rating, keywords, extra = {}) => { mine.table.set(title, keywords); return mine(title, rating, keywords, extra); };

// ---- nettoyage des mots-clés
check('mots-clés : minuscules, sans doublon, sans le bruit technique', JSON.stringify(T.cleanKeywords(['Time Travel', 'time travel', 'duringcreditsstinger', 'based on novel or book', 'Dream', 'sequel']))
  === JSON.stringify(['time travel', 'dream']));
check('mots-clés : 40 au plus', T.cleanKeywords(Array.from({ length: 80 }, (_, i) => `thème ${i}`)).length === 40);
check('mots-clés : listes vides ou absentes sans erreur', T.cleanKeywords(null).length === 0 && T.cleanKeywords([null, '', '  ']).length === 0);

// ---- rareté TF-IDF : un thème rare pèse plus qu'un thème présent partout
const idf = T.makeIdf([['drama', 'time travel'], ['drama', 'heist'], ['drama', 'space'], ['drama', 'dream']]);
check('TF-IDF : un thème présent dans toutes les œuvres vaut 1, un thème rare vaut plus', near(idf.map.get('drama'), 1) && idf.map.get('time travel') > 1.5);
check('TF-IDF : un thème jamais vu compte comme le plus rare', idf.fallback >= idf.map.get('time travel'));
check('TF-IDF : corpus vide sans erreur', (() => { const e = T.makeIdf([]); return e.total === 0 && Number.isFinite(e.fallback); })());

// ---- le profil retient mes thèmes
const lib = [
  entry('A', 5, ['time travel', 'dream', 'heist']), entry('B', 5, ['time travel', 'space']), entry('C', 4, ['time travel', 'heist']),
  entry('D', 2, ['wedding', 'friendship']), entry('E', 1, ['wedding']),
];
const profile = P.buildProfile({ entries: lib, now: NOW, keywordsOf: kwOf });
check('profil : les thèmes des films aimés sont positifs, ceux des films détestés négatifs', profile.themes.get('time travel').w > 0 && profile.themes.get('wedding').w < 0);
check('profil : le thème le plus partagé par mes films aimés est le plus fort', profile.themes.get('time travel').w > profile.themes.get('dream').w);
check('profil : l’œuvre qui explique un thème est la mieux notée qui l’a', profile.themes.get('time travel').liked.title === 'A' || profile.themes.get('time travel').liked.title === 'B');
check('profil sans thèmes (sans TMDB) : aucun thème, aucune erreur', (() => { const p = P.buildProfile({ entries: lib.map((e) => ({ ...e, keywords: undefined })), now: NOW }); return p.themes.size === 0 && p.docs.length === 0; })());

// ---- critère « thèmes » du score
const sc = (keywords, extra = {}) => P.scoreCandidate({ title: 'X', type: 'film', genres: ['Drame'], directors: [], actors: [], countries: [], year: 2010, popularity: 0.3, keywords, ...extra }, P.withCorpus(profile, []));
const near1 = sc(['time travel', 'dream', 'heist']);
const near2 = sc(['wedding', 'friendship']);
const none = sc([]);
check('thèmes : une œuvre qui partage mes thèmes aimés a une part « thèmes » positive', near1.parts.themes > 0.9, String(near1.parts.themes));
check('thèmes : une œuvre des thèmes que je n’aime pas a une part négative', near2.parts.themes < 0, String(near2.parts.themes));
check('thèmes : sans mot-clé, la part est exactement 0 (le moteur d’avant)', none.parts.themes === 0 && sc(undefined).parts.themes === 0);
check('thèmes : la part est plafonnée (pas plus de 1,5 fois le poids)', Math.abs(near1.parts.themes) <= P.THEME_WEIGHT * 1.5 + 1e-9);
check('thèmes : la raison « même thème » est donnée avec le mot-clé et une œuvre que j’ai aimée', (() => { const r = near1.reasons.find((x) => x.kind === 'themes'); return !!r && ['time travel', 'dream', 'heist'].includes(r.keyword) && ['A', 'B', 'C'].includes(r.liked.title) && /même thème/.test(r.text); })(), JSON.stringify(near1.reasons));
check('thèmes : aucune raison « thème » quand rien n’est partagé', !near2.reasons.some((x) => x.kind === 'themes') && !none.reasons.some((x) => x.kind === 'themes'));
check('thèmes : pas de raison inventée (le thème cité est bien dans l’œuvre)', near1.reasons.filter((x) => x.kind === 'themes').every((x) => ['time travel', 'dream', 'heist'].includes(x.keyword)));
check('thèmes : un thème de bruit (« sequel ») ne compte jamais', sc(['sequel', 'duringcreditsstinger']).parts.themes === 0);

// ---- qualité : note du public corrigée par le nombre de votes
check('note du public : 8,4 avec 25 000 votes reste proche de 8,4', near(P.publicScore({ rating_public: 8.4, votes_public: 25000 }), 8.4, 0.15));
check('note du public : 9,5 avec 3 votes est ramenée vers la moyenne (6,5), pas 9,5', P.publicScore({ rating_public: 9.5, votes_public: 3 }) < 6.6);
check('note du public : inconnue → null (aucun effet)', P.publicScore({}) === null && P.publicScore({ rating_public: 0 }) === null);
check('qualité : une bonne note très votée ajoute des points, une mauvaise en retire, inconnue = 0', sc([], { rating_public: 8.5, votes_public: 20000 }).parts.quality > 0.5 && sc([], { rating_public: 4.5, votes_public: 20000 }).parts.quality < -0.5 && none.parts.quality === 0);
check('qualité : plafonnée à ±1', Math.abs(sc([], { rating_public: 10, votes_public: 99999 }).parts.quality) <= P.QUALITY_WEIGHT + 1e-9);

// ---- réalisateurs et acteurs venus de TMDB : retrouvés par leur nom
const withPeople = P.buildProfile({
  entries: [entry('P1', 5, [], { directors: [{ id: 'Q900', name: 'Christopher Nolan' }], actors: [{ id: 'Q910', name: 'Marion Cotillard' }] }),
    entry('P2', 5, [], { directors: [{ id: 'Q900', name: 'Christopher Nolan' }] }), entry('P3', 3, [])], now: NOW, keywordsOf: kwOf });
const byName = P.scoreCandidate({ title: 'Y', type: 'film', genres: ['Drame'], directors: [{ id: 'tmdb:525', name: 'christopher nolan' }], actors: [], countries: [], year: 2010, popularity: 0.3 }, withPeople);
check('personnes TMDB : « tmdb:525 » est retrouvé par son nom (Nolan) → part « réalisateur » positive', byName.parts.directors > 0.5 && byName.reasons.some((r) => r.kind === 'directors'), JSON.stringify(byName.parts));
const unknown = P.scoreCandidate({ title: 'Z', type: 'film', genres: ['Drame'], directors: [{ id: 'tmdb:999', name: 'Quelqu’un d’autre' }], actors: [], countries: [], year: 2010, popularity: 0.3 }, withPeople);
check('personnes TMDB : un autre nom ne donne rien', unknown.parts.directors === 0);

// ---- choix de départ (« Choisis 5 films »)
check('départ : poids entier avant 10 notes, moitié à 10, plus rien à 40', P.startFactor(3) === 1 && P.startFactor(9) === 1 && near(P.startFactor(10), 0.5) && P.startFactor(40) === 0 && P.startFactor(80) === 0);
check('départ : décroît régulièrement entre 10 et 40 notes', P.startFactor(20) < P.startFactor(10) && P.startFactor(30) < P.startFactor(20) && P.startFactor(20) > 0);
const startRow = (kind = 'more', start = true) => ({ kind, title: 'Matrix', type: 'film', created_at: '2026-11-30T10:00:00Z', facets: { genres: ['Science-fiction'], keywords: ['dystopia'], directors: [], actors: [], start } });
const few = P.buildProfile({ entries: [entry('F1', 5, []), entry('F2', 4, [])], dismissed: [startRow()], now: NOW });
const many = P.buildProfile({ entries: Array.from({ length: 40 }, (_, i) => entry(`M${i}`, 3, [])), dismissed: [startRow()], now: NOW });
const normal = P.buildProfile({ entries: [entry('F1', 5, []), entry('F2', 4, [])], dismissed: [startRow('more', false)], now: NOW });
check('départ : un choix de départ compte comme « plus comme ça » avec peu de notes', few.genres.get('Science-fiction').w > 0 && near(few.genres.get('Science-fiction').w, normal.genres.get('Science-fiction').w, 0.02));
check('départ : à 40 notes il n’a plus aucun effet', !many.genres.has('Science-fiction') || many.genres.get('Science-fiction').w === 0, String(many.genres.get('Science-fiction')?.w));
check('départ : ses mots-clés comptent aussi comme thèmes aimés', few.themes.get('dystopia')?.w > 0);

// ---- clé des suggestions : change avec la version de l’algorithme et avec les thèmes
const g = { Action: 1, Drame: 2 };
check('clé : la version 4 est dans la clé (les suggestions d’avant sont recalculées)', P.seedsOf(profile, g).key.includes('v4') && P.ALGO_VERSION === 4);
check('clé : avec TMDB elle dépend de mes thèmes préférés, sans TMDB non', P.seedsOf(profile, g, { tmdb: true }).key !== P.seedsOf(profile, g, { tmdb: false }).key && P.seedsOf(profile, g, { tmdb: true }).themes.length >= 1 && P.seedsOf(profile, g).themes.length === 0);

// ---- rangées (calculs purs)
const cand = (n, extra = {}) => ({ candidate: { source: 'wikidata', source_id: `Q${n}`, title: `Film ${n}`, ...extra.c }, score: 10 - n / 10, parts: { themes: 0, ...extra.parts }, reasons: [] });
const list = [
  ...Array.from({ length: 6 }, (_, i) => cand(i, { c: { recFrom: ['Interstellar'] } })), // 6 œuvres proches d'Interstellar
  ...Array.from({ length: 3 }, (_, i) => cand(10 + i, { c: { recFrom: ['Tenet'] } })), // trop peu pour une rangée
  ...Array.from({ length: 5 }, (_, i) => cand(20 + i, { parts: { themes: 1.4 } })), // beaucoup de thèmes en commun
  ...Array.from({ length: 5 }, (_, i) => cand(30 + i, { c: { rating_public: 8.6, votes_public: 400 } })), // pépites
  cand(40, { c: { rating_public: 8.6, votes_public: 90000 } }), // trop connue : pas une pépite
];
const rows = buildRows(list, profile);
const keysOf = (row) => row.entries.map((e) => e.candidate.source_id);
check('rangées : « Parce que tu as aimé Interstellar » (6 œuvres), pas « Tenet » (3 seulement)', rows.some((r) => r.id === 'because:Interstellar' && r.entries.length === 6) && !rows.some((r) => r.id === 'because:Tenet'), JSON.stringify(rows.map((r) => [r.id, r.entries.length])));
check('rangées : « Dans tes thèmes préférés » et « Pépites peu connues »', rows.some((r) => r.id === 'themes') && rows.some((r) => r.id === 'gems'));
check('rangées : une œuvre n’est que dans une rangée', (() => { const all = rows.flatMap(keysOf); return new Set(all).size === all.length; })());
check('rangées : une pépite trop connue (90 000 votes) n’y est pas', !rows.find((r) => r.id === 'gems').entries.some((e) => e.candidate.source_id === 'Q40'));
check(`rangées : de ${ROW_MIN} à ${ROW_MAX} œuvres`, rows.every((r) => r.entries.length >= ROW_MIN && r.entries.length <= ROW_MAX));
check('rangées : liste vide ou sans TMDB → aucune rangée, sans erreur', buildRows([], profile).length === 0 && buildRows(list.map((e) => ({ ...e, parts: {}, candidate: { source: e.candidate.source, source_id: e.candidate.source_id, title: e.candidate.title } })), profile).length === 0);

// ---- fusion de candidats venus de plusieurs sources (moteur d'avant + TMDB)
const merged = mergeCandidates([
  [{ source: 'wikidata', source_id: 'Q1', title: 'Film 1', directors: [{ id: 'Q9', name: 'Réal' }], poster_url: null, summary_fr: '' }],
  [{ source: 'wikidata', source_id: 'Q1', title: 'Film 1', tmdb_id: 11, keywords: ['dream'], rating_public: 7.5, votes_public: 1000, poster_url: 'https://image.tmdb.org/x.jpg', summary_fr: 'Résumé', directors: [{ id: 'tmdb:5', name: 'Autre' }], recFrom: ['A'] },
    { source: 'wikidata', source_id: 'Q2', title: 'Film 2', tmdb_id: 12 }],
]);
check('fusion : une œuvre connue par les deux sources est unique', merged.length === 2);
const m1 = merged.find((c) => c.source_id === 'Q1');
check('fusion : la fiche du site garde ses réalisateurs (identifiants Wikidata), TMDB complète le reste', m1.directors[0].id === 'Q9' && m1.tmdb_id === 11 && m1.keywords[0] === 'dream' && m1.rating_public === 7.5 && m1.poster_url && m1.summary_fr === 'Résumé' && m1.recFrom[0] === 'A', JSON.stringify(m1));

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
