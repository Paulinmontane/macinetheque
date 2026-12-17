// Fabrique les écrans de démarrage de l'iPhone (appli ajoutée à l'écran d'accueil), clairs et sombres,
// à partir du vrai écran d'ouverture du site (logo + nom, mêmes couleurs) : icons/demarrage/*.png,
// et écrit la liste des balises <link rel="apple-touch-startup-image"> dans index.html.
//   node tests/unit/splash.mjs          (le site doit tourner sur http://localhost:8080/)
// L'iPhone choisit l'image dont la taille d'écran et le mode (clair / sombre) correspondent.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const SITE = process.env.SITE_URL || 'http://localhost:8080/';
const ROOT = new URL('../../', import.meta.url);

// largeur × hauteur (points CSS) et densité de l'écran — portrait
const SCREENS = [
  [440, 956, 3, 'iPhone 17 Pro Max, 16 Pro Max'],
  [402, 874, 3, 'iPhone 17 Pro, 17, 16 Pro'],
  [420, 912, 3, 'iPhone Air'],
  [430, 932, 3, 'iPhone 16 Plus, 15 Plus, 15 Pro Max, 14 Pro Max'],
  [393, 852, 3, 'iPhone 16, 15, 15 Pro, 14 Pro'],
  [428, 926, 3, 'iPhone 14 Plus, 13 Pro Max, 12 Pro Max'],
  [390, 844, 3, 'iPhone 16e, 14, 13, 13 Pro, 12, 12 Pro'],
  [375, 812, 3, 'iPhone 13 mini, 12 mini, 11 Pro, XS, X'],
  [414, 896, 3, 'iPhone 11 Pro Max, XS Max'],
  [414, 896, 2, 'iPhone 11, XR'],
  [375, 667, 2, 'iPhone SE, 8'],
];
const page = (mode) => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="stylesheet" href="${SITE}css/fonts.css"><script>localStorage.setItem('macinetheque:theme', JSON.stringify({ preset: 'sobre', mode: '${mode}', v: 7 }));</script>
<script src="${SITE}js/theme.js"></script><link rel="stylesheet" href="${SITE}css/style.css"></head>
<body>${fs.readFileSync(new URL('index.html', ROOT), 'utf8').match(/<div id="app">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/)[0]}</body></html>`;

const b = await chromium.launch();
const links = [];
for (const mode of ['light', 'dark']) {
  for (const [w, h, dpr, names] of SCREENS) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, colorScheme: mode });
    const p = await ctx.newPage();
    await p.route(`${SITE}demarrage.html`, (route) => route.fulfill({ contentType: 'text/html', body: page(mode) }));
    await p.goto(`${SITE}demarrage.html`);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(150);
    const file = `icons/demarrage/${w}x${h}@${dpr}-${mode === 'light' ? 'clair' : 'sombre'}.png`;
    await p.screenshot({ path: new URL(file, ROOT).pathname });
    links.push(`  <link rel="apple-touch-startup-image" href="${file}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait) and (prefers-color-scheme: ${mode})"><!-- ${names} -->`);
    await ctx.close();
  }
}
await b.close();
const html = fs.readFileSync(new URL('index.html', ROOT), 'utf8');
const block = `  <!-- démarrage:début -->\n${links.join('\n')}\n  <!-- démarrage:fin -->`;
const next = /  <!-- démarrage:début -->[\s\S]*?<!-- démarrage:fin -->/.test(html)
  ? html.replace(/  <!-- démarrage:début -->[\s\S]*?<!-- démarrage:fin -->/, block)
  : html.replace('  <meta name="apple-mobile-web-app-title" content="MaCinéthèque">', `  <meta name="apple-mobile-web-app-title" content="MaCinéthèque">\n  <!-- Écrans de démarrage de l'appli sur iPhone (fabriqués par tests/unit/splash.mjs) -->\n${block}`);
fs.writeFileSync(new URL('index.html', ROOT), next);
// images plus légères : 64 nuances de gris suffisent (1,5 Mo → 0,2 Mo, sans différence visible) ; Python + Pillow
try {
  execFileSync('python3', ['-c', `from PIL import Image
import glob
for f in glob.glob('${new URL('icons/demarrage/', ROOT).pathname}*.png'):
    Image.open(f).convert('RGB').quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)`]);
} catch { console.log('(Pillow absent : images laissées telles quelles)'); }
console.log(`${links.length} écrans de démarrage écrits (icons/demarrage) et listés dans index.html`);
