// ============================================================================
//  Listes personnalisées : « #/listes » (mes listes), « #/liste/<id> » (une
//  liste, réordonnable au glisser-déposer), « #/l/<jeton> » (page publique en
//  lecture seule, visible sans compte) et le bouton « Ajouter à une liste ».
// ============================================================================
import { h, svg, icon, listIcon as iconOfList, hasIcon, EMOJI_ICONS, toast } from '../utils.js';
import { state } from '../store.js';
import { SITE_URL } from '../supabase.js';
import { poster, itemUrl, typeLabel, emptyState, pageHeader } from '../ui/cards.js';
import { brand } from '../ui/logo.js';
import {
  fetchLists, createList, updateList, deleteList, fetchList, listIdsContaining, addToList,
  removeFromList, setPosition, addMember, removeMember, publicList,
} from '../lists.js';
import { loadFriendships } from '../friends.js';

// V7 : icônes fines au lieu des emojis (la clé de l'icône est enregistrée dans la colonne « emoji »)
const LIST_ICONS = [['film', 'Film'], ['popcorn', 'Pop-corn'], ['star', 'Étoile'], ['heart', 'Cœur'], ['laugh', 'Rire'], ['ghost', 'Fantôme'], ['rocket', 'Fusée'], ['globe', 'Monde'], ['masks', 'Théâtre'], ['tv', 'Télé'], ['flame', 'Flamme'], ['list', 'Liste']];

function migrationBanner() {
  return h('div', { class: 'banner' },
    h('p', {}, h('strong', {}, 'Une dernière étape pour activer les listes.')),
    h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v4.sql'), ' puis clique sur « Run ». Recharge ensuite cette page. Tes données ne sont pas touchées.'));
}

/** Petites icônes propres aux listes (points de saisie, liste). */
const dots = (d) => svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 3, 'stroke-linecap': 'round', 'aria-hidden': 'true', class: 'icon' }, svg('path', { d }));
const gripIcon = () => dots('M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01');
const listIcon = () => svg('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'aria-hidden': 'true', class: 'icon' }, svg('path', { d: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' }));

// ---------------------------------------------------------------------------
//  Petite fenêtre (mêmes styles que la notation rapide)
// ---------------------------------------------------------------------------
function openSheet(title, sub, ...content) {
  const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));
  const panel = h('div', { class: 'modal__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal__head' }, h('div', {}, h('h2', { class: 'modal__title' }, title), sub && h('p', { class: 'modal__sub' }, sub)), close),
    ...content);
  const modal = h('div', { class: 'modal' }, panel);
  const shut = () => {
    document.removeEventListener('keydown', onKey);
    modal.classList.remove('is-visible');
    setTimeout(() => modal.remove(), 220);
  };
  const onKey = (event) => { if (event.key === 'Escape') shut(); };
  document.addEventListener('keydown', onKey);
  modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
  close.addEventListener('click', shut);
  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.tabIndex = -1;
  panel.focus({ preventScroll: true });
  return { close: shut, panel };
}

/** Formulaire nom + icône + description (création ou modification). */
function openListForm({ list = null, onDone }) {
  const name = h('input', { class: 'input', type: 'text', maxlength: 80, value: list?.name || '', placeholder: 'ex. Soirées d’horreur', 'aria-label': 'Nom de la liste' });
  // icône choisie : clé (V7) ; un ancien emoji est converti en l'icône la plus proche
  let chosen = list?.emoji ? (hasIcon(list.emoji) ? list.emoji : EMOJI_ICONS[list.emoji] || 'list') : '';
  const desc = h('textarea', { class: 'input input--area', rows: 3, maxlength: 500, placeholder: 'Description (facultatif)', 'aria-label': 'Description' }, list?.description || '');
  const hint = h('p', { class: 'field__hint field__hint--error', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn btn--primary', type: 'submit' }, list ? 'Enregistrer' : 'Créer la liste');
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  const quick = h('div', { class: 'emojis', role: 'radiogroup', 'aria-label': 'Icône de la liste' });
  const paintIcons = () => quick.replaceChildren(...LIST_ICONS.map(([key, label]) => h('button', {
    class: 'emojis__btn', type: 'button', role: 'radio', 'aria-checked': String(chosen === key), 'aria-label': label,
    onClick: () => { chosen = chosen === key ? '' : key; paintIcons(); }, // un 2e appui retire l'icône
  }, icon(key, 20))));
  paintIcons();
  const form = h('form', { class: 'modal__form', novalidate: true },
    h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Nom'), name),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Icône (facultatif)'), quick),
    h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Description'), desc),
    hint,
    h('div', { class: 'modal__foot' }, cancel, save));
  const sheet = openSheet(list ? 'Modifier la liste' : 'Nouvelle liste', '', form);
  cancel.addEventListener('click', sheet.close);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!name.value.trim()) { hint.textContent = 'Donne un nom à ta liste.'; return; }
    save.disabled = true;
    try {
      const patch = { name: name.value, description: desc.value, emoji: chosen };
      const saved = list
        ? await updateList(list.id, { name: patch.name.trim(), description: patch.description.trim() || null, emoji: patch.emoji.trim() || null })
        : await createList(patch);
      sheet.close();
      onDone(saved);
    } catch (error) { hint.textContent = `Impossible d’enregistrer : ${error.message}`; save.disabled = false; }
  });
  name.focus();
}

/** Titre d'une liste : son icône fine (si elle en a une) puis son nom. */
const listTitle = (list) => [...(list.emoji ? [h('span', { class: 'list-icon', 'aria-hidden': 'true' }, iconOfList(list.emoji))] : []), list.name];

// ---------------------------------------------------------------------------
//  Bouton « Ajouter à une liste » (réutilisable sur toutes les pages)
// ---------------------------------------------------------------------------
/**
 * `item` : œuvre au format du site (source, source_id, type, title, year, poster_url).
 * Renvoie un bouton, ou null tant que la migration V4 n'est pas collée.
 * `compact: true` → bouton icône seule (pour les petites cartes).
 */
export function addToListButton(item, { compact = false } = {}) {
  if (!state.v4 || !item?.source || !item?.source_id) return null;
  const button = h('button', {
    class: compact ? 'btn btn--small btn--ghost list-add list-add--compact' : 'btn btn--small list-add', type: 'button',
    'aria-label': `Ajouter à une liste : ${item.title}`, title: 'Ajouter à une liste',
  }, listIcon(), compact ? null : 'Ajouter à une liste');
  button.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); openAddSheet(item); });
  return button;
}

async function openAddSheet(item) {
  const box = h('div', { class: 'picker' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement de tes listes…'));
  const sheet = openSheet('Ajouter à une liste', item.title, box);

  const add = async (list, row) => {
    row.disabled = true;
    try {
      const added = await addToList(list.id, item);
      toast(added ? `Ajouté à « ${list.name} »` : `Déjà dans « ${list.name} »`);
      sheet.close();
    } catch (error) { row.disabled = false; toast(`Impossible d’ajouter : ${error.message}`, 'error'); }
  };

  try {
    const [lists, contained] = await Promise.all([fetchLists(), listIdsContaining(item.source, item.source_id)]);
    const input = h('input', { class: 'input', type: 'text', maxlength: 80, placeholder: 'Nouvelle liste…', 'aria-label': 'Nom de la nouvelle liste' });
    const create = h('form', { class: 'social__row', novalidate: true }, input, h('button', { class: 'btn btn--primary', type: 'submit' }, icon('plus', 16), 'Créer'));
    create.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      try { const list = await createList({ name: input.value }); await add(list, create.querySelector('button')); } catch (error) { toast(`Impossible de créer la liste : ${error.message}`, 'error'); }
    });
    box.replaceChildren(
      ...(lists.length ? [h('ul', { class: 'picker__list' }, lists.map((list) => {
        const has = contained.has(list.id);
        const row = h('button', { class: `picker__row${has ? ' is-in' : ''}`, type: 'button', 'aria-label': `${list.name}${has ? ' (déjà dedans)' : ''}` },
          h('span', { class: 'picker__name' }, listTitle(list)),
          h('span', { class: 'muted' }, has ? 'Déjà dedans' : `${list.count} œuvre${list.count > 1 ? 's' : ''}`),
          has ? icon('check', 16) : null);
        row.addEventListener('click', () => add(list, row));
        return h('li', {}, row);
      }))] : [h('p', { class: 'muted' }, 'Tu n’as pas encore de liste : crée la première ci-dessous.')]),
      create);
  } catch (error) {
    box.replaceChildren(h('p', { class: 'field__hint field__hint--error' }, `Impossible de charger tes listes : ${error.message}`));
  }
}

// ---------------------------------------------------------------------------
//  Page « Mes listes »
// ---------------------------------------------------------------------------
export function renderLists(root) {
  const head = pageHeader('Mes listes', 'Rassemble des films et des séries comme tu veux, et partage-les.', ['#/reglages', 'Réglages']);
  if (!state.v4) { root.replaceChildren(head, migrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', {}, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  const newButton = h('button', { class: 'btn btn--primary', type: 'button', onClick: () => openListForm({ onDone: (list) => { location.hash = `#/liste/${list.id}`; } }) }, icon('plus', 16), 'Nouvelle liste');
  root.replaceChildren(head, h('div', { class: 'settings__actions lists__bar' }, newButton, h('a', { class: 'btn', href: '#/amis' }, 'Mes amis')), body);

  fetchLists().then((lists) => {
    if (!alive) return;
    if (!lists.length) {
      body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Aucune liste pour le moment', text: 'Crée ta première liste : « Soirées d’horreur », « À voir en famille »…' }));
      return;
    }
    body.replaceChildren(h('div', { class: 'listgrid' }, lists.map((list) => h('a', { class: 'listcard', href: `#/liste/${list.id}` },
      h('div', { class: 'listcard__covers', 'aria-hidden': 'true' },
        list.covers.length ? list.covers.map((url) => h('img', { loading: 'lazy', alt: '', src: url })) : h('span', { class: 'listcard__emoji' }, iconOfList(list.emoji || 'film', 34))),
      h('div', { class: 'listcard__body' },
        h('h2', { class: 'listcard__name' }, listTitle(list)),
        h('p', { class: 'muted' }, `${list.count} œuvre${list.count > 1 ? 's' : ''}`),
        h('div', { class: 'chips' },
          ...(list.visibility === 'link' ? [h('span', { class: 'chip' }, 'Partagée par lien')] : []),
          ...(!list.mine ? [h('span', { class: 'chip' }, 'Collaborative')] : [])))))));
  }).catch((error) => {
    if (!alive) return;
    body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Listes indisponibles', text: `Impossible de charger tes listes : ${error.message}` }));
  });
  return () => { alive = false; };
}

// ---------------------------------------------------------------------------
//  Page d'une liste
// ---------------------------------------------------------------------------
export function renderList(root, listId) {
  const back = h('a', { class: 'back', href: '#/listes' }, icon('back', 18), 'Mes listes');
  if (!state.v4) { root.replaceChildren(back, migrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(back, body);
  let cleanupDrag = () => {};
  // mes amis (pour « Inviter un ami ») : demandés tout de suite, en même temps que la liste
  const friendsRequest = loadFriendships();
  friendsRequest.catch(() => {}); // l'erreur est affichée plus bas ; ici on évite seulement un « rejet non géré »

  async function load() {
    try {
      const list = await fetchList(listId);
      if (!alive) return;
      if (!list) {
        body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste introuvable', text: 'Elle a peut-être été supprimée, ou tu n’y as pas accès.', action: h('a', { class: 'btn', href: '#/listes' }, 'Mes listes') }));
        return;
      }
      draw(list);
    } catch (error) {
      if (alive) body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste indisponible', text: `Impossible de charger cette liste : ${error.message}` }));
    }
  }

  function draw(list) {
    cleanupDrag();
    const positions = new Map(list.items.map((i) => [i.id, i.position]));
    const rowsBox = h('ul', { class: 'lrows' });

    const row = (item) => {
      const handle = h('button', { class: 'lrow__handle', type: 'button', 'aria-label': `Déplacer ${item.title} (flèches haut et bas du clavier)`, title: 'Glisser pour déplacer' }, gripIcon());
      const remove = h('button', { class: 'icon-btn lrow__remove', type: 'button', 'aria-label': `Retirer ${item.title} de la liste`, title: 'Retirer' }, icon('close', 18));
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try { await removeFromList(item.id); node.remove(); positions.delete(item.id); syncEmpty(); toast(`« ${item.title} » retiré de la liste`); } catch (error) { remove.disabled = false; toast(`Impossible de retirer : ${error.message}`, 'error'); }
      });
      const node = h('li', { class: 'lrow', dataset: { id: String(item.id) } },
        handle,
        h('a', { class: 'lrow__poster', href: itemUrl(item), tabindex: '-1', 'aria-hidden': 'true' }, poster(item)),
        h('div', { class: 'lrow__text' },
          h('a', { class: 'lrow__title', href: itemUrl(item) }, item.title),
          h('p', { class: 'muted' }, [typeLabel(item), item.year].filter(Boolean).join(' · '))),
        remove);
      return node;
    };
    rowsBox.replaceChildren(...list.items.map(row));
    const empty = h('p', { class: 'muted lrows__empty' }, 'Cette liste est vide. Ajoute des films et des séries avec le bouton « Ajouter à une liste » sur leur fiche, dans les résultats de recherche ou dans « Pour toi ».');
    const syncEmpty = () => { empty.hidden = rowsBox.children.length > 0; };
    syncEmpty();

    cleanupDrag = enableDrag(rowsBox, positions, (message) => { toast(message, 'error'); load(); });

    // -------- partage par lien (propriétaire)
    const shareUrl = `${SITE_URL}#/l/${list.share_token}`;
    const sharePanel = () => {
      if (!list.mine) return null;
      const linkBox = h('div', { class: 'social__row', hidden: list.visibility !== 'link' },
        h('input', { class: 'input', type: 'text', readonly: true, value: shareUrl, 'aria-label': 'Lien de partage' }),
        h('button', { class: 'btn', type: 'button', onClick: async () => {
          try { if (navigator.share) { await navigator.share({ title: list.name, url: shareUrl }); return; } } catch (error) { if (error?.name === 'AbortError') return; }
          try { await navigator.clipboard.writeText(shareUrl); toast('Lien copié'); } catch { toast(`Copie ce lien : ${shareUrl}`); }
        } }, icon('share', 16), 'Partager'));
      const toggle = h('input', { type: 'checkbox', class: 'switch__input', checked: list.visibility === 'link' || null });
      toggle.addEventListener('change', async () => {
        toggle.disabled = true;
        try {
          const saved = await updateList(list.id, { visibility: toggle.checked ? 'link' : 'private' });
          list.visibility = saved.visibility;
          linkBox.hidden = list.visibility !== 'link';
          toast(toggle.checked ? 'Liste visible par toute personne ayant le lien' : 'Liste de nouveau privée');
        } catch (error) { toggle.checked = !toggle.checked; toast(`Impossible de changer : ${error.message}`, 'error'); }
        toggle.disabled = false;
      });
      return h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, 'Partage'),
        h('label', { class: 'switch' }, h('span', { class: 'switch__label' }, 'Partageable avec un lien (lecture seule, sans compte)'), toggle, h('span', { class: 'switch__track', 'aria-hidden': 'true' })),
        linkBox);
    };

    // -------- collaboration avec des amis
    const membersPanel = () => {
      const pick = h('select', { class: 'select', 'aria-label': 'Inviter un ami', hidden: true });
      const invite = h('button', { class: 'btn', type: 'button', hidden: true }, 'Inviter');
      const hint = h('p', { class: 'muted', hidden: !list.mine }, h('span', { class: 'spinner' }), 'Chargement de tes amis…');
      const people = h('ul', { class: 'people' }, list.members.map((m) => {
        const mine = m.id === state.user.id;
        const out = h('button', { class: 'btn btn--small btn--ghost', type: 'button' }, mine ? 'Quitter la liste' : 'Retirer');
        out.addEventListener('click', async () => {
          out.disabled = true;
          try { await removeMember(list.id, m.id); if (mine) { location.hash = '#/listes'; } else load(); } catch (error) { out.disabled = false; toast(`Impossible : ${error.message}`, 'error'); }
        });
        return h('li', { class: 'person' }, h('div', { class: 'person__avatar', 'aria-hidden': 'true' }, (m.pseudo[0] || '?').toLocaleUpperCase('fr')), h('div', { class: 'person__name' }, m.pseudo),
          h('div', { class: 'person__actions' }, ...(list.mine || mine ? [out] : [])));
      }));
      if (list.mine) {
        friendsRequest.then(({ friends }) => {
          if (!alive) return;
          const free = friends.filter((f) => !list.members.some((m) => m.id === f.id));
          if (!free.length) { hint.textContent = friends.length ? 'Tous tes amis participent déjà.' : 'Ajoute d’abord des amis (page Amis) pour partager cette liste avec eux.'; return; }
          pick.replaceChildren(...free.map((f) => h('option', { value: f.id }, f.pseudo)));
          pick.hidden = false; invite.hidden = false; hint.hidden = true;
        }).catch(() => { hint.textContent = 'Amis indisponibles pour le moment.'; });
        invite.addEventListener('click', async () => {
          invite.disabled = true;
          try { await addMember(list.id, pick.value); toast('Ami invité : il peut maintenant ajouter des œuvres'); load(); } catch (error) { invite.disabled = false; toast(`Impossible d’inviter : ${error.message}`, 'error'); }
        });
      }
      if (!list.mine && !list.members.length) return null;
      return h('section', { class: 'panel' },
        h('h2', { class: 'panel__title' }, 'Liste collaborative'),
        h('p', { class: 'panel__sub' }, list.mine ? 'Invite un ami : il pourra ajouter, retirer et réordonner des œuvres.' : `Liste de ${list.owner} : tu peux y ajouter des œuvres.`),
        ...(list.members.length ? [people] : []),
        ...(list.mine ? [h('div', { class: 'social__row' }, pick, invite), hint] : []));
    };

    // -------- renommer / supprimer (double confirmation)
    const manage = () => !list.mine ? null : h('div', { class: 'settings__actions' },
      h('button', { class: 'btn btn--small', type: 'button', onClick: () => openListForm({ list, onDone: load }) }, 'Renommer / modifier'),
      h('button', { class: 'btn btn--small btn--danger', type: 'button', onClick: async () => {
        if (!confirm(`Supprimer la liste « ${list.name} » ?`)) return;
        if (!confirm('Vraiment ? Cette action est définitive : la liste sera perdue pour toi et pour ceux qui y participent.')) return;
        try { await deleteList(list.id); toast('Liste supprimée'); location.hash = '#/listes'; } catch (error) { toast(`Impossible de supprimer : ${error.message}`, 'error'); }
      } }, icon('trash', 16), 'Supprimer'));

    body.replaceChildren(
      h('header', { class: 'page-head' },
        h('h1', { class: 'page-title' }, listTitle(list)),
        ...(list.description ? [h('p', { class: 'page-sub' }, list.description)] : []),
        h('p', { class: 'page-sub' }, `${list.mine ? 'Ma liste' : `Liste de ${list.owner}`} · ${list.items.length} œuvre${list.items.length > 1 ? 's' : ''}`)),
      h('section', { class: 'panel' },
        h('p', { class: 'panel__sub lrows__help' }, 'Glisse la poignée ⋮⋮ (au doigt ou à la souris) pour changer l’ordre.'),
        rowsBox, empty),
      ...[sharePanel(), membersPanel()].filter(Boolean),
      ...(list.mine ? [manage()] : []));
  }

  load();
  return () => { alive = false; cleanupDrag(); };
}

// ---------------------------------------------------------------------------
//  Glisser-déposer (Pointer Events : souris, doigt, stylet) + clavier
// ---------------------------------------------------------------------------
/** Calcule la position d'une ligne placée entre deux voisines. */
function positionBetween(prev, next) {
  if (prev == null && next == null) return 1;
  if (prev == null) return next - 1;
  if (next == null) return prev + 1;
  return (prev + next) / 2;
}

function enableDrag(rowsBox, positions, onError) {
  let drag = null;
  let scrollTimer = 0;
  const idOf = (row) => Number(row.dataset.id);

  /** Enregistre la nouvelle place d'une ligne d'après ses voisines dans la page. */
  async function commit(row) {
    const prev = row.previousElementSibling ? positions.get(idOf(row.previousElementSibling)) : null;
    const next = row.nextElementSibling ? positions.get(idOf(row.nextElementSibling)) : null;
    const id = idOf(row);
    if (prev != null && next != null && !(prev < positionBetween(prev, next) && positionBetween(prev, next) < next)) {
      // écart trop petit pour un nombre à virgule : on renumérote toute la liste
      const rows = [...rowsBox.children];
      try {
        await Promise.all(rows.map((r, index) => { positions.set(idOf(r), index + 1); return setPosition(idOf(r), index + 1); }));
      } catch (error) { onError(`Ordre non enregistré : ${error.message}`); }
      return;
    }
    const position = positionBetween(prev, next);
    if (position === positions.get(id)) return;
    positions.set(id, position);
    try { await setPosition(id, position); } catch (error) { onError(`Ordre non enregistré : ${error.message}`); }
  }

  function onDown(event) {
    const handle = event.target.closest?.('.lrow__handle');
    if (!handle || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const row = handle.closest('.lrow');
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    drag = { row, handle, y: event.clientY, pointerId: event.pointerId, before: row.nextElementSibling };
    row.classList.add('is-dragging');
    // écoute sur la fenêtre : déplacer la ligne dans la page peut faire perdre la capture au doigt
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    const tick = () => { // défilement automatique près des bords de l'écran
      if (!drag) return;
      if (drag.y < 90) window.scrollBy(0, -12); else if (drag.y > window.innerHeight - 90) window.scrollBy(0, 12);
      place();
      scrollTimer = requestAnimationFrame(tick);
    };
    scrollTimer = requestAnimationFrame(tick);
  }

  /** Place la ligne glissée devant la première voisine dont le milieu est sous le doigt. */
  function place() {
    const { row, y } = drag;
    const others = [...rowsBox.children].filter((r) => r !== row);
    const target = others.find((r) => { const box = r.getBoundingClientRect(); return y < box.top + box.height / 2; }) || null;
    if (target !== row.nextElementSibling) rowsBox.insertBefore(row, target);
  }

  function onMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.y = event.clientY;
    place();
  }

  function onUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { row, handle, before } = drag;
    cancelAnimationFrame(scrollTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    row.classList.remove('is-dragging');
    try { handle.releasePointerCapture(event.pointerId); } catch { /* déjà relâché */ }
    drag = null;
    if (event.type === 'pointercancel') { rowsBox.insertBefore(row, before); return; }
    if (row.nextElementSibling !== before) commit(row);
  }

  function onKey(event) {
    const handle = event.target.closest?.('.lrow__handle');
    if (!handle || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const row = handle.closest('.lrow');
    if (event.key === 'ArrowUp' && row.previousElementSibling) rowsBox.insertBefore(row, row.previousElementSibling);
    else if (event.key === 'ArrowDown' && row.nextElementSibling) rowsBox.insertBefore(row, row.nextElementSibling.nextElementSibling);
    else return;
    handle.focus();
    commit(row);
  }

  rowsBox.addEventListener('pointerdown', onDown);
  rowsBox.addEventListener('keydown', onKey);
  return () => {
    cancelAnimationFrame(scrollTimer); drag = null;
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
  };
}

// ---------------------------------------------------------------------------
//  Page publique (lecture seule)
// ---------------------------------------------------------------------------
/**
 * Affiche une liste partagée par lien. `links: true` (connecté) rend les titres
 * cliquables vers les fiches ; sinon c'est une page de lecture pure.
 */
export function renderPublicList(root, token, { links = false } = {}) {
  let alive = true;
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement de la liste…'));
  root.replaceChildren(body);
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token);
  (valid ? publicList(token) : Promise.resolve(null)).then((data) => {
    if (!alive) return;
    if (!data) {
      body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste introuvable', text: 'Ce lien n’est plus valide, ou son propriétaire a arrêté de partager la liste.' }));
      return;
    }
    const items = data.items || [];
    const tile = (item) => {
      const inner = [
        h('div', { class: 'card__poster' }, poster(item), h('span', { class: 'card__type' }, typeLabel(item))),
        h('h2', { class: 'card__title' }, item.title),
        h('p', { class: 'card__meta' }, item.year || ' '),
      ];
      return h('article', { class: 'card' }, links
        ? h('a', { class: 'card__link', href: itemUrl(item) }, inner)
        : h('div', { class: 'card__link card__link--static' }, inner));
    };
    body.replaceChildren(
      h('header', { class: 'page-head' },
        h('h1', { class: 'page-title' }, listTitle(data)),
        ...(data.description ? [h('p', { class: 'page-sub' }, data.description)] : []),
        h('p', { class: 'page-sub' }, `Une liste de ${data.owner} · ${items.length} œuvre${items.length > 1 ? 's' : ''}`)),
      items.length ? h('div', { class: 'grid' }, items.map(tile)) : h('p', { class: 'muted' }, 'Cette liste est vide pour le moment.'));
  }).catch((error) => {
    if (!alive) return;
    console.error(error);
    body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste indisponible', text: 'Impossible de charger cette liste pour le moment. Réessaie dans un instant.' }));
  });
  return () => { alive = false; };
}

/** Page publique complète (hors connexion) : logo, liste, lien « Se connecter ». */
export function renderPublicPage(app, token) {
  const content = h('main', { class: 'public__main' });
  app.replaceChildren(h('div', { class: 'public' },
    h('header', { class: 'public__bar' }, brand({ href: '#/' }), h('a', { class: 'btn btn--small', href: '#/' }, 'Se connecter')),
    content));
  return renderPublicList(content, token);
}
