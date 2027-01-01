// ============================================================================
//  MaCinéthèque — point d'entrée : connexion, navigation, affichage des pages.
// ============================================================================
import { h, icon, toast, navTrail } from './utils.js';
import { sb, isConfigured, urlAuth } from './supabase.js';
import { state, loadAll, loadFromDevice, forgetDevice, reset, trackEvent, logError, saveSettings } from './store.js';
import { renderAuth, authMessage, rememberEmail, codeReset } from './views/auth.js';
import { renderCollection } from './views/collection.js';
import { notificationBell } from './views/notifications.js';
import { createSearch } from './ui/search.js';
import { startLive, stopLive, pageChanged, refreshNow } from './live.js';
import { startPullToRefresh } from './ui/pull.js';
import { brand } from './ui/logo.js';
import { revealApp } from './ui/launch.js';
import { offlineBar, reportNetwork } from './ui/offline.js';
import { chauffer } from './moteur.js';
import { hostAllowed, signalerCopie } from './verrou.js';

/** Filigrane du site (V7, anti-copie) : chercher ce code sur GitHub retrouve les copies. © MaCinéthèque, tous droits réservés. */
export const WATERMARK = 'mcth-OSj2flUx';

/** Une page qui se sert du moteur (goûts, suggestions, stats) : il est prêt avant elle, donc elle s'affiche d'un coup. */
const withEngine = (load) => () => Promise.all([load(), chauffer().catch(() => {})]).then(([page]) => page);
// Les autres pages (stats, fiche d'une œuvre, amis, réglages…) sont chargées à la demande, au premier
// passage : le site démarre avec ~40 % du code seulement (voir « pagesLentes » plus bas pour le préchargement).

// V8 (mission 8) : c'est le site qui remet chaque page à sa place (scrollMemory, plus bas), jamais le navigateur.
// Sinon, à chaque « retour », Safari défile d'abord la page QUITTÉE jusqu'à la position de la page d'avant et
// l'affiche ainsi pendant une image : la fiche sautait juste avant de repartir.
try { history.scrollRestoration = 'manual'; } catch { /* rien */ }

const app = document.getElementById('app');
let view = null; // zone centrale où s'affichent les pages
let leaveView = null; // fonction de nettoyage de la page affichée
let recovering = urlAuth.type === 'recovery'; // arrivé par un lien « mot de passe oublié »
let loadingUser = null; // identifiant du compte en cours de chargement
let justSignedIn = false; // connexion à l'instant (compteur « connexions » du jour)
let shownFor = null; // identifiant du compte pour lequel cette page a déjà affiché le site
let early = null; // { id, ready } : affichage depuis la copie de l'appareil lancé avant la réponse de Supabase
const scrollMemory = new Map(); // position de défilement de chaque page
let settling = null; // remise en place en cours : { goal, stop } (voir settleAt)

/**
 * Remet la page à la hauteur `goal`. Une page encore courte (sa liste arrive) ne peut pas y aller tout de suite :
 * on recommence pendant qu'elle grandit, 4 s au plus, et jamais après un geste de la personne.
 */
function settleAt(goal) {
  window.scrollTo(0, goal);
  if (window.scrollY >= goal - 2 || !view) return;
  const gestures = ['touchstart', 'pointerdown', 'wheel', 'keydown'];
  const watcher = new ResizeObserver(() => { window.scrollTo(0, goal); if (window.scrollY >= goal - 2) stop(); });
  const end = setTimeout(stop, 4000);
  function stop() {
    watcher.disconnect();
    clearTimeout(end);
    for (const type of gestures) window.removeEventListener(type, stop);
    settling = null;
  }
  settling = { goal, stop };
  for (const type of gestures) window.addEventListener(type, stop, { passive: true });
  watcher.observe(view);
}

const NAV = [
  { href: '#/', label: 'Collection', icon: 'grid', match: ['', 'collection'] },
  { href: '#/pour-toi', label: 'Pour toi', icon: 'sparkles', match: ['pour-toi', 'ce-soir', 'explorer', 'gouts', 'amis-ont-aime', 'refus', 'a-voir', 'prochainement'] },
  { href: '#/amis', label: 'Amis', icon: 'friends', match: ['amis', 'ami', 'profil'] },
  { href: '#/stats', label: 'Stats', icon: 'chart', match: ['stats', 'recaps'] },
  // V7 : « Moi » réunit les Réglages (tous les paramètres de l'appli, compte compris) et le Profil (ce que
  // mes amis voient de moi), en 2 onglets. Il remplace la roue dentée et le bonhomme de l'en-tête.
  { href: '#/reglages', label: 'Moi', icon: 'user', match: ['reglages', 'aide', 'compte', 'mon-profil', 'confidentialite', 'importer', 'listes', 'liste', 'badges', 'objectifs', 'admin', 'mentions-legales', 'vie-privee', 'conditions', 'classement'] },
];

// Pages regroupées sous un même onglet : une barre de sous-onglets en haut de la page
const GROUPS = [
  { label: 'Pour toi', tabs: [['pour-toi', 'Suggestions'], ['ce-soir', 'Ce soir'], ['explorer', 'Explorer'], ['amis-ont-aime', 'Mes amis ont aimé'], ['a-voir', 'À voir'], ['prochainement', 'Prochainement']] },
  { label: 'Statistiques', tabs: [['stats', 'Statistiques'], ['recaps', 'Récaps']] },
  // « compte » et « confidentialite » (anciennes adresses) ouvrent l'onglet correspondant, à la bonne section
  { label: 'Moi', tabs: [['reglages', 'Réglages'], ['profil', 'Profil'], ['aide', 'Aide']], alias: { compte: 'reglages', confidentialite: 'profil' } },
];
// V7 : pages de « Mon profil » (#/profil/<id>) — un identifiant d'utilisateur, lui, est un long code
const PROFILE_PAGES = ['favoris', 'partage', 'ami-par-ami', 'visibilite', 'fin-annee', 'bloques'];
/** Onglet de la barre du bas auquel appartient une adresse (« #/… ») : son lien, ou null. */
function tabOfHash(hash) {
  const page = String(hash || '').replace(/^#\/?/, '').split(/[/?]/)[0] || '';
  return NAV.find((item) => item.match.includes(page))?.href || null;
}
const groupOf = (page) => GROUPS.find((g) => g.tabs.some(([id]) => id === page) || g.alias?.[page]) || null;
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
      h('button', { class: 'btn', type: 'button', onClick: () => sb.auth.signOut({ scope: 'local' }) }, 'Se déconnecter')))));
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
        notificationBell())),
    offlineBar({ onRetry: () => refreshNow({ source: 'button' }) }), // « Hors ligne · Réessayer » (V7)
    view,
    h('nav', { class: 'nav nav--bottom', 'aria-label': 'Navigation principale' }, NAV.map(link)));
  transitions?.initTransitions({ view, tabOf: tabOfHash }); // (déjà chargées : nouvelle zone de pages après une reconnexion)
}

// V7 : transitions entre les pages (pages qui glissent, fiche qui s'agrandit, geste retour) et gestes
// (appui long, cartes à glisser, panneaux à tirer, onglet touché deux fois…) : ~56 Ko, chargés juste
// après le premier affichage pour ne pas retarder le démarrage. Avant leur arrivée (une fraction de
// seconde), une page change simplement sans animation. S'ils ne se chargent pas, le site marche quand même.
let transitions = null; // js/ui/transitions.js, une fois chargé
let motionLoading = null;
function startMotion() {
  motionLoading ||= Promise.all([import('./ui/transitions.js'), import('./ui/gestures.js'), import('./ui/fluide.js')]).then(([moduleT, moduleG, moduleF]) => {
    transitions = moduleT;
    // la page déjà affichée devient le point de départ de la prochaine transition
    if (view) moduleT.initTransitions({ view, tabOf: tabOfHash, shown: location.hash.startsWith('#/') ? location.hash : '#/' });
    moduleG.startGestures();
    moduleF.startFluide(); // V8 (mission 8) : après un appui, les blocs glissent au lieu de sauter
  }).catch((error) => {
    motionLoading = null; // (réessayé au prochain affichage)
    logError(`Gestes et transitions : ${error?.message || error}`);
  });
  return motionLoading;
}

// ---------------------------------------------------------------------------
//  Navigation : l'adresse après le « # » indique la page à afficher
//    #/                     → collection        #/a-voir → liste à voir
//    #/pour-toi             → suggestions       #/compte → compte
//    #/stats, #/recaps      → onglet Stats       #/importer → import Netflix / Prime Video
//    #/pour-toi, #/explorer, #/amis-ont-aime, #/a-voir, #/prochainement → onglet Pour toi   #/refus → idées écartées   #/amis → amis
//    #/gouts                → mes goûts (V6 bonus)
//    #/aide                 → découvertes, nouveautés, astuces (V8)
//    #/recherche/<texte>    → résultats
//    #/oeuvre/<source>/<id> → fiche d'une œuvre
// ---------------------------------------------------------------------------
let shownHash = null; // page réellement affichée (une page encore en chargement n'a pas de position à retenir)
const readyModules = new Map(); // page → son fichier déjà chargé : redessin immédiat, sans écran vide d'un instant
let routeToken = 0; // numéro de la navigation en cours (une page chargée en retard ne s'affiche pas si on a déjà changé de page)
function route({ keepScroll = false } = {}) {
  if (!state.user || !view) return;
  const token = ++routeToken;
  // page d'avant / page actuelle (liens « retour » des pages secondaires, js/ui/cards.js backLink)
  const shownNow = location.hash.startsWith('#/') ? location.hash : '#/';
  if (shownNow !== navTrail.current) { navTrail.prev = navTrail.current; navTrail.current = shownNow; }
  const y = settling ? settling.goal : window.scrollY;
  settling?.stop();
  if (shownHash !== null) scrollMemory.set(shownHash, y);
  shownHash = null;
  const returning = typeof history.state?.mcIdx === 'number'; // entrée d'historique déjà vue (numérotée par transitions.js) : on y revient
  // la page quittée range d'abord ses affaires (le profil d'un ami y note sa position de défilement)…
  leaveView?.();
  leaveView = null;
  // … puis, V7 : elle est mise de côté (calque) pour la transition vers la nouvelle (js/ui/transitions.js)
  const plan = transitions ? transitions.beforeRoute(shownNow, { redraw: keepScroll }) : null;
  pageChanged(); // la nouvelle page dira elle-même comment elle s'actualise

  const hash = location.hash.startsWith('#/') ? location.hash.slice(2) : '';
  const [path, query = ''] = hash.split('?');
  const parts = path.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  const page = parts[0] || '';

  // Mon profil (#/profil, #/confidentialite) est dans « Moi » ; le profil d'un ami (#/profil/<id>) et
  // l'aperçu « comme un ami » (?apercu=) restent des pages à part, avec leur lien « retour »
  const myProfile = (page === 'profil' && (!parts[1] || parts[1] === 'moi' || parts[1] === state.user?.id || PROFILE_PAGES.includes(parts[1])) && !/(^|&)apercu=/.test(query)) || page === 'confidentialite';
  // V7 : page d'une catégorie de Réglages (#/reglages/<id>, #/compte, ?section=) ou du Profil (#/profil/<id>) :
  // pas de sous-onglets, mais un lien retour (comme sur l'iPhone)
  const settingsSection = page === 'compte' ? 'compte' : page === 'reglages' ? (parts[1] || new URLSearchParams(query).get('section')) : null;
  const profileSection = page === 'confidentialite' ? 'partage' : myProfile && PROFILE_PAGES.includes(parts[1]) ? parts[1] : null;
  const helpSection = page === 'aide' && parts[1] ? parts[1] : null; // V8 : page de l'Aide (Nouveautés, Astuces)
  const navKey = myProfile ? 'mon-profil' : page;
  // V7 : l'onglet touché s'allume tout de suite (comme sur l'iPhone), sans attendre que sa page soit chargée
  for (const node of document.querySelectorAll('.nav__link')) {
    const active = node.dataset.match.split(' ').includes(navKey);
    node.classList.toggle('is-active', active);
    if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  }

  // page d'un groupe (Pour toi, Statistiques, Moi) : sous-onglets + zone de la page
  let root = view;
  const group = (page === 'profil' && !myProfile) || settingsSection || profileSection || helpSection ? null : groupOf(page);
  if (group) {
    const current = group.alias?.[page] || page;
    root = h('div', { class: 'subview' });
    view.replaceChildren(
      h('nav', { class: `segmented subnav${group.label === 'Moi' ? ' subnav--two' : group.label === 'Pour toi' ? ' subnav--six' : ''}`, 'aria-label': group.label },
        visibleTabs(group).map(([id, label]) => h('a', { class: 'segmented__btn subnav__link', href: `#/${id}`, 'aria-current': id === current ? 'page' : null }, label))),
      root);
  }

  // Chaque page : { load } = son fichier (chargé au premier passage, ensuite instantané), { run } = comment la dessiner.
  // run renvoie (ou pas) la fonction qui nettoie la page quand on la quitte.
  const lazy = (load, run) => ({ load, run });
  let target;
  if (page === 'a-voir') target = lazy(() => import('./views/watchlist.js'), (m) => m.renderWatchlist(root));
  else if (page === 'pour-toi') target = lazy(withEngine(() => import('./views/foryou.js')), (m) => m.renderForYou(root));
  else if (page === 'ce-soir') target = lazy(withEngine(() => import('./views/tonight.js')), (m) => m.renderTonight(root, { query }));
  else if (page === 'explorer') target = lazy(withEngine(() => import('./views/explorer.js')), (m) => m.renderExplorer(root));
  else if (page === 'gouts') target = lazy(withEngine(() => import('./views/tastemap.js')), (m) => m.renderTasteMap(view));
  else if (page === 'amis-ont-aime') target = lazy(() => import('./views/friendsloved.js'), (m) => m.renderFriendsLoved(root));
  else if (page === 'refus') target = lazy(() => import('./views/dismissed.js'), (m) => m.renderDismissed(view));
  else if (page === 'recaps') target = lazy(withEngine(() => import('./views/recaps.js')), (m) => m.renderRecaps(root, { open: new URLSearchParams(query).get('ouvrir') }));
  else if (page === 'reglages' || page === 'compte') target = lazy(() => import('./views/settings.js'), (m) => m.renderSettings(root, { section: settingsSection }));
  else if (page === 'aide') target = lazy(() => import('./views/help.js'), (m) => m.renderHelp(root, { section: helpSection }));
  else if (page === 'badges') target = lazy(() => import('./views/badges.js'), (m) => m.renderBadges(view));
  else if (page === 'prochainement') target = lazy(withEngine(() => import('./views/upcoming.js')), (m) => m.renderUpcoming(root));
  else if (page === 'importer') target = lazy(() => import('./views/import.js'), (m) => m.renderImport(view));
  else if (page === 'admin') target = lazy(() => import('./views/admin.js'), (m) => m.renderAdmin(view));
  else if (page === 'mentions-legales' || page === 'vie-privee' || page === 'conditions') target = lazy(() => import('./views/legal.js'), (m) => m.renderLegal(view, page)); // V7 : pages juridiques
  else if (page === 'amis') target = lazy(() => import('./views/friends.js'), (m) => m.renderFriends(view, { query }));
  else if (page === 'ami' && parts[1]) {
    // V5 : l'ancienne page d'un ami devient son profil
    if (state.social) { location.replace(`#/profil/${encodeURIComponent(parts[1])}`); return; }
    target = lazy(() => import('./views/friends.js'), (m) => m.renderFriend(view, parts[1]));
  } else if (page === 'profil' && parts[1] && parts[2] === 'oeuvre' && parts[3] && parts[4]) target = lazy(() => import('./views/profile.js'), (m) => m.renderFriendWork(view, parts[1], parts[3], parts[4]));
  else if (myProfile) target = lazy(() => import('./views/profile.js'), (m) => m.renderMyProfile(root, { section: profileSection }));
  else if (page === 'profil') target = lazy(() => import('./views/profile.js'), (m) => m.renderProfile(view, parts[1] || '', query));
  else if (page === 'objectifs') target = lazy(() => import('./views/goals.js'), (m) => m.renderGoals(view));
  else if (page === 'notifications') target = lazy(() => import('./views/notifications.js'), (m) => m.renderNotifications(view));
  else if (page === 'classement') target = lazy(() => import('./views/ranking.js'), (m) => m.renderRanking(view)); // V7 (mission 6) : « Affiner mon classement »
  else if (page === 'listes') target = lazy(() => import('./views/lists.js'), (m) => m.renderLists(view));
  else if (page === 'liste' && parts[1]) target = lazy(() => import('./views/lists.js'), (m) => m.renderList(view, parts[1]));
  else if (page === 'l' && parts[1]) target = lazy(() => import('./views/lists.js'), (m) => m.renderPublicList(view, parts[1], { links: true }));
  else if (page === 'personne' && parts[1]) target = lazy(() => import('./views/person.js'), (m) => m.renderPerson(view, parts[1]));
  else if (page === 'stats') target = lazy(withEngine(() => import('./views/stats.js')), (m) => { m.renderStats(root); }); // (son nettoyage n'est volontairement pas utilisé : la préparation des données continue en arrière-plan)
  else if (page === 'recherche' && parts[1]) target = lazy(() => import('./views/results.js'), (m) => m.renderResults(view, parts.slice(1).join('/')));
  else if (page === 'oeuvre' && parts[1] && parts[2]) {
    target = lazy(() => import('./views/item.js'), (m) => m.renderItem(view, { source: parts[1], id: parts[2], focusRating: new URLSearchParams(query).has('noter'), reco: new URLSearchParams(query).get('reco') }));
  } else target = { load: null, run: () => renderCollection(view, { query }) };

  // Les listes retrouvent leur position ; une fiche s'ouvre toujours en haut, sauf quand on y revient (bouton ou geste « retour »).
  const isList = page !== 'oeuvre' && page !== 'personne' && !(page === 'profil' && parts[2] === 'oeuvre');
  const here = location.hash;
  const finish = () => {
    settleAt(keepScroll ? y : isList || returning ? scrollMemory.get(here) || 0 : 0);
    shownHash = here;
    transitions?.afterRoute(plan); // nouvelle page dessinée et à sa place : la transition peut jouer
    window.dispatchEvent(new CustomEvent('mc:page', { detail: { redraw: keepScroll } })); // astuces (V8, js/tips.js)
  };
  const mount = (module) => {
    if (token !== routeToken) return; // on est déjà passé à une autre page
    const out = target.run(module);
    if (typeof out === 'function') leaveView = out;
    finish();
  };
  if (!target.load) { mount(null); return; }
  if (readyModules.has(page)) { mount(readyModules.get(page)); return; } // déjà chargée : dessin dans le même instant
  // page déjà chargée : dessin immédiat (au tout prochain instant) ; sinon un petit « Chargement… » si ça traîne
  let mounted = false;
  const waiting = setTimeout(() => {
    if (token === routeToken && !mounted) root.replaceChildren(h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Chargement…'));
  }, 250);
  target.load().then((module) => { mounted = true; clearTimeout(waiting); readyModules.set(page, module); mount(module); }).catch((error) => {
    clearTimeout(waiting);
    if (token !== routeToken) return;
    logError(`Chargement de la page : ${error?.message || error}`);
    root.replaceChildren(h('div', { class: 'empty' }, h('h2', { class: 'empty__title' }, 'Cette page n’a pas pu se charger'),
      h('p', { class: 'empty__text' }, 'Vérifie ta connexion internet puis réessaie.'),
      // (rechargement complet : Safari garde en mémoire un fichier de page qui a échoué, un simple nouvel essai échouerait encore)
      h('button', { class: 'btn btn--primary', type: 'button', onClick: () => location.reload() }, 'Réessayer')));
  });
}

/** Redessine la page affichée sans bouger (actualisation automatique). */
function redrawInPlace({ evenItem = false } = {}) {
  // une fiche ou une page « personne » ne dépend pas de mes données relues : on la laisse, sauf juste après
  // l'ouverture du site avec la copie de l'appareil (evenItem : elle a pu être dessinée avec des notes d'avant)
  if (!evenItem && (/^#\/(oeuvre|personne)\//.test(location.hash) || /^#\/profil\/[^/]+\/oeuvre\//.test(location.hash))) return;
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
  const wanted = match[0];
  import('./views/lists.js').then((m) => {
    if (!signedOut || !publicShown || !location.hash.startsWith(wanted)) return; // on est parti ailleurs entre-temps
    leavePublic = m.renderPublicPage(app, decodeURIComponent(match[1]));
  }).catch(() => renderAuth(app, { mode: 'login', notice: { kind: 'error', text: 'Cette liste n’a pas pu se charger. Vérifie ta connexion puis réessaie.' } }));
  return true;
}

async function onSession(session, event = null) {
  if (session) { signedOut = false; publicShown = false; suspendedNotice = null; leavePublic?.(); leavePublic = null; }
  if (recovering && session) { // lien « mot de passe oublié » : choisir un nouveau mot de passe
    view = null;
    renderAuth(app, { mode: 'reset', onRecovered: () => { recovering = false; toast('Mot de passe modifié'); onSession(session); } });
    return;
  }
  if (!session) {
    window.dispatchEvent(new CustomEvent('mc:deconnecte')); // la visite de départ ne reste pas sur l'écran de connexion
    early = null;
    stopLive();
    leaveView?.();
    leaveView = null;
    view = null;
    shownHash = null;
    reset();
    // vraie déconnexion (bouton, compte supprimé, session révoquée) : la copie des données de cet appareil est effacée
    // (sans réseau, Supabase peut aussi répondre « pas de session » : la copie reste alors pour la prochaine fois)
    if (event === 'SIGNED_OUT') forgetDevice();
    signedOut = true;
    if (showPublicList()) return; // lien de liste partagée : lisible sans compte
    const notice = suspendedNotice || (urlAuth.error ? { kind: 'error', text: authMessage(urlAuth.error.replace(/\+/g, ' ')) } : null);
    urlAuth.error = null;
    renderAuth(app, { mode: 'login', notice });
    return;
  }
  rememberEmail(session.user.email); // pour « Email oublié ? » et la prochaine connexion sur cet appareil
  // Un AUTRE compte que celui déjà affiché dans cette page (téléphone partagé, autre onglet) : on repart d'une page
  // neuve, pour que rien de gardé en mémoire (amis, badges, tuto…) ne passe d'un compte à l'autre.
  // (seulement si la session est bien enregistrée sur l'appareil : sinon la recharger la perdrait)
  if (shownFor && shownFor !== session.user.id && storedUser()?.id === session.user.id) { showLoading(); location.reload(); return; }
  // ouverture instantanée lancée au démarrage (start) : on attend qu'elle ait fini, puis on vérifie la copie
  // (Supabase peut prévenir deux fois de suite au démarrage : les deux attendent le même affichage, une seule vérification)
  if (early && early.id === session.user.id) {
    const pending = early;
    const shown = await pending.ready;
    if (shown && state.user?.id === session.user.id) {
      state.user = session.user; // (session vérifiée par Supabase, jeton à jour)
      if (!pending.verified) { pending.verified = true; verifyDeviceCopy(); }
      return;
    }
    if (early === pending) early = null;
  }
  if (state.user && state.user.id !== session.user.id) { stopLive(); leaveView?.(); leaveView = null; reset(); } // (autre compte)
  if (state.user?.id === session.user.id && state.loaded) { state.user = session.user; return; } // déjà affiché (jeton renouvelé…)
  if (loadingUser === session.user.id) return; // chargement déjà en cours pour ce compte
  loadingUser = session.user.id;
  showLoading('Chargement de ta collection…');
  let fromDevice = false;
  try {
    // copie gardée sur cet appareil : affichage immédiat, vérification juste après ; sinon lecture en ligne
    fromDevice = await loadFromDevice(session.user);
    if (!fromDevice) await loadAll(session.user);
  } catch (error) {
    showLoadError(error);
    return;
  } finally {
    loadingUser = null;
  }
  if (signedOut || state.user?.id !== session.user.id) return; // déconnecté pendant le chargement
  showApp();
  if (fromDevice) verifyDeviceCopy();
}

/** Le site, une fois les données en mémoire (lues en ligne, ou copie de l'appareil à vérifier). */
function showApp() {
  // Premier affichage d'abord : le reste se charge ensuite, sans retarder la collection
  applyRemoteTheme(); // le thème enregistré en ligne suit d'un appareil à l'autre
  import('./push.js').then((m) => m.loadVapidKey()).catch(() => {}); // clé publique des notifications (si elle est rangée dans la base)
  // une visite comptée au plus une fois par session (simple compteur du jour)
  try { if (!sessionStorage.getItem('macinetheque:visite')) { sessionStorage.setItem('macinetheque:visite', '1'); trackEvent('visit'); } } catch { /* navigation privée */ }
  if (justSignedIn) { trackEvent('login'); justSignedIn = false; }
  shownFor = state.user.id;
  const splash = app.querySelector('.splash'); // écran de démarrage (logo) : il s'effacera en douceur
  showShell();
  route();
  revealApp(splash);
  requestAnimationFrame(() => setTimeout(startMotion, 0)); // gestes et transitions : juste après la première image
  startLive(redrawInPlace); // actualisation automatique + temps réel
  startPullToRefresh(); // tirer pour actualiser (écrans tactiles)
  if (!state.fromDevice) startBackground(); // (copie de l'appareil : après sa vérification)
  // nouveaux amis pour qui je n'ai pas encore choisi ce qu'ils voient : écran plein écran
  setTimeout(() => checkPendingPrivacy(), 1200);
  prefetchPages();
}

/** Travaux en arrière-plan qui écrivent dans la base : seulement sur des données vérifiées. */
let backgroundStarted = false;
function startBackground() {
  if (backgroundStarted) return;
  backgroundStarted = true;
  reportNetwork(true); // données vérifiées : les notes données hors ligne partent maintenant
  import('./refresh.js').then((m) => m.refreshStale()).catch(() => {}); // fiches pas vérifiées depuis 30 jours : mises à jour en arrière-plan
  import('./views/badges.js').then((m) => m.startBadges()).catch(() => {}); // badges : rattrapage silencieux, puis animation à chaque nouveau badge
  import('./alerts.js').then((m) => m.startPlatformAlerts()).catch(() => {}); // alertes de plateforme : une vérification par jour (V7)
  import('./push.js').then((m) => m.syncTimeZone()).catch(() => {}); // fuseau du téléphone, pour « rien la nuit » (V8)
  startGuideSoon(); // premier lancement, « Quoi de neuf » et astuces (V8)
}

/**
 * Tuto (V8, mission 5) : jamais décidé sur la copie de l'appareil (elle peut dater), seulement sur des
 * données vérifiées. S'il ne se charge pas, le site marche sans.
 */
function startGuideSoon() {
  const uid = state.user?.id;
  import('./guidestart.js').then((m) => { if (state.user?.id === uid) return m.startGuide(); return null; }).catch((error) => logError(`Guide : ${error?.message || error}`));
}

/**
 * La copie de l'appareil est affichée : on la compare tout de suite à Supabase (seules les différences
 * sont téléchargées), puis la page se redessine si quelque chose a changé ailleurs (autre appareil).
 * Sans réseau : on le dit, et on réessaie un peu plus tard.
 */
function verifyDeviceCopy(attempt = 0) {
  const uid = state.user?.id;
  refreshNow({ source: 'boot' }).then((result) => {
    if (state.user?.id !== uid) return;
    if (result?.ok) { reportNetwork(true); applyRemoteTheme(); startBackground(); return; }
    if (result?.offline) reportNetwork(false); // le bandeau « Hors ligne · Réessayer » le dit (pas de message en plus)
    else if (attempt === 0 && !result?.suspended) toast(result?.offline ? 'Hors connexion : tes données de ta dernière visite' : 'Vérification de tes données impossible pour le moment', 'error');
    if (attempt < 3 && state.fromDevice && !signedOut) setTimeout(() => { if (state.user?.id === uid && state.fromDevice) verifyDeviceCopy(attempt + 1); }, 15000);
  });
}

/** Compte enregistré sur cet appareil par Supabase (lu directement, sans attendre sa vérification), ou null. */
function storedUser() {
  try {
    const raw = localStorage.getItem(sb.auth.storageKey);
    const session = raw ? JSON.parse(raw) : null;
    return session?.user?.id && session.refresh_token ? session.user : null;
  } catch { return null; }
}

/** Ouverture instantanée : la copie de l'appareil s'affiche avant même la réponse de Supabase. */
async function bootFromDevice(user) {
  const shown = await loadFromDevice(user).catch(() => false);
  if (!shown || signedOut || state.user?.id !== user.id) return false;
  showApp();
  return true;
}
// une demande acceptée arrive en temps réel : on propose tout de suite le choix de partage
/**
 * À la connexion : le thème enregistré en ligne l'emporte (pour retrouver le
 * même sur tous les appareils). Sans thème en ligne, on garde celui de cet appareil.
 */
function applyRemoteTheme() {
  // choisie ici pendant une coupure : plus récente que celle du compte, on l'envoie maintenant (js/views/appearance.js)
  let waiting = null;
  try { waiting = JSON.parse(localStorage.getItem(window.MCTheme.WAITING_KEY)); } catch { /* rien en attente */ }
  if (waiting?.theme && waiting.user === state.user?.id && state.v3) {
    window.MCTheme.set(window.MCTheme.normalize(waiting.theme));
    saveSettings(waiting.theme).then(() => localStorage.removeItem(window.MCTheme.WAITING_KEY)).catch(() => {}); // (raté : à la prochaine ouverture)
    return;
  }
  const remote = state.settings?.theme;
  if (remote && remote.preset) {
    const current = window.MCTheme.get();
    const next = window.MCTheme.normalize(remote);
    if (JSON.stringify(current) !== JSON.stringify(next)) window.MCTheme.set(next);
  }
}

/** Écran « Qu'est-ce que mon ami va voir ? » (chargé seulement quand il y a un nouvel ami). */
function checkPendingPrivacy() {
  if (document.querySelector('.visit')) return; // premier lancement (V8) d'abord : revu à sa fermeture
  import('./views/privacy.js').then((m) => m.checkPendingPrivacy()).catch(() => {});
}
window.addEventListener('mc:visite-finie', () => setTimeout(() => checkPendingPrivacy(), 900));
window.addEventListener('mc:friends', () => setTimeout(() => checkPendingPrivacy(), 400));

/**
 * Toutes les autres pages, préchargées en arrière-plan une fois la collection affichée (sans jamais gêner :
 * priorité basse, pas en mode « économie de données » ni en connexion très lente). La liste vient de index.html
 * (générée et vérifiée par tests/unit/modulepreload.test.mjs). Résultat : la première ouverture d'un onglet est
 * instantanée, au lieu d'attendre le téléchargement de la page (jusqu'à 0,5 s sur un téléphone en 4G lent).
 */
function prefetchPages() {
  const slow = navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType || '');
  if (slow) return;
  let files = [];
  try { files = JSON.parse(document.getElementById('pages-plus-tard')?.textContent || '[]'); } catch { files = []; }
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 400));
  setTimeout(() => idle(() => {
    for (const href of files) {
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.href = href;
      link.setAttribute('fetchpriority', 'low');
      document.head.append(link);
    }
  }, { timeout: 4000 }), 2500);
}

// erreurs techniques : gardées anonymement pour le tableau de bord admin
window.addEventListener('error', (event) => logError(event.message));
window.addEventListener('unhandledrejection', (event) => logError(event.reason?.message || event.reason));

function start() {
  // V7 (anti-copie) : le site ne s'ouvre que sur son adresse (js/config.js, ALLOWED_HOSTS) et sur
  // l'ordinateur de test. Une copie hébergée ailleurs affiche un message au lieu de fonctionner.
  if (!hostAllowed(location.hostname)) {
    signalerCopie();
    app.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'auth__card' },
      h('h1', { class: 'auth__title' }, 'Copie non autorisée'),
      h('p', { class: 'auth__sub' }, 'Ce site est une copie de MaCinéthèque, faite sans autorisation. Le code et le design sont protégés : tous droits réservés.'))));
    return;
  }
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
  // Ouverture instantanée : une session est enregistrée sur cet appareil → sa copie des données s'affiche
  // tout de suite (js/localdata.js), pendant que Supabase vérifie la session (onSession prend ensuite le relais).
  // Jamais en arrivant par un lien reçu par email (jeton après le « # ») ni pour un mot de passe oublié.
  const fromEmailLink = !!location.hash && !location.hash.startsWith('#/');
  if (!recovering && !fromEmailLink) {
    const stored = storedUser();
    if (stored) early = { id: stored.id, ready: bootFromDevice(stored) };
  }
  if (urlAuth.otherAccount) toast('Ce lien est pour un autre compte. Déconnecte-toi d’abord pour l’ouvrir.', 'error');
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
    setTimeout(() => onSession(session, event), 0);
  });
}

start();
