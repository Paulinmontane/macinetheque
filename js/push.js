// ============================================================================
//  Notifications (côté site) : réglages, permission, abonnement de l'appareil
//  (table push_subscriptions), notification test.
//
//  V8 (migration_v8_notifications.sql collée, state.notifV8) : deux types de plus
//  (série de jours, rappels de retour) et le fuseau du téléphone enregistré avec
//  l'abonnement (« rien la nuit » à l'heure de la personne).
//
//  V5 (migration_v5_social.sql collée, state.social) : réglages dans la table
//  notification_prefs — « Tout couper », heures calmes, heure du résumé et, pour
//  chaque type (séries, sorties, amis, récaps, objectifs, système) : activé,
//  fréquence (immédiat / regroupé du jour / hebdomadaire), canal (téléphone ou
//  seulement dans l'appli).
//  Sans la migration : repli sur l'ancien réglage state.prefs.notify (V4).
//
//  La permission n'est demandée QUE lorsque l'utilisateur active une
//  notification dans les Réglages (jamais au premier lancement).
//  L'envoi lui-même est fait par l'Edge Function « send-notifications ».
// ============================================================================
import * as config from './config.js';
import { sb } from './supabase.js';
import { state, savePrefs } from './store.js';

// (import « en bloc » : un js/config.js plus ancien, sans cette clé, ne casse pas le site)
// Clé publique : celle de js/config.js, sinon celle que la fonction « send-notifications »
// a créée et rangée dans la base (lue par vapid_public_key()).
let dbKey = '';
export const vapidKey = () => String(config.VAPID_PUBLIC_KEY || dbKey || '').trim();
export async function loadVapidKey() {
  if (!vapidKey() && state.v4) {
    const { data } = await sb.rpc('vapid_public_key').then((r) => r, () => ({ data: null }));
    dbKey = typeof data === 'string' ? data : '';
  }
  return vapidKey();
}

// ---------------------------------------------------------------------------
//  Types, fréquences, canaux (V5)
// ---------------------------------------------------------------------------
/** Les types de notifications. `v4` : nom de l'ancien réglage équivalent ; `v8` : seulement avec la migration V8 ; `potes` : avec migration_v8_potes.sql. */
export const KINDS = [
  { id: 'series', v4: 'episodes', label: 'Séries', text: 'Nouvel épisode ou nouvelle saison d’une série que tu suis (avec sa date de sortie).' },
  { id: 'releases', v4: 'cinema', label: 'Sorties au cinéma', text: 'Le jour où un film de ta liste « À voir » sort au cinéma en France.' },
  { id: 'friends', label: 'Amis', text: 'Demande d’ami reçue ou acceptée, un ami a terminé une série ou noté un film que tu as aussi, commentaires, défis.' },
  { id: 'recos', potes: true, label: 'Recommandations', text: 'Un ami te recommande un film ou une série.' },
  { id: 'soiree', potes: true, label: 'Soirée ciné', text: 'Un ami te propose une soirée ciné, et le film gagnant du vote.' },
  { id: 'recaps', v4: 'recap', label: 'Récaps', text: 'Ton récap du mois ou de l’année est prêt.' },
  { id: 'platforms', label: 'Plateformes', text: 'Une œuvre de ta liste « À voir » arrive sur une de tes plateformes (Réglages › Mes plateformes). Vérifié une fois par jour ; au-delà de 3 par jour, tout est regroupé.' },
  { id: 'goals', label: 'Objectifs', text: 'Objectif atteint, ou presque (3 jours avant la fin du mois ou de l’année).' },
  { id: 'streak', v8: true, label: 'Série de jours', text: 'Le soir, quand ta série de jours d’affilée s’arrêterait à minuit (à partir de 3 jours).' },
  { id: 'comeback', v8: true, label: 'Rappels de retour', text: 'Si tu n’es pas revenu : un rappel au bout de 24, 48 et 72 h, puis plus rien.' },
  { id: 'system', label: 'Système', text: 'Site mis à jour, problème de connexion important. Rare.' },
];
/** Réglages rangés par thème (choix V8 de Paulin). */
export const KIND_GROUPS = [
  ['Cinéma', ['series', 'releases', 'platforms']],
  ['Amis', ['friends', 'recos', 'soiree']],
  ['Mes rappels', ['recaps', 'goals', 'streak', 'comeback']],
  ['MaCinéthèque', ['system']],
];
export const FREQS = [['immediate', 'Immédiat'], ['daily', 'Résumé du jour'], ['weekly', 'Hebdo']];
export const CHANNELS = [['push', 'Téléphone'], ['app', 'Seulement dans l’appli']];
export const DEFAULT_TYPE = { on: true, freq: 'immediate', channel: 'push' };
export const DEFAULT_PREFS = { all_off: false, quiet_start: 22, quiet_end: 8, digest_hour: 18, types: {} };

/** Ancien réglage (V4) : gardé pour le repli sans migration. */
export const NOTIFY_TYPES = [
  { id: 'episodes', label: 'Nouvel épisode d’une série suivie', text: 'Quand un épisode sort pour une série que tu regardes (hors séries abandonnées).' },
  { id: 'cinema', label: 'Sortie au cinéma d’un film « à voir »', text: 'Le jour de la sortie d’un film de ta liste « à voir ».' },
  { id: 'recap', label: 'Récap prêt', text: 'Quand ton récap du mois ou de l’année est disponible.' },
];
export const DEFAULT_NOTIFY = { episodes: false, cinema: false, recap: false, hour: 18 };

/** Réglages de notifications V4 actuels (valeurs par défaut comprises). */
export const notifyPrefs = () => ({ ...DEFAULT_NOTIFY, ...(state.prefs?.notify || {}) });

/** Types disponibles : tous avec les migrations, sinon les 3 anciens. */
export const availableKinds = () => (state.social ? KINDS.filter((k) => (!k.v8 || state.notifV8) && (!k.potes || state.potes)) : KINDS.filter((k) => k.v4));

/** Fuseau horaire du téléphone (« Europe/Paris »…), ou '' si le navigateur ne le dit pas. */
export function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

/**
 * Réglages complets (valeurs par défaut comprises), dans le format V5,
 * même sans la migration (traduits depuis l'ancien state.prefs.notify).
 */
export function getNotifyPrefs() {
  if (state.social) {
    const row = state.notifyPrefs || {};
    const types = {};
    for (const k of KINDS) types[k.id] = { ...DEFAULT_TYPE, ...(row.types?.[k.id] && typeof row.types[k.id] === 'object' ? row.types[k.id] : {}) };
    return { ...DEFAULT_PREFS, ...row, types };
  }
  const old = notifyPrefs();
  const types = {};
  for (const k of KINDS.filter((kind) => kind.v4)) types[k.id] = { ...DEFAULT_TYPE, on: !!old[k.v4] };
  return { ...DEFAULT_PREFS, digest_hour: Number(old.hour ?? 18), types };
}

/** Un type est-il « poussé » sur le téléphone (activé, canal téléphone, pas « Tout couper ») ? */
export const pushesTo = (prefs, kind) => !prefs.all_off && prefs.types[kind]?.on !== false && prefs.types[kind]?.channel !== 'app';
/** Au moins un type poussé sur le téléphone ? */
export const anyPush = (prefs) => Object.keys(prefs.types).some((kind) => pushesTo(prefs, kind));

/**
 * Enregistre les réglages (format V5). Sans la migration : seulement les
 * types « séries / sorties / récaps » et l'heure, dans l'ancien state.prefs.notify.
 */
export async function saveNotifyPrefs(prefs) {
  if (state.social) {
    const row = {
      user_id: state.user.id, all_off: !!prefs.all_off,
      quiet_start: Number(prefs.quiet_start), quiet_end: Number(prefs.quiet_end), digest_hour: Number(prefs.digest_hour),
      types: prefs.types,
    };
    const { data, error } = await sb.from('notification_prefs').upsert(row, { onConflict: 'user_id' }).select().single();
    if (error) throw new Error(`Réglages non enregistrés : ${error.message}`);
    state.notifyPrefs = data;
    return data;
  }
  const notify = { hour: Number(prefs.digest_hour) };
  for (const k of KINDS.filter((kind) => kind.v4)) notify[k.v4] = !prefs.all_off && prefs.types[k.id]?.on !== false;
  await savePrefs({ notify });
  return notify;
}

// ---------------------------------------------------------------------------
//  Appareil : permission et abonnement
// ---------------------------------------------------------------------------
/** Base64url → octets (clé publique VAPID attendue par pushManager.subscribe). */
export function urlBase64ToBytes(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}
const toBase64Url = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Ce que cet appareil permet.
 *   needsInstall : iPhone / iPad où le site n'est pas encore ajouté à l'écran d'accueil
 *                  (les notifications y exigent iOS 16.4+ et le site installé)
 *   oldIos       : iOS plus ancien que 16.4 (pas de notifications web du tout)
 */
export function pushSupport() {
  const standalone = !!(navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const version = navigator.userAgent.match(/OS (\d+)_(\d+)/);
  const oldIos = ios && !!version && (Number(version[1]) < 16 || (Number(version[1]) === 16 && Number(version[2]) < 4));
  const api = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return {
    ios, standalone, api, oldIos,
    needsInstall: ios && !standalone && !oldIos,
    supported: api && !(ios && !standalone),
    configured: !!vapidKey(),
    permission: 'Notification' in window ? Notification.permission : 'denied',
  };
}

/** Le service worker prêt, ou une erreur après `ms` (s'il n'a pas pu s'installer, « ready » n'arrive jamais). */
function swReady(ms = 4000) {
  return Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error('Le service worker du site ne répond pas : recharge la page et réessaie.')), ms))]);
}

/** L'abonnement push actuel de cet appareil, ou null. */
export async function currentSubscription() {
  if (!pushSupport().api) return null;
  try {
    const registration = await swReady();
    return await registration.pushManager.getSubscription();
  } catch { return null; }
}

/**
 * L'abonnement de cet appareil s'il est à CE compte, sinon null (celui d'un autre compte qui s'est
 * connecté ici : la base ne montre que les miens). Sans réponse de la base : celui de l'appareil.
 */
export async function mySubscription() {
  const sub = await currentSubscription();
  if (!sub) return null;
  const { data, error } = await sb.from('push_subscriptions').select('endpoint').eq('endpoint', sub.endpoint).maybeSingle();
  return data || error ? sub : null;
}

/**
 * Active les notifications sur cet appareil : permission, abonnement, enregistrement.
 * Lève une erreur au message lisible en cas de refus ou de problème
 * (error.denied = vrai si l'autorisation a été refusée).
 */
export async function enablePush() {
  await loadVapidKey();
  const support = pushSupport();
  if (!support.configured) throw new Error('Les notifications ne sont pas encore configurées sur ce site (clé VAPID manquante).');
  if (support.oldIos) throw new Error('Il faut iOS 16.4 ou plus : mets ton iPhone à jour (Réglages → Général → Mise à jour logicielle).');
  if (support.needsInstall) throw new Error('Sur iPhone, ajoute d’abord le site à l’écran d’accueil (iOS 16.4 ou plus).');
  if (!support.api) throw new Error('Ce navigateur ne gère pas les notifications.');
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    const error = new Error(support.ios
      ? 'Notifications refusées. Pour les réactiver : Réglages de l’iPhone → Notifications → MaCinéthèque → Autoriser les notifications.'
      : 'Notifications refusées. Pour les réactiver : clique sur le cadenas à gauche de l’adresse du site → Notifications → Autoriser.');
    error.denied = true;
    throw error;
  }
  const registration = await swReady(10000);
  // un nouvel abonnement à chaque activation : jamais en conflit avec celui d'un autre compte sur cet appareil
  const old = await registration.pushManager.getSubscription();
  if (old) {
    await sb.from('push_subscriptions').delete().eq('endpoint', old.endpoint);
    await old.unsubscribe().catch(() => {});
  }
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(vapidKey()) });
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh || toBase64Url(sub.getKey('p256dh'));
  const auth = json.keys?.auth || toBase64Url(sub.getKey('auth'));
  const tz = state.notifV8 ? deviceZone() : '';
  const { error } = await sb.from('push_subscriptions').insert({ endpoint: sub.endpoint, user_id: state.user.id, p256dh, auth, ...(tz ? { tz } : {}) });
  if (error) { await sub.unsubscribe().catch(() => {}); throw new Error(`Abonnement non enregistré : ${error.message}`); }
  return sub;
}

/**
 * Au démarrage : le fuseau de cet appareil abonné a-t-il changé (voyage, ou abonnement
 * fait avant la V8) ? On le met à jour, sans rien demander à personne. Jamais d'erreur.
 */
export async function syncTimeZone() {
  if (!state.notifV8 || !state.user || !pushSupport().api || Notification.permission !== 'granted') return;
  const tz = deviceZone();
  if (!tz) return;
  const sub = await currentSubscription();
  if (!sub) return;
  const key = 'macinetheque:fuseau';
  const value = `${state.user.id} ${tz} ${sub.endpoint.slice(-40)}`;
  try { if (localStorage.getItem(key) === value) return; } catch { /* stockage indisponible */ }
  const { error } = await sb.from('push_subscriptions').update({ tz }).eq('endpoint', sub.endpoint);
  if (!error) try { localStorage.setItem(key, value); } catch { /* indisponible */ }
}

/** Désactive les notifications sur cet appareil. */
export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe().catch(() => {});
}

/**
 * Bouton « Se déconnecter » : cet appareil ne reçoit plus les notifications du compte. À attendre AVANT
 * signOut (il faut encore la session pour effacer la ligne), `ms` au plus. Renvoie la fin du travail, à
 * appeler une fois déconnecté : si la déconnexion échoue, l'appareil garde son abonnement.
 */
export async function leavePush(ms = 3000) {
  let sub = null;
  if (pushSupport().api && Notification.permission === 'granted') {
    const remove = async () => {
      sub = await currentSubscription();
      if (sub) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    };
    await Promise.race([remove().catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
  }
  return () => { sub?.unsubscribe().catch(() => {}); };
}

/**
 * Envoie une notification test d'un type précis à cet utilisateur (Edge Function,
 * avec sa connexion) : tout de suite, sans compter dans la limite du jour.
 */
export async function sendTest(kind = 'system') {
  const { data, error } = await sb.functions.invoke('send-notifications', { body: { test: true, kind } });
  if (error) {
    let detail = error.message;
    try { const body = await error.context?.json?.(); if (body?.error) detail = body.error; } catch { /* réponse sans détail */ }
    throw new Error(detail || 'La fonction d’envoi ne répond pas.');
  }
  return data;
}
