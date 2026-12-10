// ============================================================================
//  Rangées de « Pour toi » (V6 mission 3) : calculs purs, sans réseau.
//  En plus de la liste, trois sortes de rangées d'affiches :
//    - « Parce que tu as aimé X » (jusqu'à 3) : les œuvres proches de X données par TMDB ;
//    - « Dans tes thèmes préférés » : les œuvres dont les thèmes ressemblent le plus à mes goûts ;
//    - « Pépites peu connues » : très bien notées par le public, mais peu votées.
//  Une œuvre n'est que dans UNE rangée. Les rangées n'existent qu'avec TMDB (sans clé : pas de rangée,
//  la liste fait tout le travail comme avant). Les œuvres déjà vues, en liste ou refusées n'y sont jamais :
//  on part de la liste classée par rank(), qui les a déjà retirées.
// ============================================================================
import { publicScore } from './profile.js';
import { topThemes } from './themes.js';

export const ROW_MIN = 4; // une rangée de moins de 4 œuvres n'est pas affichée
export const ROW_MAX = 12;
export const BECAUSE_ROWS = 3;
const THEME_MIN_PART = 0.9; // part « thèmes » du score à partir de laquelle une œuvre entre dans « Dans tes thèmes préférés »
const GEM_MIN_SCORE = 7.3; // note du public (corrigée) d'une pépite
const GEM_MAX_VOTES = 4000; // …et nombre de votes au-delà duquel elle est trop connue

const keyOf = (entry) => `${entry.candidate.source}:${entry.candidate.source_id}`;

/**
 * Les rangées à afficher.
 *   list    : le classement de rank() — [{ candidate, score, parts, … }], le meilleur d'abord
 *   profile : mon profil (thèmes aimés)
 * Renvoie [{ id, kind: 'because' | 'themes' | 'gems', title, themes?, entries }].
 */
export function buildRows(list, profile) {
  const used = new Set();
  const rows = [];
  const fresh = (entries) => entries.filter((entry) => !used.has(keyOf(entry)));
  const push = (row, entries) => {
    const kept = fresh(entries).slice(0, ROW_MAX);
    if (kept.length < ROW_MIN) return;
    kept.forEach((entry) => used.add(keyOf(entry)));
    rows.push({ ...row, entries: kept });
  };

  // 1) « Parce que tu as aimé X » : on groupe par œuvre de départ ; les groupes les plus fournis d'abord
  const bySeed = new Map();
  for (const entry of list) {
    for (const from of entry.candidate.recFrom || []) {
      if (!bySeed.has(from)) bySeed.set(from, []);
      bySeed.get(from).push(entry);
    }
  }
  [...bySeed.entries()]
    .filter(([, entries]) => entries.length >= ROW_MIN)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, BECAUSE_ROWS)
    .forEach(([title, entries]) => push({ id: `because:${title}`, kind: 'because', title: `Parce que tu as aimé ${title}`, seed: title }, entries));

  // 2) « Dans tes thèmes préférés » : ceux dont la part « thèmes » du score est la plus forte
  const themed = list.filter((entry) => (entry.parts?.themes ?? 0) >= THEME_MIN_PART).sort((a, b) => b.parts.themes - a.parts.themes);
  push({ id: 'themes', kind: 'themes', title: 'Dans tes thèmes préférés', themes: topThemes(profile.themes, profile.idf, 3) }, themed);

  // 3) « Pépites peu connues »
  const gems = list.filter((entry) => {
    const note = publicScore(entry.candidate);
    return note != null && note >= GEM_MIN_SCORE && (entry.candidate.votes_public ?? 0) <= GEM_MAX_VOTES;
  });
  push({ id: 'gems', kind: 'gems', title: 'Pépites peu connues' }, gems);
  return rows;
}
