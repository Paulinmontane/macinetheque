// ============================================================================
//  Listes personnalisées : « #/listes » (mes listes et celles reçues d'un ami),
//  « #/liste/<id> » (une liste, réordonnable au glisser-déposer ; en lecture
//  seule avec « À voir » quand elle vient d'un ami), la feuille « Partager avec
//  des amis » (amis inscrits seulement) et le bouton « Ajouter à une liste ».
//  V7 : plus de lien public ; « #/l/<jeton> » dit seulement que le lien n'est plus valide.
// ============================================================================
import { h, svg, icon, listIcon as iconOfList, hasIcon, EMOJI_ICONS, toast } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, subscribe, findItem, ratingsOf, isInWatchlist, addToWatchlist } from '../store.js';
import { poster, itemUrl, typeLabel, emptyState, pageHeader, backLink } from '../ui/cards.js';
import { brand } from '../ui/logo.js';
import {
  fetchLists, createList, updateList, deleteList, fetchList, listIdsContaining, addToList,
  removeFromList, setPosition, addMember, removeMember, publicList,
} from '../lists.js';
import { loadFriendships } from '../friends.js';
import { showThenRefresh } from '../remember.js';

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
    vanish(modal);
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
    const [all, contained] = await Promise.all([fetchLists(), listIdsContaining(item.source, item.source_id)]);
    const lists = all.filter((list) => list.mine); // (la liste d'un ami se lit seulement : la base refuserait l'ajout)
    const input = h('input', { class: 'input', type: 'text', maxlength: 80, placeholder: 'Nouvelle liste…', 'aria-label': 'Nom de la nouvelle liste' });
    const send = h('button', { class: 'btn btn--primary', type: 'submit' }, icon('plus', 16), 'Créer');
    const create = h('form', { class: 'social__row', novalidate: true }, input, send);
    create.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (send.disabled || !input.value.trim()) return; // (double appui : une seule liste)
      send.disabled = true;
      try { const list = await createList({ name: input.value }); await add(list, send); } catch (error) { send.disabled = false; toast(`Impossible de créer la liste : ${error.message}`, 'error'); }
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
/** Aperçu d'une liste : 4 petites affiches en carré (ou son icône). */
function covers(list) {
  const urls = list.covers || [];
  if (!urls.length) return h('span', { class: 'lcov lcov--icon', 'aria-hidden': 'true' }, iconOfList(list.emoji || 'film', 24));
  return h('span', { class: 'lcov', 'aria-hidden': 'true' }, ...[0, 1, 2, 3].map((i) => (urls[i] ? h('img', { loading: 'lazy', alt: '', src: urls[i] }) : h('i'))));
}

/** Une ligne « liste » (façon Réglages de l'iPhone) : aperçu, nom, détail, chevron. */
function listRow(list) {
  const detail = list.mine
    ? `${list.count} œuvre${list.count > 1 ? 's' : ''} · ${list.shared ? `partagée avec ${list.shared} ami${list.shared > 1 ? 's' : ''}` : 'privée'}`
    : `De ${list.owner} · ${list.count} œuvre${list.count > 1 ? 's' : ''}`;
  return h('a', { class: 'lrowlink', href: `#/liste/${list.id}` },
    covers(list),
    h('span', { class: 'lrowlink__text' }, h('strong', {}, ...listTitle(list)), h('span', {}, detail)),
    icon('chevron', 16));
}

export function renderLists(root) {
  const head = pageHeader('Mes listes', 'Rassemble des films et des séries comme tu veux, et partage-les à tes amis.', ['#/reglages', 'Réglages']);
  if (!state.v4) { root.replaceChildren(head, migrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', {}, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  const createOne = () => openListForm({ onDone: (list) => { location.hash = `#/liste/${list.id}`; } });
  const newButton = h('button', { class: 'btn btn--primary', type: 'button', onClick: createOne }, icon('plus', 16), 'Nouvelle liste');
  root.replaceChildren(head, h('div', { class: 'settings__actions lists__bar' }, newButton), body);

  // déjà ouverte pendant cette visite : affichée tout de suite, à la même place, puis relue (js/remember.js)
  showThenRefresh('listes', fetchLists, (lists) => {
    if (!alive) return;
    const mine = lists.filter((l) => l.mine);
    const received = lists.filter((l) => !l.mine);
    newButton.hidden = !mine.length; // (page vide : un seul bouton, dans l'explication)
    const note = h('p', { class: 'muted lists__note' }, 'Une liste ne se partage qu’à des amis inscrits sur le site. Il n’y a pas de lien public.');
    body.replaceChildren(
      h('section', { class: 'lists__group', 'aria-label': 'Mes listes' },
        h('h2', { class: 'lists__label' }, 'Mes listes'),
        mine.length ? h('div', { class: 'lists__rows' }, mine.map(listRow))
          : emptyState({ iconName: 'list', title: 'Aucune liste pour le moment', text: 'Une liste rassemble des films et des séries sur un thème : « Films d’horreur préférés », « Pour une soirée pluie »… Tu peux la partager avec un ami.',
            action: h('button', { class: 'btn btn--primary', type: 'button', onClick: createOne }, icon('plus', 16), 'Créer ma première liste') })),
      ...(received.length ? [h('section', { class: 'lists__group', 'aria-label': 'Reçues d’un ami' },
        h('h2', { class: 'lists__label' }, received.length > 1 ? 'Reçues de tes amis' : 'Reçue d’un ami'),
        h('div', { class: 'lists__rows' }, received.map(listRow)))] : []),
      note);
  }).catch((error) => {
    if (!alive) return;
    body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Listes indisponibles', text: `Impossible de charger tes listes : ${error.message}` }));
  });
  return () => { alive = false; };
}

// ---------------------------------------------------------------------------
//  Feuille « Partager avec des amis » (amis inscrits seulement)
// ---------------------------------------------------------------------------
async function openShareSheet(list, onDone) {
  const box = h('div', { class: 'picker' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement de tes amis…'));
  const sheet = openSheet(`Partager « ${list.name} »`, 'Choisis les amis qui pourront la voir.', box);
  let friends = [];
  try { ({ friends } = await loadFriendships()); } catch (error) {
    box.replaceChildren(h('p', { class: 'field__hint field__hint--error' }, `Amis indisponibles : ${error.message}`));
    return;
  }
  if (!friends.length) {
    box.replaceChildren(h('p', { class: 'muted' }, 'Ajoute d’abord des amis (page Amis) pour leur partager cette liste.'), h('a', { class: 'btn', href: '#/amis', onClick: sheet.close }, 'Mes amis'));
    return;
  }
  const before = new Set(list.members.map((m) => m.id));
  const chosen = new Set(before);
  const send = h('button', { class: 'btn btn--primary btn--block', type: 'button' });
  const paintSend = () => {
    const n = chosen.size;
    send.textContent = n ? `Partager avec ${n} ami${n > 1 ? 's' : ''}` : (before.size ? 'Ne plus partager' : 'Choisis au moins un ami');
    send.disabled = !n && !before.size;
  };
  const rows = friends.map((f) => {
    const box = h('input', { type: 'checkbox', class: 'lshare__check', checked: chosen.has(f.id) || null, 'aria-label': f.pseudo });
    box.addEventListener('change', () => { if (box.checked) chosen.add(f.id); else chosen.delete(f.id); paintSend(); });
    return h('label', { class: 'lshare__row' },
      h('span', { class: 'person__avatar', 'aria-hidden': 'true' }, (f.pseudo[0] || '?').toLocaleUpperCase('fr')),
      h('span', { class: 'lshare__name' }, f.pseudo), box);
  });
  paintSend();
  send.addEventListener('click', async () => {
    send.disabled = true;
    const add = [...chosen].filter((id) => !before.has(id));
    const remove = [...before].filter((id) => !chosen.has(id));
    try {
      await Promise.all([...add.map((id) => addMember(list.id, id)), ...remove.map((id) => removeMember(list.id, id))]);
      toast(chosen.size ? `Liste partagée avec ${chosen.size} ami${chosen.size > 1 ? 's' : ''}` : 'La liste n’est plus partagée');
      sheet.close();
      window.dispatchEvent(new CustomEvent('mc:lists')); // (badge « Conseiller »)
      onDone();
    } catch (error) { toast(`Partage impossible : ${error.message}`, 'error'); send.disabled = false; }
  });
  const cancel = h('button', { class: 'btn btn--block', type: 'button', onClick: sheet.close }, 'Annuler');
  box.replaceChildren(h('div', { class: 'lshare' }, rows),
    h('p', { class: 'muted lshare__note' }, 'Seulement tes amis inscrits. Ils la voient en lecture seule, et tu peux retirer l’accès quand tu veux.'),
    send, cancel);
}

// ---------------------------------------------------------------------------
//  Page d'une liste
// ---------------------------------------------------------------------------
export function renderList(root, listId) {
  const back = backLink('#/listes', 'Listes');
  if (!state.v4) { root.replaceChildren(back, migrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', { class: 'social' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(back, body);
  let cleanupDrag = () => {};
  let paints = []; // boutons « À voir » d'une liste reçue : redessinés quand ma collection change
  const offWatch = subscribe(() => { if (alive) paints.forEach((paint) => paint()); });

  function show(list) {
    if (!alive) return;
    if (!list) {
      body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste introuvable', text: 'Elle a peut-être été supprimée, ou tu n’y as plus accès.', action: h('a', { class: 'btn', href: '#/listes' }, 'Mes listes') }));
      return;
    }
    // V7 : plus de lien public. Une ancienne liste « partagée par lien » redevient privée quand son auteur l'ouvre.
    if (list.mine && list.visibility === 'link') updateList(list.id, { visibility: 'private' }).catch(() => {});
    draw(list);
  }
  /** Relit la liste et la redessine (après un partage, un nouveau nom…). À l'ouverture : d'abord ce qu'on savait déjà. */
  async function load(options = { early: false, force: true }) {
    try { await showThenRefresh(`liste|${listId}`, () => fetchList(listId), show, options); } catch (error) {
      if (alive) body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Liste indisponible', text: `Impossible de charger cette liste : ${error.message}` }));
    }
  }

  /** Bouton « À voir » d'une liste reçue (ou l'état de l'œuvre si elle est déjà chez moi). */
  function wantButton(item) {
    const button = h('button', { class: 'btn btn--small lrow__want', type: 'button' });
    const paint = () => {
      const known = findItem(item.source, item.source_id);
      const seen = known && ratingsOf(known.id).length > 0;
      const wanted = known && isInWatchlist(known.id);
      button.textContent = seen ? 'Déjà vu' : wanted ? 'Dans « À voir »' : 'À voir';
      button.disabled = !!(seen || wanted);
      button.classList.toggle('btn--primary', !seen && !wanted);
    };
    paints.push(paint);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await addToWatchlist({ source: item.source, source_id: item.source_id, type: item.type, title: item.title, year: item.year, poster_url: item.poster_url }); toast(`« ${item.title} » ajouté à « À voir »`); } catch (error) { toast(`Impossible d’ajouter : ${error.message}`, 'error'); }
      paint();
    });
    paint();
    return button;
  }

  function draw(list) {
    cleanupDrag();
    paints = [];
    const positions = new Map(list.items.map((i) => [i.id, i.position]));
    const rowsBox = h('ul', { class: `lrows${list.mine ? '' : ' lrows--read'}` });

    const row = (item, index) => {
      // liste reçue d'un ami : lecture seule, avec « À voir »
      if (!list.mine) {
        return h('li', { class: 'lrow', dataset: { id: String(item.id) } },
          h('span', { class: 'lrow__rank' }, String(index + 1)),
          h('a', { class: 'lrow__poster', href: itemUrl(item), tabindex: '-1', 'aria-hidden': 'true' }, poster(item)),
          h('div', { class: 'lrow__text' },
            h('a', { class: 'lrow__title', href: itemUrl(item) }, item.title),
            h('p', { class: 'muted' }, [typeLabel(item), item.year].filter(Boolean).join(' · '))),
          wantButton(item));
      }
      const handle = h('button', { class: 'lrow__handle', type: 'button', 'aria-label': `Déplacer ${item.title} (flèches haut et bas du clavier)`, title: 'Glisser pour déplacer' }, gripIcon());
      const remove = h('button', { class: 'icon-btn lrow__remove', type: 'button', 'aria-label': `Retirer ${item.title} de la liste`, title: 'Retirer' }, icon('close', 18));
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try { await removeFromList(item.id); node.remove(); positions.delete(item.id); syncCount(); toast(`« ${item.title} » retiré de la liste`); } catch (error) { remove.disabled = false; toast(`Impossible de retirer : ${error.message}`, 'error'); }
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
    const empty = h('p', { class: 'muted lrows__empty' }, list.mine
      ? 'Cette liste est vide. Ajoute des films et des séries avec le bouton « Ajouter à une liste » sur leur fiche, dans les résultats de recherche ou dans « Pour toi ».'
      : 'Cette liste est vide pour le moment.');
    if (list.mine) cleanupDrag = enableDrag(rowsBox, positions, (message) => { toast(message, 'error'); load(); });

    const n = list.items.length;
    const names = list.members.map((m) => m.pseudo);
    const sub = h('p', { class: 'page-sub' });
    /** Sous-titre et message « liste vide », à jour après « Retirer ». */
    const syncCount = () => {
      const left = rowsBox.children.length;
      empty.hidden = left > 0;
      sub.textContent = list.mine
        ? `${left} œuvre${left > 1 ? 's' : ''} · ${names.length ? `partagée avec ${names.join(', ')}` : 'privée'}`
        : `Liste de ${list.owner}. Tu peux seulement la lire et ajouter à ton « À voir ».`;
    };
    syncCount();

    // -------- propriétaire : partager, renommer, supprimer (double confirmation)
    const ownerTools = () => h('div', { class: 'lists__tools' },
      h('button', { class: 'btn btn--primary btn--block', type: 'button', onClick: () => openShareSheet(list, load) }, icon('share', 16), names.length ? 'Modifier le partage' : 'Partager avec des amis'),
      h('div', { class: 'settings__actions' },
        h('button', { class: 'btn btn--small', type: 'button', onClick: () => openListForm({ list, onDone: load }) }, 'Renommer / modifier'),
        h('button', { class: 'btn btn--small btn--danger', type: 'button', onClick: async () => {
          if (!confirm(`Supprimer la liste « ${list.name} » ?`)) return;
          if (!confirm('Vraiment ? Cette action est définitive : la liste sera perdue pour toi et pour les amis qui la voient.')) return;
          try { await deleteList(list.id); toast('Liste supprimée'); location.hash = '#/listes'; } catch (error) { toast(`Impossible de supprimer : ${error.message}`, 'error'); }
        } }, icon('trash', 16), 'Supprimer')));
    // -------- ami : quitter la liste
    const leave = () => h('div', { class: 'settings__actions' }, h('button', { class: 'btn btn--small btn--ghost', type: 'button', onClick: async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await removeMember(list.id, state.user.id); toast('Tu ne vois plus cette liste'); location.hash = '#/listes'; } catch (error) { button.disabled = false; toast(`Impossible : ${error.message}`, 'error'); }
    } }, 'Ne plus voir cette liste'));

    body.replaceChildren(
      h('header', { class: 'page-head' },
        h('h1', { class: 'page-title' }, listTitle(list)),
        ...(list.description ? [h('p', { class: 'page-sub' }, list.description)] : []),
        sub),
      h('section', { class: 'panel' },
        ...(list.mine && n > 1 ? [h('p', { class: 'panel__sub lrows__help' }, 'Glisse la poignée ⋮⋮ (au doigt ou à la souris) pour changer l’ordre.')] : []),
        rowsBox, empty),
      list.mine ? ownerTools() : leave());
  }

  load({ early: true });
  return () => { alive = false; cleanupDrag(); offWatch(); };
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
      body.replaceChildren(emptyState({ iconName: 'bookmark', title: 'Lien plus valide', text: 'Les listes ne se partagent plus par lien. Demande à ton ami de te la partager directement sur MaCinéthèque.' }));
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
