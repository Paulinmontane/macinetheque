// ============================================================================
//  Personnes (acteurs, actrices, réalisateurs) : Wikidata + TVMaze.
//
//   - searchPeople : proposer des personnes dans la barre de recherche ;
//   - getPerson    : fiche d'une personne (nom, photo, bio, identifiants Wikipédia) ;
//   - getFilmography : toutes ses œuvres (films et séries).
//
//  Identifiants de personne : « Q36658 » (Wikidata) ou « tm14245 » (TVMaze).
//  Si une source est en panne, l'appelant reçoit une erreur et affiche un
//  message : rien ne casse ailleurs sur le site.
// ============================================================================
import { fetchJson, normalize, remembered, keepRead, keepWrite, isAbort } from '../utils.js';
import { sparql, qidOf, LABELS, FILM_TYPES, SERIE_TYPES } from './wikidata.js';
import * as tvmaze from './tvmaze.js';

// Métiers Wikidata : acteur, actrice de cinéma / de télévision…, et réalisateur.
const ACTOR_JOBS = 'wd:Q33999 wd:Q10800557 wd:Q10798782';
const DIRECTOR_JOB = 'wd:Q2526255';

/** Lien d'une photo Wikimedia Commons (vignette de 240 px de large). */
function commonsThumb(url) {
  if (!url) return null;
  const file = decodeURIComponent(String(url).split('/Special:FilePath/').pop());
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=240`;
}

/** Nettoie un texte avant de l'insérer entre guillemets dans une requête. */
const quote = (text) => String(text).replace(/[\\"\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// ---------------------------------------------------------------------------
//  Recherche (autocomplétion)
// ---------------------------------------------------------------------------
const searchCache = new Map();
const MIN_FAME = 5; // pages Wikipédia minimum : écarte les homonymes inconnus

/**
 * « Acteur » ou « Réalisateur » ? La description de Wikidata (« cinéaste
 * anglais », « acteur et réalisateur américain ») dit comment on le connaît ;
 * à défaut, ses métiers déclarés.
 */
function kindOf(description, isActor, isDirector) {
  const text = String(description || '').toLowerCase();
  const actor = text.search(/acteur|actrice|comédien/);
  const director = text.search(/réalisat|cinéaste/);
  if (actor >= 0 && (director < 0 || actor < director)) return 'acteur';
  if (director >= 0) return 'realisateur';
  return isActor || !isDirector ? 'acteur' : 'realisateur';
}

/**
 * Le nom correspond-il bien à ce qui est tapé ? Chaque mot tapé doit être le
 * début d'un mot du nom (« tom han » → « Tom Hanks »).
 */
export function nameMatches(name, query) {
  const words = normalize(name).split(/[\s-]+/);
  const typed = normalize(query).split(/[\s-]+/).filter(Boolean);
  return typed.length > 0 && typed.every((t) => words.some((w) => w.startsWith(t)));
}

/**
 * Cherche des personnes (acteurs ou réalisateurs) par leur nom.
 * Renvoie au plus `max` personnes, les plus connues d'abord :
 * [{ type: 'personne', source: 'personne', source_id: 'Q2263', title: 'Tom Hanks', kind: 'acteur', … }]
 */
export async function searchPeople(query, signal, max = 2) {
  const text = String(query || '').trim();
  if (text.length < 3) return [];
  const key = normalize(text);
  if (!searchCache.has(key)) {
    const request = withRetry(() => sparql(`SELECT ?item ?itemLabel ?itemDescription (MAX(?sl) AS ?links) (SAMPLE(?img) AS ?photo)
        (MAX(?act0) AS ?act) (MAX(?dir0) AS ?dir) WHERE {
      hint:Query hint:optimizer "None".
      { SELECT ?item (MIN(?n0) AS ?n) WHERE {
          SERVICE wikibase:mwapi {
            bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
              mwapi:search "${quote(text)}"; mwapi:language "fr"; mwapi:limit 40 .
            ?item wikibase:apiOutputItem mwapi:item. ?n0 wikibase:apiOrdinal true.
          }
          FILTER EXISTS { ?item wdt:P31 wd:Q5; wdt:P106 ?job. VALUES ?job { ${ACTOR_JOBS} ${DIRECTOR_JOB} } }
        } GROUP BY ?item ORDER BY ?n LIMIT 12 }
      OPTIONAL { ?item wdt:P106 ?a. VALUES ?a { ${ACTOR_JOBS} } BIND(1 AS ?act0) }
      OPTIONAL { ?item wdt:P106 ?d. VALUES ?d { ${DIRECTOR_JOB} } BIND(1 AS ?dir0) }
      OPTIONAL { ?item wdt:P18 ?img }
      OPTIONAL { ?item wikibase:sitelinks ?sl }
      ${LABELS}
    } GROUP BY ?item ?itemLabel ?itemDescription ?n`, signal, 12000)).then((rows) => rows
      .filter((row) => row.itemLabel && !/^Q\d+$/.test(row.itemLabel))
      .map((row) => ({
        type: 'personne',
        source: 'personne',
        source_id: qidOf(row.item),
        title: row.itemLabel,
        kind: kindOf(row.itemDescription, row.act, row.dir),
        description: row.itemDescription || null,
        thumb_url: commonsThumb(row.photo),
        popularity: Number(row.links) || 0,
      })));
    searchCache.set(key, request);
    request.catch(() => searchCache.delete(key)); // une panne ne reste pas en mémoire
  }
  const list = await searchCache.get(key);
  if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
  return list
    .filter((person) => person.popularity >= MIN_FAME && nameMatches(person.title, text))
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, max);
}

// ---------------------------------------------------------------------------
//  Fiche d'une personne
// ---------------------------------------------------------------------------

/**
 * Infos d'une personne : { id, name, photo, description, wiki: { fr, en }, kinds, birthday, country }.
 * Pour un identifiant TVMaze (« tm123 »), on retrouve en plus la fiche Wikidata
 * de même nom (si elle est sûre) pour avoir une biographie.
 */
export async function getPerson(id, signal) {
  // fiche gardée une semaine dans le navigateur (la page s'ouvre tout de suite la fois suivante)
  return remembered(`personne:${id}`, 7, () => loadPerson(id, signal));
}

async function loadPerson(id, signal) {
  if (/^tm\d+$/.test(id)) {
    const data = await fetchJson(`https://api.tvmaze.com/people/${id.slice(2)}`, { signal });
    const person = {
      id,
      name: data.name,
      photo: data.image?.medium?.replace(/^http:/, 'https:') || null,
      description: [data.birthday ? `né${data.gender === 'Female' ? 'e' : ''} en ${data.birthday.slice(0, 4)}` : null, data.country?.name].filter(Boolean).join(' · ') || null,
      wiki: { fr: null, en: null },
      kinds: ['acteur'],
      wikidataId: null,
    };
    // biographie : même nom sur Wikidata ? (facultatif, jamais bloquant)
    try {
      const found = (await searchPeople(data.name, signal, 5)).find((p) => normalize(p.title) === normalize(data.name));
      if (found) {
        const wd = await getPerson(found.source_id, signal);
        person.wiki = wd.wiki;
        person.wikidataId = found.source_id;
        if (!person.photo) person.photo = wd.photo;
      }
    } catch (error) { if (error?.name === 'AbortError') throw error; }
    return person;
  }
  if (!/^Q\d+$/.test(id)) throw new Error('Personne inconnue');
  const rows = await sparql(`SELECT ?itemLabel ?itemDescription (SAMPLE(?img) AS ?photo) (SAMPLE(?frName) AS ?fr) (SAMPLE(?enName) AS ?en)
      (MAX(?act0) AS ?act) (MAX(?dir0) AS ?dir) WHERE {
    BIND(wd:${id} AS ?item)
    OPTIONAL { ?item wdt:P18 ?img }
    OPTIONAL { ?item wdt:P106 ?a. VALUES ?a { ${ACTOR_JOBS} } BIND(1 AS ?act0) }
    OPTIONAL { ?item wdt:P106 ?d. VALUES ?d { ${DIRECTOR_JOB} } BIND(1 AS ?dir0) }
    OPTIONAL { ?frPage schema:about ?item; schema:isPartOf <https://fr.wikipedia.org/>; schema:name ?frName }
    OPTIONAL { ?enPage schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?enName }
    ${LABELS}
  } GROUP BY ?itemLabel ?itemDescription`, signal);
  const row = rows[0];
  if (!row || !row.itemLabel || /^Q\d+$/.test(row.itemLabel)) throw new Error('Personne introuvable');
  return {
    id,
    name: row.itemLabel,
    photo: commonsThumb(row.photo),
    description: row.itemDescription || null,
    wiki: { fr: row.fr || null, en: row.en || null },
    kinds: [row.act ? 'acteur' : null, row.dir ? 'realisateur' : null].filter(Boolean),
    wikidataId: id,
  };
}

// ---------------------------------------------------------------------------
//  Filmographie
// ---------------------------------------------------------------------------

/** Réessaie une fois après une courte pause (Wikidata est parfois surchargé). */
async function withRetry(task) {
  try { return await task(); } catch (error) {
    if (error?.name === 'AbortError') throw error;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return task();
  }
}

/**
 * Toutes les œuvres d'une personne :
 * [{ source, source_id, type: 'film' | 'serie', title, year, roles: ['acteur', 'realisateur'],
 *    thumb_url?, poster_url? }]
 * Wikidata : P161 (distribution) = acteur, P57 (réalisateur) = réalisateur.
 * TVMaze (« tm… ») : séries où la personne joue (castcredits).
 */
export async function getFilmography(id, signal) {
  // filmographie complète gardée 3 jours dans le navigateur ; une filmographie
  // incomplète (une requête a échoué) n'est pas gardée, pour réessayer la prochaine fois
  const key = `filmographie:${id}`;
  const kept = keepRead(key);
  if (kept && Date.now() - kept.at < 3 * 86400000) return kept.value;
  try {
    const works = await loadFilmography(id, signal);
    if (!works.partial) keepWrite(key, works);
    return works;
  } catch (error) {
    if (kept && !isAbort(error)) return kept.value; // source en panne : l'ancienne version sert
    throw error;
  }
}

async function loadFilmography(id, signal) {
  if (/^tm\d+$/.test(id)) {
    const shows = await tvmaze.castCredits(id, signal);
    const seen = new Set();
    return shows.filter((show) => !seen.has(show.source_id) && seen.add(show.source_id))
      .map((show) => ({ ...show, roles: ['acteur'] }));
  }
  if (!/^Q\d+$/.test(id)) return [];
  // Deux requêtes simples, plus rapides qu'une seule avec UNION : distribution (P161) et réalisation (P57).
  const worksOf = (property, role) => withRetry(() => sparql(`SELECT ?work ?workLabel (MIN(?date) AS ?d)
      (SAMPLE(?kind0) AS ?kind) (SAMPLE(?tvmaze0) AS ?tvmaze) (SAMPLE(?imdb0) AS ?imdb) WHERE {
    ?work wdt:${property} wd:${id}. ?work wdt:P31 ?type. VALUES ?type { ${FILM_TYPES} ${SERIE_TYPES} }
    OPTIONAL { ?work wdt:P31 ?serieType. VALUES ?serieType { ${SERIE_TYPES} } BIND("serie" AS ?kind0) }
    OPTIONAL { ?work wdt:P8600 ?tvmaze0 }
    OPTIONAL { ?work wdt:P345 ?imdb0 }
    OPTIONAL { ?work wdt:P577|wdt:P580 ?date }
    ${LABELS}
  } GROUP BY ?work ?workLabel`, signal, 25000)).then((found) => found.map((row) => ({ ...row, role })));
  // l'une des deux peut échouer : on garde l'autre ; si les deux échouent, l'appelant voit l'erreur
  const settled = await Promise.allSettled([worksOf('P161', 'acteur'), worksOf('P57', 'realisateur')]);
  if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
  if (settled.every((r) => r.status === 'rejected')) throw settled[0].reason;
  const rows = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const incomplete = settled.some((r) => r.status === 'rejected'); // une des deux requêtes a échoué

  const works = new Map();
  for (const row of rows) {
    if (!row.workLabel || /^Q\d+$/.test(row.workLabel)) continue;
    const qid = qidOf(row.work);
    const isSerie = row.kind === 'serie';
    let source = 'wikidata';
    let sourceId = qid;
    if (isSerie) {
      if (/^\d+$/.test(row.tvmaze || '')) { source = 'tvmaze'; sourceId = row.tvmaze; }
      else if (/^tt\d+$/.test(row.imdb || '')) { source = 'tvmaze-imdb'; sourceId = row.imdb; }
      else continue; // série inconnue de TVMaze : pas de fiche possible
    }
    const year = row.d ? Number(row.d.slice(0, 4)) : null;
    const roles = [row.role];
    const key = `${source}:${sourceId}`;
    if (works.has(key)) { // la même œuvre vue deux fois (acteur + réalisateur) : on fusionne
      const same = works.get(key);
      same.roles = [...new Set([...same.roles, ...roles])];
      continue;
    }
    works.set(key, {
      source, source_id: sourceId, type: isSerie ? 'serie' : 'film', title: row.workLabel,
      year: Number.isFinite(year) ? year : null, roles, poster_url: null, thumb_url: null,
    });
  }
  const result = [...works.values()];
  result.partial = incomplete; // l'appelant peut prévenir « filmographie incomplète »
  return result;
}
