// ============================================================================
//  Reconnaître qu'une œuvre est « la même » (calculs purs, aucun accès réseau).
//
//  Une même œuvre peut être enregistrée de plusieurs façons : un film trouvé
//  par iTunes (« itunes:123 ») et le même film trouvé par Wikidata (« wikidata:Q42 »),
//  une série TVMaze, un anime Jikan… On les rapproche, du plus sûr au moins sûr :
//    1. un identifiant commun (même source et même numéro, même identifiant
//       Wikidata, même identifiant MyAnimeList) ;
//    2. à défaut, et seulement entre deux sources différentes : même type,
//       même titre (sans accents ni majuscules) ET MÊME ANNÉE.
//  Deux films de même titre mais d'années différentes (remakes : « Dune »
//  1984 / 2021) ne sont donc JAMAIS confondus, ni deux identifiants Wikidata
//  différents. En cas de doute, on ne fusionne pas : mieux vaut un doublon
//  visible qu'une note posée sur la mauvaise œuvre.
// ============================================================================

/** « Le Parrain ! » → « parrain » : titre réduit à l'essentiel pour comparer. */
export function titleKey(title) {
  return String(title ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/[’`']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^(the|le|la|les|l|un|une|a|an) /, '');
}

/** Identifiant Wikidata d'une œuvre (sa source, ou celui retenu en complément). */
export const qidOf = (item) => item?.wikidata_id || item?.wikidataId || (item?.source === 'wikidata' ? String(item.source_id) : null) || null;

/** Tous les identifiants sûrs d'une œuvre : « tvmaze:82 », « wikidata:Q42 », « jikan:5114 »… */
export function identityKeys(item) {
  const keys = new Set();
  if (item?.source && item.source_id != null) keys.add(`${item.source}:${item.source_id}`);
  const qid = qidOf(item);
  if (qid) keys.add(`wikidata:${qid}`);
  const mal = item?.mal_id || (item?.source === 'jikan' ? item.source_id : null);
  if (mal) keys.add(`jikan:${mal}`);
  return [...keys];
}

/** Deux fiches désignent-elles la même œuvre ? (règles ci-dessus) */
export function sameWork(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  const keys = new Set(identityKeys(a));
  if (identityKeys(b).some((key) => keys.has(key))) return true;
  const qa = qidOf(a);
  const qb = qidOf(b);
  if (qa && qb && qa !== qb) return false; // deux identifiants Wikidata différents : deux œuvres
  if (a.source === b.source) return false; // même catalogue, numéros différents : deux œuvres
  const year = Number(a.year);
  return !!(year && year === Number(b.year) && titleKey(a.title) && titleKey(a.title) === titleKey(b.title));
}

/**
 * Index pour retrouver vite une œuvre parmi des milliers.
 *   const index = makeIndex(items);   index.find(œuvre) → l'œuvre déjà connue, ou null
 *   index.add(œuvre) l'ajoute (pour un import qui crée des œuvres au fil de l'eau)
 */
export function makeIndex(items = []) {
  const byKey = new Map(); // « tvmaze:82 » → œuvre
  const byTitle = new Map(); // « film|titre|année » → [œuvres]
  const titleSlot = (item) => `${item.type}|${titleKey(item.title)}|${Number(item.year) || ''}`;
  const index = {
    add(item) {
      for (const key of identityKeys(item)) if (!byKey.has(key)) byKey.set(key, item);
      if (Number(item.year) && titleKey(item.title)) {
        const slot = titleSlot(item);
        if (!byTitle.has(slot)) byTitle.set(slot, []);
        byTitle.get(slot).push(item);
      }
      return item;
    },
    find(data) {
      for (const key of identityKeys(data)) {
        const hit = byKey.get(key);
        if (hit && hit.type === data.type) return hit;
      }
      if (Number(data.year) && titleKey(data.title)) {
        return (byTitle.get(titleSlot(data)) || []).find((item) => sameWork(item, data)) || null;
      }
      return null;
    },
  };
  for (const item of items) index.add(item);
  return index;
}
