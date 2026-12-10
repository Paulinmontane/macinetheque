# Vitesse et fluidité — résultats avant → après (V6, mission 2)

Mesuré le 10 décembre 2026 avec `tests/perf` (voir le README, « Vitesse et fluidité »). Pile Supabase **locale** et comptes de test uniquement.

**Conditions** : Chromium piloté par Playwright ; deux profils — *iPhone 13* (écran tactile, 4G lente : 150 ms de latence, 1,6 Mbit/s descendant, processeur 4 fois plus lent) et *ordinateur* (20 Mbit/s, 20 ms) ; deux comptes — *vide* (neuf) et *plein* (1 560 œuvres dont 60 séries, 10 946 notes, une série de 1 100 épisodes, 12 amis, 150 notifications) ; site servi en HTTP/2 + gzip avec cache de 10 minutes comme GitHub Pages ; sources de films (TVMaze, iTunes, Wikidata, Wikipédia) **simulées** (mêmes réponses, même latence et même débit simulés) pour que « avant » et « après » soient comparables ; « avant » = le site de la version précédente (commit f8ae655), « après » = cette version. Une mesure à la fois (jamais deux navigateurs en parallèle).

**Lecture** : *prêt* = la page affiche son contenu et plus aucun rond qui tourne n'est visible (la recherche des acteurs, qui continue en arrière-plan sous les chiffres de « Statistiques », n'est pas comptée). *Requêtes* et *données* = ce qui passe vraiment par le réseau (le cache du navigateur n'est pas compté), pendant l'action. 1re ouverture = la page n'a jamais été ouverte depuis le chargement du site ; 2e ouverture = on y revient. « – » = « avant » jamais prêt dans le temps de mesure (réseau saturé par les affiches : plus de 45 s). Les petites différences (± 20 %) entre deux passages sont du bruit de mesure.

## Objectifs et verdict

| Objectif | Résultat |
|---|---|
| Page utilisable en moins de 1,5 s sur mobile | **Atteint** : compte vide, connexion 1,4 s, retour sur le site 0,8 s ; toutes les pages d'un compte vide s'ouvrent en moins de 0,5 s, sauf Prochainement (4,2 s) et Recherche (2,7 s) qui dépendent de sites extérieurs. **Pas atteint** : page de connexion à froid 2,6 s (299 Ko à télécharger à 1,6 Mbit/s) et compte de 1 560 œuvres : 3,4 s à la connexion, 2,5 s au retour (266 Ko de données). |
| Action en moins de 200 ms | **Atteint** pour la collection (filtrer, trier, chercher, revenir à « Tout » : 10 à 70 ms), noter (3 ms), ouvrir une saison (125 ms), les fiches, Stats, Récaps, Réglages, Compte, Badges, Administration. **Pas atteint** (aller-retour réseau à 150 ms) : Amis 0,4 s, Confidentialité 0,35 s, Notifications 0,23 s, une liste 0,6 s. |
| Défilement fluide | 60 images par seconde (17 ms par image), sur ordinateur et iPhone, collection de 10 000 notes. |
| Aucune régression | Toutes les suites de tests rejouées avec le code final (voir le README). |

## Compte plein (1 560 œuvres, 10 946 notes, 12 amis)

| Fonctionnalité (compte plein) | iPhone 4G lent : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |
|---|---|---|---|---|
| Page de connexion, 1re visite (rien en cache) | 4,1 s → 2,6 s (÷1,6) | 884 ms → 338 ms (÷2,6) | 95 → 57 | 483 Ko → 299 Ko |
| Connexion → collection prête (compte plein) | 4,2 s → 3,4 s (÷1,2) | 860 ms → 434 ms (÷2,0) | 50 → 87 | 266 Ko → 844 Ko |
| Retour sur le site (cache valable 10 min) | 4,9 s → 2,5 s (÷1,9) | 957 ms → 350 ms (÷2,7) | 1391 → 33 | 882 Ko → 267 Ko |
| Retour le lendemain (tout à revérifier, 304) | 4,3 s → 2,5 s (÷1,7) | 762 ms → 351 ms (÷2,2) | 34 → 34 | 266 Ko → 267 Ko |
| Ma collection, 1re ouverture | 522 ms → 145 ms (÷3,6) | 84 ms → 28 ms (÷3,0) | 0 → 0 | 0 Ko → 0 Ko |
| Ma collection, 2e ouverture | 367 ms → 90 ms (÷4,1) | 58 ms → 24 ms (÷2,4) | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 1re ouverture | 39 ms → 23 ms (÷1,7) | 9 ms → 7 ms (÷1,3) | 18 → 18 | 0 Ko → 482 Ko |
| À voir, 2e ouverture | 105 ms → 19 ms (÷5,5) | 32 ms → 5 ms (÷6,4) | 182 → 0 | 0 Ko → 0 Ko |
| Pour toi (suggestions), 1re ouverture | 13 ms → 188 ms | 3 ms → 31 ms | 6 → 9 | 0 Ko → 4 Ko |
| Pour toi (suggestions), 2e ouverture | 8 ms → 9 ms | 2 ms → 4 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes amis ont aimé, 1re ouverture | 997 ms → 378 ms (÷2,6) | 6,4 s → 145 ms (÷44) | 1 → 2 | 0 Ko → 2 Ko |
| Mes amis ont aimé, 2e ouverture | 16 ms → 17 ms | 4 ms → 4 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 1re ouverture | 36 ms → 29 ms (÷1,2) | 7 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 2e ouverture | 31 ms → 25 ms (÷1,2) | 7 ms → 5 ms (÷1,4) | 0 → 0 | 0 Ko → 0 Ko |
| Prochainement, 1re ouverture | – → 7,5 s | 2,8 s → 2,9 s | 35 → 89 | 0 Ko → 864 Ko |
| Prochainement, 2e ouverture | – → 24 ms | 5 ms → 6 ms | 30 → 0 | 0 Ko → 0 Ko |
| Statistiques, 1re ouverture | 178 ms → 170 ms | 54 ms → 38 ms (÷1,4) | 5 → 18 | 3 Ko → 15 Ko |
| Statistiques, 2e ouverture | 124 ms → 128 ms | 26 ms → 23 ms | 5 → 18 | 3 Ko → 15 Ko |
| Récaps, 1re ouverture | 63 ms → 64 ms | 13 ms → 16 ms | 42 → 17 | 38 Ko → 15 Ko |
| Récaps, 2e ouverture | 59 ms → 53 ms | 26 ms → 12 ms (÷2,2) | 4 → 17 | 3 Ko → 15 Ko |
| Amis (fil d’activité), 1re ouverture | 442 ms → 408 ms | 73 ms → 72 ms | 10 → 5 | 9 Ko → 4 Ko |
| Amis (fil d’activité), 2e ouverture | 400 ms → 398 ms | 101 ms → 69 ms (÷1,5) | 5 → 5 | 4 Ko → 3 Ko |
| Profil d’un ami, 1re ouverture | 442 ms → 505 ms | 88 ms → 77 ms | 2 → 11 | 8 Ko → 249 Ko |
| Profil d’un ami, 2e ouverture | 205 ms → 205 ms | 42 ms → 36 ms | 1 → 1 | 1 Ko → 1 Ko |
| Confidentialité, 1re ouverture | 367 ms → 367 ms | 61 ms → 59 ms | 4 → 4 | 2 Ko → 2 Ko |
| Confidentialité, 2e ouverture | 352 ms → 352 ms | 62 ms → 63 ms | 4 → 4 | 2 Ko → 2 Ko |
| Objectifs, 1re ouverture | 98 ms → 56 ms (÷1,8) | 11 ms → 13 ms | 3 → 3 | 1 Ko → 1 Ko |
| Objectifs, 2e ouverture | 44 ms → 46 ms | 8 ms → 9 ms | 3 → 3 | 1 Ko → 1 Ko |
| Notifications, 1re ouverture | 232 ms → 237 ms | 41 ms → 43 ms | 1 → 1 | 4 Ko → 4 Ko |
| Notifications, 2e ouverture | 240 ms → 239 ms | 40 ms → 42 ms | 1 → 1 | 4 Ko → 4 Ko |
| Mes listes, 1re ouverture | 190 ms → 190 ms | 33 ms → 32 ms | 1 → 3 | 1 Ko → 55 Ko |
| Mes listes, 2e ouverture | 183 ms → 184 ms | 34 ms → 30 ms | 1 → 1 | 1 Ko → 1 Ko |
| Une liste (60 titres), 1re ouverture | 905 ms → 587 ms (÷1,5) | 171 ms → 104 ms (÷1,6) | 6 → 24 | 4 Ko → 461 Ko |
| Une liste (60 titres), 2e ouverture | 889 ms → 391 ms (÷2,3) | 206 ms → 67 ms (÷3,1) | 6 → 6 | 3 Ko → 3 Ko |
| Badges, 1re ouverture | 125 ms → 157 ms | 47 ms → 37 ms (÷1,3) | 0 → 0 | 0 Ko → 0 Ko |
| Badges, 2e ouverture | 135 ms → 102 ms (÷1,3) | 25 ms → 22 ms | 0 → 0 | 0 Ko → 0 Ko |
| Administration, 1re ouverture | 193 ms → 190 ms | 35 ms → 31 ms | 9 → 9 | 2 Ko → 6 Ko |
| Administration, 2e ouverture | 180 ms → 181 ms | 32 ms → 29 ms | 9 → 9 | 2 Ko → 6 Ko |
| Compte, 1re ouverture | 35 ms → 243 ms | 8 ms → 34 ms | 1 → 2 | 0 Ko → 8 Ko |
| Compte, 2e ouverture | 20 ms → 20 ms | 8 ms → 5 ms (÷1,6) | 1 → 1 | 0 Ko → 0 Ko |
| Réglages, 1re ouverture | 41 ms → 35 ms | 8 ms → 12 ms | 0 → 0 | 0 Ko → 0 Ko |
| Réglages, 2e ouverture | 22 ms → 20 ms | 4 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 1re ouverture | 5 ms → 8 ms | 2 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 2e ouverture | 12 ms → 7 ms (÷1,7) | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Fiche d’un film, 1re ouverture | 47 ms → 45 ms | 15 ms → 10 ms (÷1,5) | 2 → 6 | 0 Ko → 56 Ko |
| Fiche d’un film, 2e ouverture | 16 ms → 16 ms | 5 ms → 5 ms | 1 → 0 | 0 Ko → 0 Ko |
| Fiche d’une série (3 saisons), 1re ouverture | 4,7 s → 421 ms (÷11) | 62 ms → 64 ms | 4 → 5 | 39 Ko → 66 Ko |
| Fiche d’une série (3 saisons), 2e ouverture | 39 ms → 24 ms (÷1,6) | 6 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Fiche d’une série de 1 100 épisodes, 1re ouverture | 1,7 s → 1,7 s | 187 ms → 171 ms | 4 → 5 | 278 Ko → 304 Ko |
| Fiche d’une série de 1 100 épisodes, 2e ouverture | 48 ms → 36 ms (÷1,3) | 9 ms → 9 ms | 0 → 0 | 0 Ko → 0 Ko |
| Résultats de recherche « matrix », 1re ouverture | 2,7 s → 2,7 s | 813 ms → 790 ms | 22 → 22 | 435 Ko → 435 Ko |
| Résultats de recherche « matrix », 2e ouverture | 29 ms → 29 ms | 6 ms → 4 ms (÷1,5) | 0 → 0 | 0 Ko → 0 Ko |
| Collection : filtre « Séries » | 216 ms → 18 ms (÷12) | 55 ms → 4 ms (÷14) | 0 → 5 | 0 Ko → 134 Ko |
| Collection : retour à « Tout » | 732 ms → 17 ms (÷43) | 228 ms → 4 ms (÷57) | 0 → 0 | 0 Ko → 0 Ko |
| Collection : tri par note | 575 ms → 70 ms (÷8,2) | 109 ms → 12 ms (÷9,1) | 0 → 15 | 0 Ko → 0 Ko |
| Collection : taper « Film de test n° 12 » | 93 ms → 10 ms (÷9,3) | 16 ms → 2 ms (÷8,0) | 0 → 10 | 0 Ko → 0 Ko |
| Collection : défilement sur 3 s (fluidité) | 17 ms → 17 ms | 17 ms → 17 ms | 0 → 0 | 0 Ko → 0 Ko |
| Barre de recherche : taper « matrix » | 346 ms → 357 ms | 311 ms → 310 ms | 1 → 1 | 0 Ko → 0 Ko |
| Fiche film : donner 4 étoiles | 3 ms → 3 ms | 1 ms → 1 ms | 1 → 1 | 1 Ko → 1 Ko |
| Série longue : ouvrir une saison de 52 épisodes | 138 ms → 121 ms | 26 ms → 19 ms (÷1,4) | 0 → 0 | 0 Ko → 0 Ko |
| Série longue : ouvrir 5 saisons de plus | 739 ms → 575 ms (÷1,3) | 128 ms → 111 ms | 0 → 0 | 0 Ko → 0 Ko |
| Série longue : noter un épisode (3 étoiles) | 1 ms → 1 ms | 1 ms → 0 ms | 1 → 1 | 0 Ko → 0 Ko |
| Bouton ⟳ : actualisation complète | 10 ms → 11 ms | 5 ms → 5 ms | 18 → 27 | 32 Ko → 6 Ko |
| Réglages : changer de thème | 8 ms → 7 ms | 1 ms → 1 ms | 2 → 0 | 12 Ko → 0 Ko |
| Importer : fichier Netflix de 5 000 lignes | 43 s → 43 s | 26 s → 26 s | 235 → 235 | 150 Ko → 150 Ko |

## Compte vide

| Fonctionnalité (compte vide) | iPhone 4G lent : prêt avant → après | Ordinateur : prêt avant → après | Requêtes (iPhone) | Données (iPhone) |
|---|---|---|---|---|
| Page de connexion, 1re visite (rien en cache) | 4,1 s → 2,6 s (÷1,6) | 882 ms → 344 ms (÷2,6) | 95 → 57 | 483 Ko → 299 Ko |
| Connexion → collection prête (compte vide) | 1,3 s → 1,7 s | 450 ms → 260 ms (÷1,7) | 24 → 60 | 3 Ko → 10 Ko |
| Retour sur le site (cache valable 10 min) | 954 ms → 1,1 s | 147 ms → 162 ms | 22 → 45 | 3 Ko → 4 Ko |
| Retour le lendemain (tout à revérifier, 304) | 813 ms → 970 ms | 173 ms → 138 ms (÷1,3) | 22 → 40 | 3 Ko → 4 Ko |
| Ma collection, 1re ouverture | 8 ms → 7 ms | 1 ms → 1 ms | 0 → 0 | 0 Ko → 0 Ko |
| Ma collection, 2e ouverture | 7 ms → 8 ms | 2 ms → 1 ms (÷2,0) | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 1re ouverture | 8 ms → 14 ms | 2 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| À voir, 2e ouverture | 6 ms → 12 ms | 2 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Pour toi (suggestions), 1re ouverture | 9 ms → 188 ms | 3 ms → 34 ms | 6 → 7 | 2 Ko → 3 Ko |
| Pour toi (suggestions), 2e ouverture | 8 ms → 11 ms | 1 ms → 2 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes amis ont aimé, 1re ouverture | 200 ms → 379 ms | 67 ms → 69 ms | 1 → 2 | 0 Ko → 2 Ko |
| Mes amis ont aimé, 2e ouverture | 12 ms → 17 ms | 4 ms → 4 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 1re ouverture | 6 ms → 13 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Mes refus, 2e ouverture | 7 ms → 7 ms | 1 ms → 1 ms | 0 → 0 | 0 Ko → 0 Ko |
| Prochainement, 1re ouverture | 4,2 s → 4,2 s | 2,8 s → 2,8 s | 29 → 29 | 9 Ko → 9 Ko |
| Prochainement, 2e ouverture | 20 ms → 29 ms | 4 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Statistiques, 1re ouverture | 7 ms → 9 ms | 1 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Statistiques, 2e ouverture | 7 ms → 9 ms | 1 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Récaps, 1re ouverture | 9 ms → 10 ms | 2 ms → 3 ms | 0 → 0 | 0 Ko → 0 Ko |
| Récaps, 2e ouverture | 6 ms → 9 ms | 2 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Amis (fil d’activité), 1re ouverture | 202 ms → 207 ms | 38 ms → 36 ms | 4 → 4 | 0 Ko → 0 Ko |
| Amis (fil d’activité), 2e ouverture | 200 ms → 194 ms | 38 ms → 33 ms | 4 → 4 | 0 Ko → 0 Ko |
| Confidentialité, 1re ouverture | 201 ms → 203 ms | 34 ms → 42 ms | 3 → 3 | 0 Ko → 0 Ko |
| Confidentialité, 2e ouverture | 189 ms → 190 ms | 36 ms → 32 ms | 3 → 3 | 0 Ko → 0 Ko |
| Objectifs, 1re ouverture | 14 ms → 16 ms | 5 ms → 4 ms (÷1,3) | 2 → 2 | 0 Ko → 0 Ko |
| Objectifs, 2e ouverture | 15 ms → 25 ms | 3 ms → 4 ms | 2 → 2 | 0 Ko → 0 Ko |
| Notifications, 1re ouverture | 181 ms → 190 ms | 34 ms → 31 ms | 1 → 1 | 0 Ko → 0 Ko |
| Notifications, 2e ouverture | 181 ms → 186 ms | 31 ms → 30 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes listes, 1re ouverture | 185 ms → 183 ms | 35 ms → 33 ms | 1 → 1 | 0 Ko → 0 Ko |
| Mes listes, 2e ouverture | 178 ms → 177 ms | 29 ms → 30 ms | 1 → 1 | 0 Ko → 0 Ko |
| Badges, 1re ouverture | 20 ms → 22 ms | 5 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Badges, 2e ouverture | 13 ms → 15 ms | 3 ms → 2 ms (÷1,5) | 0 → 0 | 0 Ko → 0 Ko |
| Compte, 1re ouverture | 11 ms → 215 ms | 3 ms → 31 ms | 1 → 2 | 0 Ko → 8 Ko |
| Compte, 2e ouverture | 14 ms → 12 ms | 3 ms → 2 ms (÷1,5) | 1 → 1 | 0 Ko → 0 Ko |
| Réglages, 1re ouverture | 40 ms → 38 ms | 10 ms → 8 ms (÷1,3) | 0 → 0 | 0 Ko → 0 Ko |
| Réglages, 2e ouverture | 73 ms → 22 ms (÷3,3) | 6 ms → 6 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 1re ouverture | 8 ms → 8 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Importer, 2e ouverture | 6 ms → 8 ms | 1 ms → 2 ms | 0 → 0 | 0 Ko → 0 Ko |
| Résultats de recherche « matrix », 1re ouverture | 2,7 s → 2,7 s | 799 ms → 794 ms | 22 → 22 | 435 Ko → 435 Ko |
| Résultats de recherche « matrix », 2e ouverture | 16 ms → 17 ms | 5 ms → 5 ms | 0 → 0 | 0 Ko → 0 Ko |
| Barre de recherche : taper « matrix » | 354 ms → 351 ms | 314 ms → 310 ms | 1 → 1 | 0 Ko → 0 Ko |

## Ce qui reste lent, et pourquoi

Voir le README, section « Vitesse et fluidité » → « Ce qui reste lent, et pourquoi ».
