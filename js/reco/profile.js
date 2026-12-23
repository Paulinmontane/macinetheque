// ============================================================================
//  Goûts : ce dont les PAGES ont besoin pour afficher les suggestions (seuils,
//  libellés, « Pourquoi ? »). Le calcul du profil et des scores n'est pas ici :
//  les pages le demandent à js/moteur.js.
// ============================================================================
export const MIN_RATED = 3; // en dessous : pas assez de notes pour personnaliser
export const PUBLIC_PRIOR = 6.5; // note « moyenne » du public, vers laquelle les œuvres peu votées sont ramenées
export const PUBLIC_PRIOR_VOTES = 500; // poids de cette note moyenne, en nombre de votes

/** Note du public corrigée par le nombre de votes : (v/(v+500))·note + (500/(v+500))·6,5. null si inconnue. */
export function publicScore(candidate) {
  const rating = Number(candidate.rating_public);
  if (!Number.isFinite(rating) || !(rating > 0)) return null;
  const votes = Math.max(0, Number(candidate.votes_public) || 0);
  return (votes / (votes + PUBLIC_PRIOR_VOTES)) * rating + (PUBLIC_PRIOR_VOTES / (votes + PUBLIC_PRIOR_VOTES)) * PUBLIC_PRIOR;
}

export const decadeOf = (year) => (year ? Math.floor(year / 10) * 10 : null);

/** Caractéristiques que la « Carte des goûts » permet de retirer. */
export const MUTABLE = ['genres', 'themes', 'directors', 'actors', 'countries', 'decades'];

/** Noms lisibles des critères (pour « Pourquoi ? »). */
export const PART_LABELS = { themes: 'Thèmes', directors: 'Réalisateur', actors: 'Acteurs', genres: 'Genres', countries: 'Pays', decade: 'Époque', length: 'Durée', quality: 'Note du public', popularity: 'Popularité' };

/**
 * « Pourquoi cette suggestion ? » : la part de chaque critère dans le score.
 * Renvoie { for: [{ key, label, share }], against: [{ key, label }] } (parts en %, de la plus forte à la plus faible).
 */
export function explainParts(parts) {
  const positive = Object.entries(parts).filter(([, value]) => value > 0.02);
  const total = positive.reduce((sum, [, value]) => sum + value, 0) || 1;
  return {
    for: positive.sort((a, b) => b[1] - a[1]).map(([key, value]) => ({ key, label: PART_LABELS[key], share: Math.round((value / total) * 100) })),
    against: Object.entries(parts).filter(([, value]) => value < -0.1).sort((a, b) => a[1] - b[1]).map(([key]) => ({ key, label: PART_LABELS[key] })),
  };
}
