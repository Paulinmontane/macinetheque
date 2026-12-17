// ============================================================================
//  Page « Objectifs » (#/objectifs) et cartes d'objectifs (accueil, profil).
//
//  - Mes objectifs en cours : anneau de progression, série de périodes
//    réussies d'affilée, historique (réussi / manqué), « visible par mes
//    amis », archiver, supprimer.
//  - Créer un objectif : raccourcis (« 3 films par semaine »…) ou personnalisé.
//  - Défis entre amis : créer, inviter, accepter / refuser, classement.
//  Les données et le suivi sont dans js/goals.js, les calculs dans
//  js/stats/core.js. Styles : css/goals.css (couleurs du thème uniquement).
//  Sans la migration « social » (state.social faux), la page l'explique.
// ============================================================================
import { h, svg, icon, toast, formatNumber, formatDate, todayISO } from '../utils.js';
import { state, subscribe } from '../store.js';
import { pageHeader } from '../ui/cards.js';
import { periodOf, periodBounds } from '../stats/core.js';
import {
  GOAL_KINDS, GOAL_PERIODS, GOAL_PRESETS, formatAmount, goalTitle, streakText, kindNoun,
  goalStatuses, subscribeGoals, createGoal, updateGoal, archiveGoal, deleteGoal,
  loadChallenges, createChallenge, answerChallenge, leaveChallenge, myScore,
} from '../goals.js';
import { loadFriendships } from '../friends.js';

// ---------------------------------------------------------------------------
//  Petits éléments communs
// ---------------------------------------------------------------------------
/** Anneau de progression (0 à 100 %), avec un texte au centre. */
export function goalRing(percent, { text = '', done = false, size = 64 } = {}) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return h('span', { class: `goal-ring${done ? ' is-done' : ''}`, style: `--size:${size}px`, role: 'img', 'aria-label': `${value} %` },
    svg('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true' },
      svg('circle', { class: 'goal-ring__track', cx: 24, cy: 24, r: 20 }),
      svg('circle', { class: 'goal-ring__fill', cx: 24, cy: 24, r: 20, pathLength: 100, style: `stroke-dasharray:${value} 100${value ? '' : ';opacity:0'}` })), // (à 0 % : pas de point isolé)
    h('span', { class: 'goal-ring__text', 'aria-hidden': 'true' }, done ? icon('check', Math.round(size / 3)) : text));
}

/** Valeur seule, sans unité (« 2 », « 1,5 » heure). */
const bare = (kind, value) => (kind === 'minutes' ? formatNumber(value / 60, value % 60 ? 1 : 0) : formatNumber(value));

/** « encore 2 films · 3 jours restants » / « Atteint ! » */
function statusText(goal, status) {
  if (status.reached) return status.done > status.target ? `Atteint, et même dépassé : ${formatAmount(goal.kind, status.done, goal.genre)}` : 'Objectif atteint, bravo !';
  const left = status.daysLeft;
  const when = goal.period === 'day' ? 'ce soir' : left === 0 ? 'dernier jour' : `${left + 1} jours restants`;
  return `Encore ${formatAmount(goal.kind, status.remaining, goal.genre)} · ${when}`;
}

/** Interrupteur (styles .switch de css/social.css). */
function toggle(label, checked, onChange) {
  const input = h('input', { class: 'switch__input', type: 'checkbox', role: 'switch', checked });
  input.addEventListener('change', () => onChange(input.checked, input));
  return h('label', { class: 'switch' }, h('span', { class: 'switch__label' }, label), input, h('span', { class: 'switch__track', 'aria-hidden': 'true' }));
}

/** Liste des genres proposés : « Anime » puis ceux de ma collection. */
function genreOptions() {
  const all = new Set(['Anime']);
  for (const item of state.items.values()) for (const g of item.genres || []) all.add(g);
  return [...all].sort((a, b) => (a === 'Anime' ? -1 : b === 'Anime' ? 1 : a.localeCompare(b, 'fr')));
}

// ---------------------------------------------------------------------------
//  Carte compacte (accueil) et carte d'un ami (profil)
// ---------------------------------------------------------------------------
/** Une ligne compacte : anneau, nom, « 2 / 3 · cette semaine », série. */
function compactRow(goal, { done, target, streak, current }) {
  const reached = done >= target;
  return h('li', { class: 'goals-card__item' },
    goalRing((done / target) * 100, { text: bare(goal.kind, done), done: reached, size: 44 }),
    h('div', { class: 'goals-card__body' },
      h('span', { class: 'goals-card__name' }, goalTitle(goal)),
      h('span', { class: 'goals-card__meta' },
        `${bare(goal.kind, done)} / ${formatAmount(goal.kind, target, goal.genre)} · ${current}`,
        ...(streak > 1 ? [h('span', { class: 'goals-card__streak' }, ` · ${streakText(goal.period, streak)}`)] : []))));
}

/**
 * Carte « Mes objectifs » de l'accueil (au plus 3 objectifs en cours), ou
 * null s'il n'y en a pas (ou sans la migration).
 */
export function goalsCard({ max = 3 } = {}) {
  if (!state.social) return null;
  const list = goalStatuses();
  if (!list.length) return null;
  // d'abord ceux qui ne sont pas encore atteints
  const sorted = [...list].sort((a, b) => Number(a.status.reached) - Number(b.status.reached));
  return h('section', { class: 'goals-card', 'aria-label': 'Mes objectifs' },
    h('div', { class: 'goals-card__head' },
      h('h2', { class: 'goals-card__title' }, 'Mes objectifs'),
      h('a', { class: 'goals-card__link', href: '#/objectifs' }, list.length > max ? `Tout voir (${list.length})` : 'Gérer', icon('chevron', 14))),
    h('ul', { class: 'goals-card__list' }, sorted.slice(0, max).map(({ goal, status }) => compactRow(goal, {
      done: status.done, target: status.target, streak: status.streak, current: GOAL_PERIODS[goal.period]?.current || '',
    }))));
}

/**
 * Objectifs d'un ami (profil, fonction profile_view) : d'après l'instantané
 * goals.progress qu'il a enregistré. Une période terminée repart de 0.
 *   goals : [{ id, kind, genre, period, target, title, progress }]
 */
export function friendGoalsCard(goals, { title = 'Objectifs' } = {}) {
  if (!Array.isArray(goals) || !goals.length) return null;
  const today = todayISO();
  return h('section', { class: 'goals-card', 'aria-label': title },
    h('div', { class: 'goals-card__head' }, h('h2', { class: 'goals-card__title' }, title)),
    h('ul', { class: 'goals-card__list' }, goals.map((goal) => {
      const p = goal.progress || {};
      const current = p.period === periodOf(goal.period, today).key;
      return compactRow(goal, {
        done: current ? Number(p.done) || 0 : 0,
        target: Number(goal.target) || 1,
        streak: Number(p.streak) || 0,
        current: GOAL_PERIODS[goal.period]?.current || '',
      });
    })));
}

// ---------------------------------------------------------------------------
//  Page « Objectifs »
// ---------------------------------------------------------------------------
export function renderGoals(root) {
  if (!state.social) {
    root.replaceChildren(
      pageHeader('Objectifs', 'Tes défis personnels et ceux avec tes amis.', ['#/reglages', 'Réglages']),
      h('div', { class: 'banner' },
        h('p', {}, h('strong', {}, 'Une dernière étape pour activer les objectifs.')),
        h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v5_social.sql'), ' puis clique sur « Run ». Recharge ensuite cette page. Tes notes ne sont pas touchées.')));
    return () => {};
  }

  let alive = true;
  let frame = 0;
  const current = h('div', { class: 'goals-list' });
  const archived = h('div', { class: 'goals-archived' });
  const board = h('div', { class: 'challenges' }, h('p', { class: 'muted' }, 'Chargement des défis…'));
  let challengesState = { loading: true, error: null, list: [] };

  root.replaceChildren(
    pageHeader('Objectifs', 'Fixe-toi des objectifs et défie tes amis.', ['#/reglages', 'Réglages']),
    h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, 'En cours'), current),
    newGoalPanel(),
    h('section', { class: 'panel' },
      h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'Défis entre amis')),
      h('p', { class: 'panel__sub' }, 'Qui verra le plus de films ce mois-ci ? Chacun voit le classement ; les scores se mettent à jour quand chacun ouvre le site.'),
      board,
      newChallengePanel()),
    archived);

  /** Redessine les listes (pas les formulaires : rien de ce qui est tapé ne se perd). */
  function draw() {
    if (!alive) return;
    const active = goalStatuses();
    current.replaceChildren(...(active.length
      ? [h('ul', { class: 'goal-items' }, active.map(goalItem))]
      : [h('p', { class: 'muted panel__empty' }, 'Aucun objectif en cours : choisis un raccourci ci-dessous pour commencer.')]));
    const old = goalStatuses({ archived: true });
    archived.replaceChildren(...(old.length ? [h('details', { class: 'panel goals-archived__box' },
      h('summary', { class: 'panel__title' }, `Objectifs archivés (${old.length})`),
      h('ul', { class: 'goal-items' }, old.map((entry) => goalItem(entry, { archived: true }))))] : []));
    drawChallenges();
  }
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
  const stopStore = subscribe(later);
  const stopGoals = subscribeGoals(later);
  draw();
  refreshChallenges();

  // ------------------------------------------------------------------ un objectif
  function goalItem({ goal, status }, { archived: isArchived = false } = {}) {
    const busy = (fn) => async (event) => {
      const button = event?.currentTarget;
      if (button) button.disabled = true;
      try { await fn(); } catch (error) { toast(error.message, 'error'); } finally { if (button?.isConnected) button.disabled = false; }
    };
    const history = [...status.history].reverse(); // du plus ancien au plus récent
    const won = status.history.filter((p) => p.reached).length;
    return h('li', { class: `goal-item${status.reached && !isArchived ? ' is-reached' : ''}${isArchived ? ' is-archived' : ''}` },
      goalRing(status.percent, { text: bare(goal.kind, status.done), done: status.reached && !isArchived }),
      h('div', { class: 'goal-item__body' },
        h('h3', { class: 'goal-item__title' }, goalTitle(goal)),
        h('p', { class: 'goal-item__count' }, `${bare(goal.kind, status.done)} / ${formatAmount(goal.kind, status.target, goal.genre)} ${GOAL_PERIODS[goal.period]?.current || ''}`),
        ...(isArchived ? [] : [h('p', { class: 'goal-item__status' }, statusText(goal, status))]),
        ...(status.streak > 0 ? [h('p', { class: 'goal-item__streak' }, icon('sparkles', 14), streakText(goal.period, status.streak))] : []),
        ...(history.length ? [h('div', { class: 'goal-history' },
          h('span', { class: 'goal-history__label' }, `Historique : ${won} réussi${won > 1 ? 's' : ''} sur ${history.length}`),
          h('ol', { class: 'goal-history__dots' }, history.map((p) => h('li', {
            class: `goal-history__dot${p.reached ? ' is-ok' : ' is-missed'}`,
            title: `${p.label} : ${p.reached ? 'réussi' : 'manqué'} (${bare(goal.kind, p.done)})`,
            'aria-label': `${p.label} : ${p.reached ? 'réussi' : 'manqué'}`,
          }))))] : []),
        h('div', { class: 'goal-item__actions' },
          ...(isArchived ? [] : [toggle('Visible par mes amis', goal.visible, async (on, input) => {
            try {
              await updateGoal(goal.id, { visible: on });
              toast(on ? 'Tes amis verront cet objectif (si tu partages « Mes objectifs »).' : 'Objectif privé.');
            } catch (error) { input.checked = !on; toast(error.message, 'error'); }
          })]),
          h('div', { class: 'goal-item__buttons' },
            h('button', { class: 'btn btn--small', type: 'button', onClick: busy(() => archiveGoal(goal.id, !isArchived)) }, isArchived ? 'Reprendre' : 'Archiver'),
            h('button', { class: 'btn btn--small btn--ghost btn--danger', type: 'button', onClick: busy(async () => {
              if (!window.confirm(`Supprimer l’objectif « ${goalTitle(goal)} » et son historique ?`)) return;
              await deleteGoal(goal.id);
              toast('Objectif supprimé');
            }) }, icon('trash', 16), 'Supprimer')))));
  }

  // ------------------------------------------------------------------ nouvel objectif
  function newGoalPanel() {
    let visible = false;
    const presets = GOAL_PRESETS.map((p) => h('button', { class: 'chip-btn', type: 'button', onClick: async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await createGoal({ ...p, visible });
        toast(`Objectif ajouté : ${p.label}`);
      } catch (error) { toast(error.message, 'error'); }
      button.disabled = false;
    } }, icon('plus', 14), p.label));

    const kind = h('select', { class: 'select', id: 'goal-kind' }, Object.entries(GOAL_KINDS).map(([value, k]) => h('option', { value }, k.label)));
    const genre = h('input', { class: 'input', id: 'goal-genre', list: 'goal-genres', maxlength: 60, placeholder: 'Anime, Comédie…', value: 'Anime' });
    const genres = h('datalist', { id: 'goal-genres' }, genreOptions().map((g) => h('option', { value: g })));
    const genreField = h('label', { class: 'field', for: 'goal-genre', hidden: true }, h('span', { class: 'field__label' }, 'Genre'), genre, genres);
    const period = h('select', { class: 'select', id: 'goal-period' }, Object.entries(GOAL_PERIODS).map(([value, p]) => h('option', { value, selected: value === 'week' }, p.label)));
    const target = h('input', { class: 'input input--number', id: 'goal-target', type: 'number', inputmode: 'numeric', min: 1, max: 1000, step: 1, value: 3, required: true });
    const unit = h('span', { class: 'goal-form__unit' });
    const title = h('input', { class: 'input', id: 'goal-title', maxlength: 80, placeholder: 'Facultatif : le nom de ton objectif' });
    const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Créer l’objectif');
    const syncKind = () => {
      genreField.hidden = kind.value !== 'genre';
      unit.textContent = kind.value === 'minutes' ? 'heures' : kind.value === 'genre' ? 'œuvres' : GOAL_KINDS[kind.value].units[1];
    };
    kind.addEventListener('change', syncKind);
    syncKind();
    const form = h('form', { class: 'goal-form-custom' },
      h('div', { class: 'goal-form__grid' },
        h('label', { class: 'field', for: 'goal-kind' }, h('span', { class: 'field__label' }, 'Je compte'), kind),
        genreField,
        h('label', { class: 'field', for: 'goal-target' }, h('span', { class: 'field__label' }, 'Combien'), h('span', { class: 'goal-form__amount' }, target, unit)),
        h('label', { class: 'field', for: 'goal-period' }, h('span', { class: 'field__label' }, 'Période'), period),
        h('label', { class: 'field goal-form__wide', for: 'goal-title' }, h('span', { class: 'field__label' }, 'Nom'), title)),
      h('div', { class: 'goal-form__actions' }, submit));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const n = Number(target.value);
      if (!(n >= 1)) { target.focus(); return; }
      if (kind.value === 'genre' && !genre.value.trim()) { genre.focus(); return; }
      submit.disabled = true;
      try {
        const row = await createGoal({
          kind: kind.value, genre: genre.value, period: period.value,
          target: kind.value === 'minutes' ? n * 60 : n, title: title.value, visible,
        });
        title.value = '';
        toast(`Objectif ajouté : ${goalTitle(row)}`);
      } catch (error) { toast(error.message, 'error'); }
      submit.disabled = false;
    });

    return h('section', { class: 'panel' },
      h('h2', { class: 'panel__title' }, 'Nouvel objectif'),
      h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Raccourcis' }, presets),
      h('div', { class: 'goal-form__visible' }, toggle('Visible par mes amis', visible, (on) => { visible = on; })),
      h('details', { class: 'goal-form' }, h('summary', {}, 'Personnalisé'), form));
  }

  // ------------------------------------------------------------------ défis
  async function refreshChallenges() {
    try {
      const list = await loadChallenges();
      challengesState = { loading: false, error: null, list };
    } catch (error) {
      challengesState = { loading: false, error: error.message, list: challengesState.list };
    }
    if (alive) drawChallenges();
  }

  function drawChallenges() {
    const { loading, error, list } = challengesState;
    if (loading) return;
    if (error && !list.length) {
      board.replaceChildren(h('p', { class: 'muted' }, 'Les défis ne peuvent pas être chargés pour le moment. Réessaie plus tard.'));
      return;
    }
    board.replaceChildren(...(list.length
      ? list.map(challengeCard)
      : [h('p', { class: 'muted' }, 'Aucun défi pour l’instant. Lance le premier !')]));
  }

  function challengeCard(c) {
    const today = todayISO();
    const me = state.user.id;
    const phase = c.starts_on > today ? 'À venir' : c.ends_on < today ? 'Terminé' : 'En cours';
    const invited = c.my_status === 'invited';
    const fmt = (score) => (c.kind === 'minutes' ? `${bare('minutes', score)} h` : formatNumber(score));
    const members = [...(c.members || [])].sort((a, b) => (b.status === 'joined') - (a.status === 'joined') || b.score - a.score);
    const joined = members.filter((m) => m.status === 'joined');
    const act = (fn) => async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await fn(); await refreshChallenges(); } catch (error) { toast(error.message, 'error'); drawChallenges(); } finally { if (button.isConnected) button.disabled = false; }
    };
    return h('article', { class: `challenge${invited ? ' is-invited' : ''}` },
      h('div', { class: 'challenge__head' },
        h('h3', { class: 'challenge__title' }, c.title),
        h('span', { class: `challenge__phase${phase === 'En cours' ? ' is-live' : ''}` }, invited ? 'Invitation' : phase)),
      h('p', { class: 'challenge__meta' }, `${capitalizeFirst(kindNoun(c.kind, c.genre))} · du ${formatDate(c.starts_on, { short: true })} au ${formatDate(c.ends_on, { short: true })}`),
      ...(invited ? [h('div', { class: 'challenge__invite' },
        h('p', {}, 'Tu es invité à ce défi.'),
        h('button', { class: 'btn btn--small btn--primary', type: 'button', onClick: act(() => answerChallenge(c.id, true)) }, 'Accepter'),
        h('button', { class: 'btn btn--small', type: 'button', onClick: act(() => answerChallenge(c.id, false)) }, 'Refuser'))] : []),
      h('ol', { class: 'challenge__board' }, members.map((m) => {
        const isMe = m.user_id === me;
        const rank = m.status === 'joined' ? joined.indexOf(m) + 1 : null;
        const score = isMe && m.status === 'joined' ? myScore(c) : m.score;
        return h('li', { class: `challenge__row${isMe ? ' is-me' : ''}${m.status !== 'joined' ? ' is-pending' : ''}` },
          h('span', { class: 'challenge__rank' }, rank ? String(rank) : '–'),
          h('span', { class: 'challenge__who' }, isMe ? 'Moi' : (m.pseudo || 'Ami')),
          h('span', { class: 'challenge__score' }, m.status === 'joined' ? fmt(score) : 'invité'));
      })),
      ...(invited && c.owner !== me ? [] : [h('div', { class: 'challenge__foot' },
        h('button', { class: 'btn btn--small btn--ghost', type: 'button', onClick: act(async () => {
          const owner = c.owner === me;
          if (!window.confirm(owner ? `Supprimer le défi « ${c.title} » pour tout le monde ?` : `Quitter le défi « ${c.title} » ?`)) return;
          await leaveChallenge(c);
        }) }, c.owner === me ? 'Supprimer le défi' : 'Quitter'))]));
  }

  function newChallengePanel() {
    const today = todayISO();
    const month = periodBounds(periodOf('month', today));
    const title = h('input', { class: 'input', id: 'challenge-title', maxlength: 80, required: true, placeholder: 'Qui verra le plus de films en décembre ?' });
    const kind = h('select', { class: 'select', id: 'challenge-kind' }, Object.entries(GOAL_KINDS).map(([value, k]) => h('option', { value }, k.label)));
    const genre = h('input', { class: 'input', id: 'challenge-genre', list: 'challenge-genres', maxlength: 60, value: 'Anime' });
    const genreField = h('label', { class: 'field', for: 'challenge-genre', hidden: true }, h('span', { class: 'field__label' }, 'Genre'), genre,
      h('datalist', { id: 'challenge-genres' }, genreOptions().map((g) => h('option', { value: g }))));
    const start = h('input', { class: 'input', id: 'challenge-start', type: 'date', value: today, required: true });
    const end = h('input', { class: 'input', id: 'challenge-end', type: 'date', value: month.to, required: true });
    const thisMonth = h('button', { class: 'btn btn--small', type: 'button' }, icon('calendar', 16), 'Ce mois-ci');
    const friendsBox = h('div', { class: 'challenge-form__friends' }, h('p', { class: 'muted' }, 'Chargement de tes amis…'));
    const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Lancer le défi');
    const picked = new Set();

    kind.addEventListener('change', () => { genreField.hidden = kind.value !== 'genre'; });
    thisMonth.addEventListener('click', () => {
      start.value = month.from;
      end.value = month.to;
      if (!title.value.trim()) title.value = `Qui verra le plus de ${kindNoun(kind.value, genre.value)} ${GOAL_PERIODS.month.current} ?`.slice(0, 80);
    });

    loadFriendships().then(({ friends }) => {
      if (!alive) return;
      friendsBox.replaceChildren(...(friends.length
        ? [h('span', { class: 'field__label' }, 'Inviter'), h('div', { class: 'chip-row' }, friends.map((f) => {
          const box = h('input', { type: 'checkbox', class: 'chip-check__input', value: f.id });
          box.addEventListener('change', () => { if (box.checked) picked.add(f.id); else picked.delete(f.id); });
          return h('label', { class: 'chip-check' }, box, h('span', {}, f.pseudo));
        }))]
        : [h('p', { class: 'muted' }, 'Ajoute d’abord des amis (onglet Amis) pour les défier.')]));
    }).catch(() => { if (alive) friendsBox.replaceChildren(h('p', { class: 'muted' }, 'Tes amis ne peuvent pas être chargés pour le moment.')); });

    const form = h('form', { class: 'challenge-form' },
      h('label', { class: 'field', for: 'challenge-title' }, h('span', { class: 'field__label' }, 'Titre'), title),
      h('div', { class: 'goal-form__grid' },
        h('label', { class: 'field', for: 'challenge-kind' }, h('span', { class: 'field__label' }, 'On compte'), kind),
        genreField,
        h('label', { class: 'field', for: 'challenge-start' }, h('span', { class: 'field__label' }, 'Début'), start),
        h('label', { class: 'field', for: 'challenge-end' }, h('span', { class: 'field__label' }, 'Fin'), end)),
      h('div', { class: 'challenge-form__month' }, thisMonth),
      friendsBox,
      h('div', { class: 'goal-form__actions' }, submit));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!title.value.trim()) { title.focus(); return; }
      if (!start.value || !end.value || end.value < start.value) { toast('La date de fin doit venir après le début.', 'error'); return; }
      if ((Date.parse(end.value) - Date.parse(start.value)) / 86400000 > 366) { toast('Un défi dure au plus un an.', 'error'); return; }
      if (kind.value === 'genre' && !genre.value.trim()) { genre.focus(); return; }
      submit.disabled = true;
      try {
        const list = await createChallenge({ title: title.value, kind: kind.value, genre: genre.value, starts_on: start.value, ends_on: end.value, friends: [...picked] });
        challengesState = { loading: false, error: null, list };
        drawChallenges();
        title.value = '';
        form.closest('details').open = false;
        toast(picked.size ? 'Défi lancé : tes amis sont invités.' : 'Défi lancé.');
      } catch (error) { toast(error.message, 'error'); }
      submit.disabled = false;
    });
    return h('details', { class: 'goal-form challenge-new' }, h('summary', {}, icon('plus', 16), 'Lancer un défi'), form);
  }

  return () => {
    alive = false;
    cancelAnimationFrame(frame);
    stopStore();
    stopGoals();
  };
}

const capitalizeFirst = (text) => (text ? text[0].toLocaleUpperCase('fr') + text.slice(1) : text);
