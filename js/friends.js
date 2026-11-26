// ============================================================================
//  Amis : appels à Supabase (profil, demandes, fonctions friend_*) et calcul
//  du score de compatibilité. Tout ce qu'un ami me montre passe par des
//  fonctions de la base qui vérifient l'amitié et ses choix de partage.
// ============================================================================
import { sb } from './supabase.js';
import { state } from './store.js';

/** Lève une erreur lisible si Supabase répond par une erreur. */
function check({ data, error }) {
  if (error) {
    console.error('[Amis]', error);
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

/** Mes amis, demandes reçues et demandes envoyées (avec leurs pseudos). */
export async function loadFriendships() {
  const rows = check(await sb.from('friendships').select('requester, addressee, status, created_at').order('created_at', { ascending: false }));
  const me = state.user.id;
  const otherOf = (row) => (row.requester === me ? row.addressee : row.requester);
  const ids = [...new Set(rows.map(otherOf))];
  const profiles = ids.length ? check(await sb.from('profiles').select('user_id, pseudo').in('user_id', ids)) : [];
  const pseudoOf = new Map(profiles.map((p) => [p.user_id, p.pseudo]));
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
