// ============================================================================
//  Idées bonus de la V6 (calculs purs, sans réseau ni page : testés dans tests/bonus/core.test.mjs)
//    1. « Ce soir, je regarde… »  : filtres rapides qui réordonnent les suggestions
//    5. Pépites par pays / décennie : rangées « Cinéma coréen que tu pourrais aimer », « Classiques des années 70 »
//    6. À mi-chemin entre deux amis : mélange de mes envies et de l'accord avec les goûts d'un ami
//    7. Playlist du week-end       : 3 œuvres variées (film court, film long, série), renouvelées le vendredi
//    8. Carte des goûts            : ce qui pèse dans mon profil, et ce que j'en ai retiré
//    9. Rattrapage                 : les films de mes réalisateurs / acteurs préférés que je n'ai pas vus
//    2. La suite                   : suites, préquelles et sagas de films aimés
// ============================================================================
import { decadeOf, favouriteCountry, favouriteDecade, MUTABLE } from './profile.js';
import { topThemes } from './themes.js';

const keyOf = (candidate) => `${candidate.source}:${candidate.source_id}`;

// ---------------------------------------------------------------------------
//  1. « Ce soir, je regarde… »
// ---------------------------------------------------------------------------
/** Durée maximale d'un film « court » (le filtre « moins de 1 h 40 »). */
export const SHORT_MINUTES = 100;

/** Humeurs : les genres (noms du site) et quelques thèmes TMDB (en anglais) qui y correspondent. */
export const MOODS = {
  rire: { label: 'Rire', genres: ['Comédie', 'Comédie romantique', 'Animation', 'Famille'], themes: ['comedy', 'parody', 'satire', 'buddy'] },
  frissons: { label: 'Frissons', genres: ['Horreur', 'Thriller', 'Épouvante', 'Mystère', 'Policier', 'Catastrophe', 'Suspense'], themes: ['suspense', 'serial killer', 'haunted house', 'supernatural', 'survival'] },
  reflechir: { label: 'Réfléchir', genres: ['Drame', 'Science-fiction', 'Documentaire', 'Histoire', 'Biographie', 'Guerre', 'Comédie dramatique'], themes: ['philosophy', 'dystopia', 'social commentary', 'time travel', 'artificial intelligence'] },
  reconfort: { label: 'Réconfort', genres: ['Comédie', 'Romance', 'Comédie romantique', 'Famille', 'Animation', 'Musical', 'Aventure', 'Fantasy', 'Fantastique'], themes: ['friendship', 'feel-good', 'family', 'coming of age', 'christmas'] },
};
/** « À plusieurs » : les genres qui plaisent au plus grand nombre. */
const GROUP_GENRES = ['Comédie', 'Action', 'Aventure', 'Animation', 'Super-héros', 'Fantasy', 'Famille', 'Science-fiction'];
/**
 * « Seul » : ce qu'on savoure mieux seul (et qu'on n'impose pas aux autres) : les histoires qui demandent
 * de l'attention ou qui remuent (drame, thriller, horreur, science-fiction…), les documentaires, et les
 * séries (un épisode, à son rythme). Les films « pour toute la famille » passent après.
 */
const SOLO_GENRES = ['Drame', 'Thriller', 'Horreur', 'Épouvante', 'Science-fiction', 'Mystère', 'Policier', 'Documentaire', 'Biographie', 'Histoire', 'Guerre', 'Film noir', 'Suspense'];
const FAMILY_GENRES = ['Famille', 'Jeunesse', 'Animation'];

/** Combien cette œuvre convient à la compagnie choisie ('seul' | 'groupe' | '') : 0 = pas particulièrement. */
export function companyFit(candidate, company) {
  const genres = candidate.genres || [];
  if (company === 'groupe') return 0.5 * genres.filter((g) => GROUP_GENRES.includes(g)).length + (candidate.type === 'film' ? 0.25 : 0);
  if (company === 'seul') {
    const solo = 0.5 * genres.filter((g) => SOLO_GENRES.includes(g)).length + (candidate.type === 'serie' ? 0.5 : 0);
    const family = genres.length && genres.every((g) => FAMILY_GENRES.includes(g) || GROUP_GENRES.includes(g)) && genres.some((g) => FAMILY_GENRES.includes(g));
    return Math.max(0, solo - (family ? 0.5 : 0));
  }
  return 0;
}

const lower = (list) => (list || []).map((x) => String(x).toLowerCase());

/** Cette œuvre tient-elle dans une soirée courte ? (série : un épisode suffit ; film sans durée connue : non) */
export function fitsShort(candidate) {
  if (candidate.type === 'serie') return true;
  return candidate.runtime > 0 && candidate.runtime <= SHORT_MINUTES;
}

/** Combien cette œuvre correspond à une humeur (0 = pas du tout). */
export function moodFit(candidate, mood) {
  const wanted = MOODS[mood];
  if (!wanted) return 0;
  const genres = candidate.genres || [];
  const themes = lower(candidate.keywords);
  return genres.filter((g) => wanted.genres.includes(g)).length + 0.5 * themes.filter((k) => wanted.themes.includes(k)).length;
}

/**
 * Réordonne les suggestions pour ce soir.
 *   list  : classement de rank() (le meilleur d'abord)
 *   short : seulement ce qui dure moins de 1 h 40 (un épisode de série compte)
 *   mood  : 'rire' | 'frissons' | 'reflechir' | 'reconfort' | ''
 *   company : 'seul' | 'groupe' | ''
 *             seul   : séries et genres « à savourer seul » (drame, thriller, horreur, science-fiction, documentaire…)
 *             groupe : genres « grand public » et films (une série se regarde rarement d'une traite à plusieurs)
 * Ce qui correspond passe devant (dans l'ordre de mes goûts), le reste suit : rien n'est inventé,
 * seul l'ordre change (le filtre « court » retire ce qui est trop long). Renvoie { list, matched }.
 */
export function tonightOrder(list, { short = false, mood = '', company = '' } = {}) {
  const kept = short ? list.filter((entry) => fitsShort(entry.candidate)) : list;
  if (!mood && !company) return { list: kept, matched: kept.length };
  const scored = kept.map((entry, index) => {
    const c = entry.candidate;
    const fit = (mood ? moodFit(c, mood) : 0) + companyFit(c, company);
    return { entry, index, fit };
  });
  // avec une humeur, seules les œuvres de cette humeur comptent comme « trouvées »
  const matches = (s) => (mood ? moodFit(s.entry.candidate, mood) > 0 : s.fit > 0);
  const first = scored.filter(matches).sort((a, b) => b.fit - a.fit || a.index - b.index);
  const rest = scored.filter((s) => !matches(s));
  return { list: [...first, ...rest].map((s) => s.entry), matched: first.length };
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
    const kept = entries.filter((entry) => !used.has(keyOf(entry.candidate))).slice(0, max);
    if (kept.length < min) return;
    kept.forEach((entry) => used.add(keyOf(entry.candidate)));
    rows.push({ ...row, entries: kept });
  };
  const country = favouriteCountry(profile);
  if (country) push({ id: `pays:${country}`, kind: 'country', title: countryTitle(country), country }, list.filter((e) => (e.candidate.countries || []).includes(country)));
  const decade = favouriteDecade(profile);
  if (decade) push({ id: `decennie:${decade}`, kind: 'decade', title: decadeTitle(decade), decade }, list.filter((e) => e.candidate.type === 'film' && decadeOf(e.candidate.year) === decade));
  return rows;
}

// ---------------------------------------------------------------------------
//  7. Playlist du week-end
// ---------------------------------------------------------------------------
/** Le vendredi qui commence « la semaine du week-end » d'une date (AAAA-MM-JJ, heure locale). */
export function weekendKey(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const back = (d.getDay() - 5 + 7) % 7; // vendredi = 5
  d.setDate(d.getDate() - back);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Petit générateur pseudo-aléatoire reproductible (même semaine → mêmes choix sur tous les appareils). */
export function seeded(text) {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}

export const SLOTS = [
  { id: 'court', label: 'Film court', test: (c) => c.type === 'film' && c.runtime > 0 && c.runtime <= SHORT_MINUTES },
  { id: 'long', label: 'Grand film', test: (c) => c.type === 'film' && !(c.runtime > 0 && c.runtime <= SHORT_MINUTES) },
  { id: 'serie', label: 'Série', test: (c) => c.type === 'serie' },
];

/**
 * Les 3 œuvres du week-end : un film court, un grand film, une série, pris parmi les meilleures
 * suggestions (les 6 premières de chaque sorte, au hasard « de la semaine »), en évitant deux fois
 * le même genre principal. Renvoie [{ slot, label, entry }] (une place peut manquer).
 */
export function weekendPicks(list, week, { top = 6 } = {}) {
  const rng = seeded(`week-end:${week}`);
  const picks = [];
  const taken = new Set();
  const mainGenres = new Set();
  for (const slot of SLOTS) {
    const pool = list.filter((e) => slot.test(e.candidate) && !taken.has(keyOf(e.candidate)) && !e.discovery).slice(0, top);
    if (!pool.length) continue;
    const varied = pool.filter((e) => !mainGenres.has((e.candidate.genres || [])[0]));
    const from = varied.length ? varied : pool;
    const entry = from[Math.floor(rng() * from.length)];
    taken.add(keyOf(entry.candidate));
    if (entry.candidate.genres?.[0]) mainGenres.add(entry.candidate.genres[0]);
    picks.push({ slot: slot.id, label: slot.label, entry });
  }
  return picks;
}

/** Ce qu'on garde d'une œuvre de la playlist (pour qu'elle reste la même toute la semaine). */
export const LIGHT_FIELDS = ['source', 'source_id', 'type', 'title', 'year', 'genres', 'countries', 'runtime', 'poster_url', 'thumb_url', 'wikidata_id', 'tmdb_id', 'wiki'];
export function lightCandidate(candidate) {
  return Object.fromEntries(LIGHT_FIELDS.filter((f) => candidate[f] != null).map((f) => [f, candidate[f]]));
}

// ---------------------------------------------------------------------------
//  8. Carte des goûts
// ---------------------------------------------------------------------------
export const MAP_SECTIONS = [
  { kind: 'genres', label: 'Genres' },
  { kind: 'themes', label: 'Thèmes' },
  { kind: 'directors', label: 'Réalisateurs' },
  { kind: 'actors', label: 'Acteurs et actrices' },
  { kind: 'countries', label: 'Pays' },
  { kind: 'decades', label: 'Époques' },
];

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

/** Ajoute (ou enlève) une caractéristique retirée : renvoie la nouvelle valeur de prefs.tasteMuted (au plus 60 par sorte). */
export function toggleMuted(muted, kind, key, { remove = false } = {}) {
  if (!MUTABLE.includes(kind)) return muted || {};
  const next = { ...(muted || {}) };
  const list = (Array.isArray(next[kind]) ? next[kind] : []).filter((k) => String(k) !== String(key));
  next[kind] = remove ? list : [...list, String(key)].slice(-60);
  return next;
}

// ---------------------------------------------------------------------------
//  6. À mi-chemin entre deux amis
// ---------------------------------------------------------------------------
/** Niveau d'accord avec les goûts de l'ami (0-100, venu du serveur), en mots. */
export function agreementLabel(match) {
  return match >= 70 ? 'très bon accord' : match >= 55 ? 'bon accord' : 'accord moyen';
}
export const DUO_MIN_MATCH = 45; // en dessous : l'ami n'aimerait probablement pas

/**
 * Le mélange « à mi-chemin » : mine = [{ key, candidate, base (0-1 : mon envie), from: 'liste' | 'suggestion' }],
 * matches = Map(clé → accord 0-100 avec les goûts de l'ami ; absente = déjà vu par l'ami, écartée).
 * Score = 55 % moi + 45 % l'ami. Renvoie les `max` meilleures [{ ...mine, match, score }].
 */
export function duoBlend(mine, matches, { max = 8 } = {}) {
  return mine
    .filter((m) => matches.has(m.key) && matches.get(m.key) >= DUO_MIN_MATCH)
    .map((m) => ({ ...m, match: matches.get(m.key), score: 0.55 * m.base + 0.45 * (matches.get(m.key) / 100) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

// ---------------------------------------------------------------------------
//  9. Rattrapage
// ---------------------------------------------------------------------------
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

/**
 * Les films d'une personne qu'il me reste à voir : filmographie (getFilmography) → films sortis
 * (année ≤ cette année) où elle a CE rôle, que je n'ai ni vus ni mis de côté (`isKnown(œuvre)`).
 * Renvoie { remaining: [œuvres, les plus récentes d'abord], seen: nombre déjà vus }.
 */
export function remainingWorks(works, role, isKnown, { year = new Date().getFullYear() } = {}) {
  const films = (works || []).filter((w) => w.type === 'film' && (w.roles || []).includes(role) && w.year && w.year <= year);
  const remaining = [];
  let seen = 0;
  for (const film of films) { if (isKnown(film)) seen += 1; else remaining.push(film); }
  remaining.sort((a, b) => b.year - a.year);
  return { remaining, seen };
}

/** « Il te reste 3 films de Christopher Nolan à voir » / « … avec Léa Seydoux … » */
export function catchUpTitle(person, count) {
  const films = `${count} film${count > 1 ? 's' : ''}`;
  return person.role === 'realisateur' ? `Il te reste ${films} de ${person.name} à voir` : `Il te reste ${films} avec ${person.name} à voir`;
}

// ---------------------------------------------------------------------------
//  2. La suite (sagas)
// ---------------------------------------------------------------------------
/**
 * Suites / préquelles / sagas à proposer : liens (sagasOf) → une œuvre par film, la relation la plus
 * proche d'abord (suite > avant > saga), sans ce que j'ai déjà vu ou mis de côté (`isKnown(qid)`).
 * `titles` : Map(qid de mes films → titre). Renvoie [{ qid, rel, from, fromTitle, saga }].
 */
export function sagaPicks(links, titles, isKnown, { max = 12 } = {}) {
  const order = { suite: 0, avant: 1, saga: 2 };
  const best = new Map();
  for (const link of links) {
    if (titles.has(link.qid) || isKnown(link.qid)) continue; // déjà dans ma collection, ou mis de côté
    const old = best.get(link.qid);
    if (!old || order[link.rel] < order[old.rel]) best.set(link.qid, { ...link, fromTitle: titles.get(link.from) || '' });
  }
  return [...best.values()].sort((a, b) => order[a.rel] - order[b.rel]).slice(0, max);
}

/** « Suite de Dune », « Avant Dune », « Saga Harry Potter » */
export function sagaLabel(pick) {
  if (pick.rel === 'suite') return `Suite de ${pick.fromTitle}`;
  if (pick.rel === 'avant') return `Avant ${pick.fromTitle}`;
  return pick.saga ? `Saga ${pick.saga}` : `Même saga que ${pick.fromTitle}`;
}
