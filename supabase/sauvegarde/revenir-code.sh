#!/bin/bash
# Remet le SITE (et les fonctions Supabase) comme à la sauvegarde, sans réécrire
# l'historique : un nouveau commit à vérifier puis à pousser sur main.
# Gardés tels quels : les SQL, les tests, les .md et cet outil de sauvegarde.
# Usage : bash supabase/sauvegarde/revenir-code.sh [avant-v8]
set -euo pipefail
TAG=${1:-avant-v8}
cd "$(git rev-parse --show-toplevel)"
# le nom désigne une étiquette Git, ou à défaut une ligne de points.txt
REF=$(git rev-parse -q --verify "refs/tags/$TAG^{commit}" || awk -v n="$TAG" '$1 == n { print $2 }' supabase/sauvegarde/points.txt)
[ -n "$REF" ] && git cat-file -e "$REF^{commit}" || { echo "Sauvegarde « $TAG » introuvable."; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Des changements ne sont pas commités : on s'arrête."; exit 1; }
VERSION=$(sed -n "s/^const CACHE = 'macinetheque-v\([0-9]*\)'.*/\1/p" sw.js)
git diff -z --name-only --no-renames "$REF" HEAD -- . ':(exclude)supabase/sauvegarde' ':(exclude)supabase/*.sql' ':(exclude)tests' ':(exclude)*.md' |
  while IFS= read -r -d '' file; do
    if git cat-file -e "$REF:$file" 2>/dev/null; then git checkout -q "$REF" -- "$file"; else git rm -q -- "$file"; fi
  done
if git diff --cached --quiet; then echo "Rien à remettre : le site est déjà celui de « $TAG »."; exit 0; fi
# numéro de cache plus grand que l'actuel : les téléphones prennent bien la version remise
sed -i "s/^const CACHE = 'macinetheque-v[0-9]*'/const CACHE = 'macinetheque-v$((VERSION + 1))'/" sw.js
git add sw.js
git commit -q -m "Retour à la sauvegarde « $TAG »"
echo "Site remis comme « $TAG » (cache v$((VERSION + 1))). Vérifie puis : git push origin HEAD:main"
