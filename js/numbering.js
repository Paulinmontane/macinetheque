// ============================================================================
//  Numérotations d'une série : diffusion d'origine ou numérotation alternative
//  (ordre Netflix, DVD…), fournies par TVMaze.
//
//  Exemple réel : La Casa de Papel. TVMaze range la série comme la télévision
//  espagnole : sa « saison 1 » regroupe les Parties 1 et 2 de Netflix (15 longs
//  épisodes), et il n'y a pas de saison 2. Netflix compte 5 parties
//  (13 + 9 + 8 + 8 + 10 épisodes). TVMaze connaît cet ordre (« liste
//  alternative ») : chaque épisode alternatif dit quels épisodes d'origine il
//  couvre (identifiants TVMaze). Ce lien sert à :
//   - donner un titre, un résumé et une durée à chaque épisode alternatif ;
//   - convertir les notes déjà enregistrées quand on change de numérotation.
//  Fonctions « pures » (aucun accès au réseau ni à la page) : faciles à tester.
// ============================================================================
import { roundHalf } from './rating.js';


export const ORIGINAL = 'original';

/** Clé d'une numérotation alternative (« alt:17 ») et son identifiant TVMaze. */
export const altKey = (listId) => `alt:${listId}`;
export const altIdOf = (key) => (/^alt:(\d+)$/.exec(key || '') || [])[1] || null;

/** Ajoute à chaque épisode d'origine la liste des épisodes qu'il couvre (lui-même). */
export function withOwnIds(seasons) {
  return (seasons || []).map((season) => ({
    ...season,
    episodes: season.episodes.map((ep) => ({ ...ep, ids: ep.ids || (ep.id ? [ep.id] : []) })),
  }));
}

/**
 * Saisons dans une numérotation alternative.
 *   original : saisons d'origine (getShow)      alt : alternateEpisodes(...)
 * Titre : celui de l'épisode d'origine (« titre (1/2) » s'il est coupé en deux,
 * « titre A / titre B » s'il en regroupe plusieurs). Durée : la durée d'origine
 * répartie entre les épisodes alternatifs qui la partagent, pour que le temps
 * de visionnage total reste juste. Renvoie null si la liste est inutilisable.
 */
export function buildAlternate(original, alt) {
  if (!Array.isArray(alt) || !alt.length) return null;
  const byId = new Map();
  for (const season of original || []) for (const ep of season.episodes) if (ep.id) byId.set(ep.id, ep);
  // combien d'épisodes alternatifs se partagent chaque épisode d'origine
  const share = new Map();
  for (const row of alt) for (const id of row.ids) share.set(id, (share.get(id) || 0) + 1);

  const seasons = new Map();
  for (const row of [...alt].sort((a, b) => a.season - b.season || a.number - b.number)) {
    const parts = row.ids.map((id) => byId.get(id)).filter(Boolean);
    if (!parts.length) continue; // épisode inconnu de la liste d'origine : ignoré
    const split = parts.length === 1 && share.get(row.ids[0]) > 1;
    let title = parts.map((ep) => ep.title).join(' / ');
    if (split) {
      const siblings = alt.filter((other) => other.ids.includes(row.ids[0])).sort((a, b) => a.season - b.season || a.number - b.number);
      title = `${parts[0].title} (${siblings.indexOf(row) + 1}/${siblings.length})`;
    }
    const runtimes = row.ids.map((id) => (byId.get(id)?.runtime ? byId.get(id).runtime / (share.get(id) || 1) : null));
    const runtime = runtimes.every((r) => r != null) ? Math.round(runtimes.reduce((a, b) => a + b, 0)) : (row.runtime || null);
    if (!seasons.has(row.season)) seasons.set(row.season, []);
    seasons.get(row.season).push({
      id: null,
      ids: row.ids,
      number: row.number,
      title,
      airdate: row.airdate || parts[0].airdate || null,
      runtime,
      summary: parts[0].summary || null,
    });
  }
  if (!seasons.size) return null;
  return [...seasons.keys()].sort((a, b) => a - b).map((number) => {
    const episodes = seasons.get(number);
    return { number, name: null, year: (episodes[0].airdate || '').slice(0, 4) || null, episodes };
  });
}

/** Nombre de saisons et d'épisodes d'une numérotation (pour le libellé du sélecteur). */
export function describe(seasons) {
  const count = (seasons || []).reduce((sum, s) => sum + s.episodes.length, 0);
  return { seasons: (seasons || []).length, episodes: count };
}

/**
 * Numérotation à utiliser pour une série.
 *   saved    : copie enregistrée (ou null)       options : [{ key, streaming }]
 *   hasRows  : des saisons / épisodes sont déjà notés ou vus
 *   canStore : la base sait retenir le choix (migration V5)
 * Règle : le choix enregistré s'il existe ; sinon, sans aucune note de saison ni
 * d'épisode, la numérotation de la plateforme (Netflix…) ; sinon celle d'origine
 * (les notes déjà enregistrées l'utilisent).
 */
export function chooseNumbering({ saved = null, options = [], hasRows = false, canStore = false }) {
  const stored = saved?.numbering;
  if (stored && (stored === ORIGINAL || options.some((o) => o.key === stored))) return stored;
  if (!canStore || hasRows) return ORIGINAL;
  return options.find((o) => o.streaming)?.key || ORIGINAL;
}

/**
 * Convertit les notes de saisons et d'épisodes d'une numérotation à l'autre.
 *   rows : lignes de la table ratings de la série (les lignes sans saison sont ignorées)
 *   from, to : saisons des deux numérotations (épisodes avec `ids`)
 * Règles :
 *   - un épisode d'arrivée est « vu » si tous les morceaux d'origine qu'il couvre
 *     sont vus (un épisode d'origine est vu si TOUS les épisodes de départ qui le
 *     couvrent sont vus — directement ou par leur saison marquée vue) ;
 *   - date = la plus récente ; note = moyenne arrondie des notes de départ ;
 *     commentaires recopiés (sans doublon) ;
 *   - note de saison : recopiée sur chaque saison d'arrivée entièrement couverte
 *     par une seule saison de départ notée (moyenne s'il y en a plusieurs) ;
 *   - épisodes spéciaux (saison 0) : recopiés tels quels.
 *   - ligne sans équivalent (épisode absent de la numérotation d'arrivée, ajouté à la main…) : gardée telle quelle
 *     si sa place est libre (elle reviendra à sa place en changeant à nouveau), sinon signalée dans `lost`.
 * Renvoie { rows: [{ season, episode, rating, comment, watched_on, runtime }], kept: […], lost: […] }.
 *   options.halves  : les notes moyennes peuvent être des demi-étoiles (state.v7)
 *   options.customs : épisodes ajoutés à la main (items.custom_episodes)
 */
export function convertAll(rows, from, to, { halves = false, customs = null } = {}) {
  const out = [];
  const used = new Set(); // lignes de départ retrouvées dans l'arrivée
  // moyenne des notes fusionnées : au demi-point si les demi-étoiles existent (migration V7), sinon à l'entier
  const averaged = (notes) => (notes.length ? (halves ? roundHalf : Math.round)(notes.reduce((a, b) => a + b, 0) / notes.length) : null);
  const seasonRows = new Map(rows.filter((r) => r.season != null && r.season !== 0 && r.episode == null).map((r) => [r.season, r]));
  const epRows = new Map(rows.filter((r) => r.season != null && r.season !== 0 && r.episode != null).map((r) => [`${r.season}:${r.episode}`, r]));

  // Pour chaque morceau d'origine : les épisodes de départ qui le couvrent.
  const coverers = new Map(); // id d'origine → [{ season, ep }]
  for (const season of from) {
    for (const ep of season.episodes) {
      for (const id of ep.ids || []) {
        if (!coverers.has(id)) coverers.set(id, []);
        coverers.get(id).push({ season: season.number, ep });
      }
    }
  }
  // Ligne « vue » d'un épisode de départ : la sienne, sinon celle de sa saison.
  const seenRow = ({ season, ep }) => epRows.get(`${season}:${ep.number}`) || seasonRows.get(season) || null;
  const ownRow = ({ season, ep }) => epRows.get(`${season}:${ep.number}`) || null;

  for (const season of to) {
    for (const ep of season.episodes) {
      const sources = (ep.ids || []).flatMap((id) => coverers.get(id) || []);
      if (!sources.length || !(ep.ids || []).every((id) => (coverers.get(id) || []).every((c) => seenRow(c)))) continue;
      const own = [...new Set(sources.map(ownRow).filter(Boolean))];
      for (const r of sources.map(seenRow)) if (r.episode != null || (r.rating == null && !r.comment)) used.add(r);
      const dates = sources.map(seenRow).map((r) => r.watched_on || null);
      const notes = own.map((r) => r.rating).filter((n) => n != null);
      const comments = [...new Set(own.map((r) => r.comment).filter(Boolean))];
      out.push({
        season: season.number,
        episode: ep.number,
        rating: averaged(notes),
        comment: comments.length ? comments.join('\n\n').slice(0, 5000) : null,
        // une date inconnue sur un des morceaux → date inconnue (comme les stats)
        watched_on: dates.includes(null) ? null : dates.sort().at(-1),
        runtime: ep.runtime ?? null,
      });
    }
    // note / commentaire de saison
    const ids = new Set(season.episodes.flatMap((ep) => ep.ids || []));
    const parents = [...new Set([...ids].flatMap((id) => (coverers.get(id) || []).map((c) => c.season)))];
    const parentRows = parents.map((n) => seasonRows.get(n)).filter(Boolean);
    if (parentRows.length && parentRows.length === parents.length) {
      for (const r of parentRows) used.add(r);
      const notes = parentRows.map((r) => r.rating).filter((n) => n != null);
      const dates = parentRows.map((r) => r.watched_on).filter(Boolean).sort();
      const comments = [...new Set(parentRows.map((r) => r.comment).filter(Boolean))];
      out.push({
        season: season.number,
        episode: null,
        rating: averaged(notes),
        comment: comments.length ? comments.join('\n\n').slice(0, 5000) : null,
        watched_on: dates.length === parentRows.length ? dates.at(-1) : null,
        runtime: null,
      });
    }
  }
  // spéciaux : inchangés
  const asIs = (r) => ({ season: r.season, episode: r.episode ?? null, rating: r.rating ?? null, comment: r.comment ?? null, watched_on: r.watched_on ?? null, runtime: r.runtime ?? null });
  for (const r of rows) if (r.season === 0) out.push(asIs(r));
  // sans équivalent : gardées si leur place est libre
  const kept = [];
  const lost = [];
  for (const r of rows) {
    if (r.season == null || r.season === 0 || used.has(r)) continue;
    const known = (list) => { const season = list.find((s) => s.number === r.season); return r.episode == null ? !!season : !!season?.episodes.some((ep) => ep.number === r.episode); };
    // un numéro inconnu du départ est une ligne gardée lors d'un changement précédent : elle retrouve sa place d'avant
    const back = !known(from) && !(customs || []).some((c) => c.season === r.season && c.number === r.episode);
    const free = (back || !known(to)) && !out.some((o) => o.season === r.season && o.episode === (r.episode ?? null));
    if (free) { kept.push(r); out.push(asIs(r)); } else lost.push(r);
  }
  return { rows: out, kept, lost };
}

/** Seulement les lignes converties (voir convertAll). */
export const convertRows = (rows, from, to, options) => convertAll(rows, from, to, options).rows;

/**
 * Ajoute les épisodes saisis à la main (items.custom_episodes) qui manquent
 * à la source. Un épisode que la source connaît désormais (même saison, même
 * numéro) l'emporte. Renvoie { seasons, custom } (custom = ajouts encore utiles).
 */
export function mergeCustom(seasons, customs) {
  const list = Array.isArray(customs) ? customs.filter((c) => Number.isInteger(c?.season) && c.season > 0 && Number.isInteger(c?.number) && c.number > 0) : [];
  if (!list.length) return { seasons, custom: [] };
  const result = new Map((seasons || []).map((s) => [s.number, { ...s, episodes: [...s.episodes] }]));
  const kept = [];
  for (const c of list) {
    const season = result.get(c.season);
    if (season?.episodes.some((ep) => ep.number === c.number)) continue; // la source l'a ajouté
    kept.push(c);
    const ep = { id: null, ids: [], number: c.number, title: c.title || `Épisode ${c.number}`, airdate: null, runtime: c.runtime || null, summary: null, custom: true };
    if (season) season.episodes.push(ep);
    else result.set(c.season, { number: c.season, name: null, year: null, episodes: [ep], custom: true });
  }
  const merged = [...result.values()].sort((a, b) => a.number - b.number);
  for (const s of merged) s.episodes.sort((a, b) => a.number - b.number);
  return { seasons: merged, custom: kept };
}

/**
 * Trous d'une série : saisons absentes entre deux saisons connues, numéros
 * d'épisodes manquants, et comparaison avec le nombre officiel (Wikidata) s'il
 * est connu. Renvoie une liste de phrases (vide = rien à signaler).
 *   seasons  : [{ number, episodes: [{ number }] }] (ou format seasons_meta)
 *   official : { seasons, episodes } (facultatif)
 *   yearly   : saisons numérotées par année (One Piece) : pas de « saison absente »
 */
export function findGaps(seasons, official = null) {
  const list = (seasons || []).filter((s) => s.number > 0).sort((a, b) => a.number - b.number);
  const problems = [];
  if (!list.length) return ['Aucun épisode connu'];
  const yearly = list[0].number >= 1900;
  if (!yearly) {
    for (let n = 1; n < list.at(-1).number; n += 1) {
      if (!list.some((s) => s.number === n)) problems.push(`Saison ${n} absente`);
    }
  }
  for (const season of list) {
    const numbers = season.episodes.map((ep) => ep.number).sort((a, b) => a - b);
    if (yearly) continue; // numéros qui repartent chaque année : contrôlé par le total
    const missing = [];
    for (let n = 1; n < (numbers.at(-1) || 0); n += 1) if (!numbers.includes(n)) missing.push(n);
    if (missing.length) problems.push(`Saison ${season.number} : épisode${missing.length > 1 ? 's' : ''} ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''} manquant${missing.length > 1 ? 's' : ''}`);
  }
  if (official) {
    const total = list.reduce((sum, s) => sum + s.episodes.length, 0);
    if (!yearly && official.seasons && list.length < official.seasons) problems.push(`${list.length} saison${list.length > 1 ? 's' : ''} sur ${official.seasons} annoncées`);
    if (official.episodes && total < official.episodes * 0.95) problems.push(`${total} épisodes sur ${official.episodes} annoncés`);
  }
  return problems;
}

/** seasons_meta ({"1": [[1, 58], …]}) → [{ number, episodes: [{ number }] }] (pour findGaps). */
export function seasonsFromMeta(meta) {
  if (!meta || typeof meta !== 'object') return [];
  return Object.entries(meta).map(([number, list]) => ({
    number: Number(number),
    episodes: (Array.isArray(list) ? list : []).map(([episode]) => ({ number: Number(episode) })),
  }));
}
