// ============================================================================
//  MaCinéthèque — point d'entrée : connexion, navigation, affichage des pages.
// ============================================================================
import { h, icon, toast } from './utils.js';
import { sb, isConfigured, urlAuth } from './supabase.js';
import { state, loadAll, reset, trackEvent, logError } from './store.js';
import { renderAuth, authMessage, rememberEmail, codeReset } from './views/auth.js';
import { renderCollection } from './views/collection.js';
import { renderWatchlist } from './views/watchlist.js';
import { renderStats } from './views/stats.js';
import { renderItem } from './views/item.js';
import { renderResults } from './views/results.js';
import { renderAccount } from './views/account.js';
import { renderForYou } from './views/foryou.js';
import { renderFriendsLoved } from './views/friendsloved.js';
import { renderDismissed } from './views/dismissed.js';
import { renderRecaps } from './views/recaps.js';
import { renderSettings, applyRemoteTheme } from './views/settings.js';
import { renderImport } from './views/import.js';
import { renderPerson } from './views/person.js';
import { renderAdmin } from './views/admin.js';
import { loadVapidKey } from './push.js';
import { renderFriends, renderFriend } from './views/friends.js';
import { renderLists, renderList, renderPublicList, renderPublicPage } from './views/lists.js';
import { renderBadges, startBadges } from './views/badges.js';
import { renderUpcoming } from './views/upcoming.js';
import { refreshStale } from './refresh.js';
import { createSearch } from './ui/search.js';
import { startLive, stopLive, pageChanged, refreshNow } from './live.js';
import { startPullToRefresh } from './ui/pull.js';
import { brand } from './ui/logo.js';
import { renderProfile, renderFriendWork } from './views/profile.js';
import { renderPrivacy, checkPendingPrivacy } from './views/privacy.js';
import { renderGoals } from './views/goals.js';
import { notificationBell, renderNotifications } from './views/notifications.js';

const app = document.getElementById('app');
let view = null; // zone centrale où s'affichent les pages
let leaveView = null; // fonction de nettoyage de la page affichée
let recovering = urlAuth.type === 'recovery'; // arrivé par un lien « mot de passe oublié »
let loadingUser = null; // identifiant du compte en cours de chargement
let justSignedIn = false; // connexion à l'instant (compteur « connexions » du jour)
const scrollMemory = new Map(); // position de défilement de chaque page-liste

const NAV = [
  { href: '#/', label: 'Collection', icon: 'grid', match: ['', 'collection'] },
  { href: '#/pour-toi', label: 'Pour toi', icon: 'sparkles', match: ['pour-toi', 'amis-ont-aime', 'refus', 'a-voir', 'prochainement'] },
  { href: '#/amis', label: 'Amis', icon: 'friends', match: ['amis', 'ami', 'profil', 'confidentialite'] },
  { href: '#/stats', label: 'Stats', icon: 'chart', match: ['stats', 'recaps'] },
];
// « Compte » (mon espace : listes, badges, import, admin…) est dans l'en-tête, à côté des réglages

// Pages regroupées sous un même onglet : une barre de sous-onglets en haut de la page
const GROUPS = [
  { label: 'Pour toi', tabs: [['pour-toi', 'Suggestions'], ['amis-ont-aime', 'Mes amis ont aimé'], ['a-voir', 'À voir'], ['prochainement', 'Prochainement']] },
  { label: 'Statistiques', tabs: [['stats', 'Statistiques'], ['recaps', 'Récaps']] },
];
const groupOf = (page) => GROUPS.find((g) => g.tabs.some(([id]) => id === page)) || null;
// « Mes amis ont aimé » demande les fonctions « amis » : sinon l'onglet n'apparaît pas
const visibleTabs = (group) => group.tabs.filter(([id]) => id !== 'amis-ont-aime' || state.social);

// ---------------------------------------------------------------------------
//  Écrans « hors connexion au compte »
// ---------------------------------------------------------------------------
function showLoading(text = 'Chargement…') {
  app.replaceChildren(h('div', { class: 'splash' },
    brand({ big: true }),
    h('p', { class: 'splash__text' }, h('span', { class: 'spinner' }), text)));
}

/** js/config.js n'a pas encore été rempli : on explique quoi faire. */
function showSetup() {
  app.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth__card' },
    brand({ big: true }),
    h('h1', { class: 'auth__title' }, 'Dernière étape : la configuration'),
    h('p', { class: 'auth__sub' }, 'Le site n’est pas encore relié à ta base de données Supabase.'),
    h('ol', { class: 'setup' },
      h('li', {}, 'Ouvre le fichier ', h('code', {}, 'js/config.js'), '.'),
      h('li', {}, 'Colle l’adresse de ton projet Supabase et ta clé ', h('code', {}, 'publishable'), ' (voir le README, étape 3).'),
      h('li', {}, 'Enregistre, puis recharge cette page.')))));
}

/** Les données n'ont pas pu être chargées (SQL pas encore collé, panne réseau…). */
// Compte suspendu par un administrateur (V5) : la base refuse tout
// (« compte_suspendu ») ; on déconnecte et on l'explique sobrement.
let suspendedNotice = null;
async function onSuspended() {
  if (suspendedNotice) return;
  suspendedNotice = { kind: 'error', text: 'Ton compte a été suspendu.' };
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  onSession(null);
}
window.addEventListener('mc:suspendu', onSuspended);

function showLoadError(error) {
  if (/compte_suspendu/.test(error?.message || '')) { onSuspended(); return; }
  const missingTables = /relation .* does not exist|schema cache|PGRST205|42P01|permission denied/i.test(error.message);
  app.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth__card' },
    h('h1', { class: 'auth__title' }, 'Impossible de charger tes données'),
    h('p', { class: 'auth__sub' }, missingTables
      ? 'La base de données ne semble pas prête. As-tu bien collé et exécuté le fichier supabase/schema.sql dans Supabase (README, étape 2) ?'
      : 'Vérifie ta connexion internet puis réessaie.'),
    h('p', { class: 'muted' }, `Détail technique : ${error.message}`),
    h('div', { class: 'auth__links' },
      h('button', { class: 'btn btn--primary', type: 'button', onClick: () => location.reload() }, 'Réessayer'),
      h('button', { class: 'btn', type: 'button', onClick: () => sb.auth.signOut() }, 'Se déconnecter')))));
}

// ---------------------------------------------------------------------------
//  Ossature du site une fois connecté : en-tête, recherche, navigation
// ---------------------------------------------------------------------------
function showShell() {
  const link = (item) => h('a', { class: 'nav__link', href: item.href, dataset: { match: item.match.join(' ') }, 'aria-label': item.label },
    icon(item.icon, 20), item.short ? h('span', {}, h('span', { class: 'nav__long' }, item.label), h('span', { class: 'nav__short' }, item.short)) : h('span', {}, item.label));
  view = h('main', { class: 'view', id: 'view', tabindex: '-1' });
  app.replaceChildren(
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__inner' },
        brand({ href: '#/' }),
        createSearch(),
        h('nav', { class: 'nav nav--top', 'aria-label': 'Navigation principale' }, NAV.map(link)),
        h('button', { class: 'icon-btn topbar__refresh', type: 'button', 'aria-label': 'Actualiser', title: 'Actualiser (Ctrl+R)', onClick: () => refreshNow({ source: 'button' }) }, icon('refresh', 20)),
        notificationBell(),
        h('a', { class: 'icon-btn topbar__settings', href: '#/reglages', 'aria-label': 'Réglages', title: 'Réglages', dataset: { match: 'reglages' } }, icon('gear', 20)),
        h('a', { class: 'icon-btn topbar__settings topbar__account', href: '#/compte', 'aria-label': 'Mon compte', title: 'Mon compte', dataset: { match: 'compte importer listes liste badges admin objectifs' } }, icon('user', 20)))),
    view,
    h('nav', { class: 'nav nav--bottom', 'aria-label': 'Navigation principale' }, NAV.map(link)));
}

// ---------------------------------------------------------------------------
//  Navigation : l'adresse après le « # » indique la page à afficher
//    #/                     → collection        #/a-voir → liste à voir
//    #/pour-toi             → suggestions       #/compte → compte
//    #/stats, #/recaps      → onglet Stats       #/importer → import Netflix / Prime Video
//    #/pour-toi, #/amis-ont-aime, #/a-voir, #/prochainement → onglet Pour toi   #/refus → mes refus   #/amis → amis
//    #/recherche/<texte>    → résultats
//    #/oeuvre/<source>/<id> → fiche d'une œuvre
// ---------------------------------------------------------------------------
let currentHash = null;
function route({ keepScroll = false } = {}) {
  if (!state.user || !view) return;
  const y = window.scrollY;
  if (currentHash !== null) scrollMemory.set(currentHash, y);
  leaveView?.();
  leaveView = null;
  pageChanged(); // la nouvelle page dira elle-même comment elle s'actualise

  const hash = location.hash.startsWith('#/') ? location.hash.slice(2) : '';
  const [path, query = ''] = hash.split('?');
  const parts = path.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  const page = parts[0] || '';
  currentHash = location.hash;

  // page d'un groupe (Pour toi, Statistiques) : sous-onglets + zone de la page
  let root = view;
  const group = groupOf(page);
  if (group) {
    root = h('div', { class: 'subview' });
    view.replaceChildren(
      h('nav', { class: 'segmented subnav', 'aria-label': group.label },
        visibleTabs(group).map(([id, label]) => h('a', { class: 'segmented__btn subnav__link', href: `#/${id}`, 'aria-current': id === page ? 'page' : null }, label))),
      root);
  }

  if (page === 'a-voir') renderWatchlist(root);
  else if (page === 'pour-toi') leaveView = renderForYou(root);
  else if (page === 'amis-ont-aime') leaveView = renderFriendsLoved(root);
  else if (page === 'refus') leaveView = renderDismissed(view);
  else if (page === 'recaps') leaveView = renderRecaps(root, { open: new URLSearchParams(query).get('ouvrir') });
  else if (page === 'reglages') leaveView = renderSettings(view);
  else if (page === 'badges') leaveView = renderBadges(view);
  else if (page === 'prochainement') leaveView = renderUpcoming(root);
  else if (page === 'importer') leaveView = renderImport(view);
  else if (page === 'admin') leaveView = renderAdmin(view);
  else if (page === 'amis') leaveView = renderFriends(view, { query });
  else if (page === 'ami' && parts[1]) {
    // V5 : l'ancienne page d'un ami devient son profil
    if (state.social) { location.replace(`#/profil/${encodeURIComponent(parts[1])}`); return; }
    leaveView = renderFriend(view, parts[1]);
  } else if (page === 'profil' && parts[1] && parts[2] === 'oeuvre' && parts[3] && parts[4]) leaveView = renderFriendWork(view, parts[1], parts[3], parts[4]);
  else if (page === 'profil') leaveView = renderProfile(view, parts[1] || '', query);
  else if (page === 'confidentialite') leaveView = renderPrivacy(view);
  else if (page === 'objectifs') leaveView = renderGoals(view);
  else if (page === 'notifications') leaveView = renderNotifications(view);
  else if (page === 'listes') leaveView = renderLists(view);
  else if (page === 'liste' && parts[1]) leaveView = renderList(view, parts[1]);
  else if (page === 'l' && parts[1]) leaveView = renderPublicList(view, parts[1], { links: true });
  else if (page === 'personne' && parts[1]) leaveView = renderPerson(view, parts[1]);
  else if (page === 'stats') renderStats(root);
  else if (page === 'compte') renderAccount(view);
  else if (page === 'recherche' && parts[1]) leaveView = renderResults(view, parts.slice(1).join('/'));
  else if (page === 'oeuvre' && parts[1] && parts[2]) {
    leaveView = renderItem(view, { source: parts[1], id: parts[2], focusRating: new URLSearchParams(query).has('noter') });
  } else renderCollection(view, { query });

  for (const node of document.querySelectorAll('.nav__link, .topbar__settings')) {
    const active = node.dataset.match.split(' ').includes(page);
    node.classList.toggle('is-active', active);
    if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  }
  // Les listes retrouvent leur position ; une fiche s'ouvre toujours en haut.
  const isList = page !== 'oeuvre' && page !== 'personne' && !(page === 'profil' && parts[2] === 'oeuvre');
  window.scrollTo(0, keepScroll ? y : isList ? scrollMemory.get(location.hash) || 0 : 0);
}

/** Redessine la page affichée sans bouger (actualisation automatique). */
function redrawInPlace() {
  // une fiche ou une page « personne » ne dépend pas de mes données relues : on la laisse
  if (/^#\/(oeuvre|personne)\//.test(location.hash) || /^#\/profil\/[^/]+\/oeuvre\//.test(location.hash)) return;
  route({ keepScroll: true });
}

// ---------------------------------------------------------------------------
//  Connexion / déconnexion
// ---------------------------------------------------------------------------
/** Lien « #/l/<jeton> » ouvert sans être connecté : on affiche la liste publique (lecture seule). */
let signedOut = false;
let publicShown = false;
let leavePublic = null;
function showPublicList() {
  const match = /^#\/l\/([^/?]+)/.exec(location.hash);
  leavePublic?.();
  leavePublic = null;
  publicShown = !!match;
  if (!match) return false;
  leavePublic = renderPublicPage(app, decodeURIComponent(match[1]));
  return true;
}

async function onSession(session) {
  if (session) { signedOut = false; publicShown = false; suspendedNotice = null; leavePublic?.(); leavePublic = null; }
  if (recovering && session) { // lien « mot de passe oublié » : choisir un nouveau mot de passe
    view = null;
    renderAuth(app, { mode: 'reset', onRecovered: () => { recovering = false; toast('Mot de passe modifié'); onSession(session); } });
    return;
  }
  if (!session) {
    stopLive();
    leaveView?.();
    leaveView = null;
    view = null;
    currentHash = null;
    reset();
    signedOut = true;
    if (showPublicList()) return; // lien de liste partagée : lisible sans compte
    const notice = suspendedNotice || (urlAuth.error ? { kind: 'error', text: authMessage(urlAuth.error.replace(/\+/g, ' ')) } : null);
    urlAuth.error = null;
    renderAuth(app, { mode: 'login', notice });
    return;
  }
  rememberEmail(session.user.email); // pour « Email oublié ? » et la prochaine connexion sur cet appareil
  if (state.user?.id === session.user.id && state.loaded) return; // déjà affiché (jeton renouvelé…)
  if (loadingUser === session.user.id) return; // chargement déjà en cours pour ce compte
  loadingUser = session.user.id;
  showLoading('Chargement de ta collection…');
  try {
    await loadAll(session.user);
  } catch (error) {
    showLoadError(error);
    return;
  } finally {
    loadingUser = null;
  }
  applyRemoteTheme(); // le thème enregistré en ligne suit d'un appareil à l'autre
  loadVapidKey().catch(() => {}); // clé publique des notifications (si elle est rangée dans la base)
  // une visite comptée au plus une fois par session (simple compteur du jour)
  try { if (!sessionStorage.getItem('macinetheque:visite')) { sessionStorage.setItem('macinetheque:visite', '1'); trackEvent('visit'); } } catch { /* navigation privée */ }
  if (justSignedIn) { trackEvent('login'); justSignedIn = false; }
  showShell();
  route();
  startLive(redrawInPlace); // actualisation automatique + temps réel
  startPullToRefresh(); // tirer pour actualiser (écrans tactiles)
  refreshStale().catch(() => {}); // fiches pas vérifiées depuis 30 jours : mises à jour en arrière-plan
  startBadges(); // badges : rattrapage silencieux, puis animation à chaque nouveau badge
  // nouveaux amis pour qui je n'ai pas encore choisi ce qu'ils voient : écran plein écran
  setTimeout(() => checkPendingPrivacy(), 1200);
}
// une demande acceptée arrive en temps réel : on propose tout de suite le choix de partage
window.addEventListener('mc:friends', () => setTimeout(() => checkPendingPrivacy(), 400));

// erreurs techniques : gardées anonymement pour le tableau de bord admin
window.addEventListener('error', (event) => logError(event.message));
window.addEventListener('unhandledrejection', (event) => logError(event.reason?.message || event.reason));

function start() {
  // Le site affiché dans la page d'un autre site (piège au clic, « clickjacking ») :
  // GitHub Pages ne permet pas l'en-tête qui l'interdit, on refuse donc ici.
  if (window.top !== window.self) {
    app.replaceChildren(h('main', { class: 'auth' }, h('p', { class: 'auth__sub' }, 'Ouvre MaCinéthèque directement, pas dans une autre page.')));
    return;
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {}); // facultatif : installation + hors-ligne
  }
  if (!isConfigured) { showSetup(); return; }
  showLoading();
  window.addEventListener('hashchange', () => {
    // Les liens reçus par email mettent un jeton après le « # » : ce n'est pas une page.
    if (location.hash && !location.hash.startsWith('#/')) return;
    // hors connexion : seul le passage vers / depuis une liste publique change l'écran
    if (signedOut) { if (publicShown || location.hash.startsWith('#/l/')) onSession(null); return; }
    route();
  });
  // Supabase prévient à chaque changement : session retrouvée au démarrage,
  // connexion, déconnexion, lien de récupération de mot de passe…
  // fin d'une réinitialisation par code : on ouvre le site, connecté
  codeReset.done = () => { toast('Mot de passe modifié'); sb.auth.getSession().then(({ data }) => onSession(data.session)); };
  sb.auth.onAuthStateChange((event, session) => {
    if (codeReset.active) return; // code vérifié, nouveau mot de passe en cours d'enregistrement
    if (event === 'PASSWORD_RECOVERY') recovering = true;
    if (event === 'SIGNED_IN' && !state.user) justSignedIn = true;
    if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
    // setTimeout : on ne doit pas rappeler Supabase directement depuis ce signal
    setTimeout(() => onSession(session), 0);
  });
}

start();
