// ============================================================================
//  Profil (V5) : le mien (#/profil), celui d'un ami ou d'une personne suivie
//  (#/profil/<id>) et la vue détaillée d'une œuvre chez un ami
//  (#/profil/<id>/oeuvre/<source>/<id>).
//
//  Tout ce qui est affiché vient de la base (profile_view, friend_work), qui
//  n'envoie que ce que la personne a choisi de partager avec moi : une
//  section absente n'est simplement pas affichée, sans message d'erreur.
// ============================================================================
import { formatRating } from '../rating.js';
import { h, icon, listIcon, toast, formatNumber, formatDate, todayISO } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, findItem, getRating, isInWatchlist, addToWatchlist, seriesAverage, collection, savePrefs } from '../store.js';
import { onPageRefresh } from '../live.js';
import { dayInParis, periodOf, shiftPeriod } from '../stats/core.js';
import { showThenRefresh } from '../remember.js';
import { poster, itemUrl, typeLabel, emptyState, backLink } from '../ui/cards.js';
import { starDisplay } from '../ui/stars.js';
import { openQuickRate } from '../ui/quickrate.js';
import { showWatchAdded, startWatchAdded } from '../ui/confirm.js';
import { addToListButton } from './lists.js';
import { friendsRatingsBlock, privacyPanel } from './friends.js';
import { badgeFromKey } from '../badges.js';
import { medal } from './badges.js';
import {
  profileView, friendWork, DEFAULT_VIEWER, loadFriendShares, defaultShares, friendRequest, friendAccept,
  follow, unfollow, saveProfile, myWorkRatings, compatibility, activityText, CATEGORY_KEYS, sharedCount,
} from '../friends.js';
import { formatAmount } from '../goals.js';
import { privacyBadge, chooseForFriend, sharesSummary, initialsOf, socialMigrationBanner, mountPrivacy } from './privacy.js';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const sinceLabel = (iso) => (iso ? `Membre depuis ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : '');
const pad = (n) => String(n).padStart(2, '0');

// Profils déjà chargés (retour instantané depuis une vue détaillée) et position de défilement
const cache = new Map(); // clé → { at, view }
const scrollOf = new Map(); // adresse → position
const CACHE_MS = 60 * 1000;

/** Adresse d'une œuvre depuis le profil : vue détaillée chez un ami, fiche normale chez moi. */
function workHref(view, work) {
  if (view.relation === 'self' || !work?.source) return itemUrl(work);
  return `#/profil/${view.user_id}/oeuvre/${encodeURIComponent(work.source)}/${encodeURIComponent(work.source_id)}`;
}

/** Avancement d'une série : { label: 'S03 · 7/10', percent } d'après seasons = { "3": [10, 7] }. */
export function progressOf(series) {
  const season = series.last_season;
  const [total, seen] = series.seasons?.[String(season)] || [0, 0];
  if (!season) return { label: '', percent: 0 };
  return { label: total ? `S${pad(season)} · ${seen}/${total}` : `S${pad(season)} · ${seen} vu${seen > 1 ? 's' : ''}`, percent: total ? Math.min(100, Math.round((seen / total) * 100)) : 0 };
}

/** Petite carte cliquable (affiche + titre + ligne). */
function miniCard(href, work, line = '', badge = null) {
  return h('article', { class: 'card' },
    h('a', { class: 'card__link', href, 'aria-label': work.title },
      h('div', { class: 'card__poster' }, poster(work), ...(badge ? [h('span', { class: 'card__badge' }, badge)] : []), h('span', { class: 'card__type' }, typeLabel(work))),
      h('h2', { class: 'card__title' }, work.title),
      h('p', { class: 'card__meta' }, line || String(work.year || ' '))));
}

const section = (title, ...content) => h('section', { class: 'panel profile__section' }, h('h2', { class: 'panel__title' }, title), ...content);

// ---------------------------------------------------------------------------
//  Onglet « Profil » de « Moi » (V7) : uniquement ce que mes amis voient de
//  moi, et la gestion de ce que je partage (catégories dont les stats, ami par
//  ami, classement de fin d'année). Mon profil tel qu'un ami le voit : bouton
//  « Voir mon profil comme un ami » (#/profil?apercu=tous).
// ---------------------------------------------------------------------------
export function renderMyProfile(root, { section = null } = {}) {
  if (!state.social) {
    // base sans la migration V5 : l'ancien réglage « Amis et confidentialité » (V4), ou l'explication
    root.replaceChildren(h('div', { class: 'me' }, state.v4 ? privacyPanel() : socialMigrationBanner()));
    return () => {};
  }
  const me = state.profile || {};
  const head = h('header', { class: 'profile__head me__head' },
    h('div', { class: 'profile__avatar', 'aria-hidden': 'true' }, initialsOf(me.pseudo)),
    h('div', { class: 'profile__who' },
      h('h1', { class: 'page-title' }, me.pseudo || 'Mon profil'),
      h('p', { class: 'page-sub' }, me.pseudo ? 'C’est ce nom que tes amis voient.' : 'Choisis d’abord ton pseudo pour que tes amis te trouvent.'),
      ...(me.pseudo ? [privacyBadge(0)] : [h('a', { class: 'btn btn--small btn--primary', href: '#/amis' }, 'Choisir mon pseudo')])));

  // ---- favoris épinglés (visibles par tous tes amis, sur ton profil)
  const favList = h('div', { class: 'profile__favs' });
  const paintFavs = () => favList.replaceChildren(...[['fav_film', 'Film préféré'], ['fav_serie', 'Série préférée']].map(([field, label]) => {
    const work = state.profile?.[field];
    return h('div', { class: 'profile__fav' },
      h('p', { class: 'field__label profile__fav-label' }, icon('pin', 14), label),
      work ? miniCard(itemUrl(work), work, work.year ? String(work.year) : '') : h('p', { class: 'muted' }, 'Rien d’épinglé.'),
      h('button', { class: 'btn btn--small btn--ghost', type: 'button', onClick: () => pickFavorite(field, paintFavs) }, work ? 'Changer' : 'Épingler'));
  }));
  paintFavs();
  const favs = h('section', { class: 'panel', id: 'profil-favoris' },
    h('h2', { class: 'panel__title' }, 'Mes favoris'),
    h('p', { class: 'panel__sub privacy__note' }, 'Épinglés en haut de ton profil.'),
    favList);

  // ---- fin d'année : classement entre amis (activable ; utilisé par la page Statistiques)
  const rankingInput = h('input', { type: 'checkbox', class: 'switch__input', id: 'pref-year-ranking', checked: state.prefs?.year_ranking === true || null });
  rankingInput.addEventListener('change', async () => {
    rankingInput.disabled = true;
    try { await savePrefs({ year_ranking: rankingInput.checked }); toast(rankingInput.checked ? 'Classement de fin d’année activé' : 'Classement de fin d’année désactivé'); } catch (error) { rankingInput.checked = !rankingInput.checked; toast(error.message, 'error'); }
    rankingInput.disabled = false;
  });
  const yearEnd = () => [h('section', { class: 'panel', id: 'profil-fin-annee' },
    h('h2', { class: 'panel__title' }, 'Fin d’année'),
    h('div', { class: 'switches' }, h('label', { class: 'switch privacy__row', for: 'pref-year-ranking' },
      h('span', { class: 'privacy__emoji', 'aria-hidden': 'true' }, icon('trophy', 18)),
      h('span', { class: 'privacy__text' }, h('strong', {}, 'Classement entre amis'),
        h('span', { class: 'muted' }, 'En décembre seulement : ta place parmi tes amis qui l’ont aussi activé.')),
      rankingInput, h('span', { class: 'switch__track', 'aria-hidden': 'true' }))))];

  // ---- V7 (retour de Paulin) : rangé comme les Réglages de l'iPhone. « Profil » = l'en-tête + une courte
  // liste ; chaque ligne ouvre SA page (#/profil/<id>) avec un lien retour en haut.
  // #/confidentialite (ancienne adresse) ouvre « Ce que mes amis voient ».
  if (section) {
    const page = h('div', { class: 'me me--page' }, backLink('#/profil', 'Profil'));
    window.scrollTo(0, 0);
    if (section === 'favoris') { page.append(favs); root.replaceChildren(page); return () => {}; }
    const sharing = h('div', { class: 'social privacy' });
    page.append(sharing);
    root.replaceChildren(page);
    return mountPrivacy(sharing, { extra: yearEnd, only: section });
  }

  const pinned = ['fav_film', 'fav_serie'].filter((field) => state.profile?.[field]).length;
  const shared = sharedCount(defaultShares());
  const row = (href, iconName, label, value = '') => h('a', { class: 'rowlink', href, dataset: { section: href.split('/').pop() } },
    h('span', { class: 'rowlink__icon' }, icon(iconName, 18)),
    h('span', { class: 'rowlink__label' }, label),
    ...(value ? [h('span', { class: 'rowlink__value' }, value)] : []),
    icon('chevron', 16));
  const group = (label, ...rows) => [h('p', { class: 'settings__group-label' }, label), h('section', { class: 'panel panel--list' }, h('div', { class: 'rowlinks' }, rows))];
  root.replaceChildren(h('div', { class: 'me me--home' }, head,
    ...group('Sur mon profil',
      row('#/profil/favoris', 'pin', 'Mes favoris', pinned ? `${pinned} épinglé${pinned > 1 ? 's' : ''}` : ''),
      row('#/profil?apercu=tous', 'eye', 'Voir mon profil comme un ami')),
    ...group('Ce que mes amis voient',
      row('#/profil/partage', 'lock', 'Pour tous mes amis', shared ? `${shared} sur ${CATEGORY_KEYS.length}` : 'Tout privé'),
      row('#/profil/ami-par-ami', 'friends', 'Ami par ami'),
      row('#/profil/visibilite', 'search', 'Me trouver et me suivre'),
      row('#/profil/fin-annee', 'trophy', 'Fin d’année', state.prefs?.year_ranking ? 'Activé' : 'Désactivé'),
      row('#/profil/bloques', 'ban', 'Personnes bloquées'))));
  return () => {};
}

// ---------------------------------------------------------------------------
//  Page profil
// ---------------------------------------------------------------------------
/**
 * target : 'moi' (ou vide) ou l'id d'un utilisateur.
 * query  : « apercu=tous » (comme un ami, réglage commun) ou « apercu=<id d'un ami> ».
 */
export function renderProfile(root, target = '', query = '') {
  const mine = !target || target === 'moi' || target === state.user?.id;
  const userId = mine ? state.user.id : target;
  const params = new URLSearchParams(query);
  const preview = mine ? params.get('apercu') : null;
  const asViewer = preview ? (preview === 'tous' ? DEFAULT_VIEWER : preview) : null;
  const key = `${userId}|${asViewer || ''}`;
  const hash = location.hash;

  const back = mine && !preview ? [] : [h('a', { class: 'back', href: preview ? '#/profil' : '#/amis' }, icon('back', 18), preview ? 'Mon profil' : 'Mes amis')];
  if (!state.social) {
    root.replaceChildren(...back, h('h1', { class: 'page-title' }, 'Profil'), socialMigrationBanner(),
      ...(mine ? [] : [h('p', {}, h('a', { class: 'btn', href: `#/ami/${userId}` }, 'Voir l’ancienne page de cet ami'))]));
    return () => {};
  }
  let alive = true;
  const body = h('div', { class: 'profile' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement du profil…'));
  root.replaceChildren(...back, body);

  /** Le profil et ce que cette personne voit de moi (gardé quelques secondes, voir CACHE_MS). */
  async function read(fresh) {
    const hit = cache.get(key);
    // l'aperçu « comme un ami » est toujours relu : il doit montrer les réglages de partage d'à l'instant
    let view = hit && !fresh && !asViewer && Date.now() - hit.at < CACHE_MS ? hit.view : null;
    if (!view) { view = await profileView(userId, asViewer); cache.set(key, { at: Date.now(), view }); }
    const choice = view?.relation === 'friend' && !preview ? (await loadFriendShares()).get(userId) || null : null;
    return { view, choice };
  }

  let placed = false;
  function paint({ view, choice }) {
    if (!alive) return;
    if (!view) {
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Profil introuvable', text: 'Ce profil est privé, ou cette personne n’est pas (ou plus) dans tes amis.',
        action: h('a', { class: 'btn', href: '#/amis' }, 'Retour à mes amis') }));
      return;
    }
    body.replaceChildren(...build(view, { mine: mine && !preview, preview, choice, redraw: () => draw({ fresh: true, force: true }) }));
    if (placed) return;
    placed = true;
    // retour depuis une vue détaillée : on retrouve la même position (une seule fois : ensuite, on ne bouge plus la page)
    const y = scrollOf.get(hash);
    if (y) requestAnimationFrame(() => window.scrollTo(0, y));
  }

  /** Déjà ouvert pendant cette visite : affiché tout de suite, puis relu (js/remember.js). */
  async function draw({ fresh = false, early = false, force = false } = {}) {
    try { await showThenRefresh(`profil|${key}`, () => read(fresh), paint, { early: early && !asViewer, force: force || (early && !!asViewer) }); } catch (error) {
      if (!alive) return;
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Profil indisponible', text: `Impossible de charger ce profil : ${error.message}`,
        action: h('button', { class: 'btn', type: 'button', onClick: () => draw({ fresh: true, force: true }) }, 'Réessayer') }));
    }
  }
  draw({ early: true });
  onPageRefresh(() => draw({ fresh: true }));
  const onPrivacy = () => { cache.clear(); if (alive) draw({ fresh: true, force: true }); };
  window.addEventListener('mc:privacy', onPrivacy);
  return () => { alive = false; scrollOf.set(hash, window.scrollY); window.removeEventListener('mc:privacy', onPrivacy); };
}

/** Construit les blocs du profil (tableau d'éléments, jamais de null). */
function build(view, { mine, preview, choice, redraw }) {
  const sh = view.shares || {};
  const out = [];
  const others = view.relation !== 'self' || preview;

  // ---- aperçu « comme un ami »
  if (preview) {
    out.push(h('div', { class: 'banner profile__preview' },
      h('p', {}, h('strong', {}, preview === 'tous' ? 'Aperçu : ton profil vu par un ami' : 'Aperçu : ton profil vu par cet ami')),
      h('p', {}, CATEGORY_KEYS.some((k) => sh[k]) ? 'Voici exactement ce qu’il voit avec tes réglages actuels.' : 'Avec tes réglages actuels, il ne voit que ton pseudo.'),
      h('a', { class: 'btn btn--small', href: '#/confidentialite' }, 'Changer ce que je partage')));
  }

  // ---- en-tête
  const actions = [];
  if (mine) {
    actions.push(h('a', { class: 'btn profile__privacy-btn', href: '#/confidentialite', 'data-testid': 'privacy-button' }, icon('lock', 16), 'Ce que mes amis voient'));
  } else if (view.relation === 'friend' && !preview) {
    const current = !choice ? null : (choice.shares || defaultShares());
    const edit = h('button', { class: 'btn btn--small', type: 'button' }, choice ? 'Modifier' : 'Choisir');
    edit.addEventListener('click', async () => { if (await chooseForFriend({ id: view.user_id, pseudo: view.pseudo }, { current: current || undefined, editing: true })) { window.dispatchEvent(new CustomEvent('mc:privacy')); } });
    actions.push(h('p', { class: 'profile__sees' }, !choice ? 'Tu n’as pas encore choisi ce que cette personne voit de toi : elle ne voit rien.' : `Ce que ${view.pseudo} voit de toi : ${sharesSummary(current)}.`, ' ', edit));
  } else if (!preview) {
    if (view.request === 'envoyee') actions.push(h('span', { class: 'muted' }, 'Demande d’ami envoyée'));
    else if (view.request === 'recue') actions.push(actionButton('Accepter sa demande d’ami', async () => { await friendAccept(view.user_id); toast(`${view.pseudo} est maintenant ton ami`); redraw(); }, 'btn btn--primary btn--small'));
    else if (view.pseudo) actions.push(actionButton('Demander en ami', async () => { const r = await friendRequest(view.pseudo); toast(r === 'envoyee' ? 'Demande envoyée' : r === 'acceptee' ? 'Vous êtes maintenant amis' : 'Demande impossible'); redraw(); }, 'btn btn--primary btn--small'));
    if (view.relation === 'follower') actions.push(actionButton('Ne plus suivre', async () => { await unfollow(view.user_id); toast('Tu ne suis plus ce profil'); redraw(); }, 'btn btn--small btn--ghost'));
    else if (view.can_follow) actions.push(actionButton('Suivre', async () => { await follow(view.user_id); toast(`Tu suis ${view.pseudo}`); redraw(); }, 'btn btn--small'));
  }
  const rel = { self: '', friend: 'Ami', follower: 'Tu suis ce profil', none: '' }[view.relation] || '';
  out.push(h('header', { class: 'profile__head' },
    h('div', { class: 'profile__avatar', 'aria-hidden': 'true' }, initialsOf(view.pseudo)),
    h('div', { class: 'profile__who' },
      h('h1', { class: 'page-title' }, view.pseudo || (mine ? 'Mon profil' : 'Profil')),
      h('p', { class: 'page-sub' }, [sinceLabel(view.since), preview ? '' : rel].filter(Boolean).join(' · ') || ' '),
      ...(mine ? [privacyBadge(0)] : []))));
  if (mine && !view.pseudo) out.push(h('div', { class: 'banner' }, h('p', {}, 'Choisis d’abord ton pseudo dans la page Amis pour que tes amis te trouvent.'), h('a', { class: 'btn btn--small', href: '#/amis' }, 'Choisir mon pseudo')));
  if (actions.length) out.push(h('div', { class: 'profile__actions' }, actions));

  // ---- favoris épinglés
  const favs = [['fav_film', 'Film préféré'], ['fav_serie', 'Série préférée']].map(([field, label]) => {
    const work = view[field];
    if (!work && !mine) return null;
    return h('div', { class: 'profile__fav' },
      h('p', { class: 'field__label profile__fav-label' }, icon('pin', 14), label),
      work ? miniCard(workHref(view, work), work, work.year ? String(work.year) : '') : h('p', { class: 'muted' }, 'Rien d’épinglé.'),
      ...(mine ? [h('button', { class: 'btn btn--small btn--ghost', type: 'button', onClick: () => pickFavorite(field, redraw) }, work ? 'Changer' : 'Épingler')] : []));
  }).filter(Boolean);
  if (favs.length) out.push(h('section', { class: 'profile__favs' }, favs));

  // ---- compatibilité (ami qui partage ses notes)
  if (others && view.relation !== 'self' && sh.notes && Array.isArray(view.notes)) {
    const comp = compatibility(myWorkRatings(), view.notes);
    if (comp) out.push(section('Compatibilité', h('p', { class: 'compat__score' }, h('span', { class: 'compat__value', 'data-testid': 'score' }, `${comp.score} %`), h('span', { class: 'muted' }, `sur ${comp.count} œuvre${comp.count > 1 ? 's' : ''} en commun`)),
      h('div', { class: 'compat__bar', role: 'img', 'aria-label': `Compatibilité ${comp.score} pour cent` }, h('span', { style: { width: `${comp.score}%` } }))));
  }

  // ---- en cours
  const series = Array.isArray(view.series) ? view.series : [];
  const running = series.filter((s) => !s.finished && s.status !== 'abandoned');
  if (sh.progress && running.length) {
    out.push(section('En cours', h('ul', { class: 'progress-list' }, running.slice(0, 12).map((s) => {
      const p = progressOf(s);
      return h('li', {}, h('a', { class: 'progress-row', href: workHref(view, s) },
        h('span', { class: 'progress-row__poster', 'aria-hidden': 'true' }, poster(s)),
        h('span', { class: 'progress-row__text' },
          h('strong', {}, s.title),
          h('span', { class: 'progress-row__label' }, p.label),
          h('span', { class: 'pbar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': p.percent, 'aria-label': `${s.title} : ${p.label}` }, h('span', { class: 'pbar__fill', style: { width: `${p.percent}%` } })))));
    }))));
  } else if (sh.progress && mine) out.push(section('En cours', h('p', { class: 'muted' }, 'Aucune série en cours.')));

  // ---- terminés
  const films = Array.isArray(view.recent_films) ? view.recent_films : [];
  const done = series.filter((s) => s.finished);
  if (sh.recent && (films.length || done.length)) {
    const cards = [
      ...films.map((f) => ({ when: f.watched_on || '', node: miniCard(workHref(view, f), f, f.watched_on ? formatDate(f.watched_on, { short: true }) : String(f.year || ''), f.rating ? `★ ${formatRating(f.rating)}` : null) })),
      ...done.map((s) => ({ when: s.touched || '', node: miniCard(workHref(view, s), s, 'Série terminée', s.rating ? `★ ${formatRating(s.rating)}` : null) })),
    ].sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : 0)).slice(0, 12).map((c) => c.node);
    out.push(section('Terminés', h('div', { class: 'grid' }, cards)));
  }

  // ---- chiffres clés et badges
  if (sh.stats && view.stats) {
    const st = view.stats;
    const badges = (st.badges || []).map((b) => badgeFromKey(b.badge)).filter(Boolean); // (anciens badges d'avant la V7 : ignorés)
    out.push(section('Chiffres clés',
      h('div', { class: 'friend__tiles' },
        [[st.films, 'films'], [st.series, 'séries'], [st.episodes, 'épisodes'], [st.average != null ? formatNumber(Number(st.average), 1) : '—', 'note moyenne']]
          .map(([value, label]) => h('div', { class: 'friend__tile' }, h('strong', {}, String(value ?? 0)), h('span', {}, label)))),
      ...(badges.length ? [h('p', { class: 'field__label social__who' }, 'Badges récents'), h('ul', { class: 'profile__badges' }, badges.map((b) => h('li', { title: b.text }, medal(b), b.name)))] : [])));
  }

  // ---- objectifs (instantané calculé par le site de la personne)
  const goals = Array.isArray(view.goals) ? view.goals : [];
  if (sh.goals && goals.length) {
    out.push(section('Objectifs en cours', h('ul', { class: 'progress-list' }, goals.map((g) => {
      const pr = g.progress || {};
      // instantané d'une période finie (la personne n'a pas rouvert le site depuis) : on repart de 0
      const now = periodOf(g.period, todayISO());
      const doneN = pr.period === now.key ? Number(pr.done) || 0 : 0;
      // la série tient encore si la période juste avant était réussie
      const streak = pr.period === now.key || (pr.period === shiftPeriod(now, -1).key && pr.done >= g.target) ? pr.streak : 0;
      const amount = (n) => (g.kind === 'minutes' ? formatAmount('minutes', n) : n);
      const percent = Math.min(100, Math.round((doneN / g.target) * 100));
      return h('li', { class: 'progress-row progress-row--goal' },
        h('span', { class: 'progress-row__text' },
          h('strong', {}, g.title || goalLabel(g)),
          h('span', { class: 'progress-row__label' }, `${amount(doneN)} / ${amount(g.target)}${streak > 1 ? ` · ${streak} d’affilée` : ''}`),
          h('span', { class: `pbar${doneN >= g.target ? ' is-done' : ''}`, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': g.target, 'aria-valuenow': Math.min(doneN, g.target), 'aria-label': `${g.title || goalLabel(g)} : ${amount(doneN)} sur ${amount(g.target)}` }, h('span', { class: 'pbar__fill', style: { width: `${percent}%` } }))));
    })), ...(mine ? [h('a', { class: 'btn btn--small', href: '#/objectifs' }, 'Mes objectifs')] : [])));
  } else if (mine) out.push(section('Objectifs', h('p', { class: 'muted' }, 'Fixe-toi des objectifs (1 film par soirée, 3 films par semaine…).'), h('a', { class: 'btn btn--small', href: '#/objectifs' }, 'Mes objectifs')));

  // ---- listes (V7 : plus de lien public ; une liste se partage directement à un ami, page « Listes »)
  const lists = Array.isArray(view.lists) ? view.lists : [];
  if (mine && sh.lists && lists.length) {
    out.push(section(mine ? 'Mes listes partagées' : 'Ses listes', h('ul', { class: 'profile__lists' }, lists.map((l) => h('li', {},
      h('a', { class: 'profile__list', href: mine ? `#/liste/${l.id}` : `#/l/${l.token}` },
        h('span', { class: 'profile__list-emoji', 'aria-hidden': 'true' }, listIcon(l.emoji)),
        h('span', {}, h('strong', {}, l.name), h('span', { class: 'muted' }, ` · ${l.count} œuvre${l.count > 1 ? 's' : ''}`))))))));
  }

  // ---- notes (ami) : dernières notes avec commentaire
  if (others && sh.notes && Array.isArray(view.notes) && view.notes.length) {
    out.push(section('Dernières notes', h('div', { class: 'grid' }, view.notes.slice(0, 12).map((n) =>
      miniCard(workHref(view, n), n, n.comment ? `« ${n.comment.slice(0, 60)} »` : (n.watched_on ? formatDate(n.watched_on, { short: true }) : String(n.year || '')), `★ ${formatRating(n.rating)}`)))));
  }
  if (others && sh.watchlist && Array.isArray(view.watchlist) && view.watchlist.length) {
    out.push(section('Sa liste à voir', h('div', { class: 'grid' }, view.watchlist.slice(0, 12).map((w) => miniCard(workHref(view, w), w)))));
  }

  // ---- activité
  const activity = Array.isArray(view.activity) ? view.activity : [];
  if (sh.activity && activity.length) {
    out.push(section(mine ? 'Mon activité' : 'Activité', h('ul', { class: 'activity' }, activity.slice(0, 10).map((a) => {
      const [verb, what] = activityText(a);
      const href = a.source ? workHref(view, a) : null;
      return h('li', { class: 'activity__row' },
        ...(a.source ? [h('a', { class: 'activity__poster', href, 'aria-hidden': 'true', tabindex: '-1' }, poster(a))] : []),
        h('div', { class: 'activity__text' }, verb, href ? h('a', { href }, what) : what,
          h('span', { class: 'muted activity__when' }, ` · ${formatDate(dayInParis(a.created_at), { short: true })}`)),
        ...(a.rating ? [starDisplay(a.rating)] : []));
    }))));
  }

  if (others && !preview && view.relation !== 'self' && !CATEGORY_KEYS.some((k) => sh[k])) {
    out.push(h('div', { class: 'banner' }, h('p', {}, h('strong', {}, `${view.pseudo || 'Cette personne'} ne partage rien avec toi pour le moment.`)),
      h('p', {}, 'Chacun choisit ce que ses amis voient, dans sa page « Ce que mes amis voient ».')));
  }
  return out;
}

const PERIOD = { day: 'par jour', week: 'par semaine', month: 'ce mois-ci', year: 'cette année' };
const KIND = { films: 'films', series: 'séries terminées', episodes: 'épisodes', genre: 'œuvres' };
function goalLabel(g) { return [g.kind === 'minutes' ? formatAmount('minutes', g.target) : g.target, g.kind === 'genre' ? g.genre : KIND[g.kind], PERIOD[g.period]].filter(Boolean).join(' '); }

function actionButton(label, fn, cls) {
  const button = h('button', { class: cls, type: 'button' }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await fn(); } catch (error) { toast(`Action impossible : ${error.message}`, 'error'); button.disabled = false; }
  });
  return button;
}

/** Choisir le film / la série épinglé(e) parmi mes œuvres les mieux notées. */
function pickFavorite(field, redraw) {
  const type = field === 'fav_film' ? 'film' : 'serie';
  const works = collection().filter((e) => e.item.type === type)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || String(a.item.title).localeCompare(b.item.title))
    .slice(0, 60);
  const select = h('select', { class: 'select', 'aria-label': type === 'film' ? 'Film préféré' : 'Série préférée' },
    h('option', { value: '' }, '— Aucun —'),
    works.map((e, i) => h('option', { value: String(i) }, `${e.item.title}${e.item.year ? ` (${e.item.year})` : ''}`)));
  const save = h('button', { class: 'btn btn--primary', type: 'button' }, 'Épingler');
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  const panel = h('div', { class: 'modal__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Épingler un favori' },
    h('h2', { class: 'modal__title' }, type === 'film' ? 'Mon film préféré' : 'Ma série préférée'),
    h('p', { class: 'modal__sub' }, 'Choisis parmi ta collection (les mieux notés en premier).'), select,
    h('div', { class: 'modal__foot' }, cancel, save));
  const modal = h('div', { class: 'modal' }, panel);
  const close = () => { vanish(modal); };
  cancel.addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  save.addEventListener('click', async () => {
    const entry = select.value === '' ? null : works[Number(select.value)];
    const it = entry?.item;
    save.disabled = true;
    try {
      await saveProfile({ [field]: it ? { source: it.source, source_id: String(it.source_id), type: it.type, title: it.title, year: it.year || null, poster_url: it.poster_url || null } : null });
      cache.clear();
      toast(it ? `« ${it.title} » épinglé` : 'Favori retiré');
      close();
      redraw();
    } catch (error) { toast(error.message, 'error'); save.disabled = false; }
  });
  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => { modal.classList.add('is-visible'); select.focus(); }));
}

// ---------------------------------------------------------------------------
//  Vue détaillée d'une œuvre chez un ami
// ---------------------------------------------------------------------------
export function renderFriendWork(root, friendId, source, id) {
  const backHref = `#/profil/${friendId}`;
  const back = h('a', { class: 'back', href: backHref }, icon('back', 18), 'Retour au profil');
  // (le profil se réaffiche tout de suite depuis sa mémoire, à la même position)
  if (!state.social) { root.replaceChildren(back, socialMigrationBanner()); return () => {}; }
  let alive = true;
  const body = h('div', { class: 'friendwork' }, h('p', { class: 'muted' }, h('span', { class: 'spinner' }), 'Chargement…'));
  root.replaceChildren(back, body);

  async function draw(options = { early: false, force: true }) {
    try { await showThenRefresh(`oeuvre-ami|${friendId}|${source}|${id}`, () => friendWork(friendId, source, id), paint, options); } catch (error) {
      if (!alive) return;
      body.replaceChildren(emptyState({ iconName: 'user', title: 'Indisponible', text: error.message, action: h('button', { class: 'btn', type: 'button', onClick: () => draw() }, 'Réessayer') }));
    }
  }
  function paint(data) {
    if (!alive) return;
    if (!data) {
      // rien de partagé sur cette œuvre : on propose seulement la fiche normale
      body.replaceChildren(emptyState({ iconName: 'grid', title: 'Rien à afficher', text: 'Cette personne ne partage pas ce détail avec toi.',
        action: h('a', { class: 'btn', href: itemUrl({ source, source_id: id }) }, 'Voir la fiche de l’œuvre') }));
      return;
    }
    const it = data.item;
    const sh = data.shares || {};
    const rows = Array.isArray(data.ratings) ? data.ratings : [];
    const work = rows.find((r) => r.season == null && r.episode == null);
    const summary = it.summary_fr || it.summary_original || '';
    const facts = [it.year, (it.countries || []).slice(0, 2).join(', '), (it.genres || []).slice(0, 3).join(', '), it.type === 'film' && it.runtime ? `${it.runtime} min` : '']
      .filter(Boolean).join(' · ');

    // ---- ce que l'ami en a fait
    const theirs = [];
    if (work?.rating) theirs.push(h('div', { class: 'friendwork__note' }, starDisplay(work.rating, 'md'), h('span', {}, `${formatRating(work.rating)}/5`)));
    if (work?.comment) theirs.push(h('p', { class: 'friendwork__comment' }, `« ${work.comment} »`));
    if (work?.watched_on) theirs.push(h('p', { class: 'muted' }, `Vu le ${formatDate(work.watched_on)}`));
    if (it.type === 'serie') {
      const bySeason = new Map();
      for (const r of rows) {
        if (r.season == null) continue;
        if (!bySeason.has(r.season)) bySeason.set(r.season, { season: null, episodes: [] });
        if (r.episode == null) bySeason.get(r.season).season = r; else bySeason.get(r.season).episodes.push(r);
      }
      const meta = it.seasons_meta && typeof it.seasons_meta === 'object' ? it.seasons_meta : {};
      const seasons = [...new Set([...bySeason.keys(), ...Object.keys(meta).map(Number).filter((n) => n > 0)])].sort((a, b) => a - b);
      const seasonBlocks = seasons.filter((n) => bySeason.has(n)).map((n) => {
        const entry = bySeason.get(n);
        const total = Array.isArray(meta[String(n)]) ? meta[String(n)].length : 0;
        const seen = entry.episodes.length;
        return h('details', { class: 'friendwork__season', open: seasons.length <= 2 || null },
          h('summary', {}, h('strong', {}, `Saison ${n}`), h('span', { class: 'muted' }, ` · ${total ? `${seen}/${total}` : `${seen} épisode${seen > 1 ? 's' : ''} vu${seen > 1 ? 's' : ''}`}`),
            ...(entry.season?.rating ? [' ', starDisplay(entry.season.rating)] : [])),
          ...(entry.season?.comment ? [h('p', { class: 'friendwork__comment' }, `« ${entry.season.comment} »`)] : []),
          h('ul', { class: 'friendwork__episodes' }, entry.episodes.sort((a, b) => a.episode - b.episode).map((ep) => h('li', {},
            h('span', { class: 'friendwork__ep' }, `S${pad(n)}E${pad(ep.episode)}`),
            ...(ep.rating ? [starDisplay(ep.rating)] : [h('span', { class: 'muted' }, 'vu')]),
            ...(ep.watched_on ? [h('span', { class: 'muted' }, formatDate(ep.watched_on, { short: true }))] : []),
            ...(ep.comment ? [h('span', { class: 'friendwork__comment' }, `« ${ep.comment} »`)] : [])))));
      });
      if (seasonBlocks.length) theirs.push(h('div', { class: 'friendwork__seasons' }, seasonBlocks));
    }
    if (data.in_watchlist) theirs.push(h('p', { class: 'muted icon-line' }, icon('bookmark', 14), 'Dans sa liste à voir'));
    if (!theirs.length) theirs.push(h('p', { class: 'muted' }, 'Pas de note partagée pour cette œuvre.'));

    // ---- moi
    const mineItem = findItem(it.source, it.source_id);
    const myRating = mineItem ? getRating(mineItem.id) : null;
    const myAvg = mineItem && it.type === 'serie' ? seriesAverage(mineItem.id) : null;
    const myLine = myRating?.rating ? [starDisplay(myRating.rating, 'md'), h('span', {}, `${formatRating(myRating.rating)}/5`)]
      : myAvg ? [h('span', {}, `Ta moyenne : ${formatNumber(myAvg.value, 1)}★`)]
        : mineItem && (myRating || state.ratings.some((r) => r.item_id === mineItem.id)) ? [h('span', { class: 'muted' }, 'Vu, pas encore noté')]
          : [h('span', { class: 'muted' }, 'Pas encore vu')];
    const itemData = { ...it, source_id: String(it.source_id) };
    const watchBtn = h('button', { class: 'btn btn--small', type: 'button', disabled: (mineItem && isInWatchlist(mineItem.id)) || null }, ...(mineItem && isInWatchlist(mineItem.id) ? [icon('bookmark', 14), 'Dans ta liste à voir'] : ['Ajouter à ma liste à voir']));
    watchBtn.addEventListener('click', async () => {
      watchBtn.disabled = true;
      const started = startWatchAdded(watchBtn); // coche et affiche qui file dès le toucher (après la V7)
      try { await addToWatchlist(itemData); showWatchAdded(itemData, watchBtn, { started }); watchBtn.replaceChildren(icon('bookmark', 14), 'Dans ta liste à voir'); } catch (error) { started?.cancel(); toast(error.message, 'error'); watchBtn.disabled = false; }
    });
    const rateBtn = h('button', { class: 'btn btn--primary btn--small', type: 'button' }, myRating?.rating ? 'Modifier ma note' : 'Je l’ai vu → noter');
    rateBtn.addEventListener('click', () => openQuickRate(itemData, { onSaved: () => { if (alive) draw(); } }));

    const friendsBlock = h('div', {});
    friendsRatingsBlock(it.source, it.source_id).then((node) => { if (node && alive) friendsBlock.replaceChildren(node); }).catch(() => {});

    body.replaceChildren(
      h('header', { class: 'friendwork__head' },
        h('div', { class: 'friendwork__poster' }, poster(it, { size: 'full', lazy: false })),
        h('div', { class: 'friendwork__info' },
          h('p', { class: 'muted' }, typeLabel(it)),
          h('h1', { class: 'page-title' }, it.title),
          ...(facts ? [h('p', { class: 'muted' }, facts)] : []),
          ...(summary ? [h('p', { class: 'friendwork__summary' }, summary.length > 600 ? `${summary.slice(0, 600)}…` : summary)] : []),
          h('a', { class: 'btn btn--small btn--ghost', href: itemUrl(it) }, 'Fiche complète', icon('chevron', 14)))),
      h('div', { class: 'friendwork__compare' },
        h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, data.pseudo || 'Ton ami'), ...theirs),
        h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'Toi'),
          h('div', { class: 'friendwork__note' }, ...myLine),
          h('div', { class: 'friendwork__actions' }, rateBtn, watchBtn, ...[addToListButton(itemData)].filter(Boolean)))),
      friendsBlock);
    void sh;
  }
  draw({ early: true });
  return () => { alive = false; };
}
