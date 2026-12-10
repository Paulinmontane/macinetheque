// ============================================================================
//  Fusion des candidats de plusieurs sources (calcul pur, sans réseau : testé dans tests/reco/themes.test.mjs).
// ============================================================================
const keyOf = (item) => `${item.source}:${item.source_id}`;

/**
 * Réunit les candidats de plusieurs sources : une même œuvre (même source + même identifiant) n'apparaît qu'une fois.
 * Quand TMDB et Wikidata / TVMaze parlent de la même œuvre, on garde la fiche de la source du site
 * (réalisateurs et acteurs avec leurs identifiants) et on y ajoute thèmes, note du public et œuvre proche de TMDB.
 */
export function mergeCandidates(lists) {
  const byKey = new Map();
  const empty = (value) => value == null || value === '' || (Array.isArray(value) && !value.length);
  for (const candidate of lists.flat()) {
    const key = keyOf(candidate);
    const old = byKey.get(key);
    if (!old) { byKey.set(key, candidate); continue; }
    const [base, extra] = old.tmdb_id && !candidate.tmdb_id ? [candidate, old] : [old, candidate]; // base = la fiche de la source du site
    const merged = { ...base };
    for (const field of ['tmdb_id', 'keywords', 'rating_public', 'votes_public', 'recFrom', 'poster_url', 'thumb_url', 'summary_fr', 'directors', 'actors']) {
      if (empty(merged[field]) && !empty(extra[field])) merged[field] = extra[field];
    }
    byKey.set(key, merged);
  }
  return [...byKey.values()];
}
