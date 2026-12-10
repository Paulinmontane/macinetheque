// Vérifie que la liste « modulepreload » de index.html est exactement l'ensemble des fichiers
// chargés au démarrage (app.js et tout ce qu'il importe directement). Sans ce préchargement, le
// navigateur découvre les fichiers de proche en proche (un aller-retour réseau par niveau) ;
// une liste incomplète ralentit le démarrage, une liste en trop télécharge pour rien.
//   node tests/unit/modulepreload.test.mjs          → vérifie
//   node tests/unit/modulepreload.test.mjs --ecrire → réécrit le bloc dans index.html
import fs from 'node:fs';
import path from 'node:path';
const root = new URL('../../', import.meta.url).pathname;
function deps(file) {
  const src = fs.readFileSync(root + file, 'utf8').replace(/import\(\s*['"][^'"]+['"]\s*\)/g, ''); // import() dynamique = chargé plus tard
  const out = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^'"\n]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
    const spec = m[1] || m[2];
    if (spec.startsWith('.')) out.push(path.normalize(path.join(path.dirname(file), spec)));
  }
  return out;
}
const closure = new Set();
(function walk(file) { if (closure.has(file)) return; closure.add(file); for (const d of deps(file)) walk(d); })('js/app.js');
const wanted = [...closure].filter((f) => f !== 'js/app.js').sort();
const BEGIN = '<!-- modulepreload:début -->';
const END = '<!-- modulepreload:fin -->';
const block = `${BEGIN}\n${wanted.map((f) => `  <link rel="modulepreload" href="${f}">`).join('\n')}\n  ${END}`;
let html = fs.readFileSync(root + 'index.html', 'utf8');
if (process.argv.includes('--ecrire')) {
  const re = new RegExp(`${BEGIN}[\\s\\S]*?${END}`);
  html = re.test(html) ? html.replace(re, block) : html.replace('</head>', `  <!-- Fichiers du démarrage, demandés tous ensemble (au lieu d'un niveau après l'autre) ; liste vérifiée par tests/unit/modulepreload.test.mjs -->\n  ${block}\n</head>`);
  fs.writeFileSync(root + 'index.html', html);
  console.log(`${wanted.length} fichiers écrits dans index.html`);
  process.exit(0);
}
const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]).sort();
const missing = wanted.filter((f) => !listed.includes(f));
const extra = listed.filter((f) => !wanted.includes(f));
console.log(`${wanted.length} fichiers au démarrage, ${listed.length} préchargés`);
if (missing.length) console.log('❌ manquants :', missing.join(', '));
if (extra.length) console.log('❌ en trop :', extra.join(', '));
const ok = !missing.length && !extra.length;
console.log(ok ? '✅ liste de préchargement exacte' : '❌ lance : node tests/unit/modulepreload.test.mjs --ecrire');
process.exit(ok ? 0 : 1);
