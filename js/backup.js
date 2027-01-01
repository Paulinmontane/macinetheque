// ============================================================================
//  Sauvegarde et export des données de l'utilisateur.
//
//  - export JSON complet : même format que la fonction SQL export_user
//    { format: 'macinetheque', version: 4, oeuvres, notes, a_voir, listes, reglages, badges }
//  - export CSV lisible dans Excel (séparateur « ; », BOM UTF-8, dates JJ/MM/AAAA)
//  - réimport (ou restauration d'une sauvegarde) SANS DOUBLON NI PERTE : on vérifie
//    d'abord ce que la sauvegarde contient (planBackup : « X nouvelles, Y déjà
//    présentes, Z différentes »), puis on importe (applyBackup). Une œuvre est
//    reconnue par ses identifiants (jamais par le seul titre : les remakes ne
//    sont pas confondus, voir js/identity.js). Une note différente est réglée par
//    une règle claire (la plus récente par défaut) après une sauvegarde de sécurité.
// ============================================================================
import { sb } from './supabase.js';
import { state, findSameWork, withKnownId, updateItem, quietly, saveRating, importViewings, addToWatchlist, savePrefs, saveSettings, readPages } from './store.js';
import { todayISO } from './utils.js';
import { validRating } from './rating.js';
import { makeIndex } from './identity.js';
import { ORIGINAL } from './numbering.js';

export const FORMAT = 'macinetheque';
export const VERSION = 4;
export const MAX_FILE_BYTES = 60 * 1024 * 1024; // au-delà, ce n'est pas une sauvegarde de MaCinéthèque

/** Colonnes qui n'appartiennent pas à l'œuvre elle-même (identifiants propres à un compte). */
// (« pending » et « base » : note donnée hors ligne, pas encore envoyée ; propres à cet appareil)
const OWN_ONLY = ['user_id', 'pending', 'base'];
const withoutOwner = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !OWN_ONLY.includes(key)));

// ---------------------------------------------------------------------------
//  Export JSON
// ---------------------------------------------------------------------------
/** Les listes du compte (propres), avec leurs éléments, au format de export_user. */
async function readLists() {
  if (!state.v4) return [];
  const { data: lists, error } = await sb.from('lists').select('id, name, description, emoji, visibility').eq('user_id', state.user.id);
  if (error) throw new Error(error.message); // (un fichier sans mes listes passerait pour une sauvegarde complète)
  if (!lists?.length) return [];
  const byList = new Map();
  const all = await readPages(() => sb.from('list_items').select('list_id, source, source_id, type, title, year, poster_url, position, added_at')
    .in('list_id', lists.map((l) => l.id)).order('position').order('id'));
  if (all.error) throw new Error(all.error.message);
  for (const row of all.data || []) {
    const { list_id, ...rest } = row;
    if (!byList.has(list_id)) byList.set(list_id, []);
    byList.get(list_id).push(rest);
  }
  return lists.map((l) => ({ name: l.name, description: l.description, emoji: l.emoji, visibility: l.visibility, items: byList.get(l.id) || [] }));
}

/** Toutes les données du compte, prêtes à être écrites en JSON. */
export async function buildExport() {
  return {
    format: FORMAT,
    version: VERSION,
    exporte_le: new Date().toISOString(),
    oeuvres: [...state.items.values()].map(withoutOwner),
    notes: state.ratings.map(withoutOwner),
    a_voir: [...state.watchlist.entries()].map(([item_id, added_at]) => ({ item_id, added_at })),
    listes: await readLists(),
    reglages: { theme: state.settings?.theme ?? null, prefs: state.prefs || {} },
    badges: [...state.badges.entries()].map(([badge, earned_at]) => ({ badge, earned_at })),
  };
}

// ---------------------------------------------------------------------------
//  Export CSV (Excel en français : séparateur « ; », BOM UTF-8)
// ---------------------------------------------------------------------------
/** « 2026-03-09 » → « 09/03/2026 ». */
export function csvDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Une cellule : entre guillemets si elle contient « ; », un guillemet ou un saut de ligne. */
export function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csvText = (rows) => `﻿${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
const typeName = (type) => (type === 'serie' ? 'Série' : 'Film');

/** Une ligne par note / visionnage : titre, type, saison, épisode, note, commentaire, date. */
export function notesCsv(data) {
  const byId = new Map((data.oeuvres || []).map((item) => [item.id, item]));
  const rows = [['Titre', 'Type', 'Année', 'Saison', 'Épisode', 'Note', 'Commentaire', 'Date de visionnage']];
  const list = (data.notes || []).map((n) => ({ n, item: byId.get(n.item_id) })).filter((x) => x.item);
  list.sort((a, b) => a.item.title.localeCompare(b.item.title, 'fr') || (a.n.season ?? -1) - (b.n.season ?? -1) || (a.n.episode ?? -1) - (b.n.episode ?? -1));
  for (const { n, item } of list) rows.push([item.title, typeName(item.type), item.year ?? '', n.season ?? '', n.episode ?? '', n.rating ?? '', n.comment ?? '', csvDate(n.watched_on)]);
  return csvText(rows);
}

/** La liste « à voir » : titre, type, année, date d'ajout. */
export function watchlistCsv(data) {
  const byId = new Map((data.oeuvres || []).map((item) => [item.id, item]));
  const rows = [['Titre', 'Type', 'Année', 'Ajouté le']];
  for (const w of data.a_voir || []) {
    const item = byId.get(w.item_id);
    if (item) rows.push([item.title, typeName(item.type), item.year ?? '', csvDate(w.added_at)]);
  }
  return csvText(rows);
}

/** Télécharge un texte comme fichier. */
export function download(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const stamp = () => todayISO();

// ---------------------------------------------------------------------------
//  Lecture et vérification d'une sauvegarde
// ---------------------------------------------------------------------------
/** Texte JSON → sauvegarde normalisée, ou erreur lisible. Accepte aussi l'ancien export (sans « format »). */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Ce fichier n’est pas un fichier JSON valide.'); }
  return normalizeBackup(data);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const asInt = (value) => (value !== null && value !== '' && Number.isInteger(Number(value)) ? Number(value) : NaN);
/** Date d'un enregistrement en millisecondes (0 si inconnue) : sert à savoir lequel est le plus récent. */
const stamped = (row) => { const t = Date.parse(row?.updated_at || row?.created_at || ''); return Number.isFinite(t) ? t : 0; };

/**
 * Une note d'une sauvegarde, vérifiée : saison / épisode entiers, note de 0,5 à 5 (par demi-étoiles ; entière sans la migration V7), commentaire
 * de 5 000 caractères au plus, date valide (jamais dans le futur). Renvoie null si la ligne est inutilisable.
 */
function cleanNote(n, today) {
  if (!n || typeof n !== 'object') return null;
  const season = n.season == null ? null : asInt(n.season);
  const episode = n.episode == null ? null : asInt(n.episode);
  if (season !== null && !(season >= 0)) return null;
  if (episode !== null && !(episode >= 0)) return null;
  if (episode !== null && season === null) return null; // un épisode appartient à une saison
  let rating = null;
  if (n.rating != null) { rating = validRating(n.rating); if (rating == null || (!state.v7 && !Number.isInteger(rating))) return null; }
  let comment = typeof n.comment === 'string' ? n.comment.trim() : null;
  if (!comment) comment = null; else if (comment.length > 5000) comment = comment.slice(0, 5000);
  let watched = typeof n.watched_on === 'string' && DATE_RE.test(n.watched_on) ? n.watched_on.slice(0, 10) : null;
  if (watched && watched > today) watched = today;
  const runtime = Number.isInteger(n.runtime) && n.runtime > 0 && n.runtime < 100000 ? n.runtime : null;
  // « avec qui, où » (V8) : mêmes limites que la base
  const names = [...new Set((Array.isArray(n.seen_with) ? n.seen_with : []).filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
  const place = typeof n.seen_where === 'string' ? n.seen_where.trim().slice(0, 40) : '';
  return { ...n, season, episode, rating, comment, watched_on: watched, runtime, seen_with: names.length ? names : null, seen_where: place || null };
}

/** Fusionne deux copies de la même note du fichier : la plus récente l'emporte, l'autre comble les vides. */
function mergeDuplicate(a, b) {
  const [win, lose] = stamped(b) > stamped(a) ? [b, a] : [a, b];
  return { ...win, rating: win.rating ?? lose.rating, comment: win.comment ?? lose.comment, watched_on: win.watched_on ?? lose.watched_on, runtime: win.runtime ?? lose.runtime, seen_with: win.seen_with ?? lose.seen_with, seen_where: win.seen_where ?? lose.seen_where };
}

export function normalizeBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque.');
  if (data.format && data.format !== FORMAT) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque.');
  if (!Array.isArray(data.oeuvres) || !Array.isArray(data.notes)) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque (œuvres ou notes manquantes).');
  if (Number(data.version) > VERSION) throw new Error('Cette sauvegarde vient d’une version plus récente du site : mets le site à jour.');
  const ok = (row) => row && typeof row === 'object';
  const today = todayISO();
  const dupes = { works: 0, notes: 0, watch: 0, lists: 0, invalid: 0 };

  // ---- œuvres : une seule fois chacune (même identifiant, ou même titre et même année)
  const index = makeIndex();
  const remap = new Map(); // ancien identifiant → identifiant retenu
  const oeuvres = [];
  data.oeuvres.filter((o) => ok(o) && o.source && o.source_id != null && o.title && ['film', 'serie'].includes(o.type)).forEach((raw, i) => {
    const o = { ...raw, source_id: String(raw.source_id), id: raw.id ?? `~${i}` };
    const same = index.find(o);
    if (same) { dupes.works += 1; remap.set(o.id, same.id); return; }
    index.add(o);
    remap.set(o.id, o.id);
    oeuvres.push(o);
  });

  // ---- notes : une seule par (œuvre, saison, épisode) ; les lignes invalides sont écartées
  const byTarget = new Map();
  for (const raw of data.notes) {
    const note = cleanNote(raw, today);
    if (!note) { if (ok(raw)) dupes.invalid += 1; continue; }
    const itemId = remap.get(note.item_id);
    if (itemId === undefined) continue; // note d'une œuvre absente du fichier
    const row = { ...note, item_id: itemId };
    const slot = `${itemId}|${row.season ?? ''}|${row.episode ?? ''}`;
    if (byTarget.has(slot)) { dupes.notes += 1; byTarget.set(slot, mergeDuplicate(byTarget.get(slot), row)); } else byTarget.set(slot, row);
  }

  // ---- liste « à voir » : une seule fois chaque œuvre
  const watch = new Map();
  for (const w of (Array.isArray(data.a_voir) ? data.a_voir : Array.isArray(data.liste_a_voir) ? data.liste_a_voir : []).filter(ok)) {
    const itemId = remap.get(w.item_id);
    if (itemId === undefined) continue;
    if (watch.has(itemId)) { dupes.watch += 1; continue; }
    watch.set(itemId, { ...w, item_id: itemId });
  }

  // ---- listes : une seule par nom (leurs œuvres se complètent)
  const lists = new Map();
  for (const l of (Array.isArray(data.listes) ? data.listes : []).filter((x) => ok(x) && x.name)) {
    if (!lists.has(l.name)) { lists.set(l.name, { ...l, items: [...(Array.isArray(l.items) ? l.items : [])] }); continue; }
    dupes.lists += 1;
    lists.get(l.name).items.push(...(Array.isArray(l.items) ? l.items : []));
  }

  return {
    ...data,
    oeuvres,
    notes: [...byTarget.values()],
    a_voir: [...watch.values()],
    listes: [...lists.values()],
    badges: (Array.isArray(data.badges) ? data.badges : []).filter((b) => ok(b) && b.badge),
    reglages: ok(data.reglages) ? data.reglages : null,
    dupes,
  };
}

/** « source:id » : ce qui identifie une œuvre d'un compte à l'autre (les id internes changent). */
const workKey = (item) => `${item.source}:${item.source_id}`;
const targetKey = (itemId, season, episode) => `${itemId}|${season ?? ''}|${episode ?? ''}`;

/** Les trois façons de régler une différence (note, commentaire ou date qui n'est pas la même des deux côtés). */
export const STRATEGIES = {
  recent: { label: 'Garder la plus récente', hint: 'La dernière modification gagne (conseillé).' },
  mine: { label: 'Garder la mienne', hint: 'Ton compte ne change pas ; seules les informations manquantes sont ajoutées.' },
  file: { label: 'Prendre celle du fichier', hint: 'Le fichier remplace ce qui est différent.' },
};
const FIELDS = ['rating', 'comment', 'watched_on'];
const FILL_ONLY = ['seen_with', 'seen_where']; // « avec qui, où » (V8) : ajoutés s'ils manquent, jamais remplacés
const same = (a, b) => (a ?? null) === (b ?? null);

/**
 * Compare ma ligne et celle du fichier, champ par champ (note, commentaire, date).
 *   - un champ vide d'un côté est comblé par l'autre (rien ne se perd) ;
 *   - un champ rempli des deux côtés mais différent est une DIFFÉRENCE, réglée par `strategy` :
 *     « recent » : la ligne modifiée en dernier gagne (à égalité ou sans date : la mienne).
 * Renvoie { merged, conflicts: [{ field, mine, theirs, take }], fills: [champs comblés], changed }.
 */
export function mergeNote(mine, theirs, strategy = 'recent') {
  const fileWins = strategy === 'file' || (strategy === 'recent' && stamped(theirs) > stamped(mine));
  const merged = {};
  const conflicts = [];
  const fills = [];
  for (const field of FIELDS) {
    const a = mine[field] ?? null;
    const b = theirs[field] ?? null;
    if (same(a, b)) { merged[field] = a; continue; }
    if (a === null) { merged[field] = b; fills.push(field); continue; }
    if (b === null) { merged[field] = a; continue; }
    merged[field] = fileWins ? b : a;
    conflicts.push({ field, mine: a, theirs: b, take: fileWins ? 'file' : 'mine' });
  }
  if (state.potes) for (const field of FILL_ONLY) if (!mine[field]?.length && theirs[field]?.length) { merged[field] = theirs[field]; fills.push(field); }
  return { merged, conflicts, fills, changed: fills.length > 0 || FIELDS.some((f) => !same(merged[f], mine[f] ?? null)) };
}

/**
 * Compare la sauvegarde avec ce qui est déjà dans le compte et prépare l'import. Aucune écriture.
 *   current : { items: Map, ratings: [], watchlist: Map, listNames: Set, badges: Map } (par défaut : state)
 *   strategy : 'recent' | 'mine' | 'file' (voir STRATEGIES)
 * Une œuvre est reconnue par ses identifiants (même source et même numéro, même identifiant Wikidata…) puis,
 * entre deux sources différentes, par titre ET année : les remakes ne sont jamais confondus.
 * Renvoie les compteurs de l'écran de vérification, la liste des différences et le plan détaillé.
 */
export function planBackup(data, current = {}, { strategy = 'recent' } = {}) {
  const items = current.items || state.items;
  const ratings = current.ratings || state.ratings;
  const watchlist = current.watchlist || state.watchlist;
  const badges = current.badges || state.badges;
  const listNames = current.listNames || new Set();

  const index = makeIndex(items.values());
  const mineAt = new Map(ratings.map((r) => [targetKey(r.item_id, r.season, r.episode), r]));
  const ratedItems = new Set(ratings.map((r) => r.item_id));
  const numberingOf = (item) => item?.numbering || ORIGINAL;
  const splitItems = new Set(ratings.filter((r) => r.season != null).map((r) => r.item_id)); // séries où j'ai des saisons ou épisodes notés

  const works = new Map(); // ancien identifiant → { o, local, rows: [] }
  const counts = { total: data.oeuvres.length, fresh: 0, known: 0 };
  for (const o of data.oeuvres) {
    const local = index.find(o);
    works.set(o.id, { o, local, rows: [] });
    if (local) counts.known += 1; else counts.fresh += 1;
  }

  const notes = { total: 0, fresh: 0, known: 0, different: 0, replaced: 0, kept: 0, filled: 0, skippedNumbering: 0 };
  const conflicts = [];
  for (const n of data.notes) {
    const w = works.get(n.item_id);
    if (!w) continue;
    notes.total += 1;
    const { o, local } = w;
    // une série numérotée autrement dans mon compte : les numéros de saison / épisode ne correspondent pas
    if (local && o.type === 'serie' && n.season != null && numberingOf(local) !== numberingOf(o)) {
      // (série sans numérotation choisie ni épisode noté chez moi, « à voir » par exemple : celle du fichier est prise)
      if (local.numbering || splitItems.has(local.id)) { notes.skippedNumbering += 1; continue; }
      w.adopt = true;
    }
    const mine = local ? mineAt.get(targetKey(local.id, n.season, n.episode)) : null;
    if (!mine) { notes.fresh += 1; w.rows.push({ kind: 'fresh', n }); continue; }
    const result = mergeNote(mine, n, strategy);
    if (result.conflicts.length) {
      notes.different += 1;
      const taken = result.conflicts.some((c) => c.take === 'file');
      if (taken) notes.replaced += 1; else notes.kept += 1;
      conflicts.push({ title: o.title, season: n.season, episode: n.episode, changes: result.conflicts, take: taken ? 'file' : 'mine' });
    } else notes.known += 1;
    if (result.fills.length && !result.conflicts.length) notes.filled += 1;
    if (result.changed) w.rows.push({ kind: 'update', n, mine, merged: result.merged });
  }

  const watch = { total: 0, fresh: 0, known: 0 };
  const fileWorkHasNote = new Set(data.notes.map((n) => n.item_id));
  for (const entry of data.a_voir) {
    const w = works.get(entry.item_id);
    if (!w) continue;
    watch.total += 1;
    const alreadySeen = w.o.type === 'film' && ((w.local && ratedItems.has(w.local.id)) || fileWorkHasNote.has(entry.item_id));
    if (alreadySeen || (w.local && watchlist.has(w.local.id))) watch.known += 1;
    else { watch.fresh += 1; w.watch = true; w.addedAt = entry.added_at || null; }
  }

  const listInfo = { total: data.listes.length, fresh: data.listes.filter((l) => !listNames.has(l.name)).length };
  listInfo.known = listInfo.total - listInfo.fresh;
  const badgeInfo = { total: data.badges.length, fresh: data.badges.filter((b) => !badges.has(b.badge)).length };
  badgeInfo.known = badgeInfo.total - badgeInfo.fresh;
  return { works: counts, notes, watch, lists: listInfo, badges: badgeInfo, conflicts, dupes: data.dupes || {}, date: data.exporte_le || null, strategy, plan: [...works.values()] };
}

/** Compteurs de l'écran de vérification (voir planBackup). */
export const analyseBackup = planBackup;

/** Noms des listes déjà présentes dans le compte (pour détecter les doublons). */
export async function currentListNames() {
  if (!state.v4) return new Set();
  const { data } = await sb.from('lists').select('name').eq('user_id', state.user.id);
  return new Set((data || []).map((l) => l.name));
}

// ---------------------------------------------------------------------------
//  Import (sans doublon)
// ---------------------------------------------------------------------------
/** Œuvre d'une sauvegarde → données pour le store (sans l'id d'un autre compte). */
function itemData(o) {
  const { id, user_id, created_at, ...rest } = o; // l'id d'un autre compte ne doit pas être réutilisé
  void id; void user_id; void created_at;
  return rest;
}

/**
 * Importe la sauvegarde dans le compte connecté. Rien n'est jamais supprimé, et jamais de doublon :
 *  - une œuvre déjà dans le compte (même identifiant, ou même titre et même année) est réutilisée ;
 *  - une note qui n'existe pas encore est ajoutée ; une note déjà identique est laissée telle quelle ;
 *  - une note différente est réglée selon `strategy` (voir planBackup) ; avant de remplacer quoi que ce
 *    soit, une sauvegarde de sécurité du compte est faite — si elle échoue, rien n'est remplacé ;
 *  - liste « à voir » (sauf ce qui est déjà vu), listes (si leur nom n'existe pas), badges, réglages manquants.
 * Importer deux fois le même fichier ne change donc rien la seconde fois.
 * `onProgress(fait, total)` est appelée régulièrement. Renvoie le bilan.
 */
export const applyBackup = (...args) => quietly(() => applyBackupNow(...args)); // (ni célébration, ni « a noté » chez les amis)
async function applyBackupNow(data, onProgress = () => {}, { strategy = 'recent' } = {}) {
  const result = { works: 0, added: 0, updated: 0, kept: 0, unchanged: 0, skippedNumbering: 0, watch: 0, lists: 0, badges: 0, errors: 0, safety: false, safetyFailed: false, strategy };
  const listNames = await currentListNames();
  let info = planBackup(data, { listNames }, { strategy });
  if (info.notes.replaced > 0) { // on va remplacer des notes : sauvegarde de sécurité d'abord
    try {
      if (!state.v4) throw new Error('sauvegardes indisponibles');
      await backupNow();
      result.safety = true;
    } catch (error) {
      console.warn('[Sauvegarde] sauvegarde de sécurité impossible, aucune note ne sera remplacée :', error.message);
      result.safetyFailed = true;
      result.strategy = 'mine';
      info = planBackup(data, { listNames }, { strategy: 'mine' });
    }
  }
  result.skippedNumbering = info.notes.skippedNumbering;
  result.unchanged = info.notes.known;
  result.kept = info.notes.kept;

  const todo = info.plan.filter((w) => w.rows.length || w.watch); // (une œuvre sans note ni « à voir » n'est pas créée)
  const total = todo.length + data.listes.length;
  let done = 0;
  const tick = () => { done += 1; onProgress(done, total); };

  for (const w of todo) {
    const base = itemData(w.o);
    try {
      const fresh = w.rows.filter((r) => r.kind === 'fresh').map(({ n }) => ({
        season: n.season, episode: n.episode, watched_on: n.watched_on, runtime: n.runtime, rating: n.rating, comment: n.comment, seen_with: n.seen_with, seen_where: n.seen_where,
      }));
      if (w.adopt && state.v5) await updateItem(w.local.id, { numbering: w.o.numbering || ORIGINAL, seasons_meta: w.o.seasons_meta ?? w.local.seasons_meta ?? null, custom_episodes: w.o.custom_episodes ?? null, meta_at: new Date().toISOString() });
      if (fresh.length) result.added += (await importViewings(withKnownId(base), fresh)).added;
      for (const { n, merged } of w.rows.filter((r) => r.kind === 'update')) {
        await saveRating(withKnownId(base), { season: n.season, episode: n.episode }, merged);
        result.updated += 1;
      }
      if (w.watch) { await addToWatchlist(withKnownId(base), { addedAt: w.addedAt }); result.watch += 1; }
      if (!w.local && findSameWork(w.o)) result.works += 1;
    } catch (error) {
      console.warn('[Sauvegarde] œuvre non importée :', w.o.title, error.message);
      result.errors += 1;
    }
    tick();
  }

  if (state.v4) {
    const names = listNames;
    for (const l of data.listes) {
      try {
        if (!names.has(l.name)) {
          const { data: created, error } = await sb.from('lists')
            .insert({ user_id: state.user.id, name: l.name, description: l.description ?? null, emoji: l.emoji ?? null, visibility: 'private' }) // V7 : plus de lien public
            .select('id').single();
          if (error) throw new Error(error.message);
          const seen = new Set();
          const items = (l.items || []).filter((i) => i && i.source && i.source_id != null && i.title && ['film', 'serie'].includes(i.type))
            .filter((i) => { const key = workKey(i); if (seen.has(key)) return false; seen.add(key); return true; })
            .map((i, k) => ({ list_id: created.id, source: i.source, source_id: String(i.source_id), type: i.type, title: i.title, year: i.year ?? null, poster_url: i.poster_url ?? null, position: i.position ?? k }));
          if (items.length) {
            const { error: itemsError } = await sb.from('list_items').upsert(items, { onConflict: 'list_id,source,source_id', ignoreDuplicates: true });
            if (itemsError) throw new Error(itemsError.message);
          }
          names.add(l.name);
          result.lists += 1;
        }
      } catch (error) { console.warn('[Sauvegarde] liste non importée :', error.message); result.errors += 1; }
      tick();
    }

    // badges : ajoutés seulement s'ils manquent (le site les recalcule de toute façon)
    const missing = data.badges.filter((b) => /^[a-z0-9-]{2,40}$/.test(b.badge) && !state.badges.has(b.badge) && /^\d{4}-\d{2}-\d{2}/.test(b.earned_at || ''));
    if (missing.length) {
      const { error } = await sb.from('user_badges').upsert(
        missing.map((b) => ({ user_id: state.user.id, badge: b.badge, earned_at: b.earned_at.slice(0, 10) })),
        { onConflict: 'user_id,badge', ignoreDuplicates: true });
      if (!error) { for (const b of missing) state.badges.set(b.badge, b.earned_at.slice(0, 10)); result.badges = missing.length; } else result.errors += 1;
    }
    // réglages : ce qui existe déjà dans le compte l'emporte
    try {
      const prefs = data.reglages?.prefs;
      if (prefs && typeof prefs === 'object' && Object.keys(prefs).some((k) => !(k in state.prefs))) await savePrefs({ ...prefs, ...state.prefs });
      if (data.reglages?.theme && !state.settings?.theme) await saveSettings(data.reglages.theme);
    } catch (error) { console.warn('[Sauvegarde] réglages non restaurés :', error.message); }
  } else {
    for (let i = 0; i < data.listes.length; i += 1) tick();
  }
  onProgress(total, total);
  return result;
}

// ---------------------------------------------------------------------------
//  Sauvegardes automatiques (table backups) et suppression du compte
// ---------------------------------------------------------------------------
/** Les 8 dernières sauvegardes : { id, created_at, kind, size_kb }. */
export async function listBackups() {
  const { data, error } = await sb.from('backups').select('id, created_at, kind, size_kb').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(8);
  if (error) throw new Error(error.message);
  return data || [];
}

/** Contenu d'une sauvegarde (pour la restaurer ou la télécharger). */
export async function readBackup(id) {
  const { data, error } = await sb.from('backups').select('data').eq('id', id).single();
  if (error) throw new Error(error.message);
  return data.data;
}

export async function backupNow() {
  const { error } = await sb.rpc('backup_now');
  if (error) throw new Error(error.message);
}

/** Supprime le compte et toutes ses données (côté serveur), puis déconnecte. */
export async function deleteAccount() {
  const { error } = await sb.rpc('delete_my_account');
  if (error) throw new Error(error.message);
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
}
