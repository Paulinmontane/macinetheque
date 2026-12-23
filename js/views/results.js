// ============================================================================
//  Page de résultats (touche Entrée dans la barre de recherche) :
//  tous les films et séries trouvés, sous forme de grille.
// ============================================================================
import { formatRating } from '../rating.js';
import { h, isAbort } from '../utils.js';
import { searchAll, thumbnail } from '../catalog.js';
import { card, grid, skeletonGrid, emptyState, pageHeader, poster, nearLoader } from '../ui/cards.js';
import { findItem, getRating, state } from '../store.js';
import { addToListButton } from './lists.js';
import { findPages } from '../pages.js';
import { pageRows } from '../ui/pagerows.js';

export function renderResults(root, query) {
  const controller = new AbortController();
  const { signal } = controller;
  const body = h('div', {}, skeletonGrid(8));
  const note = h('p', { class: 'muted', hidden: true });
  const pages = findPages(query); // V8 : « Aller à » aussi ici, avant les films
  root.replaceChildren(pageHeader(`Résultats pour « ${query} »`),
    ...(pages.length ? [h('section', { class: 'goto', 'aria-label': 'Aller à' }, h('p', { class: 'settings__group-label' }, 'Aller à'), pageRows(pages)), h('p', { class: 'settings__group-label' }, 'Films et séries')] : []),
    note, body);
  // (après la V6) les cartes déjà dessinées sont gardées d'une source à l'autre (pas d'affiche
  // redemandée) et les affiches ne sont chargées qu'à l'approche de l'écran
  const near = nearLoader();
  const drawn = new Map(); // « source:id|titre|année|affiche » → carte

  const show = ({ results, pending, failed }) => {
    if (signal.aborted) return;
    if (failed.length) {
      note.hidden = false;
      note.textContent = `La recherche de ${failed.join(' et de ')} ne répond pas pour le moment : les résultats sont incomplets.`;
    }
    if (!results.length) {
      if (pending) return; // on garde les squelettes tant qu'une source cherche encore
      body.replaceChildren(emptyState({
        iconName: 'search',
        title: 'Aucun résultat',
        text: `Rien trouvé pour « ${query} ». Vérifie l’orthographe ou essaie le titre original.`,
      }));
      return;
    }
    body.replaceChildren(grid(results.map((item) => {
      const saved = findItem(item.source, item.source_id);
      const mine = saved && getRating(saved.id)?.rating;
      const key = [item.source, item.source_id, item.title, item.year, item.thumb_url || item.poster_url || '', mine || ''].join('|');
      if (drawn.has(key)) return drawn.get(key);
      const node = card(item, { defer: true, badge: mine ? `★ ${formatRating(mine)}` : null, meta: [item.year, item.countries?.[0]].filter(Boolean).join(' · '), action: state.v4 ? addToListButton(item, { compact: true }) : null });
      const box = node.querySelector('.poster');
      if (box?.load) near.watch(box, box.load);
      else if (!item.thumb_url && !item.poster_url && box) {
        // film Wikidata : l'affiche vient de Wikipédia, demandée quand la carte approche de l'écran
        near.watch(box, () => thumbnail(item, signal).then((url) => {
          if (url && box.isConnected) box.replaceWith(poster({ ...item, thumb_url: url }));
        }).catch(() => {}));
      }
      drawn.set(key, node);
      return node;
    })), ...(pending ? [h('p', { class: 'muted results__pending' }, h('span', { class: 'spinner' }), 'Recherche en cours…')] : []));
  };

  searchAll(query, signal, show).then(show).catch((error) => {
    if (isAbort(error)) return;
    body.replaceChildren(emptyState({
      iconName: 'search',
      title: 'Recherche indisponible',
      text: 'Les sources de films et de séries ne répondent pas pour le moment. Réessaie dans un instant.',
    }));
  });

  return () => { controller.abort(); near.stop(); };
}
