// ============================================================================
//  Actualisation : le site se met à jour tout seul, sans recharger la page.
//
//   - en revenant sur le site (onglet, appli iPhone, sortie de veille) après
//     plus de 60 secondes : on vérifie en une toute petite requête si mes
//     données ont changé (empreinte, migration V5), et seulement alors on les
//     relit et on redessine la page à la même position ;
//   - jamais pendant une saisie ou une fenêtre ouverte : on attend la fin ;
//   - les pages qui le demandent (Prochainement, À reprendre, Amis) se
//     rafraîchissent aussi à intervalle régulier, seulement si la page est
//     visible, la connexion bonne et le mode « économie de données » coupé ;
//   - temps réel (Supabase Realtime) pour les demandes d'amis ;
//   - « tirer pour actualiser », le bouton ⟳ et Ctrl+R / F5 forcent une
//     actualisation complète (et installent une nouvelle version du site) ;
//   - nouvelle version (V8) : cherchée à chaque retour sur le site (l'iPhone
//     garde sinon l'ancienne des jours en mémoire), puis appliquée toute seule
//     dès que ça ne dérange pas (au retour, en arrière-plan ou au changement de page).
//  Réglage « Actualisation automatique » (activé par défaut) dans Réglages.
// ============================================================================
import { sb } from './supabase.js';
import { state, syncAll } from './store.js';
import { h, toast } from './utils.js';
import { afterSync } from './ui/offline.js';

// retour sur le site : vérifier s'il y a du nouveau (autre appareil) si la dernière vérification date de plus de 15 s
// (une toute petite requête : l'empreinte des données ; seules les différences sont ensuite téléchargées)
const AUTO_AFTER = 15 * 1000;
const LOCAL_KEY = 'macinetheque:auto-refresh';

let rerender = () => {}; // fourni par app.js : redessine la page affichée à la même position
let page = null; // { refresh, every } de la page affichée
let timer = null;
let running = null;
let pendingAuto = false;
let updateReady = false; // nouvelle version du site installée, pas encore appliquée
let channel = null;
const status = h('p', { class: 'sync-status', 'aria-live': 'polite', hidden: true });
const bar = h('div', { class: 'sync-bar', hidden: true, 'aria-hidden': 'true' });

// ---------------------------------------------------------------------------
//  Réglage
// ---------------------------------------------------------------------------
/** Actualisation automatique activée ? (par défaut : oui) */
export function autoRefreshEnabled() {
  if (state.prefs?.autoRefresh === false) return false;
  try { return localStorage.getItem(LOCAL_KEY) !== 'off'; } catch { return true; }
}
export function setAutoRefreshLocal(on) {
  try { localStorage.setItem(LOCAL_KEY, on ? 'on' : 'off'); } catch { /* stockage indisponible */ }
}

// ---------------------------------------------------------------------------
//  Pages
// ---------------------------------------------------------------------------
/**
 * Appelé par une page pour dire comment elle se rafraîchit.
 *   refresh({ force }) : relit ses propres sources (cache contourné si force)
 *   every              : en millisecondes, rafraîchissement régulier (facultatif)
 * Effacé automatiquement à chaque changement de page.
 */
export function onPageRefresh(refresh = null, { every = 0 } = {}) {
  page = { refresh, every };
  schedule();
}

/** Nouvelle page affichée : on oublie le rafraîchissement de la précédente. */
export function pageChanged() {
  page = null;
  schedule();
}

function schedule() {
  clearInterval(timer);
  timer = null;
  if (!page?.every) return;
  timer = setInterval(() => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || saveData() || !autoRefreshEnabled() || busy()) return;
    refreshNow({ source: 'auto' });
  }, page.every);
}

const saveData = () => !!navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || '');

/** Vrai si l'utilisateur est en train de taper, de noter ou a une fenêtre ouverte. */
export function busy() {
  const active = document.activeElement;
  if (active && (active.matches?.('input, textarea, select, [contenteditable="true"]'))) return true;
  return !!document.querySelector('.modal, .story, .visit, .quickrate, .confirm.is-visible, dialog[open]');
}

// ---------------------------------------------------------------------------
//  Actualisation
// ---------------------------------------------------------------------------
/**
 * Actualise les données.
 *   source : 'auto' (retour sur le site), 'boot' (vérification de la copie de l'appareil à l'ouverture),
 *            'pull' (tirer), 'button' (⟳, Ctrl+R)
 * Renvoie { ok, changed, offline, updated, suspended }.
 */
export function refreshNow({ source = 'auto' } = {}) {
  if (running) return running;
  running = run(source).finally(() => { running = null; });
  return running;
}

async function run(source) {
  const manual = source !== 'auto' && source !== 'boot';
  if (!state.user || !state.loaded) return { ok: false };
  if (manual && await applyUpdate()) return { ok: true, updated: true };
  if (!navigator.onLine) {
    if (manual) toast('Pas de connexion', 'error');
    return { ok: false, offline: true };
  }
  bar.hidden = false;
  try {
    const changed = await syncAll({ force: manual, boot: source === 'boot' });
    afterSync(); // (notes données sans réseau : elles partent dès que Supabase répond)
    // ouverture : la page vient d'être dessinée avec la copie de l'appareil ; si la base a changé ailleurs, on la
    // redessine, fiche d'une œuvre comprise (ses étoiles et le bandeau « Tu as vu S01E05 ? » en dépendent)
    if (source === 'boot') { if (changed) rerender({ evenItem: true }); }
    else if (page?.refresh) await Promise.resolve(page.refresh({ force: manual })).catch(() => {});
    else if (changed) rerender();
    else if (manual) rerender();
    if (source !== 'boot') showStatus();
    if (manual) toast('À jour');
    return { ok: true, changed };
  } catch (error) {
    if (/compte_suspendu/.test(error?.message || '')) { window.dispatchEvent(new Event('mc:suspendu')); return { ok: false, suspended: true }; }
    if (manual) toast(navigator.onLine ? 'Actualisation impossible pour le moment' : 'Pas de connexion', 'error');
    return { ok: false, offline: !navigator.onLine };
  } finally {
    bar.hidden = true;
  }
}

function showStatus() {
  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).format(new Date());
  status.textContent = `Mis à jour à ${time}`;
  status.hidden = false;
  status.classList.add('is-visible');
  clearTimeout(showStatus.timer);
  showStatus.timer = setTimeout(() => status.classList.remove('is-visible'), 2500);
  document.querySelector('.topbar__refresh')?.setAttribute('title', `Actualiser (mis à jour à ${time})`);
}

/** Redessine la page affichée à la même position (sauf pendant une saisie). */
export function rerenderPage() { rerender(); }

/** Retour sur le site : actualisation silencieuse si la dernière date de plus de 60 s. */
function maybeAuto() {
  if (document.visibilityState !== 'visible' || !state.loaded || !autoRefreshEnabled()) return;
  if (Date.now() - (state.syncedAt || 0) < AUTO_AFTER) return;
  if (busy()) { pendingAuto = true; return; } // on attendra la fin de la saisie
  pendingAuto = false;
  refreshNow({ source: 'auto' });
}

// ---------------------------------------------------------------------------
//  Nouvelle version du site (service worker)
// ---------------------------------------------------------------------------
/** Cherche une nouvelle version ; si elle est prête, recharge la page en gardant la position. */
async function applyUpdate() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await Promise.race([registration.update(), new Promise((resolve) => setTimeout(resolve, 2500))]);
      if (registration.installing) await new Promise((resolve) => { registration.installing.addEventListener('statechange', resolve, { once: true }); setTimeout(resolve, 4000); });
    }
  } catch { /* pas de service worker (navigation privée…) */ }
  if (!updateReady) return false;
  reloadKeepingPlace();
  return true;
}

/** Recharge la page (nouvelle version) en retenant où on en était. */
function reloadKeepingPlace({ top = false } = {}) {
  try { sessionStorage.setItem('macinetheque:mis-a-jour', JSON.stringify({ y: top ? 0 : window.scrollY, hash: location.hash, at: Date.now() })); } catch { /* indisponible */ }
  location.reload();
}

const CHECK_EVERY = 60 * 1000; // au plus une recherche de nouvelle version par minute
const APPLY_WINDOW = 20 * 1000; // « au retour » : les 20 secondes après être revenu sur le site
let lastCheck = 0;
let returnedAt = 0;
let reloadedAt = 0; // dernière mise à jour appliquée (jamais deux rechargements de suite)

/** Retour sur le site : on demande au navigateur s'il y a une nouvelle version. */
function checkForUpdate() {
  if (document.visibilityState !== 'visible') { applyIfQuiet(); return; } // en arrière-plan : recharger ne se voit pas
  if (Date.now() - returnedAt > 1000) returnedAt = Date.now();
  if (navigator.onLine && Date.now() - lastCheck >= CHECK_EVERY) {
    lastCheck = Date.now();
    navigator.serviceWorker?.getRegistration().then((registration) => registration?.update()).catch(() => {});
  }
  applyIfQuiet();
}

/**
 * Applique la nouvelle version si elle est prête et que ça ne dérange pas : jamais
 * pendant une saisie ou une fenêtre ouverte ; à l'écran, seulement juste après un
 * retour ou en changeant de page (pas au milieu d'une lecture).
 */
function applyIfQuiet({ navigating = false } = {}) {
  if (!updateReady || busy() || !navigator.onLine || Date.now() - reloadedAt < 30000) return;
  const hidden = document.visibilityState === 'hidden';
  if (!hidden && !navigating && Date.now() - returnedAt > APPLY_WINDOW) return;
  reloadKeepingPlace({ top: navigating });
}

/** Après le rechargement d'une mise à jour : « Site mis à jour », à la même position. */
function afterUpdate() {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('macinetheque:mis-a-jour') || 'null'); sessionStorage.removeItem('macinetheque:mis-a-jour'); } catch { saved = null; }
  if (!saved) return;
  reloadedAt = saved.at || Date.now();
  setTimeout(() => { if (location.hash === saved.hash) window.scrollTo(0, saved.y || 0); toast('Site mis à jour'); }, 600);
}

// ---------------------------------------------------------------------------
//  Temps réel : demandes d'amis et fil d'activité des amis
// ---------------------------------------------------------------------------
function startRealtime() {
  if (channel || !state.v5 || !state.user || !sb?.channel) return;
  const me = state.user.id;
  channel = sb.channel('macinetheque-amis')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, (payload) => {
      const row = payload.new || {};
      // (avec le centre de notifications, la bulle de la notification s'en charge)
      if (!state.social && payload.eventType === 'INSERT' && row.addressee === me && row.status === 'pending') toast('Nouvelle demande d’ami');
      if (!state.social && payload.eventType === 'UPDATE' && row.requester === me && row.status === 'accepted') toast('Ta demande d’ami a été acceptée');
      window.dispatchEvent(new CustomEvent('mc:friends'));
      if (/^#\/amis?(\/|$|\?)/.test(location.hash) && !busy()) rerender();
    });
  // V5 « social » : une activité d'un ami (que la base m'autorise à voir) arrive dans le fil
  if (state.social) {
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity' }, (payload) => {
      if (payload.new?.user_id === me) return; // mes propres actions : rien
      window.dispatchEvent(new CustomEvent('mc:friends'));
      if (/^#\/amis(\/|$|\?)/.test(location.hash) && !busy()) rerender();
    });
  }
  channel.subscribe();
}

/** Déconnexion : on coupe le temps réel. */
export function stopLive() {
  if (channel) { sb.removeChannel(channel).catch(() => {}); channel = null; }
  pageChanged();
}

// ---------------------------------------------------------------------------
//  Démarrage
// ---------------------------------------------------------------------------
let started = false;
/** À appeler une fois le compte chargé. `redraw` redessine la page à la même position. */
export function startLive(redraw) {
  rerender = (options) => { if (!busy()) redraw(options); };
  startRealtime();
  if (started) return;
  started = true;
  document.body.append(bar, status);
  document.addEventListener('visibilitychange', maybeAuto);
  window.addEventListener('focus', maybeAuto);
  window.addEventListener('pageshow', maybeAuto);
  window.addEventListener('online', maybeAuto);
  // saisie terminée / fenêtre fermée : l'actualisation en attente part
  document.addEventListener('focusout', () => setTimeout(() => { if (pendingAuto && !busy()) maybeAuto(); }, 300));
  setInterval(() => { if (pendingAuto && !busy()) maybeAuto(); }, 3000);
  // raccourci habituel : Ctrl+R / Cmd+R / F5 actualise les données sans recharger (Ctrl+Maj+R recharge vraiment)
  document.addEventListener('keydown', (event) => {
    const reload = (event.key === 'F5' && !event.ctrlKey) || ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'r');
    if (!reload || !state.loaded) return;
    event.preventDefault();
    refreshNow({ source: 'button' });
  });
  // (au tout premier lancement, le service worker prend la main sans que ce soit une mise à jour)
  const hadController = !!navigator.serviceWorker?.controller;
  navigator.serviceWorker?.addEventListener('controllerchange', () => { if (hadController) { updateReady = true; applyIfQuiet(); } });
  document.addEventListener('visibilitychange', checkForUpdate);
  window.addEventListener('focus', checkForUpdate);
  window.addEventListener('pageshow', checkForUpdate);
  window.addEventListener('hashchange', () => applyIfQuiet({ navigating: true }));
  afterUpdate();
}
