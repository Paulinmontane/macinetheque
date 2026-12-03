// ============================================================================
//  Animes : reconnaître un anime et afficher ses épisodes comme les fans les
//  comptent.
//
//  TVMaze range les très longues séries (One Piece, Naruto Shippuden…) par
//  ANNÉE : « saison 1999 », « saison 2000 »…, et les numéros d'épisodes
//  repartent à 1 chaque année. Le site garde ce rangement dans la base (rien
//  ne change pour les notes déjà enregistrées) mais affiche la numérotation
//  absolue : « Épisodes 9 à 52 · 2000 », « Ép. 1000 ».
//  Fonctions « pures » (aucun accès au réseau ni à la page).
// ============================================================================

/** Vrai si l'œuvre est un anime (genre « Anime » chez TVMaze ou Wikidata, ou trouvée par Jikan). */
export function isAnime(item) {
  if (!item) return false;
  if (item.anime || item.source === 'jikan' || item.mal_id) return true;
  return (item.genres || []).some((g) => /^anime$/i.test(g));
}

/** Vrai si les saisons sont numérotées par année (1999, 2000…). */
export function isYearly(seasons) {
  return Array.isArray(seasons) && seasons.length > 0 && seasons.every((s) => s.number >= 1900 && s.number <= 2200);
}

/**
 * Numéro absolu du premier épisode de chaque saison : Map(saison → décalage).
 * Épisode absolu = décalage + position dans la saison (1, 2, 3…).
 * Seulement pour les saisons « par année » ; sinon Map vide.
 */
export function absoluteOffsets(seasons) {
  const offsets = new Map();
  if (!isYearly(seasons)) return offsets;
  let total = 0;
  for (const season of [...seasons].sort((a, b) => a.number - b.number)) {
    offsets.set(season.number, total);
    total += season.episodes.length;
  }
  return offsets;
}

/** Saisons d'après items.seasons_meta ({"1999": [[1, 24], …]}) : même forme que item.seasons. */
export function seasonsOfMeta(meta) {
  if (!meta || typeof meta !== 'object') return [];
  return Object.entries(meta)
    .map(([number, list]) => ({ number: Number(number), episodes: (Array.isArray(list) ? list : []).map(([n]) => ({ number: Number(n) })) }))
    .sort((a, b) => a.number - b.number);
}

/** Numéro absolu d'un épisode (ou null si la série n'est pas rangée par année). */
export function absoluteNumber(seasons, season, episode) {
  const offsets = absoluteOffsets(seasons);
  if (!offsets.has(season)) return null;
  const list = seasons.find((s) => s.number === season)?.episodes || [];
  const index = list.findIndex((ep) => ep.number === episode);
  return index < 0 ? null : offsets.get(season) + index + 1;
}

/** Titre d'une saison : « Saison 2 », ou « Épisodes 9 à 52 · 2000 » pour une saison « par année ». */
export function seasonTitle(seasons, season) {
  if (season.number === 0) return 'Épisodes spéciaux';
  const offsets = absoluteOffsets(seasons);
  if (offsets.has(season.number)) {
    const first = offsets.get(season.number) + 1;
    const last = offsets.get(season.number) + season.episodes.length;
    return `${first === last ? `Épisode ${first}` : `Épisodes ${first} à ${last}`} · ${season.number}`;
  }
  return `Saison ${season.number}`;
}

/** Code court d'un épisode : « S02E05 », ou « Ép. 1000 » (numérotation absolue), ou « Spécial ». */
export function episodeCode(seasons, season, episode) {
  if (season === 0) return 'Spécial';
  const absolute = absoluteNumber(seasons || [], season, episode);
  if (absolute != null) return `Ép. ${absolute}`;
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}
