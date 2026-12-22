// ============================================================================
//  V8 mission 3 : ce que TMDB apporte de « vivant » sur une œuvre : la phrase
//  officielle en français, le résumé, et la bande-annonce. Utilisé par la fiche
//  (bouton « Bande-annonce ») et par la feuille d'une suggestion. Sans clé TMDB,
//  tout reste muet. La vidéo elle-même n'est JAMAIS chargée ici : seulement la
//  liste des vidéos (le lecteur YouTube ne vient qu'au toucher, js/ui/trailer.js).
// ============================================================================
import * as tmdb from './api/tmdb.js';
import { tmdbRefOf } from './watch.js';
import { remembered } from './utils.js';

export const available = () => tmdb.isEnabled();
const memory = new Map(); // « source:id » → données, le temps de la visite
const pending = new Map(); // « source:id » → demande en cours (une seule à la fois par œuvre)
const keyOf = (item) => `${item.source}:${item.source_id}`;

/** Les données déjà connues (sans rien demander), ou null. */
export const cachedMedia = (item) => memory.get(keyOf(item)) || null;

/**
 * { tagline, overview, runtime, trailer: { key, french } | null } — ou null si TMDB ne connaît pas l'œuvre.
 * Gardé 7 jours dans le navigateur. Lève une erreur si TMDB ne répond pas et qu'il n'y a rien de gardé.
 */
export function mediaOf(item) {
  if (!available()) return Promise.resolve(null);
  const key = keyOf(item);
  if (memory.has(key)) return Promise.resolve(memory.get(key));
  if (pending.has(key)) return pending.get(key);
  const run = (async () => {
    const ref = await tmdbRefOf(item);
    if (!ref) return null;
    const data = await remembered(`tmdb:media:${ref.type}:${ref.id}`, 7, () => tmdb.extras(ref.type, ref.id));
    memory.set(key, data);
    return data;
  })().finally(() => pending.delete(key));
  pending.set(key, run);
  return run;
}
