// ============================================================================
//  Recherche par titre chez TMDB : tolérance aux fautes de frappe et identité de
//  chaque résultat. Rien n'est appelé directement d'ici : l'appel à TMDB, la
//  correction d'orthographe et la mémoire sont donnés par js/moteur.js.
// ============================================================================
import { isAbort, normalize, typoClose } from '../utils.js';
import { genreNames, imageUrl } from '../api/tmdb.js';

const yearOf = (date) => { const year = Number(String(date || '').slice(0, 4)); return Number.isFinite(year) && year > 1800 ? year : null; };
const SEARCH_RESOLVE = 6; // résultats dont on retrouve l'identité (1 requête chacun)

/** Un résultat TMDB porte-t-il (à une faute de frappe près) le titre tapé ? Titre français, original ou autre. */
function resembles(typed, raw) {
  return [raw.title, raw.original_title, raw.name, raw.original_name].some((title) => title && typoClose(typed, title));
}

/**
 * Autres façons de chercher un titre mal écrit : le début d'un mot long (« things strang » trouve
 * « Stranger Things »), ou la saisie sans l'un de ses mots les plus courts (« breaking bd » → « breaking »). 6 au plus.
 */
export function typoVariants(typed) {
  const words = normalize(typed).split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const variants = [];
  const add = (list) => { const variant = list.join(' '); if (variant && variant !== words.join(' ') && !variants.includes(variant)) variants.push(variant); };
  const longest = words.map((word, index) => ({ word, index })).filter(({ word }) => word.length >= 4).sort((a, b) => b.word.length - a.word.length);
  for (const { word, index } of longest.slice(0, 2)) {
    const others = words.filter((_, i) => i !== index);
    for (const cut of [word.length - 1, word.length - 3]) if (cut >= 3) add([...others, word.slice(0, cut)]);
  }
  if (words.length >= 2) for (const { word, index } of [...words.map((word, index) => ({ word, index }))].sort((a, b) => a.word.length - b.word.length).slice(0, 2)) add(words.filter((_, i) => i !== index));
  return variants.slice(0, 6);
}

/** Identifiants externes d'une œuvre TMDB : { imdb_id, wikidata_id } (gardés 30 jours). */
async function externalIds(kind, id, { call, garder }) {
  return garder(`tmdb:ext:${kind}:${id}`, 30, async () => {
    const data = await call(`/${kind}/${encodeURIComponent(id)}/external_ids`, {});
    return { imdb_id: data.imdb_id || null, wikidata_id: data.wikidata_id || null };
  }).catch((error) => { if (isAbort(error)) throw error; return null; });
}

/**
 * Cherche films et séries par titre : renvoie des suggestions au format commun de la recherche,
 * sous l'identité déjà connue du site (film → identifiant Wikidata ; série → fiche TVMaze via IMDb).
 * Une œuvre dont on ne retrouve pas cette identité est ignorée.
 *   call(chemin, paramètres)  : appel à TMDB       orthographe(texte) : corrections proposées par Wikipédia
 *   garder(clé, jours, charger) : petite mémoire (navigateur ou serveur)
 */
export async function chercherTitres(query, { call, orthographe, garder }) {
  if (query.trim().length < 2) return [];
  const typed = query.trim();
  const found = await call('/search/multi', { query: typed, include_adult: 'false' });
  let results = found.results || [];
  // Faute de frappe : TMDB ne corrige pas (« inceptoin » → rien). Si aucun résultat ne ressemble à ce qui est tapé :
  //  1. on demande à Wikipédia l'orthographe corrigée (« Voulez-vous dire… ») et on relance avec elle ;
  //  2. on relance aussi avec le début des mots, ou sans l'un des mots (une faute dans un petit mot).
  // On ne garde que les résultats dont le titre ressemble à la saisie (ou à sa correction).
  if (!results.some((raw) => resembles(typed, raw))) {
    const search = (variant, wanted) => call('/search/multi', { query: variant, include_adult: 'false' })
      .then((data) => (data.results || []).filter((raw) => wanted.some((text) => resembles(text, raw))))
      .catch((error) => { if (isAbort(error)) throw error; return []; });
    const spelled = orthographe(typed)
      .then((texts) => Promise.all(texts.map((text) => search(text, [text, typed]))))
      .catch((error) => { if (isAbort(error)) throw error; return []; });
    const more = await Promise.all([spelled, ...typoVariants(typed).map((variant) => search(variant, [typed]))]);
    const known = new Set(results.map((raw) => `${raw.media_type}:${raw.id}`));
    for (const raw of more.flat(2)) if (!known.has(`${raw.media_type}:${raw.id}`)) { known.add(`${raw.media_type}:${raw.id}`); results.push(raw); }
  }
  const raws = results
    .filter((raw) => (raw.media_type === 'movie' || raw.media_type === 'tv') && (raw.title || raw.name))
    .filter((raw) => yearOf(raw.release_date || raw.first_air_date)) // sans date : fiche vide, ignorée
    .slice(0, SEARCH_RESOLVE);
  const items = await Promise.all(raws.map(async (raw) => {
    const film = raw.media_type === 'movie';
    const ids = await externalIds(raw.media_type, raw.id, { call, garder });
    let source; let sourceId;
    if (film && /^Q\d+$/.test(ids?.wikidata_id || '')) { source = 'wikidata'; sourceId = ids.wikidata_id; }
    else if (!film && /^tt\d+$/.test(ids?.imdb_id || '')) { source = 'tvmaze-imdb'; sourceId = ids.imdb_id; }
    else return null;
    const original = film ? raw.original_title : raw.original_name;
    const votes = raw.vote_count || 0;
    return {
      source, source_id: sourceId, type: film ? 'film' : 'serie',
      title: film ? raw.title : raw.name,
      year: yearOf(film ? raw.release_date : raw.first_air_date),
      countries: [], genres: genreNames(raw.genre_ids, film ? 'film' : 'serie'),
      poster_url: imageUrl(raw.poster_path, 'w342'), thumb_url: imageUrl(raw.poster_path, 'w154'),
      summary_fr: null, summary_original: null, summary_lang: null, runtime: null,
      description: null,
      fromTmdb: true,
      altTitles: original && original !== (film ? raw.title : raw.name) ? [original] : [],
      popularity: Math.min(100, 20 * Math.log10(votes + 1)), // 3 000 votes ≈ 70 : les films connus passent devant
      relevance: 0,
    };
  }));
  return items.filter(Boolean);
}
