// ============================================================================
//  Service worker minimal : rend le site installable et permet d'ouvrir
//  l'application même sans réseau (l'interface s'affiche ; les données, elles,
//  ont besoin d'internet).
//
//  Stratégie « réseau d'abord » : on télécharge toujours la dernière version
//  des fichiers du site, et on ne se sert de la copie en cache qu'en cas de
//  coupure. Ainsi, une mise à jour poussée sur GitHub apparaît tout de suite.
//  Les appels aux API (Supabase, TVMaze, iTunes, Wikidata…) ne sont jamais
//  mis en cache ici.
// ============================================================================
const CACHE = 'macinetheque-v38'; // à augmenter à chaque changement d'icône ou de liste de fichiers
const SHELL = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest', 'lib/supabase.js',
  'js/app.js', 'js/config.js', 'js/utils.js', 'js/supabase.js', 'js/store.js', 'js/catalog.js',
  'js/api/tvmaze.js', 'js/api/itunes.js', 'js/api/wikidata.js', 'js/api/translate.js',
  'js/rating.js', 'js/ui/search.js', 'js/ui/stars.js', 'js/ui/cards.js', 'js/ui/charts.js', 'js/ui/logo.js',
  'js/ui/datepicker.js', 'js/ui/confirm.js', 'js/ui/password.js', 'js/ui/captcha.js', 'js/ui/quickrate.js',
  'js/reco/profile.js', 'js/reco/engine.js', 'js/views/foryou.js', 'js/serveur.js', 'js/moteur.js', 'js/verrou.js', 'js/cerveau-ici.js',
  'js/cerveau/index.js', 'js/cerveau/gouts.js', 'js/cerveau/themes.js', 'js/cerveau/rangees.js', 'js/cerveau/stats.js', 'js/cerveau/recherche.js',
  'js/theme.js', 'js/app-icon.js', 'js/preload.js', 'js/stats/core.js', 'js/stats/complete.js', 'js/recap/service.js', 'js/recap/story.js', 'js/recap/share.js',
  'js/views/recaps.js', 'js/views/settings.js', 'js/views/stats-more.js', 'css/stats.css',
  'js/import/parse.js', 'js/import/match.js', 'js/views/import.js',
  'js/views/auth.js', 'js/views/collection.js', 'js/views/watchlist.js', 'js/views/stats.js',
  'js/views/item.js', 'js/views/results.js', 'js/views/account.js',
  'js/views/appearance.js', // V8 : écran « Personnaliser »
  // badges, objectif de l'année, sauvegardes, notifications (V4)
  'css/extras.css', 'js/badges.js', 'js/backup.js', 'js/push.js',
  'js/views/badges.js', 'js/views/data.js', 'js/views/extras-settings.js',
  // Prochainement, À reprendre, personnes, amis, listes, import (ZIP), admin (V4)
  'css/upcoming.css', 'css/resume.css', 'css/person.css', 'css/social.css',
  'js/refresh.js', 'js/api/upcoming.js', 'js/api/people.js', 'js/friends.js', 'js/lists.js', 'js/remember.js', 'js/import/files.js', 'lib/jszip.min.js',
  'js/health.js', // V8 : santé du site (page Admin)
  'js/views/upcoming.js', 'js/views/resume.js', 'js/views/person.js', 'js/views/friends.js', 'js/views/lists.js', 'js/views/admin.js', 'js/views/admin-today.js', 'js/views/admin-bouclier.js', 'js/views/legal.js', 'js/admin-page.js',
  // saisons et numérotations, animes, actualisation automatique (V5)
  'js/numbering.js', 'js/anime.js', 'js/api/jikan.js', 'js/live.js', 'js/ui/pull.js',
  // profil, confidentialité, fil d'activité, objectifs et défis, notifications (V5 social)
  'css/goals.css', 'css/notifications.css', 'js/activity.js', 'js/goals.js', 'js/ui/celebrate.js',
  'js/views/privacy.js', 'js/views/profile.js', 'js/views/goals.js', 'js/views/notify-settings.js', 'js/views/notifications.js',
  // suggestion de notation, bannissement (V5 admin et bonus)
  'css/bonus.css', 'js/views/ratehint.js',
  // V6 : import sans doublon, suggestions v2, « Mes amis ont aimé », « Mes refus »
  'css/reco.css', 'css/v7.css', 'js/identity.js', 'js/reco/friends.js', 'js/ui/reactions.js', 'js/views/friendsloved.js', 'js/views/dismissed.js',
  // V6 mission 2 : police Manrope hébergée sur le site (plus de Google Fonts)
  'css/fonts.css', 'fonts/manrope-latin.woff2', 'fonts/manrope-latin-ext.woff2',
  // V6 mission 3 : TMDB (thèmes, où regarder, écran « Choisis 5 films », abonnements, À propos)
  'js/api/tmdb.js', 'js/media.js', 'js/ui/trailer.js', 'js/views/suggestion.js', 'js/reco/pitch.js', 'js/reco/themes.js', 'js/reco/exclusions.js', 'js/reco/merge.js', 'js/reco/tmdb-source.js', 'js/watch.js', 'js/views/startpick.js', 'js/views/watch-settings.js', 'icons/tmdb-logo.svg',
  // V6 idées bonus : Ce soir, Explorer (week-end, la suite, pépites, rattrapage), carte des goûts, soirée à deux
  'js/reco/bonus.js', 'js/views/explorer.js', 'js/views/tastemap.js', 'js/views/duo.js',
  // après la V6 : copie des données sur l'appareil (ouverture instantanée)
  'js/localdata.js',
  // V7 mission 2 : gestes et transitions « façon iPhone », Réglages > Appli
  'css/gestures.css', 'js/ui/motion.js', 'js/ui/transitions.js', 'js/ui/gestures.js', 'js/ui/fluide.js', 'js/ui/launch.js', 'js/ui/swipe.js', 'js/views/install.js',
  // V7 mission 4 : « Ce soir », listes partagées aux amis, alertes de plateforme, badges à niveaux, hors ligne
  'css/soir.css', 'js/alerts.js', 'js/ui/offline.js', 'js/reco/tonight.js', 'js/views/tonight.js',
  // V7 mission 6 : animations d'ajout, « Affiner mon classement »
  'css/added.css', 'js/ui/added.js', 'js/ranking.js', 'js/views/ranking.js',
  // V8 mission 4 : recommander à un ami, soirée ciné, « avec qui, où », bandeau « au cinéma »
  'css/potes.css', 'js/potes.js', 'js/cinema.js', 'js/ui/sheet.js', 'js/ui/withwhere.js', 'js/views/sharesheet.js', 'js/views/recos.js', 'js/views/movienight.js',
  // V8 mission 5 : rangement (portes, « Aller à »), premier lancement, astuces et page Aide
  'css/guide.css', 'js/pages.js', 'js/ui/doors.js', 'js/ui/pagerows.js', 'js/guide.js', 'js/guidestart.js', 'js/news.js', 'js/discoveries.js', 'js/tips.js', 'js/views/welcome.js', 'js/views/help.js',
  'icons/theme/camera-sobre-192.png', 'icons/theme/camera-sobre-180.png', 'icons/favicon.svg', 'icons/favicon-32.png',
];
// Volontairement absent : lib/pdfjs (lecteur PDF, 1,7 Mo), chargé seulement pour importer
// un PDF ; il est gardé en cache à sa première utilisation (voir « fetch » plus bas).


self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))) /* sans le cache HTTP du navigateur : jamais un vieux fichier mêlé aux nouveaux */).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // On ne s'occupe que des fichiers du site lui-même.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(request, { ignoreSearch: true }))
        || (request.mode === 'navigate' ? caches.match('index.html') : Response.error())),
  );
});

// ---------------------------------------------------------------------------
//  Notifications push : affichage du message reçu, puis ouverture de la bonne page au clic.
//  Le message (JSON chiffré puis déchiffré par le navigateur) contient : title, body, url, tag.
// ---------------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'MaCinéthèque';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: 'icons/theme/camera-sobre-192.png',
    badge: 'icons/theme/camera-sobre-192.png',
    tag: data.tag || undefined, // une notification du même type en remplace une autre
    data: { url: data.url || './' },
  }));
});

/**
 * Ouvre l'écran d'une notification (« #/amis », « #/recaps?ouvrir=… ») :
 * dans la fenêtre du site déjà ouverte (mise au premier plan, puis la page
 * change d'écran sans se recharger), sinon dans une nouvelle fenêtre.
 */
async function openFromNotification(url) {
  const target = new URL(url || './', self.registration.scope).href; // l'adresse est relative au site
  const hash = new URL(target).hash || '#/';
  const page = (href) => href.split('#')[0];
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const mine = windows.filter((w) => w.url.startsWith(self.registration.scope));
  const open = mine.find((w) => w.focused) || mine.find((w) => w.visibilityState === 'visible') || mine[0];
  if (!open) return self.clients.openWindow(target);
  await open.focus().catch(() => {});
  if (page(open.url) === page(target)) {
    // même page : elle change d'écran elle-même (message reçu par js/views/notifications.js) ;
    // navigate() en plus, pour une page qui n'écouterait pas (même adresse : pas de rechargement)
    open.postMessage({ type: 'macinetheque:ouvrir', url: hash });
    if ('navigate' in open && open.url !== target) await open.navigate(target).catch(() => {});
    return open;
  }
  // autre page du site (admin…) : on y charge la bonne adresse, ou une nouvelle fenêtre si impossible
  return ('navigate' in open ? open.navigate(target).catch(() => null) : Promise.resolve(null))
    .then((client) => client || self.clients.openWindow(target));
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openFromNotification(event.notification.data?.url));
});
