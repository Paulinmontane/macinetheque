// ============================================================================
//  Portes (V8, rangement) : des raccourcis vers des pages rangées ailleurs,
//  posés là où on les cherche. Les pages ne changent pas de place.
//    Collection  : À voir, Mes listes, Importer
//    Suggestions : Idées écartées, Mes goûts
//    Stats       : Objectifs, Badges
//  Le retour ramène au raccourci d'où l'on vient (js/ui/cards.js, backLink).
// ============================================================================
import { h, icon } from '../utils.js';
import { state } from '../store.js';
import { countLists, lastListCount } from '../lists.js';
import { goalStatuses } from '../goals.js';
import { badgeCount } from '../views/badges.js';

/** Une porte : { node, setCount(n) } ; le compteur n'apparaît qu'au-dessus de 0. */
export function door(label, href, { count = 0, onClick = null } = {}) {
  const number = h('span', { class: 'door__count' });
  const node = h('a', { class: 'door', href, ...(onClick ? { onClick } : {}) }, h('span', { class: 'door__label' }, label));
  const setCount = (n) => {
    number.textContent = n ? String(n) : '';
    if (n) { if (!number.isConnected && number.parentNode !== node) node.append(number); } else number.remove();
  };
  setCount(count);
  return { node, setCount };
}

// ---------------------------------------------------------------------------
//  « À voir » est un sous-onglet de Pour toi : ouverte depuis la Collection, elle affiche
//  en plus un lien « Collection » (retenu dans l'entrée de l'historique : il est toujours là
//  si on ouvre une fiche puis qu'on revient).
// ---------------------------------------------------------------------------
let opening = null;
const plainClick = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Lien « ‹ Collection » d'une page ouverte par une porte, sinon null. */
export function doorBack(hash) {
  if (opening?.to === hash) {
    try { history.replaceState({ ...(history.state && typeof history.state === 'object' ? history.state : {}), mcDoor: opening }, ''); } catch { /* rien */ }
  }
  opening = null;
  const from = history.state?.mcDoor;
  if (!from || from.to !== hash) return null;
  const link = h('a', { class: 'back', href: from.href }, icon('back', 18), from.label);
  link.addEventListener('click', (event) => { if (plainClick(event)) { event.preventDefault(); history.back(); } });
  return link;
}

/** Collection : une ligne de raccourcis sous le titre. */
export function collectionDoors() {
  const lists = door('Mes listes', '#/listes', { count: lastListCount() || 0 });
  if (state.v4) countLists().then((n) => lists.setCount(n)).catch(() => {}); // (hors ligne : sans compteur)
  const watch = door('À voir', '#/a-voir', { count: state.watchlist.size, onClick: (event) => { if (plainClick(event)) opening = { to: '#/a-voir', href: '#/', label: 'Collection' }; } });
  return h('nav', { class: 'doors', 'aria-label': 'Raccourcis' }, watch.node, lists.node, door('Importer', '#/importer').node);
}

/** Stats : deux cartes, avec ce qu'il y a dedans. */
export function statsDoors() {
  const card = (href, iconName, title, text) => h('a', { class: 'door-card', href },
    h('span', { class: 'door-card__icon' }, icon(iconName, 20)),
    h('span', { class: 'door-card__text' }, h('strong', {}, title), h('span', {}, text)),
    icon('chevron', 16));
  const goals = goalStatuses().length;
  const films = Number(state.prefs?.goal?.films) || 0;
  const { got, all } = badgeCount();
  return h('nav', { class: 'door-cards', 'aria-label': 'Raccourcis' },
    state.social ? card('#/objectifs', 'target', 'Objectifs', goals ? `${goals} en cours` : 'Aucun pour l’instant')
      : card('#/reglages/objectif', 'target', 'Objectif', films ? `${films} films cette année` : 'Aucun pour l’instant'),
    card('#/badges', 'medal', 'Badges', `${got} sur ${all} obtenu${got > 1 ? 's' : ''}`));
}
