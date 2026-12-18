// V7 mission 5 : quelles séries sont surveillées pour les notifications ?
// (bug : une série notée en entier, par saison ou rangée dans « À voir » n'était
// jamais surveillée). Test pur, sans base :  node tests/unit/notifications-suivi.test.mjs
import { followInfo, freshEpisodes } from '../../supabase/functions/send-notifications/handler.js';

let failed = 0;
const ok = (cond, label, extra) => { console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) { failed += 1; if (extra !== undefined) console.log('   ', JSON.stringify(extra)); } };
const TODAY = '2026-12-18';
const eps = [
  { season: 1, number: 9, airdate: '2026-11-01' }, // ancien
  { season: 1, number: 10, airdate: '2026-12-17' }, // hier
  { season: 2, number: 1, airdate: '2026-12-18' }, // aujourd'hui, début de saison 2
  { season: 2, number: 2, airdate: '2026-12-25' }, // à venir
];
const labels = (list) => list.map((e) => `S${e.season}E${e.number}`).join(',');

ok(followInfo([], false) === null, 'ni notée ni dans « À voir » : pas surveillée');
ok(followInfo([], true)?.mode === 'watchlist', 'dans « À voir » : surveillée (mode liste)');
ok(followInfo([{ season: null, episode: null }], false)?.mode === 'whole', 'notée en entier : surveillée');
ok(followInfo([{ season: 1, episode: null }], false)?.mode === 'seasons', 'notée par saison : surveillée');
ok(followInfo([{ season: 1, episode: 3 }, { season: null, episode: null }], false)?.mode === 'episodes', 'épisodes notés : mode épisodes');

ok(labels(freshEpisodes(eps, followInfo([], true), TODAY)) === 'S2E1', '« À voir » : seulement le début de la nouvelle saison', labels(freshEpisodes(eps, followInfo([], true), TODAY)));
ok(labels(freshEpisodes(eps, followInfo([{ season: null, episode: null }], false), TODAY)) === 'S1E10,S2E1', 'notée en entier : tous les épisodes sortis ces 2 derniers jours');
ok(labels(freshEpisodes(eps, followInfo([{ season: 1, episode: null }], false), TODAY)) === 'S2E1', 'saison 1 notée : seulement la saison 2');
const byEp = followInfo([{ season: 1, episode: 9 }, { season: 1, episode: 10 }], false);
ok(labels(freshEpisodes(eps, byEp, TODAY)) === 'S2E1', 'épisodes notés : S01E10 déjà vu, S02E01 nouveau');
ok(labels(freshEpisodes(eps, byEp, TODAY, new Set(['42:S02E01']), '42')) === '', 'déjà annoncé : rien de nouveau');
ok(labels(freshEpisodes(eps, byEp, '2026-12-24')) === '', 'trop ancien (plus de 2 jours) et pas encore sorti : rien');

console.log(failed ? `\n${failed} échec(s)` : '\nTout est bon.');
process.exit(failed ? 1 : 0);
