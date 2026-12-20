# Fluidité des animations d'ajout — mesures avant / après (20 décembre 2026)

Paulin trouvait saccadées les animations quand il note ou ajoute un film (iPhone 17 Pro, site installé).
On a d'abord **mesuré**, puis corrigé, puis remesuré dans les mêmes conditions.

## Comment on mesure

`tests/fluidite/mesure.mjs` joue 5 scènes sur la pile locale (compte de test de 96 films notés, jamais les vraies
données), sur l'ancien site (`main` avant la correction, servi sur :8081) puis sur le nouveau (:8080), 3 passages,
médianes. Une sonde injectée dans la page (`tests/fluidite/sonde.js`) relève pour chaque scène :

- **Mouvements sur la puce graphique (iPhone)** : chaque animation qui démarre est jugée avec les **règles de Safari
  sur iPhone** (Core Animation), lues dans le code de WebKit : propriété animée, courbe, nombre d'étapes, et la règle
  « une seule animation non confiée sur un élément fait tomber toutes les autres de cet élément ». C'est le chiffre
  qui compte : Chromium et le WebKit de Linux des tests accélèrent des choses que Safari sur iPhone n'accélère pas,
  donc leurs images par seconde ne montrent pas le problème.
- **Images par seconde, pire image, images ratées** du processeur principal (Chromium).
- **Toucher → retour** : temps entre le doigt et le premier signe visible (coche, page qui part…).
- **Sauts de mise en page** : blocs qui bougent tout seuls (Chromium, `layout-shift` ; un bloc qui glisse exprès
  vers sa nouvelle place n'est pas compté : vérifié image par image, il ne saute pas à l'écran).

Conditions : iPhone 17 Pro simulé, réseau 4G (120 ms d'aller-retour, 1,2 Mo/s), Chromium.

```
KEYS_FILE=…/keys.env PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=chromium NET=4g RUNS=3 node tests/fluidite/mesure.mjs
```

## Résultats (iPhone 17 Pro, 4G, médianes de 3 passages)

| Scène | Mouvements sur la puce graphique (règles iPhone) | Toucher → retour | Sauts de mise en page | Images/s · pire image |
|---|---|---|---|---|
| Ouvrir une fiche (l'affiche s'agrandit) | 7 / 9 → **8 / 8** | 20 → 20 ms | 0 → 0 | 60 · 17 ms → 59 · 33 ms (¹) |
| Revenir (l'affiche se range) | 61 / 63 → **3 / 3** | — | 0 → 0 | 60 · 17 ms → 60 · 17 ms |
| **Noter un nouveau film** (de « À voir ») | 10 / 14 → **23 / 23** | **268 → 7 ms** | **0,376 → 0,004** | 60 · 17 ms → 60 · 17 ms |
| **Ajouter à « À voir »** (fiche) | 6 / 8 → **10 / 10** | **135 → 4 ms** | **0,108 → 0** | 60 · 17 ms → 60 · 17 ms |
| Retour en arrière (la page glisse) | 1 / 5 → **4 / 4** | — | 0 → 0 | 60 · 17 ms → 60 · 17 ms |

(¹) Une image de 33 ms de temps en temps, au moment où la fiche arrive du serveur : on la voit dans les deux versions
(sur 4 passages chacune, repérée image par image : 3 fois avant, 1 fois après). Ce n'est pas l'animation : l'affiche
qui s'agrandit est jouée par la puce graphique, qui ne dépend pas de ces images.

- Longues tâches (plus de 50 ms) : **aucune**, avant comme après. « Effets allégés » déclenchés tout seuls : 0 / 3.
- Un saut de mise en page au-dessus de 0,25 est jugé « mauvais » par Google ; 0,1 « à améliorer ». Il reste 0,004 :
  le petit texte « 4,5/5 » qui vient se placer à côté des étoiles.
- Dans « Revenir », les 60 animations d'avant étaient surtout les fondus de 60 affiches déjà chargées (60 couches
  graphiques créées d'un coup) ; il n'en reste que 3 (l'affiche qui se range, ses coins, le fond).

### Ce qui n'était pas sur la puce graphique avant (et ce qui l'a remplacé)

| Avant | Pourquoi Safari le laissait au processeur principal | Après |
|---|---|---|
| Affiche qui file, page qui glisse, fond, « +1 » : courbes de ressort `linear(…)` | Courbe `linear(…)` à points (Safari 26/27) | Même ressort, découpé en 16 à 48 étapes droites |
| Coche « dessinée » (`stroke-dashoffset`) | Propriété d'un tracé SVG | Fenêtre qui glisse et découvre la coche |
| Coins de l'affiche qui s'agrandit (`border-radius`) | Propriété non accélérée | Deux copies (coins ronds / coins de la fiche) en fondu |
| Étoile choisie : transition + animation « pop » | Deux animations du même élément, dont une à images clés implicites | Une seule animation Web Animations |
| Grande coche des confirmations et des badges (tracé SVG) | Propriété d'un tracé SVG | Même fenêtre qui glisse |

### WebKit (moteur de Safari, sans carte graphique sur la machine de test)

Mêmes scènes, sans 4G simulée (réseau local), 2 passages. Les images/s de ce WebKit ne veulent rien dire (tout est
dessiné par le processeur, sans carte graphique), mais le jugement « puce graphique » et le délai, si :

| Scène | Puce graphique (règles iPhone) | Toucher → retour |
|---|---|---|
| Ouvrir une fiche | 6 / 8 → **7 / 7** | 31 → 33 ms |
| Revenir | 61 / 63 → **3 / 3** | — |
| Noter un nouveau film | 8 / 15 → **14 / 14** | 53 → 12 ms |
| Ajouter à « À voir » | 6 / 8 → **10 / 10** | 31 → 8 ms |
| Retour en arrière | 2 / 6 → **4 / 4** | — |

## Les sauts de mise en page, en détail

Mesurés image par image en notant un film de « À voir » (4G) :

- **Avant** : à la réponse du serveur, le bouton « Dans ma liste à voir · Retirer » devenait « Ajouter à ma liste
  à voir » : plus court, il réorganisait la rangée de boutons et **toute la suite de la fiche remontait de 54 px**
  (étoiles comprises, en plein milieu des animations) ; puis l'encadré « Tu as préféré lequel ? » poussait d'un coup
  la date et le commentaire de 374 px. Sur un film tout neuf, c'est le bouton « Actualiser » qui apparaissait et
  faisait descendre la fiche. En ajoutant à « À voir », le bouton s'allongeait et la fiche descendait de 54 px.
- **Après** : le bouton garde la largeur de son texte le plus long ; les étoiles (l'élément touché) restent
  exactement à leur place à l'écran (la page défile d'autant dans la même image si un bloc change plus haut) ;
  l'encadré s'ouvre en faisant glisser la suite (ressort sans rebond, puce graphique) ; tout en bas d'une page, une
  cale invisible empêche le navigateur de remonter la page quand elle raccourcit.

## Le mode économie d'énergie

En mode économie d'énergie, l'iPhone limite le processeur principal à 30 images/s. L'ancienne règle des
« effets allégés automatiques » (un tiers d'images à plus de 34 ms, deux fois) pouvait donc couper les animations
d'un iPhone 17 Pro. Nouvelle règle : une image n'est ratée qu'au-delà de 50 ms, les 2 premières ne comptent pas, et
il faut plus de la moitié d'images ratées sur 3 animations d'affilée. Vérifié dans `tests/fluidite/ui.test.mjs`
(30 images/s : pas d'effets allégés ; vraies saccades à 80 ms, 3 fois : effets allégés).
