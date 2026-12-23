// ============================================================================
//  Centre de notifications (V5, bulles en V8) :
//    - notificationBell() : cloche pour l'en-tête, avec le nombre de
//      notifications non lues, mis à jour en temps réel (Supabase Realtime sur
//      la table notifications), sinon à chaque retour sur le site et toutes
//      les 60 secondes quand la page est visible ;
//    - renderNotifications(root) : page #/notifications — les 30 derniers
//      jours, regroupés par jour ; toucher une notification la marque lue et
//      ouvre l'écran concerné ; bouton « Tout marquer comme lu ».
//    - bulle : quand une notification arrive alors que le site est ouvert, un
//      petit bandeau la montre quelques secondes ; la toucher ouvre son écran ;
//  Sans la migration V5 « social » (state.social faux) : cloche cachée et
//  page qui explique quoi faire.
// ============================================================================
import { h, svg, icon, toast, todayISO, yesterdayISO, capitalize } from '../utils.js';
import { sb } from '../supabase.js';
import { state } from '../store.js';
import { pageHeader, emptyState } from '../ui/cards.js';
import { onPageRefresh } from '../live.js';

const DAYS_KEPT = 30;
const CHANGED = 'mc:notifications'; // événement : les notifications ont changé (temps réel ou ici)
const BELL = 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4zM10 21h4';

/** Icône cloche (même style que les icônes du site). */
export function bellIcon(size = 20) {
  return svg('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon',
  }, svg('path', { d: BELL }));
}

/** Icône et nom de chaque type. */
const KIND_INFO = {
  series: ['replay', 'Séries'], releases: ['calendar', 'Sorties au cinéma'], friends: ['friends', 'Amis'],
  recaps: ['sparkles', 'Récaps'], platforms: ['tv', 'Plateformes'], goals: ['chart', 'Objectifs'], system: ['gear', 'MaCinéthèque'],
  streak: ['flame', 'Série de jours'], comeback: ['popcorn', 'Rappels'],
  recos: ['film', 'Recommandations'], soiree: ['popcorn', 'Soirée ciné'],
};
const since = () => new Date(Date.now() - DAYS_KEPT * 86400000).toISOString();
const changed = () => window.dispatchEvent(new CustomEvent(CHANGED));

// Notification touchée alors que le site est déjà ouvert : le service worker
// (sw.js) demande d'ouvrir son écran, sans recharger la page.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const url = event.data?.type === 'macinetheque:ouvrir' ? String(event.data.url || '') : '';
    if (!/^#\//.test(url)) return;
    if (location.hash !== url) location.hash = url;
    changed(); // la notification vient sans doute d'arriver : la cloche se met à jour
  });
  navigator.serviceWorker.startMessages?.();
}

// ---------------------------------------------------------------------------
//  Cloche de l'en-tête
// ---------------------------------------------------------------------------
let bell = null; // la cloche affichée (une seule à la fois)
let unread = 0;
let channel = null;
let channelUser = null;
let realtimeOk = false;
let started = false;

/** Relit le nombre de notifications non lues. */
export async function refreshBell() {
  if (!state.social || !state.user) { unread = 0; paintBell(); return; }
  const { count, error } = await sb.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null).gte('created_at', since());
  if (!error) { unread = count || 0; paintBell(); }
}

function paintBell() {
  if (!bell) return;
  bell.hidden = !state.social;
  const badge = bell.querySelector('.nbell__count');
  badge.textContent = unread > 99 ? '99+' : String(unread);
  badge.hidden = !unread;
  bell.setAttribute('aria-label', unread ? `Notifications (${unread} non ${unread > 1 ? 'lues' : 'lue'})` : 'Notifications');
  bell.title = bell.getAttribute('aria-label');
}

// ---------------------------------------------------------------------------
//  Bulle : une notification arrive pendant que le site est ouvert (V8)
// ---------------------------------------------------------------------------
let bubbleBox = null;
let bubbleTimer = 0;
function hideBubble() {
  clearTimeout(bubbleTimer);
  bubbleBox?.classList.remove('is-visible');
}
/** Montre la bulle d'une notification (ligne de la table notifications). */
export function showBubble(row) {
  // (les rappels « reviens » et « série » n'ont pas de sens quand on est déjà là)
  if (!row || row.read_at || row.kind === 'comeback' || row.kind === 'streak' || document.visibilityState !== 'visible') return;
  if (location.hash.startsWith('#/notifications')) return;
  if (!bubbleBox) {
    bubbleBox = h('div', { class: 'nbubble-zone', role: 'status', 'aria-live': 'polite' });
    document.body.append(bubbleBox);
  }
  const [iconName] = KIND_INFO[row.kind] || KIND_INFO.system;
  const url = /^#\//.test(row.url || '') ? row.url : '#/notifications';
  const open = h('button', { class: 'nbubble', type: 'button' },
    h('span', { class: 'nbubble__icon' }, icon(iconName, 18)),
    h('span', { class: 'nbubble__main' }, h('strong', {}, row.title), ...(row.body ? [h('span', {}, row.body)] : [])));
  open.addEventListener('click', () => {
    hideBubble();
    if (row.id) sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', row.id).is('read_at', null).then(changed, () => {});
    if (location.hash !== url) location.hash = url;
  });
  bubbleBox.replaceChildren(open);
  requestAnimationFrame(() => requestAnimationFrame(() => bubbleBox.classList.add('is-visible')));
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(hideBubble, 6000);
}

/** Revenu sur le site : les rappels « reviens » en attente sont annulés (V8). */
async function cancelReturnReminders() {
  if (!state.notifV8 || !state.user) return;
  const { error } = await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('kind', 'comeback').is('read_at', null);
  if (!error) changed();
}

/** Temps réel : une notification ajoutée, lue ou effacée met tout à jour. */
function startRealtime() {
  if (!state.social || !state.user || !sb?.channel) return;
  if (channel && channelUser === state.user.id) return;
  if (channel) sb.removeChannel(channel).catch(() => {});
  channelUser = state.user.id;
  realtimeOk = false;
  channel = sb.channel('macinetheque-notifications')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${state.user.id}` }, changed)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${state.user.id}` }, (payload) => showBubble(payload.new))
    .subscribe((status) => { realtimeOk = status === 'SUBSCRIBED'; });
}

/** Élément pour l'en-tête : cloche + nombre de non lues (lien vers #/notifications). */
export function notificationBell() {
  bell = h('a', { class: 'icon-btn nbell', href: '#/notifications', 'aria-label': 'Notifications', title: 'Notifications', dataset: { match: 'notifications' } },
    bellIcon(20), h('span', { class: 'nbell__count', hidden: true, 'aria-hidden': 'true' }, '0'));
  paintBell();
  startRealtime();
  refreshBell();
  cancelReturnReminders().catch(() => {});
  if (!started) {
    started = true;
    window.addEventListener(CHANGED, () => refreshBell());
    // repli sans temps réel : au retour sur le site, et toutes les 60 s quand la page est visible
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { startRealtime(); refreshBell(); cancelReturnReminders().catch(() => {}); } });
    setInterval(() => { if (document.visibilityState === 'visible' && !realtimeOk && navigator.onLine) refreshBell(); }, 60000);
  }
  return bell;
}

// ---------------------------------------------------------------------------
//  Page #/notifications
// ---------------------------------------------------------------------------
const PARIS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const PARIS_TIME = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const LONG_DAY = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

/** « Aujourd'hui », « Hier » ou « Lundi 30 novembre ». */
function dayLabel(key) {
  if (key === todayISO()) return 'Aujourd’hui';
  if (key === yesterdayISO()) return 'Hier';
  return capitalize(LONG_DAY.format(new Date(`${key}T12:00:00Z`)));
}

export function renderNotifications(root) {
  let list = [];
  let loaded = false;
  let failed = '';
  const body = h('div', { class: 'ncenter', 'aria-live': 'polite' });
  const markAll = h('button', { class: 'btn btn--small', type: 'button', onClick: readAll }, icon('check', 16), 'Tout marquer comme lu');
  const bar = h('div', { class: 'ncenter__bar' }, markAll,
    h('a', { class: 'btn btn--small', href: '#/reglages' }, icon('gear', 16), 'Réglages'));

  if (!state.social) {
    root.replaceChildren(pageHeader('Notifications', '', ['#/', 'Collection']),
      emptyState({ iconName: 'clock', title: 'Bientôt ici', text: 'Le centre de notifications apparaîtra quand le fichier supabase/migration_v5_social.sql sera collé dans Supabase (voir le README).' }));
    return () => {};
  }

  /** Marque lues (dans la base puis à l'écran). */
  async function markRead(ids) {
    if (!ids.length) return true;
    const now = new Date().toISOString();
    const { error } = await sb.from('notifications').update({ read_at: now }).in('id', ids).is('read_at', null);
    if (error) { toast('Impossible de marquer comme lu (connexion ?)', 'error'); return false; }
    for (const n of list) if (ids.includes(n.id)) n.read_at = now;
    draw();
    changed();
    return true;
  }
  async function readAll() {
    markAll.disabled = true;
    if (await markRead(list.filter((n) => !n.read_at).map((n) => n.id))) toast('Tout est marqué comme lu');
    markAll.disabled = false;
    draw();
  }
  /** Toucher : marquer lue, puis ouvrir l'écran concerné. */
  function open(n) {
    if (!n.read_at) markRead([n.id]);
    const url = /^#\//.test(n.url || '') ? n.url : '#/';
    if (url !== '#/' && url !== location.hash) location.hash = url;
  }

  function item(n) {
    const [iconName, kindLabel] = KIND_INFO[n.kind] || KIND_INFO.system;
    return h('li', {},
      h('button', { class: `nitem${n.read_at ? '' : ' is-unread'}`, type: 'button', onClick: () => open(n), dataset: { kind: n.kind } },
        h('span', { class: 'nitem__icon' }, icon(iconName, 18)),
        h('span', { class: 'nitem__main' },
          h('span', { class: 'nitem__title' }, n.title),
          ...(n.body ? [h('span', { class: 'nitem__body' }, n.body)] : []),
          h('span', { class: 'nitem__meta' }, `${kindLabel} · ${PARIS_TIME.format(new Date(n.created_at))}`)),
        ...(n.read_at ? [] : [h('span', { class: 'nitem__dot', 'aria-label': 'Non lue' })])));
  }

  function draw() {
    markAll.hidden = !list.some((n) => !n.read_at);
    if (!loaded) { body.replaceChildren(...[1, 2, 3].map(() => h('div', { class: 'nitem nitem--skeleton skeleton' }))); return; }
    if (failed && !list.length) { body.replaceChildren(h('div', { class: 'banner' }, h('p', {}, failed))); return; }
    if (!list.length) {
      body.replaceChildren(emptyState({ iconName: 'check', title: 'Rien de neuf', text: 'Tes notifications des 30 derniers jours apparaîtront ici : nouveaux épisodes, sorties, amis, récaps, objectifs.',
        action: h('a', { class: 'btn btn--primary', href: '#/reglages/notifications' }, 'Régler mes notifications') }));
      return;
    }
    const days = new Map();
    for (const n of list) {
      const key = PARIS_DAY.format(new Date(n.created_at));
      days.set(key, [...(days.get(key) || []), n]);
    }
    body.replaceChildren(...[...days].map(([key, items]) => h('section', { class: 'ncenter__day' },
      h('h2', { class: 'ncenter__date' }, dayLabel(key)),
      h('ul', { class: 'ncenter__list' }, items.map(item)))));
  }

  async function load() {
    const { data, error } = await sb.from('notifications').select('id, kind, title, body, url, created_at, read_at')
      .gte('created_at', since()).order('created_at', { ascending: false }).limit(300);
    loaded = true;
    if (error) failed = 'Impossible de charger les notifications (connexion ?). Tire l’écran vers le bas pour réessayer.';
    else { list = data || []; failed = ''; }
    draw();
    if (error) throw new Error(error.message);
  }

  root.replaceChildren(pageHeader('Notifications', 'Les 30 derniers jours', ['#/', 'Collection']), bar, body);
  draw();
  load().catch(() => {});
  const onChange = () => load().catch(() => {});
  window.addEventListener(CHANGED, onChange);
  onPageRefresh(() => load());
  return () => window.removeEventListener(CHANGED, onChange);
}
