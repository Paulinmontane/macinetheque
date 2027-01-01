// ============================================================================
//  Données de l'utilisateur : lecture et écriture dans Supabase.
//
//  Au moment de la connexion, on charge une fois toutes SES données (œuvres,
//  notes, liste à voir, suggestions refusées) et on les garde en mémoire dans
//  `state`. Chaque modification est envoyée à Supabase puis reportée dans
//  `state`, ce qui rend l'interface instantanée. Les règles RLS garantissent
//  côté serveur qu'on ne reçoit et ne modifie que ses propres lignes.
// ============================================================================
import { sb } from './supabase.js';
import { setRemoteCache } from './api/translate.js';
import { todayISO, did } from './utils.js';
import { roundHalf } from './rating.js';
import { summarizeRatings, finishTransitions, collectionOf } from './stats/core.js';
import { makeIndex } from './identity.js';
import { readCopy, writeCopy, clearCopies } from './localdata.js';

/**
 * (après la V6) Liste des œuvres (id → œuvre) qui compte ses changements : findItem s'en sert
 * pour garder un index à jour au lieu de parcourir les milliers d'œuvres à chaque appel
 * (Prochainement, résultats de recherche et suggestions l'appellent des centaines de fois).
 */
class ItemMap extends Map {
  set(key, value) { super.set(key, value); this.changes = (this.changes || 0) + 1; return this; }
  delete(key) { const done = super.delete(key); this.changes = (this.changes || 0) + 1; return done; }
  clear() { super.clear(); this.changes = (this.changes || 0) + 1; }
}

export { summarizeRatings }; // (le calcul est centralisé dans js/stats/core.js)

export const state = {
  user: null,
  items: new ItemMap(), // id → œuvre enregistrée
  ratings: [], // toutes les notes / visionnages
  watchlist: new Map(), // id de l'œuvre → date d'ajout
  dismissed: new Map(), // « source:id » → suggestion refusée
  // La migration V2 (supabase/migration_v2.sql) a-t-elle été appliquée ?
  // Tant que non, le site fonctionne comme avant ; seule la page « Pour toi » attend.
  v2: false,
  // Migration V3 (supabase/migration_v3.sql) : durées, acteurs, récaps, réglages.
  v3: false,
  // Migration V4 (supabase/migration_v4.sql) : admin, amis, listes, badges, sauvegardes…
  v4: false,
  // Migration V5 (supabase/migration_v5.sql) : numérotation des séries, épisodes ajoutés à la main, animes, actualisation.
  v5: false,
  // Migration V5 « social » (supabase/migration_v5_social.sql) : profil, confidentialité par ami, objectifs, notifications.
  social: false,
  // Migration V6 (supabase/migration_v6_suggestions.sql) : types de refus (« pas mon genre », « plus comme ça »…),
  // amis v2. Sans elle, « Pour toi » garde le comportement d'avant (un seul bouton « Pas intéressé »).
  v6: false,
  // Migration V7 (supabase/migration_v7_demi_etoiles.sql) : notes par demi-étoiles (0,5 à 5). Sans elle, étoiles entières.
  v7: false,
  // Migration V8 « notifications » (supabase/migration_v8_notifications.sql) : une par une, série de jours,
  // rappels de retour, fuseau du téléphone. Sans elle, réglages et textes d'avant.
  notifV8: false,
  // Migration V8 « entre potes » (supabase/migration_v8_potes.sql) : recommandations, soirées ciné, « avec qui, où ».
  potes: false,
  // Migration V6 « TMDB » (supabase/migration_v6_tmdb.sql : table item_tmdb = thèmes et note publique des œuvres).
  // null = pas encore testé (la table n'est lue que par « Pour toi »), true / false ensuite.
  tmdb: null,
  tmdbRows: new Map(), // id de l'œuvre → { tmdb_id, keywords, rating_public, votes_public, checked_at }
  goals: [], // mes objectifs (table goals)
  notifyPrefs: null, // mes réglages de notifications (table notification_prefs), null = valeurs par défaut
  isAdmin: false,
  isOwner: false, // administrateur « permanent » : le propriétaire du site
  profile: null, // pseudo + choix de partage avec les amis (V4)
  prefs: {}, // objectif de l'année, notifications… (V4)
  badges: new Map(), // badge → date d'obtention (V4)
  recaps: new Map(), // « kind:période » → { kind, period, signature, seen_at, generated_at }
  settings: null, // réglages enregistrés (thème) ou null
  loaded: false,
  rev: 0, // augmente à chaque changement des données (sert aux calculs mis en mémoire)
  syncMark: null, // empreinte de la base à la dernière vérification (voir « Synchronisation »)
  syncedAt: 0, // dernière lecture complète des données dans Supabase (millisecondes)
  // Données affichées depuis la copie gardée sur l'appareil (js/localdata.js), pas encore comparées à
  // Supabase : vrai pendant la fraction de seconde de vérification qui suit l'ouverture du site.
  fromDevice: false,
  copySavedAt: 0, // date d'enregistrement de cette copie (millisecondes)
};

// Colonnes de la table « items » qu'on a le droit d'écrire.
const ITEM_FIELDS = ['source', 'source_id', 'type', 'title', 'year', 'countries', 'genres', 'poster_url', 'summary_fr', 'summary_original', 'runtime'];
// … et celles ajoutées par la migration V2 (pour les suggestions).
const ITEM_FIELDS_V2 = ['wikidata_id', 'directors', 'actors', 'credits_at'];
// … et par la migration V3 (durées des épisodes, vérifications)
const ITEM_FIELDS_V3 = ['seasons_meta', 'meta_at', 'cast_at'];
// … et par la migration V4 (série abandonnée, date de la dernière actualisation)
const ITEM_FIELDS_V4 = ['status', 'refreshed_at'];
// … et par la migration V5 (numérotation choisie, épisodes ajoutés à la main, identifiant MyAnimeList)
const ITEM_FIELDS_V5 = ['numbering', 'custom_episodes', 'mal_id'];
const LIST_FIELDS = ['countries', 'genres', 'directors', 'actors'];
const itemFields = () => [...ITEM_FIELDS, ...(state.v2 ? ITEM_FIELDS_V2 : []), ...(state.v3 ? ITEM_FIELDS_V3 : []), ...(state.v4 ? ITEM_FIELDS_V4 : []), ...(state.v5 ? ITEM_FIELDS_V5 : [])];

/**
 * Durées des épisodes d'une série, saison par saison, au format stocké dans
 * items.seasons_meta : {"1": [[1, 58], [2, 48]], …}.
 */
export function seasonsMetaOf(seasons) {
  if (!Array.isArray(seasons) || !seasons.length) return null;
  return Object.fromEntries(seasons.map((season) => [String(season.number), season.episodes.map((ep) => [ep.number, ep.runtime ?? null])]));
}

// ---------------------------------------------------------------------------
//  Abonnements : les pages se redessinent quand les données changent.
// ---------------------------------------------------------------------------
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { state.rev += 1; for (const fn of listeners) fn(); saveCopySoon(); }

/** Lève une erreur lisible si Supabase répond par une erreur. */
function check({ data, error, status }, quiet = false) {
  if (error) {
    if (!quiet) console.error('[Supabase]', error); // (quiet : une table facultative absente n'est pas une erreur à signaler)
    // limite anti-abus de la base (audit de sécurité) : message lisible
    const later = error.message === 'limite_atteinte';
    const text = later ? error.hint || 'Limite atteinte : réessaie plus tard.' : error.message || 'Erreur de base de données';
    // le code et le statut restent sur l'erreur : ils disent si c'est un vrai refus ou une panne passagère (isRefusal)
    throw Object.assign(new Error(text), { code: error.code || '', status: status || 0, later });
  }
  return data;
}

/** Refus définitif (valeur interdite, droit manquant, date dans le futur…) : réessayer plus tard ne changerait rien.
 *  Tout le reste est passager : base en panne, session à renouveler (401), trop de demandes, compte suspendu. */
function isRefusal(error) {
  if (error?.refused) return true;
  if (!error || error.later || error.status === 401 || error.status === 429 || error.status >= 500 || /compte_suspendu/.test(error.message)) return false;
  return /^(22|23|42|P0001$)/.test(error.code || '');
}

/**
 * Lit toutes les lignes d'une table (Supabase en renvoie 1 000 au maximum par appel).
 * Les pages partent EN MÊME TEMPS (au lieu de l'une après l'autre : 11 pages = 11 allers-retours
 * avec 11 000 notes). On devine le nombre de pages d'après la dernière lecture sur cet appareil ;
 * la première réponse donne le vrai total, et on lit au besoin les pages qui manquent.
 */
const PAGE_SIZE = 1000;
const sizeKey = (table) => `macinetheque:taille:${state.user?.id}:${table}`;
async function fetchAll(table, orderColumn, { quiet = false } = {}) {
  let guess = 0;
  try { guess = Number(localStorage.getItem(sizeKey(table))) || 0; } catch { /* stockage indisponible */ }
  const read = (page, withCount) => orderColumn.split(',').reduce((query, column) => query.order(column), sb.from(table).select('*', withCount ? { count: 'exact' } : undefined))
    .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
  const firstRound = await Promise.all(Array.from({ length: Math.max(1, Math.min(Math.ceil(guess / PAGE_SIZE), 40)) }, (_, page) => read(page, page === 0)));
  const pages = firstRound.map((result) => check(result, quiet));
  const total = firstRound[0].count ?? pages[0].length;
  const missing = Math.ceil(total / PAGE_SIZE) - pages.length; // la table a grossi depuis la dernière lecture : les pages en plus
  if (missing > 0) pages.push(...(await Promise.all(Array.from({ length: missing }, (_, i) => read(pages.length + i, false)))).map((result) => check(result)));
  try { localStorage.setItem(sizeKey(table), String(total)); } catch { /* stockage indisponible */ }
  return pages.flat();
}

/**
 * Même limite pour une demande quelconque : `make()` prépare la demande (avec un tri sans égalité), les pages sont lues
 * l'une après l'autre jusqu'à la dernière. Renvoie { data, error } comme Supabase.
 */
export async function readPages(make) {
  const data = [];
  for (;;) {
    const part = await make().range(data.length, data.length + PAGE_SIZE - 1);
    if (part.error) return { data: null, error: part.error };
    data.push(...part.data);
    if (part.data.length < PAGE_SIZE) return { data, error: null };
  }
}

/**
 * Lit dans Supabase les « petites » données de l'utilisateur (refus, récaps, réglages, profil, badges,
 * objectifs, notifications), l'empreinte des grosses tables (migration V5), le statut d'administrateur
 * et les tests des migrations. Tout part en même temps (un seul aller-retour réseau).
 */
async function readSmall(user) {
  const [probe, probe3, probe4, probe5, probeS, probe6, probe7, probe8, probeP, admin] = await Promise.all([
    // Petit test : la colonne et la table ajoutées par la migration V2 existent-elles ?
    Promise.all([
      sb.from('items').select('credits_at').limit(1),
      readPages(() => sb.from('dismissed_suggestions').select('*').order('created_at').order('source').order('source_id')),
    ]),
    // … et celles de la migration V3 ?
    Promise.all([
      sb.from('items').select('seasons_meta').limit(1),
      sb.from('recaps').select('kind, period, signature, seen_at, generated_at'),
      sb.from('user_settings').select('theme, updated_at').maybeSingle(),
    ]),
    // … et celles de la migration V4 (profil, préférences, badges) ?
    Promise.all([
      sb.from('profiles').select('*').eq('user_id', user.id).maybeSingle(),
      sb.from('user_settings').select('prefs').maybeSingle(),
      sb.from('user_badges').select('badge, earned_at'),
    ]),
    // … et celles de la migration V5 (numérotation, empreinte des données) ?
    Promise.all([
      sb.from('items').select('numbering, custom_episodes, mal_id').limit(1),
      sb.rpc('my_data_version'),
    ]),
    // … et celles de la V5 « social » (migration_v5_social.sql : objectifs, notifications) ?
    Promise.all([
      sb.from('goals').select('*').order('created_at'),
      sb.from('notification_prefs').select('*').maybeSingle(),
    ]),
    // … et celles de la V6 (migration_v6_suggestions.sql : type de refus) ?
    sb.from('dismissed_suggestions').select('kind').limit(1),
    // … et celle de la V7 (migration_v7_demi_etoiles.sql : demi-étoiles) ?
    sb.rpc('half_stars_ready'),
    // … et celle de la V8 (migration_v8_notifications.sql : fuseau du téléphone) ?
    sb.from('push_subscriptions').select('tz').limit(1),
    // … et celle de la V8 « entre potes » (migration_v8_potes.sql) ?
    sb.rpc('potes_ready'),
    // administrateur nommé (table « admins », migration V4, vérifiée par la base) : en même temps que le reste
    // (avant : une requête de plus APRÈS tout le reste, soit un aller-retour réseau d'attente en plus)
    sb.rpc('my_admin_status'),
  ]);
  // Une erreur de RÉSEAU n'est pas une migration manquante : on ne doit surtout pas en conclure que les
  // tables n'existent pas (les données seraient vidées) ; on s'arrête et on réessaiera plus tard.
  const results = [...probe, ...probe3, ...probe4, ...probe5, ...probeS, probe6, probe7, probe8, probeP, admin];
  const offline = results.find((result) => result?.error && /failed to fetch|networkerror|load failed|network request failed|timeout|aborted/i.test(`${result.error.message} ${result.error.details || ''}`));
  if (offline) throw new Error(`Connexion impossible : ${offline.error.message}`);
  return { probe, probe3, probe4, probe5, probeS, probe6, probe7, probe8, probeP, admin };
}

/** Lit tout : les trois grosses tables (œuvres, notes, liste à voir) et les petites données. */
async function readAll(user) {
  const [items, ratings, watchlist, small] = await Promise.all([
    fetchAll('items', 'id'), fetchAll('ratings', 'id'), fetchAll('watchlist', 'added_at,item_id'), readSmall(user),
  ]);
  return { big: { items, ratings, watchlist }, small };
}

/** Range dans `state` les petites données lues par readSmall. */
function applySmall(user, { probe, probe3, probe4, probe5, probeS, probe6, probe7, probe8, probeP, admin }) {
  state.v2 = !probe[0].error && !probe[1].error;
  state.dismissed = new Map((state.v2 ? probe[1].data : []).map((row) => [`${row.source}:${row.source_id}`, row]));
  state.v3 = state.v2 && probe3.every((result) => !result.error);
  state.recaps = new Map((state.v3 ? probe3[1].data : []).map((row) => [`${row.kind}:${row.period}`, row]));
  state.settings = state.v3 ? probe3[2].data : null;
  state.v4 = state.v3 && probe4.every((result) => !result.error);
  state.profile = state.v4 ? probe4[0].data : null;
  // (mes changements de réglages pas encore enregistrés restent par-dessus la version en ligne)
  state.prefs = Object.assign({}, (state.v4 && probe4[1].data?.prefs) || {}, ...pendingPrefs);
  state.badges = new Map((state.v4 ? probe4[2].data : []).map((row) => [row.badge, row.earned_at]));
  state.v5 = state.v4 && probe5.every((result) => !result.error);
  state.social = state.v4 && probeS.every((result) => !result.error);
  state.goals = state.social ? probeS[0].data || [] : [];
  state.notifyPrefs = state.social ? probeS[1].data : null;
  state.v6 = state.v2 && !probe6.error;
  state.v7 = !probe7.error && probe7.data === true;
  state.notifV8 = state.social && !probe8.error;
  state.potes = state.social && !probeP.error && probeP.data === true;
  // rôle admin : rangé par la base dans app_metadata (l'utilisateur ne peut pas le changer), ou table « admins »
  state.isAdmin = user.app_metadata?.role === 'admin' || (state.v4 && !admin?.error && !!admin?.data?.admin);
  state.isOwner = state.v4 && !admin?.error && !!admin?.data?.permanent;
}

/** Range dans `state` les trois grosses tables (une table absente de `big` n'a pas changé). */
function applyBig({ items, ratings, watchlist }) {
  if (items) state.items = new ItemMap(items.map((item) => [item.id, item]));
  if (ratings) state.ratings = ratings;
  if (watchlist) state.watchlist = new Map(watchlist.map((row) => [row.item_id, row.added_at]));
  if (ratings) overlayPending(); // notes données hors ligne, pas encore envoyées
}

/** Charge toutes les données de l'utilisateur connecté (depuis Supabase). */
export async function loadAll(user) {
  const generation = loadGeneration;
  state.user = user;
  const { big, small } = await readAll(user);
  if (generation !== loadGeneration) return; // déconnecté pendant le chargement
  applyBig(big);
  state.syncMark = markOf(big);
  applySmall(user, small);
  state.syncedAt = Date.now();
  state.fromDevice = false;
  state.loaded = true;
  emit();
  saveCopySoon(1500); // la copie sur l'appareil : juste après le premier affichage, au calme, sans le retarder
}

// ---------------------------------------------------------------------------
//  Copie des données sur l'appareil (js/localdata.js) : ouverture instantanée
// ---------------------------------------------------------------------------
let loadGeneration = 0; // augmente à chaque déconnexion : une lecture lancée pour l'ancien compte est ignorée

/** Ce qui est gardé sur l'appareil : exactement ce que readAll aurait lu. */
function snapshot() {
  return {
    items: [...state.items.values()],
    ratings: savedRatings(), // (les notes en attente ont leur propre file, voir OUTBOX)
    watchlist: [...state.watchlist.entries()],
    dismissed: [...state.dismissed.values()],
    recaps: [...state.recaps.values()],
    badges: [...state.badges.entries()],
    settings: state.settings, profile: state.profile, prefs: state.prefs, goals: state.goals, notifyPrefs: state.notifyPrefs,
    flags: { v2: state.v2, v3: state.v3, v4: state.v4, v5: state.v5, social: state.social, v6: state.v6, v7: state.v7, notifV8: state.notifV8, potes: state.potes, admin: state.isAdmin, owner: state.isOwner },
    syncMark: state.syncMark,
  };
}

/** Remet en mémoire une copie lue sur l'appareil (lève une erreur si elle est abîmée). */
function applyCopy(data) {
  if (!Array.isArray(data.items) || !Array.isArray(data.ratings) || !Array.isArray(data.watchlist)) throw new Error('copie incomplète');
  state.items = new ItemMap(data.items.map((item) => [item.id, item]));
  state.ratings = data.ratings;
  state.watchlist = new Map(data.watchlist);
  state.dismissed = new Map((data.dismissed || []).map((row) => [`${row.source}:${row.source_id}`, row]));
  state.recaps = new Map((data.recaps || []).map((row) => [`${row.kind}:${row.period}`, row]));
  state.badges = new Map(data.badges || []);
  state.settings = data.settings ?? null;
  state.profile = data.profile ?? null;
  state.prefs = data.prefs || {};
  state.goals = data.goals || [];
  state.notifyPrefs = data.notifyPrefs ?? null;
  const flags = data.flags || {};
  for (const key of ['v2', 'v3', 'v4', 'v5', 'social', 'v6', 'v7', 'notifV8', 'potes']) state[key] = !!flags[key];
  state.isAdmin = !!flags.admin;
  state.isOwner = !!flags.owner;
  state.syncMark = data.syncMark ?? null; // (copie faite avant ce réglage : tout est relu une fois)
  overlayPending();
}

/**
 * Affiche tout de suite la copie gardée sur cet appareil (si elle existe et appartient à ce compte).
 * Les données sont alors marquées « à vérifier » (state.fromDevice) : syncAll({ boot: true }) les compare
 * ensuite à Supabase, et aucune modification ne part avant la fin de cette vérification.
 * Renvoie true si la copie est affichée.
 */
export async function loadFromDevice(user) {
  const generation = loadGeneration;
  const copy = await readCopy(user?.id);
  if (!copy || generation !== loadGeneration || state.loaded || (state.user && state.user.id !== user.id)) return false;
  try { applyCopy(copy.data); } catch { reset(); return false; } // copie abîmée : lecture en ligne normale
  state.user = user;
  state.fromDevice = true;
  state.copySavedAt = copy.savedAt || 0;
  state.syncedAt = 0; // (à vérifier dès que possible)
  state.loaded = true;
  emit();
  return true;
}

/** Efface les copies de cet appareil (déconnexion : rien ne reste sur un ordinateur partagé). */
export function forgetDevice() {
  clearTimeout(saveTimer);
  return clearCopies();
}

// Enregistrement de la copie : regroupé (une seule écriture pour plusieurs changements rapprochés),
// au calme (requestIdleCallback) pour ne jamais ralentir l'écran, et jamais tant que les données
// affichées n'ont pas été vérifiées auprès de Supabase.
let saveTimer = null;
let saveWanted = false;
function saveCopySoon(delay = 1500) {
  if (!state.user || !state.loaded || state.fromDevice) return;
  saveWanted = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const idle = globalThis.requestIdleCallback || ((fn) => setTimeout(fn, 0));
    idle(saveCopyNow, { timeout: 5000 });
  }, delay);
}
function saveCopyNow() {
  clearTimeout(saveTimer);
  if (!saveWanted || !state.user || !state.loaded || state.fromDevice) return;
  saveWanted = false;
  writeCopy(state.user.id, snapshot());
}
// le site est quitté (onglet fermé, appli mise en arrière-plan) : la copie en attente est écrite tout de suite
globalThis.addEventListener?.('pagehide', saveCopyNow);
globalThis.document?.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveCopyNow(); });

// ---------------------------------------------------------------------------
//  Synchronisation : ne relire que ce qui a changé
//  L'empreinte de la base (my_data_version, migration V5) donne pour chaque grosse table son nombre de
//  lignes, sa dernière modification et (notes, liste à voir) la somme de ses identifiants. On garde celle de
//  la dernière vérification réussie (state.syncMark) : si la base donne toujours la même, rien à télécharger.
//  Sinon, seulement les lignes modifiées depuis cette vérification (avec 2 minutes de marge) ; s'il manque
//  encore quelque chose (lignes effacées sur un autre appareil), la liste des identifiants, puis les lignes
//  manquantes. Dernier recours : relecture complète de la table.
//  On ne part JAMAIS de la dernière modification en mémoire : elle peut être la mienne, faite après un
//  changement venu d'un autre appareil, qui passerait alors inaperçu pour toujours.
// ---------------------------------------------------------------------------
const MARGIN = 2 * 60 * 1000;

/** Date de la base ramenée à une forme comparable : « 2026-12-10T13:42:49.123456 » (heure UTC, microsecondes). */
export function stampKey(value) {
  if (!value) return '';
  const text = String(value).replace(' ', 'T');
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d(?::?\d\d)?)?$/.exec(text);
  if (!match) return text;
  const utc = !match[3] || match[3] === 'Z' || /^\+00(?::?00)?$/.test(match[3]);
  const base = utc ? match[1] : new Date(`${match[1]}${match[3].length === 3 ? `${match[3]}:00` : match[3]}`).toISOString().slice(0, 19);
  return `${base}.${(match[2] || '').padEnd(6, '0').slice(0, 6)}`;
}
const latest = (rows, column) => rows.reduce((max, row) => { const key = stampKey(row[column]); return key > max ? key : max; }, '');
const total = (values) => values.reduce((sum, value) => sum + (Number(value) || 0), 0);

const itemsVersion = (rows) => [rows.length, latest(rows, 'updated_at')];
const ratingsVersion = (rows) => [rows.length, latest(rows, 'updated_at'), total(rows.map((row) => row.id))];
const watchVersion = (rows) => [rows.length, latest(rows, 'added_at'), total(rows.map((row) => row.item_id))];

/** Empreinte des données en mémoire, au même format que my_data_version (dates comparables). */
export function localVersion() {
  return {
    items: itemsVersion([...state.items.values()]),
    ratings: ratingsVersion(savedRatings()),
    watchlist: watchVersion([...state.watchlist.entries()].map(([item_id, added_at]) => ({ item_id, added_at }))),
  };
}
/** Même empreinte pour une table ? (local : calculée ici ; server : réponse de my_data_version) */
export function sameTable(local, server) {
  if (!Array.isArray(local) || !Array.isArray(server)) return false;
  return Number(local[0]) === Number(server[0]) && local[1] === stampKey(server[1])
    && (local.length < 3 || Number(local[2]) === Number(server[2] ?? 0));
}

/** Lignes d'une table modifiées depuis `since` (date ISO), par paquets de 1 000. */
async function readSince(table, since) {
  const rows = [];
  for (let page = 0; ; page += 1) {
    const part = check(await sb.from(table).select('*').gte('updated_at', since).order('id').range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1));
    rows.push(...part);
    if (part.length < PAGE_SIZE) return rows;
  }
}

/** Tous les identifiants d'une table (paquets lus en parallèle, comme fetchAll). */
async function readIds(table, count) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const read = (page) => sb.from(table).select('id').order('id').range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1).then((r) => check(r));
  const parts = await Promise.all(Array.from({ length: pages }, (_, page) => read(page)));
  while (parts.at(-1).length === PAGE_SIZE) parts.push(await read(parts.length)); // (la table a grossi entre-temps)
  return parts.flat().map((row) => row.id);
}

/**
 * Met une grosse table (items ou ratings) à jour par différence. Renvoie la nouvelle liste de lignes
 * (triée par identifiant, comme fetchAll) ou null si rien n'a changé depuis la dernière vérification.
 *   rows : lignes connues ; mark : empreinte de la dernière vérification ; server : empreinte actuelle de la base
 */
async function syncTable(table, rows, mark, server, versionOf) {
  if (sameTable(mark, server)) return null;
  if (!mark?.[1] || !rows.length || !Number(server?.[0])) return fetchAll(table, 'id'); // rien de vérifié ici (ou plus rien en ligne) : lecture simple
  const byId = new Map(rows.map((row) => [row.id, row]));
  const done = () => [...byId.values()].sort((a, b) => a.id - b.id);
  // 1) les lignes modifiées ou ajoutées depuis la dernière vérification (les miennes comprises)
  const since = new Date(Date.parse(`${mark[1].slice(0, 23)}Z`) - MARGIN).toISOString();
  for (const row of await readSince(table, since)) byId.set(row.id, row);
  if (sameTable(versionOf(done()), server)) return done();
  // 2) encore une différence : des lignes ont été effacées (ou ajoutées avec une date plus ancienne)
  const ids = await readIds(table, Number(server[0]));
  const online = new Set(ids);
  for (const id of [...byId.keys()]) if (!online.has(id)) byId.delete(id);
  const missing = ids.filter((id) => !byId.has(id));
  for (let i = 0; i < missing.length; i += 200) {
    for (const row of check(await sb.from(table).select('*').in('id', missing.slice(i, i + 200)))) byId.set(row.id, row);
  }
  if (sameTable(versionOf(done()), server)) return done();
  // 3) dernier recours (modification simultanée sur deux appareils…) : relecture complète
  return fetchAll(table, 'id');
}

/** Les grosses tables, par différence avec l'empreinte `server` (une table inchangée vaut null). */
async function readDelta(server, mark = state.syncMark) {
  const [items, ratings, watchlist] = await Promise.all([
    syncTable('items', [...state.items.values()], mark?.items, server.items, itemsVersion),
    syncTable('ratings', savedRatings(), mark?.ratings, server.ratings, ratingsVersion),
    // liste à voir : petite, et ses lignes ne sont jamais modifiées (ajout / retrait) : relue entière si elle a changé
    sameTable(mark?.watchlist, server.watchlist) ? null : fetchAll('watchlist', 'added_at,item_id'),
  ]);
  return { items, ratings, watchlist };
}

/** L'empreinte actuelle de la base (null si la réponse est inattendue). */
async function serverVersion() {
  const data = check(await sb.rpc('my_data_version'));
  return data?.items && data?.ratings && data?.watchlist ? data : null;
}

/** L'empreinte des données lues : celle de chaque table relue, l'ancienne pour une table qui n'avait pas changé. */
const markOf = (big, mark = state.syncMark) => ({
  items: big.items ? itemsVersion(big.items) : mark?.items,
  ratings: big.ratings ? ratingsVersion(big.ratings) : mark?.ratings,
  watchlist: big.watchlist ? watchVersion(big.watchlist) : mark?.watchlist,
});

/** Les données lues apportent-elles du nouveau ? (sinon : seulement mes propres écritures, déjà en mémoire) */
function bringsNews({ items, ratings, watchlist }) {
  const news = (rows, known) => !!rows && (rows.length !== known.size || rows.some((row) => known.get(row.id)?.updated_at !== row.updated_at));
  return news(items, state.items) || (!!ratings && news(ratings, new Map(savedRatings().map((row) => [row.id, row]))))
    || (!!watchlist && (watchlist.length !== state.watchlist.size || watchlist.some((row) => !state.watchlist.has(row.item_id))));
}

/** Résumé court des petites données (pour savoir s'il faut redessiner la page après une vérification). */
function smallSignature() {
  return JSON.stringify([[...state.dismissed.keys()], [...state.recaps.values()], state.settings, state.profile, state.prefs,
    [...state.badges.keys()], state.goals, state.notifyPrefs, state.isAdmin, state.v2, state.v3, state.v4, state.v5, state.social, state.v6, state.v7, state.notifV8, state.potes]);
}

/**
 * Actualisation silencieuse (retour sur le site, tirer pour actualiser…), et vérification de la copie
 * gardée sur l'appareil (boot) :
 *   - normal : on demande d'abord l'« empreinte » des données (une toute petite requête) ; si elle est
 *     identique à celle des données en mémoire, on s'arrête là ;
 *   - boot : petites données relues, grosses tables comparées à l'empreinte (seules les différences sont
 *     téléchargées) ; les modifications attendent la fin de cette vérification ;
 *   - force (⟳, tirer pour actualiser) : tout est relu (répare une copie qui aurait dérivé).
 * Sans la migration V5 (pas d'empreinte) : tout est relu. Renvoie true si des données ont changé.
 * Lève une erreur sans connexion.
 */
export function syncAll({ force = false, boot = false } = {}) {
  const run = syncNow({ force, boot });
  if (boot || state.fromDevice) holdWrites(run);
  return run;
}
async function syncNow({ force, boot }) {
  if (!state.user || !state.loaded) return false;
  const user = state.user;
  const generation = loadGeneration;
  const gone = () => generation !== loadGeneration || state.user?.id !== user.id; // déconnecté entre-temps
  let small = null;
  let server = null;
  const quick = state.v5 && !force && !boot && !state.fromDevice;
  if (quick) {
    server = await serverVersion();
    if (gone()) return false;
    if (server && state.syncMark && ['items', 'ratings', 'watchlist'].every((table) => sameTable(state.syncMark[table], server[table]))) { state.syncedAt = Date.now(); return false; }
  } else if (!force) {
    small = await readSmall(user);
    const probe = small.probe5;
    server = !probe.some((result) => result.error) && probe[1].data?.items && probe[1].data?.ratings && probe[1].data?.watchlist ? probe[1].data : null;
  }
  const before = signature();
  const beforeSmall = smallSignature();
  // Une note donnée PENDANT la lecture n'est peut-être pas dans la réponse : on ne remplace jamais la mémoire par une
  // lecture plus ancienne qu'elle. On relit alors les différences (3 essais ; ensuite, ce sera pour la prochaine fois).
  let big = null;
  for (let attempt = 0; ; attempt += 1) {
    if (writing) await writing;
    const started = writes;
    if (attempt && server) server = await serverVersion();
    if (server) big = await readDelta(server);
    else { const all = await readAll(user); big = all.big; small = all.small; }
    if (gone()) return false;
    const mark = markOf(big);
    if (quick && writes === started && !bringsNews(big)) { state.syncMark = mark; state.syncedAt = Date.now(); return false; } // rien que mes propres écritures
    if (!small) small = await readSmall(user);
    if (gone()) return false;
    if (writes === started) { applyBig(big); state.syncMark = mark; break; }
    if (attempt >= 2) return false;
  }
  applySmall(user, small);
  const wasFromDevice = state.fromDevice;
  state.fromDevice = false;
  state.syncedAt = Date.now();
  const changed = force || signature() !== before || smallSignature() !== beforeSmall;
  if (changed) emit();
  if (changed || wasFromDevice) saveCopySoon();
  return changed;
}

/**
 * Les écritures (file d'attente « serial ») attendent la fin de `promise` (10 s au plus) :
 * pendant la vérification de la copie de l'appareil, rien ne part d'après des données peut-être anciennes.
 */
function holdWrites(promise) {
  const limit = new Promise((resolve) => setTimeout(resolve, 10000));
  queue = queue.then(() => Promise.race([promise.catch(() => {}), limit]));
}

/** Résumé court des données en mémoire (nombre de lignes, dernières modifications). */
function signature() {
  const last = (rows) => rows.reduce((max, row) => (String(row.updated_at || row.added_at || '') > max ? String(row.updated_at || row.added_at || '') : max), '');
  return [state.items.size, last([...state.items.values()]), state.ratings.length, last(state.ratings), total(state.ratings.map((row) => row.id)),
    state.watchlist.size, [...state.watchlist.values()].sort().at(-1) || '', total([...state.watchlist.keys()])].join('|');
}

/** Oublie tout (à la déconnexion). */
export function reset() {
  loadGeneration += 1;
  clearTimeout(saveTimer);
  saveWanted = false;
  state.user = null;
  pendingPrefs.length = 0; // (changements de réglages du compte précédent : jamais mêlés à ceux du suivant)
  state.items = new ItemMap();
  state.ratings = [];
  state.watchlist = new Map();
  state.dismissed = new Map();
  state.v2 = false;
  state.v3 = false;
  state.v4 = false;
  state.v5 = false;
  state.social = false;
  state.v6 = false;
  state.v7 = false;
  state.notifV8 = false;
  state.potes = false;
  state.tmdb = null;
  state.tmdbRows = new Map();
  tmdbLoading = null;
  state.goals = [];
  state.notifyPrefs = null;
  state.syncMark = null;
  state.recaps = new Map();
  state.settings = null;
  state.profile = null;
  state.prefs = {};
  state.badges = new Map();
  state.isAdmin = false;
  state.isOwner = false;
  state.fromDevice = false;
  state.loaded = false;
}

// ---------------------------------------------------------------------------
//  Lecture (en mémoire)
// ---------------------------------------------------------------------------
let itemsIndexed = null; // liste des œuvres indexée, et son nombre de changements à ce moment-là
let itemsChanges = -1;
let bySource = new Map(); // « source|identifiant » → œuvre
let byWikidata = new Map(); // identifiant Wikidata → œuvre (film enregistré depuis iTunes, par exemple)
/** Met l'index à jour si la liste a changé ; faux si la liste ne sait pas compter ses changements. */
function indexItems() {
  const items = state.items;
  if (!(items instanceof ItemMap)) return false;
  if (itemsIndexed === items && itemsChanges === (items.changes || 0)) return true;
  bySource = new Map();
  byWikidata = new Map();
  for (const item of items.values()) {
    const key = `${item.source}|${item.source_id}`;
    if (!bySource.has(key)) bySource.set(key, item); // la première trouvée, comme le parcours ci-dessous
    if (item.wikidata_id && !byWikidata.has(String(item.wikidata_id))) byWikidata.set(String(item.wikidata_id), item);
  }
  itemsIndexed = items;
  itemsChanges = items.changes || 0;
  return true;
}

export function findItem(source, sourceId) {
  if (indexItems()) {
    return bySource.get(`${source}|${String(sourceId)}`) || (source === 'wikidata' ? byWikidata.get(String(sourceId)) : null) || null;
  }
  for (const item of state.items.values()) {
    if (item.source === source && item.source_id === String(sourceId)) return item;
  }
  // même film enregistré par une autre source (iTunes) mais dont l'identifiant Wikidata est connu
  if (source === 'wikidata') {
    for (const item of state.items.values()) if (item.wikidata_id && item.wikidata_id === String(sourceId)) return item;
  }
  return null;
}

// Index « même œuvre » (js/identity.js), reconstruit seulement quand les œuvres ont changé.
let workIndex = { items: null, size: -1, rev: -1, index: null };
function worksIndex() {
  if (workIndex.items !== state.items || workIndex.size !== state.items.size || workIndex.rev !== state.rev) {
    workIndex = { items: state.items, size: state.items.size, rev: state.rev, index: makeIndex(state.items.values()) };
  }
  return workIndex.index;
}

/**
 * L'œuvre déjà enregistrée qui correspond à `data`, même si elle vient d'une autre
 * source (iTunes / Wikidata) : identifiant commun, sinon même titre ET même année.
 * Sert aux imports, pour ne jamais créer de doublon. Renvoie null si rien ne correspond.
 */
export function findSameWork(data) {
  if (!data) return null;
  if (data.id && state.items.has(data.id)) return state.items.get(data.id);
  return findItem(data.source, data.source_id) || worksIndex().find(data);
}

/** `data` avec l'identifiant de l'œuvre déjà enregistrée (s'il y en a une) : écrire dessus évite un doublon. */
export function withKnownId(data) {
  const known = findSameWork(data);
  return known ? { ...data, id: known.id } : data;
}

// Index des notes, reconstruit seulement quand la liste change (chaque écriture
// remplace state.ratings par une nouvelle liste) : retrouver la note d'un
// épisode reste instantané même avec 1 000 épisodes et 5 000 notes.
let indexed = null;
let byItem = new Map();
let byTarget = new Map();
function index() {
  if (indexed === state.ratings) return;
  indexed = state.ratings;
  byItem = new Map();
  byTarget = new Map();
  for (const row of state.ratings) {
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
    byTarget.set(`${row.item_id}|${row.season ?? ''}|${row.episode ?? ''}`, row);
  }
}

export function ratingsOf(itemId) {
  index();
  return byItem.get(itemId) || [];
}

/** Note d'une œuvre (season/episode vides), d'une saison ou d'un épisode. */
export function getRating(itemId, season = null, episode = null) {
  if (!itemId) return null;
  index();
  return byTarget.get(`${itemId}|${season ?? ''}|${episode ?? ''}`) || null;
}

export function isInWatchlist(itemId) { return !!itemId && state.watchlist.has(itemId); }

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/**
 * Moyenne INDICATIVE des épisodes notés d'une saison (jamais enregistrée
 * comme note de la saison). Renvoie { value, count } ou null.
 */
export function seasonAverage(itemId, season) {
  const notes = ratingsOf(itemId)
    .filter((row) => row.season === season && row.episode != null && row.rating != null)
    .map((row) => row.rating);
  return notes.length ? { value: mean(notes), count: notes.length } : null;
}

/** Moyenne indicative d'une série (à partir de ses saisons, sinon de ses épisodes). */
export function seriesAverage(itemId) {
  const summary = summarizeRatings(ratingsOf(itemId).filter((row) => row.season != null));
  return summary.value != null ? { value: summary.value, basis: summary.basis, count: summary.count } : null;
}

/**
 * La collection : une entrée par œuvre ayant au moins une note / un visionnage.
 *  - rating : note de l'œuvre ; à défaut, moyenne indicative (saisons, sinon épisodes)
 *  - lastWatched : date de visionnage la plus récente
 */
export const collection = () => collectionOf(state.items, state.ratings); // (calcul : js/stats/core.js)

// ---------------------------------------------------------------------------
//  Écriture
// ---------------------------------------------------------------------------

// Les écritures passent l'une après l'autre (file d'attente). Sans cela, deux
// modifications rapprochées (changer la date puis le commentaire) partiraient
// en même temps et la seconde écraserait la première.
let queue = Promise.resolve();
// Nombre d'écritures commencées ou finies, et celle qui est en cours : une lecture commencée avant une écriture
// ne la contient pas, elle ne doit pas remplacer la mémoire (syncNow).
let writes = 0;
let writing = null;
/** Attend la fin des écritures en cours (js/moteur.js : le serveur doit lire mes données à jour). */
export const writesDone = () => queue;
function serial(fn) {
  return (...args) => {
    const run = queue.then(async () => {
      writes += 1;
      let over = () => {};
      writing = new Promise((resolve) => { over = resolve; });
      try { return await fn(...args); } finally { writes += 1; writing = null; over(); }
    });
    queue = run.catch(() => {}); // une erreur ne bloque pas les écritures suivantes
    return run;
  };
}

/** Enregistre (ou met à jour) une œuvre dans la base et renvoie la ligne avec son id. */
async function ensureItemNow(data) {
  const existing = data.id ? state.items.get(data.id) : findItem(data.source, data.source_id);
  if (existing) {
    // Série enregistrée avant d'avoir choisi sa numérotation (dans la liste
    // « à voir », par exemple) : on retient celle de la fiche au premier épisode
    // noté, avec les durées des épisodes dans cette numérotation.
    if (state.v5 && data.type === 'serie' && data.numbering && !existing.numbering && data.seasons?.length
      && !ratingsOf(existing.id).some((row) => row.season != null && row.season !== 0)) {
      // (seulement si elle n'a pas été choisie entre-temps sur un autre appareil : sinon, c'est celle-là qu'on prend)
      const [changed] = check(await sb.from('items').update({ numbering: data.numbering, seasons_meta: seasonsMetaOf(data.seasons), meta_at: new Date().toISOString() })
        .eq('id', existing.id).is('numbering', null).select());
      const saved = changed || check(await sb.from('items').select('*').eq('id', existing.id).maybeSingle());
      if (!saved) return existing;
      state.items.set(saved.id, saved);
      return saved;
    }
    return existing;
  }
  if (data.source === 'jikan' && !state.v5) throw new Error('Pour enregistrer cet anime, colle d’abord le fichier supabase/migration_v5.sql dans Supabase.');
  const row = { user_id: state.user.id };
  // série : on garde tout de suite la durée de chaque épisode (temps de visionnage)
  if (state.v3 && data.type === 'serie' && !data.seasons_meta && data.seasons) data = { ...data, seasons_meta: seasonsMetaOf(data.seasons), meta_at: new Date().toISOString() };
  for (const field of itemFields()) {
    if (LIST_FIELDS.includes(field)) row[field] = Array.isArray(data[field]) ? data[field] : [];
    else row[field] = data[field] ?? null;
  }
  // Déjà enregistrée sur un autre appareil (cette mémoire ne le sait pas encore) : sa fiche reste telle quelle
  // (numérotation, épisodes ajoutés à la main, « abandonnée », résumé traduit), on la relit avec ce qui s'y rattache.
  const [created] = check(await sb.from('items')
    .upsert(row, { onConflict: 'user_id,source,source_id', ignoreDuplicates: true }).select());
  const saved = created || check(await sb.from('items').select('*')
    .eq('user_id', row.user_id).eq('source', row.source).eq('source_id', String(row.source_id)).single());
  if (!created) {
    const [notes, watch] = await Promise.all([
      readPages(() => sb.from('ratings').select('*').eq('item_id', saved.id).order('id')).then((result) => check(result)),
      sb.from('watchlist').select('added_at').eq('item_id', saved.id).then((result) => check(result)),
    ]);
    state.ratings = state.ratings.filter((r) => r.item_id !== saved.id).concat(notes);
    if (watch.length) state.watchlist.set(saved.id, watch[0].added_at);
  }
  state.items.set(saved.id, saved);
  return saved;
}

/**
 * Écrit sur une œuvre connue d'ici. Si elle a été effacée ailleurs entre-temps (plus rien ne s'y rattachait),
 * elle est réenregistrée, puis l'écriture est refaite. Renvoie [œuvre, réponse de la base].
 */
async function writeOn(item, write) {
  try { return [item, await write(item)]; } catch (error) {
    if (!/^(42501|23503)$/.test(error.code || '')) throw error;
    const { data, error: unread } = await sb.from('items').select('id').eq('id', item.id).maybeSingle();
    if (unread || data) throw error; // elle existe bien : c'est un autre refus
    state.items.delete(item.id);
    state.watchlist.delete(item.id);
    state.ratings = state.ratings.filter((row) => row.item_id !== item.id);
    const again = await ensureItemNow({ ...item, id: undefined });
    return [again, await write(again)];
  }
}

/**
 * Relit une œuvre et toutes ses notes dans la base, avant de les convertir vers une autre numérotation : d'autres
 * ont pu être données sur un autre appareil. Renvoie { item, rows } (rows : ses notes, celles en attente comprises).
 */
export const reloadItem = serial(async (id) => {
  const [item, notes] = await Promise.all([
    sb.from('items').select('*').eq('id', id).single().then((result) => check(result)),
    readPages(() => sb.from('ratings').select('*').eq('item_id', id).order('id')).then((result) => check(result)),
  ]);
  state.items.set(item.id, item);
  state.ratings = state.ratings.filter((row) => row.item_id !== id).concat(notes);
  overlayPending();
  emit();
  return { item, rows: ratingsOf(id) };
});

/** Complète une œuvre déjà enregistrée (résumé traduit, pays, réalisateurs trouvés après coup…). */
export const updateItem = serial(async (id, patch) => {
  const allowed = itemFields();
  const clean = Object.fromEntries(Object.entries(patch).filter(([key]) => allowed.includes(key)));
  if (!Object.keys(clean).length || !state.items.has(id)) return null;
  const saved = check(await sb.from('items').update(clean).eq('id', id).select().single());
  state.items.set(saved.id, saved);
  emit();
  return saved;
});

// ---------------------------------------------------------------------------
//  V6 « TMDB » : thèmes (mots-clés) et note publique de chaque œuvre (table item_tmdb)
//  Lue seulement quand on en a besoin (« Pour toi »), pas au démarrage du site.
//  Sans la migration (supabase/migration_v6_tmdb.sql), state.tmdb vaut false : le site
//  garde alors le moteur sans thèmes, rien ne casse.
// ---------------------------------------------------------------------------
let tmdbLoading = null;

/** Lit la table item_tmdb une fois par visite. Renvoie state.tmdbRows (vide si la migration manque). */
export function loadTmdbRows() {
  if (!state.user) return Promise.resolve(state.tmdbRows);
  if (!tmdbLoading) {
    const uid = state.user.id;
    tmdbLoading = fetchAll('item_tmdb', 'item_id', { quiet: true }).then((rows) => {
      if (state.user?.id !== uid) return state.tmdbRows;
      state.tmdb = true;
      state.tmdbRows = new Map(rows.map((row) => [row.item_id, row]));
      return state.tmdbRows;
    }).catch((error) => {
      // table absente (migration pas collée) : on s'en souvient (et on ne redemande plus) ; autre erreur (réseau) : on réessaiera
      if (/item_tmdb|relation|schema cache|does not exist/i.test(String(error?.message))) state.tmdb = false;
      else { tmdbLoading = null; console.warn('[TMDB] lecture impossible :', error.message); }
      return state.tmdbRows;
    });
  }
  return tmdbLoading;
}

/** Enregistre (ajoute ou met à jour) des lignes item_tmdb : [{ item_id, tmdb_id, keywords, rating_public, votes_public }]. */
export const saveTmdbRows = serial(async (rows) => {
  if (!rows.length || state.tmdb === false || !state.user) return;
  const now = new Date().toISOString();
  const clean = rows.filter((row) => state.items.has(row.item_id)).map((row) => ({
    item_id: row.item_id,
    tmdb_id: row.tmdb_id ?? null,
    keywords: (row.keywords || []).slice(0, 40),
    rating_public: row.rating_public ?? null,
    votes_public: row.votes_public ?? null,
    checked_at: now,
  }));
  if (!clean.length) return;
  const saved = check(await sb.from('item_tmdb').upsert(clean, { onConflict: 'item_id' }).select());
  for (const row of saved) state.tmdbRows.set(row.item_id, row);
});

// ---------------------------------------------------------------------------
//  V5 : « Film terminé ! », « Saison terminée ! », « Série terminée ! »
//  Toutes les écritures qui marquent quelque chose comme vu (saveRating,
//  markSeasonSeen, importViewings avec { celebrate: true }) comparent l'état
//  de l'œuvre avant / après (calcul : finishTransitions, js/stats/core.js) :
//    - écran de célébration (js/ui/celebrate.js) ;
//    - fil d'activité pour mes amis (js/activity.js) : rated, started, season, finished.
//  Jamais pendant un import (importViewings sans option, restauration d'une
//  sauvegarde, page « Importer ») ni un changement de numérotation.
// ---------------------------------------------------------------------------
// Pages où les écritures viennent d'un import (Netflix / Prime Video, sauvegarde)
const QUIET_PAGES = /^#\/(importer|compte|reglages\/donnees)(?:[/?]|$)/;
let quietDepth = 0;

/** Exécute `fn` sans célébration ni fil d'activité (écritures en lot). */
export async function quietly(fn) {
  quietDepth += 1;
  try { return await fn(); } finally { quietDepth -= 1; }
}

/** État d'une œuvre avant une écriture (ou null si on ne doit rien signaler). */
function beforeFinish(item) {
  if (!state.user || quietDepth > 0 || QUIET_PAGES.test(globalThis.location?.hash || '')) return null;
  return savedRatingsOf(item.id);
}

/** Après l'écriture : célébration et fil d'activité si quelque chose vient de se terminer. */
function afterFinish(item, before) {
  if (!before) return;
  const t = finishTransitions(item, before, savedRatingsOf(item.id)); // (les notes en attente compteront à leur envoi)
  if (!t.any) return;
  // (chargés à la demande : ces modules dépendent eux-mêmes de store.js)
  import('./activity.js').then(({ publishActivity }) => {
    if (t.rated != null) publishActivity('rated', item, { rating: t.rated });
    if (t.started) publishActivity('started', item);
    for (const season of t.seasons) publishActivity('season', item, { season });
    if (t.series) publishActivity('finished', item);
  }).catch(() => {});
  import('./ui/celebrate.js').then(({ celebrateFinish }) => celebrateFinish(item, t)).catch((error) => console.warn('[Célébration]', error?.message));
}

/** La note de l'œuvre entière vient d'être retirée : elle disparaît aussi du fil de mes amis. */
function ratingRemoved(item, season, previous) {
  if (season != null || previous?.rating == null || !item) return;
  import('./activity.js').then(({ retractRating }) => retractRating(item)).catch(() => {});
}

/**
 * Crée ou modifie une note. `target` = { season, episode } (vides pour l'œuvre).
 * `patch` peut contenir rating, comment, watched_on, runtime — chacun est
 * facultatif et peut valoir null (note retirée, date inconnue…).
 * Seule la ligne visée est touchée : noter une saison ne crée, ne modifie et
 * n'efface aucun épisode, et inversement.
 */
export const saveRating = serial(async (itemData, target, patch) => {
  try {
    // une note attend déjà d'être envoyée pour cette cible (autre onglet compris) : ce qu'elle contient part avec
    const known = itemData.id ? state.items.get(itemData.id) : findItem(itemData.source, itemData.source_id);
    const waiting = known && readOutbox().find((entry) => entry.key === targetKey(known.id, target?.season, target?.episode));
    const done = await saveRatingNow(itemData, target, { ...(waiting?.patch || {}), ...patch });
    if (waiting) dropPending(waiting); // (déjà comprise : elle ne doit pas repasser par-dessus)
    return done;
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    // pas de réseau : une œuvre déjà dans ma collection se note quand même, la note part au retour du réseau
    const known = itemData.id ? state.items.get(itemData.id) : findItem(itemData.source, itemData.source_id);
    if (!known) throw new Error('Hors ligne : cette œuvre n’est pas encore dans ta collection. Réessaie avec du réseau.');
    return queueRating(known, target, patch);
  }
});

/** Valeurs d'une note prêtes pour la base : avis sans espaces autour, étoiles arrondies, pas de date future. */
function cleanRating(patch) {
  const clean = { ...patch };
  if (typeof clean.comment === 'string') clean.comment = clean.comment.trim() || null;
  // une note vaut 0,5 à 5 par demi-étoiles ; sans la migration V7 la colonne n'accepte que les entiers
  if (clean.rating != null) clean.rating = state.v7 ? roundHalf(clean.rating) : Math.min(5, Math.max(1, Math.round(clean.rating)));
  if (clean.watched_on && clean.watched_on > todayISO()) throw Object.assign(new Error('Une date de visionnage ne peut pas être dans le futur.'), { refused: true });
  return clean;
}

/** Les notes d'une œuvre telles que la base les connaît (sans celles qui attendent sur l'appareil). */
const savedRatingsOf = (itemId) => ratingsOf(itemId).map(savedRow).filter(Boolean);

/**
 * Seul ce qui change part dans la base (`patch`) : renvoyer la ligne entière, d'après la mémoire de cet appareil,
 * effacerait l'avis ou la date écrits entre-temps sur un autre.
 */
async function saveRatingNow(itemData, target, patch) {
  const changes = cleanRating(patch);
  let item = await ensureItemNow(itemData);
  const season = target?.season ?? null;
  const episode = target?.episode ?? null;
  const shown = getRating(item.id, season, episode); // (peut-être une note en attente)
  const current = savedRow(shown);
  const before = beforeFinish(item);
  const update = (where) => (Object.keys(changes).length ? where(sb.from('ratings').update(changes)).select() : where(sb.from('ratings').select('*')));
  let saved = current ? check(await update((query) => query.eq('id', current.id)))[0] : null;
  if (!saved) {
    // première note (aujourd'hui, sauf indication contraire), ou note effacée ailleurs entre-temps (on la remet entière)
    const details = current ? Object.fromEntries(['rating', 'comment', 'watched_on', 'runtime', ...(state.potes ? ['seen_with', 'seen_where'] : [])].map((key) => [key, current[key] ?? null]))
      : { rating: null, comment: null, watched_on: todayISO(), runtime: null };
    let created;
    [item, created] = await writeOn(item, async (on) => check(await sb.from('ratings')
      .upsert({ user_id: state.user.id, item_id: on.id, season, episode, ...details, ...changes }, { onConflict: 'user_id,item_id,season,episode', ignoreDuplicates: true }).select()));
    // déjà notée sur un autre appareil : là aussi, seulement ce qui change
    saved = created[0] || check(await update((query) => {
      const mine = query.eq('user_id', state.user.id).eq('item_id', item.id);
      const inSeason = season === null ? mine.is('season', null) : mine.eq('season', season);
      return episode === null ? inSeason.is('episode', null) : inSeason.eq('episode', episode);
    }))[0];
    if (!saved) throw new Error('La note n’a pas pu être enregistrée. Réessaie.');
  }
  state.ratings = state.ratings.filter((r) => r.id !== saved.id && r !== shown).concat(saved);

  // Noter l'œuvre elle-même la retire de la liste « à voir ».
  let removedFromWatchlist = false;
  if (season === null && state.watchlist.has(item.id)) {
    await removeFromWatchlistNow(item.id, { silent: true });
    removedFromWatchlist = true;
  }
  emit();
  afterFinish(item, before);
  if (saved.rating == null) ratingRemoved(item, season, current);
  return { item, rating: saved, removedFromWatchlist };
}

// ---------------------------------------------------------------------------
//  Hors ligne (V7 mission 4) : noter sans réseau, envoi automatique au retour.
//  Les notes en attente sont gardées sur l'appareil (localStorage, une file par
//  compte), affichées tout de suite comme les autres, puis envoyées dans l'ordre
//  par flushPending() : au retour du réseau, au démarrage, ou avec « Réessayer ».
// ---------------------------------------------------------------------------
const OUTBOX = (uid) => `macinetheque:attente:${uid}`;
const targetKey = (itemId, season, episode) => `${itemId}|${season ?? ''}|${episode ?? ''}`;

/** L'erreur vient-elle d'une absence de réseau (et pas d'un refus de la base) ? */
export function isNetworkError(error) {
  if (globalThis.navigator && navigator.onLine === false) return true;
  return /failed to fetch|networkerror|load failed|network request failed|internet connection appears to be offline|fetch failed|err_internet_disconnected/i.test(String(error?.message || error || ''));
}

function readOutbox(uid = state.user?.id) {
  if (!uid) return [];
  try { const list = JSON.parse(localStorage.getItem(OUTBOX(uid)) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}
/**
 * Change la file. Elle est relue juste avant d'écrire : un autre onglet a pu y ajouter ou en envoyer une note.
 * Renvoie faux si l'appareil n'a plus de place (la file reste alors comme avant).
 */
function changeOutbox(change, uid = state.user?.id) {
  if (!uid) return false;
  const list = change(readOutbox(uid));
  const write = () => { if (list.length) localStorage.setItem(OUTBOX(uid), JSON.stringify(list)); else localStorage.removeItem(OUTBOX(uid)); };
  try { write(); } catch {
    // plus de place : on vide ce qui se retélécharge tout seul, puis on réessaie une fois
    try { makeRoom(); write(); } catch { return false; }
  }
  globalThis.dispatchEvent?.(new CustomEvent('mc:pending', { detail: { count: list.length } }));
  return true;
}
/** Efface les caches jetables du navigateur (textes et calendriers relus en ligne au besoin). */
function makeRoom() {
  for (const key of Object.keys(localStorage)) if (/^macinetheque:(memoire:|prochainement:|jikan|sorties)/.test(key)) localStorage.removeItem(key);
}
/** Retire une note de la file (sauf si elle a été changée entre-temps). */
const dropPending = (done) => { if (readOutbox().some((entry) => entry.key === done.key)) changeOutbox((list) => list.filter((entry) => !(entry.key === done.key && entry.at === done.at))); };

/** Nombre de notes données hors ligne, pas encore envoyées. */
export const pendingCount = () => readOutbox().length;

/**
 * La ligne affichée pour une note en attente, par-dessus la note enregistrée s'il y en a une. Celle-ci est
 * gardée telle quelle dans `base` (V8) : c'est d'elle qu'on repart à l'envoi, sinon son commentaire, sa date
 * et ses autres détails seraient remplacés par du vide.
 */
function pendingRow(entry, base) {
  return {
    ...(base || {}), id: base?.id ?? `attente:${entry.key}`, user_id: state.user?.id, item_id: entry.itemId,
    season: entry.season, episode: entry.episode,
    rating: base?.rating ?? null, comment: base?.comment ?? null, watched_on: base?.watched_on ?? null, runtime: base?.runtime ?? null,
    ...entry.patch, pending: true, base: base || null,
  };
}

/** La note enregistrée sous une ligne affichée : elle-même, celle que recouvre une note en attente, ou null. */
function savedRow(row) {
  if (!row?.pending) return row || null;
  if (row.base) return row.base;
  if (typeof row.id !== 'number') return null; // jamais envoyée : la base ne la connaît pas
  const { pending, base, ...saved } = row; // (copie de l'appareil faite avant la V8 mission 7 : pas de `base`)
  return saved;
}
/** Mes notes telles que la base les connaît (sans celles qui attendent sur l'appareil). */
const savedRatings = () => (state.ratings.some((row) => row.pending) ? state.ratings.map(savedRow).filter(Boolean) : state.ratings);

/** Remet les notes en attente dans state.ratings (après une relecture des données). */
function overlayPending() {
  const list = readOutbox();
  if (!list.length) return;
  const byKey = new Map(savedRatings().map((row) => [targetKey(row.item_id, row.season, row.episode), row]));
  for (const entry of list) {
    if (!state.items.has(entry.itemId)) continue;
    byKey.set(entry.key, pendingRow(entry, byKey.get(entry.key)));
  }
  state.ratings = [...byKey.values()];
}

/** De quoi réenregistrer l'œuvre si elle est effacée ailleurs avant l'envoi (sans les longs textes, relus en ligne). */
const workOf = (item) => Object.fromEntries(itemFields().filter((key) => item[key] != null && !['summary_fr', 'summary_original', 'seasons_meta', 'meta_at', 'refreshed_at'].includes(key)).map((key) => [key, item[key]]));

/** Note donnée sans réseau : gardée sur l'appareil et affichée tout de suite. */
function queueRating(item, target, patch) {
  const season = target?.season ?? null;
  const episode = target?.episode ?? null;
  const key = targetKey(item.id, season, episode);
  const current = getRating(item.id, season, episode);
  const old = readOutbox().find((entry) => entry.key === key);
  const merged = { ...(old?.patch || {}), ...cleanRating(patch) };
  if (!current && !old && merged.watched_on === undefined) merged.watched_on = todayISO(); // le jour où elle est donnée
  const entry = { key, itemId: item.id, season, episode, patch: merged, at: new Date().toISOString(), work: workOf(item) };
  if (!changeOutbox((list) => [...list.filter((e) => e.key !== key), entry])) {
    throw new Error('Plus de place sur cet appareil : la note n’a pas pu être gardée hors ligne. Réessaie avec du réseau.');
  }
  const row = pendingRow(entry, savedRow(current));
  state.ratings = state.ratings.filter((r) => r !== current).concat(row);
  emit();
  return { item, rating: row, removedFromWatchlist: false, offline: true };
}

/** L'œuvre d'une note en attente, même inconnue de cet onglet (ou effacée ailleurs : elle est alors réenregistrée). */
async function workOfPending(entry) {
  const known = state.items.get(entry.itemId);
  if (known) return known;
  const online = check(await sb.from('items').select('*').eq('id', entry.itemId).maybeSingle());
  if (online) { state.items.set(online.id, online); return online; }
  if (entry.work) return ensureItemNow(entry.work);
  throw Object.assign(new Error('Cette œuvre a été retirée de ta collection.'), { refused: true });
}

/**
 * Envoie les notes en attente, dans l'ordre. Une note ne quitte la file que si elle est enregistrée, ou refusée pour
 * de bon par la base. Sans réseau on s'arrête (le reste attend) ; une panne passagère laisse la note en attente.
 * Renvoie { sent, left, refused } (refused : les raisons des refus).
 */
export const flushPending = serial(async () => {
  const list = readOutbox();
  const refused = [];
  let sent = 0;
  let failures = 0;
  for (const entry of state.user ? list : []) {
    if (!readOutbox().some((e) => e.key === entry.key && e.at === entry.at)) continue; // un autre onglet vient de l'envoyer, ou de la changer
    try {
      await saveRatingNow(await workOfPending(entry), { season: entry.season, episode: entry.episode }, entry.patch);
      sent += 1;
      failures = 0;
    } catch (error) {
      if (!isRefusal(error)) {
        failures += 1;
        if (isNetworkError(error) || failures >= 3) break; // pas de réseau, ou base en panne : on réessaiera
        continue;
      }
      console.warn('[Hors ligne] note refusée :', error.message); // la note d'avant reste
      refused.push(error.message);
      const shown = getRating(entry.itemId, entry.season, entry.episode);
      if (shown?.pending) state.ratings = state.ratings.filter((r) => r !== shown).concat(savedRow(shown) || []);
    }
    dropPending(entry);
  }
  if (list.length) emit();
  return { sent, left: pendingCount(), refused };
});

/** Supprime une note. L'œuvre est retirée de la base si plus rien ne s'y rattache. */
export const deleteRating = serial(async (itemId, season = null, episode = null) => {
  const current = getRating(itemId, season, episode);
  if (!current) return;
  const saved = savedRow(current); // (null : note donnée hors ligne, la base ne la connaît pas encore)
  if (saved) check(await sb.from('ratings').delete().eq('id', saved.id));
  const key = targetKey(itemId, season, episode);
  if (readOutbox().some((entry) => entry.key === key)) changeOutbox((list) => list.filter((entry) => entry.key !== key)); // sinon elle reviendrait au retour du réseau
  ratingRemoved(state.items.get(itemId), season, saved);
  state.ratings = state.ratings.filter((row) => row !== current);
  await cleanupItem(itemId);
  emit();
});

/**
 * Marque comme vus tous les épisodes d'une saison qui ne le sont pas encore :
 * la date est enregistrée (aujourd'hui par défaut, ou null pour « inconnue »),
 * sans imposer de note. Les épisodes déjà notés ou déjà vus ne sont pas touchés.
 */
export const markSeasonSeen = serial(async (itemData, seasonNumber, episodes, date = todayISO()) => {
  did('saison-vue');
  const item = await ensureItemNow(itemData);
  const before = beforeFinish(item);
  const rows = episodes
    .filter((ep) => !getRating(item.id, seasonNumber, ep.number))
    .map((ep) => ({
      user_id: state.user.id, item_id: item.id, season: seasonNumber, episode: ep.number,
      rating: null, comment: null, watched_on: date, runtime: ep.runtime ?? null,
    }));
  if (rows.length) {
    const saved = check(await sb.from('ratings')
      .upsert(rows, { onConflict: 'user_id,item_id,season,episode', ignoreDuplicates: true }).select());
    const ids = new Set(saved.map((row) => row.id));
    state.ratings = state.ratings.filter((row) => !ids.has(row.id)).concat(saved);
  }
  emit();
  afterFinish(item, before);
  return { item, added: rows.length };
});

/**
 * Change la numérotation d'une série (origine ↔ Netflix…) et remplace d'un
 * coup ses notes de saisons et d'épisodes par leur conversion (numbering.js).
 * Tout passe par une seule fonction de la base (migration V5) : soit tout est
 * fait, soit rien ne change. La note de la série elle-même n'est pas touchée.
 *   rows : [{ season, episode, rating, comment, watched_on, runtime }]
 */
export const changeNumbering = serial(async (itemData, numbering, seasons, rows) => {
  if (!state.v5) throw new Error('Colle d’abord le fichier supabase/migration_v5.sql dans Supabase.');
  const item = await ensureItemNow(itemData);
  const meta = seasonsMetaOf(seasons);
  check(await sb.rpc('set_series_numbering', { p_item: item.id, p_numbering: numbering, p_meta: meta, p_rows: rows }));
  // on relit la série et ses notes telles que la base les a enregistrées
  const [fresh, freshRows] = await Promise.all([
    sb.from('items').select('*').eq('id', item.id).single().then(check),
    readPages(() => sb.from('ratings').select('*').eq('item_id', item.id).order('id')).then((result) => check(result)), // (une très longue série dépasse 1 000 épisodes)
  ]);
  state.items.set(fresh.id, fresh);
  state.ratings = state.ratings.filter((row) => row.item_id !== item.id).concat(freshRows);
  // les notes d'épisodes qui attendaient étaient dans `rows`, donc déjà converties : avec leur ancien numéro, elles iraient au mauvais endroit
  if (readOutbox().some((entry) => entry.itemId === item.id)) {
    changeOutbox((list) => list.filter((entry) => !(entry.itemId === item.id && entry.season != null)));
    overlayPending();
  }
  emit();
  return fresh;
});

/** Remplace la liste des épisodes ajoutés à la main d'une série (migration V5). */
export async function saveCustomEpisodes(itemData, customs) {
  if (!state.v5) throw new Error('Colle d’abord le fichier supabase/migration_v5.sql dans Supabase.');
  const item = await ensureItemNowSerial(itemData);
  return updateItem(item.id, { custom_episodes: customs.length ? customs : null });
}
const ensureItemNowSerial = serial(ensureItemNow);

/**
 * Import d'historique (Netflix, Prime Video) : enregistre des visionnages
 * « vus » (sans note) pour une œuvre.
 *   rows : [{ season, episode, watched_on, runtime }] (season/episode vides pour un film)
 * Ne touche jamais à une note, un commentaire ou une date déjà présents :
 * seule une date « inconnue » est complétée. Renvoie { item, added, dated }.
 *   celebrate : vrai pour un marquage fait à la main (« J'ai vu les épisodes 1
 *               à N ») : célébration et fil d'activité comme pour une note.
 *               Faux par défaut : jamais pendant un vrai import.
 */
export const importViewings = serial(async (itemData, rows, { celebrate = false } = {}) => {
  const item = await ensureItemNow(itemData);
  const before = celebrate ? beforeFinish(item) : null;
  const fresh = [];
  const toDate = [];
  const seenNow = new Set(); // deux lignes pour le même épisode dans le lot : une seule est ajoutée
  for (const r of rows) {
    if (r.watched_on && r.watched_on > todayISO()) continue;
    const season = r.season ?? null;
    const episode = r.episode ?? null;
    const current = getRating(item.id, season, episode);
    if (!current) {
      const slot = `${season ?? ''}|${episode ?? ''}`;
      if (seenNow.has(slot)) continue;
      seenNow.add(slot);
      // (les lignes d'une sauvegarde peuvent aussi porter une note et un commentaire)
      fresh.push({ user_id: state.user.id, item_id: item.id, season, episode, rating: r.rating ?? null, comment: r.comment ?? null, watched_on: r.watched_on || null, runtime: r.runtime ?? null, ...(state.potes ? { seen_with: r.seen_with ?? null, seen_where: r.seen_where ?? null } : {}) });
    } else if (!current.watched_on && r.watched_on) toDate.push([current, r.watched_on]);
  }
  for (let i = 0; i < fresh.length; i += 200) {
    const saved = check(await sb.from('ratings')
      .upsert(fresh.slice(i, i + 200), { onConflict: 'user_id,item_id,season,episode', ignoreDuplicates: true }).select());
    const ids = new Set(saved.map((row) => row.id));
    state.ratings = state.ratings.filter((row) => !ids.has(row.id)).concat(saved);
  }
  // dates à compléter : une requête par date (et non par ligne), 6 à la fois
  // (deux lignes pour le même épisode déjà vu, sans date : la dernière l'emporte, comme avant)
  const dateOf = new Map();
  for (const [current, date] of toDate) dateOf.set(current.id, date);
  const byDate = new Map();
  for (const [id, date] of dateOf) { if (!byDate.has(date)) byDate.set(date, []); byDate.get(date).push(id); }
  const dateJobs = [...byDate].flatMap(([date, ids]) => { const jobs = []; for (let i = 0; i < ids.length; i += 200) jobs.push([date, ids.slice(i, i + 200)]); return jobs; });
  let nextJob = 0;
  await Promise.all(Array.from({ length: Math.min(6, dateJobs.length) }, async () => {
    while (nextJob < dateJobs.length) {
      const [date, ids] = dateJobs[nextJob++];
      const saved = check(await sb.from('ratings').update({ watched_on: date }).in('id', ids).select());
      const done = new Set(saved.map((row) => row.id));
      state.ratings = state.ratings.filter((row) => !done.has(row.id)).concat(saved);
    }
  }));
  // un film vu sort de la liste « à voir » (une série aussi, si c'est la série entière qui est notée)
  if (state.watchlist.has(item.id) && (item.type === 'film' || fresh.some((row) => row.season == null))) await removeFromWatchlistNow(item.id, { silent: true });
  emit();
  afterFinish(item, before);
  return { item, added: fresh.length, addedEpisodes: fresh.filter((r) => r.episode != null).length, dated: dateOf.size };
});

/** `addedAt` : date d'ajout à remettre (« Annuler », sauvegarde importée) ; sinon maintenant. */
export const addToWatchlist = serial(async (itemData, { addedAt = null } = {}) => {
  did('a-voir');
  let item = await ensureItemNow(itemData);
  if (!state.watchlist.has(item.id)) {
    let saved;
    [item, saved] = await writeOn(item, async (on) => check(await sb.from('watchlist')
      .upsert({ user_id: state.user.id, item_id: on.id, ...(addedAt && Date.parse(addedAt) <= Date.now() ? { added_at: addedAt } : {}) }, { onConflict: 'user_id,item_id', ignoreDuplicates: true })
      .select()));
    state.watchlist.set(item.id, saved[0]?.added_at || new Date().toISOString());
  }
  emit();
  return item;
});

async function removeFromWatchlistNow(itemId, { silent = false } = {}) {
  check(await sb.from('watchlist').delete().eq('item_id', itemId).eq('user_id', state.user.id));
  state.watchlist.delete(itemId);
  await cleanupItem(itemId);
  if (!silent) emit();
}

export const removeFromWatchlist = serial(removeFromWatchlistNow);

/**
 * Supprime une œuvre qui n'a plus ni note ni place dans la liste à voir.
 * La base est relue juste avant : supprimer une œuvre efface aussi ses notes, et la mémoire de cet appareil peut
 * dater d'avant une note donnée ailleurs (téléphone, autre onglet). Au moindre doute, l'œuvre reste.
 */
async function cleanupItem(itemId) {
  const used = () => state.watchlist.has(itemId) || state.ratings.some((row) => row.item_id === itemId);
  if (used() || readOutbox().some((entry) => entry.itemId === itemId)) return;
  const [notes, watch] = await Promise.all([
    readPages(() => sb.from('ratings').select('*').eq('item_id', itemId).order('id')),
    sb.from('watchlist').select('added_at').eq('item_id', itemId),
  ]).catch((error) => [{ error }, {}]);
  if (notes.error || watch.error) return;
  // elle sert ailleurs : ce qui y a été fait apparaît ici aussi
  if (notes.data.length) state.ratings = state.ratings.concat(notes.data);
  if (watch.data.length) state.watchlist.set(itemId, watch.data[0].added_at);
  if (used()) return;
  const { error } = await sb.from('items').delete().eq('id', itemId);
  if (!error) state.items.delete(itemId);
}

// ---------------------------------------------------------------------------
//  Suggestions : refus (« pas intéressé ») et cache d'environ 24 h
// ---------------------------------------------------------------------------

/** Types de refus (migration V6) : léger / « pas mon genre » / « plus comme ça » / « vu, je ne note pas ». */
export const DISMISS_KINDS = ['skip', 'genre', 'more', 'seen'];

/**
 * Retient une réaction à une suggestion : elle ne sera plus proposée.
 *   kind : 'skip' (pas intéressé, léger), 'genre' (pas mon genre : signal négatif sur ses genres),
 *          'more' (plus comme ça : signal positif), 'seen' (déjà vu mais je ne note pas : aucun effet sur mes goûts).
 * Sans la migration V6, seul le refus léger existe (le type n'est pas enregistré).
 */
export const dismissSuggestion = serial(async (candidate, kind = 'skip') => {
  const row = {
    user_id: state.user.id,
    source: candidate.source,
    source_id: String(candidate.source_id),
    type: candidate.type,
    title: candidate.title,
    // ce qui caractérise l'œuvre refusée : sert de signal sur mes goûts
    facets: {
      genres: candidate.genres || [],
      countries: candidate.countries || [],
      year: candidate.year || null,
      directors: candidate.directors || [],
      actors: candidate.actors || [],
      runtime: candidate.runtime || null,
      poster_url: candidate.thumb_url || candidate.poster_url || null,
      // avec TMDB : ses thèmes (pour « Plus comme ça »), son identifiant TMDB (pour ne plus la reproposer) et
      // « start » = choisie dans l'écran « Choisis 5 films » (ce choix compte de moins en moins quand je note)
      ...(candidate.tmdb_id ? { tmdb_id: candidate.tmdb_id, keywords: (candidate.keywords || []).slice(0, 12) } : {}),
      ...(candidate.start ? { start: true } : {}),
    },
  };
  if (state.v6) row.kind = DISMISS_KINDS.includes(kind) ? kind : 'skip';
  // simple ajout : si la suggestion avait déjà été refusée, on n'y touche pas
  const rows = check(await sb.from('dismissed_suggestions')
    .upsert(row, { onConflict: 'user_id,source,source_id', ignoreDuplicates: true }).select());
  const saved = rows[0] || row;
  state.dismissed.set(`${saved.source}:${saved.source_id}`, saved);
  emit();
  return saved;
});

/** Annule un refus (bouton « Annuler » juste après, ou page « Mes refus ») : l'œuvre peut être reproposée. */
export const undoDismiss = serial(async (source, sourceId) => {
  check(await sb.from('dismissed_suggestions').delete().eq('user_id', state.user.id).eq('source', source).eq('source_id', String(sourceId)).select());
  state.dismissed.delete(`${source}:${sourceId}`);
  emit();
});

/** Lit les suggestions gardées en cache (ou null). */
export async function readSuggestionsCache() {
  const { data, error } = await sb.from('suggestions_cache').select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Enregistre les suggestions calculées (une seule ligne par utilisateur). */
export async function writeSuggestionsCache(seedsKey, payload, generatedAt = new Date().toISOString()) {
  const { error } = await sb.from('suggestions_cache').upsert(
    { user_id: state.user.id, seeds_key: seedsKey, payload, generated_at: generatedAt },
    { onConflict: 'user_id' },
  );
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
//  Cache des traductions (table translations_cache)
// ---------------------------------------------------------------------------
setRemoteCache({
  async get(hashes) {
    const found = new Map();
    if (!sb || !state.user) return found;
    for (let i = 0; i < hashes.length; i += 100) { // par paquets, pour garder des adresses courtes
      const rows = check(await sb.from('translations_cache')
        .select('hash, translated').in('hash', hashes.slice(i, i + 100)));
      for (const row of rows) found.set(row.hash, row.translated);
    }
    return found;
  },
  async set(hash, translated) {
    if (!sb || !state.user) return;
    await sb.from('translations_cache')
      .upsert({ hash, translated }, { onConflict: 'hash', ignoreDuplicates: true });
  },
});

// ---------------------------------------------------------------------------
//  V3 : acteurs (tables partagées people / item_cast)
// ---------------------------------------------------------------------------

// Distributions déjà lues pendant la visite (clé d'œuvre → acteurs, liste vide si personne ne les a encore
// enregistrés). La table ne fait que grandir : ce qui a été lu reste vrai, on ne le redemande pas à chaque
// ouverture des Statistiques (17 demandes à chaque fois avec une collection de 1 360 œuvres).
const castKnown = new Map();

/**
 * Acteurs déjà connus pour une liste d'œuvres (clés « wd:Q… » / « tm:… »).
 * Renvoie Map(clé → [{ id, name, photo, ord }]) (rôle principal en premier).
 */
export async function loadCast(keys) {
  const wanted = [...new Set(keys.filter(Boolean))];
  const unique = wanted.filter((key) => !castKnown.has(key));
  // paquets de 80 œuvres (80 × 10 acteurs < 1 000 lignes, la limite d'une réponse), 5 demandes en même temps
  const batches = [];
  for (let i = 0; i < unique.length; i += 80) batches.push(unique.slice(i, i + 80));
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      const rows = check(await sb.from('item_cast').select('work, ord, person:people(id, name, photo_url)').in('work', batch));
      const read = new Map(batch.map((key) => [key, []]));
      for (const row of rows) {
        if (row.person) read.get(row.work)?.push({ id: row.person.id, name: row.person.name, photo: row.person.photo_url, ord: row.ord });
      }
      for (const [key, list] of read) castKnown.set(key, list.sort((a, b) => a.ord - b.ord));
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, batches.length) }, worker));
  // une œuvre sans acteur enregistré n'est pas dans la réponse (la page ira les chercher, puis saveCast)
  return new Map(wanted.filter((key) => castKnown.get(key)?.length).map((key) => [key, castKnown.get(key)]));
}

/** Enregistre la distribution d'une œuvre (ajout seulement : rien n'est écrasé). */
export async function saveCast(work, people) {
  if (!people.length) return;
  check(await sb.from('people').upsert(
    people.map((p) => ({ id: p.id, name: p.name, photo_url: p.photo || null })),
    { onConflict: 'id', ignoreDuplicates: true },
  ));
  check(await sb.from('item_cast').upsert(
    people.map((p, ord) => ({ work, person_id: p.id, ord })),
    { onConflict: 'work,person_id', ignoreDuplicates: true },
  ));
  castKnown.set(work, people.map((p, ord) => ({ id: p.id, name: p.name, photo: p.photo || null, ord })));
}

// ---------------------------------------------------------------------------
//  V3 : récaps
// ---------------------------------------------------------------------------
/** Mes récaps déjà préparés : Map(« kind:période » → données). Une seule lecture pour toute la page. */
export async function readRecaps() {
  const rows = check(await sb.from('recaps').select('kind, period, data'));
  return new Map(rows.map((row) => [`${row.kind}:${row.period}`, row.data]));
}

export async function saveRecap(kind, period, signature, data) {
  const row = check(await sb.from('recaps').upsert(
    { user_id: state.user.id, kind, period, signature, data, generated_at: new Date().toISOString() },
    { onConflict: 'user_id,kind,period' },
  ).select('kind, period, signature, seen_at, generated_at').single());
  state.recaps.set(`${kind}:${period}`, row);
  return row;
}

export async function markRecapSeen(kind, period) {
  const row = check(await sb.from('recaps').update({ seen_at: new Date().toISOString() })
    .eq('user_id', state.user.id).eq('kind', kind).eq('period', period)
    .select('kind, period, signature, seen_at, generated_at').maybeSingle());
  if (row) state.recaps.set(`${kind}:${period}`, row);
  emit();
}

// ---------------------------------------------------------------------------
//  V3 : réglages (thème de couleurs)
// ---------------------------------------------------------------------------
export async function saveSettings(theme) {
  if (!state.v3 || !state.user) return;
  const row = check(await sb.from('user_settings').upsert(
    { user_id: state.user.id, theme },
    { onConflict: 'user_id' },
  ).select('theme, updated_at').single());
  state.settings = row;
}

// ---------------------------------------------------------------------------
//  Compteurs anonymes du site (V4) : visites, connexions, imports.
//  Rien de détaillé : un compteur par jour. Sans effet tant que la
//  migration V4 n'est pas collée.
// ---------------------------------------------------------------------------
export function trackEvent(kind) {
  if (!state.v4 || !state.user) return;
  sb.rpc('track_event', { kind }).then(() => {}, () => {});
}

/** Erreur technique anonyme (page, message, navigateur), 10 au plus par visite. */
let errorsSent = 0;
export function logError(message) {
  if (!sb || (state.loaded && !state.v4)) return;
  if (errorsSent >= 10 || /abort/i.test(String(message))) return; // une recherche annulée n'est pas une erreur
  // avertissement sans gravité du navigateur (la base l'ignore déjà) : il prenait la place des vraies erreurs
  if (/ResizeObserver loop/i.test(String(message))) return;
  errorsSent += 1;
  sb.rpc('log_error', { page: (location.hash || '#/').split('?')[0].slice(0, 120), message: String(message || '?').slice(0, 500), agent: navigator.userAgent.slice(0, 160) }).then(() => {}, () => {});
}

// Préférences : changements pas encore enregistrés (dans l'ordre), et file d'attente des écritures (une à la fois)
const pendingPrefs = [];
let prefsQueue = Promise.resolve();

/** Préférences enregistrées en ligne (un autre appareil a pu les changer depuis l'ouverture du site), + mes changements en cours. */
async function readPrefs(uid) {
  const { data, error } = await sb.from('user_settings').select('prefs').eq('user_id', uid).maybeSingle();
  if (error || !data?.prefs || typeof data.prefs !== 'object' || Array.isArray(data.prefs)) return null;
  return data.prefs;
}

/** Relit les préférences en ligne (ex. playlist du week-end déjà choisie sur un autre appareil). Jamais d'erreur. */
export async function reloadPrefs() {
  if (!state.v4 || !state.user) return state.prefs;
  const uid = state.user.id;
  const online = await readPrefs(uid).catch(() => null);
  if (online && state.user?.id === uid) state.prefs = Object.assign({}, online, ...pendingPrefs);
  return state.prefs;
}

/**
 * Enregistre les préférences (objectif de l'année, notifications…). Le changement compte tout de suite
 * sur cet appareil ; en ligne, il est ajouté à la version enregistrée relue juste avant (et non à la
 * copie chargée à l'ouverture du site) : un réglage changé entre-temps sur un autre appareil n'est pas écrasé.
 */
export function savePrefs(patch) {
  state.prefs = { ...state.prefs, ...patch };
  if (!state.v4) return Promise.resolve(state.prefs);
  const uid = state.user.id;
  pendingPrefs.push(patch);
  const run = prefsQueue.then(async () => {
    try {
      const online = await readPrefs(uid);
      const merged = { ...(online || state.prefs), ...patch };
      check(await sb.from('user_settings').upsert({ user_id: uid, prefs: merged }, { onConflict: 'user_id' }).select().single());
      pendingPrefs.splice(pendingPrefs.indexOf(patch), 1);
      if (state.user?.id === uid) state.prefs = Object.assign({}, merged, ...pendingPrefs);
      emit();
      return state.prefs;
    } finally {
      const at = pendingPrefs.indexOf(patch);
      if (at >= 0) pendingPrefs.splice(at, 1);
    }
  });
  prefsQueue = run.catch(() => {}); // une erreur ne bloque pas les écritures suivantes
  return run;
}
