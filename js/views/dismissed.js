// ============================================================================
//  « Mes refus » (V6) : les suggestions que j'ai écartées, avec le moyen de
//  rattraper une erreur (« Annuler le refus » : l'œuvre peut de nouveau être proposée).
//  Un refus n'est jamais reproposé tant qu'il est là.
// ============================================================================
import { h, formatDate, toast } from '../utils.js';
import { state, undoDismiss, subscribe } from '../store.js';
import { poster, emptyState, pageHeader, itemUrl } from '../ui/cards.js';

const KIND_LABELS = { skip: 'Pas intéressé', genre: 'Pas mon genre', more: 'Plus comme ça', seen: 'Vu, sans note' };

export function renderDismissed(root) {
  const list = h('ul', { class: 'refused' });
  root.replaceChildren(
    pageHeader('Mes refus', 'Les suggestions que tu as écartées. Annule un refus pour qu’elles puissent te être reproposées.', ['#/pour-toi', 'Pour toi']),
    h('p', {}, h('a', { href: '#/pour-toi' }, '← Retour aux suggestions')),
    list);

  function draw() {
    const rows = [...state.dismissed.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    if (!rows.length) { list.replaceChildren(emptyState({ iconName: 'sparkles', title: 'Aucun refus', text: 'Quand tu écartes une suggestion, elle apparaît ici.' })); return; }
    list.replaceChildren(...rows.map((row) => {
      const undo = h('button', { class: 'btn btn--small', type: 'button' }, 'Annuler le refus');
      undo.addEventListener('click', async () => {
        undo.disabled = true;
        try { await undoDismiss(row.source, row.source_id); toast('Refus annulé : l’œuvre peut être reproposée'); } catch (error) { undo.disabled = false; toast('Impossible d’annuler pour le moment.', 'error'); }
      });
      const item = { ...row, thumb_url: row.facets?.poster_url || null, poster_url: row.facets?.poster_url || null };
      return h('li', { class: 'refused__row' },
        h('a', { class: 'refused__poster', href: itemUrl(row), tabindex: '-1', 'aria-hidden': 'true' }, poster(item)),
        h('span', { class: 'refused__what' },
          h('a', { class: 'refused__title', href: itemUrl(row) }, row.title),
          h('span', { class: 'muted' }, `${KIND_LABELS[row.kind || 'skip'] || KIND_LABELS.skip}${row.created_at ? ` · ${formatDate(String(row.created_at).slice(0, 10))}` : ''}`)),
        undo);
    }));
  }
  draw();
  const stop = subscribe(draw);
  return stop;
}
