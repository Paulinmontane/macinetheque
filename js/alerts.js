// ============================================================================
//  Alertes de plateforme (V7 mission 4) : « Dune vient d'arriver sur Netflix,
//  il est dans ta liste « À voir » ».
//
//  Une fois par jour (à la première ouverture du site), on regarde pour les
//  œuvres de « À voir » sur quelles plateformes de MES abonnements (Réglages >
//  Abonnements) elles sont disponibles (TMDB « où regarder », données JustWatch).
//  Une plateforme qui n'y était pas la veille = une alerte, rangée dans le
//  centre de notifications par la base (notify_platform, migration
//  supabase/migration_v7_partage.sql). L'envoi sur le téléphone est fait par la
//  fonction « send-notifications », avec ses règles : 3 par jour au plus, rien
//  entre 22 h et 8 h, regroupées au-delà (une seule notification groupée).
//
//  Règles :
//    - le tout premier passage ne fait qu'apprendre la situation (sinon toutes
//      les œuvres déjà disponibles déclencheraient une alerte d'un coup) ;
//    - une œuvre ajoutée à « À voir » est d'abord apprise, puis surveillée ;
//    - jamais deux fois la même alerte (œuvre + plateforme), même depuis deux appareils ;
//    - sans clé TMDB, sans abonnement choisi, type « Plateformes » coupé ou SQL
//      pas encore collé : rien ne se passe (le site marche comme avant).
// ============================================================================
import { sb } from './supabase.js';
import { state } from './store.js';
import { todayISO } from './utils.js';
import * as tmdb from './api/tmdb.js';
import { available, myProviders, tmdbRefOf } from './watch.js';
import { getNotifyPrefs } from './push.js';

export const MAX_CHECKED = 60; // œuvres de « À voir » vérifiées par jour (les plus récemment ajoutées)
const KEY = (uid) => `macinetheque:alertes:${uid}`;

/** Ce qui a été vu au dernier passage : { day, seen: { "source:id": [ids de plateformes] } }. */
function readMemory(uid) {
  try { const data = JSON.parse(localStorage.getItem(KEY(uid)) || 'null'); return data && typeof data.seen === 'object' ? data : null; } catch { return null; }
}
function writeMemory(uid, data) { try { localStorage.setItem(KEY(uid), JSON.stringify(data)); } catch { /* stockage plein : tant pis */ } }

/**
 * Calcul pur : les nouvelles arrivées sur mes plateformes.
 *   before : { "source:id": [ids] } du dernier passage (null = tout premier passage)
 *   now    : [{ key, item, providers: [{ id, name }] }] (seulement mes plateformes)
 * Renvoie { arrivals: [{ key, item, provider }], seen } (seen = la nouvelle mémoire).
 */
export function newArrivals(before, now) {
  const seen = {};
  const arrivals = [];
  for (const { key, item, providers } of now) {
    seen[key] = providers.map((p) => p.id);
    if (!before || !(key in before)) continue; // première fois qu'on la regarde : on apprend seulement
    const old = new Set(before[key]);
    for (const provider of providers) if (!old.has(provider.id)) arrivals.push({ key, item, provider });
  }
  return { arrivals, seen };
}

/** Texte d'une alerte. */
export function alertText({ item, provider }) {
  return { title: item.title, body: `Vient d’arriver sur ${provider.name}. Il est dans ta liste « À voir ».` };
}

/** Les alertes sont-elles possibles et voulues ? */
export function alertsWanted() {
  if (!state.social || !state.user || !available() || !myProviders().length) return false;
  const prefs = getNotifyPrefs();
  return !prefs.all_off && prefs.types.platforms?.on !== false;
}

let running = false;
/** Le passage du jour (au plus un par jour et par appareil). Renvoie le nombre d'alertes créées. */
export async function checkPlatformAlerts({ force = false } = {}) {
  if (running || !alertsWanted()) return 0;
  const uid = state.user.id;
  const memory = readMemory(uid);
  const today = todayISO();
  if (!force && memory?.day === today) return 0;
  running = true;
  try {
    const mine = new Map(myProviders().map((p) => [p.id, p]));
    const wanted = [...state.watchlist.entries()]
      .sort((a, b) => String(b[1]).localeCompare(String(a[1])))
      .slice(0, MAX_CHECKED)
      .map(([id]) => state.items.get(id)).filter(Boolean);
    const now = [];
    let next = 0;
    const worker = async () => {
      while (next < wanted.length) {
        const item = wanted[next++];
        try {
          const ref = await tmdbRefOf(item);
          if (!ref) continue;
          const data = await tmdb.watchProviders(ref.type, ref.id); // sans la mémoire de 3 jours : l'état du jour
          const providers = (data.flatrate || []).filter((p) => mine.has(p.id));
          now.push({ key: `${item.source}:${item.source_id}`, item, providers });
        } catch { /* TMDB muet pour cette œuvre : on réessaiera demain */ }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // une œuvre qu'on n'a pas pu vérifier garde son ancienne mémoire (pas de fausse « arrivée » demain)
    const { arrivals, seen } = newArrivals(memory?.seen || null, now);
    for (const [key, ids] of Object.entries(memory?.seen || {})) if (!(key in seen) && wanted.some((it) => `${it.source}:${it.source_id}` === key)) seen[key] = ids;
    let created = 0;
    for (const arrival of arrivals) {
      const { title, body } = alertText(arrival);
      const ref = `platform:${arrival.item.source}:${String(arrival.item.source_id).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60)}:${arrival.provider.id}`;
      const { data, error } = await sb.rpc('notify_platform', { p_ref: ref, p_title: title, p_body: body });
      if (error) { if (/notify_platform|PGRST202|function/i.test(`${error.code} ${error.message}`)) break; continue; } // SQL pas encore collé
      if (data) created += 1;
    }
    writeMemory(uid, { day: today, seen });
    if (created) window.dispatchEvent(new CustomEvent('mc:notifications'));
    return created;
  } finally { running = false; }
}

/** Au démarrage (données vérifiées) : le passage du jour, au calme, sans gêner l'affichage. */
export function startPlatformAlerts() {
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2000));
  setTimeout(() => idle(() => { checkPlatformAlerts().catch(() => {}); }, { timeout: 10000 }), 8000);
}
