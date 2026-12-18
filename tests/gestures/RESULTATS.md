# Gestes et transitions (V7, mission 2) : mesures avant / après

Mesuré le 18 décembre 2026 avec `tests/gestures/mesure.mjs` (5 passages, médianes) :
iPhone 13 simulé dans Chromium, **processeur ralenti 4 fois** et **4G lente** (150 ms de latence, 200 Ko/s),
compte de test de 400 œuvres notées, pile Supabase locale, service worker coupé (tout vient du réseau).
« Avant » = le site juste avant la mission (main d89f043) ; « après » = la version finale de la mission.

| Mesure (iPhone 13 simulé, processeur ÷4, 4G lente) | Avant | Après |
|---|---|---|
| Connexion → collection affichée | 12713 ms | 12865 ms |
| Retour sur le site (copie de l’appareil) | 6390 ms | 6516 ms |
| Affiche touchée → fiche affichée | 3417 ms | 3477 ms |
| Retour à la collection | 160 ms | 187 ms |
| Changer d’onglet (Stats) | 156 ms | 235 ms |
| Défilement de la collection | 60 images/s | 60 images/s |
| … images trop lentes (> 34 ms) | 0 % | 0 % |
| Transition « ranger » (après) | — | 49 images/s, pire image 150 ms |
| Transition « fondu » (après) | — | 41 images/s, pire image 167 ms |

À retenir :
- **Démarrage** : +1 à 2 %. Les gestes et transitions (~56 Ko) ne sont chargés qu'après la première image
  (`startMotion` dans `js/app.js`) ; il reste au démarrage `motion.js`, `launch.js` et `gestures.css`
  (~24 Ko non compressés, ~9 Ko une fois compressés par GitHub Pages ; rien du tout aux visites suivantes,
  servis par le service worker). Une première version qui chargeait tout au démarrage coûtait +3 à 5 %.
- **Changer de page** : quelques dizaines de millisecondes de plus avec un processeur ralenti 4 fois : c'est la
  page quittée gardée à l'écran pour l'animation. Sur un iPhone 17 Pro, quelques millisecondes.
- **Fluidité** : défilement inchangé (60 images/s, aucune image lente). Avec un processeur ralenti 4 fois,
  « ranger » et « fondu » tombent à 41–49 images/s : sur un tel téléphone, le site passe tout seul en
  **effets allégés** après deux animations lentes (ici forcées en « complètes » pour la mesure). Sans
  ralentissement (tests `tests/gestures/ui.test.mjs` dans Chromium) : 60 images/s partout, pire image 17 ms.

Pour refaire la mesure :
1. `git worktree add /tmp/avant d89f043` puis servir ce dossier sur http://localhost:8081/ (même réécriture de
   `config.js` et de la CSP que `pile-locale/serve.mjs`) ;
2. `KEYS_FILE=…/keys.env RUNS=5 OUT=/tmp/mesures.md node tests/gestures/mesure.mjs`.
