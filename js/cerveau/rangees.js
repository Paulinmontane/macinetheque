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
import { MAP_SECTIONS } from '../reco/bonus.js';
import { decadeOf, favouriteCountry, favouriteDecade, publicScore } from './gouts.js';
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

// ---------------------------------------------------------------------------
//  5. Pépites par pays / décennie
// ---------------------------------------------------------------------------
const ADJECTIVES = {
  'Corée du Sud': 'coréen', Japon: 'japonais', France: 'français', 'Royaume-Uni': 'britannique', Italie: 'italien',
  Espagne: 'espagnol', Allemagne: 'allemand', Inde: 'indien', Chine: 'chinois', 'Hong Kong': 'hongkongais',
  Taïwan: 'taïwanais', Mexique: 'mexicain', Canada: 'canadien', Danemark: 'danois', Suède: 'suédois',
  Norvège: 'norvégien', Brésil: 'brésilien', Argentine: 'argentin', Iran: 'iranien', Belgique: 'belge',
  Australie: 'australien', Irlande: 'irlandais', Pologne: 'polonais', Russie: 'russe', 'Union soviétique': 'soviétique',
  Turquie: 'turc', Thaïlande: 'thaïlandais', 'Nouvelle-Zélande': 'néo-zélandais', 'États-Unis': 'américain',
};
/** « Cinéma coréen que tu pourrais aimer », sinon « Cinéma de Corée du Sud… ». */
export function countryTitle(country) {
  return ADJECTIVES[country] ? `Cinéma ${ADJECTIVES[country]} que tu pourrais aimer` : `Cinéma de ce pays : ${country}`;
}
/** « Classiques des années 70 » (« des années 1950 » avant 1950 pour éviter l'ambiguïté avec 2050… inutile ici). */
export function decadeTitle(decade) {
  return decade >= 1900 && decade < 2000 ? `Classiques des années ${String(decade).slice(2)}` : `Les années ${decade}`;
}

/**
 * Rangées « pays » et « décennie » : seulement si mes goûts en désignent un (favouriteCountry / favouriteDecade)
 * et qu'il y a au moins `min` suggestions qui correspondent. `used` : œuvres déjà dans une autre rangée.
 * Renvoie [{ id, kind: 'country' | 'decade', title, entries }].
 */
export function facetRows(list, profile, { used = new Set(), min = 4, max = 12 } = {}) {
  const rows = [];
  const push = (row, entries) => {
    const kept = entries.filter((entry) => !used.has(keyOf(entry))).slice(0, max);
    if (kept.length < min) return;
    kept.forEach((entry) => used.add(keyOf(entry)));
    rows.push({ ...row, entries: kept });
  };
  const country = favouriteCountry(profile);
  if (country) push({ id: `pays:${country}`, kind: 'country', title: countryTitle(country), country }, list.filter((e) => (e.candidate.countries || []).includes(country)));
  const decade = favouriteDecade(profile);
  if (decade) push({ id: `decennie:${decade}`, kind: 'decade', title: decadeTitle(decade), decade }, list.filter((e) => e.candidate.type === 'film' && decadeOf(e.candidate.year) === decade));
  return rows;
}

// ---------------------------------------------------------------------------
//  Carte des goûts et personnes à rattraper
// ---------------------------------------------------------------------------
/**
 * Ce qui pèse dans mon profil, section par section : les plus aimés (au plus `max`, avec leur part en %
 * du plus aimé de la section) et les moins aimés (au plus 3). Pour les thèmes, seulement ceux d'au moins
 * 2 œuvres (un thème d'une seule œuvre est du bruit). Renvoie [{ kind, label, liked, disliked }].
 */
export function tasteMap(profile, { max = 8 } = {}) {
  return MAP_SECTIONS.map(({ kind, label }) => {
    const map = profile[kind] || new Map();
    const entries = [...map.entries()]
      .filter(([, facet]) => facet.n >= (kind === 'themes' ? 2 : 1))
      .map(([key, facet]) => ({ key: String(key), name: facet.name || String(key), w: facet.w, n: facet.n, liked: facet.liked?.title || null }));
    if (kind === 'themes' && profile.idf) {
      // les thèmes : on garde l'ordre « rareté × goût » de topThemes (un thème présent partout compte peu)
      const order = topThemes(map, profile.idf, max, 2);
      const byKey = new Map(entries.map((e) => [e.key, e]));
      const liked = order.map((k) => byKey.get(String(k))).filter(Boolean);
      const best = Math.max(0.0001, ...liked.map((e) => e.w));
      return { kind, label, liked: liked.map((e) => ({ ...e, share: Math.round((100 * e.w) / best) })), disliked: [] };
    }
    const liked = entries.filter((e) => e.w > 0).sort((a, b) => b.w - a.w).slice(0, max);
    const best = Math.max(0.0001, ...liked.map((e) => e.w));
    const disliked = entries.filter((e) => e.w < -0.05).sort((a, b) => a.w - b.w).slice(0, 3);
    return { kind, label, liked: liked.map((e) => ({ ...e, share: Math.round((100 * e.w) / best) })), disliked };
  });
}

/**
 * Mes personnes préférées à rattraper : les réalisateurs (au plus 3) puis les acteurs (au plus 3) que j'aime
 * le plus, vus dans au moins 2 de mes œuvres, avec un identifiant Wikidata (filmographie connue).
 * Renvoie [{ id, name, role: 'realisateur' | 'acteur', liked }].
 */
export function catchUpPeople(profile, { directors = 3, actors = 3 } = {}) {
  const pick = (map, role, count) => [...map.entries()]
    .filter(([id, facet]) => /^Q\d+$/.test(String(id)) && facet.w > 0 && facet.n >= 2 && facet.name)
    .sort((a, b) => b[1].w - a[1].w)
    .slice(0, count)
    .map(([id, facet]) => ({ id, name: facet.name, role, liked: facet.liked?.title || null }));
  return [...pick(profile.directors, 'realisateur', directors), ...pick(profile.actors, 'acteur', actors)];
}
