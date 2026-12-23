# Sauvegarde et retour en arrière

Il y a deux choses à sauvegarder : **le site** (le code) et **la base** (tes notes et celles de tes amis).

| | Où est la sauvegarde | État |
|---|---|---|
| Site avant la V8 | version `avant-v8` dans l'historique GitHub (identifiant noté dans [`points.txt`](points.txt)) | faite le 22 décembre 2026 |
| Base avant la V8 | copie `avant_v8` dans Supabase + un fichier sur ton ordi | **à faire avant le premier SQL de la V8** |

## Si quelque chose cloche

Le plus simple : écris à Claude **« reviens à la sauvegarde avant-v8 »** et dis ce qui ne va pas.

1. **Le site bug, mais tes notes sont là** (le cas normal) : on remet seulement le site. La base n'a pas besoin de bouger, car les SQL de la V8 ajoutent des choses sans en retirer.
2. **Des notes ont disparu** : on les récupère dans la copie, sans toucher à ce qui a été ajouté depuis.
3. **Les données sont abîmées** : on remet toute la base comme à la copie. Ce qui a été ajouté depuis est alors retiré du site (mais gardé dans une copie de secours).

### Sans Claude, depuis ton téléphone (le site seulement)

1. Ouvre https://github.com/Paulinmontane/macinetheque/pulls?q=is%3Apr+is%3Amerged
2. Ouvre la mise en ligne la plus récente, touche **Revert**, puis **Create pull request**, puis **Merge pull request**.
3. Recommence avec la précédente, jusqu'à revenir à un site qui marche.

## Faire la copie de la base (avant le premier SQL d'une version)

1. Dans Supabase, ouvre **SQL Editor**, puis une nouvelle requête.
2. Colle tout le fichier [`outils.sql`](outils.sql) et clique **Run** (la fenêtre « destructive » est normale).
3. Nouvelle requête : `select * from sauvegarde_outils.copier('avant_v8');` puis **Run**. Tu vois chaque table avec son nombre de lignes.
4. Nouvelle requête : `select sauvegarde_outils.exporter('avant_v8') as sauvegarde;` puis **Run**, puis télécharge le résultat en CSV.
5. Garde ce fichier sur ton ordi. **Ne l'envoie à personne et ne le mets jamais sur GitHub** : il contient les données de tout le monde.

La copie ne s'écrase jamais. Pour une autre version, change le nom (`avant_v9`).

Quand la V8 est stable depuis quelques semaines, jette les copies, pour ne pas garder les données d'un ami qui aurait supprimé son compte : `drop schema sauvegarde_avant_v8 cascade;`

## Technique (pour Claude)

**Site** : `bash supabase/sauvegarde/revenir-code.sh avant-v8`, vérifier, pousser sur `main`. Si des fonctions Supabase ont changé, redéployer celles remises.

**Données** (SQL Editor, après `outils.sql`) :
- remettre seulement ce qui manque : `select * from sauvegarde_outils.recuperer('avant_v8');`
- tout remettre : `select * from sauvegarde_outils.restaurer('avant_v8');` (l'état d'avant est gardé dans une copie `avant_retour_…`)

**Structure** : les migrations de la V8 sont des ajouts, l'ancien site les ignore. Si une fonction ou une règle a été cassée, prendre `supabase/schema.sql` tel qu'il était à l'ajout de ce dossier (`git log --diff-filter=A --format=%h -- supabase/sauvegarde/outils.sql`, puis `git show <commit>:supabase/schema.sql`) et le coller : il est rejouable sans perte de données (essayé sur une base passée en V8 ; celui de la version `avant-v8` elle-même est refusé par Postgres, il faut bien celui de ce dossier). L'export contient aussi la structure réelle de la base.

**Base entièrement perdue** (nouveau projet Supabase) :
1. coller `supabase/schema.sql` puis `outils.sql` ;
2. `node supabase/sauvegarde/recharger.mjs fichier.csv > recharger.sql` (hors du dépôt), coller `recharger.sql` ;
3. `select sauvegarde_outils.recreer_comptes('avant_v8');` puis `select * from sauvegarde_outils.restaurer('avant_v8');`
4. refaire les clés secrètes (pas dans l'export), les fonctions, `cron_setup.sql` et `js/config.js`.

Tests (pile locale, jamais la vraie base) : `PILE=…/pile-locale node tests/sauvegarde/db.test.mjs`, `bash tests/sauvegarde/code.test.sh`, `node tests/sauvegarde/site.test.mjs`.
