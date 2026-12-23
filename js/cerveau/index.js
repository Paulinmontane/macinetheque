// ============================================================================
//  Le « cerveau » du site : profil de goûts, classement des suggestions,
//  statistiques, récaps et recherche TMDB, réunis derrière quelques questions.
//
//  Le site ne l'appelle JAMAIS directement : il passe par js/moteur.js, qui le
//  fait tourner ici (dans le navigateur) ou sur le serveur, avec le même code et
//  les mêmes résultats.
//
//  `d` (les données) : { items: Map, ratings: [], watchlist: [ids], dismissed: [lignes],
//    tmdbRows: Map(id → { keywords, rating_public, … }), muted, cast: Map(œuvre → acteurs),
//    rev: version des données (navigateur seulement : ce qui n'a pas changé n'est pas recalculé) }
// ============================================================================
import { GENRE_IDS } from '../api/wikidata.js';
import { collectionOf, inPeriod, matchesGenre, viewingsOf } from '../stats/core.js';
import { buildProfile, mmrOrder, scoreCandidate, seedsOf, withCorpus, withDiscoveries } from './gouts.js';
import { buildRows, catchUpPeople, facetRows, tasteMap } from './rangees.js';
import {
  actorStats, calendarHeatmap, companionStats, computeRecap, longestStreak, memoryOf, peakTimes, peopleAndDecades,
  periodStats, publicGap, recordsOf, weekdayStats, yearProjection,
} from './stats.js';
export { chercherTitres } from './recherche.js';

/** (après la V6) les 6 meilleures idées restent dans la liste, jamais dans une rangée d'affiches. */
export const LIST_FIRST = 6;

/** Objet dont chaque champ n'est calculé que si on le lit (le serveur, lui, les lit tous). */
function paresseux(champs) {
  const objet = {};
  for (const [nom, calcul] of Object.entries(champs)) {
    let fait = false;
    let valeur;
    Object.defineProperty(objet, nom, { enumerable: true, get() { if (!fait) { valeur = calcul(); fait = true; } return valeur; } });
  }
  return objet;
}

// ---------------------------------------------------------------------------
//  Goûts et suggestions
// ---------------------------------------------------------------------------
/** Mon profil de goûts du moment. */
export function profil(d) {
  return buildProfile({
    entries: collectionOf(d.items, d.ratings),
    watchlist: d.watchlist.map((id) => d.items.get(id)).filter(Boolean),
    dismissed: d.dismissed,
    keywordsOf: (item) => d.tmdbRows.get(item.id)?.keywords || [], // thèmes TMDB des œuvres enregistrées (vide sans clé TMDB)
    now: d.now ?? Date.now(), // (les tests le fixent)
    muted: d.muted || null, // (V6 bonus) ce que j'ai retiré de ma « Carte des goûts »
  });
}

/**
 * Ce que les pages ont besoin de savoir de mes goûts (jamais le profil entier) :
 *   rated, mean, center : nombre de notes, ma moyenne, mon repère
 *   graines  : ce que j'aime le plus, pour chercher des œuvres proches (sans / avec les thèmes TMDB)
 *   poids    : { directors, actors } → { id: { w, name } } pour ces seules graines ; genres → { nom: w }
 *   carte    : la « Carte des goûts »        personnes : réalisateurs (6) et acteurs (8) préférés
 */
export function gouts(d, { tmdb = false } = {}) {
  const profile = profil(d);
  const graines = seedsOf(profile, GENRE_IDS, { tmdb });
  const nommes = (ids, map) => Object.fromEntries(ids.map((id) => [id, { w: map.get(id)?.w || 0, name: map.get(id)?.name || '' }]));
  return {
    rated: profile.rated, mean: profile.mean, center: profile.center, graines,
    poids: {
      directors: nommes(graines.directors, profile.directors),
      actors: nommes([...graines.actors, ...graines.tvActors], profile.actors),
      genres: Object.fromEntries([...profile.genres].map(([name, facet]) => [name, facet.w])),
    },
    carte: tasteMap(profile),
    personnes: catchUpPeople(profile, { directors: 6, actors: 8 }),
  };
}

/** Note des œuvres une par une (sans classement) : [{ score, value (sans la popularité), reason, reasonKey }]. */
export function noter(d, candidats) {
  const profile = profil(d);
  return candidats.map((candidate) => {
    const { score, parts, reason, reasonKey } = scoreCandidate(candidate, profile);
    return { score, value: score - parts.popularity, reason, reasonKey };
  });
}

/**
 * Classe des œuvres candidates (déjà débarrassées de ce que je connais).
 *   vue(type, genre) → { list: [{ candidate, score, reasons, reason, parts, discovery? }], rows }
 *   (score selon MES goûts, puis variété, puis une « découverte » sur 8 ; rows : rangées d'affiches)
 *   genres : genres présents   facets : rangées « pays » et « décennie »   rated, mean : mes notes
 */
export function classer(d, candidats) {
  const profile = withCorpus(profil(d), candidats); // rareté des thèmes : ma collection + les candidats
  const notes = candidats.map((candidate) => ({ candidate, ...scoreCandidate(candidate, profile) }));
  const genres = [...new Set(candidats.flatMap((candidate) => candidate.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  const vues = new Map();
  const vue = (type = 'all', genre = '') => {
    const cle = `${type}|${genre}`;
    if (!vues.has(cle)) {
      const choisies = notes.filter(({ candidate }) => (type === 'all' || candidate.type === type) && (!genre || (candidate.genres || []).includes(genre)));
      const list = withDiscoveries(mmrOrder(choisies), profile);
      vues.set(cle, paresseux({ list: () => list, rows: () => buildRows(list.slice(LIST_FIRST), profile) }));
    }
    return vues.get(cle);
  };
  return paresseux({ rated: () => profile.rated, mean: () => profile.mean, genres: () => genres, notes: () => notes, vue: () => vue, facets: () => facetRows(vue().list, profile) });
}

/**
 * Le même classement, à plat (il voyage du serveur au navigateur) : les œuvres sont désignées par leur
 * place dans `candidats` ; une découverte est notée -1 - place. Toutes les vues (type × genre) sont prêtes :
 * changer de filtre ne demande rien de plus. Se relit avec `lireClassement` (js/moteur.js).
 */
export function classementAPlat(d, candidats) {
  const c = classer(d, candidats);
  const place = new Map(candidats.map((candidate, i) => [candidate, i]));
  const numero = (entry) => (entry.discovery ? -1 - place.get(entry.candidate) : place.get(entry.candidate));
  const rangees = (rows) => rows.map(({ entries, ...row }) => ({ ...row, entries: entries.map(numero) }));
  const arrondi = (n) => Math.round(n * 1000) / 1000;
  const notes = c.notes.map(({ score, parts, reasons }) => ({ score: arrondi(score), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, arrondi(v)])), reasons }));
  const vues = {};
  for (const type of ['all', 'film', 'serie']) {
    for (const genre of ['', ...c.genres]) {
      const vue = c.vue(type, genre);
      if (vue.list.length) vues[`${type}|${genre}`] = { list: vue.list.map(numero), rows: rangees(vue.rows) };
    }
  }
  return { cles: candidats.map((candidate) => `${candidate.source}:${candidate.source_id}`), rated: c.rated, mean: c.mean, genres: c.genres, notes, vues, facets: rangees(c.facets) };
}

// ---------------------------------------------------------------------------
//  Statistiques et récaps
// ---------------------------------------------------------------------------
/** Un visionnage réduit à ce que la liste d'un jour affiche (l'œuvre est retrouvée par son identifiant). */
const leger = ({ itemId, kind, season, episode, minutes, estimated, rating, viaSeason }) => ({ itemId, kind, season, episode, minutes, estimated, rating, viaSeason });
const ACTEURS = 10; // acteurs affichés par classement

/**
 * Tout ce qu'affiche la page Statistiques pour une période et un filtre.
 *   period : { kind, key }   kind : 'all' | 'film' | 'serie'   genre : '' ou un genre   today : 'AAAA-MM-JJ'
 */
export function stats(d, { period, kind = 'all', genre = '', today }) {
  const toutes = viewingsOf(d.items, d.ratings, d.rev);
  let data = toutes;
  let { ratings } = d;
  if (kind !== 'all' || genre) { // on garde seulement les œuvres voulues AVANT tout calcul, donc toute la page suit
    const ok = (item) => item && (kind === 'all' || item.type === kind) && (!genre || matchesGenre(item, genre));
    data = { viewings: toutes.viewings.filter((v) => ok(v.item)), seasons: toutes.seasons.filter((x) => ok(x.item)), incomplete: toutes.incomplete.filter((x) => ok(x.item)) };
    ratings = d.ratings.filter((row) => ok(d.items.get(row.item_id)));
  }
  const { viewings: views, ...s } = periodStats(data, ratings, d.items, period, today);
  const annee = period.kind === 'year' ? period.key : period.kind === 'all' ? today.slice(0, 4) : null;
  const acteurs = (filtre) => {
    const { mostWatched, favorite } = actorStats(data, d.ratings, d.items, d.cast, period, filtre);
    return { mostWatched: mostWatched.slice(0, ACTEURS), favorite: favorite.slice(0, ACTEURS) };
  };
  const classements = paresseux({ film: () => acteurs('film'), serie: () => acteurs('serie'), all: () => acteurs('all') });
  return paresseux({
    s: () => ({ ...s, seen: views.length }),
    day: () => (period.kind === 'day' ? views.map(leger) : null),
    dated: () => data.viewings.some((v) => v.date),
    streak: () => longestStreak(views),
    peak: () => peakTimes(views),
    week: () => weekdayStats(views),
    calendar: () => calendarHeatmap(data.viewings, today, 53),
    more: () => peopleAndDecades(views, ratings, d.items),
    gap: () => { const gap = publicGap(views, ratings, d.items, d.tmdbRows); return gap && { ...gap, gaps: gap.gaps.slice(0, 4) }; },
    records: () => recordsOf(views, ratings, d.items),
    year: () => {
      if (!annee) return null;
      const films = period.kind === 'year' ? s.films : data.viewings.filter((v) => v.kind === 'film' && inPeriod(v.date, { kind: 'year', key: annee })).length;
      return { key: annee, films, projected: yearProjection(films, today, annee) };
    },
    companions: () => companionStats(ratings, d.items, today),
    actors: () => classements,
    // fiche d'un acteur affiché : tout ce que j'ai vu avec lui, depuis toujours
    sheets: () => {
      const affiches = new Set(['film', 'serie', 'all'].flatMap((f) => [...classements[f].mostWatched, ...classements[f].favorite]).map((p) => p.id));
      if (!affiches.size) return {};
      return Object.fromEntries(actorStats(data, d.ratings, d.items, d.cast, { kind: 'all', key: '' }, 'all', { minWorks: 1 })
        .mostWatched.filter((p) => affiches.has(p.id)).map((p) => [p.id, p]));
    },
  });
}

/** Les données d'un récap (mois ou année), ou null si rien n'a été vu. */
export const recap = (d, { period, today }) => computeRecap(viewingsOf(d.items, d.ratings, d.rev), d.ratings, d.items, d.cast, period, today);

/** « Tu te souviens ? » : ce que j'avais aimé à la même période, une autre année, ou null. */
export const souvenir = (d, { period }) => memoryOf(d.ratings, d.items, period);
