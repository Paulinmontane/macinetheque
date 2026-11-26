// ============================================================================
//  Notifications push Web (côté site) : demande de permission, abonnement de
//  l'appareil, enregistrement dans la table push_subscriptions, notification test.
//
//  La permission n'est demandée QUE lorsque l'utilisateur active une
//  notification dans les Réglages (jamais au premier lancement).
//  L'envoi lui-même est fait par l'Edge Function « send-notifications ».
// ============================================================================
import * as config from './config.js';
import { sb } from './supabase.js';
import { state } from './store.js';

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

/** Types de notifications et leurs réglages par défaut. */
export const NOTIFY_TYPES = [
  { id: 'episodes', label: 'Nouvel épisode d’une série suivie', text: 'Quand un épisode sort pour une série que tu regardes (hors séries abandonnées).' },
  { id: 'cinema', label: 'Sortie au cinéma d’un film « à voir »', text: 'Le jour de la sortie d’un film de ta liste « à voir ».' },
  { id: 'recap', label: 'Récap prêt', text: 'Quand ton récap du mois ou de l’année est disponible.' },
];
export const DEFAULT_NOTIFY = { episodes: false, cinema: false, recap: false, hour: 18 };

/** Réglages de notifications actuels (valeurs par défaut comprises). */
export const notifyPrefs = () => ({ ...DEFAULT_NOTIFY, ...(state.prefs?.notify || {}) });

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
 */
export function pushSupport() {
  const standalone = !!(navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const api = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  return {
    ios, standalone, api,
    needsInstall: ios && !standalone,
    supported: api && !(ios && !standalone),
    configured: !!vapidKey(),
    permission: 'Notification' in window ? Notification.permission : 'denied',
  };
}

/** L'abonnement push actuel de cet appareil, ou null. */
export async function currentSubscription() {
  if (!pushSupport().api) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch { return null; }
}

/**
 * Active les notifications sur cet appareil : permission, abonnement, enregistrement.
 * Lève une erreur au message lisible en cas de refus ou de problème.
 */
export async function enablePush() {
  await loadVapidKey();
  const support = pushSupport();
  if (!support.configured) throw new Error('Les notifications ne sont pas encore configurées sur ce site (clé VAPID manquante).');
  if (support.needsInstall) throw new Error('Sur iPhone, ajoute d’abord le site à l’écran d’accueil (iOS 16.4 ou plus).');
  if (!support.api) throw new Error('Ce navigateur ne gère pas les notifications.');
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications refusées : autorise-les dans les réglages du navigateur pour ce site.');
  const registration = await navigator.serviceWorker.ready;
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
  const { error } = await sb.from('push_subscriptions').insert({ endpoint: sub.endpoint, user_id: state.user.id, p256dh, auth });
  if (error) { await sub.unsubscribe().catch(() => {}); throw new Error(`Abonnement non enregistré : ${error.message}`); }
  return sub;
}

/** Désactive les notifications sur cet appareil. */
export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe().catch(() => {});
}

/** Envoie une notification test à cet utilisateur (Edge Function, avec sa connexion). */
export async function sendTest() {
  const { data, error } = await sb.functions.invoke('send-notifications', { body: { test: true } });
  if (error) {
    let detail = error.message;
    try { const body = await error.context?.json?.(); if (body?.error) detail = body.error; } catch { /* réponse sans détail */ }
    throw new Error(detail || 'La fonction d’envoi ne répond pas.');
  }
  return data;
}
