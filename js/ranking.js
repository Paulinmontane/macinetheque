// ============================================================================
//  « Affiner mon classement » (V7, mission 6) : règles de calcul, sans affichage.
//
//  Deux œuvres notées pareil (deux films à 4,5) peuvent être départagées : on
//  demande « tu as préféré lequel ? » 2 ou 3 fois au plus, par dichotomie (on
//  compare au milieu de la liste, puis au milieu de la moitié qui reste…).
//
//  Où c'est gardé : dans mes préférences (table user_settings, colonne prefs,
//  déjà en place depuis la V4 : AUCUNE migration). prefs.classement vaut
//    { "film|4.5": ["wikidata:Q123", "tvmaze:82", …], "serie|4": [...] }
//  une liste par « case » (type + note), de la préférée à la moins aimée.
//  Les œuvres sont désignées par « source:identifiant » (et pas par leur
//  identifiant interne) : le classement survit à une restauration de sauvegarde.
//  Les œuvres d'une case qui ne sont pas (encore) classées viennent après les
//  classées, dans l'ordre par défaut (vue le plus récemment d'abord).
//  Une œuvre dont la note a changé n'est plus dans sa case : elle est ignorée.
// ============================================================================

/** Nombre maximum de questions « tu as préféré lequel ? » pour placer une œuvre. */
export const MAX_QUESTIONS = 3;

/** Clé d'une œuvre dans le classement. */
export const workKey = (item) => `${item.source}:${item.source_id}`;

/** Clé d'une case : type (film / série) + note. */
export const bucketKey = (type, rating) => `${type === 'serie' ? 'serie' : 'film'}|${Number(rating)}`;

/** Le classement enregistré (toujours un objet, même abîmé ou absent). */
export function readClassement(prefs) {
  const value = prefs?.classement;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** L'affinage est-il proposé après une note ? (oui par défaut, désactivable) */
export const refineEnabled = (prefs) => prefs?.refine_off !== true;

/**
 * Œuvres d'une case, dans l'ordre du classement.
 *   entries : œuvres de la collection ({ item, rating, basis, lastWatched })
 *   seules comptent les notes DIRECTES de l'œuvre entière (pas une moyenne d'épisodes).
 * Renvoie la liste des entrées, préférée d'abord.
 */
export function bucketEntries(entries, type, rating, classement) {
  const members = entries.filter((e) => e.basis === 'direct' && e.rating === Number(rating) && (e.item.type === 'serie') === (type === 'serie'));
  const list = classement[bucketKey(type, rating)] || [];
  const place = new Map(list.map((key, i) => [key, i]));
  return members.sort((a, b) => {
    const pa = place.get(workKey(a.item)) ?? Infinity;
    const pb = place.get(workKey(b.item)) ?? Infinity;
    if (pa !== pb) return pa - pb;
    return String(b.lastWatched || '').localeCompare(String(a.lastWatched || '')); // pas classées : la plus récente d'abord
  });
}

/** Rang (0 = préférée) d'une œuvre dans sa case, pour départager un tri par note ; Infinity si pas classée. */
export function tieRank(classement, entry) {
  if (entry.basis !== 'direct' || entry.rating == null) return Infinity;
  const list = classement[bucketKey(entry.item.type, entry.rating)];
  const at = Array.isArray(list) ? list.indexOf(workKey(entry.item)) : -1;
  return at < 0 ? Infinity : at;
}

// ---------------------------------------------------------------------------
//  Dichotomie : « tu as préféré lequel ? »
// ---------------------------------------------------------------------------
/**
 * Démarre le placement de `key` parmi `others` (clés, préférée d'abord, sans `key`).
 * Renvoie un état à faire avancer avec nextQuestion / answer.
 */
export function startRefine(key, others, { max = MAX_QUESTIONS } = {}) {
  const list = others.filter((k) => k !== key);
  return { key, others: list, lo: 0, hi: list.length, asked: 0, max };
}

/** Œuvre à comparer maintenant (sa clé), ou null : c'est fini. */
export function nextQuestion(st) {
  if (st.lo >= st.hi || st.asked >= st.max) return null;
  return st.others[Math.floor((st.lo + st.hi) / 2)];
}

/** Réponse : preferNew = l'œuvre qu'on place a été préférée à celle montrée. Renvoie le nouvel état. */
export function answer(st, preferNew) {
  const mid = Math.floor((st.lo + st.hi) / 2);
  return preferNew ? { ...st, hi: mid, asked: st.asked + 1 } : { ...st, lo: mid + 1, asked: st.asked + 1 };
}

/** Place finale (0 = tout en haut). Si les questions sont épuisées avant la fin, on prend le milieu de ce qui reste. */
export function finalIndex(st) {
  return st.lo >= st.hi ? st.lo : Math.floor((st.lo + st.hi) / 2);
}

/** Liste complète de la case après placement : `key` insérée à `index` dans `others`. */
export function placed(st, index = finalIndex(st)) {
  const list = st.others.filter((k) => k !== st.key);
  list.splice(Math.max(0, Math.min(index, list.length)), 0, st.key);
  return list;
}

/**
 * Nouveau classement après avoir rangé une case : la liste est écrite en entier (seulement les membres
 * actuels de la case), et les cases vides sont retirées. Ne modifie pas l'objet reçu.
 */
export function withBucket(classement, type, rating, keys) {
  const next = { ...classement };
  const id = bucketKey(type, rating);
  if (keys.length) next[id] = [...new Set(keys)]; else delete next[id];
  return next;
}

/** Retire une œuvre de toutes les cases (ex. note changée : elle sera reclassée dans sa nouvelle case). */
export function withoutWork(classement, key) {
  const next = {};
  for (const [id, list] of Object.entries(classement)) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((k) => k !== key);
    if (kept.length) next[id] = kept;
  }
  return next;
}

/**
 * Œuvres auxquelles comparer `key` (clés, préférée d'abord) : celles déjà classées de la case ;
 * si aucune ne l'est encore, toutes les autres (dans l'ordre par défaut). Ainsi, placer une œuvre
 * ne « classe » pas d'office les autres œuvres jamais comparées.
 */
export function refineCandidates(ordered, classement, type, rating, key) {
  const listed = new Set(classement[bucketKey(type, rating)] || []);
  const keys = ordered.map((e) => workKey(e.item)).filter((k) => k !== key);
  const ranked = keys.filter((k) => listed.has(k));
  return ranked.length ? ranked : keys;
}
