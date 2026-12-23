// ============================================================================
//  Ce qui ne doit plus être proposé : les œuvres déjà vues, déjà « à voir » ou
//  déjà refusées (retrouvées par identifiant, sinon par titre et année).
// ============================================================================
import { normalize } from '../utils.js';
import { state } from '../store.js';

const keyOf = (item) => `${item.source}:${item.source_id}`;

/** Identifiants TMDB (« film:550 », « serie:1396 » : films et séries ont leur propre numérotation) de tout ce que je connais déjà. */
export function knownTmdbIds() {
  const known = new Set();
  for (const [itemId, row] of state.tmdbRows) { const item = state.items.get(itemId); if (row.tmdb_id && item) known.add(`${item.type}:${row.tmdb_id}`); }
  for (const row of state.dismissed.values()) if (row.facets?.tmdb_id) known.add(`${row.type}:${row.facets.tmdb_id}`);
  return known;
}

/** Vrai si l'œuvre est déjà notée, déjà « à voir » ou déjà refusée. */
let knownTmdb = { size: -1, set: new Set() }; // identifiants TMDB de mes œuvres (recalculé quand la table change)
export function isExcluded(candidate) {
  if (state.dismissed.has(keyOf(candidate))) return true;
  if (candidate.tmdb_id) {
    const size = state.tmdbRows.size + state.dismissed.size;
    if (knownTmdb.size !== size) knownTmdb = { size, set: knownTmdbIds() };
    if (knownTmdb.set.has(`${candidate.type}:${candidate.tmdb_id}`)) return true;
  }
  const title = normalize(candidate.title);
  for (const item of state.items.values()) {
    if (item.source === candidate.source && item.source_id === String(candidate.source_id)) return true;
    if (candidate.wikidata_id && (item.wikidata_id === candidate.wikidata_id || (item.source === 'wikidata' && item.source_id === candidate.wikidata_id))) return true;
    // même titre, même type, même année à un an près (ex. film enregistré depuis iTunes)
    if (item.type === candidate.type && normalize(item.title) === title
      && (!item.year || !candidate.year || Math.abs(item.year - candidate.year) <= 1)) return true;
  }
  return false;
}
