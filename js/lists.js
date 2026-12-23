// ============================================================================
//  Listes personnalisées : appels à Supabase (lists, list_items, list_members).
//  Les règles d'accès (propriétaire, ami invité) sont vérifiées par la base.
// ============================================================================
import { sb } from './supabase.js';
import { state, readPages } from './store.js';
import { fetchPseudos } from './friends.js';
import { forget } from './remember.js';

function check({ data, error }) {
  if (error) {
    console.error('[Listes]', error);
    throw new Error(error.message || 'Erreur de base de données');
  }
  return data;
}

/**
 * Mes listes et celles qu'un ami me partage, avec quelques affiches pour l'aperçu.
 * V7 : chaque liste dit avec combien d'amis elle est partagée (shared) et, pour une liste
 * reçue, le pseudo de son propriétaire (owner).
 */
export async function fetchLists() {
  // la base compte les œuvres et ne donne que 4 affiches par liste (une liste peut en avoir 2 000)
  const rows = check(await sb.from('lists')
    .select('*, total:list_items(count), covers:list_items(poster_url), list_members(user_id)')
    .not('covers.poster_url', 'is', null).order('position', { referencedTable: 'covers' }).limit(4, { referencedTable: 'covers' })
    .order('updated_at', { ascending: false }));
  const others = [...new Set(rows.filter((l) => l.user_id !== state.user.id).map((l) => l.user_id))];
  const pseudoOf = await fetchPseudos(others).catch(() => new Map()); // (sans les pseudos : « Un ami »)
  return rows.map((list) => {
    const mine = list.user_id === state.user.id;
    return {
      ...list, count: list.total?.[0]?.count || 0, covers: (list.covers || []).map((i) => i.poster_url), mine,
      shared: mine ? (list.list_members || []).length : 0,
      owner: mine ? '' : pseudoOf.get(list.user_id) || 'Un ami',
    };
  });
}

/** Nombre de listes que je peux ouvrir (les miennes et celles reçues), pour le raccourci de la Collection. Gardé 60 s. */
let countCache = null; // { uid, at, n }
export async function countLists({ fresh = false } = {}) {
  if (!state.v4 || !state.user) return 0;
  const uid = state.user.id;
  if (!fresh && countCache?.uid === uid && Date.now() - countCache.at < 60 * 1000) return countCache.n;
  const { count, error } = await sb.from('lists').select('id', { count: 'exact', head: true });
  if (error) throw new Error(error.message);
  countCache = { uid, at: Date.now(), n: count || 0 };
  return countCache.n;
}
/** Dernier nombre connu (affiché tout de suite, sans attendre la base), ou null. */
export const lastListCount = () => (countCache && countCache.uid === state.user?.id ? countCache.n : null);

/** Nombre de mes listes partagées avec au moins un ami (badge « Conseiller »). */
export async function countSharedLists() {
  const rows = check(await sb.from('lists').select('id, list_members(user_id)').eq('user_id', state.user.id));
  return rows.filter((l) => (l.list_members || []).length > 0).length;
}

export async function createList({ name, description = '', emoji = '' }) {
  // Identifiant choisi ici et pas de « RETURNING » : la règle de lecture des listes
  // (can_edit_list) ne voit pas encore la ligne en cours de création. On relit ensuite.
  const id = crypto.randomUUID();
  countCache = null;
  forget('liste');
  check(await sb.from('lists').insert({
    id, user_id: state.user.id, name: name.trim(), description: description.trim() || null, emoji: emoji.trim() || null,
  }));
  return check(await sb.from('lists').select('*').eq('id', id).single());
}

export async function updateList(id, patch) {
  forget('liste');
  return check(await sb.from('lists').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select().single());
}

export async function deleteList(id) {
  countCache = null;
  forget('liste');
  check(await sb.from('lists').delete().eq('id', id));
}

/** Une liste, ses œuvres dans l'ordre et ses membres (avec pseudo). */
export async function fetchList(id) {
  // la liste, ses œuvres et ses membres sont demandés ENSEMBLE (l'identifiant est déjà connu) : un seul aller-retour
  // réseau au lieu de deux l'un après l'autre (sur un téléphone en 4G lent, 150 ms gagnées)
  const [listRes, items, members] = await Promise.all([
    sb.from('lists').select('*').eq('id', id).maybeSingle(),
    readPages(() => sb.from('list_items').select('*').eq('list_id', id).order('position').order('id')),
    sb.from('list_members').select('user_id').eq('list_id', id),
  ]);
  const list = check(listRes);
  if (!list) return null;
  const memberIds = check(members).map((m) => m.user_id);
  const ids = [...new Set([list.user_id, ...memberIds])];
  const pseudoOf = await fetchPseudos(ids);
  return {
    ...list, mine: list.user_id === state.user.id,
    items: check(items),
    owner: pseudoOf.get(list.user_id) || 'Le propriétaire',
    members: memberIds.map((uid) => ({ id: uid, pseudo: pseudoOf.get(uid) || 'Ami' })),
  };
}

/** Œuvres déjà présentes dans une liste (pour cocher dans « Ajouter à une liste »). */
export async function listIdsContaining(source, sourceId) {
  const rows = check(await sb.from('list_items').select('list_id').eq('source', source).eq('source_id', String(sourceId)));
  return new Set(rows.map((r) => r.list_id));
}

/** Ajoute une œuvre en fin de liste. Renvoie false si elle y était déjà. */
export async function addToList(listId, item) {
  const last = check(await sb.from('list_items').select('position').eq('list_id', listId).order('position', { ascending: false }).limit(1));
  const { error } = await sb.from('list_items').insert({
    list_id: listId, source: item.source, source_id: String(item.source_id), type: item.type,
    title: item.title, year: item.year ?? null, poster_url: item.poster_url || item.thumb_url || null,
    position: (last[0]?.position ?? 0) + 1,
  });
  if (error) {
    if (error.code === '23505') return false; // déjà dans la liste
    console.error('[Listes]', error);
    throw new Error(error.message || 'Erreur de base de données');
  }
  forget('liste');
  sb.from('lists').update({ updated_at: new Date().toISOString() }).eq('id', listId).then(() => {}, () => {});
  return true;
}

export async function removeFromList(rowId) {
  forget('liste');
  check(await sb.from('list_items').delete().eq('id', rowId));
}

export async function setPosition(rowId, position) {
  forget('liste');
  check(await sb.from('list_items').update({ position }).eq('id', rowId));
}

export async function addMember(listId, userId) {
  forget('liste');
  check(await sb.from('list_members').insert({ list_id: listId, user_id: userId }));
}

export async function removeMember(listId, userId) {
  forget('liste');
  check(await sb.from('list_members').delete().eq('list_id', listId).eq('user_id', userId));
}

/** Page publique d'une liste partagée par lien : fonctionne SANS être connecté (clé anon). */
export async function publicList(token) {
  return check(await sb.rpc('public_list', { token }));
}
