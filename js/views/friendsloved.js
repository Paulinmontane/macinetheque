// ============================================================================
//  « Mes amis ont aimé » (V6) : ce que mes amis ont noté 4–5★, que je n'ai pas
//  encore vu. Une section À PART de « Pour toi » : les suggestions de « Pour toi »
//  ne dépendent que de mes goûts, ici on ne montre que l'avis de mes amis.
//  Chaque carte dit QUI l'a aimé et avec quelle note (« Romain et Léa : 5★ »), et
//  « Marc n'a pas aimé » quand un ami compatible l'a mal noté. Seuls les amis qui
//  partagent leurs notes avec moi apparaissent (c'est la base qui le garantit).
// ============================================================================
import { h, toast } from '../utils.js';
import { initialsOf } from './privacy.js';
import { state, addToWatchlist, savePrefs } from '../store.js';
import {
  FRIENDS_LEVEL_LABELS, friendsLevel, loadFriendsLoved, friendsLovedNow, visibleLoved, friendNames, fansLine, consLine,
} from '../reco/friends.js';
import { poster, typeLabel, itemUrl, emptyState, pageHeader } from '../ui/cards.js';
import { openQuickRate } from '../ui/quickrate.js';
import { showWatchAdded, startWatchAdded, showFailed } from '../ui/confirm.js';
import { react, reactionControl } from '../ui/reactions.js';
import { addToListButton } from './lists.js';
import { remember } from '../catalog.js';
import { onPageRefresh } from '../live.js';
import { duoSection } from './duo.js';

const STEP = 12;
const filters = { friend: '', type: 'all' }; // gardés tant que l'onglet reste ouvert
const keyOf = (row) => `${row.source}:${row.source_id}`;

const LEVEL_TEXT = [
  'La section est désactivée : aucun avis d’ami n’est affiché.',
  'Seulement les amis dont les goûts sont très proches des tiens (compatibilité de 70 % ou plus).',
  'Les amis dont les goûts sont assez proches des tiens (compatibilité de 40 % ou plus).',
  'Tous les avis de tes amis, quelle que soit leur compatibilité avec toi.',
];

export function renderFriendsLoved(root) {
  const controller = new AbortController();
  const { signal } = controller;
  let visible = STEP;
  let failed = false;
  let loading = true;

  root.replaceChildren(pageHeader('Mes amis ont aimé', 'Ce que tes amis ont adoré et que tu n’as pas encore vu.'));
  if (!state.social) {
    root.append(h('div', { class: 'banner' },
      h('p', {}, h('strong', {}, 'Cette section demande les fonctions « amis ».')),
      h('p', {}, 'Dans Supabase (SQL Editor), colle le fichier ', h('code', {}, 'supabase/migration_v5_social.sql'), ' puis ', h('code', {}, 'supabase/migration_v6_suggestions.sql'), '. Tes notes ne sont pas touchées.')));
    return () => {};
  }

  const levelButtons = FRIENDS_LEVEL_LABELS.map((label, value) => h('button', {
    class: 'segmented__btn', type: 'button', 'aria-pressed': String(value === friendsLevel()),
    onClick: async () => {
      const before = friendsLevel();
      if (value === before) return;
      const show = (level) => {
        levelButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === level)));
        levelNote.textContent = LEVEL_TEXT[level];
        visible = STEP;
        draw();
      };
      const saving = savePrefs({ friendsWeight: value }); // (compte tout de suite sur cet appareil)
      show(value); // dès le toucher, sans attendre la base (V8, mission 8)
      try { await saving; } catch {
        state.prefs = { ...state.prefs, friendsWeight: before };
        toast('Réglage non enregistré. Vérifie ta connexion.', 'error');
        if (!signal.aborted) show(before);
      }
    },
  }, label));
  const levelNote = h('p', { class: 'friends-page__note' }, LEVEL_TEXT[friendsLevel()]);
  const friendSelect = h('select', { class: 'select', 'aria-label': 'Filtrer par ami' });
  friendSelect.addEventListener('change', () => { filters.friend = friendSelect.value; visible = STEP; draw(); });
  const typeButtons = [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([value, label]) =>
    h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(filters.type === value), onClick: (event) => {
      filters.type = value;
      typeButtons.forEach((button) => button.setAttribute('aria-pressed', String(button === event.currentTarget)));
      visible = STEP;
      draw();
    } }, label));
  const list = h('div', { class: 'recos' });
  const more = h('button', { class: 'btn reco-more', type: 'button', hidden: true }, 'Voir plus');
  more.addEventListener('click', () => { visible += STEP; draw(); });
  const bar = h('div', { class: 'reco-bar' },
    h('div', { class: 'segmented', role: 'group', 'aria-label': 'Type d’œuvre' }, typeButtons), friendSelect);
  const duo = duoSection({ signal }); // (V6 bonus) « Soirée à deux » : une idée pour moi ET un ami choisi
  root.append(
    ...(duo ? [duo] : []),
    h('div', { class: 'friends-page__level' },
      h('span', { class: 'friends-page__label' }, 'Avis des amis'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Combien d’avis d’amis afficher' }, levelButtons)),
    levelNote, bar, list, more);

  function card(row) {
    const candidate = {
      source: row.source, source_id: String(row.source_id), type: row.type, title: row.title, year: row.year || null,
      poster_url: row.poster_url || null, thumb_url: row.poster_url || null, genres: row.genres || [], countries: [], directors: [], actors: [],
    };
    remember(candidate);
    const cons = consLine(row.cons);
    const seen = h('button', { class: 'btn btn--small btn--primary', type: 'button' }, 'Déjà vu → noter');
    const later = h('button', { class: 'btn btn--small', type: 'button' }, 'À voir');
    const node = h('article', { class: 'reco', dataset: { key: keyOf(row) } },
      h('a', { class: 'reco__poster', href: itemUrl(candidate), tabindex: '-1', 'aria-hidden': 'true' }, poster(candidate)),
      h('div', { class: 'reco__body' },
        h('div', { class: 'reco__meta' },
          h('span', { class: `badge badge--${candidate.type}` }, typeLabel(candidate)),
          h('span', {}, [candidate.year, (candidate.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · '))),
        h('h2', { class: 'reco__title' }, h('a', { href: itemUrl(candidate) }, candidate.title)),
        h('div', { class: 'friend-fans' },
          h('span', { class: 'friend-fans__avatars', 'aria-hidden': 'true' }, row.fans.slice(0, 4).map((fan) => h('span', { class: 'person__avatar person__avatar--small' }, initialsOf(fan.pseudo || '?')))),
          h('p', { class: 'reco__why friend-fans__line' }, fansLine(row.fans))),
        ...(cons ? [h('p', { class: 'reco__cons' }, cons)] : [])),
      h('div', { class: 'reco__actions' }, seen, later, ...(state.v4 ? [addToListButton(candidate)] : []),
        reactionControl({ onPick: async (picked) => {
          try { await react(candidate, picked, { onDone: () => draw(), onUndone: () => draw() }); } catch { showFailed({}); }
        } })));
    seen.addEventListener('click', () => openQuickRate(candidate, { onSaved: () => draw() }));
    later.addEventListener('click', async () => {
      later.disabled = true;
      const started = startWatchAdded(later); // coche et affiche qui file dès le toucher (après la V7)
      try { await addToWatchlist(candidate); showWatchAdded(candidate, later, { onUndone: () => draw(), started }); draw(); } catch { started?.cancel(); later.disabled = false; showFailed({}); }
    });
    return node;
  }

  function draw() {
    // filtre « par ami » : la liste des amis qui apparaissent
    const friends = friendNames();
    if (filters.friend && !friends.includes(filters.friend)) filters.friend = '';
    friendSelect.replaceChildren(h('option', { value: '' }, 'Tous mes amis'), ...friends.map((name) => h('option', { value: name, selected: name === filters.friend }, name)));
    bar.hidden = friendsLevel() === 0;
    const rows = visibleLoved({ friend: filters.friend, type: filters.type });
    more.hidden = rows.length <= visible;
    if (friendsLevel() === 0) {
      list.replaceChildren(emptyState({ iconName: 'friends', title: 'Section désactivée', text: 'Choisis « Faible », « Normal » ou « Fort » pour retrouver les avis de tes amis.' }));
    } else if (loading) {
      list.replaceChildren(h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Chargement des avis de tes amis…'));
    } else if (failed && !friendsLovedNow().length) {
      list.replaceChildren(emptyState({ iconName: 'friends', title: 'Avis indisponibles', text: 'Impossible de les charger pour le moment. Réessaie dans un instant.',
        action: h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, 'Réessayer') }));
    } else if (!rows.length) {
      list.replaceChildren(emptyState({
        iconName: 'friends',
        title: friendsLovedNow().length ? 'Rien de nouveau avec ces filtres' : 'Aucun avis d’ami pour l’instant',
        text: friendsLovedNow().length ? 'Change de filtre, ou de réglage « Avis des amis ».' : 'Aucun ami ne partage ses notes avec toi pour l’instant, ou tu as déjà tout vu. Invite des amis, et propose-leur de partager leurs notes.',
        action: h('a', { class: 'btn', href: friendsLovedNow().length ? '#/pour-toi' : '#/amis' }, friendsLovedNow().length ? 'Voir mes suggestions' : 'Mes amis et le partage'),
      }));
    } else list.replaceChildren(...rows.slice(0, visible).map(card));
  }

  async function load(force = false) {
    loading = true;
    failed = false;
    draw();
    try { await loadFriendsLoved({ force }); } catch (error) { failed = true; console.warn('[Mes amis ont aimé] indisponible :', error.message); }
    if (signal.aborted) return;
    loading = false;
    draw();
  }
  load();
  onPageRefresh(({ force }) => (force ? load(true) : (draw(), Promise.resolve())));
  return () => controller.abort();
}
