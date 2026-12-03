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
const CACHE = 'macinetheque-v7'; // à augmenter à chaque changement d'icône ou de liste de fichiers
const SHELL = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest', 'lib/supabase.js',
  'js/app.js', 'js/config.js', 'js/utils.js', 'js/supabase.js', 'js/store.js', 'js/catalog.js',
  'js/api/tvmaze.js', 'js/api/itunes.js', 'js/api/wikidata.js', 'js/api/translate.js',
  'js/ui/search.js', 'js/ui/stars.js', 'js/ui/cards.js', 'js/ui/charts.js', 'js/ui/logo.js',
  'js/ui/datepicker.js', 'js/ui/confirm.js', 'js/ui/password.js', 'js/ui/quickrate.js',
  'js/reco/profile.js', 'js/reco/engine.js', 'js/views/foryou.js',
  'js/theme.js', 'js/stats/core.js', 'js/stats/complete.js', 'js/recap/service.js', 'js/recap/story.js', 'js/recap/share.js',
  'js/views/recaps.js', 'js/views/settings.js',
  'js/import/parse.js', 'js/import/match.js', 'js/views/import.js',
  'js/views/auth.js', 'js/views/collection.js', 'js/views/watchlist.js', 'js/views/stats.js',
  'js/views/item.js', 'js/views/results.js', 'js/views/account.js',
  // badges, objectif de l'année, sauvegardes, notifications (V4)
  'css/extras.css', 'js/badges.js', 'js/backup.js', 'js/push.js',
  'js/views/badges.js', 'js/views/data.js', 'js/views/extras-settings.js',
  // Prochainement, À reprendre, personnes, amis, listes, import (ZIP), admin (V4)
  'css/upcoming.css', 'css/resume.css', 'css/person.css', 'css/social.css',
  'js/refresh.js', 'js/api/upcoming.js', 'js/api/people.js', 'js/friends.js', 'js/lists.js', 'js/import/files.js', 'lib/jszip.min.js',
  'js/views/upcoming.js', 'js/views/resume.js', 'js/views/person.js', 'js/views/friends.js', 'js/views/lists.js', 'js/views/admin.js',
  // saisons et numérotations, animes, actualisation automatique (V5)
  'js/numbering.js', 'js/anime.js', 'js/api/jikan.js', 'js/live.js', 'js/ui/pull.js',
  'icons/icon-192.png', 'icons/favicon.svg', 'icons/favicon-32.png',
];
// Volontairement absent : lib/pdfjs (lecteur PDF, 1,7 Mo), chargé seulement pour importer
// un PDF ; il est gardé en cache à sa première utilisation (voir « fetch » plus bas).


self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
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
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: data.tag || undefined, // une notification du même type en remplace une autre
    data: { url: data.url || './' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // l'adresse (« #/recaps?ouvrir=… ») est relative au site
  const target = new URL(event.notification.data?.url || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => w.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      if ('navigate' in open && open.url !== target) await open.navigate(target).catch(() => {});
      return;
    }
    await self.clients.openWindow(target);
  })());
});
