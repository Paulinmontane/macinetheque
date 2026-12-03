// Numérotations des saisons (Netflix…) et affichage des animes (sans navigateur ni réseau).
// Lancer : node tests/unit/numbering.test.mjs
import * as N from '../../js/numbering.js';
import * as A from '../../js/anime.js';
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { c ? pass++ : fail++; console.log(`${c ? '✅' : '❌'} ${label}${extra !== '' ? ' — ' + JSON.stringify(extra) : ''}`); };

// Série d'origine : 1 saison de 4 épisodes (ids 11 à 14, 60 min)
const original = N.withOwnIds([{ number: 1, episodes: [1, 2, 3, 4].map((n) => ({ id: 10 + n, number: n, title: `É${n}`, runtime: 60 })) }]);
// Netflix : l'épisode 1 coupé en deux, 2+3 regroupés, 4 passe en saison 2
const altList = [
  { season: 1, number: 1, ids: [11] }, { season: 1, number: 2, ids: [11] },
  { season: 1, number: 3, ids: [12, 13] }, { season: 2, number: 1, ids: [14] },
];
const alt = N.buildAlternate(original, altList);
ok(alt && alt.length === 2 && alt[0].episodes.length === 3 && alt[1].episodes.length === 1, 'buildAlternate : 2 saisons (3 + 1 épisodes)', alt?.map((s) => s.episodes.length));
ok(alt[0].episodes[0].title === 'É1 (1/2)' && alt[0].episodes[2].title === 'É2 / É3', 'titres « (1/2) » et « A / B »', alt[0].episodes.map((e) => e.title));
const minutes = (list) => list.flatMap((s) => s.episodes).reduce((t, e) => t + (e.runtime || 0), 0);
ok(minutes(alt) === minutes(original), 'durée totale identique', [minutes(alt), minutes(original)]);

// Conversion des notes : origine → Netflix → origine
const rows = [
  { season: 1, episode: 1, rating: 4, watched_on: '2026-01-01' },
  { season: 1, episode: 2, rating: 5, watched_on: '2026-01-02' },
  { season: 1, episode: 3, rating: 3, watched_on: '2026-01-03' },
];
const toAlt = N.convertRows(rows, original, alt);
const key = (r) => `${r.season}:${r.episode}`;
ok(toAlt.map(key).sort().join(',') === '1:1,1:2,1:3', 'origine → Netflix : S1E1, S1E2 (1 coupé) et S1E3 (2+3) vus ; S2E1 pas vu', toAlt.map(key));
ok(toAlt.find((r) => key(r) === '1:3')?.rating === 4 && toAlt.find((r) => key(r) === '1:3')?.watched_on === '2026-01-03', 'regroupement : note moyenne arrondie, date la plus récente');
const back = N.convertRows(toAlt, alt, original);
ok(back.map(key).sort().join(',') === '1:1,1:2,1:3', 'aller-retour : mêmes épisodes vus', back.map(key));
const partial = N.convertRows([{ season: 1, episode: 1, rating: null, watched_on: null }], alt, original);
ok(partial.length === 0, 'moitié d’un épisode vue → l’épisode d’origine n’est pas compté vu');

// Choix par défaut
const options = [{ key: N.ORIGINAL, streaming: false }, { key: 'alt:17', streaming: true }];
ok(N.chooseNumbering({ saved: null, options, hasRows: false, canStore: true }) === 'alt:17', 'nouvelle série : numérotation de la plateforme');
ok(N.chooseNumbering({ saved: { numbering: null }, options, hasRows: true, canStore: true }) === N.ORIGINAL, 'série déjà notée : on garde celle d’origine');
ok(N.chooseNumbering({ saved: null, options, hasRows: false, canStore: false }) === N.ORIGINAL, 'sans migration V5 : origine');

// Épisodes ajoutés à la main et trous
const merged = N.mergeCustom(original, [{ season: 1, number: 6, title: 'Ajouté', runtime: 50 }, { season: 1, number: 2, title: 'Doublon' }]);
ok(merged.seasons[0].episodes.length === 5 && merged.seasons[0].episodes.at(-1).custom, 'mergeCustom : la source gagne, l’épisode ajouté est marqué');
ok(N.findGaps(merged.seasons).some((g) => /5/.test(g)), 'findGaps : épisode 5 manquant repéré', N.findGaps(merged.seasons));
ok(N.findGaps([{ number: 1, episodes: [{ number: 1 }] }, { number: 3, episodes: [{ number: 1 }] }]).includes('Saison 2 absente'), 'findGaps : saison 2 absente');
ok(N.findGaps(original, { seasons: 2, episodes: 4 }).length === 1, 'findGaps : moins de saisons qu’annoncé');

// Animes : numérotation continue
const yearly = [{ number: 1999, episodes: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ number: n })) }, { number: 2000, episodes: [1, 2].map((n) => ({ number: n })) }];
ok(A.isYearly(yearly) && !A.isYearly(original), 'isYearly : saisons-années repérées');
ok(A.episodeCode(yearly, 2000, 2) === 'Ép. 10', 'épisode 2 de 2000 → « Ép. 10 »', A.episodeCode(yearly, 2000, 2));
ok(A.seasonTitle(yearly, yearly[1]) === 'Épisodes 9 à 10 · 2000', 'titre de saison continu', A.seasonTitle(yearly, yearly[1]));
ok(A.episodeCode(original, 1, 3) === 'S01E03' && A.episodeCode(original, 0, 123) === 'Spécial', 'codes classiques et spéciaux');
ok(A.isAnime({ genres: ['Anime'] }) && !A.isAnime({ genres: ['Drame'] }), 'isAnime');

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
