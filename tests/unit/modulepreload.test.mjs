// Vérifie que la liste de préchargement (#modules-demarrage) de index.html est exactement l'ensemble des fichiers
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
  // (un import peut tenir sur plusieurs lignes : « import {\n a,\n b\n} from '…' »)
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
    const spec = m[1] || m[2];
    if (spec.startsWith('.')) out.push(path.normalize(path.join(path.dirname(file), spec)));
  }
  return out;
}
const closure = new Set();
(function walk(file) { if (closure.has(file)) return; closure.add(file); for (const d of deps(file)) walk(d); })('js/app.js');
const wanted = [...closure].filter((f) => f !== 'js/app.js').sort();
// Les autres fichiers du site (pages chargées à la demande par import()) : préchargés plus tard, en arrière-plan,
// pour que la première ouverture d'une page soit instantanée (liste lue par prefetchPages() dans app.js)
const dynamic = (file) => [...fs.readFileSync(root + file, 'utf8').matchAll(/import\(\s*['"](\.[^'"]+)['"]\s*\)/g)].map((m) => path.normalize(path.join(path.dirname(file), m[1])));
const later = new Set();
const pending = [...closure].flatMap(dynamic);
while (pending.length) {
  const file = pending.pop();
  if (closure.has(file) || later.has(file)) continue;
  later.add(file);
  pending.push(...deps(file), ...dynamic(file));
}
const laterList = [...later].filter((f) => !f.startsWith('lib/')).sort(); // (pas les bibliothèques lourdes comme la lecture des PDF : chargées seulement au moment d'en avoir besoin)
const LBEGIN = '<!-- pages-plus-tard:début -->';
const LEND = '<!-- pages-plus-tard:fin -->';
const laterBlock = `${LBEGIN}\n  <script type="application/json" id="pages-plus-tard">${JSON.stringify(laterList)}</script>\n  ${LEND}`;
const BEGIN = '<!-- modulepreload:début -->';
const END = '<!-- modulepreload:fin -->';
const block = `${BEGIN}\n  <script type="application/json" id="modules-demarrage">${JSON.stringify(wanted)}</script>\n  ${END}`;
let html = fs.readFileSync(root + 'index.html', 'utf8');
if (process.argv.includes('--ecrire')) {
  const re = new RegExp(`${BEGIN}[\\s\\S]*?${END}`);
  html = re.test(html) ? html.replace(re, () => block) : html.replace('</head>', () => `  <!-- Fichiers du démarrage, demandés tous ensemble (au lieu d'un niveau après l'autre) ; liste vérifiée par tests/unit/modulepreload.test.mjs -->\n  ${block}\n</head>`);
  const lre = new RegExp(`${LBEGIN}[\\s\\S]*?${LEND}`);
  html = lre.test(html) ? html.replace(lre, () => laterBlock) : html.replace('</head>', () => `  <!-- Autres pages du site : préchargées en arrière-plan après l'affichage (voir prefetchPages dans js/app.js) -->\n  ${laterBlock}\n</head>`);
  fs.writeFileSync(root + 'index.html', html);
  console.log(`${wanted.length} fichiers de démarrage + ${laterList.length} fichiers de pages écrits dans index.html`);
  process.exit(0);
}
const listed = JSON.parse(html.match(/id="modules-demarrage">([^<]*)</)?.[1] || '[]').sort();
if (/<link rel="modulepreload"/.test(html)) console.log('❌ des <link modulepreload> traînent dans index.html (ils doivent passer par js/preload.js)');
if (!/<script src="js\/preload.js"><\/script>/.test(html)) console.log('❌ js/preload.js n’est pas appelé par index.html');
const missing = wanted.filter((f) => !listed.includes(f));
const extra = listed.filter((f) => !wanted.includes(f));
console.log(`${wanted.length} fichiers au démarrage, ${listed.length} préchargés`);
if (missing.length) console.log('❌ manquants :', missing.join(', '));
if (extra.length) console.log('❌ en trop :', extra.join(', '));
const laterListed = JSON.parse(html.match(/id="pages-plus-tard">([^<]*)</)?.[1] || '[]');
const laterMissing = laterList.filter((f) => !laterListed.includes(f));
const laterExtra = laterListed.filter((f) => !laterList.includes(f));
console.log(`${laterList.length} fichiers de pages chargées plus tard, ${laterListed.length} listés`);
if (laterMissing.length) console.log('❌ pages manquantes :', laterMissing.join(', '));
if (laterExtra.length) console.log('❌ pages en trop :', laterExtra.join(', '));
const ok = !missing.length && !extra.length && !laterMissing.length && !laterExtra.length && !/<link rel="modulepreload"/.test(html) && /<script src="js\/preload.js"><\/script>/.test(html);
console.log(ok ? '✅ liste de préchargement exacte' : '❌ lance : node tests/unit/modulepreload.test.mjs --ecrire');
process.exit(ok ? 0 : 1);
