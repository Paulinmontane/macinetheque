// ============================================================================
//  Mesure « film caché » (V6, étape 1) : on cache un film que le spectateur fabriqué
//  ADORE (selon son goût vrai), puis on regarde à quelle place le moteur le range parmi
//  60 films qu'il n'a pas vus (le caché + 59 tirés au hasard). Plus le rang moyen est
//  petit, meilleur est le moteur. On compare l'ancien moteur (copie figée) et le nouveau.
//    node tests/cerveau/hide-film.mjs            → tableau complet
//    node tests/cerveau/hide-film.mjs --check    → échoue si le nouveau moteur n'est pas meilleur
//  Monde simulé (tests/reco/fixtures.mjs) : sert à comparer, pas à prédire le plaisir réel.
//  V6 mission 3 : le même test existe « avec thèmes » (--themes) : chaque œuvre a des mots-clés TMDB fabriqués
//  et une note du public ; on compare le moteur sans thèmes (ce que fait le site sans clé TMDB) et avec thèmes.
//    node tests/cerveau/hide-film.mjs --themes [--check]
// ============================================================================
import { makeCatalog, viewers, history, rng } from '../reco/fixtures.mjs';
import * as legacy from './legacy-profile.mjs';
import * as v2 from '../../js/cerveau/gouts.js';

const NOW = Date.parse('2026-12-01');
const THEMES = process.argv.includes('--themes');
/** L'œuvre sans ses thèmes ni sa note du public (ce que le site voit sans clé TMDB). */
const bare = (item) => { const { keywords, quality, rating_public, votes_public, ...rest } = item; return rest; };
const POOL = 60; // taille de la liste dans laquelle on cherche le film caché
const HIDDEN = 8; // films adorés cachés, par spectateur
const DRAWS = 5; // tirages différents des 59 autres films

const engines = {
  ancien: {
    rank: (entries, pool) => {
      const profile = legacy.buildProfile({ entries });
      return legacy.diversify(pool.map((candidate) => ({ candidate, ...legacy.scoreCandidate(candidate, profile) })));
    },
    plain: (entries, pool) => {
      const profile = legacy.buildProfile({ entries });
      return pool.map((candidate) => ({ candidate, ...legacy.scoreCandidate(candidate, profile) })).sort((a, b) => b.score - a.score);
    },
  },
  nouveau: {
    rank: (entries, pool) => {
      const profile = v2.buildProfile({ entries, now: NOW });
      return v2.withDiscoveries(v2.mmrOrder(pool.map((candidate) => ({ candidate, ...v2.scoreCandidate(candidate, profile) }))), profile);
    },
    plain: (entries, pool) => {
      const profile = v2.buildProfile({ entries, now: NOW });
      return pool.map((candidate) => ({ candidate, ...v2.scoreCandidate(candidate, profile) })).sort((a, b) => b.score - a.score);
    },
  },
};
if (THEMES) {
  // Avec thèmes : « nouveau » = le site sans clé TMDB (œuvres sans thèmes), « thèmes » = avec les mots-clés et la note du public.
  const sansThemes = engines.nouveau;
  engines.nouveau = {
    rank: (entries, pool) => sansThemes.rank(entries.map((e) => ({ ...e, item: bare(e.item) })), pool.map(bare)),
    plain: (entries, pool) => sansThemes.plain(entries.map((e) => ({ ...e, item: bare(e.item) })), pool.map(bare)),
  };
  const avec = (entries, pool) => { const profile = v2.withCorpus(v2.buildProfile({ entries, now: NOW }), pool); return { profile }; };
  engines.themes = {
    rank: (entries, pool) => { const { profile } = avec(entries, pool); return v2.withDiscoveries(v2.mmrOrder(pool.map((candidate) => ({ candidate, ...v2.scoreCandidate(candidate, profile) }))), profile); },
    plain: (entries, pool) => { const { profile } = avec(entries, pool); return pool.map((candidate) => ({ candidate, ...v2.scoreCandidate(candidate, profile) })).sort((a, b) => b.score - a.score); },
  };
}

export function measure({ seed = 7 } = {}) {
  const catalog = makeCatalog({ seed, themes: THEMES });
  const rows = [];
  for (const viewer of viewers(catalog, { seed: seed + 4 })) {
    const hist = history(catalog, viewer, { now: NOW });
    const seen = new Set(hist.map((h) => h.item.id));
    const unseen = catalog.items.filter((item) => !seen.has(item.id) && (viewer.series || item.type === 'film'));
    const loved = [...hist].sort((a, b) => b.trueAffinity - a.trueAffinity).slice(0, Math.min(HIDDEN, hist.length));
    const result = { name: viewer.name, notes: hist.length, ...Object.fromEntries(Object.keys(engines).flatMap((name) => [[name, []], [`${name}Plain`, []]])) };
    const r = rng(viewer.seed + 99);
    for (const target of loved) {
      const entries = hist.filter((h) => h !== target);
      for (let d = 0; d < DRAWS; d += 1) {
        const others = []; const left = [...unseen];
        while (others.length < POOL - 1 && left.length) others.push(left.splice(Math.floor(r() * left.length), 1)[0]);
        const pool = [target.item, ...others];
        for (const [name, engine] of Object.entries(engines)) {
          const rankOf = (list) => list.findIndex((entry) => entry.candidate.id === target.item.id) + 1;
          result[name].push(rankOf(engine.rank(entries, pool)));
          result[`${name}Plain`].push(rankOf(engine.plain(entries, pool)));
        }
      }
    }
    rows.push(result);
  }
  return rows;
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : NaN);
const top10 = (list) => list.filter((rank) => rank <= 10).length / list.length;

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = measure();
  const f = (x) => x.toFixed(1).padStart(5);
  console.log(`Rang moyen du film adoré caché parmi ${POOL} films (1 = en tête ; au hasard ≈ ${(POOL + 1) / 2})\n`);
  const all = (key) => rows.flatMap((r) => r[key]);
  if (THEMES) {
    console.log('spectateur'.padEnd(58), ' ancien sans-thèmes   thèmes |  (score seul : ancien sans-thèmes   thèmes)');
    for (const r of rows) console.log(r.name.padEnd(58), f(mean(r.ancien)), f(mean(r.nouveau)), f(mean(r.themes)), ' |', f(mean(r.ancienPlain)), f(mean(r.nouveauPlain)), f(mean(r.themesPlain)));
    console.log('\n' + 'MOYENNE'.padEnd(58), f(mean(all('ancien'))), f(mean(all('nouveau'))), f(mean(all('themes'))), ' |', f(mean(all('ancienPlain'))), f(mean(all('nouveauPlain'))), f(mean(all('themesPlain'))));
    console.log('Dans les 10 premiers (%)'.padEnd(58), f(100 * top10(all('ancien'))), f(100 * top10(all('nouveau'))), f(100 * top10(all('themes'))), ' |', f(100 * top10(all('ancienPlain'))), f(100 * top10(all('nouveauPlain'))), f(100 * top10(all('themesPlain'))));
    if (process.argv.includes('--check')) {
      const better = mean(all('themes')) < mean(all('nouveau'));
      console.log(better ? '\n✅ avec les thèmes, le film adoré caché remonte mieux que sans' : '\n❌ les thèmes n’améliorent pas le rang : ne pas les activer');
      process.exit(better ? 0 : 1);
    }
  } else {
    console.log('spectateur'.padEnd(58), ' ancien nouveau |  ancien nouveau (score seul, sans variété)');
    for (const r of rows) console.log(r.name.padEnd(58), f(mean(r.ancien)), f(mean(r.nouveau)), ' |', f(mean(r.ancienPlain)), f(mean(r.nouveauPlain)));
    console.log('\n' + 'MOYENNE'.padEnd(58), f(mean(all('ancien'))), f(mean(all('nouveau'))), ' |', f(mean(all('ancienPlain'))), f(mean(all('nouveauPlain'))));
    console.log('Dans les 10 premiers (%)'.padEnd(58), f(100 * top10(all('ancien'))), f(100 * top10(all('nouveau'))), ' |', f(100 * top10(all('ancienPlain'))), f(100 * top10(all('nouveauPlain'))));
  }
  if (!THEMES && process.argv.includes('--check')) {
    const better = mean(all('nouveau')) < mean(all('ancien'));
    console.log(better ? '\n✅ le nouveau moteur range mieux le film adoré caché' : '\n❌ le nouveau moteur n’est pas meilleur : ne pas l’activer');
    process.exit(better ? 0 : 1);
  }
}
