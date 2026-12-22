#!/bin/bash
# Test de revenir-code.sh sur une copie jetable du dépôt : une fausse « V8 » est
# ajoutée, puis on revient à avant-v8.   bash tests/sauvegarde/code.test.sh
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
TMP=$(mktemp -d)
git clone -q "$REPO" "$TMP/clone"
cd "$TMP/clone"
git config user.name test; git config user.email test@test.local
REF=$(awk '$1 == "avant-v8" { print $2 }' supabase/sauvegarde/points.txt)
CACHE=$(sed -n "s/^const CACHE = 'macinetheque-v\([0-9]*\)'.*/\1/p" sw.js)
echo "// V8 cassée" >> js/app.js
echo "export const x = 1;" > "js/nouveau fichier.js"
git rm -q icons/$(ls icons | head -1)
sed -i "s/macinetheque-v$CACHE/macinetheque-v$((CACHE + 5))/" sw.js
echo "-- SQL V8" > supabase/migration_v8_test.sql
git add -A; git commit -qm "fausse V8"
ok() { if eval "$2"; then echo "✅ $1"; else echo "❌ $1"; exit 1; fi; }
bash supabase/sauvegarde/revenir-code.sh avant-v8 >/dev/null
SITE="index.html admin.html css js icons fonts lib manifest.webmanifest supabase/functions"
ok "le site est identique à la sauvegarde" "git diff --quiet $REF HEAD -- $SITE"
ok "le fichier ajouté par la V8 est retiré" "[ ! -e 'js/nouveau fichier.js' ]"
ok "sw.js : seul le numéro de cache change, et il augmente" "grep -q \"macinetheque-v$((CACHE + 6))'\" sw.js && [ \$(git diff $REF HEAD -- sw.js | grep -c '^[+-]const') = 2 ]"
ok "les SQL, les tests et l'outil de sauvegarde sont gardés" "[ -e supabase/migration_v8_test.sql ] && [ -e supabase/sauvegarde/outils.sql ] && [ -e tests/sauvegarde/code.test.sh ]"
ok "relancer ne casse rien" "bash supabase/sauvegarde/revenir-code.sh avant-v8 >/dev/null && git diff --quiet $REF HEAD -- $SITE"
rm -rf "$TMP"
