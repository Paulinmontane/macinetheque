// ============================================================================
//  V9 : « Tes amis » — leurs notes, montrées juste APRÈS la mienne (jamais
//  avant, pour ne pas m'influencer) dans le bandeau qui confirme l'ajout.
//  Seulement pour l'œuvre entière, et seulement les amis qui partagent leurs
//  notes (règle appliquée par la base, fonction friends_ratings). Aucun ami,
//  hors ligne ou erreur : rien ne s'affiche.
// ============================================================================
import { h } from '../utils.js';
import { state } from '../store.js';
import { friendsRatings } from '../friends.js';
import { formatRating } from '../rating.js';
import { itemUrl } from './cards.js';

const SHOWN = 3; // au-delà : « +2 »

/** Promesse de la ligne à ajouter (un lien vers la fiche), ou null. Ne lève jamais d'erreur. */
export async function friendsLine(work) {
  if (!work || !state.v4) return null;
  try {
    const rows = await friendsRatings(work.source, work.source_id);
    if (!rows.length) return null;
    const url = itemUrl(work);
    const more = rows.length - SHOWN;
    const line = h('a', { class: 'friendsline', href: url },
      h('span', { class: 'friendsline__label' }, 'Tes amis'),
      ...rows.slice(0, SHOWN).map((r) => h('span', { class: 'friendsline__one' }, `${r.pseudo || 'Ami'} `, h('b', {}, `${formatRating(r.rating)} ★`))),
      ...(more > 0 ? [h('span', { class: 'friendsline__label' }, `+${more}`)] : []));
    // déjà sur la fiche : on descend jusqu'au bloc « Tes amis l'ont noté »
    line.addEventListener('click', (event) => {
      if (location.hash !== url) return;
      event.preventDefault();
      document.querySelector('.friendsrate')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return line;
  } catch { return null; }
}
