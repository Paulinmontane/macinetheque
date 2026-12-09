// ============================================================================
//  Liste « à voir » : même grille que la collection. Un clic sur « J'ai vu »
//  fait passer l'œuvre dans la collection et ouvre sa fiche pour la noter.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state, saveRating, removeFromWatchlist } from '../store.js';
import { card, lazyGrid, emptyState, pageHeader, itemUrl } from '../ui/cards.js';
import { releaseDates } from '../api/upcoming.js';
import { todayISO } from '../utils.js';

export function renderWatchlist(root) {
  const entries = [...state.watchlist.entries()]
    .map(([itemId, addedAt]) => ({ item: state.items.get(itemId), addedAt }))
    .filter((entry) => entry.item)
    .sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt))); // ajouts récents d'abord

  if (!entries.length) {
    root.replaceChildren(
      pageHeader('À voir'),
      emptyState({
        iconName: 'bookmark',
        title: 'Ta liste à voir est vide',
        text: 'Sur la fiche d’un film ou d’une série, clique sur « Ajouter à ma liste à voir » pour t’en souvenir plus tard.',
        action: h('button', { class: 'btn btn--primary', type: 'button', onClick: () => document.querySelector('.search__input')?.focus() }, 'Rechercher une œuvre'),
      }));
    return;
  }

  // Les cartes sont dessinées par paliers (voir lazyGrid) : une liste de plusieurs centaines d'œuvres s'affiche aussitôt.
  const built = new Map(); // id de l'œuvre → carte déjà dessinée
  const available = new Set(); // œuvres « Disponible » dont la carte n'est pas encore dessinée
  const markAvailable = (item) => {
    const cardEl = built.get(item.id);
    if (!cardEl) { available.add(item.id); return; }
    if (!cardEl.querySelector('.card__avail')) cardEl.querySelector('.card__poster')?.append(h('span', { class: 'card__avail' }, 'Disponible'));
  };
  const buildCard = ({ item }) => {
    const seen = h('button', { class: 'btn btn--small btn--primary', type: 'button' }, icon('check', 16), 'J’ai vu');
    seen.addEventListener('click', async () => {
      seen.disabled = true;
      try {
        // Marque l'œuvre comme vue aujourd'hui (ce qui la retire de la liste),
        // puis ouvre sa fiche directement sur les étoiles.
        await saveRating(item, {}, {});
        toast('Marqué comme vu — à toi de noter !');
        location.hash = `${itemUrl(item)}?noter=1`;
      } catch (error) {
        toast(`Impossible d’enregistrer : ${error.message}`, 'error');
        seen.disabled = false;
      }
    });
    const remove = h('button', { class: 'link link--small', type: 'button' }, 'Retirer');
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        await removeFromWatchlist(item.id);
        toast('Retiré de ta liste à voir');
        renderWatchlist(root);
      } catch (error) {
        toast(`Impossible de retirer : ${error.message}`, 'error');
        remove.disabled = false;
      }
    });
    const cardEl = card(item, { action: h('div', { class: 'card__actions' }, seen, remove) });
    built.set(item.id, cardEl);
    if (available.has(item.id)) markAvailable(item);
    return cardEl;
  };

  // Badge « Disponible » : film qui n'était pas encore sorti quand je l'ai ajouté, et qui l'est maintenant.
  // Ajouté après coup (la page ne l'attend pas) ; sans réponse de Wikidata, rien ne change.
  const qidOf = (item) => (item.source === 'wikidata' ? item.source_id : item.wikidata_id);
  const maybe = entries.filter((e) => e.item.type === 'film' && qidOf(e.item) && e.item.year >= Number(String(e.addedAt).slice(0, 4)));
  if (maybe.length) {
    releaseDates(maybe.map((e) => qidOf(e.item))).then((dates) => {
      const today = todayISO();
      for (const e of maybe) {
        const date = dates.get(qidOf(e.item));
        if (!date || date > today || date <= String(e.addedAt).slice(0, 10) || !root.isConnected) continue;
        markAvailable(e.item);
      }
    }).catch(() => {});
  }

  root.replaceChildren(
    pageHeader('À voir', `${entries.length} œuvre${entries.length > 1 ? 's' : ''} en attente`),
    ...lazyGrid(entries, buildCard).nodes);
}
