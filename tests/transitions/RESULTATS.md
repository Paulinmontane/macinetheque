# Transitions de chaque bouton : mesures avant / après (V8 mission 8, 23 décembre 2026)

Objectif : appuyer sur **chaque** bouton du site et vérifier, image par image, que rien ne saute, ne clignote, ne
reste ni ne se coupe. On a d'abord **mesuré** l'ancien site (v34), corrigé, puis remesuré dans les mêmes conditions.

## Comment on mesure

`tests/transitions/mesure.mjs` est un robot : il ouvre 47 pages avec un compte de test (pile locale, jamais les vraies
données), appuie sur un bouton de chaque sorte (environ 340 appuis, fenêtres et retours compris) et, pendant 0,9 s
après l'appui, une sonde (`tests/transitions/sonde.js`) relève à chaque image la place, la taille et l'opacité de tous
les textes, boutons et affiches visibles. Elle signale :

- **Coupé net** : une fenêtre ou un bandeau retiré avant la fin de son départ ;
- **Saut** : un élément qui change de place d'une image à l'autre sans animation (4 px ou plus) ;
- **Clignote** : un élément qui disparaît puis revient ;
- **Éclair de chargement** : un « Chargement… » visible une fraction de seconde ;
- **Reste** : un calque ou une affiche volante oublié à la fin ;
- les mouvements que Safari ne confie pas à la carte graphique (`tests/fluidite/sonde.js`), et la vitesse de réponse.

```
KEYS_FILE=…/keys.env PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=chromium DEVICE="iPhone 17 Pro" SCHEME=light \
  SHARD=0/5 OUT=/tmp/r0.json node tests/transitions/mesure.mjs      # 5 parts à lancer ensemble, environ 3 minutes
```

## Résultats (iPhone 17 Pro simulé, Chromium, 339 appuis, mêmes conditions)

| Nombre d'appuis où… | Avant (v34) | Après (v35) |
|---|---|---|
| une fenêtre ou un bandeau est **coupé net** | **47** | **0** |
| quelque chose **saute** | **67** (jusqu'à 560 px) | **5** (¹) |
| quelque chose **clignote** | **18** | **3** (²) |
| un message **apparaît d'un coup** | 5 | 0 |
| la page **met plus de 0,1 s à réagir** | 15 | 5 (³) |
| un « Chargement… » passe **en éclair** | 40 | 24 (⁴) |

(¹) Aucun ne vient du site : 2 fois le robot fait défiler la page avant d'appuyer, 3 fois deux boutons portent le même
nom et la sonde les confond quand le premier disparaît.
(²) Un texte d'état qui change exprès (« Recherche… » puis « Suggestions du… ») et la carte retirée remplacée par la suivante.
(³) Cases et champs qui changent aussitôt à l'écran sans modifier la page (la sonde ne le voit pas), et « Retirer
l'objectif » (corrigé après ce passage : la case se vide aussitôt).
(⁴) Il n'apparaît plus qu'après 250 ms d'attente, en fondu : ce sont les pages dont la réponse met vraiment du temps
(la machine de test, chargée par 5 robots, est plus lente qu'un téléphone).

**Safari (WebKit), clair et sombre** : mêmes passages complets, 337 et 340 appuis. Les seuls écarts (fin de transition
pas encore jouée après 0,9 s, une image sautée) disparaissent quand la machine est moins chargée : revérifiés sur les pages concernées.

**Test permanent** (`tests/transitions/ui.test.mjs`, 43 contrôles) : 23 échouaient sur l'ancien site, 0 sur le nouveau.
Verts sur iPhone 17 Pro (WebKit clair et sombre, Chromium), iPhone SE, Galaxy S24, Galaxy A55, Pixel 9 et ordinateur.

## Ce qui a été corrigé

1. **Fenêtres coupées** : elles étaient retirées après un délai fixe, plus court que leur animation. Maintenant :
   `vanish()` (`js/ui/motion.js`) attend la vraie fin.
2. **Bandeau « Annuler »** : à la deuxième note, il disparaissait puis revenait. C'est le même qui change de texte.
3. **Blocs qui sautent** (« Plus d'actions », « Pourquoi ? », une saison, une ligne retirée, une catégorie de
   notifications, un modèle d'objectif…) : `js/ui/fluide.js` les fait glisser, sur toutes les pages.
4. **Retour en haut de page** (Android et ordinateur) : le navigateur remontait quand le bouton touché disparaissait.
5. **Retour en arrière** : la page revient à sa place dès la première image (`history.scrollRestoration = 'manual'`).
6. **Pages rouvertes** (Mes listes, une liste, Amis, un profil) : affichées aussitôt, puis mises à jour (`js/remember.js`).
7. **Réponse au doigt** : chaque sorte de bouton s'enfonce ou pâlit pendant l'appui (`css/gestures.css`).
8. **Étoiles, « Retirer la note », avis des amis, Mes goûts** : le changement se voit avant la réponse de la base, et
   revient en arrière si elle refuse.
9. **Statistiques** : changer de période garde les chiffres d'avant (pâlis) pendant le calcul, au lieu de vider la page.
10. **Animations légères / Réduire les animations** : partout de simples fondus, y compris fenêtres, gestes, étoiles,
    récap et célébrations.
11. **Petits va-et-vient** trouvés par le passage en « Animations légères » (sans glissement, ils se voient mieux) :
    ligne d'attente des Stats, note de Pour toi pendant « Rafraîchir », lignes des Récaps qui grandissaient.

**Coût** : relever la page avant chaque appui prend 4 à 7 ms sur un processeur ralenti 4 fois, avec 900 œuvres
(9 ms au pire) : moins qu'une image.

## Ce qu'on ne peut pas mesurer ici

Un vrai iPhone (ProMotion 120 images/s, puce graphique) : à regarder une fois en ligne. Le WebKit de Linux n'affiche
qu'une douzaine d'images par seconde, il vérifie la logique, pas la fluidité.
