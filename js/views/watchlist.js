// ============================================================================
//  Liste « à voir » : même grille que la collection. Un clic sur « J'ai vu »
//  fait passer l'œuvre dans la collection et ouvre sa fiche pour la noter.
// ============================================================================
import { h, icon, toast } from '../utils.js';
import { state, saveRating, removeFromWatchlist, addToWatchlist } from '../store.js';
import { swipeable } from '../ui/swipe.js';
import { undoBar } from '../ui/reactions.js';
import { card, lazyGrid, emptyState, pageHeader, itemUrl } from '../ui/cards.js';
import { doorBack } from '../ui/doors.js';
import { releaseDates } from '../api/upcoming.js';
import { todayISO, isAbort } from '../utils.js';
import * as watch from '../watch.js';
import { fillCinemaBanner } from '../cinema.js';

// « Seulement mes abonnements » : gardé tant que l'onglet reste ouvert
let onlyMine = false;
let leavePrevious = null; // nettoyage du dessin précédent (la page se redessine après « Retirer »)
let shownCount = 0; // cartes déjà dessinées : on en redessine autant (après « Retirer », au retour d'une fiche) pour garder la position

export function renderWatchlist(root) {
  leavePrevious?.();
  const controller = new AbortController();
  const { signal } = controller;
  const all = [...state.watchlist.entries()]
    .map(([itemId, addedAt]) => ({ item: state.items.get(itemId), addedAt }))
    .filter((entry) => entry.item)
    .sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt))); // ajouts récents d'abord
  let entries = all;
  const back = doorBack('#/a-voir'); // ouverte par le raccourci de la Collection : le retour y ramène (V8)

  if (!entries.length) {
    root.replaceChildren(
      ...(back ? [back] : []),
      pageHeader('À voir', 'Ce que tu veux regarder plus tard.'),
      emptyState({
        iconName: 'bookmark',
        title: 'Ta liste à voir est vide',
        text: 'Sur la fiche d’un film ou d’une série, clique sur « Ajouter à ma liste à voir » pour t’en souvenir plus tard.',
        action: h('button', { class: 'btn btn--primary', type: 'button', onClick: () => document.querySelector('.search__input')?.focus() }, 'Rechercher une œuvre'),
      }));
    leavePrevious = () => controller.abort();
    return leaveLatest;
  }

  // ---- où regarder (avec TMDB) : pastille de plateformes sur chaque carte, et filtre « Seulement mes abonnements »
  const where = watch.available();
  const availability = new Map(); // id de l'œuvre → plateformes connues
  const near = where && typeof IntersectionObserver === 'function' ? new IntersectionObserver((seen) => {
    for (const hit of seen) { if (hit.isIntersecting) { near.unobserve(hit.target); jobs.get(hit.target)?.(); } }
  }, { rootMargin: '300px' }) : null;
  const jobs = new WeakMap();
  /** Plateformes d'une œuvre (mémoire de la page, sinon TMDB). */
  const platforms = async (item) => {
    if (!availability.has(item.id)) availability.set(item.id, await watch.providersOf(item, { signal }));
    return availability.get(item.id);
  };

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
        const copy = { ...item }; // (sa date d'ajout aussi : « Annuler » la remet à sa place)
        const addedAt = state.watchlist.get(item.id);
        await removeFromWatchlist(item.id);
        renderWatchlist(root);
        // V7 : « Annuler » pendant quelques secondes (comme en glissant la carte)
        undoBar(`Retiré de À voir · ${item.title}`, async () => { await addToWatchlist(copy, { addedAt }); renderWatchlist(root); });
      } catch (error) {
        toast(`Impossible de retirer : ${error.message}`, 'error');
        remove.disabled = false;
      }
    });
    const cardEl = card(item, { action: h('div', { class: 'card__actions' }, seen, remove) });
    if (where) {
      const slot = h('div', { class: 'card__where' });
      cardEl.insertBefore(slot, cardEl.lastElementChild);
      const fill = () => platforms(item).then((data) => { const badge = watch.whereBadge(data); if (badge && slot.isConnected) slot.replaceChildren(badge); }).catch(() => { /* sans réponse : pas de pastille */ });
      if (near) { jobs.set(cardEl, fill); near.observe(cardEl); } else fill();
    }
    built.set(item.id, cardEl);
    if (available.has(item.id)) markAvailable(item);
    // V7 : glisser la carte vers la gauche (téléphone) la retire de la liste, avec « Annuler »
    return swipeable(cardEl, {
      left: {
        label: 'Retirer', iconName: 'trash',
        run: async () => {
          const copy = { ...item };
          const addedAt = state.watchlist.get(item.id);
          await removeFromWatchlist(item.id);
          renderWatchlist(root);
          undoBar(`Retiré de À voir · ${item.title}`, async () => { await addToWatchlist(copy, { addedAt }); renderWatchlist(root); });
        },
      },
    });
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

  const grid = h('div', { class: 'watch-grid' });
  const note = h('p', { class: 'reco-note', 'aria-live': 'polite', hidden: true });
  let drawn = null;
  const title = () => `${entries.length} œuvre${entries.length > 1 ? 's' : ''} en attente`;
  const head = h('div', {});
  const paintHead = (text) => head.replaceChildren(...(back ? [back] : []), pageHeader('À voir', text || title()));

  /** Dessine la grille (par paliers) avec les œuvres de `entries`. */
  function drawGrid() {
    drawn?.stop();
    built.clear();
    drawn = lazyGrid(entries, buildCard, { startAt: shownCount, onShown: (n) => { shownCount = n; } });
    grid.replaceChildren(...drawn.nodes);
  }

  // barre du filtre : seulement avec TMDB
  const mine = watch.myProviders();
  const toggle = h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(onlyMine) }, 'Seulement ce que je peux regarder');
  const filterBar = !where ? null : mine.length
    ? h('div', { class: 'watch-filter' }, toggle, h('span', { class: 'muted' }, `Tes abonnements : ${mine.map((entry) => entry.name).join(', ')}.`))
    : h('p', { class: 'watch-filter muted' }, 'Indique tes abonnements (Netflix, Prime Video…) dans ', h('a', { href: '#/reglages' }, 'les Réglages'), ' pour ne voir ici que ce que tu peux regarder.');

  async function apply() {
    toggle.setAttribute('aria-pressed', String(onlyMine));
    if (!onlyMine) {
      entries = all; note.hidden = true; paintHead(); drawGrid();
      return;
    }
    // il faut connaître les plateformes de TOUTES les œuvres : on les demande (6 à la fois, mémorisées 3 jours)
    note.hidden = false;
    let done = 0;
    note.replaceChildren(h('span', { class: 'spinner' }), `Vérification des plateformes… 0/${all.length}`);
    await Promise.all(all.map((entry) => platforms(entry.item).catch((error) => { if (isAbort(error)) throw error; }).finally(() => { done += 1; if (note.isConnected) note.replaceChildren(h('span', { class: 'spinner' }), `Vérification des plateformes… ${done}/${all.length}`); })));
    if (signal.aborted || !onlyMine) return;
    entries = all.filter((entry) => availability.has(entry.item.id) && watch.availableForMe(availability.get(entry.item.id)));
    const hidden = all.length - entries.length;
    note.replaceChildren(`${entries.length} sur ${all.length} disponible${entries.length > 1 ? 's' : ''} avec tes abonnements ou gratuitement.${hidden ? ` Les ${hidden} autres sont masquées (non disponibles, ou disponibilité inconnue).` : ''}`);
    paintHead(`${entries.length} œuvre${entries.length > 1 ? 's' : ''} que tu peux regarder`);
    drawGrid();
  }
  toggle.addEventListener('click', () => { onlyMine = !onlyMine; shownCount = 0; apply().catch((error) => { if (!isAbort(error)) console.warn('[À voir] filtre impossible :', error.message); }); });

  paintHead();
  const cinema = h('div', { class: 'cine-slot' }); // V8 : « Dune est au cinéma » (rempli après coup, ou vide)
  root.replaceChildren(cinema, head, ...(filterBar ? [filterBar] : []), note, grid);
  fillCinemaBanner(cinema, all, { signal });
  if (onlyMine && mine.length) apply().catch(() => {}); else { onlyMine = false; drawGrid(); }
  leavePrevious = () => { controller.abort(); near?.disconnect(); drawn?.stop(); };
  return leaveLatest;
}

/** Nettoyage donné au routeur : il garde la fonction du 1er dessin, mais la page a pu se redessiner (« Retirer ») depuis. */
function leaveLatest() { leavePrevious?.(); leavePrevious = null; }
