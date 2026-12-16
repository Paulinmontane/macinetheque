// ============================================================================
//  « Mes amis ont aimé » (V6) : la section à part, alimentée par la fonction
//  SQL friends_loved() (migration_v6_suggestions.sql).
//
//  Elle est séparée de « Pour toi » : les suggestions ne dépendent que de mes
//  goûts, cette section ne montre que ce que mes amis ont aimé. Rien ne sort
//  du serveur sans l'accord de chaque ami (réglage « notes » de la confidentialité).
//
//  Le réglage « Coupé / Faible / Normal / Fort » (state.prefs.friendsWeight) dit
//  combien d'avis on montre, selon la compatibilité de goûts avec l'ami :
//    Coupé  = section désactivée        Faible = amis compatibles à 70 % ou plus
//    Normal = compatibilité de 40 % ou plus (par défaut)      Fort = tous les amis
// ============================================================================
import { formatRating } from '../rating.js';
import { sb } from '../supabase.js';
import { state } from '../store.js';
import { isExcluded } from './engine.js';

export const FRIENDS_LEVEL_LABELS = ['Coupé', 'Faible', 'Normal', 'Fort'];
export const FRIENDS_MIN_COMPAT = [null, 70, 40, 0];

/** Réglage choisi : 0 (coupé) à 3 (fort) ; 2 (normal) par défaut. */
export function friendsLevel() {
  const value = Number(state.prefs?.friendsWeight);
  return [0, 1, 2, 3].includes(value) ? value : 2;
}

let loved = { uid: null, at: 0, rows: [] };
const LOVED_MINUTES = 10; // la liste est relue au plus toutes les 10 minutes

/**
 * Œuvres aimées par mes amis (fonction friends_loved de la base) :
 * [{ source, source_id, type, title, year, poster_url, genres, fans: [{ pseudo, rating, compat }], cons: […], score }].
 * Liste vide sans la migration. Lève une erreur si la base ne répond pas.
 */
export async function loadFriendsLoved({ force = false } = {}) {
  if (!state.social || !state.user) return [];
  const uid = state.user.id;
  if (!force && loved.uid === uid && Date.now() - loved.at < LOVED_MINUTES * 60000) return loved.rows;
  const { data, error } = await sb.rpc('friends_loved');
  if (error) throw new Error(error.message);
  loved = { uid, at: Date.now(), rows: Array.isArray(data) ? data : [] };
  return loved.rows;
}

/** Dernière liste lue (sans requête). */
export function friendsLovedNow() {
  return state.social && loved.uid === state.user?.id ? loved.rows : [];
}

/** « Jorys », « Jorys et Romain », « Jorys, Romain et 2 autres » */
export function names(list) {
  if (list.length <= 2) return list.join(' et ');
  if (list.length === 3) return `${list[0]}, ${list[1]} et ${list[2]}`;
  return `${list[0]}, ${list[1]} et ${list.length - 2} autres`;
}

const pseudoOf = (fan) => fan.pseudo || 'un ami';

/**
 * Ce que je vois selon le réglage et les filtres : seules les œuvres que je n'ai pas déjà vues, mises « à voir » ou
 * refusées, avec les avis des amis assez compatibles.
 *   friend : pseudo d'un ami (ou '')     type : 'all' | 'film' | 'serie'
 */
export function visibleLoved({ friend = '', type = 'all', level = friendsLevel() } = {}) {
  const min = FRIENDS_MIN_COMPAT[level];
  if (min == null) return [];
  const rows = [];
  for (const row of friendsLovedNow()) {
    if ((type !== 'all' && row.type !== type) || isExcluded(row)) continue;
    const fans = (Array.isArray(row.fans) ? row.fans : []).filter((fan) => fan?.rating != null && (Number(fan.compat) || 0) >= min);
    const mine = friend ? fans.filter((fan) => pseudoOf(fan) === friend) : fans;
    if (!mine.length) continue;
    const cons = (Array.isArray(row.cons) ? row.cons : []).filter((fan) => fan?.rating != null);
    rows.push({ ...row, fans: mine, cons });
  }
  // les plus consensuelles d'abord : plus d'amis, puis la meilleure note, puis la compatibilité
  return rows.sort((a, b) => b.fans.length - a.fans.length
    || Math.max(...b.fans.map((f) => f.rating)) - Math.max(...a.fans.map((f) => f.rating))
    || (Number(b.score) || 0) - (Number(a.score) || 0));
}

/** Les amis qui apparaissent dans la liste (pour le filtre « par ami »). */
export function friendNames() {
  const set = new Set();
  for (const row of friendsLovedNow()) for (const fan of row.fans || []) set.add(pseudoOf(fan));
  return [...set].sort((a, b) => a.localeCompare(b, 'fr'));
}

/** « Romain et Léa : 5★ · Marc : 4★ » */
export function fansLine(fans) {
  const list = (Array.isArray(fans) ? fans : []).filter((f) => f?.rating != null);
  if (!list.length) return 'Aimé par tes amis';
  const byRating = new Map();
  for (const fan of list) byRating.set(fan.rating, [...(byRating.get(fan.rating) || []), pseudoOf(fan)]);
  return [...byRating.entries()].sort((a, b) => b[0] - a[0]).map(([rating, who]) => `${names(who)} : ${formatRating(rating)}★`).join(' · ');
}

/** « Marc n'a pas aimé » (note de 1 ou 2★ d'un ami compatible), ou '' */
export function consLine(cons) {
  const list = (Array.isArray(cons) ? cons : []).filter((f) => f?.rating != null);
  if (!list.length) return '';
  return `${names(list.map(pseudoOf))} ${list.length > 1 ? 'n’ont pas aimé' : 'n’a pas aimé'} (${formatRating(Math.min(...list.map((f) => f.rating)))}★)`;
}
