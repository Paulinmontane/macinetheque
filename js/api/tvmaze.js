// ============================================================================
//  Séries : API TVMaze (gratuite, sans clé, appelable depuis le navigateur).
//  Documentation : https://www.tvmaze.com/api
// ============================================================================
import { fetchJson, stripHtml, countryName } from '../utils.js';

const BASE = 'https://api.tvmaze.com';

/** Fait une demande à TVMaze ; « trop de demandes » (429, 20 par 10 s au plus) : on patiente puis on réessaie, comme TVMaze le conseille. */
export async function patient(fn, signal) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await fn(); } catch (error) {
      if (error?.status !== 429 || attempt >= 2 || signal?.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
}

// TVMaze donne les genres en anglais : on les traduit une fois pour toutes.
const GENRES_FR = {
  Action: 'Action', Adult: 'Adulte', Adventure: 'Aventure', Anime: 'Anime', Children: 'Jeunesse',
  Comedy: 'Comédie', Crime: 'Policier', DIY: 'Bricolage', Drama: 'Drame', Espionage: 'Espionnage',
  Family: 'Famille', Fantasy: 'Fantastique', Food: 'Cuisine', History: 'Histoire', Horror: 'Horreur',
  Legal: 'Judiciaire', Medical: 'Médical', Music: 'Musique', Mystery: 'Mystère', Nature: 'Nature',
  Romance: 'Romance', 'Science-Fiction': 'Science-fiction', Sports: 'Sport', Supernatural: 'Surnaturel',
  Thriller: 'Thriller', Travel: 'Voyage', War: 'Guerre', Western: 'Western',
};

/** Convertit une série TVMaze vers le format commun du site. */
export function mapShow(show, relevance = 0) {
  const country = show.network?.country || show.webChannel?.country || null;
  const summary = stripHtml(show.summary);
  return {
    source: 'tvmaze',
    source_id: String(show.id),
    type: 'serie',
    title: show.name || 'Sans titre',
    year: show.premiered ? Number(show.premiered.slice(0, 4)) : null,
    countries: country ? [countryName(country.code, country.name)] : [],
    genres: (show.genres || []).map((g) => GENRES_FR[g] || g),
    poster_url: show.image?.original || show.image?.medium || null,
    thumb_url: show.image?.medium || show.image?.original || null,
    summary_fr: null,
    summary_original: summary || null,
    summary_lang: summary ? 'en' : null, // les résumés TVMaze sont rédigés en anglais
    runtime: show.averageRuntime || show.runtime || null,
    // popularité (0-100) et pertinence, utilisées pour classer les suggestions
    // Popularité TVMaze (0-100) : elle favorise les séries récentes et reste
    // peu fiable. On la réduit ; quand Wikidata connaît la série, c'est son
    // nombre de pages Wikipédia qui sert de mesure (voir catalog.js).
    popularity: (show.weight || 0) * 0.4,
    // note moyenne des spectateurs de TVMaze (sur 10) et nature de l'émission
    audienceRating: show.rating?.average ?? null,
    showType: show.type || null,
    relevance,
  };
}

/** Recherche de séries par titre. */
export async function searchShows(query, signal) {
  const data = await fetchJson(`${BASE}/search/shows?q=${encodeURIComponent(query)}`, { signal });
  return (data || [])
    .filter((entry) => !(entry.show.genres || []).includes('Adult')) // pas de contenu pour adultes
    .map((entry) => mapShow(entry.show, entry.score || 0));
}

/** Retrouve l'identifiant TVMaze d'une série à partir de son identifiant IMDb (tt0903747…). */
export async function idFromImdb(imdbId, signal) {
  const show = await fetchJson(`${BASE}/lookup/shows?imdb=${encodeURIComponent(imdbId)}`, { signal });
  if (!show?.id) throw new Error('Série introuvable sur TVMaze');
  return String(show.id);
}

/** Identifiant TVMaze d'une série à partir d'un identifiant externe (`kind` : 'imdb' ou 'thetvdb'), ou null. */
export async function lookupShowId(kind, value, signal) {
  const show = await fetchJson(`${BASE}/lookup/shows?${kind}=${encodeURIComponent(value)}`, { signal });
  return show?.id ? String(show.id) : null;
}

/** Épisode TVMaze → format du site (l'identifiant TVMaze sert aux numérotations alternatives). */
function mapEpisode(ep, fallbackRuntime) {
  return {
    id: ep.id,
    number: ep.number,
    title: ep.name || `Épisode ${ep.number}`,
    airdate: ep.airdate || null,
    runtime: ep.runtime || fallbackRuntime || null,
    summary: stripHtml(ep.summary) || null,
  };
}

/**
 * Fiche complète d'une série : infos + saisons + épisodes (une seule requête),
 * dans la numérotation de la diffusion d'origine.
 *   seasons         : saisons qui ont des épisodes numérotés
 *   upcomingSeasons : saisons annoncées sans aucun épisode connu (« à venir »)
 *   specials        : épisodes spéciaux / OAV (sans numéro chez TVMaze) ; on les
 *                     range en « saison 0 », avec l'identifiant TVMaze comme numéro
 *                     (stable même si un nouveau spécial apparaît avant eux)
 */
export async function getShow(id, signal) {
  const show = await fetchJson(`${BASE}/shows/${encodeURIComponent(id)}?embed[]=seasons&embed[]=episodes`, { signal });
  const item = mapShow(show);
  const all = show._embedded?.episodes || [];

  // On garde à part les épisodes « normaux » (numérotés) et les spéciaux.
  const episodes = all.filter((ep) => ep.number != null && ep.season != null);
  const seasonsInfo = new Map((show._embedded?.seasons || []).map((s) => [s.number, s]));

  const bySeason = new Map();
  for (const ep of episodes) {
    if (!bySeason.has(ep.season)) bySeason.set(ep.season, []);
    bySeason.get(ep.season).push(mapEpisode(ep, item.runtime));
  }

  item.seasons = [...bySeason.keys()].sort((a, b) => a - b).map((number) => {
    const info = seasonsInfo.get(number);
    const list = bySeason.get(number).sort((a, b) => a.number - b.number);
    return {
      number,
      name: info?.name || null, // ex. « #1 - #8 » (One Piece), « Parte 1 & 2 »
      year: (info?.premiereDate || list[0]?.airdate || '').slice(0, 4) || null,
      episodes: list,
    };
  });
  item.upcomingSeasons = [...seasonsInfo.values()]
    .filter((s) => s.number != null && !bySeason.has(s.number) && s.number > Math.max(0, ...bySeason.keys()))
    .map((s) => ({ number: s.number, date: s.premiereDate || null, announced: s.episodeOrder || null }))
    .sort((a, b) => a.number - b.number);
  item.specials = all
    .filter((ep) => ep.number == null && ep.id)
    .sort((a, b) => String(a.airdate || '9999').localeCompare(String(b.airdate || '9999')) || a.id - b.id)
    .map((ep) => ({ ...mapEpisode(ep, null), number: ep.id, title: ep.name || 'Épisode spécial', special: true }));
  return item;
}

/**
 * Numérotations alternatives connues de TVMaze (ordre Netflix, DVD…) :
 * [{ id, label }]. Liste vide si la série n'en a pas.
 */
export async function alternateLists(id, signal) {
  const lists = await fetchJson(`${BASE}/shows/${encodeURIComponent(id)}/alternatelists`, { signal });
  return (lists || []).map((list) => {
    const channel = list.webChannel?.name || list.network?.name || null;
    const kind = list.dvd_release ? 'DVD' : list.verbatim_order ? 'ordre de diffusion' : null;
    return { id: list.id, label: [channel, kind].filter(Boolean).join(' · ') || 'Autre numérotation', streaming: !!list.webChannel || !!list.streaming_premiere };
  });
}

/**
 * Épisodes d'une numérotation alternative : [{ season, number, airdate, runtime, ids }]
 * où `ids` = identifiants TVMaze des épisodes d'origine qu'il couvre.
 */
export async function alternateEpisodes(listId, signal) {
  const rows = await fetchJson(`${BASE}/alternatelists/${encodeURIComponent(listId)}/alternateepisodes?embed=episodes`, { signal });
  return (rows || [])
    .filter((row) => row.season != null && row.number != null)
    .map((row) => ({
      season: row.season,
      number: row.number,
      airdate: row.airdate || null,
      runtime: row.runtime || null,
      ids: (row._embedded?.episodes || []).map((ep) => ep.id).filter(Boolean),
    }));
}

/** Recherche « une seule série » (la plus pertinente) : sert à relier un anime trouvé par Jikan. */
export async function singleSearch(query, signal) {
  try {
    return mapShow(await fetchJson(`${BASE}/singlesearch/shows?q=${encodeURIComponent(query)}`, { signal }));
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------
//  Suggestions (page « Pour toi »)
// ---------------------------------------------------------------------------

/** Fiche courte d'une série (sans les épisodes). */
export async function getShowLight(id, signal) {
  return mapShow(await fetchJson(`${BASE}/shows/${encodeURIComponent(id)}`, { signal }));
}

/** Acteurs principaux d'une série : [{ id: 'tm14245', name: 'Bryan Cranston' }]. */
export async function getCast(id, signal, max = 6) {
  const cast = await fetchJson(`${BASE}/shows/${encodeURIComponent(id)}/cast`, { signal });
  const seen = new Set();
  return (cast || [])
    .map((entry) => entry.person)
    .filter((person) => person?.id && !seen.has(person.id) && seen.add(person.id))
    .slice(0, max)
    .map((person) => ({ id: `tm${person.id}`, name: person.name, photo: person.image?.medium?.replace(/^http:/, 'https:') || null }));
}

/** Les autres séries d'un acteur (identifiant « tm14245 »), avec leur fiche courte. */
export async function castCredits(personId, signal) {
  const id = String(personId).replace(/^tm/, '');
  const credits = await fetchJson(`${BASE}/people/${encodeURIComponent(id)}/castcredits?embed=show`, { signal });
  return (credits || []).map((credit) => credit._embedded?.show).filter(Boolean).map((show) => mapShow(show));
}
