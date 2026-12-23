// ============================================================================
//  « Idées écartées » (V6, « Mes refus » jusqu'à la V8) : les suggestions que j'ai écartées, avec le moyen de
//  rattraper une erreur (« Annuler le refus » : l'œuvre peut de nouveau être proposée).
//  Un refus n'est jamais reproposé tant qu'il est là.
// ============================================================================
import { h, formatDate, toast } from '../utils.js';
import { state, undoDismiss, subscribe } from '../store.js';
import { poster, emptyState, pageHeader, itemUrl } from '../ui/cards.js';

const KIND_LABELS = { skip: 'Pas intéressé', genre: 'Pas mon genre', more: 'Plus comme ça', seen: 'Vu, sans note' };

/** « Plus comme ça » (et les films choisis au départ) : retenues, pas écartées. */
const isLiked = (row) => row.kind === 'more';

export function renderDismissed(root) {
  const list = h('div', {});
  root.replaceChildren(
    pageHeader('Idées écartées', 'Les suggestions que tu as écartées. Annule un refus pour qu’elles puissent t’être reproposées.', ['#/pour-toi', 'Pour toi']),
    list);

  function draw() {
    const all = [...state.dismissed.values()].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const rows = all.filter((row) => !isLiked(row));
    const liked = all.filter(isLiked);
    const none = () => emptyState({
      iconName: 'thumb-down', title: 'Aucune idée écartée',
      text: 'Quand une suggestion ne te plaît pas, touche « Réagir » ou glisse sa carte vers la gauche : elle arrive ici, et tu peux changer d’avis.',
      action: h('a', { class: 'btn btn--primary', href: '#/pour-toi' }, 'Voir mes suggestions'),
    });
    const line = (row) => {
      const undo = h('button', { class: 'btn btn--small', type: 'button' }, isLiked(row) ? 'Annuler' : 'Annuler le refus');
      undo.addEventListener('click', async () => {
        undo.disabled = true;
        try { await undoDismiss(row.source, row.source_id); toast(isLiked(row) ? 'Annulé : l’œuvre peut être reproposée' : 'Refus annulé : l’œuvre peut être reproposée'); } catch (error) { undo.disabled = false; toast('Impossible d’annuler pour le moment.', 'error'); }
      });
      const item = { ...row, thumb_url: row.facets?.poster_url || null, poster_url: row.facets?.poster_url || null };
      return h('li', { class: 'refused__row' },
        h('a', { class: 'refused__poster', href: itemUrl(row), tabindex: '-1', 'aria-hidden': 'true' }, poster(item)),
        h('span', { class: 'refused__what' },
          h('a', { class: 'refused__title', href: itemUrl(row) }, row.title),
          h('span', { class: 'muted' }, `${KIND_LABELS[row.kind || 'skip'] || KIND_LABELS.skip}${row.created_at ? ` · ${formatDate(String(row.created_at).slice(0, 10))}` : ''}`)),
        undo);
    };
    list.replaceChildren(
      ...(rows.length ? [h('ul', { class: 'refused' }, rows.map(line))] : [none()]),
      ...(liked.length ? [h('h2', { class: 'refused__group' }, '« Plus comme ça »'), h('ul', { class: 'refused' }, liked.map(line))] : []));
  }
  draw();
  const stop = subscribe(draw);
  return stop;
}
