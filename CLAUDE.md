# MaCinéthèque — règles du projet

Site perso pour noter films et séries. HTML/CSS/JS sans étape de build (GitHub Pages) + Supabase (auth + base).
Le propriétaire est lycéen, pas développeur : explications en **français**, simples, avec des étapes numérotées.

## À chaque réponse
- Quand une réponse touche au site, la **terminer par le lien** : 🔗 **https://paulinmontane.github.io/macinetheque/**

## Sécurité et données
- **Jamais de test sur les vraies données** : toujours un compte de test sur la pile Supabase locale (scratchpad, `stack/up.sh`).
- Row Level Security sur **toutes** les tables : chacun ne voit et ne modifie que ses propres données.
  Seules `translations_cache`, `people`, `item_cast` sont partagées (lecture + ajout, jamais de modification ni de suppression).
- La clé `anon`/publishable peut être dans le front ; **jamais la clé `service_role`**.
- Ne **jamais** appeler `export_all_users` ni envoyer `MOTEUR_CLE` (`js/config.js`), même pour un test : réservé au propriétaire. Code « tous droits réservés » (`LICENSE`), verrou d'adresse `js/verrou.js` + `ALLOWED_HOSTS` dans `js/config.js`.
- La partie serveur (fonction `moteur`, protection de la base) est **privée** : elle n'est jamais écrite dans ce dépôt, ni dans une PR. Où elle est et comment revenir en arrière : note privée du projet (mission 6 de la V8).
- Toute évolution de la base = un fichier `supabase/migration_vN.sql` rejouable, sans perte de données, **et** le même contenu ajouté à `supabase/schema.sql`.

## Code
- Couleurs uniquement via les variables CSS du thème (`js/theme.js`) : aucune couleur écrite en dur.
- Règles communes du temps de visionnage : `js/stats/core.js`. Goûts, classement, statistiques, récaps et recherche TMDB : calculés par le **serveur privé** (fonction Supabase « moteur »), que les pages appellent **toujours** par `js/moteur.js`. Ce code n'est plus dans le dépôt : ne jamais l'y remettre. Sa source et la marche à suivre pour le changer : dossier privé du projet.
- Le site doit rester utilisable quand une migration n'est pas encore collée (`state.v3`, etc.) et quand une source (Wikidata, TVMaze…) est en panne.
- Séries : la numérotation choisie (`items.numbering`, `js/numbering.js`) décide des numéros de saison/épisode des notes ; tout changement passe par `convertRows` + `set_series_numbering`. Animes : `js/anime.js` (affichage) et `js/api/jikan.js` (source `jikan`, 1 requête/s max).
- Ne jamais insérer `null`/`undefined`/`false` dans le DOM (utiliser des tableaux et `...spread`).
- Changer la liste des fichiers ou les icônes → augmenter `CACHE` dans `sw.js` et lister les nouveaux fichiers.
- Nouvelle page ou nouveau réglage → l'ajouter à `js/pages.js` (recherche « Aller à »). Nouvelle version → un bloc en haut de `js/news.js` (« Quoi de neuf »). Astuces : seulement dans `js/tips.js`.
- Code commenté en français.

## Avant de livrer
- Tester dans un vrai navigateur (Playwright) ; donner le résultat de chaque test.
  **Priorité : iPhone 17 Pro** (le téléphone du propriétaire, principal utilisateur) avec le moteur de Safari (WebKit), mode clair **et** sombre.
  Puis les amis : Android (Galaxy S24, Galaxy A55, Pixel 9), petit iPhone (iPhone SE), ordinateur. Page de test : toujours avec la balise `viewport` du site.
- Mettre à jour le README (utilisation, tests) ; commit + push sur `main`, vérifier le déploiement.
