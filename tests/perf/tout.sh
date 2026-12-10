#!/bin/bash
# Rejoue toute la mesure : bash tests/perf/tout.sh <avant|apres> [site]
#   avant : site de référence (git worktree sur https://localhost:8444/)   apres : le dépôt (https://localhost:8443/)
ETIQ=${1:-apres}
SITE=${2:-$([ "$ETIQ" = avant ] && echo https://localhost:8444/ || echo https://localhost:8443/)}
cd "$(dirname "$0")/../.."
for compte in vide plein; do
  for profil in ordinateur iphone; do
    echo "=== $ETIQ · $profil · $compte"
    SITE_URL=$SITE ETIQUETTE=$ETIQ PROFIL=$profil COMPTE=$compte node tests/perf/mesure.mjs > /tmp/perf-$ETIQ-$profil-$compte.log 2>&1 || echo "  échec (voir le log)"
    tail -1 /tmp/perf-$ETIQ-$profil-$compte.log
  done
done
