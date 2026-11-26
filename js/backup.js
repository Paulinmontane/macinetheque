// ============================================================================
//  Sauvegarde et export des données de l'utilisateur.
//
//  - export JSON complet : même format que la fonction SQL export_user
//    { format: 'macinetheque', version: 4, oeuvres, notes, a_voir, listes, reglages, badges }
//  - export CSV lisible dans Excel (séparateur « ; », BOM UTF-8, dates JJ/MM/AAAA)
//  - réimport (ou restauration d'une sauvegarde) SANS DOUBLON : on vérifie d'abord
//    ce que la sauvegarde contient (analyseBackup), puis on importe (applyBackup).
//  Rien n'est jamais écrasé : une note déjà présente n'est pas modifiée.
// ============================================================================
import { sb } from './supabase.js';
import { state, findItem, getRating, saveRating, importViewings, addToWatchlist, savePrefs, saveSettings } from './store.js';
import { todayISO } from './utils.js';

export const FORMAT = 'macinetheque';
export const VERSION = 4;
export const MAX_FILE_BYTES = 60 * 1024 * 1024; // au-delà, ce n'est pas une sauvegarde de MaCinéthèque

/** Colonnes qui n'appartiennent pas à l'œuvre elle-même (identifiants propres à un compte). */
const OWN_ONLY = ['user_id'];
const withoutOwner = (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !OWN_ONLY.includes(key)));

// ---------------------------------------------------------------------------
//  Export JSON
// ---------------------------------------------------------------------------
/** Les listes du compte (propres), avec leurs éléments, au format de export_user. */
async function readLists() {
  if (!state.v4) return [];
  const { data: lists, error } = await sb.from('lists').select('id, name, description, emoji, visibility').eq('user_id', state.user.id);
  if (error || !lists?.length) return [];
  const byList = new Map();
  const all = await sb.from('list_items').select('list_id, source, source_id, type, title, year, poster_url, position, added_at')
    .in('list_id', lists.map((l) => l.id)).order('position');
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

export function normalizeBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque.');
  if (data.format && data.format !== FORMAT) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque.');
  if (!Array.isArray(data.oeuvres) || !Array.isArray(data.notes)) throw new Error('Ce fichier n’est pas une sauvegarde MaCinéthèque (œuvres ou notes manquantes).');
  if (Number(data.version) > VERSION) throw new Error('Cette sauvegarde vient d’une version plus récente du site : mets le site à jour.');
  const ok = (row) => row && typeof row === 'object';
  return {
    ...data,
    oeuvres: data.oeuvres.filter((o) => ok(o) && o.source && o.source_id != null && o.title && ['film', 'serie'].includes(o.type)),
    notes: data.notes.filter(ok),
    a_voir: (Array.isArray(data.a_voir) ? data.a_voir : Array.isArray(data.liste_a_voir) ? data.liste_a_voir : []).filter(ok),
    listes: (Array.isArray(data.listes) ? data.listes : []).filter((l) => ok(l) && l.name),
    badges: (Array.isArray(data.badges) ? data.badges : []).filter((b) => ok(b) && b.badge),
    reglages: ok(data.reglages) ? data.reglages : null,
  };
}

/** « source:id » : ce qui identifie une œuvre d'un compte à l'autre (les id internes changent). */
const workKey = (item) => `${item.source}:${item.source_id}`;
const levelKey = (n) => `${n.season ?? ''}:${n.episode ?? ''}`;

/**
 * Compare la sauvegarde avec ce qui est déjà dans le compte.
 * Renvoie les compteurs affichés à l'écran de vérification.
 *   current : { items: Map, ratings: [], watchlist: Map, listNames: Set, badges: Map } (par défaut : state)
 */
export function analyseBackup(data, current = {}) {
  const items = current.items || state.items;
  const ratings = current.ratings || state.ratings;
  const watchlist = current.watchlist || state.watchlist;
  const badges = current.badges || state.badges;
  const listNames = current.listNames || new Set();

  const mineByKey = new Map([...items.values()].map((item) => [workKey(item), item]));
  const byOldId = new Map(data.oeuvres.map((o) => [o.id, o]));
  const have = new Set(ratings.map((r) => `${items.get(r.item_id) ? workKey(items.get(r.item_id)) : ''}|${levelKey(r)}`));

  const works = { total: data.oeuvres.length, fresh: 0, known: 0 };
  for (const o of data.oeuvres) { if (mineByKey.has(workKey(o))) works.known += 1; else works.fresh += 1; }

  const notes = { total: 0, fresh: 0, known: 0 };
  for (const n of data.notes) {
    const o = byOldId.get(n.item_id);
    if (!o) continue;
    notes.total += 1;
    if (have.has(`${workKey(o)}|${levelKey(n)}`)) notes.known += 1; else notes.fresh += 1;
  }

  const watch = { total: 0, fresh: 0, known: 0 };
  for (const w of data.a_voir) {
    const o = byOldId.get(w.item_id);
    if (!o) continue;
    watch.total += 1;
    const mine = mineByKey.get(workKey(o));
    if (mine && watchlist.has(mine.id)) watch.known += 1; else watch.fresh += 1;
  }

  const lists = { total: data.listes.length, fresh: data.listes.filter((l) => !listNames.has(l.name)).length };
  lists.known = lists.total - lists.fresh;
  const badgeInfo = { total: data.badges.length, fresh: data.badges.filter((b) => !badges.has(b.badge)).length };
  badgeInfo.known = badgeInfo.total - badgeInfo.fresh;
  return { works, notes, watch, lists, badges: badgeInfo, date: data.exporte_le || null };
}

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
 * Importe la sauvegarde dans le compte connecté. Ne modifie ni ne supprime rien :
 *  - « vus » sans note : importViewings (complète seulement une date inconnue) ;
 *  - notes / commentaires : saveRating, seulement s'il n'y a pas déjà une note à cet endroit ;
 *  - liste à voir, listes (si leur nom n'existe pas), badges, réglages manquants.
 * `onProgress(fait, total)` est appelée régulièrement. Renvoie le bilan.
 */
export async function applyBackup(data, onProgress = () => {}) {
  const today = todayISO();
  const result = { works: 0, viewings: 0, notes: 0, skipped: 0, watch: 0, lists: 0, badges: 0, errors: 0 };
  const byOldId = new Map(data.oeuvres.map((o) => [o.id, o]));
  const notesByItem = new Map();
  for (const n of data.notes) {
    if (!byOldId.has(n.item_id)) continue;
    if (!notesByItem.has(n.item_id)) notesByItem.set(n.item_id, []);
    notesByItem.get(n.item_id).push(n);
  }
  const total = notesByItem.size + data.a_voir.length + data.listes.length;
  let done = 0;
  const tick = () => { done += 1; onProgress(done, total); };

  for (const [oldId, rows] of notesByItem) {
    const o = byOldId.get(oldId);
    const data1 = itemData(o);
    const before = findItem(o.source, o.source_id);
    try {
      // 1) vus sans note ni commentaire
      const seen = rows.filter((n) => n.rating == null && !n.comment)
        .map((n) => ({ season: n.season ?? null, episode: n.episode ?? null, watched_on: n.watched_on || null, runtime: n.runtime ?? null }));
      if (seen.length) result.viewings += (await importViewings(data1, seen)).added;
      // 2) notes et commentaires : jamais par-dessus une note existante
      for (const n of rows.filter((x) => x.rating != null || x.comment)) {
        const item = findItem(o.source, o.source_id);
        if (item && getRating(item.id, n.season ?? null, n.episode ?? null)) { result.skipped += 1; continue; }
        const watched = n.watched_on && n.watched_on > today ? today : (n.watched_on || null);
        await saveRating(data1, { season: n.season ?? null, episode: n.episode ?? null },
          { rating: n.rating ?? null, comment: n.comment ?? null, watched_on: watched, runtime: n.runtime ?? null });
        result.notes += 1;
      }
      if (!before && findItem(o.source, o.source_id)) result.works += 1;
    } catch (error) {
      console.warn('[Sauvegarde] œuvre non importée :', o.title, error.message);
      result.errors += 1;
    }
    tick();
  }

  for (const w of data.a_voir) {
    const o = byOldId.get(w.item_id);
    try {
      const mine = o && findItem(o.source, o.source_id);
      if (o && !(mine && state.watchlist.has(mine.id))) { await addToWatchlist(itemData(o)); result.watch += 1; }
    } catch (error) { console.warn('[Sauvegarde] « à voir » non importé :', error.message); result.errors += 1; }
    tick();
  }

  if (state.v4) {
    const names = await currentListNames();
    for (const l of data.listes) {
      try {
        if (!names.has(l.name)) {
          const { data: created, error } = await sb.from('lists')
            .insert({ user_id: state.user.id, name: l.name, description: l.description ?? null, emoji: l.emoji ?? null, visibility: l.visibility === 'link' ? 'link' : 'private' })
            .select('id').single();
          if (error) throw new Error(error.message);
          const items = (l.items || []).filter((i) => i && i.source && i.source_id != null && i.title && ['film', 'serie'].includes(i.type))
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
