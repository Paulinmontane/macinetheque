# MaCinéthèque

Un site personnel pour **noter les films et les séries que tu regardes** : recherche avec autocomplétion, notes de 0,5 à 5 étoiles, **demi-étoiles comprises** (films, séries, saisons, épisodes), commentaires, dates de visionnage, liste « à voir », suggestions, statistiques détaillées (temps de visionnage par jour, semaine, mois ou année, acteurs), récaps du mois et de l'année, design sobre noir et blanc (anciens thèmes de couleur au choix), import de l'historique Netflix et Prime Video. Il fonctionne sur ordinateur comme sur iPhone, où il s'installe comme une application.

- **Site** : HTML / CSS / JavaScript simples, sans étape de fabrication → hébergé gratuitement sur **GitHub Pages**.
- **Comptes et données** : **Supabase** (offre gratuite). Chaque utilisateur ne voit et ne modifie que ses propres données.
- **Films et séries** : API gratuites, sans clé ni compte (TVMaze, iTunes, Wikidata/Wikipédia, MyMemory pour la traduction).

> **Ce qu'il te faut** : un ordinateur, une adresse email, et environ 20 minutes. Tu vas créer deux comptes gratuits (Supabase et GitHub). Aucune carte bancaire.

## Sommaire

1. [Créer le projet Supabase](#étape-1--créer-le-projet-supabase)
2. [Coller le SQL (tables + sécurité)](#étape-2--coller-le-sql-tables--sécurité)
3. [Récupérer l'URL et la clé, remplir `config.js`](#étape-3--récupérer-lurl-et-la-clé-puis-remplir-configjs)
4. [Mettre le site en ligne avec GitHub Pages](#étape-4--mettre-le-site-en-ligne-avec-github-pages)
5. [Indiquer l'adresse du site à Supabase](#étape-5--indiquer-ladresse-du-site-à-supabase-liens-des-emails)
6. [Créer ton compte sur le site](#étape-6--créer-ton-compte-sur-le-site)
7. [Installer le site sur l'iPhone](#étape-7--installer-le-site-sur-lécran-daccueil-de-liphone)

Tu avais déjà installé une version précédente ? Va directement à [Passer à la version 2](#passer-à-la-version-2), [à la version 3](#passer-à-la-version-3), puis [à la version 4](#passer-à-la-version-4), [à la version 5](#passer-à-la-version-5) (dont la [sécurité](#54-sécurité-audit-de-décembre-2026)) [à la version 6](#passer-à-la-version-6), [à la version 7](#passer-à-la-version-7) (demi-étoiles, design sobre, listes partagées aux amis) et [à la version 8](#passer-à-la-version-8) (notifications et santé du site).

Puis : [utilisation](#utilisation), [modifier le site](#modifier-le-site-plus-tard), [dépannage](#dépannage), [comment c'est fait](#comment-cest-fait), [limites à connaître](#limites-à-connaître), [tests réalisés](#tests-réalisés).

---

## Étape 1 — Créer le projet Supabase

Supabase gère les comptes (email + mot de passe) et stocke tes notes.

1. Va sur **https://supabase.com** et clique sur **Start your project**.
2. Crée ton compte. **Utilise l'adresse email avec laquelle tu te connecteras ensuite à MaCinéthèque** (c'est important pour recevoir l'email de confirmation — voir l'étape 6).
3. Supabase te demande de créer une **organisation** : mets ton prénom, laisse le type « Personal » et le plan **Free**.
4. Clique sur **New project** et remplis :
   - **Project name** : `macinetheque`
   - **Database password** : clique sur **Generate a password**, puis copie-le dans un endroit sûr. (Le site n'en a pas besoin, mais garde-le.)
   - **Region** : choisis une région en Europe (par exemple *West EU* ou *Central EU*).
5. Clique sur **Create new project** et patiente une à deux minutes, le temps que le projet démarre.

## Étape 2 — Coller le SQL (tables + sécurité)

Ce script crée les 4 tables et active les règles de sécurité (RLS) qui séparent les données de chaque utilisateur.

1. Dans le menu de gauche de Supabase, clique sur **SQL Editor**.
2. Clique sur **New query** (ou sur le **+**).
3. Ouvre le fichier [`supabase/schema.sql`](supabase/schema.sql) de ce dossier avec un éditeur de texte (Bloc-notes, TextEdit…), **sélectionne tout** (Ctrl+A), **copie** (Ctrl+C).
4. **Colle** (Ctrl+V) dans l'éditeur de Supabase.
5. Clique sur **Run** (en bas à droite), ou fais Ctrl+Entrée.
   - Si une fenêtre d'avertissement apparaît (« destructive operation »…), c'est normal : le script contient des lignes `drop … if exists` pour pouvoir être relancé sans erreur. Confirme avec **Run this query**.
6. Tu dois voir : **Success. No rows returned**.
7. Vérifie : dans le menu de gauche, **Table Editor** doit maintenant afficher 4 tables — `items`, `ratings`, `watchlist`, `translations_cache`.

> Tu peux relancer ce script autant de fois que tu veux : il ne supprime jamais de données.

## Étape 3 — Récupérer l'URL et la clé, puis remplir `config.js`

Le site a besoin de deux informations pour parler à **ton** projet Supabase.

1. En haut de la page de ton projet Supabase, clique sur le bouton **Connect**. La fenêtre affiche :
   - l'**URL du projet**, de la forme `https://abcdefghijklmnop.supabase.co` ;
   - la **Publishable key**, qui commence par `sb_publishable_…`.

   *Autre chemin, si tu ne trouves pas le bouton :* roue dentée **Project Settings** → **API Keys** pour la clé (crée-la avec le bouton proposé si la liste est vide), et **Project Settings** → **Data API** pour l'URL.
2. Ouvre le fichier **`js/config.js`** de ce dossier avec un éditeur de texte.
3. Remplace les deux valeurs entre apostrophes, **en gardant les apostrophes** :

   ```js
   export const SUPABASE_URL = 'https://abcdefghijklmnop.supabase.co';
   export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx';
   ```

4. Enregistre le fichier.

> **À propos de la « clé anon »** : c'est l'ancien nom de la *publishable key*. Supabase a annoncé le retrait des anciennes clés `anon` (celles qui commencent par `eyJ…`) pour fin 2026 : utilise donc la clé `sb_publishable_…`. Les deux fonctionnent avec ce site.
>
> ✅ Cette clé est **faite pour être publique** : elle peut rester dans le code, visible de tous. Ce sont les règles RLS de l'étape 2 qui protègent les données.
> ⛔ Ne mets **jamais** dans ce fichier une clé **secret** (`sb_secret_…`) ou **service_role** : elles donnent tous les droits sur ta base.

## Étape 4 — Mettre le site en ligne avec GitHub Pages

### 4.1 Créer ton compte et ton dépôt

1. Va sur **https://github.com** et crée un compte (**Sign up**). Ton **pseudo** apparaîtra dans l'adresse du site : choisis-le bien.
2. Une fois connecté, clique sur le **+** en haut à droite → **New repository**.
3. Remplis :
   - **Repository name** : `macinetheque`
   - Visibilité : **Public** (obligatoire pour GitHub Pages gratuit)
   - Ne coche **aucune** case (pas de README, pas de .gitignore).
4. Clique sur **Create repository**.

### 4.2 Envoyer les fichiers

1. Sur la page du dépôt vide, clique sur le lien **uploading an existing file**.
   (Si le dépôt n'est plus vide : bouton **Add file** → **Upload files**.)
2. Sur ton ordinateur, ouvre le dossier `macinetheque`, **sélectionne tout ce qu'il contient** (Ctrl+A) et **fais glisser le tout** dans la page GitHub :

   ```
   index.html   manifest.webmanifest   sw.js   README.md
   css/   icons/   js/   lib/   supabase/
   ```

   ⚠️ Glisse le **contenu** du dossier, pas le dossier lui-même : `index.html` doit se retrouver à la racine du dépôt.
3. Attends la fin de l'envoi (33 fichiers), puis clique sur le bouton vert **Commit changes**.

### 4.3 Activer GitHub Pages

1. Dans ton dépôt, clique sur l'onglet **Settings** (tout à droite ; s'il est caché, ouvre le menu **…**).
2. Dans la colonne de gauche, clique sur **Pages**.
3. Sous **Build and deployment** → **Source**, choisis **Deploy from a branch**.
4. Sous **Branch**, choisis **main** et le dossier **/ (root)**, puis clique sur **Save**.
5. Patiente une à deux minutes (jusqu'à 10 la première fois), puis recharge la page : un encadré indique **Your site is live at…** avec un bouton **Visit site**.

### 4.4 L'adresse de ton site

```
https://<ton-pseudo>.github.io/macinetheque/
```

Exemple : si ton pseudo GitHub est `leo-cine`, ton site est à l'adresse `https://leo-cine.github.io/macinetheque/`. **Note cette adresse**, tu en as besoin à l'étape suivante.

<details>
<summary>Variante pour ceux qui connaissent Git (ligne de commande)</summary>

```bash
cd macinetheque
```

```bash
git init -b main
```

```bash
git add .
```

```bash
git commit -m "MaCinéthèque"
```

```bash
git remote add origin https://github.com/<ton-pseudo>/macinetheque.git
```

```bash
git push -u origin main
```

Puis active GitHub Pages comme en 4.3.
</details>

## Étape 5 — Indiquer l'adresse du site à Supabase (liens des emails)

Les emails de **confirmation d'inscription** et de **mot de passe oublié** contiennent un lien qui doit te ramener sur ton site. Par défaut, Supabase renvoie vers `http://localhost:3000`, ce qui ne marche pas : il faut lui donner ta vraie adresse.

1. Dans Supabase, menu de gauche : **Authentication** → **URL Configuration**.
2. Dans **Site URL**, remplace le contenu par l'adresse de ton site, **avec le `/` final** :

   ```
   https://<ton-pseudo>.github.io/macinetheque/
   ```

   Enregistre (bouton **Save**).
3. Dans **Redirect URLs**, clique sur **Add URL** et ajoute ces deux lignes :

   ```
   https://<ton-pseudo>.github.io/macinetheque/
   ```

   ```
   https://<ton-pseudo>.github.io/macinetheque/**
   ```

   Enregistre.

## Étape 6 — Créer ton compte sur le site

1. Ouvre `https://<ton-pseudo>.github.io/macinetheque/`.
2. Clique sur **Créer un compte**, saisis **la même adresse email que ton compte Supabase** et un mot de passe (6 caractères minimum).
3. Ouvre l'email de confirmation envoyé par Supabase (en anglais ; regarde aussi dans les indésirables) et clique sur le lien : tu arrives sur le site, connecté.
4. Cherche un film, ouvre sa fiche, clique sur les étoiles. C'est parti.

### ⚠️ À savoir sur les emails de Supabase (offre gratuite)

Le service d'email fourni d'office par Supabase est volontairement limité :

- il n'envoie des emails **qu'aux adresses des membres de ton projet Supabase** (donc la tienne) — une autre adresse reçoit l'erreur « Email address not authorized » ;
- il est limité à **2 emails par heure**.

Pour toi tout seul, cela suffit. **Si tu veux que des amis créent aussi un compte**, le plus simple :

1. Supabase → **Authentication** → **Sign In / Providers** (ou **Providers**) → **Email**.
2. Désactive **Confirm email**, puis **Save**.

Les comptes sont alors créés sans email de confirmation. En contrepartie, le « mot de passe oublié » ne fonctionnera que pour ton adresse à toi. (Pour lever ces limites, il faudrait brancher ton propre service d'envoi d'emails — réglage « SMTP » de la partie Authentication ; cela demande un compte supplémentaire et n'est pas nécessaire pour un usage personnel.)

## Étape 7 — Installer le site sur l'écran d'accueil de l'iPhone

1. Sur l'iPhone, ouvre **Safari** et va sur `https://<ton-pseudo>.github.io/macinetheque/`.
2. Touche le bouton **Partager** (le carré avec une flèche vers le haut ; sur iOS 26, il peut être dans le menu **•••**).
3. Fais défiler et touche **Sur l'écran d'accueil**.
4. Laisse **Ouvrir comme app web** activé, puis touche **Ajouter**.
5. L'icône **MaCinéthèque** (une petite caméra) apparaît sur l'écran d'accueil. Ouvre le site depuis cette icône : il s'affiche en plein écran, comme une application (écran de démarrage, barre de navigation en bas, retour en glissant depuis le bord gauche). Ces étapes sont aussi dans **Moi → Réglages → Appli et animations**.
6. Connecte-toi une fois : tu restes connecté ensuite.

*Sur Android (Chrome) : menu ⋮ → **Ajouter à l'écran d'accueil** / **Installer l'application**. Sur ordinateur (Chrome, Edge) : icône d'installation dans la barre d'adresse.*

---

## Passer à la version 2

La version 2 ajoute la page **Pour toi** (suggestions), la notation libre des séries (série, saison ou épisode, au choix), le sélecteur de date, la confirmation en grand et le nouveau logo.

**Une seule chose à faire : coller un script SQL dans Supabase.** Il n'efface et ne modifie aucune de tes notes.

1. Ouvre ce fichier : [`supabase/migration_v2.sql`](supabase/migration_v2.sql). Sur GitHub, clique sur l'icône **Copy raw file** (deux petits carrés, en haut à droite du code).
2. Dans Supabase, menu de gauche : **SQL Editor** → **New query**.
3. Colle (Ctrl+V), puis clique sur **Run**.
4. Si un avertissement apparaît (« destructive operation »), confirme : le script contient des lignes `drop … if exists` pour pouvoir être relancé sans erreur.
5. Tu dois lire **Success. No rows returned**.
6. Recharge le site. L'onglet **Pour toi** affiche maintenant des suggestions.

Tant que ce script n'est pas collé, le site fonctionne comme avant ; seule la page **Pour toi** affiche un message d'attente. Tu peux relancer le script autant de fois que tu veux.

**Pour vérifier que tout va bien :**
- **Ma collection** montre toujours toutes tes œuvres, avec les mêmes notes.
- Dans Supabase → **Table Editor**, il y a deux nouvelles tables : `dismissed_suggestions` et `suggestions_cache`.
- La nouvelle icône (caméra) n'apparaît pas sur l'iPhone ? Supprime l'ancienne icône de l'écran d'accueil et ajoute le site à nouveau (étape 7).

## Passer à la version 3

La version 3 ajoute le **temps de visionnage** (par jour, mois, année ou depuis toujours), les **acteurs** les plus regardés et préférés, la page **Récaps** (récap du mois et de l'année en plein écran, image à partager) et la page **Réglages** (thème « Bleu givré » par défaut, 10 thèmes, couleur personnalisée, mode clair / sombre / automatique).

**Une seule chose à faire : coller un script SQL dans Supabase.** Il n'efface et ne modifie aucune de tes notes (il ajoute seulement des colonnes et quatre tables). La version 2 doit déjà être en place.

1. Ouvre ce fichier : [`supabase/migration_v3.sql`](supabase/migration_v3.sql). Sur GitHub, clique sur l'icône **Copy raw file** (deux petits carrés, en haut à droite du code).
2. Dans Supabase, menu de gauche : **SQL Editor**, puis le bouton **+** / **New query** → **Create a new snippet**.
3. Colle (Ctrl+V), puis clique sur **Run**.
4. Tu dois lire **Success. No rows returned**.
5. Recharge le site (deux fois si besoin, ou ferme et rouvre l'application sur l'iPhone).

Tant que ce script n'est pas collé, le site fonctionne : les statistiques de temps et le thème marchent déjà (le thème reste alors sur l'appareil), seules les pages **Récaps** et la partie **Acteurs** affichent un message d'attente. Le script peut être relancé sans danger.

**Pour vérifier que tout va bien :**
- **Ma collection** montre toujours toutes tes œuvres, avec les mêmes notes.
- Dans Supabase → **Table Editor**, il y a quatre nouvelles tables : `people`, `item_cast`, `recaps` et `user_settings`.
- Page **Stats** : la première ouverture complète les durées et les acteurs de tes œuvres (une barre de progression l'indique, quelques dizaines de secondes) ; ensuite tout est immédiat.
- Choisis un thème dans **Moi → Réglages** puis ouvre le site sur un autre appareil : après connexion, le même thème s'affiche.

## Passer à la version 4

La version 4 ajoute : la page **Prochainement**, la rangée **À reprendre**, les pages **acteur / réalisateur**, les **amis**, les **listes**, les **badges** et l'objectif de l'année, les **sauvegardes** (export, réimport, sauvegarde automatique, suppression du compte), les **notifications** sur l'iPhone, le **mot de passe oublié par code à 6 chiffres**, l'**import Netflix / Prime Video / Disney+** refait, et l'**administration** (tableau de bord réservé).

Tant que les étapes ci-dessous ne sont pas faites, le site fonctionne comme avant ; les nouvelles pages affichent simplement « colle supabase/migration_v4.sql ».

### 4.1 Le SQL (5 minutes, obligatoire)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v4.sql`](supabase/migration_v4.sql) → **Run** → « Success. No rows returned ». (Si Supabase prévient d'une « destructive operation », confirme : ce sont des `drop … if exists` qui permettent de relancer le script.)
3. Nouveau snippet, pour te déclarer **administrateur permanent** (remplace l'email par celui de ton compte MaCinéthèque) :
   ```sql
   insert into public.admins (user_id, permanent)
   select id, true from auth.users where email = 'ton.email@exemple.fr'
   on conflict (user_id) do update set permanent = true;
   ```
   → **Run** → « Success. 1 row affected ». (« 0 rows » = l'email ne correspond à aucun compte.)

### 4.2 L'administration
- Adresse : **https://paulinmontane.github.io/macinetheque/admin.html** (aussi : **Moi → Réglages → Mes contenus → Administration**, visible seulement pour un admin).
- Connexion avec ton email et ton mot de passe habituels.
- Onglets : **Tableau de bord** (chiffres clés, visites par jour, derniers venus, nouveaux inscrits), **Utilisateurs** (recherche, filtres, tri ; fiche de chaque compte avec **Donner / Retirer l'accès admin**, **Déconnecter partout**, **Bannir**, **Supprimer**), **Santé**, **Erreurs**, **Journal** (qui a fait quoi).
- Toi seul (admin permanent) peux nommer ou retirer un admin ; personne ne peut toucher à ton compte. Un compte qui n'est pas admin ne voit rien, même en appelant la base directement.
- Par respect de la vie privée, l'administration ne montre jamais ce que chacun regarde ou note : seulement des compteurs (visites par jour, nombre de notes).

### 4.3 Le code à 6 chiffres (mot de passe oublié)
1. Supabase → **Authentication** → **Emails** (ou **Email Templates**) → **Reset password** : remplace le contenu par celui de [`supabase/email-templates/reset-password.html`](supabase/email-templates/reset-password.html) → **Save**. (Il contient `{{ .Token }}`, le code, et garde le lien en secours.)
2. **Authentication** → **Providers** (ou **Sign In / Providers**) → **Email** : **Email OTP Expiration** = `900` (15 minutes) et **Email OTP Length** = `6` → **Save**.

### 4.4 Les vérifications de santé et les notifications
> Sur le projet MaCinéthèque, c'est **déjà fait** (fonctions déployées le 26/11/2026, tâches planifiées, clés créées par le serveur et rangées dans la table protégée `app_secrets`). Les étapes ci-dessous ne servent que pour un nouveau projet.

Ces deux fonctions tournent sur les serveurs de Supabase (gratuit).
1. **Invente un mot de passe** pour les tâches planifiées (ex. 30 lettres et chiffres au hasard) : c'est ton `CRON_SECRET`.
2. Pour les notifications, génère tes clés : sur un ordinateur avec Node, `node supabase/functions/generate-vapid-keys.mjs`. Colle la **clé publique** dans `js/config.js` (`VAPID_PUBLIC_KEY = '…'`) et garde la clé privée pour l'étape 3.
3. Supabase → **Edge Functions** → **Secrets** : ajoute `CRON_SECRET`, et pour les notifications `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (et facultatif `VAPID_SUBJECT` = `mailto:ton.email`).
4. **Edge Functions** → **Deploy a new function** → **Via Editor** : nom `health-check`, colle tout le fichier `supabase/functions/health-check/dashboard.ts` → **Deploy**. Pareil avec `send-notifications` et `supabase/functions/send-notifications/dashboard.ts`. Dans les réglages de chaque fonction, **décoche « Verify JWT »** (la fonction vérifie elle-même qui l'appelle).
5. SQL Editor : colle [`supabase/cron_setup.sql`](supabase/cron_setup.sql) après y avoir remplacé `TON-PROJET` (dans l'adresse de ton projet) et `TON-SECRET` → **Run**.
6. Vérifie : page **Administration → Santé → Lancer une vérification maintenant**. Sur l'iPhone : site ajouté à l'écran d'accueil (iOS 16.4 ou plus), **Réglages → Notifications** → active un type → autorise → **Envoyer une notification test**.

## Passer à la version 5

La version 5 (première partie) ajoute :
- **les saisons qui manquaient** : pour les séries découpées autrement sur Netflix (ex. *La Casa de Papel* en 5 « parties »), la fiche propose les deux numérotations ; tes notes suivent celle que tu choisis. Les saisons annoncées s'affichent « à venir », les épisodes spéciaux à part. S'il manque encore un épisode, tu peux l'ajouter à la main sur la fiche (il disparaît tout seul le jour où la source l'ajoute). **Moi → Réglages → Mes données → Vérifier mes séries** cherche les trous dans toutes tes séries ;
- **les animes** : recherche aussi sur MyAnimeList (titres japonais, anglais et français), étiquette « Anime », filtre « Animes » dans la collection, numérotation continue (épisode 1000 de *One Piece*), repères « Récap » et « Hors-série », films et suites liés, bouton « J'ai vu les épisodes 1 à N » ;
- **plus de vitesse** : Stats, Pour toi et Prochainement s'affichent tout de suite avec la dernière version connue, puis se mettent à jour ; les vignettes d'affiches sont ~30 fois plus légères ;
- **l'actualisation automatique** : en revenant sur le site, il se met à jour tout seul (sans recharger ni perdre ta place). Sur l'iPhone, **tire l'écran vers le bas** (la caméra du logo apparaît) ; sur ordinateur, bouton ⟳ ou Ctrl+R. Réglable dans **Réglages → Actualisation**.

### 5.1 Le SQL (2 minutes)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v5.sql`](supabase/migration_v5.sql) → **Run** → « Success. No rows returned ». Le script n'efface aucune note et peut être relancé sans danger.

Tant que ce n'est pas fait, le site marche comme avant : seuls le choix de numérotation et l'ajout d'épisodes à la main sont indisponibles (la fiche le dit), et l'actualisation relit tout au lieu d'une toute petite requête.

### 5.2 Deuxième partie : amis, profil, objectifs, notifications

La deuxième partie ajoute :
- **ton profil** (bouton **Mon profil** dans Amis ou Compte) : tes œuvres préférées, tes séries en cours, tes chiffres, tes badges, tes objectifs, et la **compatibilité** quand tu regardes le profil d'un ami ;
- **la confidentialité ami par ami** : à chaque nouvel ami (demande envoyée ou acceptée), un grand écran demande **Tout partager avec cette personne** ou **Choisir moi-même**. Tant que tu n'as pas répondu, cet ami ne voit **rien**. **Ce que mes amis voient** permet ensuite de tout régler (9 catégories, exceptions par ami, aperçu « comme un ami me voit ») ;
- **les pseudos proposés** pendant que tu tapes (amis de tes amis d'abord), le **fil de tes amis** (réactions et commentaires), **suivre** quelqu'un (s'il l'a autorisé), **bloquer** ;
- **l'écran de fin** quand tu termines une saison ou une série, des **objectifs** à toi et des **défis** entre amis ;
- **les notifications refaites** : une cloche en haut avec les 30 derniers jours, 3 notifications par jour au plus, rien entre 22 h et 8 h, regroupées, et un réglage par type.

Le SQL : colle [`supabase/migration_v5_social.sql`](supabase/migration_v5_social.sql) **après** celui de la 5.1 (même méthode), puis redéploie la fonction `send-notifications` (même méthode qu'en 4.4). Le script n'efface aucune note et peut être relancé sans danger. Tant qu'il n'est pas collé, le site marche comme avant, sans ces nouveautés.

### 5.3 Troisième partie : bannissement, suggestion de notation

La troisième partie ajoute :
- **la suggestion de notation** : sur la fiche d'une série que tu regardes, un bandeau propose la suite logique : « Tu as vu S04E04 ? » (un appui sur les étoiles, date d'aujourd'hui par défaut), puis « Noter la saison 4 ? » quand tu as fini la saison, puis « Noter la série ? ». **Plus tard** le cache jusqu'à ta prochaine visite, **Ne plus proposer pour cette série** le cache pour toujours (sur tous tes appareils). « À reprendre » sur l'accueil utilise le même calcul ;
- **un bannissement plus solide** : **Bannir…** demande une deuxième confirmation et un motif facultatif. La personne est déconnectée tout de suite, voit « Ton compte a été suspendu », ne peut plus rien lire ni écrire (même avec une connexion encore ouverte) et disparaît pour ses amis. Ses données sont gardées : **Débannir** remet tout.

Le SQL : colle [`supabase/migration_v5_admin.sql`](supabase/migration_v5_admin.sql) **après** celui de la 5.2 (même méthode). Rien n'est effacé, relançable sans danger.

### 5.4 Sécurité (audit de décembre 2026)

Un audit complet a été fait avant d'ouvrir le site à plus de monde. Il ajoute, sans rien changer à l'utilisation normale :
- **des limites anti-robots** : taille maximale de chaque texte, nombre maximal de lignes par compte (20 000 œuvres, 100 000 notes, 200 listes…), au plus 20 commentaires par 10 minutes, 100 demandes d'amis par jour, et un journal d'erreurs qu'un robot ne peut plus remplir. Un robot ne peut donc plus remplir la base gratuite (500 Mo) ni inonder les autres. Si une limite est atteinte, le site affiche « Limite atteinte : réessaie plus tard » ;
- **des portes fermées par défaut** : un visiteur non connecté n'a plus aucun droit sur les tables, les fonctions internes ne sont plus appelables de l'extérieur, et toute future table ou fonction naît fermée ;
- **plus de vie privée** : personne ne peut plus demander à la base « ces deux personnes sont-elles amies ? » ou « l'une a-t-elle bloqué l'autre ? » pour deux autres comptes ;
- **les caches partagés protégés** (traductions, acteurs) : la base note en secret qui a ajouté quoi ; **bannir** un compte efface ses ajouts (ils se reremplissent tout seuls, correctement) ;
- **une règle de sécurité du navigateur** (« Content-Security-Policy ») : le site n'exécute que ses propres scripts et ne parle qu'à Supabase et aux sources de films ; il refuse aussi de s'afficher dans la page d'un autre site (piège au clic).

Le SQL : colle [`supabase/migration_v5_securite.sql`](supabase/migration_v5_securite.sql) **après** celui de la 5.3 (même méthode). Rien n'est effacé, relançable sans danger. Tant qu'il n'est pas collé, le site marche comme avant.

Le rapport détaillé (ce qui a été testé, ce qui reste à décider) n'est pas dans ce dépôt, qui est public : il a été remis à part.

### 5.5 Captcha anti-robots et mots de passe (décembre 2026)

- **Captcha** (Cloudflare Turnstile, gratuit) sur la connexion, l'inscription, « mot de passe oublié » et la page d'administration. Il est presque invisible : une case « Je ne suis pas un robot » n'apparaît que si Cloudflare a un doute. Il empêche un robot de créer des comptes en masse, d'essayer des mots de passe en boucle ou de déclencher des emails (Supabase n'en envoie que 2 par heure en tout).
- **Nouveaux mots de passe : 8 caractères minimum.** Les comptes créés avant avec 6 ou 7 caractères se connectent toujours normalement : personne n'est obligé de changer.
- **Changer son mot de passe** (page Compte) demande maintenant **le mot de passe actuel**. « Mot de passe oublié » marche comme avant (le code reçu par email suffit).
- **Caches partagés** : dans l'administration, la fiche d'un compte montre ses « ajouts aux caches partagés » et un bouton **Effacer ses ajouts aux caches** (par exemple de fausses traductions), sans le bannir.

Réglages (déjà faits pour ce site ; à refaire seulement si tu recrées le projet) :
1. Sur [dash.cloudflare.com](https://dash.cloudflare.com) → **Turnstile** → **Add widget** : domaine `paulinmontane.github.io`, mode **Managed**. Copie la **clé du site** dans `js/config.js` (`TURNSTILE_SITE_KEY`, elle est publique).
2. Dans Supabase → **Authentication** → **Attack Protection** : active **Enable Captcha protection**, choisis **Turnstile** et colle la **clé secrète** (jamais dans le code).
3. Dans Supabase → **Authentication** → **Providers** → **Email** (ou **Sign In / Providers**) : **Minimum password length** = 8 et active **Require current password when updating**.
4. Colle [`supabase/migration_v5_securite2.sql`](supabase/migration_v5_securite2.sql) **après** celui de la 5.4.

Attention : si Cloudflare est en panne, on ne peut plus se connecter ni s'inscrire (les personnes déjà connectées ne voient aucune différence). Pour couper le captcha en urgence : décoche **Enable Captcha protection** dans Supabase.

## Passer à la version 6

La version 6 est faite en plusieurs missions. La **mission 1** ajoute :
- **un import sans doublon** : quand tu importes une sauvegarde (**Moi → Réglages → Mes données → Importer une sauvegarde**, ou **Restaurer**), le site reconnaît chaque film ou série par son **identifiant** (celui de Wikidata, d'iTunes, de TVMaze…) et jamais par son nom seul. Deux films qui portent le même nom mais pas la même année (*Dune* 1984 et *Dune* 2021) restent deux œuvres. Un écran de vérification annonce **« 12 notes : 3 nouvelles, 8 déjà présentes, 1 différente »** avant que tu valides. Si une note, un commentaire ou une date n'est pas pareil dans ton compte et dans le fichier, tu choisis : **garder la plus récente** (choix par défaut), **garder la mienne** ou **prendre celle du fichier**. Quand une note va être remplacée, le site fait **d'abord une sauvegarde de sécurité** de ton compte (elle apparaît dans « Sauvegardes automatiques »). Réimporter le même fichier ne change rien, et rien n'est jamais supprimé ;
- **un « Pour toi » plus juste** : le profil de goûts tient compte de ta façon de noter (si tu notes tout 4★, un 4★ n'est plus un coup de cœur), oublie lentement les vieilles notes, ne se laisse pas emporter par un seul film, compte les séries abandonnées comme un signal négatif, et la liste est variée (plusieurs genres, pas dix films du même réalisateur). **Chaque suggestion donne jusqu'à deux raisons**, et **Pourquoi ?** montre ce qui a compté en pourcentages. Une suggestion sur huit, **« Sors de ta zone »**, est très appréciée du public mais loin de tes habitudes ;
- **de vraies réactions** : sur chaque suggestion, **Réagir** propose **Pas intéressé**, **Pas mon genre** (moins de ce genre), **Plus comme ça** et **Vu, je ne note pas** ; une barre **Annuler** reste 8 secondes. **Mes refus** (lien en haut de Pour toi) liste tout ce que tu as écarté, avec **Annuler le refus** ;
- **« Mes amis ont aimé »** : une section à part (onglet à côté de **Suggestions**) avec ce que tes amis ont noté 4 ou 5★ et que tu n'as pas vu. Elle dit **qui** l'a aimé (« Romain et Léa : 5★ ») et signale quand un ami qui te ressemble n'a **pas** aimé. Seuls les amis qui partagent leurs notes avec toi y figurent. **Avis des amis** : *Coupé*, *Faible* (amis très proches de tes goûts), *Normal*, *Fort* (tous). **Pour toi** ne dépend plus que de **tes** goûts.

Pas dans la mission 1 : les notes de TMDB et le bouton « note prévue » (missions suivantes).

La **mission 2** rend le site **plus rapide et plus fluide**, surtout sur téléphone en 4G lente et avec un compte très rempli (1 560 œuvres, 10 946 notes, 12 amis dans nos tests). Rien ne change à l'écran, tout va plus vite :
- **le site démarre avec deux fois moins de code** (210 Ko au lieu de 394 Ko) : les pages (Stats, Amis, Réglages…) ne sont chargées qu'à la première visite, puis préchargées en arrière-plan sans te gêner ; **la police est hébergée sur le site** (plus de connexion à Google Fonts). Page de connexion, 1re visite, iPhone en 4G lente : **4,1 s → 2,6 s**, ordinateur : **0,9 s → 0,3 s** ;
- **les affiches ne se téléchargent plus toutes d'un coup** : avant, revenir sur le site faisait **1 391 requêtes** (882 Ko, surtout des affiches) ; maintenant seulement ce qu'on voit à l'écran (33 requêtes). Retour sur le site avec un compte rempli sur iPhone : **4,9 s → 2,5 s** ;
- **la collection et « À voir » s'affichent par paliers** (60 titres, puis la suite pendant que tu défiles) : 12 400 éléments à dessiner → 700. Filtrer, trier, revenir à « Tout » : **de 0,2 à 0,7 s → moins de 0,1 s** ;
- **les données se chargent en parallèle** (les 11 000 notes arrivent par paquets simultanés), la page d'une liste demande tout en même temps (0,9 s → 0,4 s), l'import écrit les dates en groupe ;
- **« Mes amis ont aimé »** : le calcul comparait chaque note de chaque ami à chacune des tiennes (4 millions de comparaisons avec 12 amis) : de **0,8 à 6,4 s → 0,1 s**, avec exactement les mêmes résultats.

Détail, méthode et mesures page par page : voir « Vitesse et fluidité » plus bas et `tests/perf/RESULTATS.md`.

### 6.1 Le SQL (2 minutes)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v6_suggestions.sql`](supabase/migration_v6_suggestions.sql) (**après** celui de la 5.5) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.

Tant que ce n'est pas fait, le site marche comme avant : seul **Pas intéressé** est proposé (pas les autres réactions) et « Mes amis ont aimé » garde l'ancien calcul de compatibilité.

### 6.2 Le SQL de la mission 2 (1 minute, conseillé)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v6_vitesse.sql`](supabase/migration_v6_vitesse.sql) (**après** celui de la 6.1) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.

Il remplace le calcul de « Mes amis ont aimé » par une version bien plus rapide (mêmes résultats) et ajoute 6 index conseillés par Supabase (recherches côté « destinataire » des amitiés, partages, blocages, listes et défis : invisible avec quelques comptes, utile avec des milliers). Tant que ce n'est pas fait, tout marche ; seule la page « Mes amis ont aimé » reste lente quand on a beaucoup de notes et d'amis.

La **mission 3** ajoute **TMDB** (The Movie Database), une source gratuite de **thèmes**, de **notes du public** et de **plateformes de streaming**. Elle est **facultative** : tant que tu n'as pas mis de clé TMDB (6.4), le site marche **exactement comme avant** (aucune requête vers TMDB, aucun écran en plus).
- **Pour toi comprend maintenant les thèmes** : chaque film ou série que tu as notés reçoit ses *mots-clés* TMDB (« voyage dans le temps », « huis clos », « braquage »…). Le site apprend **les thèmes que tu aimes** (les thèmes rares comptent plus que les thèmes qu'on trouve partout) et les compare à ceux des suggestions : raison affichée **« même thème : voyage dans le temps »** (traduite en français), critère **Thèmes** dans **Pourquoi ?**. Les suggestions tiennent aussi compte de la **note du public** (corrigée par le nombre de votes : un 9,5 avec 3 votes ne passe pas devant un 8,4 avec 25 000 votes) ;
- **de nouvelles idées viennent de TMDB** : les œuvres proches de tes films préférés, les œuvres de tes thèmes préférés, les mieux notées de tes genres. Chaque idée est ramenée à une œuvre que le site connaît déjà (film → identifiant Wikidata, série → TVMaze), donc notes, liste « à voir » et amis restent cohérents ; une œuvre sans identité connue n'est jamais proposée ;
- **des rangées d'affiches** au-dessus de la liste : **« Parce que tu as aimé *Interstellar* »** (jusqu'à 3), **« Dans tes thèmes préférés »** et **« Pépites peu connues »** (très bien notées mais peu votées). Une œuvre n'est que dans une rangée ;
- **« Choisis 5 films ou séries que tu adores »** : pour qui a **moins de 10 notes**, une grille d'affiches très connues (filtrable par genre) donne un premier profil. Chaque choix compte comme un « Plus comme ça », pèse moitié moins à 10 notes et plus rien à 40. Affiché **une seule fois** (**Passer** pour l'ignorer) ;
- **« Où regarder en France »** sur chaque fiche : **Abonnement** (Netflix, Prime Video, Disney+, Canal+…), **Gratuit**, **Location**, **Achat**, avec la date de vérification ; rien de connu → **« Disponibilité inconnue »** (jamais une information devinée). Données fournies par **JustWatch** (mention obligatoire, affichée) ;
- **Réglages → Mes plateformes** : touche les plateformes que tu as. Dans **À voir**, chaque carte montre où l'œuvre est disponible et le bouton **« Seulement ce que je peux regarder »** ne garde que ce qui passe par tes abonnements ou qui est gratuit ;
- **Réglages → À propos et sources** : les mentions obligatoires de TMDB (logo + « This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. ») et de JustWatch.

Pas dans la mission 3 : le bouton « note prévue » et les 9 idées bonus (missions suivantes).

### 6.3 Le SQL de la mission 3 (1 minute, nécessaire pour les thèmes)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v6_tmdb.sql`](supabase/migration_v6_tmdb.sql) (**après** ceux de 6.1 et 6.2) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.

Il crée la table `item_tmdb` (une ligne par œuvre : identifiant TMDB, thèmes, note du public), **privée à chaque compte** (sécurité par ligne : personne d'autre ne voit tes lignes, `anon` n'a aucun droit, limite de 20 000 lignes). Elle est séparée de la table `items` exprès : `items` est lue en entier à chaque ouverture du site, les thèmes ne sont lus que dans **Pour toi**, et la vitesse de la mission 2 ne change donc pas.
Sans ce SQL (ou sans clé), **Pour toi** marche comme avant, sans thèmes ; **Où regarder** et **Mes abonnements** marchent quand même.

### 6.4 Obtenir ta clé TMDB (5 minutes, gratuit)
1. Va sur **https://www.themoviedb.org** → **Join TMDB** (créer un compte) → vérifie ton email (clique le lien reçu), connecte-toi.
2. Clique sur ta **photo ou ta lettre** en haut à droite → **Settings** (Paramètres) → dans le menu de gauche, **API**.
3. Clique **Create** (ou « Request an API key ») → choisis **Developer** → accepte les conditions (**Accept**).
4. Remplis le formulaire : *Type of use* : **Personal** ; *Application name* : **MaCinéthèque** ; *Application URL* : **https://paulinmontane.github.io/macinetheque/** ; *Summary* : « Site personnel pour noter mes films et mes séries, usage non commercial » ; adresse et nom : les tiens. **Submit**.
5. Sur la page **API**, copie la **« API Key »** : ce sont **32 lettres et chiffres** (par exemple `a1b2c3…`). **Pas** le long « API Read Access Token » (il commence par `eyJ…`).
6. Dans le fichier [`js/config.js`](js/config.js), à la ligne `export const TMDB_API_KEY = '';`, colle ta clé **entre les apostrophes**, puis enregistre (**Commit changes** sur GitHub). Le site est mis à jour une à deux minutes plus tard. (Si tu colles par erreur le long jeton `eyJ…` ou une clé incomplète, le site ne plante pas : il fait comme s'il n'y avait pas de clé, et la console du navigateur le signale.)

Quelques points à savoir : cette clé sera visible publiquement dans le code du site, comme la clé Supabase « publishable » (c'est normal pour TMDB, qui l'autorise dans un site web, mais ne la partage pas ailleurs) ; elle est gratuite pour un usage non commercial **à condition d'afficher l'attribution TMDB**, ce que fait **Réglages → À propos et sources** ; relis les conditions d'utilisation de TMDB quand tu crées la clé. Si la clé est refusée ou TMDB est en panne, le site continue sans (messages clairs, aucune erreur).

La **mission 4** ajoute les **9 idées bonus** de la V6. Aucune n'a besoin de la clé TMDB (sauf les plateformes, idée 3) :
1. **« Ce soir, je regarde… »** : dans **Pour toi**, le bouton **Ce soir…** ouvre des choix rapides : **Moins de 1 h 40**, une humeur (**Rire**, **Frissons**, **Réfléchir**, **Réconfort**), **Seul** ou **À plusieurs**. La liste est **réordonnée** (ce qui correspond passe devant, dans l'ordre de tes goûts) ; « Moins de 1 h 40 » retire les films trop longs (un épisode de série compte comme court). Rien n'est enregistré.
2. **La suite de ce que tu regardes** (nouvel onglet **Explorer**) : le prochain épisode de tes séries en cours (« Nouvelle saison : S02E01 »), puis les **suites, préquelles et sagas** de tes films notés 4★ ou plus (« Suite de *Dune* », « Saga *Harry Potter* »), venues de Wikidata.
3. **Disponible où ?** (avec TMDB) : chaque suggestion montre les logos de ses plateformes en France, et l'interrupteur **Seulement sur mes plateformes** (si tu as choisi tes abonnements dans les Réglages) ne garde que ce que tu peux regarder (tes abonnements, ou gratuit).
4. **Prochaines sorties de tes réalisateurs et acteurs préférés** : dans **Prochainement**, une section avec leurs prochains films annoncés (« Nouveau film de Denis Villeneuve », « En 2028 » quand seule l'année est connue). **À voir** sert de rappel : tu es prévenu le jour de la sortie (notification « sorties de ta liste à voir »). Les nouvelles saisons de tes séries y étaient déjà.
5. **Pépites par pays et par époque** (Explorer) : « Cinéma coréen que tu pourrais aimer », « Classiques des années 70 »… seulement si tes notes désignent un pays (hors États-Unis) ou une décennie d'avant 2000 que tu aimes (au moins 2 œuvres).
6. **Soirée à deux** (en haut de **Mes amis ont aimé**) : choisis un ami, **Trouver** : des idées prises dans ta liste « À voir » et tes suggestions, qui collent aussi aux goûts de ton ami (« très bon accord avec les goûts de Léa »). **Ses notes restent privées** : la base calcule un niveau d'accord par œuvre et le site ne reçoit que ce niveau. Ce qu'il a déjà vu est retiré seulement s'il te montre ses notes. S'il ne te les montre pas, seules ses grandes tendances comptent (un genre qu'il a noté au moins 3 fois, un réalisateur au moins 2 fois) et l'accord est arrondi à 5 près : impossible de retrouver la note d'une œuvre précise en essayant des œuvres inventées.
7. **Ta playlist du week-end** (Explorer) : 3 idées variées (un film court, un grand film, une série), **la même toute la semaine** et sur tous tes appareils, **renouvelée chaque vendredi**. **À voir** / **Déjà vu → noter** sur chaque carte.
8. **Ma carte des goûts** (lien en haut de **Pour toi** et en bas d'**Explorer**) : tes genres, thèmes, réalisateurs, acteurs, pays et époques préférés, avec une barre chacun, et ce que tu aimes moins. **Retirer** (✕) : il ne compte plus du tout dans tes suggestions ; **Remettre** pour l'annuler.
9. **Rattrapage** (Explorer) : « Il te reste 4 films de Denis Villeneuve à voir », « … avec Léa Seydoux … » : les films déjà sortis de tes réalisateurs et acteurs préférés que tu n'as pas vus, les plus récents d'abord.

Pour aller vite : les sections d'Explorer qui interrogent Wikidata ne partent qu'en arrivant à l'écran, et leurs réponses sont gardées quelques jours dans le navigateur (2e visite : aucune requête). Le démarrage du site ne charge que 2,7 Ko compressés de plus. Si Wikidata ne répond pas, chaque section le dit et les autres s'affichent quand même.

### 6.5 Le SQL des idées bonus (1 minute, pour « Soirée à deux »)
1. Supabase → **SQL Editor** → **+** → **Create a new snippet**.
2. Colle tout le fichier [`supabase/migration_v6_bonus.sql`](supabase/migration_v6_bonus.sql) (**après** ceux de 6.1, 6.2 et 6.3) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.

Il ajoute la fonction `duo_match` : entre amis seulement (ni bloqués, ni bannis), au plus 80 œuvres et 60 recherches par heure, ami avec au moins 5 notes. Sans ce SQL, tout marche, et **Soirée à deux** explique ce qu'il manque.

### 6.6 Après la V6 : 5 améliorations (rien à coller)
Aucun SQL, aucune clé : il suffit de fusionner (après la vérification complète de la V6).
- **Le site s'ouvre tout de suite, même avec un compte très rempli, sur téléphone comme sur ordinateur** : une copie de tes données (œuvres, notes, « à voir », réglages) est gardée **sur l'appareil**, dans le navigateur. Au retour, ta collection s'affiche aussitôt avec cette copie, puis le site demande à Supabase **seulement ce qui a changé** (une petite question « quoi de neuf ? », puis les lignes ajoutées, modifiées ou supprimées). Une note donnée sur un autre appareil apparaît quelques secondes plus tard, et aussi quand tu reviens sur l'onglet (après 15 s d'absence au lieu d'une minute). Pendant cette vérification, une note que tu donnes attend son tour : rien n'est écrasé. Sans réseau : « Hors connexion : tes données de ta dernière visite ». **Se déconnecter efface la copie** de l'appareil, et un autre compte sur le même appareil ne voit jamais la tienne. iPhone en 4G lente, compte de 1 560 œuvres et 10 946 notes : retour sur le site **2,9 s → 1,0 s** (6 Ko téléchargés au lieu de 266 Ko ; ordinateur 0,43 s → 0,26 s).
- **Prochainement plus rapide** : quand tu reviens plus tard, une seule question à TVMaze (« quelles séries ont changé ? ») remplace une question par série : **11,4 s → 2,1 s** (ordinateur 3,9 s → 0,3 s) ; 1re ouverture **9,1 s → 5,7 s** (ordinateur 3,8 s → 1,9 s) (programmes web des plateformes mondiales, américaines et britanniques seulement : 40 % de données en moins ; la page se redessine moins souvent, ce qui bloquait le téléphone).
- **Recherche plus rapide** : taper un titre puis **Entrée** reprend les recherches déjà lancées par la barre au lieu de tout recommencer, et les affiches ne sont chargées qu'à l'approche de l'écran : **3,5 s → 2,1 s** (ordinateur 1,6 s → 0,7 s).
- **Import plus rapide** : 5 titres cherchés à la fois au lieu de 2, sans dépasser les limites de TVMaze (2 demandes à la fois) et de Wikidata (4) : fichier Netflix de 5 000 lignes **11,8 s → 6,8 s** (ordinateur 6,6 s → 3,3 s).
- **Pour toi (avec TMDB) : plus de doublon** entre les rangées d'affiches et la liste : les 6 meilleures idées restent dans la liste (avec leurs raisons et leurs boutons), les rangées choisissent parmi les autres, et la liste ne reprend jamais ce que les rangées montrent.
- **« Ce soir… » → Seul sert enfin à quelque chose** : il met en tête les séries et les histoires qu'on savoure seul (drames, thrillers, policiers, horreur, documentaires, science-fiction…) et fait passer après les films familiaux ; une phrase le dit (« 12 idées à savourer seul en tête de liste »). Comme **À plusieurs**, il ne retire rien de la liste.

Les temps sont mesurés avec des sources de films simulées qui répondent **comme les vraies** (même taille et même délai, mesurés sur TVMaze et Wikidata le 10/12/2026). Les anciennes mesures de Prochainement (7,5 s) et de l'import (43 s) venaient de réponses simulées trop grosses ou vides : avec des réponses réalistes, l'ancien site mettait 9,1 s et 11,8 s.

## Passer à la version 7

### 7.1 Les demi-étoiles (1 minute, SQL à coller)
Tu peux maintenant noter **3,5 ★** : appuie sur la **moitié gauche** d'une étoile pour une demi-étoile, sur la moitié droite pour l'étoile entière. Tes anciennes notes (1 à 5) restent exactement comme elles sont.
1. Supabase → **SQL Editor** → **New query**.
2. Colle tout le fichier [`supabase/migration_v7_demi_etoiles.sql`](supabase/migration_v7_demi_etoiles.sql) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.
3. Recharge le site : les demi-étoiles apparaissent.

**Si tu mets le code en ligne avant de coller le SQL**, le site marche quand même : les étoiles restent entières (une note à demi-étoile déjà enregistrée s'affiche normalement). Le SQL fait passer la colonne des notes d'un entier à un nombre à une décimale (règle : de 0,5 à 5 par pas de 0,5), met à jour les petites fonctions qui renvoient une note aux amis et recrée la vue de l'administrateur.

### 7.2 Le nouveau design sobre (1 minute, SQL conseillé)
Le site passe en **noir, blanc et gris**, sans aucune couleur d'accent, et **sans emojis** (des icônes fines au trait à la place, y compris l'icône de l'application). Ce qui change :
- **Barre du bas à 5 onglets** : Collection, Pour toi, Amis, Stats et **Moi**. « Moi » remplace l'engrenage et le bonhomme d'en haut, et a 2 onglets : **Réglages** (tous les paramètres de l'appli : mon espace, apparence, notifications, objectif, statistiques, actualisation, abonnements, compte, mes données, à propos) et **Profil** (uniquement ce que tes amis voient de toi, et ce que tu partages).
- **Page Amis aérée et triée** : en haut l'ami qui te partage tout, en bas celui qui ne te partage rien ; les infos de confidentialité sont en petit ; **Retirer** et **Bloquer** sont rangés derrière « … ».
- **Ton thème passe une fois à « Noir et blanc »** (ton mode sombre / clair / automatique est gardé). Les anciens thèmes de couleur restent au choix : **Moi → Réglages → Apparence**, dans le bandeau qu'on fait défiler.

Pour le tri de la page Amis, colle [`supabase/migration_v7_design.sql`](supabase/migration_v7_design.sql) (Supabase → **SQL Editor** → **New query** → coller → **Run**). Il n'ajoute qu'une petite fonction et ne touche à aucune donnée ; relançable sans danger. **Sans lui, le tri marche quand même**, un peu plus lentement (le site lit le profil de chaque ami).

### 7.3 Gestes et transitions « façon iPhone » (rien à coller)
Le site se manie maintenant comme une appli de l'iPhone, avec des animations fluides (60 images par seconde) :
- **Pages qui glissent** : une page ouverte « par-dessus » (une catégorie des Réglages, une liste…) arrive de la droite ; **‹ Retour** la renvoie à droite. Changer d'onglet : un fondu très court.
- **L'affiche qui s'agrandit** : touche une affiche, elle grandit jusqu'à devenir la fiche ; au retour, elle retourne se ranger dans sa carte. La fiche se prépare dès que ton doigt touche l'affiche (elle s'ouvre déjà remplie).
- **Retour en glissant depuis le bord gauche** de l'écran (appli installée sur l'écran d'accueil ; dans Safari, c'est le geste de Safari) : la page d'avant apparaît dessous et suit ton doigt.
- **Fiche tirée vers le bas** (tout en haut de la fiche) : elle se referme, l'affiche retourne dans sa carte.
- **Appui long sur une affiche** : un menu rapide flouté (ouvrir la fiche, noter, ajouter à / retirer de À voir, partager avec le menu de partage du téléphone).
- **Glisser une carte** (Pour toi, À voir) : **vers la gauche = retirer** (« Pas intéressé », ou retirer de À voir), **vers la droite = À voir**. Un bandeau **Annuler** apparaît quelques secondes.
- **Glisser le doigt sur les étoiles** pour choisir la note (demi-étoiles comprises).
- **Panneaux** (noter, nouvelle liste, résumé…) : ils montent du bas ; on les ferme en les tirant vers le bas, et le **retour** du téléphone les ferme au lieu de quitter la page.
- **Onglet touché une 2e fois** ou **barre du haut touchée** : retour en haut de la page. Boutons qui « s'enfoncent » au toucher, plus de zoom involontaire dans les champs, plus de rebond qui fait sortir la page.
- **Appli installée** : écran de démarrage clair ou sombre (selon ton iPhone), ouverture animée (moins d'une demi-seconde). **Moi → Réglages → Appli et animations** explique comment l'installer et permet de choisir les animations : *Automatiques* (par défaut : de simples fondus si le téléphone a du mal à suivre, ou si « Réduire les animations » est activé dans les réglages de l'iPhone), *Complètes* ou *Légères*.
- **Vibrations : pas possibles sur iPhone.** Safari ne donne aucun accès au vibreur (et l'astuce qui le permettait a été fermée par Apple dans iOS 26.5) : cette partie n'a pas été ajoutée (à revoir en V8). « Glisser entre les onglets » n'a pas été ajouté non plus : il se battrait avec le glisser des cartes.

### 7.4 Statistiques en onglets et « Ton année ciné » (rien à coller)
La page **Stats** est rangée en 6 onglets (fais-les défiler sur téléphone) ; la période (jour, semaine, mois, année, depuis toujours), **Films / Séries** et **le genre** s'appliquent à tous les onglets :
- **Résumé** : temps de visionnage, compteurs, objectif de l'année et **« À ce rythme »** (combien de films au 31 décembre).
- **Temps** : **calendrier** des 12 derniers mois (un carré par jour, plus il est clair plus tu as regardé ; touche un carré pour voir le jour), temps par jour de la semaine, **plus longue série de jours d'affilée**, « tu regardes surtout le… », plus gros mois.
- **Notes** : répartition, et **Toi contre le public** (ta note moyenne contre celle de TMDB ramenée sur 5 : « plutôt généreux / sévère », avec les films où tu diffères le plus). Il faut au moins 5 films avec la note du public ; sans la migration TMDB, ce panneau n'apparaît pas.
- **Goûts** : **carte (radar) de tes genres**, genres, réalisateurs, décennies, pays, acteurs.
- **Amis** : **compatibilité de goûts** avec chaque ami (100 % = mêmes notes sur vos films en commun), seulement avec les amis qui partagent leurs notes (les autres sont comptés à part, sans rien montrer d'eux). **Classement entre amis** (films vus dans l'année) : seulement si tu l'as activé dans **Profil › Fin d'année**, et seulement en **décembre**.
- **Records** : film le plus long, le plus ancien, le mieux et le moins bien noté, série la plus « bingée », jour record, plus gros mois.
- **Partager cette stat en image** (bas de page) : une image carrée noir et blanc de la stat de l'onglet ouvert (temps total, série de jours, note moyenne, genre n°1, ami le plus proche, film le mieux noté), envoyée avec le menu de partage de l'iPhone. **Tes stats restent privées** : rien n'est envoyé nulle part, et tes amis ne voient que ce que tu coches dans Profil.

**Ton année ciné** (l'ancien « récap de l'année ») est maintenant une **option, désactivée au départ** : **Moi → Réglages → Statistiques** → « Ton année ciné ». Activée, le bilan apparaît dans **Récaps** (et la bannière de l'accueil) à partir du 1er décembre ; désactivée, la page Récaps dit simplement qu'il est prêt et propose de l'activer. Il se lit en « stories » plein écran : touche à droite / à gauche, ou les boutons **Retour** et **Suivant** en bas ; nouvel écran **Ton meilleur ami ciné** (l'ami dont les goûts te ressemblent le plus, s'il partage ses notes et que vous avez au moins 3 films notés en commun). Les récaps des mois, eux, restent toujours disponibles.

### 7.5 « Ce soir », listes partagées aux amis, alertes, badges, hors ligne (1 minute, SQL conseillé)
1. Supabase → **SQL Editor** → **New query**.
2. Colle tout le fichier [`supabase/migration_v7_partage.sql`](supabase/migration_v7_partage.sql) → **Run** → « Success ». Rien n'est effacé, relançable sans danger.

Ce qu'il change : une liste ne se partage plus que **à des amis inscrits** (fin du lien public : un ancien lien affiche « Lien plus valide »), l'ami qui reçoit une liste est prévenu, les **alertes de plateforme** peuvent être envoyées, et « Ce soir » **entre potes** sait ce que tes amis ont déjà vu (seulement s'ils partagent leurs notes). **Sans ce SQL, le site marche quand même** : « Ce soir » seul, badges, hors ligne fonctionnent ; les alertes ne partent pas et l'ancien lien public reste ouvert jusqu'au collage.

### 7.6 Juridique, anti-copie, admin « Aujourd'hui », notifications (1 minute, SQL conseillé)
1. Supabase → **SQL Editor** → **New query**.
2. Colle tout le fichier [`supabase/migration_v7_admin.sql`](supabase/migration_v7_admin.sql) → **Run** → « Success ». Rien n'est effacé, relançable sans danger (après `migration_v7_partage.sql`).
3. Facultatif : redéploie la fonction **send-notifications** (Supabase → Edge Functions) avec le nouveau `supabase/functions/send-notifications/handler.js` : c'est elle qui corrige « aucune notification en vrai ».
4. Facultatif : mets une adresse de contact dans `js/config.js` (`CONTACT_EMAIL`), de préférence une adresse faite exprès pour le site.

Ce qu'il change : l'administration s'ouvre sur **Aujourd'hui** (bonjour, visites, ajouts et notes du jour comparés à hier, « Quand ils viennent » heure par heure, **derniers ajouts** du site sans dire qui les a faits, état des notifications), les erreurs sont **regroupées** avec une courbe sur 14 jours, et les **alertes copie** sont en place (Journal + notification). **Sans ce SQL, le site marche** : l'admin garde ses anciens onglets et affiche « colle migration_v7_admin.sql » à la place des nouveautés.

**Vérification de la base (18/12/2026)** : `supabase/migration_v7_nettoyage.sql` (collé en prod, relançable, ne supprime rien) ajoute 2 index sur des clés étrangères et fait ignorer au journal d'erreurs l'avertissement inoffensif « ResizeObserver loop… » (41 des 46 erreurs affichées). Contrôles faits : RLS active sur les 40 tables, tâches planifiées OK, aucune orpheline, chiffres de la page Statistiques = chiffres de la base (96 notes dont 1 « vu sans note », moyenne 3,87).

Sans rien coller, tout de suite en ligne : pages **Conditions d'utilisation**, **Vie privée** et **Mentions légales** (sous l'écran de connexion et dans Réglages → À propos), phrase d'accord à l'inscription (moins de 15 ans : accord d'un parent), licence « tous droits réservés » (`LICENSE`), filigrane, consignes aux IA, site caché des moteurs de recherche et des robots d'IA, verrou d'adresse (`ALLOWED_HOSTS` dans `js/config.js` : une copie hébergée ailleurs affiche « Copie non autorisée »).

**Passer le dépôt GitHub en privé** : avec le compte GitHub gratuit, GitHub Pages ne marche qu'avec un dépôt **public** — passé en privé, le site serait coupé. Deux solutions : (a) **GitHub Pro gratuit avec GitHub Education** (lycéen, 13 ans et plus, avec un certificat de scolarité ou ta carte de lycéen : https://education.github.com/pack) — même adresse, rien d'autre à changer ; (b) Cloudflare Pages (gratuit, dépôt privé possible) — mais nouvelle adresse : réinstaller l'appli sur les téléphones, réactiver les notifications, changer les adresses dans Supabase et Turnstile, et ajouter l'adresse à `ALLOWED_HOSTS`.

### 7.7 Animations d'ajout et « Affiner mon classement » (rien à coller)
Aucun SQL : tout est déjà en ligne. Le classement affiné est gardé dans tes préférences (table `user_settings`, en place depuis la V4).
- **Quand tu ajoutes une œuvre** (une note, « vu », « À voir ») : plus de grand écran au milieu. Le bouton (ou les étoiles) se change en **coche** qui se dessine, l'**affiche file vers l'onglet** (Collection, ou Pour toi pour « À voir ») qui fait un petit saut avec « +1 », et un **bandeau flouté** en bas dit « Ajouté à ta collection · **Annuler** » puis disparaît seul. Chaque mouvement dure moins de 0,4 s. Le grand écran « Film terminé ! » ne s'affiche plus après chaque film (les fins de saison et de série, oui).
- **Au choix** : **Moi → Réglages → Appli et animations → Après un ajout** : **Légère** (par défaut), **Bandeau seul** ou **Grand écran** (l'ancienne confirmation), avec **Voir l'aperçu**. Réglage « Réduire les animations » de l'iPhone : seulement le bandeau.
- **Affiner mon classement** : après avoir noté un film ou une série, si d'autres ont la même note, un encadré sobre demande « **Tu as préféré lequel ?** » (3 questions au plus, **Passer**, **Ne plus proposer**). Page complète : **Moi → Réglages → Mes contenus → Affiner mon classement** (ou le lien sur la Collection) : tes œuvres note par note dans l'ordre, **Affiner** pour classer la suivante, recherche pour replacer une œuvre à la main, et l'option pour ne plus le proposer. Le tri **« ma note »** de la Collection suit ce classement à note égale.

### 7.8 Animations plus fluides sur iPhone (rien à coller)
Aucun SQL, aucun réglage : tout est en ligne. Ce qui change quand tu notes ou ajoutes un film :
- **Tout est joué par la puce graphique de l'iPhone**, même quand le téléphone travaille (avant, Safari laissait nos « ressorts » au processeur principal : les animations saccadaient dès que la page avait du travail, et ne dépassaient pas 60 images/s sur l'écran 120 Hz).
- **La coche répond au moment même où tu touches** (avant : elle attendait la réponse du serveur, environ 0,3 s en 4G). Si le serveur refuse, la coche s'efface et le bouton revient comme avant.
- **Plus rien ne saute** : les étoiles restent à leur place, le bouton « À voir » garde sa largeur (la rangée de boutons ne se réorganise plus), et l'encadré « Tu as préféré lequel ? » s'ouvre en faisant glisser la suite de la fiche.
- **Le mode économie d'énergie de l'iPhone** (30 images/s) ne fait plus passer le site en « effets allégés » par erreur.

### 7.9 Sauvegarde avant la V8 (rien à coller pour l'instant)

La marche à suivre pour sauvegarder et revenir en arrière est dans [`supabase/sauvegarde/RETOUR.md`](supabase/sauvegarde/RETOUR.md). La copie de la base se fait juste avant le premier SQL de la V8. Tests (pile locale) : `node tests/sauvegarde/db.test.mjs`, `bash tests/sauvegarde/code.test.sh`, `node tests/sauvegarde/site.test.mjs`.

## Passer à la version 8

La version 8 arrive en plusieurs missions. Le site marche à chaque étape, même avant de coller le SQL : les nouveautés qui en dépendent restent simplement cachées.

### 8.1 Notifications et santé du site

**Déjà en ligne, sans rien coller** : les interrupteurs de **Réglages → Notifications** rangés par thème (Cinéma, Amis, Mes rappels, MaCinéthèque ; toucher un nom ouvre sa fréquence et ses détails), la petite bulle quand une notification arrive pendant que tu es sur le site, les mises à jour du site appliquées toutes seules, et dans **Administration → Santé** : une frise des 7 derniers jours, une phrase « Que faire », **Relancer le test** et **Copier pour Claude**.

**À faire une fois, depuis un ordinateur** (dans cet ordre, après la sauvegarde de [`supabase/sauvegarde/RETOUR.md`](supabase/sauvegarde/RETOUR.md)) :
1. Supabase → **Edge Functions** → `send-notifications` → **Code** : remplace tout par le fichier `supabase/functions/send-notifications/dashboard.ts` → **Deploy updates**. « Verify JWT » reste décoché.
2. Pareil pour `health-check` avec `supabase/functions/health-check/dashboard.ts`.
3. **SQL Editor** : colle [`supabase/migration_v8_notifications.sql`](supabase/migration_v8_notifications.sql) → **Run** (l'avertissement « destructive » est normal : rien n'est effacé).
4. Vérifie : **Administration → Santé → Lancer une vérification maintenant** (14 lignes, toutes vertes), puis **Réglages → Notifications → Envoyer une notification test**.

**Ce qui change après ces étapes** : une seule raison par notification, au moins 1 h entre deux (sauf alerte urgente), 10 par jour au plus, rien entre 22 h et 8 h **à l'heure de ton téléphone**, jamais deux fois la même phrase de suite, et deux nouveaux rappels à éteindre quand tu veux (**Série de jours**, **Rappels de retour**, allumés au départ). La santé teste l'essentiel (site, base, connexion, TMDB, notifications) toutes les 3 h et le reste toutes les 6 h, réessaie avant d'alerter, et te prévient quand un test passe au rouge puis revient au vert.

### 8.2 Bandes-annonces et suggestions détaillées (rien à coller)

- **Sur une fiche** : un bouton **Bande-annonce**, en premier. La vidéo s'ouvre par-dessus, en français si TMDB en a une, sinon en version originale. Pas de vidéo, pas de bouton. Le lecteur YouTube (mode sans cookie) n'est chargé qu'au toucher.
- **Pour toi et Ce soir** : toucher une suggestion ouvre une feuille avec la phrase officielle du film (quand elle existe), les 2 premières phrases du résumé, **Pourquoi pour toi** (et la note d'un ami s'il a mis 4 étoiles ou plus), puis **Déjà vu**, **À voir** et **Bande-annonce**. **Voir la fiche** est en bas. Les boutons des cartes marchent comme avant, et Ctrl ou Cmd + clic ouvre la fiche dans un nouvel onglet.
- Aucune IA : les textes viennent de TMDB (ou de Wikipédia s'il n'a rien).

### 8.3 Entre potes et souvenirs

**Déjà en ligne, sans rien coller** :
- **Au cinéma** : quand un film de ta liste « À voir » est en salles en France (dates de TMDB, 4 semaines après la sortie), un bandeau le dit en haut de **À voir**.
- **Tu te souviens ?** : un écran de plus dans les récaps du mois et de l'année, avec une œuvre que tu as aimée à la même période les années d'avant. Pas de souvenir, pas d'écran. Pour l'enlever : **Réglages → Ton année ciné → Tu te souviens ?**.

**Caché jusqu'au SQL** :
- **Recommander à un ami** : dans la feuille du bouton **Partager** d'une fiche. L'ami reçoit une notification et une seule ligne dans **Amis**, qui disparaît quand tout est vu.
- **Soirée ciné** : une petite ligne tout en bas de **Ce soir**, seulement en mode **Entre potes**. 3 films, un vote chacun (modifiable), le résultat dès que tout le monde a voté, sinon 2 h 30 avant la soirée. En cas d'égalité, l'organisateur tranche. Une soirée est effacée 30 jours après.
- **Avec qui, où** : une ligne facultative sous ta note, visible par toi seul. Elle alimente « Vu le plus avec » et « Au cinéma » dans **Stats**, qui n'apparaissent que si tu l'as remplie.
- Deux interrupteurs de plus dans **Réglages → Notifications** : **Recommandations** et **Soirée ciné**.

**À faire une fois, depuis un ordinateur** : fais d'abord les étapes 1 à 3 de la [8.1](#81-notifications-et-santé-du-site) (le fichier `send-notifications/dashboard.ts` contient déjà cette mission : un seul collage suffit), puis :
1. **SQL Editor** : colle [`supabase/migration_v8_potes.sql`](supabase/migration_v8_potes.sql) → **Run**. Rien n'est effacé, et tu peux le recoller sans risque.
2. Vérifie : ouvre une fiche → **Partager** : la feuille propose **Envoyer le lien** et **Recommander à un ami**.

### 8.4 Rangement, premier lancement et astuces (rien à coller)

- **Tout se trouve** : les 6 sous-onglets de **Pour toi** tiennent sur 2 lignes ; des raccourcis en haut de **Ma collection** (À voir, Mes listes, Importer), de **Pour toi** (Idées écartées, Mes goûts) et de **Stats** (Objectifs, Badges) ; la recherche du haut trouve aussi les pages et les réglages ; les pages vides expliquent à quoi elles servent.
- **Nouveaux noms** : Mes refus → **Idées écartées**, Ma carte des goûts → **Mes goûts**, Mon espace → **Mes contenus**, Habitudes → **Suivi**, Statistiques (dans Réglages) → **Ton année ciné**, Actualisation → **Mise à jour automatique**.
- **Visite de départ obligatoire** : 6 écrans (tes goûts, tes plateformes, **noter un film**, **noter une série**, les fonctions principales, tes amis). **Tous** les comptes la voient, même les anciens ; les réponses déjà données sont conservées. Les deux notes sont **impossibles à sauter** et se donnent dans la vraie fenêtre de notation (demi-étoiles, avis, date, saison ou épisode) ; renoter un titre ne perd rien. Un compte qui avait déjà fini la visite ne voit que ces deux écrans, une fois. **Le propriétaire du site est dispensé.** Si la recherche ou l'enregistrement est en panne, on peut continuer et la note est redemandée plus tard. Rouverte depuis **Moi → Aide**, elle se passe et se ferme comme avant.
- **Astuces** : 17 petits conseils étalés sur 2 mois, un par visite au plus, jamais à l'ouverture. **Moi → Aide → Astuces** : Normal, Moins ou Aucune.
- **Moi → Aide** : 26 découvertes cochées toutes seules, **Essayer** (le site t'y emmène et entoure l'endroit), **Revoir la visite de départ**, **Nouveautés**.
- Dans **Ce que tes amis voient**, le bouton **Recommandé** partage maintenant tes statistiques (tes favoris se voient déjà), plus tes notes. Tes choix déjà faits ne changent pas.

### 8.5 Qui a vu la visite de départ (page Admin)

1. Ouvre Supabase → **SQL Editor** → **New query**.
2. Colle tout le fichier `supabase/migration_v8_tuto.sql`, puis **Run** (« Success. No rows returned »).
3. Ouvre **Admin → Utilisateurs** : une colonne **Visite** dit, pour chaque compte, *Finie*, *En cours* (avec l'écran où la personne s'est arrêtée), *Pas vue* ou *Dispensé* (toi). Sans ce SQL, la colonne est simplement cachée.

### 8.6 Vie privée entre amis

`supabase/migration_v8_vie_privee.sql`, à coller **après** `migration_v8_potes.sql` (rejouable, rien d'effacé). Chacun ne lit plus que son propre profil et passe par les fonctions du site pour voir ce que ses amis partagent ; une note cachée reste cachée dans le fil ; un ami retiré quitte aussi tes défis.

> **État au 25/12/2026** : tous les SQL de la V8 (notifications, potes, visite, vie privée) sont collés en prod, et les fonctions `send-notifications` et `health-check` sont à jour. Une copie de la base d'avant la V8 est gardée (`avant_v8`, voir [`supabase/sauvegarde/RETOUR.md`](supabase/sauvegarde/RETOUR.md)).

### 8.7 Tout glisse, rien ne saute (rien à coller)

- **Chaque bouton répond au doigt** tout de suite (il s'enfonce ou pâlit un peu), même quand la réponse attend le réseau.
- **La page ne saute plus** : quand un bouton ajoute, retire ou déplie quelque chose, le reste glisse à sa nouvelle place.
- **Les fenêtres, bandeaux et astuces** arrivent et repartent jusqu'au bout, sans être coupés ; deux notes de suite gardent le même bandeau.
- **Rouvrir** Mes listes, une liste, Amis ou un profil les montre aussitôt comme tu les avais laissés, puis les met à jour.
- **Revenir** remet la page à l'endroit exact où tu étais.
- **Animations légères** (Réglages → Appli et animations) et « Réduire les animations » de l'iPhone : de simples fondus, sans mouvement.

---

## Utilisation

| Action | Comment |
|---|---|
| Ouverture rapide | Au retour sur le site, ta collection s'affiche tout de suite (copie gardée sur l'appareil), puis se met à jour toute seule avec ce qui a changé ailleurs. Sans réseau, tu retrouves tes données de la dernière visite (message « Hors connexion »). **Se déconnecter** (Moi → Réglages → Compte) efface cette copie de l'appareil. |
| Premier lancement et aide | À la première ouverture, une visite de 6 écrans courts, une seule fois pour chaque compte (noter un film et une série est obligatoire). Ensuite, **Moi → Aide** : ce que tu as déjà découvert, ce qu'il reste à essayer, la visite de départ, les nouveautés et la fréquence des astuces. |
| Bouton retour | Chaque page ouverte depuis **Moi** (Objectifs, Mes listes, Badges, Importer, une catégorie de Réglages ou du Profil), la **cloche** (Notifications), **Idées écartées** et **Mes goûts** a un **‹ Retour** en haut à gauche. Il ramène à la page d'où tu viens (si tu as ouvert l'adresse directement : à la page parente). |
| Se repérer | 5 onglets (en bas sur iPhone, en haut sur ordinateur) : **Collection**, **Pour toi** (sous-onglets **Suggestions**, **Ce soir**, **Explorer**, **Mes amis ont aimé**, **À voir**, **Prochainement**), **Amis**, **Stats** (sous-onglets **Statistiques**, **Récaps**) et **Moi** (sous-onglets **Réglages**, **Profil** et **Aide**). En haut : la recherche, **Actualiser** et la cloche. |
| Réglages | **Moi → Réglages** : rangé comme les Réglages de l'iPhone. Un champ **Chercher un réglage**, puis une courte liste en 4 groupes, où chaque ligne dit où elle en est : **Mes contenus** (objectifs, listes, badges, import, administration), **Préférences** (Apparence, Notifications, Mes plateformes), **Suivi** (Objectif de l'année, Ton année ciné, Mise à jour automatique), **Compte et données** (Compte, Mes données, À propos). Chaque ligne ouvre **sa propre page**, avec **‹ Réglages** en haut pour revenir. |
| Profil | **Moi → Profil** : uniquement ce que tes amis voient de toi. En haut ton pseudo et ton badge Privé / Partagé, puis une courte liste : **Mes favoris**, **Voir mon profil comme un ami**, **Pour tous mes amis** (9 catégories, dont tes statistiques), **Ami par ami**, **Me trouver et me suivre**, **Fin d'année** (classement entre amis en décembre, à activer), **Personnes bloquées**. Chaque ligne ouvre sa page, avec **‹ Profil** pour revenir. |
| Gestes (téléphone) | **Bord gauche → droite** : retour (appli installée). **Fiche tirée vers le bas** : la referme. **Appui long sur une affiche** : menu rapide (fiche, noter, À voir, partager). **Carte glissée** (Pour toi, À voir) : gauche = retirer, droite = À voir, avec **Annuler**. **Doigt glissé sur les étoiles** : choisir la note. **Panneau tiré vers le bas** : le ferme (le retour du téléphone aussi). **Onglet touché deux fois** ou **barre du haut** : retour en haut. Animations : **Moi → Réglages → Appli et animations**. |
| Après un ajout | Coche, affiche qui file vers l'onglet et bandeau « Ajouté · **Annuler** » quelques secondes (réglage : **Moi → Réglages → Appli et animations → Après un ajout**). |
| Affiner mon classement | Après une note, « Tu as préféré lequel ? » parmi tes œuvres de même note (facultatif, **Passer**). Page complète : **Moi → Réglages → Affiner mon classement**. |
| Chercher une œuvre | Tape au moins 2 lettres dans la barre de recherche : films et séries sont proposés ensemble, avec un badge **Film** / **Série**. La recherche mène aussi aux **pages et réglages** : tape « badge » ou « mot de passe », ils arrivent en premier sous **Aller à**, avec leur chemin. |
| Compléter le titre | Le texte grisé propose le titre le plus probable : **Tab** ou **→** pour l'accepter (sur téléphone : touche la petite flèche). |
| Naviguer au clavier | **↑ ↓** pour parcourir, **Entrée** pour ouvrir, **Échap** pour fermer. **Entrée** sans sélection affiche tous les résultats. |
| Noter | Clique sur les étoiles : **moitié gauche d'une étoile = demi-étoile** (3,5), moitié droite = étoile entière (4) ; au clavier, **← →** changent la note de 0,5. Un grand écran « Note enregistrée » confirme. Note, commentaire et date sont tous facultatifs. |
| Série | Note ce que tu veux, sans obligation : la série entière, une saison entière, quelques épisodes, ou tout à la fois. Chaque note est indépendante. La pastille ronde marque un épisode comme vu ; l'icône bulle ouvre commentaire et date. |
| Moyenne indicative | Une saison sans note mais avec des épisodes notés affiche en gris la moyenne de ces épisodes (« moy. épisodes 4,0 »). Même principe pour la série à partir des saisons. Ce n'est jamais enregistré comme une note. |
| Date de visionnage | Rien à taper : **Aujourd'hui** (par défaut), **Hier**, **Choisir une date…** (calendrier) ou **Date inconnue**. Les dates futures sont refusées. |
| Avec qui, où (après la [8.3](#83-entre-potes-et-souvenirs)) | Une fois l'œuvre notée : **+ Ajouter avec qui, où**. Facultatif, jamais demandé, visible par toi seul. |
| Toute une saison vue | Bouton **Marquer toute la saison comme vue** : enregistre la date choisie pour chaque épisode, sans imposer de note, sans toucher aux notes déjà données. |
| Liste à voir | Bouton **Ajouter à ma liste à voir** sur une fiche. Dans la page **À voir**, **J'ai vu** fait passer l'œuvre dans la collection et ouvre sa fiche pour la noter. Un film de la liste qui passe **au cinéma en France** est signalé par un bandeau en haut de la page. |
| Modifier / supprimer | Reclique sur les étoiles pour changer la note ; **Retirer la note** enlève seulement les étoiles ; **Tout supprimer** efface note, commentaire et date de ce niveau. |
| Pour toi | Des films et des séries proposés d'après **tes** notes (jamais d'après tes amis), avec une ou deux raisons (« Parce que tu as aimé *Inception* (même réalisateur : Christopher Nolan) ») et un bouton **Pourquoi ?** qui montre la part de chaque critère. Sur chaque carte : **Déjà vu → noter**, **À voir**, **Réagir** (menu). Une suggestion sur huit, marquée **Sors de ta zone**, sort volontairement de tes habitudes. Filtres Films / Séries / genre, bouton **Rafraîchir** (moins d'une demi-seconde : les listes de films et de séries venues de Wikidata et TVMaze sont gardées quelques jours dans le navigateur et resservent si ces sources sont en panne ; la liste reste affichée pendant le calcul et les cartes gardent leur affiche et leur résumé). |
| Réagir à une suggestion | **Réagir** sur une carte : **Pas intéressé** (ne plus la proposer), **Pas mon genre** (moins de ce genre ensuite), **Plus comme ça** (plus de suggestions dans ce style), **Vu, je ne note pas** (déjà vu : elle disparaît sans changer tes goûts). Une barre **Annuler** reste 8 secondes. Sans la migration V6, seul **Pas intéressé** existe. |
| Toucher une suggestion | Une feuille monte du bas (résumé, **Pourquoi pour toi**, **Déjà vu**, **À voir**, **Bande-annonce**). **Voir la fiche** en bas. |
| Bande-annonce | Bouton en haut d'une fiche (ou dans la feuille d'une suggestion) : en français sinon en VO. La vidéo n'est chargée qu'au toucher. |
| Idées écartées | **Pour toi → Idées écartées** : tout ce que tu as écarté, avec le type de réaction et **Annuler le refus** (l'œuvre peut être reproposée). |
| Mes amis ont aimé | **Pour toi → Mes amis ont aimé** (visible dès que les fonctions « amis » sont installées) : ce que tes amis ont noté 4 ou 5★ et que tu n'as pas encore vu, avec leurs noms et leurs notes ; « Marc n'a pas aimé » quand un ami qui te ressemble l'a mal noté. Réglage **Avis des amis** : Coupé / Faible / Normal / Fort. Filtres par ami, Films / Séries. Seuls les amis qui partagent leurs notes avec toi apparaissent. |
| Pour toi : thèmes et rangées (avec TMDB) | Les suggestions disent parfois **« même thème : voyage dans le temps »** ; au-dessus de la liste, des rangées d'affiches (**Parce que tu as aimé…**, **Dans tes thèmes préférés**, **Pépites peu connues**) : touche une affiche pour ouvrir la fiche. Une œuvre n'est jamais à la fois dans une rangée et dans la liste. Avec moins de 10 notes, **« Choisis 5 films ou séries que tu adores »** s'affiche une fois (touche des affiches, puis **C'est mon choix** ; ou **Passer**). Sans clé TMDB : rien de tout ça, comme avant. |
| Où regarder (avec TMDB) | Sur une fiche : **Où regarder en France** (Abonnement, Gratuit, Location, Achat, « Vérifié le… », « Données fournies par JustWatch »). **Réglages → Mes plateformes** : touche tes plateformes. **À voir** : pastilles de plateformes sur chaque carte et bouton **Seulement ce que je peux regarder** (tes abonnements ou gratuit ; les œuvres dont la disponibilité est inconnue sont masquées et comptées). |
| Ce soir | **Pour toi → Ce soir** : 3 idées à la fois, tirées de ta liste « À voir » et de tes suggestions. En haut, **Seul / Entre potes**, puis une barre de filtres : **Tout / Films / Séries / Moins de 100 min**, **tes plateformes** (si tu les as choisies), **Genres**, **Durée max**, **Années**. Une **humeur** est proposée d'après tes habitudes (l'heure, le jour, tes dernières notes : « Plutôt court ce soir ? », « Comme *Inception* »…) : touche-la pour l'appliquer, ou choisis-en une autre. Sur chaque idée : **À voir** ou **Pas ce soir** (elle ne revient pas avant 14 jours et ce genre baisse un peu). **Autre chose** montre 3 autres idées, **Surprends-moi** en tire une au hasard. **Entre potes** : touche les amis présents ; ce que l'un d'eux a déjà vu est écarté (s'il partage ses notes) et vos goûts sont croisés. Tout en bas, en mode **Entre potes** seulement : **Soirée ciné** (3 films, chacun vote ; après la [8.3](#83-entre-potes-et-souvenirs)). |
| Seulement sur mes plateformes (avec TMDB) | **Pour toi** : logos des plateformes sur chaque suggestion ; l'interrupteur **Seulement sur mes plateformes** apparaît quand tu as choisi tes abonnements (**Réglages → Mes plateformes**). |
| Explorer | **Pour toi → Explorer** : **Ta playlist du week-end** (3 idées, nouvelle chaque vendredi), **La suite de ce que tu regardes** (séries en cours, suites et sagas), **Cinéma coréen… / Classiques des années 70** (selon tes goûts), **Rattrapage** (films de tes réalisateurs et acteurs préférés pas encore vus). Touche une affiche pour ouvrir la fiche. |
| Mes goûts | **Pour toi → Mes goûts** : ce qui compte dans tes suggestions, section par section. **✕** retire un élément (il ne compte plus), **Remettre** l'annule. Les suggestions se recalculent à ta prochaine visite. |
| Soirée à deux | **Pour toi → Mes amis ont aimé → Soirée à deux** : choisis un ami, **Trouver**. Idées communes avec un niveau d'accord en mots (jamais les notes de ton ami), **À voir** d'un appui. |
| Mot de passe | L'icône œil affiche ou masque ce que tu tapes. |
| Mot de passe oublié | Un mauvais mot de passe affiche « Mot de passe incorrect — **Réinitialiser en 30 secondes** » : un appui envoie un **code à 6 chiffres** par email ; sur le même écran, tu tapes le code et ton nouveau mot de passe, et tu es connecté (le code reste valable 15 minutes). |
| Email oublié | Sur l'écran de connexion, **Email oublié ?** : le site affiche les adresses déjà utilisées pour se connecter sur cet appareil (un appui la reprend) et explique où retrouver la bonne. Ces adresses restent dans le navigateur, elles ne sont envoyées nulle part. En tant que propriétaire du site, tu peux aussi voir tous les comptes dans Supabase → **Authentication** → **Users**. |
| Résumés | Les résumés en anglais sont traduits automatiquement ; **voir l'original** affiche le texte d'origine. |
| Mes données | **Moi → Réglages → Mes données** : tout exporter (fichier complet, ou notes et liste à voir en tableau pour Excel), réimporter une sauvegarde sans doublon (écran de vérification « X nouvelles, Y déjà présentes, Z différentes », règle de fusion au choix, sauvegarde de sécurité avant tout remplacement), sauvegarde automatique chaque lundi (8 gardées, **Restaurer** d'un appui), et **Supprimer mon compte** (tout est effacé). |
| Prochainement | **Pour toi → Prochainement** : les épisodes à venir de tes séries et les films de ta liste « à voir » pas encore sortis, avec leur date, et **De tes réalisateurs et acteurs préférés** (leurs prochains films ; **À voir** pour être prévenu le jour de la sortie). Sur une fiche, **Actualiser** recharge affiche, résumé et durée (fait tout seul après 30 jours) et repère les nouveaux épisodes. |
| À reprendre | Sur la **Collection** : les séries commencées puis laissées, avec l'épisode suivant ; **Abandonnée** les retire de la rangée. |
| Suggestion de notation | En haut de la fiche d'une série commencée : « Tu as vu S04E04 ? » (touche une étoile, ou **Vu, sans note** ; la date est aujourd'hui, **changer la date** si besoin), « Noter la saison 4 ? », « Noter la série ? ». Jamais obligatoire : **Plus tard** ou **Ne plus proposer pour cette série**. |
| Acteurs et réalisateurs | Touche un nom sur une fiche : sa page (photo, biographie, ce que tu as vu de lui, le reste de sa filmographie). La recherche trouve aussi les personnes. |
| Amis | Onglet **Amis** : choisis ton pseudo, puis ajoute quelqu'un : les pseudos sont proposés pendant que tu tapes (amis de tes amis d'abord), **Ajouter** d'un appui. À chaque nouvel ami, tu choisis **Tout partager avec cette personne** ou **Choisir moi-même** ; tant que tu n'as pas choisi, il ne voit rien. En dessous : tes amis, **triés** (celui qui te partage le plus en haut, avec en petit « Te partage tout », « Te partage 3 catégories sur 9 »… et ce qu'il voit de toi) ; touche un ami pour ouvrir son profil, « … » pour **Retirer** ou **Bloquer** ; puis le **fil de tes amis** (réagis avec une icône : j'adore, génial, drôle, surprenant, bravo, à voir ; ou commente). En haut de la liste, **Confidentialité** mène à ce que tes amis voient de toi. |
| Recommander à un ami (après la [8.3](#83-entre-potes-et-souvenirs)) | Sur une fiche : **Partager → Recommander à un ami**, avec un petit mot si tu veux. Ce que tu reçois : une notification et une ligne en haut de **Amis**. |
| Profil d'un ami | Touche un ami : ses favoris, séries en cours (« S03 · 7/10 »), terminées, chiffres clés, badges, objectifs, listes, notes (selon ce qu'il te partage), votre **compatibilité** ; touche une œuvre pour voir sa note à côté de la tienne. |
| Confidentialité | **Moi → Profil → Ce que tes amis voient** (ou **Confidentialité** en haut de la liste d'amis) : 3 boutons rapides (**Tout privé**, **Tout partager**, **Recommandé**), 9 interrupteurs (notes, commentaires, à voir, stats, en cours, derniers vus, objectifs, listes, activité), puis une exception possible pour chaque ami. **Voir mon profil comme un ami** montre exactement ce qu'il voit. On peut aussi se rendre introuvable dans la recherche, autoriser « suivre », et débloquer quelqu'un. |
| Objectifs et défis | **Moi → Réglages → Mes contenus → Objectifs et défis** : objectif de l'année, objectifs à toi (« 10 films d'horreur ce mois-ci »), série de jours, et **défis** lancés à des amis (classement en direct). Une saison ou une série terminée affiche un écran de fin. |
| Listes | **Moi → Réglages → Mes contenus → Mes listes** : crée des listes (« Films de Noël »…) avec une icône au choix, ajoute une œuvre depuis sa fiche, change l'ordre. **Partager avec des amis** : coche des amis inscrits sur le site (pas de lien public). Ils la voient dans **Reçues de tes amis**, en lecture seule, avec un bouton **À voir** sur chaque œuvre et **Ne plus voir cette liste**. Ils sont prévenus par une notification. |
| Badges | **Moi → Réglages → Mes contenus → Badges** : **16 badges à niveaux** (I, II, III) : première note, collectionneur, marathonien (heures), séries terminées, régulier (jours d'affilée), mois tenus, critique, exigeant, enthousiaste, éclectique, globe-trotter, classiques, animes, documentaires, sociable (amis), conseiller (listes partagées). Chaque ligne montre ta progression vers le niveau suivant ; un écran te félicite quand tu passes un niveau. Ton profil montre les badges obtenus à tes amis (s'ils voient tes stats). |
| Alertes de plateforme | Une fois par jour, le site regarde si une œuvre de ta liste « À voir » vient d'arriver sur **une de tes plateformes** (Netflix, Prime Video…) et te prévient : « *Dune* est arrivé sur Netflix ». Il faut la clé TMDB, tes plateformes cochées (**Réglages → Mes plateformes**) et le type **Plateformes** allumé dans **Réglages → Notifications**. Comme toutes les notifications : rien entre 22 h et 8 h, et les limites de la ligne « Notifications » ci-dessous. |
| Hors ligne | Sans réseau, un bandeau **Hors ligne · Réessayer** apparaît sous la barre du haut. Tu peux quand même **noter** : la note est gardée sur l'appareil (« 1 note en attente ») et **envoyée toute seule** au retour du réseau (ou avec **Envoyer**). |
| Notifications | La **cloche** en haut affiche les 30 derniers jours (non lues en premier, **Tout marquer comme lu**). **Moi → Réglages → Notifications** : un interrupteur par type, rangés par thème ; toucher un nom ouvre la fréquence, le canal et **Tester**. Rien entre 22 h et 8 h. Après le SQL de la [8.1](#81-notifications-et-santé-du-site) : au moins 1 h entre deux, 10 par jour au plus (avant : 3 par jour, regroupées). iPhone : site ajouté à l'écran d'accueil (iOS 16.4 ou plus). |
| Administration | Réservée à toi (et à ceux que tu nommes admin) : https://paulinmontane.github.io/macinetheque/admin.html, avec ton email et ton mot de passe du site. Tableau de bord, utilisateurs (recherche dès la 1re lettre, filtres actifs / bannis), santé du site (frise des 7 derniers jours, « Que faire », **Relancer le test**, **Copier pour Claude**), erreurs, journal. Sur un utilisateur : **Bannir…** (deuxième confirmation et motif facultatif) / **Débannir**. Personne ne peut te bannir, ni se bannir soi-même. Un admin que tu as nommé ne peut ni nommer d'autres admins, ni agir sur un autre admin. |
| Temps de visionnage | Page **Stats** : choisis **Jour**, **Semaine** (du lundi au dimanche), **Mois**, **Année** ou **Depuis toujours** (« Toujours » sur téléphone), change de période avec **‹ ›** ou en touchant la date (calendrier ou liste, rien à taper). Tous les chiffres de la page (films, séries, saisons, épisodes, genres, pays, notes, acteurs) suivent la période choisie. |
| Comment le temps est compté | Chaque film ou épisode compte à sa date de visionnage ; « date inconnue » ne compte que dans « Depuis toujours ». Sans durée connue : 110 min pour un film, 45 min pour un épisode (« durée estimée »). Une saison notée ou marquée vue sans ses épisodes compte tous ses épisodes à la date de la saison, sans jamais compter deux fois un épisode noté à part. Une note donnée à la série entière seule n'ajoute pas de temps. |
| Acteurs | Page **Stats**, en bas : **le plus regardé** (au temps passé, puis au nombre d'œuvres) et **le préféré** (meilleure moyenne, au moins 2 œuvres notées). Filtre **Films / Séries / Les deux**. Touche un acteur pour voir ses œuvres que tu as vues. |
| Récaps | Le récap d'un mois arrive le 1er du mois suivant ; celui de l'année, « en cours » dès le 1er décembre puis définitif le 1er janvier. Une bannière sur l'accueil prévient. Touche à droite (ou glisse) pour avancer, à gauche pour revenir, ✕ pour fermer. Arrivé au dernier écran, toucher encore ne fait rien (l'écran ne se rejoue plus) : ferme avec ✕. Le dernier écran propose **Partager** : une image 1080 × 1920 pour le menu de partage de l'iPhone (ou téléchargée sur ordinateur). Un écran **Tu te souviens ?** rappelle une œuvre aimée à la même période (à couper dans **Réglages → Statistiques**). |
| Importer | **Moi → Réglages → Mes contenus → Importer Netflix / Prime / Disney+**. Dépose ton fichier (glisser-déposer sur ordinateur, « Choisir un fichier » sur iPhone ; ZIP, CSV, JSON, Excel ou PDF acceptés tels quels) : le site reconnaît tout seul Netflix, Prime Video ou Disney+. Chaque carte a un bouton **Voir le tutoriel** (étapes, délai réel, dépannage). Rien ne quitte ton appareil avant ta validation ; aucun site extérieur n'est ouvert, aucun code à coller. |
| Netflix | Méthode rapide (immédiate) : netflix.com → Compte → Profils → ton profil → Activité de visionnage → **Tout télécharger** → dépose `NetflixViewingHistory.csv`. Export complet (jusqu'à 30 jours) : dépose le ZIP reçu, le site te demande quel profil importer. |
| Prime Video | Méthode rapide : sur ordinateur, page **Historique de visionnage** de Prime Video → Ctrl+A, Ctrl+C → **Coller du texte** sur le site. Méthode officielle (quelques jours) : amazon.fr → Demander vos données → Prime Video → dépose le ZIP reçu. |
| Disney+ | Pas d'export direct : demande d'accès à tes données dans le centre de confidentialité de Disney (jours à semaines). En attendant : **Saisie express** (recherche + « Vu » en rafale). |
| Après le choix du fichier | Écran de vérification en 3 onglets : **Reconnus** (cochés), **À vérifier** (choisis parmi 3 propositions), **Non reconnus** (recherche à la main ou « Ignorer ») ; « Tout accepter ». Un import interrompu (page fermée) se reprend où il s'était arrêté. À la fin : « 142 épisodes, 12 séries et 37 films importés · 6 ignorés », et **Noter mes imports**. **Importer** ajoute tout comme « vu », sans note, à la date du visionnage. Tes notes, commentaires et dates existants ne sont jamais modifiés (seule une date « inconnue » est complétée), et réimporter le même fichier ne crée pas de doublon. |
| Couleurs et icône | **Moi → Réglages → Apparence** ouvre l'écran **Personnaliser** (comme les Réglages de l'iPhone), avec un aperçu en direct : **Auto / Clair / Sombre** ; couleur **Noir et blanc** (par défaut), **Apple** (8 couleurs) ou **Ma couleur** (curseurs, roue ou code, ajustée si besoin pour rester lisible) ; **4 icônes** (Caméra, Clap, Étoile pellicule, Bobine) qui suivent la couleur (ou restent blanches). **Enregistrer** garde le choix sur tous tes appareils, **Annuler** remet comme avant. **Sur iPhone**, pour voir la nouvelle icône : retire le site de l'écran d'accueil, ouvre-le dans Safari (connecte-toi), puis **Partager → Sur l'écran d'accueil**. |

## Modifier le site plus tard

Sur GitHub, ouvre un fichier, clique sur le **crayon** (Edit), modifie, puis **Commit changes**. Le site est mis à jour une à deux minutes plus tard. Si tu ne vois pas le changement, recharge la page deux fois (ou ferme et rouvre l'application sur l'iPhone).

## Dépannage

| Ce que tu vois | Cause et solution |
|---|---|
| « Dernière étape : la configuration » | `js/config.js` n'est pas rempli (étape 3), ou les apostrophes ont sauté. |
| « Impossible de charger tes données » | Le SQL n'a pas été exécuté (étape 2), ou le projet Supabase est **en pause** : rouvre le tableau de bord Supabase et relance-le avec le bouton proposé (**Restore** / **Resume project**). |
| Le lien de l'email ouvre `localhost:3000` ou une page d'erreur | L'étape 5 n'est pas faite, ou l'adresse saisie n'est pas exactement celle du site (attention au `/` final). |
| Aucun email reçu / « adresse non acceptée » | Voir l'encadré de l'étape 6 : seules les adresses des membres du projet reçoivent des emails, 2 par heure au maximum. |
| « Ce lien n'est plus valable » | Un lien d'email ne sert qu'une fois et expire rapidement : redemande-en un. |
| Page 404 sur `github.io` | Attends quelques minutes après l'activation ; vérifie que `index.html` est bien à la racine du dépôt et que Pages est réglé sur **main** / **root**. |
| Les résumés restent en anglais | Le quota gratuit du traducteur est atteint pour la journée (voir [limites](#limites-à-connaître)). Ils seront traduits à une prochaine visite. |
| Un film n'a pas d'affiche ou pas de résumé | Wikipédia n'en a pas pour ce film, ou n'a pas répondu ce jour-là ; dans ce second cas, la fiche se complète toute seule à une prochaine visite. |
| La recherche « ne répond pas pour le moment » | Une des sources gratuites est momentanément indisponible ou limite les demandes. Attends une minute et réessaie. |

---

## Comment c'est fait

```
macinetheque/
├── index.html              page unique du site
├── manifest.webmanifest    description de l'application installable (PWA)
├── sw.js                   service worker : installation + ouverture hors-ligne
├── css/style.css           toute la mise en forme (couleurs via variables de thème, responsive)
├── css/fonts.css           police Manrope hébergée sur le site (fonts/*.woff2)
├── icons/                  icônes (favicon, iPhone, Android ; icons/theme/ : 4 dessins × 9 couleurs)
├── manifests/              une description de l'application par icône (pour Android)
├── lib/supabase.js         bibliothèque officielle Supabase (copie locale, v2.119.0)
├── supabase/
│   ├── schema.sql          ← installation neuve : tout le schéma (tables + règles RLS)
│   ├── migration_v2.sql    ← mise à jour V1 → V2
│   └── migration_v3.sql    ← mise à jour V2 → V3
└── js/
    ├── config.js           ← LE fichier à remplir (URL + clé Supabase)
    ├── theme.js            thèmes de couleurs, appliqués avant l'affichage (pas de flash)
    ├── app-icon.js         les 4 dessins d'icône et la pose des bonnes icônes (voir views/appearance.js)
    ├── preload.js          précharge les fichiers du démarrage après la 1re image (liste dans index.html)
    ├── app.js              démarrage, connexion, navigation entre les pages
    ├── supabase.js         connexion à Supabase
    ├── store.js            lecture / écriture des données de l'utilisateur
    ├── catalog.js          recherche unifiée films + séries, chargement des fiches
    ├── utils.js            petites fonctions utiles (dates, durées, création d'éléments…)
    ├── api/
    │   ├── tvmaze.js       séries, saisons, épisodes
    │   ├── itunes.js       films (boutique iTunes française)
    │   ├── wikidata.js     films + pays (Wikidata), séries par début de titre ; affiche et résumé (Wikipédia)
    │   └── translate.js    traduction anglais → français (MyMemory) + cache
    ├── ui/
    │   ├── search.js       barre de recherche et autocomplétion
    │   ├── stars.js        étoiles de notation (appui sur la moitié gauche d'une étoile = demi-étoile)
    │   ├── datepicker.js   sélecteur de date (Aujourd'hui, Hier, calendrier, Date inconnue)
    │   ├── confirm.js      confirmation d'enregistrement en grand (et écran d'échec)
    │   ├── password.js     champ mot de passe avec œil + vérification de la confirmation
    │   ├── quickrate.js    fenêtre « Déjà vu → noter » de la page Pour toi
    │   ├── logo.js         le logo (caméra à bobines)
    │   ├── cards.js        affiches, grilles, squelettes, états vides
    │   └── charts.js       graphiques SVG des statistiques
    ├── stats/
    │   ├── core.js         règles communes du temps de visionnage (stats, récaps, acteurs)
    │   └── complete.js     complète durées et acteurs des œuvres déjà notées
    ├── recap/
    │   ├── service.js      récaps disponibles, calcul et cache
    │   ├── story.js        lecture plein écran façon « stories »
    │   └── share.js        image 1080 × 1920 à partager
    ├── import/
    │   ├── parse.js        lecture des historiques Netflix / Prime Video, regroupement, épisodes
    │   └── match.js        retrouve chaque titre dans le catalogue
    ├── moteur.js           les questions posées par les pages : goûts, classement, statistiques, récaps
    ├── cerveau/            les calculs qui y répondent (ici, ou sur le serveur privé du site : MOTEUR_SERVEUR)
    ├── serveur.js          liaison avec ce serveur
    ├── verrou.js           adresse où le site a le droit de tourner
    ├── reco/
    │   └── engine.js       recherche des œuvres candidates, cache de 24 h
    └── views/
        ├── auth.js         connexion, inscription, mot de passe oublié
        ├── collection.js   ma collection (tri, filtres)
        ├── watchlist.js    liste à voir
        ├── foryou.js       page « Pour toi » (suggestions)
        ├── item.js         fiche d'une œuvre et notation
        ├── results.js      page de résultats de recherche
        ├── stats.js        statistiques (temps, compteurs, acteurs)
        ├── recaps.js       page « Récaps »
        ├── settings.js     page « Réglages » (couleurs, mode)
        ├── import.js       page « Importer » (Netflix, Prime Video)
        └── account.js      compte (déconnexion, mot de passe, export)
```

### Base de données

| Table | Contenu | Qui y a accès |
|---|---|---|
| `items` | Les œuvres enregistrées : source, identifiant, type, titre, année, pays, genres, affiche, résumés, durée ; depuis la V2 : identifiant Wikidata, réalisateurs, acteurs principaux | Uniquement son propriétaire |
| `ratings` | Notes (de 0,5 à 5 par demi-étoiles ; `numeric(2,1)` depuis la V7, les anciennes notes entières n'ont pas changé), commentaires, dates — tous facultatifs ; `season` et `episode` vides = l'œuvre entière, `season` seule = une saison. Une seule ligne par (utilisateur, œuvre, saison, épisode). Dates futures refusées | Uniquement son propriétaire |
| `watchlist` | La liste à voir | Uniquement son propriétaire |
| `dismissed_suggestions` | Les suggestions écartées avec « Pas intéressé » (V2) | Uniquement son propriétaire |
| `suggestions_cache` | Les suggestions calculées, gardées environ 24 h (V2) | Uniquement son propriétaire |
| `translations_cache` | Empreinte du texte original → traduction française | Tout utilisateur connecté : lecture et ajout seulement (aucune donnée personnelle) |
| `recaps` | Récaps du mois et de l'année déjà calculés, avec leur empreinte (recalculés si une note de la période change) et la date d'ouverture (V3) | Uniquement son propriétaire |
| `user_settings` | Thème de couleurs et mode (V3) | Uniquement son propriétaire |
| `people` | Acteurs : identifiant Wikidata (`Q…`) ou TVMaze (`tm…`), nom, photo (V3) | Tout utilisateur connecté : lecture et ajout seulement (données publiques) |
| `item_cast` | Acteurs principaux de chaque film ou série (V3) | Tout utilisateur connecté : lecture et ajout seulement |

La table `items` garde aussi, depuis la V3, la durée de chaque épisode par saison (`seasons_meta`), pour le temps de visionnage.

La **Row Level Security** est activée sur les 10 tables ; un visiteur non connecté n'a accès à rien.

### Comment sont calculées les suggestions

<!-- moteur -->
1. **Profil de goûts** (`js/cerveau/gouts.js`), recalculé à chaque note. Chaque note est comparée à **ta moyenne personnelle** (mélangée à 3★ tant que tu as moins de 10 notes ; si tu mets presque toujours la même note, le profil se calme) : celui qui note tout 4★ n'a plus de « coups de cœur » artificiels. Chaque œuvre apporte ce poids à ses genres, réalisateurs, acteurs principaux, pays, décennies et tranche de durée. Le poids d'une caractéristique est une **moyenne lissée** (somme ÷ (nombre d'œuvres + 2)) : un seul film adoré ne suffit pas à tout décider. Les notes anciennes pèsent de moins en moins (demi-vie de 18 mois, jamais moins de 35 %). Signaux en plus : série abandonnée −0,5, œuvre « à voir » +0,5, « Pas intéressé » −0,5, « Pas mon genre » −1 (sur les genres seulement), « Plus comme ça » +1, « Vu, je ne note pas » 0.
2. **Œuvres candidates**, sans clé API : pour les films, Wikidata (films des mêmes réalisateurs, des mêmes acteurs, des mêmes genres, en écartant ceux dont presque aucune Wikipédia ne parle) ; pour les séries, TVMaze (les autres séries bien notées des acteurs de tes séries préférées) et les séries les plus connues.
2 bis. **Avec une clé TMDB** (mission 3) : `js/reco/tmdb-source.js` retrouve **une seule fois** chaque œuvre enregistrée chez TMDB (par son identifiant Wikidata, sinon par titre **et** année exacts : jamais une fiche approximative) et range ses thèmes et sa note du public dans `item_tmdb` ; de nouveaux candidats viennent de TMDB (recommandations de 8 de tes films préférés tirés au sort, recherche par tes thèmes préférés, mieux notées de tes genres), chacun ramené à son identité Wikidata / TVMaze. Les mots-clés génériques (« duringcreditsstinger », « based on novel or book », « sequel »…) sont ignorés.
3. **Score** = somme des points correspondants + un bonus de popularité. Avec TMDB, deux critères s'ajoutent : **Thèmes** (jusqu'à 3 points : ressemblance **TF-IDF** entre les thèmes de l'œuvre et tes thèmes aimés, un thème rare comptant plus qu'un thème présent partout ; au maximum à partir d'une ressemblance de 0,35) et **Note du public** (jusqu'à ±1 point, sur la note corrigée `(v ÷ (v + 500)) × note + (500 ÷ (v + 500)) × 6,5`). Les **raisons** affichées (deux au plus) viennent des mêmes chiffres que le score : jamais d'explication inventée.
4. **Variété** (MMR, λ = 0,7) : on choisit l'œuvre suivante en équilibrant son score et sa ressemblance avec celles déjà retenues (genres, réalisateur, acteurs) ; **une suggestion sur 8** est une « découverte » très appréciée du public mais sans genre, réalisateur ni acteur de tes préférés (jamais un genre que tu as écarté).
5. Ce que tu as déjà noté, mis « à voir » ou refusé n'est jamais proposé.
6. Avec moins de 3 œuvres notées, la page propose des œuvres populaires et t'invite à noter davantage.
7. Le résultat est gardé 24 h dans Supabase (ouverture instantanée) et recalculé dès que tes goûts principaux changent, ou avec **Rafraîchir**.

<!-- /moteur -->
**« Mes amis ont aimé »** est calculé à part par la base (`friends_loved()`, `supabase/migration_v6_suggestions.sql`) : pour chaque ami qui partage ses notes, une **compatibilité lissée** `(n × accord observé + 5 × 60) / (n + 5)` où n est le nombre d'œuvres en commun (un seul film en commun ne donne donc plus jamais 100 %) ; les œuvres que tu as déjà vues (même sous un autre identifiant) et les amis bloqués ou bannis sont écartés ; 120 appels par heure au plus.

<!-- moteur -->
**Mesurer ce qui est mieux** (`node tests/cerveau/hide-film.mjs --check`) : 9 spectateurs fabriqués (peu de notes, 150 notes, fan d'horreur, tout noté 5★, sévère, goûts qui changent…) notent des films selon un goût caché ; on cache un film qu'ils adorent et on regarde sa place parmi 60 (au hasard : 30,5). **Rang moyen : 14,8 avant → 11,6 maintenant** (13,2 → 9,8 en regardant le score seul, sans la variété). C'est mieux pour 5 spectateurs sur 9 (le spectateur sévère passe de 42,7 à 18,8, celui qui n'a que 2 notes de 14,8 à 13,2) et un peu moins bien pour les 4 autres (de 0,8 à 3,6 places : 150 notes variées 4,8 → 6,0, fan d'horreur 6,7 → 10,3, tout noté 5★ et goûts opposés), parce que la variété glisse des films d'autres genres dans le haut de la liste : c'est le prix voulu de l'élargissement. Avec le score seul, c'est mieux pour 7 sur 9. **Attention : c'est un monde simulé**, il sert à comparer deux moteurs, pas à prédire le plaisir réel ; le dernier mot revient aux suggestions que tu vois sur le site.

**Mesurer l'apport des thèmes** (`node tests/cerveau/hide-film.mjs --themes --check`, mission 3) : même méthode, mais le catalogue fabriqué a des thèmes et chaque spectateur un goût caché pour certains thèmes. **Rang moyen : 17,1 sans les thèmes → 12,1 avec** (sur 60 films ; au hasard : 30,5), et les 9 réglages de poids essayés (poids des thèmes 2 / 3 / 4,5 × saturation 0,25 / 0,35 / 0,5) améliorent tous le résultat ; réglage gardé : poids 3, saturation 0,35. **Attention : le goût caché de cette simulation a été conçu avec des thèmes, donc elle prouve que le mécanisme marche, pas que les thèmes prédisent mieux tes goûts réels.** Seul l'usage réel avec ta clé le dira.
<!-- /moteur -->

Le site complète tout seul, une fois, les œuvres déjà enregistrées avec leurs réalisateurs et acteurs (à la première ouverture de **Pour toi**).

### Sources de données et appels depuis le navigateur (CORS)

Toutes les API utilisées autorisent les appels depuis un site web : **aucun serveur intermédiaire (proxy) n'est nécessaire**.

| Source | Sert à | Clé | Appelable du navigateur |
|---|---|---|---|
| TVMaze `api.tvmaze.com` | Séries, saisons, épisodes, numérotations des plateformes (Netflix…) ; acteurs et leurs autres séries (suggestions) | Aucune | ✅ vérifié |
| iTunes Search `itunes.apple.com` | Films : titre, affiche (600×600), résumé français | Aucune | ✅ vérifié |
| Wikidata `query.wikidata.org` | Films : recherche, année, pays de production, genres, durée. Séries : recherche par début de titre | Aucune | ✅ vérifié |
| Wikipédia `fr.` / `en.wikipedia.org` | Films : affiche et résumé d'introduction | Aucune | ✅ vérifié |
| MyMemory `api.mymemory.translated.net` | Traduction anglais → français | Aucune | ✅ vérifié |
| TMDB `api.themoviedb.org` (facultatif) | Thèmes (mots-clés), note du public, œuvres proches, plateformes de streaming en France (données **JustWatch**), affiches des choix de départ | **Clé gratuite** dans `js/config.js` (6.4) | ✅ vérifié (`access-control-allow-origin: *` ; sans clé : réponse 401) |
| Jikan `api.jikan.moe` (MyAnimeList) | Animes : recherche (titres japonais, anglais, français), épisodes récap / hors-série, films et suites liés | Aucune | ✅ d'après sa documentation (pas joignable depuis l'environnement de test) |

### Vitesse et fluidité (V6, mission 2)

**Comment c'est fait**
- **Pages à la demande** (`js/app.js`, fonction `route`) : seules l'authentification, la collection et la barre de recherche sont dans le code de démarrage ; chaque autre page est un `import()` chargé à la première visite (« Chargement… » seulement si ça traîne plus de 0,25 s, bouton **Réessayer** si le réseau coupe). 2,5 s après l'affichage, `prefetchPages()` demande **toutes** les autres pages en arrière-plan (priorité basse, rien en mode « économie de données » ni en connexion 2G) : la 1re ouverture d'un onglet est instantanée.
- **Fichiers du démarrage demandés ensemble** (`js/preload.js`) : au lieu de découvrir les fichiers un niveau après l'autre (un aller-retour réseau par niveau), la liste complète (`#modules-demarrage` dans `index.html`) est demandée d'un coup juste après la 1re image (sinon elle ralentissait la mise en page de 0,9 s sur téléphone). **Si tu ajoutes ou retires un fichier JavaScript** : `node tests/unit/modulepreload.test.mjs --ecrire` met les deux listes (`#modules-demarrage`, `#pages-plus-tard`) à jour dans `index.html` ; sans argument, il vérifie qu'elles sont exactes.
- **Affiches** : `loading="lazy"` ne marche que si l'attribut est posé **avant** `src` (`js/ui/cards.js`) ; sinon le navigateur télécharge tout de suite. Collection et « À voir » : `lazyGrid` dessine 60 cartes puis la suite quand on approche du bas.
- **Données** : `fetchAll` (`js/store.js`) lit les paquets de 1 000 lignes en parallèle ; `loadCast` aussi ; la page d'une liste demande liste, œuvres, membres et amis ensemble.
- **Police** : `css/fonts.css` + `fonts/` (Manrope, licence SIL OFL) ; la règle de sécurité (CSP) n'autorise plus aucun serveur de polices.
- **Base** : `friends_loved()` sans `OU` dans les jointures (`supabase/migration_v6_vitesse.sql`) ; temps de chaque requête de démarrage vérifié avec `EXPLAIN ANALYZE` (5 à 6 ms pour 1 560 œuvres et 10 946 notes : les index existants suffisent) ; conseils de performance de Supabase lus : 8 clés étrangères sans index (6 ajoutées, les 2 autres ne servent presque jamais) et 5 index « inutilisés » (conservés : ils ne coûtent presque rien et servent aux suppressions et aux pages rarement visitées).

**Mesurer** (pile locale uniquement, jamais de vraies données) : `bash up.sh <dépôt>` (pile de test), puis
```
KEYS_FILE=…/keys.env node tests/perf/seed.mjs                 # comptes perf-vide / perf-plein + 12 amis
KEYS_FILE=…/keys.env node tests/perf/serve.mjs &              # site en HTTP/2 + gzip, cache 10 min, comme GitHub Pages (https://localhost:8443/)
PROFIL=iphone COMPTE=plein ETIQUETTE=apres node tests/perf/mesure.mjs
node tests/perf/tableau.mjs plein                              # tableau avant → après (fichiers /tmp/perf-<avant|apres>-<profil>-<compte>.json)
```
`PROFIL=iphone` = iPhone 13, 4G lente (150 ms, 1,6 Mbit/s), processeur 4 fois plus lent ; `ordinateur` = 20 Mbit/s, 20 ms. `COMPTE=vide|plein`. Les sources de films (TVMaze, iTunes, Wikidata, Wikipédia) sont **simulées** (réponses fixes, même latence et même débit) pour que deux mesures soient comparables ; `SOURCES=reelles` pour les vraies. « Avant » = le site de la version précédente servi sur https://localhost:8444/ (`REPO=<dossier> PORT=8444 NO_GATEWAY=1 node tests/perf/serve.mjs`), puis `bash tests/perf/tout.sh avant`. Variables utiles : `SEULEMENT=a,b` (rejouer ces scénarios seulement, ajoutés au fichier existant), `DETAIL=1` (requêtes Supabase par scénario), `CHRONO=1` (leur ordre dans le temps), `PROFIL_CPU=<id>` (où le processeur passe son temps). **Prêt** = plus de rond qui tourne visible et du contenu à l'écran.

**Ce qui reste lent, et pourquoi** (compte très rempli, iPhone 4G lente, sauf mention)
- **Ouvrir le site avec un compte de 1 560 œuvres et 10 946 notes : 2,5 s à la connexion, 1,0 s au retour** (après la V6 : copie sur l'appareil, seules les modifications sont téléchargées ; avant 2,5 s). La 1re connexion sur un appareil télécharge toujours les 266 Ko de données (1,3 s au minimum à 1,6 Mbit/s). Avec un petit compte : 0,7 s (connexion), 0,9 s (retour).
- **Page de connexion, 1re visite : 2,6 s** : 299 Ko à télécharger (dont 210 Ko de code) ; sur ordinateur 0,34 s. Les visites suivantes viennent du cache.
- **Prochainement, 1re ouverture : 5,7 s** (après la V6 ; banc réaliste, avant 9,1 s) : 14 jours de programmes TVMaze (3 listes web + la télévision française par jour) et le prochain épisode de chacune des 60 séries suivies (4 à la fois : TVMaze limite ces demandes). Les cartes s'affichent au fur et à mesure ; les visites suivantes demandent seulement ce qui a changé (2,1 s 7 h plus tard, avant 11,4 s).
- **Recherche (« matrix ») : 1,8 s** (après la V6 ; banc réaliste, avant 1,9 s) : dépend de la réponse de Wikidata (la plus lente) ; les affiches ne sont plus chargées qu'à l'approche de l'écran. Taper puis Entrée : 2,1 s (avant 3,5 s).
- **Fiche d'une série de 1 100 épisodes : 1,7 s** : TVMaze envoie toute la série d'un coup (278 Ko). Une saison de 52 épisodes s'ouvre ensuite en 0,13 s.
- **Import d'un historique Netflix de 5 000 lignes : 6,8 s** (après la V6 ; banc réaliste, avant 11,8 s) : 60 œuvres à chercher sur TVMaze et Wikidata, 5 à la fois mais jamais plus de 2 demandes à TVMaze ni 4 à Wikidata (ces services bloquent au-delà). Sur le vrai TVMaze, au-delà de 20 recherches en 10 secondes, il faut attendre : un très gros import peut donc prendre un peu plus longtemps.
- **Amis, Confidentialité : 0,4 s** : deux aller-retours réseau d'affilée (les amis, puis leurs pseudos) à 150 ms chacun.
- **Pour toi, 1re ouverture : 0,18 s** (le temps de charger la page si elle n'est pas encore préchargée), puis instantané ; le premier calcul de suggestions dépend de Wikidata (voir « Limites »).

### Après la V6 : copie sur l'appareil et autres gains

**Comment c'est fait**
- **Copie sur l'appareil** (`js/localdata.js`) : IndexedDB, une copie par compte (`{ format, user, savedAt, data }`), écrite quand le navigateur est libre (et au moment de quitter la page), jamais pendant une vérification. Une copie d'un autre compte ou d'un ancien format est ignorée ; « Se déconnecter » efface tout.
- **Démarrage** (`js/app.js`, `bootFromDevice`) : si une session existe et une copie aussi, la page s'affiche avec la copie avant même que Supabase ait répondu, puis `verifyDeviceCopy` lance la vérification (`syncAll({ boot: true })`, `js/live.js`). Sans réponse : message « Hors connexion », nouvel essai toutes les 15 s (3 fois).
- **Ce qui a changé seulement** (`js/store.js`, `syncTable`) : la fonction `my_data_version` (déjà en ligne) donne pour chaque table le nombre de lignes, la date de la dernière modification et une somme de contrôle. Si tout est pareil : rien d'autre n'est demandé. Sinon : les lignes modifiées depuis la dernière date connue (moins 2 minutes de marge), puis, si le compte ne tombe toujours pas juste (suppression), la liste des identifiants pour retirer ce qui a disparu ; en dernier recours, tout est relu. Les écritures (noter, ajouter…) attendent la fin de la vérification (10 s au plus).
- **Prochainement** (`js/api/upcoming.js`, `js/views/upcoming.js`) : `/updates/shows?since=day|week` de TVMaze dit quelles séries ont changé (ajouter ou annoncer un épisode compte comme un changement, d'après la documentation de TVMaze) ; une série inchangée dont l'épisode annoncé n'est pas passé garde sa réponse. Programmes web : `country=` (plateformes mondiales), `US`, `GB` au lieu de tous les pays ; 6 demandes à la fois (ces programmes sont en cache chez TVMaze), plus de pause fixe (en cas de « trop de demandes », on attend et on réessaie, comme TVMaze le conseille) ; premières gardées 12 h au lieu de 6 h ; redessins regroupés, espacés de 4 fois leur durée (de 16 à 400 ms) : jamais plus d'un cinquième du temps à redessiner.
- **Recherche** (`js/catalog.js`, `sharedSearch`) : une recherche en cours (source + texte) est partagée ; la barre « passe la main » à la page de résultats quand on appuie sur Entrée (1,5 s pour la reprendre). Page de résultats (`js/views/results.js`) : affiches chargées à 250 px de l'écran (`nearLoader` dans `js/ui/cards.js`), cartes gardées d'une source à l'autre.
- **Import** (`js/import/match.js`) : 5 œuvres à la fois, files d'attente par source (TVMaze 2, Wikidata 4), nouvel essai après « trop de demandes ».
- **`findItem`** (`js/store.js`) : un index (source + identifiant, identifiant Wikidata) remplace le parcours des milliers d'œuvres à chaque appel ; il se met à jour tout seul quand la liste des œuvres change.
- **Banc de mesure réaliste** (`tests/perf/serve.mjs`) : programmes TVMaze de ~38 Ko compressés par jour (tous pays), prochain épisode ~1 Ko, `updates/shows`, recherches TVMaze et Wikidata qui trouvent le titre exact, sorties de films Wikidata ; délais de réponse des vraies sources (TVMaze 60 ms, Wikidata 350 ms, iTunes 150 ms) ; le JSON compte pour sa taille compressée (`tests/perf/mesure.mjs`). Nouveaux scénarios : `recherche-entree` (taper puis Entrée) et `prochainement-lendemain` (copies vieillies de 7 h).

### Gestes et transitions (V7, mission 2)

**Comment c'est fait** (aucune bibliothèque : tout est écrit à la main, environ 1 400 lignes)
- **`js/ui/motion.js`** : ressorts « façon iOS » (la courbe d'un ressort amorti est calculée une fois puis jouée par le navigateur avec `linear()` dans les Web Animations, sans script à chaque image ; repli `cubic-bezier` sur les vieux navigateurs), vitesse du doigt (100 dernières ms) pour lancer le ressort au lâcher, compteur d'images par seconde (`window.MCMotion.log`), **effets allégés** automatiques (plus d'un tiers d'images trop lentes deux fois de suite, téléphone à 2 Go de mémoire ou moins, ou « Réduire les animations ») ; choix forcé dans Réglages > Appli (`localStorage` `macinetheque:mouvement` = `complet` / `leger`).
- **`js/ui/transitions.js`** : juste avant de dessiner une page, la page affichée est **déplacée telle quelle** dans un calque fixe (`.ghost`) ; la nouvelle page se dessine à sa place, puis les deux bougent ensemble (`transform` et `opacity` uniquement). Le sens (avancer / reculer) vient d'un numéro rangé dans chaque entrée d'historique (`history.state.mcIdx`). Après une ouverture, le calque de la page d'avant est gardé caché (`content-visibility: hidden`, 4 au plus) : c'est lui qui apparaît sous le doigt pendant le geste retour. Safari qui a déjà animé son propre geste retour (`hasUAVisualTransition`) : aucune animation en plus.
- **`js/ui/gestures.js`** : panneaux (chaque `.modal` reçoit une entrée d'historique, une poignée, et se tire vers le bas), appui long (420 ms, menu `.ctx`), retour en haut.
- **`js/ui/launch.js`** (tout petit, chargé au démarrage) : ouverture de l'appli (le logo s'efface sur la page déjà dessinée) et proposition d'installation d'Android gardée pour le bouton des Réglages. **`transitions.js` et `gestures.js` (~56 Ko) ne sont chargés qu'après la première image** (`startMotion` dans `js/app.js`) : le démarrage n'attend pas les gestes ; s'ils ne se chargent pas, le site marche quand même, sans animation.
- **`js/ui/swipe.js`** : cartes à glisser (`touch-action: pan-y` : le défilement vertical reste au navigateur ; un geste commencé collé au bord est laissé au retour de Safari). **`js/ui/stars.js`** : glisser sur les étoiles.
- **`css/gestures.css`** : styles de tout ça (couleurs du thème uniquement), boutons qui s'enfoncent, champs en 16 px, plus de rebond de la page (`overscroll-behavior: none`).
- **Couleurs et icônes (V8)** : tout est dans `js/theme.js` (9 couleurs + « Ma couleur », base noir/blanc/gris, contrastes garantis) et `js/app-icon.js` (les dessins). `node tests/unit/icones.mjs --ecrire` refabrique `icons/theme/`, `manifests/`, `favicon.svg` et `favicon-32.png` ; sans argument il vérifie qu'ils sont à jour. « Ma couleur » : l'iPhone reçoit une image dessinée sur place, Android celle de la couleur la plus proche. Écran : `js/views/appearance.js` ; essai sans enregistrer : `MCTheme.preview`.
- **Écrans de démarrage de l'iPhone** : `icons/demarrage/` (11 tailles d'iPhone × clair / sombre), fabriqués depuis le vrai écran d'ouverture du site par `node tests/unit/splash.mjs` (qui met aussi à jour les balises de `index.html`).

### Statistiques en onglets et Ton année ciné (V7, mission 3)

- **Calculs** : tous dans `js/stats/core.js` (nouvelles fonctions pures `calendarHeatmap`, `weekdayStats`, `longestStreak`, `peakTimes`, `recordsOf`, `peopleAndDecades`, `publicGap`, `yearProjection`), à partir des visionnages déjà calculés : mêmes règles de période que le reste.
- **Affichage** : `js/views/stats.js` (onglets, filtres Films / Séries / genre appliqués AVANT tout calcul, partage) et `js/views/stats-more.js` (panneaux Temps, Notes, Goûts, Records, Amis) ; graphiques en SVG maison dans `js/ui/charts.js` (`heatmapChart`, `radarChart`) ; styles dans `css/stats.css` (variables du thème seulement : noir, blanc, gris).
- **Amis** : `friendCompatRows()` (`js/friends.js`) lit ce que chaque ami laisse voir (`friend_view`, c'est la base qui décide), 6 amis à la fois, résultat gardé 1 minute. Aucun SQL : le classement de décembre compte les films de l'année dans les notes que l'ami partage.
- **Image de partage** : `renderStatImage` / `shareStat` (`js/recap/share.js`), canvas 1080 × 1080 aux couleurs du thème.
- **Ton année ciné** : `listRecaps()` (`js/recap/service.js`) ne propose le récap de l'année que si `prefs.year_recap` est vrai (réglage déjà stocké dans `user_settings.prefs`, sans migration) ; `js/recap/story.js` : écran « meilleur ami ciné » + boutons Retour / Suivant.
- **Pas fait** : l'« heure où tu regardes le plus » (le site ne garde que le jour de visionnage, pas l'heure), les plateformes les plus utilisées (la disponibilité TMDB est lue en direct, jamais gardée) et les langues (non enregistrées) ; le classement par année n'utilise que les notes que l'ami partage.

### Ce soir, listes, alertes, badges et hors ligne (V7, mission 4)

- **Ce soir** : calculs purs dans `js/reco/tonight.js` (`detectMoods` d'après l'heure d'ouverture, le jour et tes dernières notes — l'heure de visionnage n'est pas stockée —, `tonightPicks` avec les filtres et les refus, `refusalWeights`, `surprise`) ; page `js/views/tonight.js` (#/ce-soir). Les refus « Pas ce soir » restent sur l'appareil (`localStorage`). Entre potes : `duo_match` (accord de goûts, existant) + `tonight_seen` (SQL, renvoie seulement les œuvres déjà vues par un ami qui partage ses notes, jamais ses notes). L'ancien panneau « Ce soir… » de Pour toi est retiré.
- **Listes** : `js/lists.js`, `js/views/lists.js` ; la base (`can_read_list`) laisse lire une liste à son propriétaire et aux membres encore amis ; seul le propriétaire la modifie ; `public_list` ne renvoie plus rien.
- **Alertes** : `js/alerts.js` (une vérification par jour et par appareil, 60 œuvres « À voir » au plus) → `notify_platform` (SQL, 20 par jour au plus, adresse vérifiée) → la fonction d'envoi existante (3 par jour, silence la nuit, regroupement).
- **Badges** : `js/badges.js` (16 badges, niveaux `id-n`), `js/views/badges.js` (médailles SVG, noir et blanc).
- **Hors ligne** : `js/ui/offline.js` (bandeau), file d'attente des notes dans `js/store.js` (`queueRating`, `flushPending`, `pendingCount`).
- **Pas fait** : démarrage guidé (V8). « Affiner mon classement » : fait en mission 6.

### Animations d'ajout et Affiner mon classement (V7, mission 6)

- **Animations d'ajout** : `js/ui/added.js` (coche dessinée, affiche qui file en arc vers l'onglet avec Web Animations — transform et opacity seulement, 380 ms —, saut de l'icône et « +1 », bandeau flouté avec « Annuler », réglage `macinetheque:ajout` sur l'appareil), `css/added.css`. `showSaved` (`js/ui/confirm.js`) passe par là sauf en « Grand écran » ; `showWatchAdded` sert à tous les « À voir ». L'affiche part de l'affiche si elle est à l'écran, sinon de l'endroit touché. Coupé si « réduire les animations » ou téléphone lent (`liteMotion`). Mesure : `MCMotion.log` (type « ajout »).
- **Annuler** : une note remet la ligne d'avant (ou la retire, et remet l'œuvre dans « À voir » si la note l'en avait sortie) ; « À voir » retire l'œuvre ; une suppression sur la fiche se rétablit.
- **Classement** : règles dans `js/ranking.js` (dichotomie, 3 questions au plus, une liste par « type + note » dans `prefs.classement`, clés `source:identifiant` qui survivent à une restauration) ; affichage `js/views/ranking.js` (encadré après une note, page `#/classement`). Seules les notes directes de l'œuvre entière sont classées (pas les moyennes d'épisodes).

### Rangement, premier lancement, astuces et Aide (V8, mission 5)

- **Pages et réglages trouvables** : une seule liste, `js/pages.js` (titre, chemin, mots associés). Nouvelle page ou nouveau réglage : y ajouter une ligne. Affichage : `js/ui/search.js`, `js/views/results.js`, `js/views/settings.js`.
- **Raccourcis** : `js/ui/doors.js`. « À voir » ouverte depuis la Collection garde un lien « ‹ Collection » (retenu dans l'entrée d'historique).
- **État du tuto** : `prefs.guide` (`js/guide.js`), réuni entre deux appareils sans rien perdre (`merge`). Aucun SQL. Démarrage : `js/guidestart.js`, après la vérification des données.
- **Visite** : `js/views/welcome.js` (obligatoire une fois : `prefs.guide.visit.obligatoire`, plus `film` et `serie` pour les deux notes ; pour refaire voir à tout le monde, changer ces noms). **Astuces** : `js/tips.js` (textes, déclencheurs, plafonds, tout au même endroit). **Aide** : `js/views/help.js`, **découvertes** : `js/discoveries.js`. Une fonction signale qu'elle a servi avec `did('…')` (`js/utils.js`).
- **À chaque nouvelle version** : ajouter un bloc en haut de `js/news.js` (3 lignes au plus) ; « Quoi de neuf » s'affiche alors une fois à chacun. Une ligne avec `when` reste cachée tant que la fonction n'est pas là.

### Fluidité des animations (après la V7)

Mesuré d'abord, corrigé ensuite (détail et chiffres : `tests/fluidite/RESULTATS.md`).
- **Cause principale (iPhone)** : Safari ne confie à la puce graphique (Core Animation) ni les courbes `linear(…)`, ni le tracé d'un SVG (`stroke-dashoffset`), ni `border-radius` ; et une seule animation non confiée sur un élément y fait tomber **toutes** les autres de cet élément sur le processeur principal (règles lues dans le code de WebKit). Nos « ressorts » étaient des `linear(…)` : sur iPhone, tout le parcours d'ajout passait par le processeur principal. Chromium et le WebKit de Linux des tests, eux, accélèrent `linear(…)` : c'est pourquoi les tests d'avant ne voyaient rien.
- **Ressorts** (`spring`/`play`, `js/ui/motion.js`) : la même courbe, mais découpée en 16 à 48 images clés reliées par des segments droits (`sampleKeyframes`) : rendu identique à l'œil, et Safari la joue sur la puce graphique.
- **Coche** : plus de tracé SVG ; une fenêtre qui glisse (`translateX` d'un cadre `overflow: hidden` et de son contenu en sens inverse) découvre la coche de gauche à droite. Même chose pour la grande coche de confirmation et des badges (`mark()` dans `js/ui/confirm.js`). Le fondu de sortie de la petite coche joue enfin (avant, `animation-fill-mode: both` le bloquait et la coche disparaissait d'un coup).
- **Coins de l'affiche qui s'agrandit** : au lieu d'animer `border-radius`, deux copies superposées (coins ronds dessous, coins de la fiche dessus) en fondu (`flyer`/`corners`, `js/ui/transitions.js`).
- **Retour au toucher** : `startAdded` (`js/ui/added.js`) dessine la coche et lance l'affiche **avant** d'attendre la base ; le bandeau « Annuler » suit l'enregistrement ; en cas d'échec, `cancel()` retire tout. Branché sur la fiche (note, « À voir ») et sur tous les « À voir » (Explorer, Ce soir, à deux, amis, profil, Pour toi, appui long).
- **Rien qui saute** : `glide()` (`js/ui/motion.js`) applique un changement de page en gardant l'élément touché à sa place (la page défile d'autant dans la même image, avec une cale invisible en bas si la page raccourcit tout en bas) et en faisant glisser les blocs déplacés (technique « FLIP », `transform` seulement). Le bouton « À voir » réserve la largeur de son texte le plus long (`.btn__label`, texte invisible en `::after`).
- **Petites corrections** : l'étoile choisie rebondit en Web Animations (plus de recalcul forcé de la page ni de conflit avec sa transition) ; les affiches déjà en cache ne refont pas leur fondu (60 couches graphiques d'un coup au retour sur la collection) ; les animations CSS ne redémarrent plus dans la page qui s'en va (`.ghost__page`) ; les badges et célébrations attendent la fin de l'affiche qui file.
- **Effets allégés automatiques** (`frameMeter`) : une image n'est « ratée » qu'au-delà de 50 ms, les 2 premières ne comptent pas, et il faut plus de la moitié d'images ratées sur 3 animations d'affilée (avant : un tiers à plus de 34 ms deux fois, ce que le mode économie d'énergie à 30 images/s déclenchait).
- **Sonde** (`tests/fluidite/sonde.js`) : juge chaque animation avec les règles de Safari sur iPhone, compte les images, le délai toucher → retour et les sauts de mise en page. **Banc avant / après** : `tests/fluidite/mesure.mjs`.

### Transitions de chaque bouton (V8, mission 8)

Tous les boutons de toutes les pages ont été mesurés image par image, puis corrigés (détail et chiffres : `tests/transitions/RESULTATS.md`).
- **Moteur « rien ne saute »** (`js/ui/fluide.js`, lancé par `js/app.js`) : avant chaque appui, il relève la place des blocs de la page et des fenêtres ; si le bouton les déplace, ils glissent de l'ancienne place à la nouvelle (`translate`, joué par la puce graphique). Il reconnaît aussi un bloc redessiné (même type, même texte ou même rang), laisse un glissement en cours continuer, et fait apparaître en fondu ce qui est nouveau. **Rien à écrire dans une page** ; pour l'éviter sur un bloc qui a sa propre animation : attribut `data-sans-glisse`.
- **Défilement** : le site le gère seul (`history.scrollRestoration = 'manual'`). Sur Android et ordinateur, le navigateur remontait tout en haut quand le bouton touché disparaissait : `keepPlace()` l'en empêche.
- **Fermer une fenêtre** : toujours `vanish(node)` (`js/ui/motion.js`), jamais `node.remove()` après un délai écrit à la main. La fenêtre part quand sa transition est vraiment finie.
- **Mémoire des pages** (`js/remember.js`) : `showThenRefresh(nom, lire, dessiner)` montre ce qu'on avait déjà puis met à jour ; `forget(nom)` après une modification. En mémoire vive seulement, par compte.
- **Retour au doigt** : règles `:active` dans `css/gestures.css`. Nouveau type de bouton : l'y ajouter (le test permanent le signale).
- **Chargements** : un « Chargement… » n'apparaît qu'après 250 ms (`css/style.css`) ; une page qui se met à jour garde l'ancien contenu au lieu de se vider.

### Juridique, anti-copie et admin « Aujourd'hui » (V7, mission 5)

- **Pages juridiques** : `js/views/legal.js` (`#/conditions`, `#/vie-privee`, `#/mentions-legales` ; sans compte, ouvertes depuis l'écran de connexion avec « Retour »). Le texte décrit ce que le site garde vraiment : à mettre à jour si une donnée, une source ou une durée de conservation change. Base de données en Europe (Supabase, Stockholm) ; pas de bandeau cookies (stockage strictement nécessaire, lignes directrices CNIL) ; TVMaze crédité (licence CC BY-SA) ; TMDB et JustWatch déjà crédités.
- **Anti-copie** : `LICENSE` (tous droits réservés, consigne aux IA), balises `copyright` / `robots noindex noai` / filigrane `generator`, verrou d'adresse (`js/verrou.js`, `ALLOWED_HOSTS` dans `js/config.js`, aussi sur `admin.html`), alertes au propriétaire quand quelqu'un essaie une copie (notification « Alerte copie », une par heure au plus). **`export_all_users` et `MOTEUR_CLE` : ne jamais les utiliser, même pour un test.** Pas de code minifié : le site n'a pas d'étape de fabrication, et tant que le dépôt est public, le code lisible est de toute façon sur GitHub.
- **Admin** : `js/views/admin-today.js` + `admin_today_data()` (une seule lecture, rien pour un non-admin) : jour, hier, par heure, 24 derniers ajouts (titres sans compte), erreurs par jour et regroupées, notifications (appareils, envois, dernier passage lu dans `net._http_response`), alertes copie.
- **Notifications** : la cause du « je n'en reçois aucune » était la recherche des nouveaux épisodes : seule une série dont au moins un **épisode** était noté était surveillée (3 séries sur 16 chez le propriétaire, et une seule notification envoyée en deux semaines). Maintenant (`followInfo` / `freshEpisodes` dans `send-notifications/handler.js`) : série notée en entier ou par saison → nouveaux épisodes des saisons non notées ; série dans « À voir » → début d'une nouvelle saison ; série abandonnée → rien.

## Limites à connaître

- **Films** : l'API iTunes ne renvoie aujourd'hui presque plus de films (« Inception » y est introuvable) et bloque au-delà d'une vingtaine de recherches par minute. Le site l'interroge toujours en premier, mais c'est **Wikidata + Wikipédia** qui fournit la plupart des films. Conséquences : les affiches venant de Wikipédia sont de petite taille, et le « résumé » est l'introduction de l'article Wikipédia plutôt qu'un vrai synopsis.
- **Recherche de films** : elle passe par Wikidata, qui met d'une à quelques secondes à répondre. Les séries (TVMaze) s'affichent tout de suite, les films arrivent un instant après.
- **Recherche de séries** : TVMaze ne cherche que des mots entiers. Les séries sont donc aussi cherchées sur Wikidata, qui trouve les débuts de titre (« break » → Breaking Bad) ; elles apparaissent alors une ou deux secondes après les premières suggestions.
- **Traduction** : MyMemory offre 5 000 caractères par jour sans inscription. Les résumés d'épisodes ne sont donc traduits que lorsqu'ils apparaissent à l'écran, et chaque traduction est conservée pour toujours dans Supabase. Pour passer à 50 000 caractères par jour, indique une adresse email dans `MYMEMORY_EMAIL` (`js/config.js`) — elle sera visible publiquement dans le code.
- **Suggestions** : le premier calcul prend 7 à 30 secondes selon la vitesse de Wikidata (les premières idées s'affichent dès qu'une moitié est prête) ; il continue même si tu changes de page, et les ouvertures suivantes sont instantanées pendant 24 h. Les « acteurs principaux » d'un film sont ses acteurs les plus connus, faute d'ordre d'affiche dans Wikidata. Les acteurs de films et de séries ne sont pas reliés entre eux : aimer un acteur dans une série ne fait pas encore remonter ses films.
- **Suggestions : ce qui n'est pas pris en compte** : un film **revu** ne pèse pas plus (le site ne garde qu'une note par film) ; la note du public ne compte que si TMDB est branché (6.4) ; la durée n'est un critère que pour les films.
- **Affiches des suggestions de films** : elles viennent de Wikipédia, une par une. Si Wikipédia limite les demandes, certaines apparaissent avec quelques secondes de retard, ou à la visite suivante.
- **TMDB (mission 3)** : la clé est visible dans le code du site (comme la clé Supabase « publishable ») ; si quelqu'un s'en servait en masse, TMDB pourrait la limiter ou la couper (le site continuerait sans) : tu pourrais alors en créer une autre. TMDB limite à environ 40 requêtes par seconde : le site en fait 6 à la fois, attend si TMDB répond « trop vite » et **se met en pause 2 minutes** après 5 pannes de suite. Les thèmes de **tes** œuvres sont demandés une fois (en arrière-plan, les mieux notées d'abord ; avec une très grosse collection, la toute première fois peut prendre quelques minutes, sans rien bloquer) puis revérifiés au bout de 90 jours (30 jours pour une œuvre que TMDB ne connaît pas). **Où regarder** : les données JustWatch ne sont pas toujours à jour ; le site les garde 3 jours et affiche la date de vérification. Un film dont le titre ou l'année ne correspond pas exactement à une fiche TMDB reste « inconnu » plutôt que d'afficher les plateformes d'une autre œuvre. Une idée de TMDB sans identifiant Wikidata (film) ou sans fiche TVMaze (série) n'est pas proposée. **Les gains réels sur tes suggestions ne sont pas mesurables sans ta clé** : nos tests utilisent un faux TMDB (voir « Tests réalisés ») et une simulation de goûts cachés ; c'est à toi de voir si les nouvelles idées te plaisent.
- **Supabase gratuit** : un projet sans aucune visite pendant une semaine est **mis en pause**. Tes données ne sont pas perdues : rouvre le tableau de bord Supabase et relance le projet avec le bouton proposé.
- **Acteurs des films** : Wikidata ne donne pas l'ordre de l'affiche ; les « acteurs principaux » d'un film sont donc ses 10 acteurs les plus connus. Pour les séries, ce sont les 10 premiers de la distribution TVMaze. Quelques photos manquent : un rond avec les initiales les remplace.
- **Durées** : quand ni Wikidata ni TVMaze ne connaissent la durée, le site compte 110 min par film et 45 min par épisode, et l'indique (« durée estimée »).
- **Netflix et Prime Video** : aucun des deux ne permet à un autre site de se connecter à ton compte (pas d'accès officiel), et il ne faut jamais donner ce mot de passe à un autre site. L'import part donc du fichier que Netflix te laisse télécharger et du texte de la page d'historique de Prime Video. Netflix donne les titres d'épisodes en français et TVMaze en anglais : quand le titre ne correspond pas, l'épisode est placé au plus petit numéro libre de la saison, dans l'ordre où tu les as vus. Netflix compte aussi ce qui a seulement été commencé. Les procédures des tutoriels ont été vérifiées le 19/11/2026 sur les pages d'aide officielles ; si une plateforme change ses menus, la date en bas de chaque tutoriel le signale.
- **Hors-ligne** : l'application s'ouvre sans réseau et on peut noter une œuvre déjà dans la collection (envoyée au retour du réseau) ; chercher, ajouter une nouvelle œuvre ou modifier une liste demande une connexion. Une note en attente reste sur cet appareil jusqu'à son envoi (même après une déconnexion : elle part à la prochaine connexion du même compte, sur ce même appareil).
- **Animes (MyAnimeList, via Jikan)** : service gratuit limité à environ 1 demande par seconde ; le site attend son tour et garde les réponses 7 jours. S'il est en panne, les animes restent trouvables par TVMaze et Wikidata, sans les repères « Récap / Hors-série ».
- **Trous des séries** : « Vérifier mes séries » compare avec les chiffres de Wikidata, qui comptent parfois un téléfilm ou une saison annoncée : un message peut donc apparaître alors que rien ne manque vraiment.

## Tests réalisés

Le site a été testé dans un vrai navigateur (Chromium piloté automatiquement) contre une installation locale des briques logicielles de Supabase (leur base PostgreSQL, leur serveur d'authentification, leur API de données) et contre les vraies API de films et séries.

| Domaine | Vérifications |
|---|---|
| **Sécurité (RLS)** — 65 contrôles | Deux comptes A et B : B ne voit aucune ligne de A, ne peut ni modifier ni supprimer ses notes (même en visant leurs identifiants), ni écrire en son nom, ni rattacher une note à une œuvre de A ; un visiteur non connecté n'a accès à rien ; notes hors de 1 à 5 refusées ; pas de doublon par (utilisateur, œuvre, saison, épisode). |
| **Couverture du catalogue** — 1 478 œuvres | Les 569 films les plus connus au monde, 266 films français, 500 séries très connues et 143 séries françaises, passés un par un dans la recherche du site : **1 478 trouvés sur 1 478**, dont 1 477 dans les 8 premières suggestions (le dernier, raté passager de Wikidata, est trouvé en tête au nouvel essai) ; titre original ou anglais : 784 sur 785. |
| **Recherche** | « Inception » (film) et « Breaking Bad » (série) trouvés, y compris dès « break » ; titres d'un mot courant (« Heat », « Seven », « Ça », « Alien », « Up » → *Là-haut*) ; films et séries mélangés ; attente de 300 ms ; texte grisé accepté par Tab et → ; flèches, Entrée, Échap ; message propre sans résultat. |
| **Fiches et notation** | Film : affiche, année, pays, genres, durée, note, commentaire, date, modification, suppression. Série : 5 saisons / 62 épisodes, note globale, note de saison, note d'épisode, « marquer toute la saison comme vue » sans écraser les notes. Tout est conservé après rechargement. |
| **Traduction** | Résumés de série et d'épisode traduits ; lien « voir l'original » ; aucune retraduction après rechargement (cache Supabase) ; quota dépassé et panne gérés. |
| **Collection, liste à voir, statistiques** | Les 4 tris, tous les filtres, recherche sans accents ; passage « à voir » → « vu » ; chiffres des statistiques comparés à un calcul indépendant. |
| **Comptes** | Inscription avec email de confirmation, connexion, déconnexion, session conservée, mot de passe oublié de bout en bout, lien expiré, pages inaccessibles sans connexion. |
| **Robustesse** | Chaque source coupée tour à tour : messages clairs, aucune erreur, la collection reste consultable. |
| **Mobile et PWA** | Format iPhone : aucun débordement, barre de navigation en bas ; manifest, icônes, service worker, ouverture hors-ligne. |
| **V2 — notation des séries** | Breaking Bad : saison 1 notée seule (aucun épisode créé) ; 3 épisodes de la saison 2 notés sans la saison ; série notée seule ; moyennes indicatives (« moy. épisodes 4,0 ») jamais enregistrées ; modifier, retirer ou supprimer un niveau ne touche pas aux autres ; « marquer toute la saison comme vue » avec date inconnue : 13 épisodes vus, aucune note. |
| **V2 — sélecteur de date** | Pré-rempli à la date du jour (heure de Paris) ; « Hier », « Choisir une date… », « Date inconnue » ; date future refusée par le site **et** par la base. |
| **V2 — confirmation en grand** | Coche, titre, « Saison 1 » / « S02E01 », étoiles ; disparition seule (~1,2 s) ou d'un clic ; écran d'échec avec « Réessayer » sans perte du commentaire ; version simple si « moins d'animations » est activé. |
| **V2 — suggestions** | Compte neuf : œuvres populaires + invitation à noter. Après 5 notes : films de Nolan en tête (« Parce que tu as aimé *Inception* (même réalisateur) »), jamais plus de deux à la suite, séries via les acteurs de Breaking Bad, rien de déjà noté, Cameron écarté après un 2★ ; cache relu sans aucune requête ; filtres ; « Déjà vu → noter » (film, et épisode précis d'une série), « À voir », « Pas intéressé » ; rien ne revient après rechargement. |
| **V2 — mots de passe et logo** | Œil (focus et curseur conservés), confirmation en direct, bouton bloqué tant que les deux diffèrent ; logo caméra partout, icônes 32 / 180 / 192 / 512, service worker en version 2. |
| **V3 — temps de visionnage** — 40 contrôles | Compte de test (7 œuvres, 14 notes datées) : somme des jours = total du mois, somme des mois = total de l'année, années + « date inconnue » = « depuis toujours » ; saison 1 marquée vue sans épisodes → 7 épisodes comptés, l'épisode noté à part une seule fois à sa propre date ; durée manquante complétée ; flèches bloquées avant le premier visionnage et après aujourd'hui ; graphiques (12 mois, 31 jours) ; liste d'un jour. |
| **V3 — acteurs** | Filtres Films / Séries / Les deux comparés au calcul commun ; aucun acteur de série dans « Films » ; préféré seulement avec au moins 2 œuvres notées (septembre : aucun) ; formats « 10 h · 1 œuvre » et « 4,6★ de moyenne sur 4 œuvres » ; fiche acteur ; initiales sans photo. |
| **V3 — récaps** — 31 contrôles | Bannière « Ton récap d'octobre est prêt » qui ouvre le récap ; pas de récap pour le mois en cours ni les mois vides ; écrans sans données sautés ; toucher, glisser, clavier, barres de progression ; chiffres animés (et directs si « moins d'animations ») ; image PNG 1080 × 1920 ; marqué vu dans Supabase ; cache relu, puis recalculé après une note modifiée ; année « en cours » au 2 décembre et définitive au 1er janvier (date simulée). |
| **V3 — thèmes** — 23 contrôles | Palette « Bleu givré » exacte au premier lancement ; 10 thèmes × sombre / clair appliqués en direct avec contrastes WCAG AA ; Duo ; couleur personnalisée (roue et code) avec nuances calculées ; mode automatique ; pas de flash (thème posé avant la feuille de style) ; même thème sur un 2e appareil après connexion ; Réinitialiser ; aucune trace d'ambre hors du thème « Ambre ». |
| **Semaine** — 11 + 7 contrôles | Semaine du lundi au dimanche (y compris à cheval sur deux mois ou deux années) ; somme des 7 jours = total de la semaine ; somme des semaines = total du mois ; moyenne par jour (sur les jours écoulés pour la semaine en cours) ; 7 barres « lun 9… dim 15 » ; flèches et calendrier (un jeudi choisi → sa semaine) ; tient sur iPhone SE. |
| **Import Netflix / Prime Video** — 36 + 27 contrôles | 16 formes de titres Netflix (français, anglais, « Partie », « Mini-série », « Stranger Things 2 », films avec « : ») ; dates françaises et américaines ; export Amazon ; texte Prime Video avec menus et boutons ignorés. Compte de test : Breaking Bad, La casa de papel, Stranger Things, Le Jeu de la dame, Intouchables, Parasite retrouvés ; titre inexistant dans « Non reconnus » ; épisode revu compté une fois à sa 1re date ; note 5★ conservée et date manquante complétée ; film retiré de « à voir » ; 2e import identique sans doublon. |
| **Accessibilité** — 52 pages contrôlées | Outil axe-core (règles WCAG 2.1 AA) sur les 13 écrans, sur ordinateur et iPhone, en mode sombre et clair : aucun défaut restant (contrastes, titres, libellés, graphiques, liens). Couleurs vérifiées sur 36 palettes (10 thèmes + couleurs extrêmes, sombre et clair) : texte des boutons lisible même au survol et à l'appui. Détecteur automatique de « null » / « undefined » affichés pendant tous les tests. |
| **Pannes des sources** — 6 contrôles | Wikidata, Wikipédia ou TVMaze coupés : fiche « indisponible » avec **Réessayer**, film déjà enregistré affiché depuis sa copie, recherche qui l'indique, statistiques toujours là ; base injoignable pendant une note : écran d'échec avec **Réessayer**. |
| **Recherche** — 7 contrôles | « inception » ne propose plus de séries sans rapport (« Deception ») ; les fautes de frappe (« breking bad », « stranger tings ») et les titres étrangers (« la casa de papel », « up » → *Là-haut*) restent trouvés. |
| **V3 — iPhone** — 22 contrôles | iPhone SE et iPhone 13 : barre du bas à 4 onglets lisibles, aucune page qui déborde, sélecteur de période sur une ligne, récaps en plein écran sans texte coupé. |
| **V3 — sécurité et migration** | 15 contrôles de plus : `recaps` et `user_settings` invisibles et intouchables pour un autre compte ; `people` / `item_cast` en lecture + ajout seulement, personne ne peut modifier ni effacer ; migration appliquée deux fois sans changer aucune donnée ; `schema.sql` complet vérifié sur une base neuve. |
| **V4 — couleur personnalisée (bug du rose)** — 7 contrôles | Roue de couleur balayée sur les 360° : le sélecteur n'est jamais retiré de la page pendant qu'on glisse, la couleur suit en direct, aucune couleur invalide enregistrée. |
| **V4 — import Netflix / Prime / Disney+** — 27 + 12 contrôles | Fichiers d'exemple réalistes (CSV, ZIP complet Netflix à 2 profils, JSON, Excel, PDF, ZIP Amazon et Disney) : fichier de 5 000 lignes reconnu à 98 % ; aucune note mise toute seule ; réimport sans doublon ; import interrompu repris ; 5 tutoriels vérifiés ; **aucune requête vers GitHub** ni page externe pendant tout le test (ordinateur et iPhone). |
| **V4 — mot de passe oublié** — 8 contrôles | « Mot de passe incorrect — Réinitialiser en 30 secondes » ; code envoyé tout de suite ; code faux refusé avec un message clair ; code + nouveau mot de passe sur un seul écran → connecté, en moins d'une minute. |
| **V4 — administration** — 28 + 16 contrôles | Un compte normal ne lit aucune donnée d'admin, même en appelant l'API directement ; le propriétaire nomme et retire un admin ; un admin nommé ne peut ni nommer d'admin, ni toucher au propriétaire, ni bannir / déconnecter / supprimer un autre admin ; journal ; connexion directe sur `admin.html` ; iPhone sans débordement ; plafond de 500 visites comptées par compte et par jour. |
| **V4 — amis et listes** — 57 + 69 + 19 contrôles | Appels directs à l'API comme un utilisateur malveillant : rien de visible sans amitié acceptée, rien au-delà de ce que l'ami partage, liste privée illisible, membre d'une liste qui perd l'accès quand l'amitié s'arrête, lien public en lecture seule ; parcours complet dans le navigateur, sur ordinateur et iPhone. |
| **V4 — notifications** — 27 + 14 + 5 contrôles | Chiffrement et signature vérifiés (normes RFC 8291 / 8292) ; bonne personne, bonne heure, jamais deux fois ; abonnement expiré supprimé ; **aucun envoi vers une adresse qui n'est pas un vrai service de notification** ; les deux clés vont toujours ensemble ; clés créées toutes seules par le serveur. |
| **V4 — Prochainement, À reprendre, personnes, badges, sauvegardes** | Recherche de films à venir, **Actualiser**, nouveaux épisodes repérés ; rangée À reprendre ; pages acteur / réalisateur ; badges et objectif ; export, réimport sans doublon, restauration, suppression du compte (tests `t_upcoming`, `t_resume_person`, `t_extras`). |
| **V4 — navigation** — 16 + 14 contrôles | 4 onglets (Collection, Pour toi, Amis, Stats) et sous-onglets, sur ordinateur, iPhone SE et iPhone 13 ; en mode clair : onglets et sous-onglets lisibles (contraste ≥ 4,5:1), onglet actif marqué par une pastille, aucun débordement. |
| **V5 — saisons, animes, vitesse, actualisation** | 19 contrôles sans navigateur (`node tests/unit/numbering.test.mjs`) : découpage Netflix, conversion des notes dans les deux sens, trous, numérotation continue des animes. Dans le navigateur : *La Casa de Papel* : 12 épisodes notés en numérotation d'origine → Netflix (S1 13 + S2 5) → retour (12 épisodes, mêmes notes) ; compte neuf : Netflix par défaut (5 saisons) ; 7 séries de test sans trou ; *One Piece* / *Naruto* en numérotation continue ; « Vérifier mes séries » ; recherche « naruto » (Anime / Film d'anime) ; actualisation au retour sur le site (ajout fait dans un autre onglet visible sans recharger), bouton ⟳, **tirer vers le bas sur iPhone** ; réglage coché par défaut ; site complet **sans la migration V5** sans erreur ; un compte B ne peut pas changer la numérotation d'une série de A ; ordinateur, iPhone 13, mode clair, aucune erreur JavaScript. Mesures iPhone 4G : Stats prêtes en 0,3 s (avant 35 s), Pour toi 7 à 30 s la première fois (avant 50 s) puis 0,1 s, Prochainement 0,1 s au retour (avant 3,4 s). |
| **V5 — amis, profil, confidentialité** — 67 + 32 contrôles | Appels directs à l'API comme un utilisateur malveillant (`node tests/social/db.test.mjs`) : un nouvel ami ne voit **rien** tant que le choix n'est pas fait ; chaque catégorie cachée l'est vraiment, par la base ; exception par ami ; un abonné ne voit que le réglage commun et seulement si « suivre » est autorisé ; blocage qui coupe tout dans les deux sens ; recherche de pseudos sans email et limitée à 40 par minute ; personne ne peut lire ni modifier les notifications d'un autre. Dans le navigateur (`tests/social/ui.test.mjs`) : pseudos proposés pendant la frappe (amis d'amis d'abord), demande d'un appui, écran de choix des deux côtés, « Tout partager » et « Choisir moi-même », profil selon ce qui est partagé, vue d'une œuvre d'ami, retour à la même position, aperçu « comme un ami », fil avec réactions et commentaires. |
| **V5 — objectifs, défis, écran de fin** — 14 + 48 contrôles | Calculs dans `js/stats/core.js` (`tests/social/goals.core.test.mjs`) ; écran de fin d'une saison et d'une série, **jamais pendant un import** ; objectifs (année, genre, série de jours) ; défi lancé à un ami, accepté, classement ; « Tes amis ont adoré » dans Pour toi. |
| **V5 — notifications** — 46 + 102 contrôles | Serveur (`tests/unit/notifications.test.mjs`) : 3 par jour au plus, rien entre 22 h et 8 h (heure de Paris), regroupement, un réglage par type respecté, jamais deux fois la même. Navigateur (`tests/social/notif.ui.test.mjs`, ordinateur, iPhone 13, sombre et clair) : cloche et nombre de non lues, centre des 30 jours groupé par jour, toucher → bon écran et marquée lue, « Tout marquer comme lu », réglages par type. |
| **V5 — sans la migration** — 21 contrôles | `tests/social/nomigration.ui.test.mjs` : base sans les nouvelles tables ni colonnes → toutes les pages s'affichent, pas de cloche ni d'écran de choix, aucune erreur JavaScript (ordinateur et iPhone en mode clair). En-tête avec la cloche sans débordement sur iPhone SE (320 px). |
| **V5 — bannissement (API)** — 24 contrôles | Appels directs comme un utilisateur malveillant (`node tests/admin/db.test.mjs`) : un non-admin ne peut ni bannir, ni débannir, ni lire le journal ni la liste des comptes ; impossible de se bannir soi-même ; un compte banni avec une connexion encore ouverte ne peut plus rien lire, écrire ni appeler ; reconnexion refusée (avant, la connexion plantait) ; il disparaît des amis, des profils, de la recherche et des liens de liste ; débanni → tout revient, données intactes. |
| **V5 — bandeau de notation, admin (navigateur)** — 23 contrôles | `tests/admin/ui.test.mjs` sur *Dark* (iPhone 13, ordinateur, mode clair) : « Tu as vu S01E03 ? » → un appui enregistre 4★ à la date du jour → S01E04 → « Vu, sans note » → « Noter la saison 1 ? » → « Tu as vu S02E01 ? » (le même dans « À reprendre ») → « Noter Dark ? » ; « Plus tard » revient à la visite suivante, « Ne plus proposer » jamais ; admin : recherche dès 1 caractère ; bannissement en deux confirmations avec motif → la personne connectée est renvoyée sur « Ton compte a été suspendu », ne peut plus se reconnecter, puis débannie se reconnecte. Anciens tests rejoués : amis 67 + 32, objectifs 48, notifications 46, sans migration 21 ; `schema.sql` installé sur une base neuve puis la migration rejouée. |
| **V6 mission 1 — import sans doublon** — 28 + 77 contrôles | `node tests/unit/backup-import.test.mjs` (sans navigateur) : mêmes œuvres reconnues par identifiant, *Dune* 1984 ≠ *Dune* 2021, une œuvre iTunes retrouvée par son identifiant Wikidata, fichier avec doublons internes, compte vide, compte rempli, double import (0 changement), conflits selon la règle, numérotations de série différentes (notes d'épisode ignorées et signalées). Dans le navigateur (`tests/reco/ui.test.mjs`) : export réel d'un compte → import dans un compte vide (5 œuvres, 5 notes, 1 « à voir », épisodes S1E1 et S1E2 bien rattachés) → même fichier réimporté : « rien à importer » → note modifiée dans le fichier : 1 différence, règles « plus récente » / « la mienne », sauvegarde de sécurité créée → fichier avec doublons : comptés une fois. iPhone en mode clair sans débordement. |
| **V6 mission 1 — Pour toi, réactions, Mes refus, Mes amis ont aimé** — 77 + 71 + 28 contrôles | `node tests/reco/engine.test.mjs` (profil, MMR, découvertes, raisons) ; `node tests/reco/db.test.mjs` (base : compatibilité lissée, avis négatifs, ami qui ne partage pas / non ami / bloqué / banni, visiteur refusé, quota de 120 appels par heure, 4 types de refus, refus d'un autre compte invisible et intouchable) ; navigateur : 8e carte = découverte, « Pourquoi ? », les 4 réactions écrites en base avec le bon type, **Annuler** dans les 8 secondes, Mes refus, onglet amis (niveaux Coupé / Faible / Normal / Fort, filtre par ami, avis négatif), **base sans la migration V6** (seul « Pas intéressé », tout le reste marche), ordinateur et iPhone en mode clair, aucun texte « null / undefined / NaN », aucune erreur JavaScript. Deux défauts trouvés et corrigés grâce à l'iPhone : le menu **Réagir** sortait de l'écran, puis passait sous la barre du bas. Anciennes suites rejouées : unitaires, amis 67, objectifs 48 (adapté : la rangée « Tes amis ont adoré » est devenue la section à part), sans migration 21, sécurité 133 + 19, admin 30 + 23. |
| **V6 mission 2 — vitesse et fluidité** — 73 contrôles + 65 mesures | **Navigation** (`node tests/perf/navigation.test.mjs`, ordinateur sombre et iPhone 13 clair) : 21 pages s'ouvrent sans erreur et sans « null / undefined » ; une page dont le fichier est bloqué affiche « n'a pas pu se charger » + **Réessayer**, qui la charge ; navigation très rapide (seule la dernière page reste), retour et avance du navigateur ; position de défilement retrouvée dans une collection de 150 œuvres affichée par paliers, sans doublon ; page d'une liste + invitation d'un ami ; lien de liste publique ouvert sans connexion (et faux lien) ; aucun fichier JavaScript téléchargé deux fois. **Mesures** (`tests/perf`, 65 scénarios × iPhone 13 en 4G lente et ordinateur × compte vide et compte de 1 560 œuvres / 10 946 notes / 12 amis, sources de films simulées pour comparer à l'identique, site servi en HTTP/2 + gzip comme GitHub Pages) : tableau avant → après dans `tests/perf/RESULTATS.md` et résumé plus haut. **Base** : `friends_loved()` renvoie exactement les mêmes 480 lignes avant et après sur 13 comptes (comparaison dans les deux sens), 0,8 à 6,4 s → 0,06 à 0,15 s ; `EXPLAIN ANALYZE` des requêtes de démarrage (5 à 6 ms) ; conseils de performance Supabase lus. `node tests/unit/modulepreload.test.mjs` : listes de fichiers préchargés exactes. Anciennes suites rejouées avec le code final : unitaires 28 + 31 + 19 + 46 + 14 482 palettes, Pour toi 71 + 28 + 78, amis 67 + 32, objectifs 48, notifications 102, sans migration 21, sécurité 133 + 19 (test anti-injection adapté : il ignore les 2 blocs de données JSON de `index.html`, jamais exécutés) + 39 captcha, admin 30 + 23. |
| **V6 mission 3 — TMDB** — 19 + 40 + 90 contrôles | **Aucun appel à la vraie API TMDB, aucune vraie clé** : un faux TMDB (`tests/tmdb/fake.mjs`, formes de réponse de la documentation officielle v3) répond à la place, sur la pile locale et des comptes de test. **Base** (`node tests/tmdb/db.test.mjs`) : chacun ne voit, n'ajoute, ne modifie ni ne supprime que SES lignes `item_tmdb` (même en visant l'œuvre d'un autre, même avec le `user_id` d'un autre) ; `anon` sans aucun droit ; limites de taille, de note (0–10) et de votes ; suppression de l'œuvre → suppression de sa fiche ; migration rejouable sans perte. **Sans navigateur** (`node tests/reco/themes.test.mjs`) : nettoyage des mots-clés, rareté TF-IDF, part « Thèmes » (0 sans mot-clé = le moteur d'avant, plafonnée, raison « même thème » vraie), note du public corrigée, personnes TMDB retrouvées par leur nom, poids des choix de départ (1 → ½ → 0), clé des suggestions, rangées, fusion des sources. **Navigateur** (`node tests/tmdb/ui.test.mjs`, 7 groupes) : thèmes enregistrés une fois par œuvre (iTunes retrouvé par titre + année, film inconnu de TMDB = « introuvable », pas de fausse fiche), candidats sans identité Wikidata / TVMaze ou à 20 votes jamais proposés, les 3 rangées, raison traduite en français, **Pourquoi ?** avec le critère Thèmes, pas de redemande au rechargement ; choix de départ (3 choix → « Plus comme ça » repérés, une seule fois, **Passer**) ; fiche **Où regarder** (Abonnement + Location, JustWatch, « Vérifié le… », « Disponibilité inconnue ») ; **À voir** (pastilles, filtre : 2 sur 4) ; Réglages (abonnement enregistré, À propos : phrase TMDB + logo) ; **TMDB en panne** (site intact, messages clairs, pause au lieu d'emballement) ; **sans clé** (0 requête TMDB, rien d'affiché) ; **sans la migration** (table supprimée : Pour toi marche, Où regarder aussi, aucune erreur) ; iPhone 13 sombre et clair + ordinateur clair, sans débordement. Simulation (`hide-film.mjs --themes --check`) : rang moyen 17,1 → 12,1 (voir « Comment sont calculées les suggestions »). Anciennes suites rejouées avec le code final : Pour toi 71 + 28 + 78, amis 67 + 32, objectifs 48, notifications 102, sans migration 21, sécurité 133 + 19 + 39 captcha, admin 30 + 23, navigation 73, import 28 + 31, séries 19, palettes 14 482. |
| **V6 mission 4 — les 9 idées bonus** — 46 + 19 + 78 contrôles | **Aucun appel aux vraies sources** : un faux Wikidata (`tests/bonus/fake-wikidata.mjs` : fiches, filmographies, suites et sagas, prochains films) et le faux TMDB répondent ; pile locale, comptes de test. Les requêtes Wikidata ont d'abord été essayées sur le vrai Wikidata (0,3 à 6 s ; une version avec « UNION » dépassait 40 s et a été réécrite). **Sans navigateur** (`node tests/bonus/core.test.mjs`) : « Ce soir » (court, humeurs, à plusieurs, rien de retiré par une humeur), vendredi de la semaine, playlist variée et stable toute la semaine, pays et époque préférés (États-Unis exclus), rangées sans doublon, carte des goûts et retraits (score qui baisse, « Remettre »), mélange « à deux », rattrapage (rôle, films pas sortis, séries exclus), sagas. **Base** (`node tests/bonus/db.test.mjs`) : `duo_match` ne renvoie que des clés et des niveaux d'accord ; ce qu'un ami a vu n'est retiré que s'il montre ses notes ; refus pour un non-ami, un ami bloqué, soi-même, un ami avec moins de 5 notes, plus de 80 œuvres, sans connexion ; données bizarres ignorées ; 61e appel de l'heure refusé ; migration rejouable et identique dans `schema.sql`. **Navigateur** (`node tests/bonus/ui.test.mjs`, 7 groupes) : Ce soir (14 contrôles), plateformes et filtre (2 sur 14 gardées), Explorer (playlist enregistrée et identique après rechargement, « À voir » depuis la playlist, série « Nouvelle saison : S02E01 », suite / saga, Cinéma coréen, années 70, rattrapage 4 films sans celui de 2028, 2e visite sans requête), **Wikidata en panne** (le reste s'affiche, messages clairs), carte des goûts (retirer → enregistré, effet sur le rattrapage, remettre), soirée à deux (science-fiction en tête, pas de comédie, aucune note d'ami affichée, ami avec trop peu de notes), Prochainement (« En 2028 », « Nouveau film de… », **À voir**), **sans la migration** (message clair, le reste marche), iPhone 13 en mode clair sans débordement (5 sous-onglets qui défilent). Anciennes suites rejouées : Pour toi 78 + 71, TMDB 90 + 40, amis 32, sans migration 21, navigation 73, import 28 + 31, séries 19, palettes 14 482, préchargement exact. |
| **V2 — migration** | Script appliqué deux fois sur une base remplie : toutes les données identiques avant / après ; le site fonctionne aussi tant que le script n'est pas collé. |

| **V6 — vérification complète avant la mise en ligne** (10 décembre 2026) — 27 suites | Code des missions 2, 3 et 4 relu en entier (vitesse, TMDB, idées bonus), puis **20 corrections** : « À voir » garde sa position après « Retirer » (plus de 60 œuvres) ; « Réessayer » recharge vraiment une page qui n'a pas pu se charger (Safari) ; plus d'écran vide d'un instant au rafraîchissement des pages à onglets ; installation hors ligne sans vieux fichiers mêlés aux nouveaux ; 3 pages manquaient au préchargement ; réglages : un réglage changé sur un autre appareil n'est plus écrasé (playlist du week-end la même partout) ; Pour toi : la carte qui remplace une carte respecte « Ce soir… » et « Mes plateformes », rangées d'affiches à jour ; Prochainement : plus de film déjà sorti ailleurs ; sagas de plus de 15 lignes plus ignorées à tort ; « Reprends tes séries » : plus d'épisode pas encore diffusé ; Wikidata en panne : plus de fausse alerte ni de rafale de requêtes ; clé TMDB mal collée (jeton `eyJ…`) = TMDB éteint au lieu d'erreurs partout ; genres Horreur / Thriller / Romance du choix de départ ; enrichissement TMDB plus léger et arrêté à la déconnexion ; **Soirée à deux** : avec un ami qui ne montre pas ses notes, impossible de deviner une note précise (tendances seulement, accord arrondi). **SQL** : `migration_v6_vitesse.sql` → `migration_v6_tmdb.sql` → `migration_v6_bonus.sql` collées **deux fois de suite** sur une copie de la base en ligne (son `schema.sql`) remplie de 5 532 œuvres et 21 986 notes : aucune erreur, aucune ligne perdue ou changée, règles de sécurité, fonctions et droits identiques à une base neuve. **Tests** rejoués avec le code final, tous réussis : unitaires 19 + 31 + 28 + 46 + 71 + 40 + 46 + 14 + palettes + préchargement ; base 28 + 67 + 30 + 19 + 22 (dont 3 nouveaux : confidentialité de « Soirée à deux ») + attaques 133 ; navigateur (ordinateur et iPhone 13 en mode clair) : Pour toi 78, amis 32, objectifs 48, notifications 102, sécurité 19 + captcha 39, admin 23, navigation 73, TMDB 92 (dont 2 nouveaux : mauvaise clé), idées bonus 79 (dont 1 nouveau : réglages entre appareils, et un faux TVMaze pour « Reprends tes séries »), sans migration 21. |
| **Après la V6 — 5 améliorations** (10 décembre 2026, soir) — 21 + 51 + 81 + 95 contrôles, 28 suites | **Copie sur l'appareil** (`node tests/cache/ui.test.mjs`, ordinateur et iPhone 13 clair, pile locale, comptes de test) : 2e ouverture affichée depuis la copie avant toute réponse de Supabase ; note changée sur un autre appareil → visible au retour (liste **et** fiche ouverte directement : 2★ affichées, pas l'ancienne note) ; seules les différences sont téléchargées ; une note faite pendant la vérification part après elle ; Supabase injoignable → collection affichée depuis la copie, avec un message ; copie effacée à la déconnexion, jamais montrée à un autre compte ; copie d'un ancien format ignorée. **« Seul »** : 5 contrôles de calcul (`tests/bonus/core.test.mjs`, 51) + 2 dans le navigateur (`tests/bonus/ui.test.mjs`, 81) : note « à savourer seul », ordre changé, rien de retiré. **Doublons TMDB** (`tests/tmdb/ui.test.mjs`, 95) : aucune œuvre à la fois dans une rangée d'affiches et dans la liste, ni après « À voir », ni après « Voir plus ». **Vraies sources** (compte de test, iPhone clair) : Prochainement avec le vrai TVMaze en 2,5 s (56 requêtes, 0 erreur), 0,3 s 7 h plus tard grâce à `updates/shows` ; « the office » + Entrée : une seule recherche TVMaze partagée. **Mesures** (`tests/perf`, banc rendu réaliste, iPhone 4G, compte plein, avant → après) : retour 2,9 → 1,0 s, Prochainement 9,1 → 5,7 s (lendemain 11,4 → 2,1 s), recherche + Entrée 3,5 → 2,1 s, import 5 000 lignes 11,8 → 6,8 s (détail dans `tests/perf/RESULTATS.md`). **Toutes les anciennes suites rejouées** sur une pile neuve réglée comme le site : toutes vertes. |
| **TMDB en ligne (10 décembre 2026, soir)** | **Vraie clé TMDB** branchée dans `js/config.js` (clé v3 publique : lecture seule, révocable sur themoviedb.org). Vérifié contre la **vraie API** TMDB : `/find` par identifiant Wikidata, mots-clés, `/watch/providers` (FR), recommandations, découverte (tous 200, CORS `*`) ; le module `js/api/tmdb.js` du site lancé tel quel contre la vraie API (`findId`, `getDetails`, `watchProviders`, `recommendations`, `providerList`). Sur le vrai site connecté : 103 appels TMDB, tous 200, 85 fiches enregistrées dans `item_tmdb`, Explorer, carte des goûts, Prochainement, « Où regarder en France » (JustWatch) et Réglages → À propos affichés sans erreur. **Bug trouvé en vrai et corrigé** : Prochainement → « Pour toi » affichait « Parce que tu as aimé [object Object] » (l'œuvre aimée est un objet `{ title, w, via }`, pas du texte). Phrase d'attribution TMDB mise à la formulation exacte de leurs conditions. |
| **Recherche : « Project Power » introuvable (13 décembre 2026)** — 11 contrôles | **Cause** : la recherche de films dépendait presque seulement de Wikidata. Avec les vraies sources, « Project Power » était bien trouvé quand Wikidata répondait, mais pas quand Wikidata était lent ou en panne (une recherche jamais faite peut prendre plus de 10 s), ni avec une faute (« projet power » ne donnait rien). Autre trou du même genre mesuré sur 30 films Netflix récents : 2 n'étaient pas trouvés par leur titre français (« Un Noël sans fin », « Mon beau Noël de chien »), car Wikidata ne les connaît encore que par leur titre anglais ; TMDB les trouve. **Correction générale** : **TMDB devient une source de recherche** (`searchTitles` dans `js/api/tmdb.js`, branchée dans `js/catalog.js`) : elle connaît tous les films, y compris ceux sortis seulement sur Netflix ou Prime, et pardonne les petites fautes. Chaque résultat est ramené à une identité déjà connue du site (film : identifiant Wikidata ; série : fiche TVMaze via IMDb) : un film dont TMDB ne donne pas l'identifiant Wikidata, une fiche sans date ou une personne ne sont jamais proposés. Pas de doublon avec Wikidata/TVMaze (même clé, ou même titre à un an près), la description Wikidata est gardée. Sans clé TMDB ou TMDB en panne : le site cherche comme avant, sans message d'erreur en plus. **Test** (`node tests/search/tmdb.test.mjs`, Chromium, sources simulées, aucune donnée réelle) : film trouvé même si Wikidata + iTunes + TVMaze sont en panne ; « projet power » trouve le film ; une seule suggestion avec Wikidata (description gardée) ; TMDB en panne : rien de cassé ; série vue par TVMaze et TMDB : une seule suggestion. Vérifié aussi avec les **vraies** sources (Chromium) : « Project Power », « projet power », « project pow », « breaking bad », « stranger thin », « Up », « Heat ». **Anglais, français et fautes** : TMDB cherche dans tous les titres (français, anglais, original) : « godfather » et « Le Parrain » trouvent le même film. Pour les fautes de frappe (TMDB ne corrige pas), si aucun résultat ne ressemble à la saisie, le site relance avec le début des mots, avec un mot en moins, et avec l'orthographe corrigée par Wikipédia (« Voulez-vous dire… », `spellingSuggestions` dans `js/api/wikidata.js`) ; une faute pour 4 lettres est tolérée, lettres échangées comprises (`typoDistance` dans `js/utils.js`), et un titre à une faute près passe presque au même rang qu'un titre exact. Mesuré sur 51 saisies (titres anglais, français, fautes) avec la vraie API TMDB : 37/51 avant, 48/51 après, sans la correction de Wikipédia (injoignable depuis la machine de test : seule sa partie simulée est testée ; les 3 échecs restants sont des fautes en plein milieu d'un mot court, que seule cette correction rattrape). |
| **Audit de sécurité (décembre 2026)** — 133 + 19 contrôles | Attaques contrôlées contre l'API comme un utilisateur malveillant (`node tests/security/attaques.test.mjs`) : sans connexion, aucune table lisible ni modifiable et seules 4 fonctions publiques appelables ; un inconnu ne lit, ne modifie, ne supprime rien d'un autre compte (16 tables) et ne tire rien des fonctions en passant l'identifiant d'un autre ; impossible de deviner qui est ami avec qui ou qui a bloqué qui ; impossible de devenir admin (table, métadonnées, fonctions) ; compte banni bloqué ; textes de 100 000 caractères à 3 Mo refusés ; 201 listes, 3 001 traductions ou 20 001 acteurs d'un coup refusés ; rafale de 40 commentaires freinée à 20 ; date d'ajout impossible à antidater ; journal d'erreurs protégé ; import de 1 000 œuvres d'un coup toujours possible ; fonctions serveur (notifications, santé) refusées sans jeton, avec la clé publique ou un faux secret, et 15 notifications test en boucle ramenées à 10. Dans le navigateur (`node tests/security/ui.test.mjs`, ordinateur et iPhone en mode clair) : du code HTML/JavaScript écrit par un « ami » malveillant dans 9 champs s'affiche comme du texte sur 18 écrans sans jamais s'exécuter ; aucune violation de la règle de sécurité ; site refusé dans la page d'un autre site. Toutes les anciennes suites rejouées. |
| **Captcha et mots de passe (décembre 2026)** — 39 contrôles | Pile locale réglée comme le site (`PASSWORD_MIN=8 CAPTCHA=1 REQUIRE_CURRENT=1 bash up.sh`, clé de test Cloudflare), `node tests/security/captcha.ui.test.mjs` : sans jeton de captcha, inscription, connexion et « mot de passe oublié » refusés par Supabase ; nouveau mot de passe de 7 caractères refusé (bouton grisé avec « Au moins 8 caractères »), 8 et plus acceptés ; un ancien compte à 6 caractères se connecte toujours sans devoir changer ; changer son mot de passe sans l'ancien ou avec un faux est refusé (« Mot de passe actuel incorrect »), avec le bon accepté ; « mot de passe oublié » marche avec le seul code ; page d'administration avec captcha ; ordinateur sombre et iPhone clair, aucune erreur, aucune violation de la règle CSP. Toutes les autres suites rejouées avec le captcha activé. Admin (`tests/admin/db.test.mjs`) : nombre d'ajouts aux caches visible, effacés sans bannir, ceux des autres gardés. |
| **Pour toi plus rapide (décembre 2026)** | Mesure dans Chromium du moteur de suggestions (compte de test fictif, sans aucune donnée réelle) avec les vraies sources : **Rafraîchir** passe de 28,6 s à 0,7–1 s. Cause : les 7 grosses questions à Wikidata (genres, séries les plus connues) étaient reposées à chaque fois et dépassaient la limite de 5 à la fois de Wikidata (bouchons, coupures). Maintenant : réponses gardées 7 jours (fiches de films 14 jours, fiches TVMaze 3 jours) dans le navigateur, 4 questions au plus en même temps (la barre de recherche n'attend jamais). Wikidata en panne → mêmes suggestions grâce à la mémoire ; en panne sans mémoire → séries seules, sans erreur. Ordinateur (sombre) et iPhone 13 (clair) : aucune erreur JavaScript. Tests sans navigateur rejoués : numérotation 19/19, formats d'import 31/31, couleurs 14 482 palettes. |
| **Prochainement, Stats, pages acteur plus rapides (décembre 2026)** | Mesure de tous les écrans dans Chromium avec un faux Supabase (compte fictif de 43 films, 16 séries, 500 notes, aucune vraie donnée) et les vraies sources. Avant → après : **Prochainement** 15–33 s (parfois plus de 90 s, rond qui tournait sans fin quand Wikidata était en panne) → 10 s la 1re fois, 0 s ensuite, 1,9 s le lendemain ; **Pour toi** le lendemain 20 s → 0,2 s (une requête que Wikidata n'arrive pas à traiter, le genre « Drame », n'est plus retentée avant 6 h) ; **pages acteur / réalisateur** jusqu'à 17 s → 0,7–5 s la 1re fois, 0 s ensuite (fiche gardée 7 jours, filmographie 3 jours) ; **Stats / Récaps** : 0 s dès la 2e visite (la 1re reste longue : recherche unique des acteurs et durées). Les autres écrans étaient déjà sous 0,6 s. Recherche « interstellar » : 1 à 4 s, instantanée la 2e fois. Moteur Pour toi rejoué (Rafraîchir 0,7 s, Wikidata en panne sans erreur), ordinateur sombre et iPhone 13 clair sans erreur JavaScript, tests sans navigateur 19/19, 31/31, couleurs OK. |
| **Rafraîchir de Pour toi instantané (décembre 2026)** | Faux compte (aucune vraie donnée), Chromium, ordinateur et iPhone 13 : après « Rafraîchir », chaque carte redemandait son affiche et son résumé à Wikipédia puis au traducteur, et la liste disparaissait pendant le calcul (jusqu'à 14 à 24 s). Maintenant : affiches, résumés et traductions repris des suggestions précédentes, liste visible pendant le calcul, réalisateurs et acteurs enregistrés même si une partie des requêtes échoue. Résultat : **Rafraîchir 0,1 s, cartes complètes 0,2 s, 0 requête externe** (avant : 54 requêtes). Aucune erreur JavaScript, aucun « null/undefined » affiché ; tests sans navigateur 19/19 et 31/31. |
| **V7 mission 0 — demi-étoiles** — 13 + 33 contrôles par appareil + suites rejouées | **Sans navigateur** (`node tests/unit/rating.test.mjs`) : arrondi au demi-point, note valide ou refusée (0, 3,3 et 5,5 refusées), « 3,5 » avec virgule, répartition en 10 barres (et lecture des anciens récaps à 5 barres), moyenne de saisons sans arrondi, renumérotation (4 et 5 → 4,5 avec la migration, 5 sans), sauvegarde (3,5 gardée seulement si la base le permet). **Base** : la migration est rejouable ; sur une base à l'ancien format remplie de notes 1 à 5, **les 5 notes sont gardées à l'identique** (1,0 … 5,0), 3,5 et 0,5 acceptés, 3,3 / 0 / 5,5 refusés, la vue admin et les fonctions amis (`friends_ratings`, `friends_activity`, `friends_feed`) renvoient 4,5 comme **nombre**, notification « 4,5★ » avec virgule. **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/halfstars/ui.test.mjs`, pile locale, comptes de test) : vrais appuis sur la moitié gauche / droite de l'étoile (3,5 puis 4 puis 0,5), flèches du clavier (+0,5), écran « Note enregistrée » avec une demi-étoile, pastille « ★ 3,5 » dans la collection, filtre « ★ 4 et plus », moyenne « 3,1 » et répartition à 10 barres dans Stats, **site sans la migration** (étoiles entières, note 3,5 existante lue), amis (notes 4,5 vues par un ami), aucun « null/NaN », aucun débordement, aucune erreur. **iPhone 17 Pro (moteur de Safari, clair et sombre)**, iPhone SE (clair et sombre), Galaxy S24, Galaxy A55, Pixel 9 (Chrome), ordinateur : 33 / 33 partout. Anciennes suites rejouées : import 28 + 31, séries 19, Pour toi 71 + 28 + 78, amis 67 + 32, copie sur l'appareil 21, navigation 73, sécurité 133 (une vérification adaptée : `5.0` au lieu de `5` en texte), admin 30, TMDB base 19, récap 48. Les 3 contrôles « plateformes » de `tests/bonus/ui.test.mjs` et `tests/tmdb/ui.test.mjs` échouent **de la même façon avec l'ancien code** (rien à voir avec les notes). |
| **V7 mission 1 — design sobre et mobile** — 75 contrôles par appareil + suites rejouées | **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/design/ui.test.mjs`, pile locale, comptes de test, sources de films coupées) : ancien thème « Bleu givré » → « Noir et blanc » en gardant le mode, toutes les couleurs principales sont des **gris neutres**, texte lisible (contraste ≥ 7) ; barre du bas **Collection / Pour toi / Amis / Stats / Moi**, collée en bas, onglets ≥ 44 px, plus d'engrenage ni de bonhomme ; **Réglages** : les 9 blocs, adresse du compte, bandeau de thèmes qui défile, ancienne apparence toujours au choix puis **Revenir au Noir et blanc**, « Ton année ciné » désactivé par défaut puis enregistré dans la base, `#/compte` arrive au bloc Compte ; **Profil** : pseudo, 9 catégories avec icônes fines (dont les statistiques), partage enregistré, **classement de fin d'année** enregistré, `#/confidentialite` → onglet Profil, aperçu « comme un ami » ; **Amis** : ordre Bastien (partage tout) > Chloé (3 catégories) > Dora (rien), lignes ≥ 64 px, infos de confidentialité en petit (≤ 13 px), Retirer / Bloquer derrière « … », toucher la ligne ouvre le profil ; **aucun emoji** sur 13 pages (★ des notes gardé) ; icône de liste au choix enregistrée ; **sans `migration_v7_design.sql`** : même tri (repli) ; **base** : `friends_sharing` ne renvoie que mes amis et des nombres (9 / 3 / 0), rien pour quelqu'un sans ami, refusée sans connexion ; migration rejouée deux fois. **iPhone 17 Pro (moteur de Safari) clair et sombre** 75 / 75, Galaxy S24, Galaxy A55, Pixel 9, iPhone SE 75 / 75, ordinateur 73 / 73 ; aucun débordement, aucune erreur JavaScript, aucun « null ». `node tests/unit/theme-colors.test.cjs` : 14 482 palettes + passage des anciens thèmes + « Noir et blanc » uniquement en gris lisibles. Anciennes suites rejouées : amis 32, sans migration 21, notifications 102, objectifs 48, copie sur l'appareil 21, demi-étoiles 33, sécurité 19, navigation 73, Pour toi 78, admin 23, récap, recherche TMDB 17, unitaires 19 + 13 + 28 + 31 + 46. Comme avant : 3 contrôles « plateformes » de `tests/bonus/ui.test.mjs` et `tests/tmdb/ui.test.mjs` échouent aussi avec l'ancien code (faux TMDB de ce banc de test). |
| **V7 mission 1 bis — Réglages et Profil rangés comme sur l'iPhone, bouton retour partout** — 95 contrôles par appareil | **Navigateur** (`tests/design/ui.test.mjs`, pile locale, comptes de test) : la page Réglages n'est qu'une courte liste (aucun thème ni interrupteur déplié, page courte), « Noir et blanc · … » affiché à droite d'Apparence ; chaque catégorie s'ouvre sur sa page (`#/reglages/apparence`…) avec **‹ Réglages** en haut et sans sous-onglets, et ce lien ramène à la liste ; thèmes, « Ton année ciné », Notifications, `#/compte`, `#/reglages?section=donnees` ; Profil : en-tête + 7 lignes, **Pour tous mes amis** (9 catégories, partage enregistré), **‹ Profil**, **Fin d'année**, **Ami par ami**, `#/confidentialite`, aperçu « comme un ami » ; **bouton retour** sur Objectifs, Mes listes, Badges, Importer (‹ Réglages), Notifications (‹ Collection), Mes refus et Ma carte des goûts (‹ Pour toi), « Retour » qui ramène au Profil quand on vient du Profil. **iPhone 17 Pro (moteur de Safari) clair et sombre 95 / 95**, Galaxy S24, Galaxy A55, Pixel 9, iPhone SE 95 / 95, ordinateur 93 / 93 ; aucun débordement (une ligne trop longue élargissait la page sur iPhone SE : corrigé), aucun emoji, aucune erreur JavaScript. Anciennes suites (mises aux nouvelles adresses) : amis 32, notifications 102, sans migration 21, copie sur l'appareil 21, navigation 73, sécurité 19, Pour toi 78, demi-étoiles 33, objectifs 48, admin 23, unitaires OK. `tests/tmdb/ui.test.mjs` : sections 1, 3 et 5 échouent aussi avec l'ancien code (faux TMDB de ce banc), section 4 (panne TMDB dans Réglages → Mes plateformes) 8 / 8. |
| **V7 mission 2 — gestes et transitions « façon iPhone »** — 64 contrôles par téléphone (28 sur ordinateur) + mesures avant / après + suites rejouées | **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/gestures/ui.test.mjs`, pile locale, comptes de test, affiches de test) : ouverture de l'appli en moins d'une demi-seconde ; affiche qui s'agrandit jusqu'à la fiche puis se range dans sa carte au retour ; page qui arrive de la droite et repart ; fondu entre onglets ; trois pages enchaînées très vite sans rien de bloqué ; geste retour depuis le bord gauche (trop court : rien ; validé : retour, la page d'avant suit le doigt dessous) ; fiche tirée vers le bas pour la fermer, sans déclencher l'actualisation ; panneaux qui montent du bas, se ferment en les tirant et avec le retour du téléphone ; cartes glissées (Pour toi : gauche = pas intéressé, droite = À voir ; À voir : gauche = retirer, avec **Annuler**) ; appui long = menu flouté ; noter en glissant le doigt sur les étoiles ; onglet touché à nouveau = retour en haut ; « Réduire les animations » = fondus seulement ; appli installable (manifeste, 22 écrans de démarrage clairs et sombres, icône) ; aucune page plus large que l'écran (même pendant un glissement), aucune erreur, aucun texte cassé. **Résultats** : iPhone 17 Pro (moteur de Safari) clair 64/64 et sombre 64/64 ; Galaxy S24 64/64 ; Galaxy A55 64/64 ; Pixel 9 64/64 ; iPhone SE 64/64 ; ordinateur 28/28. Fluidité mesurée (Chromium) : **60 images/s** pour toutes les transitions et tous les gestes, pire image 17 ms (le WebKit du banc, sans carte graphique, ne mesure pas la fluidité). **Avant / après** (`tests/gestures/mesure.mjs`, iPhone 13 simulé avec processeur ÷4 et 4G lente, compte de 400 œuvres, 5 passages, médianes ; détail dans `tests/gestures/RESULTATS.md`) : connexion 12,71 → 12,87 s ; retour sur le site 6,39 → 6,52 s ; fiche 3,42 → 3,48 s ; retour à la collection 160 → 187 ms ; changement d'onglet 156 → 235 ms ; défilement 60 → 60 images/s (0 % d'images lentes). Les quelques dizaines de millisecondes en plus viennent de la page d'avant gardée à l'écran le temps de l'animation (sur un iPhone 17 Pro : quelques millisecondes). **Suites rejouées** : design 95/95 (iPhone 17 Pro clair et sombre), demi-étoiles 33/33 (clair et sombre), suggestions 78/78, amis 32/32, objectifs 48/48, notifications 102/102, sans migration 21/21, copie de l'appareil 21/21, sécurité 19/19, administration 23/23, bilan en story 48/48, 7 fichiers de tests sans navigateur ; bonus (3 contrôles « plateformes ») et TMDB (attente sans fin) : exactement les mêmes échecs sur la version d'avant la mission (faux TMDB du banc). Les tests du design et des amis cherchent maintenant dans la page affichée (`#view`) : pendant une transition, la page quittée reste un instant dans le document. Corrigé grâce à eux : la position dans le profil d'un ami est de nouveau retrouvée au retour. |
| **V7 mission 3 — statistiques en onglets et Ton année ciné** — 43 contrôles par appareil + 31 de calcul + suites rejouées | **Sans navigateur** (`node tests/unit/stats-core.test.mjs`, 31) : calendrier (53 colonnes lundi → dimanche, niveaux 0 à 4, jours futurs), jours de la semaine, plus longue série de jours d'affilée, pic de mois, records (le plus long, le plus ancien, mieux / moins bien noté, série bingée, jour record, rien de vu), réalisateurs et décennies, toi contre le public (≥ 5 œuvres, note TMDB sur 5, généreux / sévère, écarts triés), projection « à ce rythme ». **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit node tests/stats/ui.test.mjs`, pile locale, 3 comptes de test, sources coupées) : 6 onglets ; filtres Films / Séries / genre ; période Année ; « À ce rythme » ; calendrier (plus de 300 carrés, toucher un carré donne le jour) ; série de 3 jours ; Notes (« généreux », écarts) ; Goûts (radar, réalisateurs, décennies) ; Records ; Amis (score de l'ami qui partage ses notes, celui qui ne partage rien non comparé, classement désactivé puis activé en décembre : toi en premier) ; image de partage PNG créée ; Ton année ciné : désactivé par défaut (carte absente, message, récaps des mois intacts), activation dans Réglages > Statistiques enregistrée, écran « meilleur ami ciné », boutons Retour / Suivant, dernier écran avec Partager ; **site sans la migration TMDB** (Notes sans le panneau « public », aucune erreur) ; aucune page plus large que l'écran, aucun « null / undefined », aucune erreur JavaScript. **43 sur 43** sur iPhone 17 Pro (Safari, clair et sombre), iPhone SE (Safari, sombre), Galaxy S24 (clair), Galaxy A55 (sombre), Pixel 9 (clair), ordinateur (sombre). **Anciennes suites rejouées** : récap plein écran (Safari + Chrome, 8 appareils, sans base), design 95 + 95 (iPhone 17 Pro clair et sombre), gestes 64, navigation 73, demi-étoiles 33 + 33 (test adapté : la répartition est dans l'onglet Notes), sans migration 21, sécurité 19, amis 32, unitaires 13 + 19 + 31 + 28 + 14 482 palettes, préchargement exact. Échecs déjà présents avant cette mission (faux TMDB et plateformes du banc, voir `tests/bonus`, `tests/tmdb`) : inchangés. |
| **Récap : dernier écran affiché deux fois (décembre 2026)** — 48 contrôles | `node tests/recap/story.ui.test.mjs` (aucune base nécessaire, récap d'année fabriqué, vrais appuis du doigt) : toucher ou flèche → encore sur l'écran final ne le rejoue plus (avant : il disparaissait puis réapparaissait, « 2026 » semblait affiché deux fois) ; « 2026 » une seule fois ; retour en arrière intact ; sur le 1er écran, revenir ne le rejoue pas ; aucune erreur. **iPhone 17 Pro** (moteur de Safari, clair et sombre), iPhone 17 Pro Max, iPhone SE, Galaxy S24, Galaxy A55, Pixel 9 (Chrome), ordinateur. L'ancien code échoue à 16 de ces contrôles. Moteur de Safari : `npx playwright install webkit` puis `npx playwright install-deps webkit` (sinon les iPhone sont testés avec Chromium). |
| **V7 mission 4 — « Ce soir », listes partagées aux amis, alertes de plateforme, 16 badges, hors ligne** — 69 contrôles par appareil + 43 contrôles de calcul + suites rejouées | **Base** (`ONLY=db … node tests/mission4/ui.test.mjs`) : un ami membre lit la liste, un inconnu non, un membre ne la modifie pas, un ami retiré ne la voit plus, `public_list` vide, notification « te partage une liste », `notify_platform` (adresse vérifiée, refusée sans connexion), `tonight_seen` ne renvoie que ce que voient les amis qui partagent leurs notes ; migration rejouée deux fois. **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/mission4/ui.test.mjs`, pile locale, comptes de test, faux TMDB) : Ce soir (onglet, Seul / Entre potes, filtres, plateformes, humeur détectée, 3 idées avec raison, Autre chose, Pas ce soir, Années, Netflix, entre potes : un film vu par l'ami écarté), listes (feuille de partage, « Reçues de tes amis », lecture seule, À voir), badges (16 lignes, niveaux, profil), hors ligne (bandeau, note en attente, envoi au retour, note laissée en attente envoyée à la réouverture), alerte « arrivé sur Netflix ». **iPhone 17 Pro (moteur de Safari) clair et sombre** 69 / 69, Galaxy S24, Galaxy A55, Pixel 9, iPhone SE, ordinateur 69 / 69 ; aucun débordement, aucune erreur. `node tests/unit/mission4.test.mjs` : 43 / 43. Anciennes suites rejouées : sécurité 133, amis 67 + 32, admin 30, idées bonus 51 + 22 + 69, design 95, Pour toi 78, stats 43, demi-étoiles 33, unitaires 13 + 31 + 46 + 19 + 28 + 31. Comme avant : 3 contrôles « plateformes » de `tests/bonus/ui.test.mjs` échouent aussi avec l'ancien code (faux TMDB de ce banc de test). |
| **V7 mission 6 — animations d'ajout, « Affiner mon classement »** — 45 à 46 contrôles par appareil + 25 contrôles de calcul + suites rejouées | **Calcul** (`node tests/unit/ranking.test.mjs`) : la nouvelle œuvre trouve sa place exacte parmi 7 en 3 questions au plus, jamais plus de 3 questions parmi 40, cases séparées (films / séries, pas de moyennes), œuvres pas encore classées après, départage du tri, note changée ignorée. **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/mission6/ui.test.mjs`, pile locale, compte de test) : noter une œuvre de « À voir » → bandeau « Ajouté à ta collection · retiré de À voir · 4,5 ★ » avec Annuler, coche sur les étoiles, affiche qui file, « +1 » sur l'onglet, calques retirés ; « Tu as préféré lequel ? » (3 questions), « Classé 1re sur 5 », gardé dans les préférences ; **Annuler** une note (retirée, remise dans À voir) et un ajout à À voir (coche dans le bouton, affiche vers Pour toi) ; tri « ma note » de la Collection ; page Affiner (cases, recherche à la main, option désactivée) ; Réglages « Après un ajout » (aperçu, Grand écran, Bandeau seul) ; « réduire les animations » = bandeau seul. **iPhone 17 Pro (moteur de Safari) clair et sombre 45 / 45**, Galaxy S24, Galaxy A55, Pixel 9, iPhone SE, ordinateur 46 / 46 (dont **60 images/s** pour l'affiche qui file en Chromium ; WebKit sans carte graphique ne mesure pas juste). Anciennes suites rejouées (adaptées au nouveau réglage par défaut) : demi-étoiles 33, célébrations et objectifs 49, gestes 64, mission 4 69, Pour toi 78, unitaires 28 + 31 + 43 + 46 + 19 + 13 + 31, palettes 14 482, préchargement exact. |
| **V7 mission 5 — juridique, anti-copie, admin, notifications** — 36 × 7 + 4 + 11 + 47 contrôles | **Navigateur** (`tests/mission5/ui.test.mjs`) sur **iPhone 17 Pro avec le moteur de Safari (WebKit) en clair et en sombre**, iPhone SE (WebKit), Galaxy S24, Galaxy A55, Pixel 9 et ordinateur : liens juridiques sous la connexion, phrase d'accord à l'inscription, Vie privée et Mentions légales lisibles sans compte puis « Retour », pages dans Réglages → À propos (onglet Moi allumé), admin « Bonjour », tuiles du jour, « Quand ils viennent », derniers ajouts **sans le pseudo de qui les a ajoutés**, notifications, erreurs regroupées « × 2 », alerte copie (bandeau + Journal), copie servie à une autre adresse → « Copie non autorisée » ; aucun débordement (deux trouvés et corrigés : onglets de l'admin et fiche « Notifications » sur iPhone), aucune erreur JavaScript, aucun « null ». **Base** : porte piège notée, notification au propriétaire, refus banal sans donnée, alertes illisibles pour un non-admin, `canary_trip` non appelable, `admin_today_data` vide pour un non-admin. **Sans la migration** (`tests/mission5/sans-migration.test.mjs`) : admin intacte avec une note, 4 contrôles. **Notifications** : `node tests/unit/notifications-suivi.test.mjs` (11, sans base) et `tests/unit/notifications.test.mjs` (47, dont 1 nouveau : série notée en entier et série « À voir » annoncées). Anciennes suites rejouées, toutes vertes : admin 23 + 30, sécurité 19 (adapté : plus de lien public depuis la mission 4) + 133 (adapté : la porte piège est la seule fonction ajoutée pour un visiteur) + captcha 39, design 95, mission 4 69, amis 32, sans migration 21, demi-étoiles 33, stats 43, unitaires ; `schema.sql` installé sur une base neuve puis la migration rejouée. Pile locale, comptes de test, aucune vraie donnée. |
| **Après la V7 — animations d'ajout fluides sur iPhone (20 décembre 2026)** — 44 contrôles par appareil + mesures avant / après + suites rejouées | **Mesures** (`tests/fluidite/mesure.mjs`, iPhone 17 Pro simulé, 4G, compte de 96 films, ancien site contre nouveau, médianes de 3 passages ; détail dans `tests/fluidite/RESULTATS.md`) : mouvements jouables par la puce graphique selon les règles de Safari sur iPhone : ouvrir une fiche 7/9 → 8/8, revenir 61/63 → 3/3, **noter un nouveau film 10/14 → 23/23**, **ajouter à « À voir » 6/8 → 10/10**, retour en arrière 1/5 → 4/4 ; **toucher → coche 268 → 7 ms** (note) et **135 → 4 ms** (« À voir ») ; **sauts de mise en page 0,376 → 0,004** (note) et **0,108 → 0** (« À voir ») ; 60 images/s et aucune longue tâche avant comme après (Chromium). **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/fluidite/ui.test.mjs`, pile locale, compte de test, la base répond en 300 ms) : ressorts découpés en étapes droites, plus aucune courbe `linear()` ; `glide` garde l'élément touché à sa place (bloc ajouté au-dessus, page qui raccourcit tout en bas) et fait glisser les blocs poussés ; 30 images/s (économie d'énergie) ne déclenche plus les effets allégés, de vraies saccades si ; noter un film de « À voir » : coche en moins de 100 ms, tout sur la puce graphique, « Ma note » immobile à l'écran, encadré « Tu as préféré lequel ? » ouvert en glissant, note dans la base, bouton « À voir » de même largeur ; ajouter à « À voir » : idem, rangée de boutons de même hauteur ; **base qui refuse** (erreur 500 simulée) : coche et affiche retirées, bouton revenu, message, rien dans la base ; ouvrir / revenir / retour en arrière tout sur la puce graphique, sans fondus d'affiches déjà chargées ni animation qui redémarre dans la page qui part ; « Réduire les animations » : ni glissement ni rebond, étoiles immobiles quand même. **iPhone 17 Pro (moteur de Safari) clair 44/44 et sombre 44/44, iPhone SE (moteur de Safari) 44/44, Galaxy S24, Galaxy A55, Pixel 9, ordinateur 44/44**. Sur l'ancienne version, ce test trouve 12 défauts (coche en 646 ms, mouvements hors puce graphique, bouton qui change de largeur, rangée 98 → 152 px, 16 fondus d'affiches). **Suites rejouées** : animations d'ajout 45/45 (iPhone 17 Pro clair et sombre) et 46/46 (Galaxy S24, A55, Pixel 9, iPhone SE, ordinateur) ; gestes 64/64 (iPhone 17 Pro clair et sombre, Galaxy S24, A55, Pixel 9, iPhone SE) et 28/28 (ordinateur) — sur iPhone SE le test touchait le bandeau « Pas intéressé » encore affiché au lieu de la carte (même échec avec l'ancienne version) : il attend maintenant qu'il parte ; demi-étoiles 33/33 (clair et sombre) ; mission 4 (badges, hors ligne) 69/69 ; design 95/95 ; Pour toi 78/78 ; amis 32/32 ; objectifs 49/49 ; navigation 70/70 (la partie « liste » suit maintenant le partage aux amis de la V7 au lieu de l'ancien bouton « Inviter » et du lien public : mêmes échecs avec l'ancienne version) ; sécurité 19/19 ; copie sur l'appareil 21/21 ; unitaires 28 + 31 + 43 + 19 + 25 + 13 + 31, palettes 14 482, préchargement exact. Explorer / Ce soir 69/72 : les 3 mêmes contrôles « plateformes » qu'avec l'ancienne version (faux TMDB du banc). |
| **V8 mission 1 — couleurs et nouvelle icône** — 60 contrôles par appareil | **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/couleurs/ui.test.mjs`, pile locale, comptes de test) : écran Personnaliser et réglages d'origine ; essai en direct sans rien enregistrer, **Annuler** et changement d'onglet remettent comme avant ; contrastes des 8 couleurs ; **OK** enregistre (appareil + base), icônes iPhone et Android changées et servies ; « suit la couleur » coupé ; **Ma couleur** (curseurs, code, icône 180 × 180 dessinée sur place) ; rechargement ; actualisation pendant un essai ; ancien thème de couleur devenu « Ma couleur » ; base sans `user_settings` ; aucun débordement ni erreur. **iPhone 17 Pro (moteur de Safari) clair et sombre 60 / 60**, iPhone SE 60 / 60, Galaxy S24, Galaxy A55, Pixel 9, ordinateur 59 / 59. Suites rejouées : design 93/93, gestes 64/64, demi-étoiles 33/33, sécurité 19/19, copie sur l'appareil 21/21, admin 23/23, animations d'ajout 46/46, couleurs (`theme-colors.test.cjs`) 14 482 palettes, préchargement et icônes à jour. **Non testé sur un vrai iPhone** : la lecture de la nouvelle icône par « Sur l'écran d'accueil ». |
| **V8 mission 3 — bandes-annonces et suggestions** — 52 contrôles par téléphone + 26 de règles | **Règles** (`node tests/fiches/unit.test.mjs`, 26) : 2 premières phrases (« M. », initiales), bande-annonce (français, sinon langue d'origine, pas d'extrait ni de coulisses), note d'ami ≥ 4. **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/fiches/ui.test.mjs`, pile locale, comptes de test, faux TMDB et faux YouTube) : bouton en premier, lecteur chargé seulement au toucher, VF puis VO sous-titrée, pas de vidéo = pas de bouton, retour / Échap / tirer vers le bas, feuille d'une suggestion (Pour toi, rangées, Ce soir), note d'un ami, À voir, Déjà vu, Voir la fiche, **sans clé et TMDB en panne**. **iPhone 17 Pro** (Safari, clair et sombre), iPhone SE (clair et sombre), Galaxy S24, Galaxy A55, Pixel 9 : 52 / 52, ordinateur 49 / 49. Suites rejouées : suggestions 78/78, TMDB 95/95 (test et faux TMDB remis à jour), Ce soir 69/69, idées bonus 72/72, sécurité 19/19, unitaires. Gestes 63/64 à deux reprises, sur un contrôle différent à chaque fois (instabilité du banc). Faux TMDB : **pas de test sur la vraie API ni le vrai lecteur YouTube**. |
| **V8 mission 4 — entre potes et souvenirs** — 55 contrôles par appareil + 144 de règles et de base | **Règles** (`node tests/potes/unit.test.mjs`, 25), **base** (`node tests/potes/db.test.mjs`, 46 : seul un ami peut recommander ou inviter, un vote par personne, égalité, personne d'autre ne voit rien, « avec qui, où » jamais visible des amis), **notifications** (`node tests/unit/notifications.test.mjs`, 73 : dates de cinéma France de TMDB, secours Wikidata, recommandations, soirées). **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit DEVICE="iPhone 17 Pro" KEYS_FILE=… node tests/potes/ui.test.mjs`, pile locale, comptes de test, faux TMDB) : partager, recommander, recevoir, soirée (création, vote, vote changé, résultat), avec qui et où, stats, bandeau cinéma, souvenir, interrupteurs, **et le site sans la migration**. iPhone 17 Pro (Safari, clair et sombre), iPhone SE, Galaxy S24, Galaxy A55, Pixel 9, ordinateur : 55 / 55 partout. Anciennes suites rejouées, toutes vertes (4 contrôles mis à jour : nombre de types de notifications, bouton « À voir » d'une fiche sans bande-annonce). **Pas testé** : un vrai envoi sur téléphone, la vraie base. Format des dates de sortie vérifié une fois sur la vraie API TMDB. |
| **V8 mission 5 — rangement, premier lancement, astuces, Aide** — 34 règles + 98 contrôles par appareil | **Règles** (`node tests/guide/unit.test.mjs`, 34) : 17 astuces de 140 caractères au plus, plafonds 5/3/2/2/1, délais 5 et 14 jours, réunion de deux appareils, 26 découvertes, « Aller à ». **Navigateur** (`PLAYWRIGHT_BROWSERS_PATH=… ENGINE=webkit KEYS_FILE=… node tests/guide/ui.test.mjs`, pile locale, comptes de test, faux TMDB ; `ONLY=1,3` pour quelques parties) : visite d'un compte neuf (choix, plateformes, demi-étoile, Annuler, pseudo), tout passer puis finir depuis l'Aide, compte existant, « Quoi de neuf » une seule fois, sous-onglets et raccourcis mesurés, retour au raccourci, recherche, réglages, pages vides, 18 pages sans débordement, « Essayer » qui entoure l'endroit, bandeau, carte et bulle, « Aucune ». **iPhone 17 Pro (moteur de Safari) clair et sombre**, iPhone SE, Galaxy S24, Galaxy A55, Pixel 9 et ordinateur : tout est vert (iPhone SE, A55 et Pixel 9 : les parties les plus sensibles à la taille d'écran). Les autres suites coupent le tuto avec `tests/social/sans-guide.mjs`. Suites rejouées : design 93, gestes 64, fluidité 44, statistiques 43, demi-étoiles 33, animations d'ajout 45, fiches 52, couleurs 60, potes 55, Pour toi 78, idées bonus 72, TMDB 95, amis 32, objectifs 49, notifications 102 et 27, admin 23, navigation 70, sécurité 19, copie sur l'appareil 21. **Non testé** : un vrai iPhone, la vraie base. |
| **V8 mission 6 — protection anti-copie renforcée** — 21 contrôles par appareil + 98 de base et de serveur + suites rejouées | **Calculs** (`node tests/cerveau/index.test.mjs`, `gouts`, `themes`, `bonus`, `stats`, `souvenirs`) : « Pour toi », statistiques, récaps et recherche TMDB passent tous par `js/moteur.js`, avec les mêmes résultats qu'avant. **Navigateur, base et serveur** (tests privés, avec la partie serveur, sur la pile locale et des comptes de test) : une copie posée ailleurs n'affiche que « Copie non autorisée » et n'a aucun lien avec la base ni les comptes ; le vrai site marche en entier avec la protection allumée, sans aucune demande refusée ; l'arrêt en un bouton ; le site et la page Admin marchent **sans** la partie serveur ; les réponses du serveur sont identiques à celles du navigateur. **iPhone 17 Pro (moteur de Safari) clair et sombre, iPhone SE, Galaxy S24, Galaxy A55, Pixel 9, ordinateur.** Suites rejouées : stats, Pour toi, idées bonus, récap, TMDB, recherche, fiches, missions 4 et 5, potes, santé. Pas testé : la vraie base et un vrai téléphone |
| **V8 mission 7, passe 1 — audit : les bugs** — 10 corrections, toutes les suites rejouées | Code relu en entier et **un robot qui ouvre chaque page et appuie sur chaque bouton** (compte plein, compte vide, base sans les SQL de la V8). Corrigé, avec un test pour chacun : **hors ligne**, renoter une œuvre puis fermer le site ne perd plus l'ancienne note si l'envoi est refusé (`tests/mission4/ui.test.mjs`) ; **gros comptes**, listes, idées écartées, export et notifications lisaient au plus 1 000 lignes (`ONLY=3 node tests/cache/ui.test.mjs`, `tests/unit/notifications.test.mjs`) ; **deux comptes** l'un après l'autre sur le même téléphone (`tests/guide/ui.test.mjs`, partie 7) ; **fil des amis**, une note corrigée ou effacée l'est aussi dans le fil (`tests/social/ui.test.mjs`, avec `migration_v8_potes.sql`) ; **listes**, « Ajouter à une liste » ne propose plus celles d'un ami, et « Ne plus voir cette liste » se retouche après une panne ; **cartes glissées**, sans réseau la carte revient et le site le dit (`tests/gestures/ui.test.mjs`) ; **étoiles**, appuyer pile au milieu donne toujours l'étoile entière (avant : 3,5 ou 4 au hasard sur l'iPhone SE, `tests/unit/rating.test.mjs`) ; sous-onglets de Stats de la même largeur sur téléphone. |
| **V8 mission 7, passe 2 — audit : sécurité et vie privée** — base 54 + parcours | Toutes les tables, règles et fonctions relues une par une (qui lit quoi, limites d'abus, blocage d'un ami, comptes suspendus), Edge Functions comprises. **Base** (`node tests/potes/db.test.mjs`) : les recommandations ne se lisent que par leurs fonctions (celui qui recommande ne sait pas si son ami a regardé) ; un ami retiré ou bloqué quitte les soirées ciné à venir et n'en reçoit plus de notification ; `pseudos()` ne donne que les pseudos de mes amis et de mes demandes. **Navigateur** (`ONLY=7 node tests/guide/ui.test.mjs`) : un import d'historique interrompu n'est plus proposé au compte suivant sur le même téléphone. |
| **V8 mission 7, passe 3 — audit : la vitesse** — 32 scénarios mesurés avant / après la V8 | Banc de mesure (`tests/perf/`, iPhone en 4G lente, 1 560 œuvres, 10 946 notes) rejoué sur le site d'avant la V8 et sur celui d'aujourd'hui : rien n'est devenu plus lent, sauf ce qui suit, corrigé. **Pour toi** : le classement des suggestions demande 2,5 à 3,5 fois moins de calcul, résultats identiques au chiffre près. **Statistiques** : les visionnages étaient relus quatre fois à chaque ouverture ; un seul calcul, partagé avec les objectifs, les récaps et les badges (1re ouverture 0,75 → 0,37 s, 2e 0,64 → 0,20 s, écran bloqué 4 fois moins longtemps), et la page n'est plus redessinée pour rien (`node tests/cerveau/stats.test.mjs`). **Badges** : recalculés seulement si une note, un objectif ou un ami a changé. **Mes listes** : seulement les 4 affiches montrées sont lues, et le nombre d'œuvres est juste au-delà de 1 000 (`ONLY=3 node tests/cache/ui.test.mjs`). |
| **V8 mission 7 — répétition de la mise en prod et du retour arrière** | Sur la pile locale, une base dans l'état du vrai site (V7, avec comptes, notes, listes, défi et appareils abonnés) : copie de secours, les vrais fichiers `dashboard.ts` lancés dans Deno **avant** les SQL puis après chacun (notification test envoyée, passage du planificateur, santé toute verte), les SQL de la V8 collés deux fois : **aucune ligne changée**, structure identique à une base neuve faite avec `schema.sql` (sauf deux index et un filtre du journal d'erreurs, déjà en prod, qui attendent la PR #25). Puis le retour : notes supprimées récupérées, base entière remise comme à la copie, site et fonctions de la V7 sur la base V8 (amis 32, mission 4 69), structure d'avant recollée. Santé 25, sauvegarde 35, captcha 39. |
| **V8 mission 8 — transitions de chaque bouton** — 43 contrôles par appareil + 339 appuis mesurés avant / après + suites rejouées | **Banc** (`tests/transitions/mesure.mjs`) : un robot appuie sur chaque sorte de bouton de 47 pages et une sonde relève chaque image. Avant → après : fenêtres et bandeaux coupés net 47 → 0, appuis où la page saute 67 → 5 (les 5 viennent du robot), clignotements 18 → 3 (textes d'état voulus). **Test permanent** (`KEYS_FILE=… PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb ENGINE=webkit DEVICE="iPhone 17 Pro" SCHEME=light node tests/transitions/ui.test.mjs`, `ONLY=1..7`) : fenêtres, retour, blocs qui glissent, bandeau, réponse au doigt de chaque sorte de bouton, pages rouvertes, animations légères ; 23 échouaient sur l'ancien site. Verts sur iPhone 17 Pro (WebKit clair et sombre), iPhone SE, Galaxy S24, Galaxy A55, Pixel 9 et ordinateur. Pas testé : un vrai iPhone. Détail : `tests/transitions/RESULTATS.md` |
| **V8 — visite de départ obligatoire** — 82 contrôles par appareil (parties 1 à 3) | **Navigateur** (`ONLY=1,2,3 node tests/guide/ui.test.mjs`, pile locale, comptes de test) sur iPhone 17 Pro (moteur de Safari, clair et sombre), iPhone SE, Galaxy S24, Galaxy A55, Pixel 9 et ordinateur : film et série impossibles à sauter, vraie fenêtre de notation, demi-étoile, renoter sans perdre avis ni date, recherche en panne = on continue et c'est redemandé, visite déjà vue = seulement les deux notes, propriétaire dispensé, rien de réglé à ta place. |
