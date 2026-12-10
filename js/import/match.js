// ============================================================================
//  Import d'historique — retrouver chaque titre dans le catalogue du site.
//  Séries : TVMaze d'abord (rapide), puis Wikidata (titres français,
//  « La casa de papel » → Money Heist). Films : Wikidata (titres français,
//  anglais et originaux). Comparaison approximative (accents, majuscules,
//  ponctuation, petites fautes). Un titre avec « : » sans saison (« Mission:
//  Impossible » ou « Série: épisode ») est cherché comme film ET comme série.
//  Les réponses sont gardées sur l'appareil : relancer un import est rapide.
// ============================================================================
import * as tvmaze from '../api/tvmaze.js';
import * as wikidata from '../api/wikidata.js';
import { remember } from '../catalog.js';
import { isAbort } from '../utils.js';
import { titleKey, similarity } from './parse.js';

const memory = new Map();
const STORE = 'macinetheque:import-matches';
const persisted = (() => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } })();
function persist(key, ranked) {
  persisted[key] = ranked.map((c) => ({ score: c.score, item: c.item })).slice(0, 3);
  const keys = Object.keys(persisted);
  if (keys.length > 3000) delete persisted[keys[0]]; // taille bornée
  try { localStorage.setItem(STORE, JSON.stringify(persisted)); } catch { /* mémoire pleine : sans gravité */ }
}

/** Note de ressemblance entre le titre importé et une œuvre du catalogue (0 à ~160). */
export function score(candidate, work, wanted = work.title) {
  const titles = [candidate.title, ...(candidate.altTitles || [])];
  const strip = (t) => titleKey(t).replace(/^(the|le|la|les|l|a|an|un|une) /, '');
  let s = 0;
  if (titles.some((t) => titleKey(t) === titleKey(wanted))) s += 100;
  else if (titles.some((t) => strip(t) === strip(wanted))) s += 92;
  else {
    const sim = Math.max(...titles.map((t) => similarity(t, wanted)));
    if (sim >= 0.9) s += 85; // petite faute, ponctuation différente
    else if (sim >= 0.75) s += 55;
    else if (titles.some((t) => titleKey(t).startsWith(`${titleKey(wanted)} `) || titleKey(wanted).startsWith(`${titleKey(t)} `))) s += 35;
  }
  if (candidate.type === work.kind) s += 25;
  s += Math.min(candidate.popularity || 0, 100) * 0.3;
  if (work.first && candidate.year && candidate.year > Number(work.first.slice(0, 4))) s -= 60; // sorti après avoir été vu : impossible
  return s;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * (après la V6) File d'attente : au plus `max` demandes à la fois vers une source.
 * Une place libérée passe directement à la demande suivante (jamais plus de `max`).
 */
function limiter(max) {
  let active = 0;
  const waiting = [];
  const release = () => { const next = waiting.shift(); if (next) next(); else active -= 1; };
  return async (fn) => {
    if (active < max) active += 1;
    else await new Promise((resolve) => waiting.push(resolve));
    try { return await fn(); } finally { release(); }
  };
}
// L'import cherche 5 œuvres à la fois, mais jamais plus de 2 demandes à TVMaze (sa recherche
// n'est pas en cache : 20 demandes par 10 s au plus) ni plus de 4 à Wikidata (5 au plus par adresse).
const tvmazeTurn = limiter(2);
const wikidataTurn = limiter(4);
const WORKERS = 5;
/** Demande à TVMaze ; « trop de demandes » (429) : on patiente puis on réessaie (conseil de TVMaze). */
async function askTvmaze(fn, signal) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await tvmazeTurn(fn); } catch (error) {
      if (error?.status === 429 && attempt < 2 && !signal?.aborted) { await wait(1500 * (attempt + 1)); continue; }
      throw error;
    }
  }
}
const exact = (c, work) => [c.item.title, ...(c.item.altTitles || [])].some((t) => titleKey(t) === titleKey(work.title)) && c.item.type === work.kind;

/**
 * Plusieurs œuvres portent exactement ce titre (« Roma » 1972 / 2018, « Dune »,
 * « One Piece ») : on départage.
 *   Séries : les titres d'épisodes du fichier sont comparés à ceux de chaque version.
 *   Films  : sur une plateforme, la version la plus récente sortie avant le visionnage,
 *            sauf si une version plus ancienne est beaucoup plus connue (« Psychose » 1960).
 * Renvoie l'œuvre choisie (ou null si rien ne permet de trancher).
 */
async function decide(work, ranked, signal) {
  const twins = ranked.filter((c) => exact(c, work)).slice(0, 3);
  if (twins.length < 2) return null;
  if (work.kind === 'serie') {
    const titles = new Set(work.episodes.map((e) => titleKey(e.title || '')).filter(Boolean));
    if (!titles.size) return null;
    let best = null;
    for (const c of twins) {
      if (c.item.source !== 'tvmaze') continue;
      const show = await askTvmaze(() => tvmaze.getShow(c.item.source_id, signal), signal).catch(() => null); // (titres : la numérotation n'importe pas ici)
      const hits = (show?.seasons || []).flatMap((s) => s.episodes).filter((e) => titles.has(titleKey(e.title))).length;
      if (hits && (!best || hits > best.hits)) best = { item: c.item, hits };
    }
    return best && best.hits >= Math.max(1, titles.size * 0.3) ? best.item : null;
  }
  const watched = work.first ? Number(work.first.slice(0, 4)) : 9999;
  const dated = twins.filter((c) => c.item.year && c.item.year <= watched).sort((a, b) => b.item.year - a.item.year);
  if (!dated.length) return null;
  let pick = dated[0];
  for (const older of dated.slice(1)) if ((older.item.popularity || 0) > 3 * Math.max(1, pick.item.popularity || 0)) pick = older;
  return pick.item;
}

/** Propositions du catalogue pour un texte (recherche manuelle comprise). */
export async function lookup(title, kind, signal) {
  let failed = false;
  const ask = (fn) => fn().catch((error) => { if (isAbort(error)) throw error; failed = true; return []; });
  let list = [];
  if (kind !== 'film') {
    list = await ask(() => askTvmaze(() => tvmaze.searchShows(title, signal), signal));
    if (!list.some((c) => titleKey(c.title) === titleKey(title))) list = list.concat(await ask(() => wikidataTurn(() => wikidata.searchTitles(title, signal))));
  } else {
    list = await ask(() => wikidataTurn(() => wikidata.searchTitles(title, signal)));
  }
  return { list, failed };
}

async function candidatesFor(work, signal) {
  const key = `${work.kind}|${titleKey(work.title)}`;
  if (memory.has(key)) return memory.get(key);
  if (persisted[key]) { memory.set(key, persisted[key]); persisted[key].forEach((c) => remember(c.item)); return persisted[key]; }
  const { list, failed } = await lookup(work.title, work.kind === 'film' && !work.ambiguous ? 'film' : 'any', signal);
  let ranked = list.map((c) => ({ item: c, score: score(c, work) }));
  // « Série: Titre de l'épisode » sans saison : on essaie aussi la partie avant « : » comme série,
  // seulement si aucun film ne porte exactement ce titre (« Star Wars: The Last Jedi » est un film)
  const exactFilm = ranked.some((c) => c.item.type === 'film' && c.score >= 100);
  if (work.ambiguous && !exactFilm) {
    const prefix = work.title.split(/\s*:\s*/)[0];
    if (prefix && prefix.length > 1) {
      const more = await lookup(prefix, 'serie', signal);
      ranked = ranked.concat(more.list.filter((c) => c.type === 'serie').map((c) => ({ item: c, score: score(c, { ...work, kind: 'serie' }, prefix) - 10, viaPrefix: true })));
    }
  }
  ranked = ranked
    .filter((c) => c.score > 20)
    .sort((a, b) => b.score - a.score)
    // une même œuvre peut arriver par TVMaze et par Wikidata : une seule fois
    .filter((c, i, all) => all.findIndex((o) => o.item.type === c.item.type && titleKey(o.item.title) === titleKey(c.item.title) && o.item.year === c.item.year) === i)
    .slice(0, 5);
  ranked.forEach((c) => remember(c.item));
  if (failed && !ranked.length) { const error = new Error('source indisponible'); error.retry = true; throw error; }
  memory.set(key, ranked);
  persist(key, ranked);
  return ranked;
}

/**
 * Cherche toutes les œuvres, cinq à la fois (après la V6 ; deux avant), sans dépasser
 * les limites de TVMaze et de Wikidata (files d'attente ci-dessus).
 *   onProgress(done, total) après chaque œuvre
 * Complète chaque œuvre : candidates (3 propositions max), match, status :
 *   'sure' (titre identique, bon type), 'check' (à vérifier), 'missing' (non reconnue).
 */
export async function matchAll(works, signal, onProgress = () => {}) {
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < works.length) {
      const work = works[next];
      next += 1;
      work.failed = false;
      try {
        work.candidates = await candidatesFor(work, signal);
      } catch (error) {
        if (isAbort(error)) throw error;
        await wait(1500); // source surchargée : un second essai un peu plus tard
        try { work.candidates = await candidatesFor(work, signal); } catch (again) {
          if (isAbort(again)) throw again;
          work.candidates = [];
          work.failed = true;
        }
      }
      let best = work.candidates[0] || null;
      const second = work.candidates[1]?.score ?? 0;
      let decided = false;
      if (best && best.score >= 125 && best.score - second <= 8) {
        // plusieurs versions du même titre : on départage (épisodes, date de sortie)
        const chosen = await decide(work, work.candidates, signal).catch((error) => { if (isAbort(error)) throw error; return null; });
        if (chosen) {
          best = work.candidates.find((c) => c.item === chosen);
          work.candidates = [best, ...work.candidates.filter((c) => c !== best)];
          decided = true;
        }
      }
      work.match = best?.item || null;
      // série retrouvée par la partie avant « : » → c'était un épisode (saison 1, titre = la suite)
      if (best?.viaPrefix && work.kind === 'film') {
        const [show, ...rest] = work.title.split(/\s*:\s*/);
        work.kind = 'serie';
        work.title = show;
        work.episodes = [{ season: 1, number: null, title: rest.join(': '), date: work.date }];
        work.count = 1;
      }
      work.status = !best ? 'missing' : best.score >= 125 && (decided || best.score - second > 8 || !exact(work.candidates[1] || { item: {} }, work)) ? 'sure' : 'check';
      work.sure = work.status === 'sure';
      done += 1;
      onProgress(done, works.length);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return works;
}
