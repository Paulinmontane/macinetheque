// ============================================================================
//  « À regarder ce soir » (V7 mission 4) : le petit programme, en calculs purs
//  (sans réseau ni page : testé dans tests/unit/tonight.test.mjs).
//
//    1. detectMoods() : des humeurs DÉTECTÉES d'après mon historique, le jour et
//       l'heure (« Frissons : 4 thrillers vus ces 3 dernières semaines »,
//       « Court ce soir : il est tard »…). Je choisis parmi elles.
//    2. tonightPicks() : les propositions, d'après
//         - mes goûts (classement des suggestions, js/reco/engine.js) et ma liste « À voir » ;
//         - les filtres (films/séries, moins de 100 min, durée max, années, genres, plateformes) ;
//         - l'humeur choisie ;
//         - « Entre potes » : l'accord avec les goûts de chaque ami présent (duo_match, sans voir
//           ses notes) et ce qu'un de vous a déjà vu (quand il partage ses notes) ;
//         - ce que j'ai refusé (« Pas ce soir ») : l'œuvre disparaît 2 semaines, ses genres
//           comptent un peu moins pendant un mois.
//    Ce qui est déjà vu ne vient jamais (le classement des suggestions l'exclut déjà).
// ============================================================================
import { SHORT_MINUTES } from './bonus.js';

export { SHORT_MINUTES };
export const REFUSE_DAYS = 14; // une œuvre refusée ne revient pas avant 2 semaines
export const REFUSE_GENRE_DAYS = 30; // ses genres comptent un peu moins pendant un mois
export const SHOWN = 3; // propositions affichées à la fois

const keyOf = (work) => `${work.source}:${work.source_id}`;
const lower = (list) => (list || []).map((x) => String(x).toLowerCase());
const has = (work, names) => lower(work.genres).some((g) => names.includes(g));

const THRILL = ['thriller', 'horreur', 'épouvante', 'policier', 'mystère', 'suspense', 'film noir'];
const SOFT = ['drame', 'romance', 'comédie dramatique', 'animation', 'famille', 'musical'];
const LIGHT = ['comédie', 'comédie romantique', 'animation', 'famille', 'aventure'];

/**
 * Les humeurs possibles. test(œuvre) : 0 (pas du tout) à 1 (tout à fait).
 * `like` : humeur « Comme <titre> » (œuvre aimée récemment), préparée par detectMoods.
 */
export const MOOD_DEFS = {
  court: { label: 'Court ce soir', test: (w) => (w.type === 'serie' || (w.runtime > 0 && w.runtime <= SHORT_MINUTES) ? 1 : 0) },
  frissons: { label: 'Frissons', test: (w) => (has(w, THRILL) ? 1 : 0) },
  tranquille: { label: 'Tranquille', test: (w) => (has(w, SOFT) && !has(w, THRILL) ? 1 : 0) },
  leger: { label: 'Léger', test: (w) => (has(w, LIGHT) && !has(w, ['horreur', 'épouvante', 'guerre']) ? 1 : 0) },
  classique: { label: 'Un classique', test: (w) => (w.year && w.year < 1980 ? 1 : w.year && w.year < 1995 ? 0.4 : 0) },
  long: { label: 'Grande soirée', test: (w) => (w.type === 'serie' || w.runtime >= 130 ? 1 : 0) },
};

/** Ressemblance avec une œuvre aimée : genres en commun, même réalisateur. */
function likeTest(model) {
  const genres = lower(model.genres);
  const directors = new Set((model.directors || []).map((d) => d?.id || d?.name || d).filter(Boolean));
  return (w) => {
    if (keyOf(w) === keyOf(model)) return 0;
    const common = lower(w.genres).filter((g) => genres.includes(g)).length;
    const director = (w.directors || []).some((d) => directors.has(d?.id || d?.name || d)) ? 1 : 0;
    return Math.min(1, common / Math.max(1, Math.min(2, genres.length)) * 0.7 + director * 0.6);
  };
}

const daysAgo = (date, now) => (now - Date.parse(`${date}T12:00:00`)) / 86400000;

/**
 * Humeurs détectées pour ce soir, la plus probable d'abord : [{ key, label, reason, test }].
 *   items   : Map(id → œuvre) ; ratings : lignes de notes ; now : Date
 * Il y en a toujours au moins trois (des humeurs « classiques » complètent la liste).
 */
export function detectMoods({ items, ratings, now = new Date() }) {
  const t = now.getTime();
  const hour = now.getHours();
  const day = now.getDay(); // 0 = dimanche
  // œuvres vues (une ligne par œuvre : la date la plus récente)
  const last = new Map();
  for (const row of ratings) {
    if (!row.watched_on || !items.has(row.item_id)) continue;
    const prev = last.get(row.item_id);
    if (!prev || row.watched_on > prev.watched_on) last.set(row.item_id, row);
  }
  const seen = [...last.values()].map((row) => ({ row, item: items.get(row.item_id), ago: daysAgo(row.watched_on, t) })).filter((s) => s.ago >= -1);
  const within = (days) => seen.filter((s) => s.ago <= days);
  const moods = [];
  const add = (key, reason, extra = {}) => { if (!moods.some((m) => m.key === key)) moods.push({ key, label: MOOD_DEFS[key]?.label, reason, test: MOOD_DEFS[key]?.test, ...extra }); };

  // il est tard (ou soir de semaine déjà avancé) : quelque chose de court
  if (hour >= 22 || hour < 4 || (hour >= 21 && day >= 0 && day <= 4)) add('court', 'Il est tard : moins de 100 minutes, ou un épisode.');
  // dernières notes sévères : un film léger fait du bien
  const workRows = ratings.filter((r) => r.season == null && r.episode == null && r.rating != null && r.watched_on && items.has(r.item_id))
    .sort((a, b) => String(b.watched_on).localeCompare(String(a.watched_on)) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  const last3 = workRows.slice(0, 3);
  if (last3.length === 3 && last3.reduce((s, r) => s + Number(r.rating), 0) / 3 <= 2.5) add('leger', 'Tes 3 dernières notes étaient sévères : un film léger fait du bien.');
  // dernier coup de cœur (4,5 ou plus, depuis 45 jours) : « Comme <titre> »
  const love = workRows.find((r) => Number(r.rating) >= 4.5 && daysAgo(r.watched_on, t) <= 45);
  if (love) {
    const model = items.get(love.item_id);
    moods.push({ key: 'comme', label: `Comme ${model.title}`, reason: `Ton dernier coup de cœur (${String(love.rating).replace('.', ',')} sur 5), en version proche.`, test: likeTest(model), model: keyOf(model) });
  }
  // beaucoup de frissons ces 3 dernières semaines
  const thrills = within(21).filter((s) => has(s.item, THRILL)).length;
  if (thrills >= 3) add('frissons', `${thrills} thrillers ou films d’horreur vus ces 3 dernières semaines.`);
  // surtout des drames doux ce mois-ci
  const month = within(30);
  const soft = month.filter((s) => has(s.item, SOFT) && !has(s.item, THRILL)).length;
  if (soft >= 3 && soft >= month.length / 2) add('tranquille', 'Tu as regardé surtout des drames doux ce mois-ci.');
  // le week-end, en soirée : une grande soirée
  if ((day === 5 || day === 6) && hour >= 17) add('long', 'C’est le week-end : place à un grand film ou à plusieurs épisodes.');
  // pas de classique depuis longtemps
  const films = seen.filter((s) => s.item.type === 'film');
  if (films.length >= 10 && !films.some((s) => s.ago <= 60 && s.item.year && s.item.year < 1980)) add('classique', 'Aucun film d’avant 1980 depuis 2 mois.');

  // des humeurs simples pour compléter (au moins trois choix)
  for (const [key, reason] of [['leger', 'Une valeur sûre pour se détendre.'], ['frissons', 'Envie de sensations ?'], ['tranquille', 'Une soirée calme.'], ['court', 'Moins de 100 minutes, ou un épisode.']]) {
    if (moods.length >= 3) break;
    add(key, reason, { generic: true });
  }
  return moods;
}

/** Durée affichée : « 1 h 52 » (film) ou « 45 min » (épisode). */
export function durationText(work) {
  const m = Number(work.runtime) || 0;
  if (!m) return '';
  if (work.type === 'serie') return `${m} min par épisode`;
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Tranches d'années du filtre « Années ». */
export const YEAR_RANGES = [
  ['', 'Toutes'], ['avant-1980', 'Avant 1980'], ['1980-1999', '1980 – 1999'], ['2000-2014', '2000 – 2014'], ['depuis-2015', 'Depuis 2015'],
];
const inYears = (year, range) => {
  if (!range) return true;
  if (!year) return false;
  if (range === 'avant-1980') return year < 1980;
  if (range === 'depuis-2015') return year >= 2015;
  const [a, b] = range.split('-').map(Number);
  return year >= a && year <= b;
};
/** Durées du filtre « Durée max » (minutes ; 0 = libre). */
export const MAX_DURATIONS = [[0, 'Libre'], [90, '1 h 30'], [120, '2 h'], [150, '2 h 30']];

/**
 * Ce que j'ai refusé (« Pas ce soir ») : { keys: Set (2 semaines), genres: Map(genre → poids) (un mois) }.
 *   refusals : [{ key, genres, at (ms) }]
 */
export function refusalWeights(refusals, now = Date.now()) {
  const keys = new Set();
  const genres = new Map();
  for (const r of refusals || []) {
    const days = (now - r.at) / 86400000;
    if (days <= REFUSE_DAYS) keys.add(r.key);
    if (days <= REFUSE_GENRE_DAYS) for (const g of lower(r.genres)) genres.set(g, (genres.get(g) || 0) + 1);
  }
  return { keys, genres };
}

/**
 * Les propositions de ce soir, la meilleure d'abord.
 *   entries : [{ candidate, rank (0 = la meilleure suggestion), fromList, reason }]
 *   filters : { kind: '' | 'film' | 'serie', short, maxMinutes, years, genres: [], platforms: [ids] }
 *   mood    : humeur appliquée (detectMoods) ou null
 *   refusals: résultat de refusalWeights
 *   providers : Map(clé → [ids de plateformes en abonnement]) (null = pas encore vérifié)
 *   group   : null, ou { matches: Map(clé → accord moyen 0-100), seen: Set(clés déjà vues par un ami) }
 * Renvoie { list: [{ ...entry, score, moodFit, crossed }], waiting } (waiting : plateformes pas encore vérifiées).
 */
export function tonightPicks(entries, { filters = {}, mood = null, refusals = null, providers = null, group = null } = {}) {
  const f = { kind: '', short: false, maxMinutes: 0, years: '', genres: [], platforms: [], ...filters };
  const wantedGenres = lower(f.genres);
  const total = Math.max(1, entries.length);
  let waiting = 0;
  const out = [];
  for (const entry of entries) {
    const w = entry.candidate;
    const key = keyOf(w);
    if (f.kind && w.type !== f.kind) continue;
    if (f.short && !(w.type === 'serie' || (w.runtime > 0 && w.runtime <= SHORT_MINUTES))) continue;
    if (f.maxMinutes && !(w.runtime > 0 && w.runtime <= f.maxMinutes)) continue;
    if (!inYears(w.year, f.years)) continue;
    if (wantedGenres.length && !lower(w.genres).some((g) => wantedGenres.includes(g))) continue;
    if (refusals?.keys.has(key)) continue;
    if (group?.seen?.has(key)) continue;
    if (f.platforms.length) {
      const here = providers?.get(key);
      if (!here) { waiting += 1; continue; }
      if (!here.some((id) => f.platforms.includes(id))) continue;
    }
    const moodFit = mood?.test ? mood.test(w) : 1;
    if (mood && moodFit <= 0) continue;
    let score = 1 - (entry.rank ?? total) / total; // mes goûts (classement des suggestions)
    if (entry.fromList) score += 0.35; // je voulais déjà le voir
    if (mood) score += 0.6 * moodFit;
    if (refusals?.genres.size) score -= Math.min(0.6, 0.15 * lower(w.genres).reduce((s, g) => s + (refusals.genres.get(g) || 0), 0));
    let crossed = null;
    if (group?.matches) {
      crossed = group.matches.get(key);
      if (crossed != null) score += ((crossed - 50) / 50) * 0.8;
    }
    out.push({ ...entry, key, score, moodFit, crossed });
  }
  out.sort((a, b) => b.score - a.score);
  return { list: out, waiting };
}

/** « Pourquoi » d'une proposition, en une phrase (rien d'inventé). */
export function whyText(pick, { mood = null, group = null, names = [] } = {}) {
  if (group && names.length) {
    const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
    const seen = group.seenKnown ? `Personne parmi toi et ${who} ne l’a vu. ` : '';
    return pick.crossed != null ? `${seen}Goûts croisés avec ${who} : ${Math.round(pick.crossed)} %.` : `${seen}Proche de tes goûts.`;
  }
  const base = pick.fromList ? 'Dans ta liste « À voir ».' : pick.reason || 'Proche de tes goûts, et bien noté par le public.';
  if (!mood || mood.generic) return base;
  return `${base} Pour « ${mood.label} ».`;
}

/** Tirage « Surprends-moi » : une au hasard parmi les 15 meilleures (random : nombre entre 0 et 1). */
export function surprise(list, random = Math.random()) {
  const top = list.slice(0, 15);
  if (!top.length) return null;
  return top[Math.floor(random * top.length) % top.length];
}
