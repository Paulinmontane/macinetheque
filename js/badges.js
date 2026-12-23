// ============================================================================
//  Badges (16, à niveaux : V7 mission 4) et objectif de l'année : définitions et calcul.
//
//  Tout est calculé à partir des notes / visionnages (via js/stats/core.js) :
//  fonctions « pures » (aucun accès au réseau ni à la page).
//  La date d'obtention d'un badge est la date du visionnage qui l'a débloqué
//  (ex. 10e film → la date du 10e film vu). Un visionnage « sans date » compte
//  pour le total, mais compte comme le plus ancien : si c'est lui qui débloque
//  le badge, la date est inconnue (null) et le jour de la détection sert de date.
// ============================================================================
import { viewingsOf, inPeriod, addDays, finishedSeries, matchesGenre, goalStatus } from './stats/core.js';
import { isAnime } from './anime.js';

// ---------------------------------------------------------------------------
//  V7 mission 4 : 16 badges sobres, chacun avec 1 à 3 niveaux (I, II, III).
//  Un niveau obtenu est enregistré dans user_badges sous « <id>-<niveau> »
//  (ex. « collectionneur-2 »). Les badges des versions précédentes (« film-10 »…)
//  restent dans la base mais ne sont plus affichés.
// ---------------------------------------------------------------------------
/**
 *  id     : identifiant (minuscules, chiffres, tirets)
 *  levels : seuils des niveaux (1 seul = badge sans niveau)
 *  unit   : [singulier, pluriel] de ce qui est compté
 *  glyph  : forme dessinée (0 à 7, voir js/views/badges.js)
 */
export const BADGES = [
  { id: 'premiere-note', name: 'Première note', text: 'Noter une première œuvre.', levels: [1], unit: ['note', 'notes'] },
  { id: 'collectionneur', name: 'Collectionneur', text: 'Films vus.', levels: [10, 50, 100], unit: ['film', 'films'] },
  { id: 'marathonien', name: 'Marathonien', text: 'Heures de visionnage.', levels: [24, 100, 500], unit: ['heure', 'heures'] },
  { id: 'serie-complete', name: 'Série complète', text: 'Séries terminées (toutes leurs saisons vues).', levels: [1, 5, 15], unit: ['série', 'séries'] },
  { id: 'regulier', name: 'Régulier', text: 'Jours d’affilée avec au moins un visionnage.', levels: [7, 30, 100], unit: ['jour', 'jours'] },
  { id: 'mois-tenu', name: 'Mois tenu', text: 'Objectif du mois atteint, plusieurs mois de suite.', levels: [1, 3, 6], unit: ['mois', 'mois'] },
  { id: 'critique', name: 'Critique', text: 'Commentaires écrits sur tes visionnages.', levels: [10, 50, 200], unit: ['commentaire', 'commentaires'] },
  { id: 'exigeant', name: 'Exigeant', text: 'Œuvres notées 2 ou moins.', levels: [10, 30], unit: ['note', 'notes'] },
  { id: 'enthousiaste', name: 'Enthousiaste', text: 'Œuvres notées 4,5 ou plus.', levels: [10, 30], unit: ['note', 'notes'] },
  { id: 'eclectique', name: 'Éclectique', text: 'Genres différents vus.', levels: [5, 8, 12], unit: ['genre', 'genres'] },
  { id: 'globe-trotter', name: 'Globe-trotter', text: 'Pays d’origine différents.', levels: [5, 15, 30], unit: ['pays', 'pays'] },
  { id: 'classiques', name: 'Classiques', text: 'Films d’avant 1980 vus.', levels: [5, 15, 40], unit: ['film', 'films'] },
  { id: 'anime', name: 'Animé', text: 'Animes terminés (séries finies ou films vus).', levels: [3, 10, 25], unit: ['anime', 'animes'] },
  { id: 'documentaires', name: 'Documentaires', text: 'Documentaires vus.', levels: [5, 15, 30], unit: ['documentaire', 'documentaires'] },
  { id: 'sociable', name: 'Sociable', text: 'Amis ajoutés.', levels: [1, 3, 10], unit: ['ami', 'amis'] },
  { id: 'conseiller', name: 'Conseiller', text: 'Listes partagées avec des amis.', levels: [1, 3, 10], unit: ['liste', 'listes'] },
].map((badge, index) => ({ ...badge, glyph: index % 8 }));

const ROMAN = ['', 'I', 'II', 'III'];
/** Nom d'un niveau : « Collectionneur II » (un badge sans niveau garde son nom). */
export const levelName = (badge, level) => (badge.levels.length > 1 ? `${badge.name} ${ROMAN[level]}` : badge.name);
/** Clé enregistrée dans user_badges pour un niveau. */
export const levelKey = (badge, level) => `${badge.id}-${level}`;

/** Le badge (et son niveau) d'une clé « collectionneur-2 » ; null pour une clé inconnue (anciens badges). */
export function badgeFromKey(key) {
  const match = /^([a-z0-9-]+)-([1-3])$/.exec(String(key || ''));
  const badge = match && BADGES.find((b) => b.id === match[1]);
  const level = match ? Number(match[2]) : 0;
  if (!badge || level > badge.levels.length) return null;
  return { ...badge, key, level, name: levelName(badge, level), text: `${badge.text} Niveau ${ROMAN[level] || '1'} : ${badge.levels[level - 1]} ${badge.unit[badge.levels[level - 1] > 1 ? 1 : 0]}.` };
}

/** Dates triées (les « inconnues » en premier, comme des visionnages anciens). */
const sortedDates = (list) => list.map((value) => value || '').sort();

/** Pour une liste de dates : la date où chaque seuil est atteint ('' = inconnue, null = pas atteint). */
function reachedDates(dates, levels) {
  const sorted = sortedDates(dates);
  return { value: sorted.length, dates: levels.map((target) => (sorted.length >= target ? sorted[target - 1] : null)) };
}

/** Visionnages du plus ancien au plus récent (dates inconnues d'abord). Comparaison directe : bien plus rapide que localeCompare. */
const parDate = (viewings) => [...viewings].sort((a, b) => { const x = a.date || ''; const y = b.date || ''; return x < y ? -1 : x > y ? 1 : 0; });

/** Choses DIFFÉRENTES (genres, pays…) : jour où la N-ième nouvelle chose est vue. */
function distinctDates(viewings, keysOf, levels) {
  const ordered = parDate(viewings);
  const seen = new Set();
  const firsts = [];
  for (const v of ordered) {
    for (const key of keysOf(v)) {
      const k = String(key).toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      firsts.push(v.date || '');
    }
  }
  return { value: seen.size, dates: levels.map((target) => (firsts.length >= target ? firsts[target - 1] : null)) };
}

/** Une œuvre ne compte qu'une fois (date de son premier visionnage). */
function firstPerWork(viewings) {
  const first = new Map();
  for (const v of viewings) {
    const current = first.get(v.itemId);
    if (current === undefined || (v.date || '') < current) first.set(v.itemId, v.date || '');
  }
  return [...first.values()];
}

/** Heures de visionnage : jour où le total dépasse chaque seuil (en heures). */
function hoursDates(viewings, levels) {
  const ordered = parDate(viewings);
  let minutes = 0;
  const dates = levels.map(() => null);
  for (const v of ordered) {
    minutes += v.minutes || 0;
    levels.forEach((hours, i) => { if (dates[i] === null && minutes >= hours * 60) dates[i] = v.date || ''; });
  }
  return { value: Math.floor(minutes / 60), dates };
}

/** Jours d'affilée : plus longue suite, et jour où elle atteint chaque seuil. */
function streakDates(viewings, levels) {
  const days = [...new Set(viewings.map((v) => v.date).filter(Boolean))].sort();
  let longest = 0;
  let run = 0;
  const dates = levels.map(() => null);
  for (let i = 0; i < days.length; i += 1) {
    run = i > 0 && days[i] === addDays(days[i - 1], 1) ? run + 1 : 1;
    longest = Math.max(longest, run);
    levels.forEach((target, k) => { if (dates[k] === null && run >= target) dates[k] = days[i]; });
  }
  return { value: longest, dates };
}

/**
 * « Mois tenu » : mois d'affilée où un objectif mensuel (page Objectifs) est atteint.
 * La date d'un niveau est le dernier jour du mois qui l'atteint (aujourd'hui pour le mois en cours).
 */
function monthsDates(goals, data, today, levels) {
  let value = 0;
  const dates = levels.map(() => null);
  for (const goal of (goals || []).filter((g) => g.period === 'month')) {
    const status = goalStatus(goal, data, today);
    // du plus ancien au plus récent : mois passés, puis le mois en cours s'il est déjà réussi
    const months = [...status.history].reverse().map((m) => ({ key: m.key, ok: m.reached }));
    if (status.reached) months.push({ key: status.period.key, ok: true, current: true });
    let run = 0;
    for (const m of months) {
      run = m.ok ? run + 1 : 0;
      value = Math.max(value, run);
      const end = m.current ? today : addDays(`${shiftMonth(m.key)}-01`, -1);
      levels.forEach((target, k) => { if (run >= target && (dates[k] === null || end < dates[k])) dates[k] = end; });
    }
  }
  return { value, dates };
}
/** « 2026-03 » → « 2026-04 ». */
function shiftMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Un nombre connu sans date (amis, listes partagées) : chaque seuil atteint compte d'aujourd'hui. */
const countNow = (count, levels) => ({ value: count ?? 0, dates: levels.map((target) => (count != null && count >= target ? '' : null)) });

/**
 * Calcule l'état des 16 badges.
 *   extra : { friends, sharedLists, goals, today, rev } (amis, listes partagées : null = pas encore connus ;
 *           rev : version des données, pour ne pas refaire un calcul déjà fait)
 * Renvoie [{ ...définition, value, level, next, dates }] :
 *   level : niveau obtenu (0 = aucun) ; next : seuil suivant (null = tout obtenu)
 *   dates : pour chaque niveau, 'AAAA-MM-JJ', '' (obtenu, date inconnue) ou null (pas obtenu)
 */
export function computeBadges(items, ratings, extra = {}) {
  const data = viewingsOf(items, ratings, extra.rev);
  const today = extra.today || new Date().toISOString().slice(0, 10);
  const views = data.viewings;
  const films = views.filter((v) => v.kind === 'film');
  const workRows = ratings.filter((row) => row.season == null && row.episode == null && row.rating != null && items.has(row.item_id));
  const dayOf = (row) => row.watched_on || String(row.created_at || '').slice(0, 10) || '';
  const finished = finishedSeries(data);
  const level = (id) => BADGES.find((b) => b.id === id).levels;

  const results = {
    'premiere-note': reachedDates(ratings.filter((row) => row.rating != null && items.has(row.item_id)).map(dayOf), level('premiere-note')),
    collectionneur: reachedDates(films.map((v) => v.date), level('collectionneur')),
    marathonien: hoursDates(views, level('marathonien')),
    'serie-complete': reachedDates(finished.map((s) => s.date), level('serie-complete')),
    regulier: streakDates(views, level('regulier')),
    'mois-tenu': monthsDates(extra.goals, data, today, level('mois-tenu')),
    critique: reachedDates(ratings.filter((row) => row.comment && String(row.comment).trim() && items.has(row.item_id)).map(dayOf), level('critique')),
    exigeant: reachedDates(workRows.filter((row) => Number(row.rating) <= 2).map(dayOf), level('exigeant')),
    enthousiaste: reachedDates(workRows.filter((row) => Number(row.rating) >= 4.5).map(dayOf), level('enthousiaste')),
    eclectique: distinctDates(views, (v) => (v.item.genres || []).filter((g) => !/^anime$/i.test(g)), level('eclectique')),
    'globe-trotter': distinctDates(views, (v) => v.item.countries || [], level('globe-trotter')),
    classiques: reachedDates(films.filter((v) => v.item.year && v.item.year < 1980).map((v) => v.date), level('classiques')),
    anime: reachedDates([...finished.filter((s) => isAnime(s.item)).map((s) => s.date), ...films.filter((v) => isAnime(v.item)).map((v) => v.date)], level('anime')),
    documentaires: reachedDates(firstPerWork(views.filter((v) => matchesGenre(v.item, 'Documentaire'))), level('documentaires')),
    sociable: countNow(extra.friends, level('sociable')),
    conseiller: countNow(extra.sharedLists, level('conseiller')),
  };
  return BADGES.map((badge) => {
    const r = results[badge.id];
    const reached = r.dates.filter((d) => d !== null).length;
    return { ...badge, value: r.value, dates: r.dates, level: reached, next: badge.levels[reached] ?? null };
  });
}

/** Tous les niveaux obtenus : [{ ...badge du niveau (badgeFromKey), date }] (date '' = inconnue). */
export function earnedLevels(badges) {
  return badges.flatMap((badge) => badge.dates.map((date, i) => (date === null ? null : { ...badgeFromKey(levelKey(badge, i + 1)), date })).filter(Boolean));
}

/** Niveaux de badges obtenus pendant une année (AAAA), pour le récap annuel. */
export function badgesOfYear(items, ratings, year, extra = {}) {
  return earnedLevels(computeBadges(items, ratings, extra)).filter((b) => b.date && b.date.startsWith(String(year)));
}

/** Écart en jours entre deux dates AAAA-MM-JJ. */
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/**
 * Objectif de l'année : prefs.goal = { films: 100 } (nombre de films à voir
 * pendant l'année en cours). Renvoie null s'il n'y a pas d'objectif.
 *   done      : films vus cette année (calcul de js/stats/core.js)
 *   expected  : où l'on devrait en être à cette date (au prorata des jours)
 *   perMonth  : films par mois à voir pour y arriver (mois restants, mois en cours compris)
 */
export function goalProgress(prefs, items, ratings, today, rev = null) {
  const target = Math.floor(Number(prefs?.goal?.films));
  if (!Number.isFinite(target) || target < 1) return null;
  const year = today.slice(0, 4);
  const data = viewingsOf(items, ratings, rev);
  const done = data.viewings.filter((v) => v.kind === 'film' && inPeriod(v.date, { kind: 'year', key: year })).length;
  const dayOfYear = daysBetween(`${year}-01-01`, today) + 1;
  const daysInYear = daysBetween(`${year}-01-01`, `${Number(year) + 1}-01-01`);
  const expected = (target * dayOfYear) / daysInYear;
  const monthsLeft = 13 - Number(today.slice(5, 7));
  const remaining = Math.max(0, target - done);
  return {
    year, target, done, remaining,
    percent: Math.min(100, Math.round((done / target) * 100)),
    expected,
    reached: done >= target,
    onTrack: done >= Math.floor(expected),
    perMonth: remaining ? Math.ceil((remaining / monthsLeft) * 10) / 10 : 0,
  };
}
