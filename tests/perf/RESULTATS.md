# Vitesse et fluidité — résultats avant → après (V6, mission 2)

Mesuré le 10 décembre 2026 avec `tests/perf` (voir le README, « Vitesse et fluidité »). Pile Supabase **locale** et comptes de test uniquement.

**Conditions** : Chromium piloté par Playwright ; deux profils — *iPhone 13* (écran tactile, 4G lente : 150 ms de latence, 1,6 Mbit/s descendant, processeur 4 fois plus lent) et *ordinateur* (20 Mbit/s, 20 ms) ; deux comptes — *vide* (neuf) et *plein* (1 560 œuvres dont 60 séries, 10 946 notes, une série de 1 100 épisodes, 12 amis, 150 notifications) ; site servi en HTTP/2 + gzip avec cache de 10 minutes comme GitHub Pages ; sources de films (TVMaze, iTunes, Wikidata, Wikipédia) **simulées** (mêmes réponses, même latence et même débit simulés) pour que « avant » et « après » soient comparables ; « avant » = le site de la version précédente (commit f8ae655), « après » = cette version. Une mesure à la fois (jamais deux navigateurs en parallèle).

**Lecture** : *prêt* = la page affiche son contenu et plus aucun rond qui tourne n'est visible (la recherche des acteurs, qui continue en arrière-plan sous les chiffres de « Statistiques », n'est pas comptée). *Requêtes* et *données* = ce qui passe vraiment par le réseau (le cache du navigateur n'est pas compté), pendant l'action. 1re ouverture = la page n'a jamais été ouverte depuis le chargement du site ; 2e ouverture = on y revient. « – » = « avant » jamais prêt dans le temps de mesure (réseau saturé par les affiches : plus de 45 s). Les petites différences (± 20 %) entre deux passages sont du bruit de mesure.

## Objectifs et verdict

| Objectif | Résultat |
|---|---|
| Page utilisable en moins de 1,5 s sur mobile | **Atteint** avec un compte vide : connexion 0,7 s, retour sur le site 0,9 s ; toutes ses pages s'ouvrent en moins de 0,5 s, sauf Prochainement (4,1 s) et Recherche (2,7 s) qui attendent des sites extérieurs. **Pas atteint** : page de connexion à froid 2,6 s (299 Ko à télécharger à 1,6 Mbit/s, ordinateur 0,34 s) et compte de 1 560 œuvres : 2,5 s à la connexion et au retour (266 Ko de données). |
| Action en moins de 200 ms | **Atteint** pour la collection (filtrer, trier, chercher, revenir à « Tout » : 10 à 70 ms), noter (3 ms), ouvrir une saison (125 ms), les fiches, Stats (170 ms), Récaps, Réglages, Badges, Administration. **Presque** (1re ouverture, le temps de charger la page si le préchargement n'a pas fini) : Pour toi 0,18 s, Compte 0,22 s, Notifications 0,25 s. **Pas atteint** (deux aller-retours réseau à 150 ms chacun) : Amis 0,4 s, Confidentialité 0,36 s, Mes amis ont aimé 0,37 s, une liste 0,43 s, profil d'un ami 0,43 s. |
| Défilement fluide | 60 images par seconde (17 ms par image), sur ordinateur et iPhone, collection de 10 000 notes. |
| Aucune régression | Toutes les suites de tests rejouées avec le code final (voir le README). |

## Compte plein (1 560 œuvres, 10 946 notes, 12 amis)

| Fonctionnalité (compte plein) | iPhone 4G lent : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |
|---|---|---|---|---|
| Page de connexion, 1re visite (rien en cache) | 4,1 s → 2,6 s (÷1,6) | 884 ms → 342 ms (÷2,6) | 95 → 57 | 483 Ko → 299 Ko |
| Connexion → collection prête (compte plein) | 3,6 s → 2,5 s (÷1,5) | 852 ms → 633 ms (÷1,3) | 51 → 87 | 668 Ko → 714 Ko |
| Retour sur le site (cache valable 10 min) | 4,9 s → 2,5 s (÷2,0) | 957 ms → 359 ms (÷2,7) | 1391 → 33 | 882 Ko → 267 Ko |
| Retour le lendemain (tout à revérifier, 304) | 4,3 s → 2,4 s (÷1,8) | 762 ms → 332 ms (÷2,3) | 34 → 34 | 266 Ko → 267 Ko |
| Ma collection, 1re ouverture | 522 ms → 111 ms (÷4,7) | 84 ms → 33 ms (÷2,5) | 0 → 9 | 0 Ko → 0 Ko |
| Ma collection, 2e ouverture | 367 ms → 91 ms (÷4,0) | 58 ms → 26 ms (÷2,2) | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 1re ouverture | 39 ms → 25 ms (÷1,6) | 9 ms → 7 ms (÷1,3) | 18 → 18 | 0 Ko → 482 Ko |
| À voir, 2e ouverture | 105 ms → 18 ms (÷5,8) | 32 ms → 4 ms (÷8,0) | 182 → 0 | 0 Ko → 0 Ko |
| Pour toi (suggestions), 1re ouverture | 13 ms → 178 ms | 3 ms → 29 ms | 6 → 9 | 0 Ko → 4 Ko |
| Pour toi (suggestions), 2e ouverture | 8 ms → 10 ms | 2 ms → 2 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes amis ont aimé, 1re ouverture | 997 ms → 367 ms (÷2,7) | 6,4 s → 149 ms (÷43) | 1 → 2 | 0 Ko → 2 Ko |
| Mes amis ont aimé, 2e ouverture | 16 ms → 13 ms (÷1,2) | 4 ms → 3 ms (÷1,3) | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 1re ouverture | 36 ms → 27 ms (÷1,3) | 7 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 2e ouverture | 31 ms → 27 ms | 7 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Prochainement, 1re ouverture | – → 7,5 s | 2,8 s → 2,8 s | 35 → 89 | 0 Ko → 864 Ko |
| Prochainement, 2e ouverture | – → 32 ms | 5 ms → 6 ms | 30 → 0 | 0 Ko → 0 Ko |
| Statistiques, 1re ouverture | 178 ms → 172 ms | 54 ms → 33 ms (÷1,6) | 5 → 18 | 3 Ko → 15 Ko |
| Statistiques, 2e ouverture | 124 ms → 111 ms | 26 ms → 24 ms | 5 → 18 | 3 Ko → 15 Ko |
| Récaps, 1re ouverture | 63 ms → 75 ms | 13 ms → 14 ms | 42 → 16 | 38 Ko → 12 Ko |
| Récaps, 2e ouverture | 59 ms → 49 ms (÷1,2) | 26 ms → 11 ms (÷2,4) | 4 → 17 | 3 Ko → 15 Ko |
| Amis (fil d’activité), 1re ouverture | 442 ms → 393 ms | 73 ms → 72 ms | 10 → 5 | 9 Ko → 4 Ko |
| Amis (fil d’activité), 2e ouverture | 400 ms → 390 ms | 101 ms → 70 ms (÷1,4) | 5 → 5 | 4 Ko → 3 Ko |
| Profil d’un ami, 1re ouverture | 442 ms → 428 ms | 88 ms → 83 ms | 2 → 11 | 8 Ko → 249 Ko |
| Profil d’un ami, 2e ouverture | 205 ms → 202 ms | 42 ms → 36 ms | 1 → 1 | 1 Ko → 1 Ko |
| Confidentialité, 1re ouverture | 367 ms → 356 ms | 61 ms → 61 ms | 4 → 4 | 2 Ko → 2 Ko |
| Confidentialité, 2e ouverture | 352 ms → 344 ms | 62 ms → 61 ms | 4 → 4 | 2 Ko → 2 Ko |
| Objectifs, 1re ouverture | 98 ms → 53 ms (÷1,8) | 11 ms → 10 ms | 3 → 3 | 1 Ko → 1 Ko |
| Objectifs, 2e ouverture | 44 ms → 47 ms | 8 ms → 9 ms | 3 → 3 | 1 Ko → 1 Ko |
| Notifications, 1re ouverture | 232 ms → 255 ms | 41 ms → 39 ms | 1 → 1 | 4 Ko → 4 Ko |
| Notifications, 2e ouverture | 240 ms → 222 ms | 40 ms → 43 ms | 1 → 1 | 4 Ko → 4 Ko |
| Mes listes, 1re ouverture | 190 ms → 182 ms | 33 ms → 31 ms | 1 → 3 | 1 Ko → 55 Ko |
| Mes listes, 2e ouverture | 183 ms → 183 ms | 34 ms → 31 ms | 1 → 1 | 1 Ko → 1 Ko |
| Une liste (60 titres), 1re ouverture | 905 ms → 425 ms (÷2,1) | 171 ms → 72 ms (÷2,4) | 6 → 20 | 4 Ko → 378 Ko |
| Une liste (60 titres), 2e ouverture | 889 ms → 380 ms (÷2,3) | 206 ms → 63 ms (÷3,3) | 6 → 6 | 3 Ko → 3 Ko |
| Badges, 1re ouverture | 125 ms → 144 ms | 47 ms → 28 ms (÷1,7) | 0 → 1 | 0 Ko → 0 Ko |
| Badges, 2e ouverture | 135 ms → 111 ms (÷1,2) | 25 ms → 25 ms | 0 → 0 | 0 Ko → 0 Ko |
| Administration, 1re ouverture | 193 ms → 182 ms | 35 ms → 31 ms | 9 → 9 | 2 Ko → 6 Ko |
| Administration, 2e ouverture | 180 ms → 187 ms | 32 ms → 30 ms | 9 → 9 | 2 Ko → 6 Ko |
| Compte, 1re ouverture | 35 ms → 224 ms | 8 ms → 34 ms | 1 → 2 | 0 Ko → 8 Ko |
| Compte, 2e ouverture | 20 ms → 16 ms (÷1,3) | 8 ms → 5 ms (÷1,6) | 1 → 1 | 0 Ko → 0 Ko |
| Réglages, 1re ouverture | 41 ms → 35 ms | 8 ms → 8 ms | 0 → 0 | 0 Ko → 0 Ko |
| Réglages, 2e ouverture | 22 ms → 23 ms | 4 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 1re ouverture | 5 ms → 9 ms | 2 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 2e ouverture | 12 ms → 8 ms (÷1,5) | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Fiche d’un film, 1re ouverture | 47 ms → 39 ms (÷1,2) | 15 ms → 10 ms (÷1,5) | 2 → 6 | 0 Ko → 56 Ko |
| Fiche d’un film, 2e ouverture | 16 ms → 16 ms | 5 ms → 4 ms (÷1,3) | 1 → 0 | 0 Ko → 0 Ko |
| Fiche d’une série (3 saisons), 1re ouverture | 4,7 s → 427 ms (÷11) | 62 ms → 61 ms | 4 → 5 | 39 Ko → 66 Ko |
| Fiche d’une série (3 saisons), 2e ouverture | 39 ms → 24 ms (÷1,6) | 6 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Fiche d’une série de 1 100 épisodes, 1re ouverture | 1,7 s → 1,7 s | 187 ms → 170 ms | 4 → 5 | 278 Ko → 304 Ko |
| Fiche d’une série de 1 100 épisodes, 2e ouverture | 48 ms → 37 ms (÷1,3) | 9 ms → 8 ms | 0 → 0 | 0 Ko → 0 Ko |
| Résultats de recherche « matrix », 1re ouverture | 2,7 s → 2,7 s | 813 ms → 783 ms | 22 → 22 | 435 Ko → 435 Ko |
| Résultats de recherche « matrix », 2e ouverture | 29 ms → 51 ms | 6 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Collection : filtre « Séries » | 216 ms → 26 ms (÷8,3) | 55 ms → 6 ms (÷9,2) | 0 → 5 | 0 Ko → 134 Ko |
| Collection : retour à « Tout » | 732 ms → 19 ms (÷39) | 228 ms → 4 ms (÷57) | 0 → 0 | 0 Ko → 0 Ko |
| Collection : tri par note | 575 ms → 68 ms (÷8,5) | 109 ms → 13 ms (÷8,4) | 0 → 15 | 0 Ko → 0 Ko |
| Collection : taper « Film de test n° 12 » | 93 ms → 9 ms (÷10) | 16 ms → 2 ms (÷8,0) | 0 → 10 | 0 Ko → 0 Ko |
| Collection : défilement sur 3 s (fluidité) | 17 ms → 17 ms | 17 ms → 17 ms | 0 → 0 | 0 Ko → 0 Ko |
| Barre de recherche : taper « matrix » | 346 ms → 341 ms | 311 ms → 311 ms | 1 → 1 | 0 Ko → 0 Ko |
| Fiche film : donner 4 étoiles | 3 ms → 3 ms | 1 ms → 1 ms | 1 → 1 | 1 Ko → 1 Ko |
| Série longue : ouvrir une saison de 52 épisodes | 138 ms → 145 ms | 26 ms → 22 ms | 0 → 0 | 0 Ko → 0 Ko |
| Série longue : ouvrir 5 saisons de plus | 739 ms → 560 ms (÷1,3) | 128 ms → 99 ms (÷1,3) | 0 → 0 | 0 Ko → 0 Ko |
| Série longue : noter un épisode (3 étoiles) | 1 ms → 2 ms | 1 ms → 0 ms | 1 → 1 | 0 Ko → 0 Ko |
| Bouton ⟳ : actualisation complète | 10 ms → 11 ms | 5 ms → 3 ms (÷1,7) | 18 → 27 | 32 Ko → 6 Ko |
| Réglages : changer de thème | 8 ms → 6 ms (÷1,3) | 1 ms → 1 ms | 2 → 0 | 12 Ko → 0 Ko |
| Importer : fichier Netflix de 5 000 lignes | 43 s → 42 s | 26 s → 26 s | 235 → 235 | 150 Ko → 150 Ko |

## Compte vide

| Fonctionnalité (compte vide) | iPhone 4G lent : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |
|---|---|---|---|---|
| Page de connexion, 1re visite (rien en cache) | 4,1 s → 2,6 s (÷1,6) | 882 ms → 344 ms (÷2,6) | 95 → 57 | 483 Ko → 299 Ko |
| Connexion → collection prête (compte vide) | 720 ms → 716 ms | 384 ms → 356 ms | 24 → 26 | 3 Ko → 10 Ko |
| Retour sur le site (cache valable 10 min) | 954 ms → 857 ms | 147 ms → 156 ms | 22 → 22 | 3 Ko → 4 Ko |
| Retour le lendemain (tout à revérifier, 304) | 813 ms → 760 ms | 173 ms → 140 ms (÷1,2) | 22 → 23 | 3 Ko → 4 Ko |
| Ma collection, 1re ouverture | 8 ms → 6 ms (÷1,3) | 1 ms → 1 ms | 0 → 0 | 0 Ko → 0 Ko |
| Ma collection, 2e ouverture | 7 ms → 5 ms (÷1,4) | 2 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 1re ouverture | 8 ms → 10 ms | 2 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 2e ouverture | 6 ms → 10 ms | 2 ms → 1 ms (÷2,0) | 0 → 0 | 0 Ko → 0 Ko |
| Pour toi (suggestions), 1re ouverture | 9 ms → 181 ms | 3 ms → 30 ms | 6 → 7 | 2 Ko → 4 Ko |
| Pour toi (suggestions), 2e ouverture | 8 ms → 13 ms | 1 ms → 2 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes amis ont aimé, 1re ouverture | 200 ms → 364 ms | 67 ms → 76 ms | 1 → 2 | 0 Ko → 2 Ko |
| Mes amis ont aimé, 2e ouverture | 12 ms → 22 ms | 4 ms → 4 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 1re ouverture | 6 ms → 7 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 2e ouverture | 7 ms → 7 ms | 1 ms → 1 ms | 0 → 0 | 0 Ko → 0 Ko |
| Prochainement, 1re ouverture | 4,2 s → 4,1 s | 2,8 s → 2,8 s | 29 → 29 | 9 Ko → 9 Ko |
| Prochainement, 2e ouverture | 20 ms → 21 ms | 4 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Statistiques, 1re ouverture | 7 ms → 8 ms | 1 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Statistiques, 2e ouverture | 7 ms → 7 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Récaps, 1re ouverture | 9 ms → 14 ms | 2 ms → 4 ms | 0 → 0 | 0 Ko → 0 Ko |
| Récaps, 2e ouverture | 6 ms → 9 ms | 2 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Amis (fil d’activité), 1re ouverture | 202 ms → 215 ms | 38 ms → 35 ms | 4 → 4 | 0 Ko → 0 Ko |
| Amis (fil d’activité), 2e ouverture | 200 ms → 195 ms | 38 ms → 32 ms | 4 → 4 | 0 Ko → 0 Ko |
| Confidentialité, 1re ouverture | 201 ms → 201 ms | 34 ms → 32 ms | 3 → 3 | 0 Ko → 0 Ko |
| Confidentialité, 2e ouverture | 189 ms → 193 ms | 36 ms → 31 ms | 3 → 3 | 0 Ko → 0 Ko |
| Objectifs, 1re ouverture | 14 ms → 21 ms | 5 ms → 5 ms | 2 → 2 | 0 Ko → 0 Ko |
| Objectifs, 2e ouverture | 15 ms → 13 ms | 3 ms → 3 ms | 2 → 2 | 0 Ko → 0 Ko |
| Notifications, 1re ouverture | 181 ms → 183 ms | 34 ms → 30 ms | 1 → 1 | 0 Ko → 0 Ko |
| Notifications, 2e ouverture | 181 ms → 177 ms | 31 ms → 31 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes listes, 1re ouverture | 185 ms → 179 ms | 35 ms → 30 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes listes, 2e ouverture | 178 ms → 177 ms | 29 ms → 30 ms | 1 → 1 | 0 Ko → 0 Ko |
| Badges, 1re ouverture | 20 ms → 21 ms | 5 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Badges, 2e ouverture | 13 ms → 11 ms | 3 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Compte, 1re ouverture | 11 ms → 215 ms | 3 ms → 33 ms | 1 → 2 | 0 Ko → 8 Ko |
| Compte, 2e ouverture | 14 ms → 11 ms (÷1,3) | 3 ms → 2 ms (÷1,5) | 1 → 1 | 0 Ko → 0 Ko |
| Réglages, 1re ouverture | 40 ms → 42 ms | 10 ms → 8 ms (÷1,3) | 0 → 0 | 0 Ko → 0 Ko |
| Réglages, 2e ouverture | 73 ms → 21 ms (÷3,5) | 6 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 1re ouverture | 8 ms → 8 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 2e ouverture | 6 ms → 8 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Résultats de recherche « matrix », 1re ouverture | 2,7 s → 2,7 s | 799 ms → 787 ms | 22 → 22 | 435 Ko → 435 Ko |
| Résultats de recherche « matrix », 2e ouverture | 16 ms → 53 ms | 5 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Barre de recherche : taper « matrix » | 354 ms → 339 ms | 314 ms → 310 ms | 1 → 1 | 0 Ko → 0 Ko |

## Ce qui reste lent, et pourquoi

Voir le README, section « Vitesse et fluidité » → « Ce qui reste lent, et pourquoi ».

## Après la V6 : 5 améliorations (10 décembre 2026, soir)

Même banc, compte plein (1 560 œuvres, 10 946 notes, 12 amis). **Les sources de films simulées répondent maintenant comme les vraies** (tailles et délais mesurés sur TVMaze et Wikidata le 10/12/2026 : programme web d'un jour ~38 Ko compressés, prochain épisode ~1 Ko, `updates/shows` ~3 Ko par jour, recherche qui trouve le titre exact ; TVMaze 60 ms, Wikidata 350 ms, iTunes 150 ms ; le JSON compte pour sa taille compressée). Les colonnes « avant » sont donc remesurées sur ce banc avec le code de la PR #10 : les 7,5 s de Prochainement et les 43 s de l'import du tableau précédent venaient de réponses simulées irréalistes (séries entières au lieu d'un épisode, recherches vides qui déclenchaient des nouveaux essais).

| Scénario (compte plein) | iPhone 4G lente : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |
|---|---|---|---|---|
| Retour sur le site (cache 10 min) | 2,9 s → 1,0 s (÷2,9) | 433 ms → 256 ms | 34 → 19 | 266 Ko → 6 Ko |
| Retour le lendemain | 2,6 s → 0,9 s (÷2,8) | 437 ms → 172 ms | 33 → 20 | 265 Ko → 6 Ko |
| Prochainement, 1re ouverture | 9,1 s → 5,7 s | 3,8 s → 1,9 s | 104 → 132 | 584 Ko → 420 Ko |
| Prochainement, 2e ouverture | 721 ms → 598 ms | 108 ms → 84 ms | 0 → 0 | 0 |
| Prochainement, 7 h plus tard | 11,4 s → 2,1 s (÷5,4) | 3,9 s → 0,34 s | 90 → 11 | 548 Ko → 64 Ko |
| Recherche « matrix » (page de résultats) | 1,9 s → 1,8 s (tout affiché : 4,6 s → 2,4 s) | 389 ms → 386 ms (tout affiché : 1,6 s → 0,7 s) | 30 → 18 | 490 Ko → 327 Ko |
| Taper « inception » puis Entrée | 3,5 s → 2,1 s | 1,6 s → 0,7 s | 29 → 16 | 493 Ko → 247 Ko |
| Barre de recherche (suggestions) | 356 ms → 363 ms | 317 ms → 311 ms | 1 → 1 | 1 Ko |
| Import Netflix 5 000 lignes (60 œuvres) | 11,8 s → 6,8 s | 6,6 s → 3,3 s | 102 → 102 | 482 Ko |

*Prêt* : comme plus haut (contenu affiché, plus aucun rond visible) ; pour l'import, toutes les œuvres cherchées. Les mesures sur iPhone varient d'environ ±0,4 s d'une fois à l'autre (Prochainement 2e ouverture : 0,35 à 0,6 s ; 7 h plus tard : 1,4 à 2,1 s). Plus de requêtes pour Prochainement en 1re ouverture : 3 programmes web plus petits (mondial, États-Unis, Royaume-Uni) au lieu d'un gros par jour, demandés 6 à la fois.

**Vérifié avec les vraies sources** (pile locale, compte de test, iPhone 13 en mode clair) : Prochainement avec le vrai TVMaze en 2,5 s (56 programmes, aucune erreur ; premières et prochain épisode des *Simpson* affichés), 7 h plus tard en 0,3 s (une seule requête `updates/shows?since=day`) ; recherche « the office » + Entrée : une seule requête TVMaze (reprise de la barre), 8 affiches demandées sur 9 cartes. Wikidata ne répond pas au navigateur dans notre environnement de test (il répond aux autres outils) : la partie « films » de la recherche n'a pas pu y être vérifiée en vrai.

## Audit après la V8 (23 décembre 2026)

Même banc (iPhone, 4G lente, compte plein), site d'avant la V8 (`cf0219d`) contre site d'après l'audit. Écarts de moins de 0,4 s : bruit de mesure.

| Scénario | Avant la V8 | V8 avant l'audit | Après l'audit |
|---|---|---|---|
| Statistiques, 1re ouverture : prêt / plus rien ne bouge | 0,27 s / 1,12 s | 0,75 s / 1,71 s | 0,37 s / 0,68 s |
| Statistiques, 2e ouverture : plus rien ne bouge / écran bloqué | 1,05 s / 222 ms | 1,48 s / 681 ms | 0,43 s / 163 ms |
| Badges, 1re ouverture : prêt / écran bloqué | 340 ms / 457 ms | | 183 ms / 119 ms |
| Prochainement, 1re ouverture : prêt | 7,5 s | 5,8 s | 5,8 s |
| Mes listes, 1re ouverture : prêt, données | 347 ms, 98 Ko | | 276 ms, 81 Ko |
| Connexion → collection prête | 2,6 s, 737 Ko | 2,9 s, 780 Ko | 2,9 s, 780 Ko |

Classement de « Pour toi » (processeur seul, mêmes données, même résultat) : 390 → 150 ms pour 200 suggestions, 1 836 → 514 ms pour 500.
Le démarrage charge 8 petits fichiers de plus (+14 Ko compressés, une seule fois : ils restent dans le cache du téléphone).
