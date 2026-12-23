// ============================================================================
//  Amis : appels à Supabase (profil, demandes, fonctions friend_*) et calcul
//  du score de compatibilité. Tout ce qu'un ami me montre passe par des
//  fonctions de la base qui vérifient l'amitié et ses choix de partage.
// ============================================================================
import { sb } from './supabase.js';
import { state } from './store.js';
import { did } from './utils.js';

/** Lève une erreur lisible si Supabase répond par une erreur. */
function check({ data, error }) {
  if (error) {
    console.error('[Amis]', error);
    // limite anti-abus de la base (audit de sécurité) : message lisible
    if (error.message === 'limite_atteinte') throw new Error(error.hint || 'Limite atteinte : réessaie plus tard.');
    throw new Error(error.message || 'Erreur de base de données');
  }
  return data;
}

export const PSEUDO_RE = /^[A-Za-z0-9_.-]{3,24}$/;

/** Les choix de partage (tout est privé tant que rien n'est coché). */
export const SHARE_FIELDS = [
  ['share_notes', 'Mes notes'],
  ['share_comments', 'Mes commentaires'],
  ['share_watchlist', 'Ma liste à voir'],
  ['share_stats', 'Mes stats'],
];

/** Enregistre (ou crée) mon profil : pseudo et/ou choix de partage. */
export async function saveProfile(patch) {
  const row = { user_id: state.user.id, ...patch };
  try {
    const saved = check(await sb.from('profiles').upsert(row, { onConflict: 'user_id' }).select().single());
    state.profile = saved;
    return saved;
  } catch (error) {
    if (/duplicate|unique|23505/i.test(error.message)) throw new Error('Ce pseudo est déjà pris, essaie-en un autre.');
    throw error;
  }
}

/**
 * Les pseudos de ces comptes (Map identifiant → pseudo) : amis et demandes en cours.
 * Selon la version de la base, ils se lisent dans la table des profils ou par la
 * fonction pseudos() : on ne demande à la fonction que ceux que la table n'a pas donnés.
 */
export async function fetchPseudos(ids) {
  const out = new Map();
  if (!ids.length) return out;
  for (const p of check(await sb.from('profiles').select('user_id, pseudo').in('user_id', ids))) out.set(p.user_id, p.pseudo);
  const missing = ids.filter((id) => !out.has(id));
  if (missing.length && state.potes) { // (pseudos() arrive avec migration_v8_potes.sql)
    const { data } = await sb.rpc('pseudos', { ids: missing });
    for (const p of data || []) out.set(p.user_id, p.pseudo);
  }
  return out;
}

/** Mes amis, demandes reçues et demandes envoyées (avec leurs pseudos). */
export async function loadFriendships() {
  const rows = check(await sb.from('friendships').select('requester, addressee, status, created_at').order('created_at', { ascending: false }));
  const me = state.user.id;
  const otherOf = (row) => (row.requester === me ? row.addressee : row.requester);
  const ids = [...new Set(rows.map(otherOf))];
  const pseudoOf = await fetchPseudos(ids);
  const make = (row) => ({ id: otherOf(row), pseudo: pseudoOf.get(otherOf(row)) || 'Ami', since: row.created_at });
  return {
    friends: rows.filter((r) => r.status === 'accepted').map(make),
    incoming: rows.filter((r) => r.status === 'pending' && r.addressee === me).map(make),
    outgoing: rows.filter((r) => r.status === 'pending' && r.requester === me).map(make),
  };
}

/** Demande d'ami par pseudo : renvoie 'envoyee', 'acceptee', 'deja-amis', 'introuvable', 'soi-meme' ou 'trop'. */
export async function friendRequest(pseudo) {
  return check(await sb.rpc('friend_request', { target_pseudo: pseudo }));
}

export async function friendAccept(otherId) {
  check(await sb.rpc('friend_accept', { other: otherId }));
}

/** Retire un ami, ou refuse / annule une demande (la ligne est supprimée). */
export async function friendRemove(otherId) {
  const me = state.user.id;
  check(await sb.from('friendships').delete()
    .or(`and(requester.eq.${me},addressee.eq.${otherId}),and(requester.eq.${otherId},addressee.eq.${me})`));
}

/** Ce qu'un ami m'a autorisé à voir (null si nous ne sommes pas amis). */
export async function friendView(friendId) {
  return check(await sb.rpc('friend_view', { friend: friendId }));
}

export async function friendsActivity() {
  return check(await sb.rpc('friends_activity'));
}

// « Tes amis l'ont noté » : petit cache de 30 s (la fiche se redessine plusieurs fois)
const ratingsCache = new Map();
export async function friendsRatings(source, id) {
  const key = `${source}:${id}`;
  const hit = ratingsCache.get(key);
  if (hit && Date.now() - hit.at < 30000) return hit.rows;
  const rows = check(await sb.rpc('friends_ratings', { work_source: source, work_id: String(id) })) || [];
  ratingsCache.set(key, { at: Date.now(), rows });
  return rows;
}

// ---------------------------------------------------------------------------
//  Compatibilité
// ---------------------------------------------------------------------------
/** Mes notes d'œuvres entières : « source:id » → { note, titre… }. */
export function myWorkRatings() {
  const out = new Map();
  for (const row of state.ratings) {
    if (row.rating == null || row.season != null || row.episode != null) continue;
    const item = state.items.get(row.item_id);
    if (item) out.set(`${item.source}:${item.source_id}`, { item, rating: row.rating });
  }
  return out;
}

/**
 * Score de compatibilité : 100 % = notes identiques sur toutes les œuvres
 * notées en commun ; chaque point d'écart moyen retire 25 points
 * (écart moyen de 4 = 0 %). Renvoie null s'il n'y a aucune œuvre en commun.
 */
export function compatibility(mine, theirNotes) {
  const common = [];
  for (const note of theirNotes || []) {
    const own = mine.get(`${note.source}:${note.source_id}`);
    if (!own || note.rating == null) continue;
    common.push({
      source: note.source, source_id: note.source_id, type: own.item.type, title: own.item.title,
      year: own.item.year, poster_url: own.item.poster_url || note.poster_url,
      mine: own.rating, theirs: note.rating, gap: Math.abs(own.rating - note.rating),
    });
  }
  if (!common.length) return null;
  const meanGap = common.reduce((sum, c) => sum + c.gap, 0) / common.length;
  const score = Math.max(0, Math.min(100, Math.round(100 - meanGap * 25)));
  // d'accord : écart d'au plus 1 point (les plus proches d'abord) ; pas d'accord : écart d'au moins 2 points
  const agree = common.filter((c) => c.gap <= 1).sort((a, b) => a.gap - b.gap || (b.mine + b.theirs) - (a.mine + a.theirs)).slice(0, 3);
  const disagree = common.filter((c) => c.gap >= 2).sort((a, b) => b.gap - a.gap).slice(0, 3);
  return { score, count: common.length, agree, disagree };
}

/**
 * Compatibilité de goûts avec chacun de mes amis (V7, page Statistiques et bilan « Ton année ciné »).
 * Seuls les amis qui partagent leurs notes ont un score : la base décide ce que je vois (friend_view).
 * Renvoie [{ id, pseudo, sharesNotes, score, common, notes }], relu au plus une fois par minute.
 */
let compatCache = null;
export async function friendCompatRows() {
  const uid = state.user?.id;
  if (compatCache && compatCache.uid === uid && Date.now() - compatCache.at < 60000) return compatCache.rows;
  const { friends } = await loadFriendships();
  const mine = myWorkRatings();
  const rows = [];
  for (let i = 0; i < friends.length; i += 6) { // par paquets de 6 : pas de rafale vers la base
    const batch = await Promise.allSettled(friends.slice(i, i + 6).map((f) => friendView(f.id)));
    batch.forEach((result, j) => {
      const friend = friends[i + j];
      const view = result.status === 'fulfilled' ? result.value : null;
      const shares = view?.shares || {};
      const notes = Array.isArray(view?.notes) ? view.notes : [];
      const comp = shares.notes ? compatibility(mine, notes) : null;
      rows.push({ id: friend.id, pseudo: friend.pseudo, sharesNotes: !!shares.notes, score: comp?.score ?? null, common: comp?.count ?? 0, notes: shares.notes ? notes : null });
    });
  }
  compatCache = { at: Date.now(), uid, rows };
  return rows;
}
/** L'ami le plus proche de mes goûts d'après le dernier chargement, ou null. */
export function topCompatFriend() {
  return (compatCache?.rows || []).filter((r) => r.score != null).sort((a, b) => b.score - a.score)[0] || null;
}

// ---------------------------------------------------------------------------
//  V5 « social » : 9 catégories de partage, choix par ami, profil, recherche,
//  fil d'activité. Toutes les règles de visibilité sont vérifiées par la base
//  (supabase/migration_v5_social.sql) : le site ne fait que les afficher.
// ---------------------------------------------------------------------------
/** Les 9 catégories (clé dans la base, colonne du réglage commun, icône fine (js/utils.js), textes). */
export const CATEGORIES = [
  { key: 'notes', column: 'share_notes', icon: 'star', label: 'Mes notes', text: 'Les étoiles que je mets aux films et aux séries.' },
  { key: 'comments', column: 'share_comments', icon: 'comment', label: 'Mes commentaires', text: 'Ce que j’écris sous mes notes (seulement si mes notes sont visibles).' },
  { key: 'watchlist', column: 'share_watchlist', icon: 'bookmark', label: 'Ma liste « à voir »', text: 'Les films et séries que je veux voir.' },
  { key: 'stats', column: 'share_stats', icon: 'chart', label: 'Mes statistiques', text: 'Nombre de films, séries, épisodes, note moyenne et badges récents.' },
  { key: 'progress', column: 'share_progress', icon: 'play', label: 'Mes séries en cours', text: 'Où j’en suis dans les séries que je regarde (ex. S03 · 7/10).' },
  { key: 'recent', column: 'share_recent', icon: 'clock', label: 'Mes derniers visionnages', text: 'Les derniers films vus et les séries terminées.' },
  { key: 'goals', column: 'share_goals', icon: 'target', label: 'Mes objectifs', text: 'Les objectifs que j’ai rendus visibles et leur progression.' },
  { key: 'lists', column: 'share_lists', icon: 'list', label: 'Mes listes', text: 'Mes listes partagées par lien.' },
  { key: 'activity', column: 'share_activity', icon: 'pulse', label: 'Mon activité dans le fil', text: '« a terminé Dark », « a noté Dune 5★ »… dans le fil de mes amis.' },
];
export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);
/** Préréglages des boutons rapides. */
export const PRESETS = {
  none: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, false])),
  all: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, true])),
  // V8 (validé par Paulin avec le premier lancement) : « Tes favoris et tes stats, pas tes commentaires. »
  // (les favoris épinglés sont toujours visibles par mes amis : il reste donc les stats à partager)
  recommended: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, k === 'stats'])),
};
/** Le réglage commun (colonnes share_* de mon profil) sous forme { notes: true, … }. */
export function defaultShares(profile = state.profile) {
  return Object.fromEntries(CATEGORIES.map((c) => [c.key, !!profile?.[c.column]]));
}
/** Nombre de catégories partagées. */
export const sharedCount = (shares) => CATEGORY_KEYS.filter((k) => shares?.[k]).length;
/** Mêmes choix ? */
export const sameShares = (a, b) => CATEGORY_KEYS.every((k) => !!a?.[k] === !!b?.[k]);

/** Enregistre le réglage commun (pour tous les amis qui n'ont pas d'exception). */
export async function saveDefaultShares(shares) {
  did('partage-choisi');
  return saveProfile(Object.fromEntries(CATEGORIES.map((c) => [c.column, !!shares[c.key]])));
}

/** Mes choix par ami : Map(id de l'ami → { shares (null = réglage commun), chosen_at }). */
export async function loadFriendShares() {
  const rows = check(await sb.from('friend_shares').select('friend, shares, chosen_at').eq('owner', state.user.id));
  return new Map(rows.map((r) => [r.friend, r]));
}
/**
 * Choix pour un ami : `shares` complet, ou null pour « comme le réglage
 * commun ». S'il est identique au réglage commun, on garde null (il suivra
 * les changements du réglage commun).
 */
export async function saveFriendShares(friendId, shares) {
  did('partage-choisi');
  const value = shares && !sameShares(shares, defaultShares()) ? Object.fromEntries(CATEGORY_KEYS.map((k) => [k, !!shares[k]])) : null;
  check(await sb.from('friend_shares').upsert({ owner: state.user.id, friend: friendId, shares: value, chosen_at: new Date().toISOString() }, { onConflict: 'owner,friend' }));
  return value;
}
/** Amis acceptés pour qui je n'ai pas encore choisi ce qu'ils voient. */
export async function pendingPrivacy() {
  return check(await sb.rpc('my_pending_privacy')) || [];
}

/** Suggestions de pseudos (amis d'amis d'abord) : [{ user_id, pseudo, mutual, state }]. */
export async function searchPseudos(text) {
  return check(await sb.rpc('search_pseudos', { q: text })) || [];
}

/** Profil tel que je peux le voir (null = rien de visible). asViewer : aperçu de MON profil. */
export async function profileView(userId, asViewer = null) {
  return check(await sb.rpc('profile_view', asViewer ? { target: userId, as_viewer: asViewer } : { target: userId }));
}
export const DEFAULT_VIEWER = '00000000-0000-0000-0000-000000000000';

/**
 * V7 (tri de la page Amis) : combien de catégories (sur 9) chaque ami me laisse voir.
 * Map(id de l'ami → nombre). Par la fonction friends_sharing (migration_v7_design.sql) ;
 * sans elle, en lisant le profil de chaque ami (plus lent, même résultat). Gardé 60 s.
 */
let sharingCache = null; // { at, ids, map }
export async function sharedWithMe(friendIds) {
  const ids = [...friendIds].sort().join(',');
  if (sharingCache && sharingCache.ids === ids && Date.now() - sharingCache.at < 60 * 1000) return sharingCache.map;
  let map;
  const { data, error } = await sb.rpc('friends_sharing');
  if (!error && Array.isArray(data)) map = new Map(data.map((r) => [r.friend, Number(r.shared) || 0]));
  else {
    const pairs = await Promise.all(friendIds.map((id) => profileView(id).then((v) => [id, sharedCount(v?.shares)], () => [id, 0])));
    map = new Map(pairs);
  }
  sharingCache = { at: Date.now(), ids, map };
  return map;
}

/** Ce qu'un ami a fait d'une œuvre (vue détaillée), ou null. */
export async function friendWork(friendId, source, id) {
  return check(await sb.rpc('friend_work', { target: friendId, work_source: source, work_id: String(id) }));
}

/** Bloquer quelqu'un (coupe l'amitié, les demandes et les abonnements). */
export async function blockUser(otherId) {
  check(await sb.from('blocks').insert({ blocker: state.user.id, blocked: otherId }));
}
export async function unblockUser(otherId) {
  check(await sb.from('blocks').delete().eq('blocker', state.user.id).eq('blocked', otherId));
}
export async function loadBlocks() {
  const rows = check(await sb.from('blocks').select('blocked, created_at').eq('blocker', state.user.id));
  const ids = rows.map((r) => r.blocked);
  return ids;
}

/** Suivre / ne plus suivre. */
export async function follow(otherId) {
  check(await sb.from('follows').insert({ follower: state.user.id, followee: otherId }));
}
export async function unfollow(otherId) {
  check(await sb.from('follows').delete().eq('follower', state.user.id).eq('followee', otherId));
}
/** Personnes que je suis : [{ id, pseudo }] (le pseudo vient du fil ou du profil). */
export async function loadFollowing() {
  const rows = check(await sb.from('follows').select('followee, created_at').eq('follower', state.user.id));
  const out = [];
  for (const row of rows) {
    const view = await profileView(row.followee).catch(() => null);
    out.push({ id: row.followee, pseudo: view?.pseudo || 'Profil', since: row.created_at });
  }
  return out;
}

/** Fil des amis (et des personnes suivies). */
export async function friendsFeed(before = null) {
  return check(await sb.rpc('friends_feed', before ? { before } : {})) || [];
}
/** Ma réaction (emoji) à une activité ; null la retire. */
export async function react(activityId, emoji) {
  if (!emoji) { check(await sb.from('activity_reactions').delete().eq('activity_id', activityId).eq('user_id', state.user.id)); return; }
  check(await sb.from('activity_reactions').upsert({ activity_id: activityId, user_id: state.user.id, emoji }, { onConflict: 'activity_id,user_id' }));
}
export const REACTIONS = ['❤️', '🔥', '😂', '😮', '👏', '🍿'];
export async function activityThread(activityId) {
  return check(await sb.rpc('activity_thread', { aid: activityId })) || [];
}
export async function addComment(activityId, body) {
  check(await sb.from('activity_comments').insert({ activity_id: activityId, user_id: state.user.id, body: body.trim() }));
}
export async function deleteComment(commentId) {
  check(await sb.from('activity_comments').delete().eq('id', commentId));
}

/** Phrase d'une activité : « a terminé Dark ». */
export function activityText(a) {
  const level = a.season != null ? ` (saison ${a.season})` : '';
  switch (a.kind) {
    case 'rated': return ['a noté ', a.title || 'une œuvre'];
    case 'started': return ['a commencé ', a.title || 'une série'];
    case 'season': return [`a terminé la saison ${a.season ?? ''} de `, a.title || 'une série'];
    case 'finished': return ['a terminé ', a.title || 'une œuvre'];
    case 'goal': return ['a atteint son objectif', a.detail ? ` : ${a.detail}` : ''];
    default: return [`${a.kind}${level} `, a.title || ''];
  }
}
