// ============================================================================
//  V8 mission 4 « entre potes » : appels à Supabase (migration_v8_potes.sql).
//    - recommander une œuvre à un ami, recommandations reçues ;
//    - soirées ciné (3 films, un vote par personne).
//  Tout passe par des fonctions de la base, qui vérifient l'amitié. Sans la
//  migration (state.potes = false), rien de tout cela n'est affiché.
// ============================================================================
import { sb } from './supabase.js';
import { state } from './store.js';
import { loadFriendships } from './friends.js';

/** Erreur lisible : les messages écrits par nos fonctions sont en français, les autres sont remplacés. */
async function call(name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (!error) return data;
  console.error('[Potes]', error);
  if (error.message === 'limite_atteinte') throw new Error(error.hint || 'Limite atteinte : réessaie plus tard.');
  throw new Error(error.code === 'P0001' ? error.message : 'Impossible pour le moment. Vérifie ta connexion et réessaie.');
}

/** Mes amis, par pseudo : [{ id, pseudo }]. */
export async function myFriends() {
  const { friends } = await loadFriendships();
  return friends.map(({ id, pseudo }) => ({ id, pseudo })).sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr', { sensitivity: 'base' }));
}

/** Ce que la base garde d'une œuvre (pour l'afficher chez un ami qui ne l'a pas). */
export const workRow = (item) => ({
  source: item.source, source_id: String(item.source_id), type: item.type, title: item.title,
  year: item.year || null, poster_url: [item.poster_url, item.thumb_url].find((url) => /^https:\/\//.test(url || '')) || null,
});

// ---------------------------------------------------------------- recommandations
/** Recommande une œuvre : renvoie { sent, already }. */
export const recommendWork = (friendIds, item, message) => call('recommend_work', { p_friends: friendIds, p_work: workRow(item), p_message: message || null });
/** Recommandations reçues et pas encore vues. */
export const myRecos = async () => (state.potes ? (await call('my_recos')) || [] : []);
export const recosSeen = (ids) => call('recos_seen', { p_ids: ids });

// ---------------------------------------------------------------- soirées ciné
export const myNights = async () => (state.potes ? (await call('my_nights')) || [] : []);
export const createNight = (friendIds, films, at) => call('night_create', { p_friends: friendIds, p_films: films.map(workRow), p_at: at.toISOString() });
export const voteNight = (id, choice) => call('night_vote', { p_night: id, p_choice: choice });
export const decideNight = (id, choice) => call('night_decide', { p_night: id, p_choice: choice });
export const cancelNight = (id) => call('night_cancel', { p_night: id });

const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
/** « 20 h 30 », « 18 h » */
export const hourText = (date) => `${date.getHours()} h${date.getMinutes() ? ` ${String(date.getMinutes()).padStart(2, '0')}` : ''}`;
/** « Ce soir 21 h », « Demain 20 h 30 », « Samedi 20 h 30 », « Samedi 3 janvier 20 h 30 » (heure du téléphone). */
export function whenText(value, now = new Date()) {
  const date = new Date(value);
  const days = Math.round((dayStart(date) - dayStart(now)) / 86400000);
  const day = days === 0 ? (date.getHours() >= 18 ? 'Ce soir' : 'Aujourd’hui') : days === 1 ? 'Demain'
    : cap(date.toLocaleDateString('fr-FR', days > 1 && days < 7 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'long' }));
  return `${day} ${hourText(date)}`;
}
/** « Léo », « Léo et Inès », « Léo, Inès et Sami ». */
export const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}`);

/** Raccourcis de date d'une soirée : [{ label, at }] (ce soir s'il est encore temps, demain, samedi). */
export function nightTimes(now = new Date()) {
  const at = (days, hours, minutes) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hours, minutes);
  const out = [];
  let tonight = at(0, 20, 30);
  // après 19 h 45 : la demi-heure ronde qui laisse au moins 45 min pour voter
  if (tonight - now < 45 * 60000) tonight = new Date(Math.ceil((now.getTime() + 45 * 60000) / 1800000) * 1800000);
  if (dayStart(tonight) === dayStart(now)) out.push(tonight);
  out.push(at(1, 20, 30));
  const saturday = (6 - now.getDay() + 7) % 7;
  if (saturday > 1) out.push(at(saturday, 20, 30));
  return out.map((date) => ({ at: date, label: whenText(date, now) }));
}
