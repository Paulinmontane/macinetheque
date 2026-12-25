// ============================================================================
//  Objectifs personnalisés et défis entre amis (V5 « social ») : les données.
//
//  - Mes objectifs sont dans la table goals (state.goals, lue par js/store.js).
//    Les règles de calcul (progression, série de périodes réussies,
//    historique, score d'un défi) sont dans js/stats/core.js.
//  - Après chaque changement de mes données, on recalcule et on enregistre un
//    petit « instantané » goals.progress = { period, done, target, streak,
//    ends, at } — seulement s'il a changé — pour que mes amis (profil) et le
//    serveur de notifications (« plus que 3 jours ») le voient.
//  - Objectif atteint (une fois par période) : petite animation, notification
//    (rpc notify_goal, déjà marquée lue si l'animation a été vue) et, si
//    l'objectif est visible par mes amis, une ligne du fil d'activité.
//  - Défis : tables challenges / challenge_members, classement par la
//    fonction my_challenges() ; mon score est calculé ici et enregistré
//    dans MA ligne (les autres scores sont calculés par chacun chez soi).
//  Rien de tout cela ne s'active tant que la migration n'est pas collée
//  (state.social faux).
// ============================================================================
import { sb } from './supabase.js';
import { state, subscribe, savePrefs } from './store.js';
import { viewingsOf, goalStatus, challengeScore } from './stats/core.js';
import { publishActivity } from './activity.js';
import { celebrateGoal } from './ui/celebrate.js';
import { todayISO, formatNumber, shiftDate } from './utils.js';

/** Lève une erreur lisible si Supabase répond par une erreur. */
function check({ data, error }) {
  if (error) {
    console.error('[Objectifs]', error);
    // limite anti-abus de la base (audit de sécurité) : message lisible
    if (error.message === 'limite_atteinte') throw new Error(error.hint || 'Limite atteinte : réessaie plus tard.');
    throw new Error(error.message || 'Erreur de base de données');
  }
  return data;
}

// ---------------------------------------------------------------------------
//  Vocabulaire
// ---------------------------------------------------------------------------
/** Types d'objectifs : [singulier, pluriel] et texte d'aide. */
export const GOAL_KINDS = {
  films: { label: 'Films vus', units: ['film', 'films'] },
  series: { label: 'Séries terminées', units: ['série terminée', 'séries terminées'] },
  episodes: { label: 'Épisodes vus', units: ['épisode', 'épisodes'] },
  minutes: { label: 'Temps de visionnage', units: ['heure', 'heures'] },
  genre: { label: 'Œuvres d’un genre', units: ['œuvre', 'œuvres'] },
};

/** Périodes : « par soirée », « aujourd'hui », « soirées d'affilée »… */
export const GOAL_PERIODS = {
  day: { label: 'Chaque jour', per: 'par soirée', current: 'ce soir', units: ['soirée', 'soirées'] },
  week: { label: 'Chaque semaine', per: 'par semaine', current: 'cette semaine', units: ['semaine', 'semaines'] },
  month: { label: 'Chaque mois', per: 'par mois', current: 'ce mois-ci', units: ['mois', 'mois'] },
  year: { label: 'Chaque année', per: 'par an', current: 'cette année', units: ['année', 'années'] },
};

/** Raccourcis proposés à la création. */
export const GOAL_PRESETS = [
  { id: 'soiree', label: '1 film par soirée', kind: 'films', period: 'day', target: 1 },
  { id: 'semaine', label: '3 films par semaine', kind: 'films', period: 'week', target: 3 },
  { id: 'serie-mois', label: '1 série terminée par mois', kind: 'series', period: 'month', target: 1 },
  { id: 'episodes-mois', label: '20 épisodes ce mois-ci', kind: 'episodes', period: 'month', target: 20 },
  { id: 'animes-annee', label: '5 animes cette année', kind: 'genre', genre: 'Anime', period: 'year', target: 5 },
];

const plural = (n, [one, many]) => (Math.abs(n) >= 2 ? many : one);

/** « 3 films », « 1 série terminée », « 12 h », « 5 animes », « 2 œuvres « Drama » ». */
export function formatAmount(kind, value, genre = null) {
  if (kind === 'minutes') {
    const hours = value / 60;
    return `${formatNumber(hours, Number.isInteger(hours) ? 0 : 1)} h`;
  }
  if (kind === 'genre') {
    if (/^animes?$/i.test(String(genre || ''))) return `${formatNumber(value)} ${plural(value, ['anime', 'animes'])}`;
    return `${formatNumber(value)} ${plural(value, GOAL_KINDS.genre.units)} « ${genre} »`;
  }
  return `${formatNumber(value)} ${plural(value, GOAL_KINDS[kind]?.units || ['', ''])}`;
}

/** Nom d'un objectif : son titre, sinon « 3 films par semaine ». */
export function goalTitle(goal) {
  if (goal.title) return goal.title;
  return `${formatAmount(goal.kind, goal.target, goal.genre)} ${GOAL_PERIODS[goal.period]?.per || ''}`.trim();
}

/** « 5 soirées d'affilée » */
export function streakText(period, n) {
  return `${formatNumber(n)} ${plural(n, GOAL_PERIODS[period]?.units || ['période', 'périodes'])} d’affilée`;
}

/** Nom d'un type de défi / d'objectif pour un classement : « films », « animes »… */
export function kindNoun(kind, genre = null) {
  if (kind === 'genre') return /^animes?$/i.test(String(genre || '')) ? 'animes' : `œuvres « ${genre} »`;
  if (kind === 'minutes') return 'heures';
  return GOAL_KINDS[kind]?.units[1] || kind;
}

// ---------------------------------------------------------------------------
//  Calculs (mis en mémoire tant que les données ne changent pas)
// ---------------------------------------------------------------------------
/** Visionnages (js/stats/core.js), recalculés seulement si les données ont changé. */
export const viewingsData = () => viewingsOf(state.items, state.ratings, state.rev);

/** Mes objectifs avec leur état du jour : [{ goal, status }] (en cours, ou archivés). */
export function goalStatuses({ archived = false } = {}) {
  if (!state.social) return [];
  const today = todayISO();
  const data = viewingsData();
  return state.goals.filter((g) => (archived ? !!g.archived_at : !g.archived_at)).map((goal) => ({ goal, status: goalStatus(goal, data, today) }));
}

// ---------------------------------------------------------------------------
//  Écriture des objectifs
// ---------------------------------------------------------------------------
const listeners = new Set();
/** Les pages qui montrent les objectifs se redessinent quand ils changent. */
export function subscribeGoals(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function changed() { for (const fn of listeners) fn(); }

function replaceGoal(row) {
  state.goals = state.goals.some((g) => g.id === row.id) ? state.goals.map((g) => (g.id === row.id ? row : g)) : [...state.goals, row];
}

/** Nouvel objectif : { kind, genre, period, target, title, visible }. */
export async function createGoal({ kind, genre = null, period, target, title = null, visible = false }) {
  if (!state.social) throw new Error('Colle d’abord le fichier supabase/migration_v5_social.sql dans Supabase.');
  const row = check(await sb.from('goals').insert({
    user_id: state.user.id, kind, genre: kind === 'genre' ? String(genre || '').trim().slice(0, 60) : null,
    period, target: Math.max(1, Math.min(100000, Math.round(Number(target) || 1))),
    title: title ? String(title).trim().slice(0, 80) || null : null, visible: !!visible,
  }).select().single());
  replaceGoal(row);
  changed();
  scheduleSync();
  return row;
}

/** Modifie un objectif (titre, visibilité, archivage…). */
export async function updateGoal(id, patch) {
  const row = check(await sb.from('goals').update(patch).eq('id', id).select().single());
  replaceGoal(row);
  changed();
  return row;
}

/** Archive (ou ressort) un objectif : il garde son historique. */
export function archiveGoal(id, archived = true) {
  return updateGoal(id, { archived_at: archived ? new Date().toISOString() : null }).then((row) => { scheduleSync(); return row; });
}

export async function deleteGoal(id) {
  check(await sb.from('goals').delete().eq('id', id));
  state.goals = state.goals.filter((g) => g.id !== id);
  changed();
}

/** Réglages › Objectif de l'année : l'objectif « films / an » en cours (page Objectifs), ou null. */
const yearGoal = () => state.goals.find((g) => g.kind === 'films' && g.period === 'year' && !g.archived_at) || null;
/** Son nombre de films, 0 s'il n'y en a pas (sans la migration « social » : l'ancien réglage prefs.goal). */
export const yearGoalFilms = () => Number(state.social ? yearGoal()?.target : state.prefs?.goal?.films) || 0;

/** Change l'objectif de l'année (créé s'il n'existe pas) ; 0 : l'archive. */
export async function setYearGoal(films) {
  if (!state.social) { await savePrefs({ goal: films ? { films } : null }); return; }
  const goal = yearGoal();
  if (!films) {
    if (goal) await archiveGoal(goal.id);
    if (state.prefs?.goal) await savePrefs({ goal: null }); // ancien réglage pas encore repris : il ne doit pas revenir
  } else if (goal) { await updateGoal(goal.id, { target: films }); scheduleSync(); } else await newYearGoal(films);
}
const newYearGoal = (films) => createGoal({ kind: 'films', period: 'year', target: films, title: 'Objectif de l’année' });

/**
 * L'ancien réglage (prefs.goal.films, V4) devient un objectif « films / an », puis il est vidé :
 * repris une seule fois. Rien n'est créé si un objectif « films / an » existe déjà, même archivé
 * (il l'a été exprès). Tout est relu dans la base : la copie de cet appareil peut être ancienne.
 */
async function migrateYearGoal() {
  if (!state.social || !state.v4 || (state.prefs?.goalsMigrated && !state.prefs.goal)) return;
  if (state.prefs?.goal) {
    const [settings, goals] = (await Promise.all([
      sb.from('user_settings').select('prefs').eq('user_id', state.user.id).maybeSingle(),
      sb.from('goals').select('id').eq('kind', 'films').eq('period', 'year').limit(1),
    ])).map(check);
    const films = Math.floor(Number(settings?.prefs?.goal?.films));
    if (films >= 1 && !goals.length) await newYearGoal(films);
  }
  await savePrefs({ goal: null, goalsMigrated: true });
}

// ---------------------------------------------------------------------------
//  Suivi : instantané de progression, « objectif atteint », scores des défis
// ---------------------------------------------------------------------------
// Animation déjà vue sur cet appareil (si l'enregistrement de l'instantané a échoué)
const seenKey = (goal, period) => `macinetheque:objectif:${goal.id}:${period}`;
function seenHere(goal, period) { try { return localStorage.getItem(seenKey(goal, period)) === '1'; } catch { return false; } }
function markSeenHere(goal, period) { try { localStorage.setItem(seenKey(goal, period), '1'); } catch { /* stockage indisponible */ } }

/** Instantané enregistré dans goals.progress. */
function snapshotOf(status) {
  return { period: status.period.key, done: status.done, target: status.target, streak: status.streak, ends: status.ends, at: new Date().toISOString() };
}
const sameSnapshot = (a, b) => !!a && ['period', 'done', 'target', 'streak', 'ends'].every((k) => a[k] === b[k]);

/**
 * Recalcule mes objectifs en cours. Enregistre les instantanés qui ont changé ;
 * pour chaque objectif qui vient d'être atteint : animation (sauf `silent`),
 * notification et fil d'activité (s'il est visible par mes amis).
 */
async function syncProgress({ silent = false } = {}) {
  if (!state.social || !state.user || !state.loaded) return;
  const uid = state.user.id;
  for (const { goal, status } of goalStatuses()) {
    if (state.user?.id !== uid) return; // déconnecté entre-temps
    const prev = goal.progress || null;
    const key = status.period.key;
    const wasReached = !!prev && prev.period === key && Number(prev.done) >= status.target;
    const snap = snapshotOf(status);
    if (!sameSnapshot(prev, snap)) {
      const { error } = await sb.from('goals').update({ progress: snap }).eq('id', goal.id);
      if (error) console.warn('[Objectifs] progression non enregistrée :', error.message);
      else replaceGoal({ ...goal, progress: snap });
    }
    if (!status.reached || wasReached || seenHere(goal, key)) continue;
    markSeenHere(goal, key);
    const title = goalTitle(goal);
    const detail = status.streak > 1 ? streakText(goal.period, status.streak) : status.label;
    if (!silent) celebrateGoal({ title, detail });
    sb.rpc('notify_goal', { goal: goal.id, period: key, title: 'Objectif atteint', body: `${title} (${status.label})`, seen: !silent })
      .then(({ error }) => { if (error) console.warn('[Objectifs] notification :', error.message); }, () => {});
    if (goal.visible) publishActivity('goal', null, { detail: `${title} (${status.label})`.slice(0, 300) });
  }
  await updateMyScores().catch((error) => console.warn('[Défis] scores non enregistrés :', error.message));
}

let started = null; // utilisateur pour qui le suivi a démarré
let subscribed = false;
let firstRun = Promise.resolve();
let running = false;
let again = false;
let timer = null;

/** Recalcul groupé un peu après le dernier changement (une seule série de requêtes). */
export function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => { runSync().catch((error) => console.warn('[Objectifs]', error.message)); }, 900);
}
async function runSync() {
  await firstRun;
  if (running) { again = true; return; }
  running = true;
  try { await syncProgress(); } finally {
    running = false;
    if (again) { again = false; scheduleSync(); }
  }
}

/**
 * À appeler une fois les données chargées (fait par startBadges,
 * js/views/badges.js) : reprise de l'objectif V4, défis, puis rattrapage
 * silencieux et écoute des changements.
 */
export function startGoals() {
  if (!state.social || !state.user || started === state.user.id) return;
  started = state.user.id;
  firstRun = (async () => {
    try { await migrateYearGoal(); } catch (error) { console.warn('[Objectifs] reprise de l’objectif V4 :', error.message); }
    await loadChallenges().catch(() => {});
    await syncProgress({ silent: true }).catch((error) => console.warn('[Objectifs]', error.message));
  })();
  if (subscribed) return;
  subscribed = true;
  subscribe(() => { if (state.social && state.user) scheduleSync(); });
}

// ---------------------------------------------------------------------------
//  Défis entre amis
// ---------------------------------------------------------------------------
export let challenges = []; // dernier résultat de my_challenges()
export const CHALLENGE_GRACE_DAYS = 7; // un score se met encore à jour une semaine après la fin (visionnages saisis en retard)

/** Mes défis (invitations comprises), avec le classement. */
export async function loadChallenges() {
  if (!state.social) return [];
  challenges = check(await sb.rpc('my_challenges')) || [];
  await updateMyScores().catch((error) => console.warn('[Défis] scores non enregistrés :', error.message));
  return challenges;
}

/** Mon score dans un défi (js/stats/core.js). */
export function myScore(challenge) {
  return challengeScore(viewingsData(), challenge, todayISO());
}

/** Enregistre mon score dans chaque défi rejoint, s'il a changé. */
async function updateMyScores() {
  if (!state.social || !state.user) return;
  const today = todayISO();
  for (const c of challenges) {
    if (c.my_status !== 'joined' || c.starts_on > today || shiftDate(c.ends_on, CHALLENGE_GRACE_DAYS) < today) continue;
    const me = (c.members || []).find((m) => m.user_id === state.user.id);
    const score = myScore(c);
    if (me && me.score === score) continue;
    const at = new Date().toISOString();
    check(await sb.from('challenge_members').update({ score, score_at: at }).eq('challenge_id', c.id).eq('user_id', state.user.id));
    if (me) Object.assign(me, { score, score_at: at });
    c.members = [...(c.members || [])].sort((a, b) => b.score - a.score || String(a.pseudo || '').localeCompare(String(b.pseudo || ''), 'fr'));
    changed();
  }
}

/**
 * Nouveau défi : { title, kind, genre, starts_on, ends_on, friends: [id…] }.
 * Je le rejoins tout de suite ; mes amis sont invités (ils acceptent ou refusent).
 */
export async function createChallenge({ title, kind, genre = null, starts_on, ends_on, friends = [] }) {
  if (!state.social) throw new Error('Colle d’abord le fichier supabase/migration_v5_social.sql dans Supabase.');
  const row = check(await sb.from('challenges').insert({
    owner: state.user.id, title: String(title).trim().slice(0, 80), kind,
    genre: kind === 'genre' ? String(genre || '').trim().slice(0, 60) : null, starts_on, ends_on,
  }).select().single());
  const added = await sb.from('challenge_members').insert([
    { challenge_id: row.id, user_id: state.user.id, status: 'joined' },
    ...friends.map((id) => ({ challenge_id: row.id, user_id: id, status: 'invited' })),
  ]);
  // participants refusés (un ami vient de me retirer) : pas de défi vide, réessayer en ferait un deuxième
  if (added.error) await sb.from('challenges').delete().eq('id', row.id);
  check(added);
  return loadChallenges();
}

/** Accepter (true) ou refuser (false) une invitation. */
export async function answerChallenge(id, accept) {
  if (accept) check(await sb.from('challenge_members').update({ status: 'joined' }).eq('challenge_id', id).eq('user_id', state.user.id));
  else check(await sb.from('challenge_members').delete().eq('challenge_id', id).eq('user_id', state.user.id));
  return loadChallenges();
}

/** Quitter un défi (ou le supprimer pour tout le monde si je l'ai créé). */
export async function leaveChallenge(challenge) {
  if (challenge.owner === state.user.id) check(await sb.from('challenges').delete().eq('id', challenge.id));
  else check(await sb.from('challenge_members').delete().eq('challenge_id', challenge.id).eq('user_id', state.user.id));
  return loadChallenges();
}
