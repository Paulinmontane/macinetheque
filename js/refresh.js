// ============================================================================
//  Fiches à jour : les infos d'une œuvre enregistrée (affiche, résumé, durée,
//  épisodes…) peuvent changer à la source. Ce module les remet à jour :
//   - refreshPatch : compare la copie enregistrée à la fiche toute fraîche ;
//   - refreshItem  : recharge une fiche depuis sa source et l'enregistre ;
//   - refreshStale : en arrière-plan, remet à jour (peu à peu) les fiches
//                    qui n'ont pas été vérifiées depuis plus de 30 jours.
//  Si la source est en panne, rien n'est modifié : la copie enregistrée reste.
// ============================================================================
import { loadItem } from './catalog.js';
import { state, updateItem, seasonsMetaOf } from './store.js';
import { isAbort } from './utils.js';

/** Nouveaux épisodes détectés pendant cette visite : id de l'œuvre → nombre. */
export const newEpisodes = new Map();

export const STALE_DAYS = 30;
const DAY = 24 * 3600 * 1000;

/** Date de la dernière vérification d'une œuvre enregistrée (en millisecondes). */
export function checkedAt(saved) {
  const date = saved.refreshed_at || saved.meta_at || saved.created_at;
  const time = date ? new Date(date).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

/** Vrai si la fiche n'a pas été vérifiée depuis plus de `days` jours. */
export function isStale(saved, days = STALE_DAYS) {
  return Date.now() - checkedAt(saved) > days * DAY;
}

/** Nombre d'épisodes décrits dans un seasons_meta ({"1": [[1, 58], …]}). */
function countEpisodes(meta) {
  return Object.values(meta || {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Champs à mettre à jour sur la copie enregistrée `saved`, d'après la fiche
 * fraîche `fresh`. Une information manquante à la source n'efface jamais celle
 * qu'on a déjà. Renvoie { patch, newEpisodes } (nombre d'épisodes en plus).
 */
export function refreshPatch(saved, fresh) {
  const patch = {};
  if (!saved || !fresh || fresh.offline) return { patch, newEpisodes: 0 };

  // (fiche incomplète : une des sources n'a pas répondu, l'affiche et le résumé français déjà là restent)
  const whole = !fresh.partial;
  if (fresh.poster_url && fresh.poster_url !== saved.poster_url && (whole || !saved.poster_url)) patch.poster_url = fresh.poster_url;

  // Résumé : s'il a changé, l'ancienne traduction n'est plus valable.
  const keep = !whole && !!saved.summary_fr;
  if (!keep && fresh.summary_original && fresh.summary_original !== saved.summary_original) {
    patch.summary_original = fresh.summary_original;
    patch.summary_fr = fresh.summary_fr || null;
  } else if (!keep && fresh.summary_fr && fresh.summary_fr !== saved.summary_fr) {
    patch.summary_fr = fresh.summary_fr; // film Wikidata : le résumé français vient de Wikipédia
  }

  for (const field of ['runtime', 'year']) {
    if (fresh[field] && fresh[field] !== saved[field]) patch[field] = fresh[field];
  }
  for (const field of ['genres', 'countries']) {
    // (film iTunes : un seul genre à la source ; les genres complets, trouvés ensuite sur Wikidata, restent)
    if (fresh.source === 'itunes' && saved[field]?.length >= (fresh[field]?.length || 0)) continue;
    if (fresh[field]?.length && !same(fresh[field], saved[field])) patch[field] = fresh[field];
  }

  // Série : durée de chaque épisode, et épisodes apparus depuis la dernière vérification.
  let added = 0;
  // Jamais dans une autre numérotation que la mienne : mes notes garderaient les anciens numéros (seul changeNumbering les convertit).
  const other = state.v5 && saved.numbering && fresh.numbering && fresh.numbering !== saved.numbering;
  if (fresh.type === 'serie' && state.v3 && fresh.seasons?.length && !other) {
    const meta = seasonsMetaOf(fresh.seasons);
    if (saved.seasons_meta) added = Math.max(0, countEpisodes(meta) - countEpisodes(saved.seasons_meta));
    if (!same(meta, saved.seasons_meta)) patch.seasons_meta = meta;
    patch.meta_at = new Date().toISOString();
    // V5 : on garde la trace de la numérotation utilisée pour ces épisodes
    if (state.v5 && fresh.numbering && !saved.numbering) patch.numbering = fresh.numbering;
  }
  return { patch, newEpisodes: added };
}

/**
 * Applique une fiche fraîche (déjà chargée) à la copie enregistrée.
 * Renvoie { item (copie à jour), patch, newEpisodes }.
 */
export async function applyFresh(saved, fresh) {
  const { patch, newEpisodes: added } = refreshPatch(saved, fresh);
  if (state.v4) patch.refreshed_at = new Date().toISOString();
  const item = (Object.keys(patch).length ? await updateItem(saved.id, patch) : null) || saved;
  if (added > 0) newEpisodes.set(saved.id, (newEpisodes.get(saved.id) || 0) + added);
  return { item, patch, newEpisodes: added };
}

/**
 * Recharge une œuvre enregistrée depuis sa source et met sa copie à jour.
 * Renvoie { item (copie à jour), fresh (fiche complète), patch, newEpisodes }.
 * Lève une erreur si la source ne répond pas (rien n'est alors modifié).
 */
export async function refreshItem(saved, signal) {
  const fresh = await loadItem(saved.source, saved.source_id, signal);
  if (fresh.offline) throw new Error('La source ne répond pas pour le moment');
  return { fresh, ...(await applyFresh(saved, fresh)) };
}

const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/**
 * En arrière-plan : actualise au plus 6 œuvres pas vérifiées depuis 30 jours
 * (séries commencées d'abord), avec une pause entre deux. Silencieux en cas
 * d'erreur. Sans la migration V4 il n'y a pas de date de vérification fiable :
 * on ne fait rien (le bouton « Actualiser » reste disponible).
 */
export async function refreshStale(signal) {
  if (!state.v4 || !state.loaded) return 0;
  const started = new Set(state.ratings.filter((row) => row.episode != null).map((row) => row.item_id));
  const due = [...state.items.values()]
    .filter((item) => item.status !== 'abandoned' && isStale(item))
    .sort((a, b) => (started.has(b.id) - started.has(a.id)) || (checkedAt(a) - checkedAt(b)))
    .slice(0, 6);
  let done = 0;
  for (const [index, saved] of due.entries()) {
    if (signal?.aborted || !state.user) break;
    try {
      await refreshItem(saved, signal);
      done += 1;
    } catch (error) {
      if (isAbort(error)) break;
      // silencieux : on retentera à une prochaine visite
    }
    if (index < due.length - 1) await pause(800, signal);
  }
  return done;
}
