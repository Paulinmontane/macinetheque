// ============================================================================
//  Fil d'activité : ce que JE publie pour mes amis (table « activity »).
//
//  Le site écrit lui-même ses événements, jamais pendant un import :
//    rated    : a noté une œuvre (film ou série entière)
//    started  : a commencé une série (premier épisode vu)
//    season   : a terminé une saison (season = numéro)
//    finished : a terminé une série
//    goal     : a atteint un objectif (detail = texte de l'objectif)
//  Qui le voit est décidé par la base (catégorie « activity » des choix de
//  partage, js/views/privacy.js) : publier ne montre rien à personne tant que
//  je n'ai pas choisi de partager mon activité.
//  Un même événement n'est enregistré qu'une fois (index unique côté base) :
//  une note corrigée met à jour la ligne déjà publiée (migration_v8_potes.sql),
//  une note retirée l'efface.
// ============================================================================
import { sb } from './supabase.js';
import { state } from './store.js';

/**
 * Publie un événement. Ne lève jamais d'erreur (le fil est un bonus : une
 * panne ne doit pas gêner la notation).
 *   item  : { source, source_id, type, title, poster_url }
 *   extra : { season, rating, detail }
 */
export async function publishActivity(kind, item = null, extra = {}) {
  if (!state.social || !state.user) return; // migration « social » pas encore collée
  const row = {
    user_id: state.user.id,
    kind,
    source: item?.source ?? null,
    source_id: item?.source_id != null ? String(item.source_id) : null,
    type: item?.type ?? null,
    title: item?.title ?? null,
    poster_url: item?.poster_url ?? null,
    season: extra.season ?? null,
    rating: extra.rating ?? null,
    detail: extra.detail ?? null,
  };
  try {
    // déjà publié (même œuvre, même saison…) : la base refuse le doublon, on l'ignore
    const { error } = await sb.from('activity').insert(row);
    if (error && !/duplicate|23505/i.test(`${error.code} ${error.message}`)) console.warn('[Activité]', error.message);
    // note corrigée : mes amis voient la nouvelle, sans nouvelle ligne ni nouvelle notification
    else if (error && kind === 'rated') await myRated(sb.from('activity').update({ rating: row.rating }), row);
  } catch (error) { console.warn('[Activité]', error?.message); }
}

/** Ma ligne « a noté » pour cette œuvre. */
const myRated = (query, { source, source_id }) => query
  .eq('user_id', state.user.id).eq('kind', 'rated').eq('source', source).eq('source_id', String(source_id));

/** La note de l'œuvre est retirée : « a noté » disparaît du fil (avec ses réactions). Ne lève jamais d'erreur. */
export async function retractRating(item) {
  if (!state.social || !state.user || !item?.source) return;
  try {
    const { error } = await myRated(sb.from('activity').delete(), item);
    if (error) console.warn('[Activité]', error.message);
  } catch (error) { console.warn('[Activité]', error?.message); }
}
