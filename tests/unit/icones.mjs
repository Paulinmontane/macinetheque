// Fabrique les icônes de l'écran d'accueil (V8) à partir du seul dessin de js/app-icon.js et des couleurs
// de js/theme.js : icons/theme/*.png, manifests/*.webmanifest, icons/favicon.svg et favicon-32.png.
//   Écrire   : node tests/unit/icones.mjs --ecrire   (Chromium de Playwright)
//   Vérifier : node tests/unit/icones.mjs            (fichiers présents et manifestes exacts)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const WRITE = process.argv.includes('--ecrire');

// les deux scripts du site, chargés hors navigateur
const ctx = { window: {}, document: { documentElement: { style: { setProperty() {} }, setAttribute() {} }, querySelector: () => null, querySelectorAll: () => [] },
  localStorage: { getItem: () => null, setItem() {} } };
ctx.window.matchMedia = () => ({ matches: false, addEventListener() {} });
vm.createContext(ctx);
vm.runInContext(read('js/app-icon.js'), ctx);
vm.runInContext(read('js/theme.js'), ctx);
const { MCIcon: Icon, MCTheme: Theme } = ctx.window;

const manifest = JSON.parse(read('manifest.webmanifest'));
const iconList = (f, prefix) => [
  { src: prefix + f.i192, sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: prefix + f.i512, sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: prefix + f.maskable, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

const images = []; // { file, svg, size }
const texts = new Map(); // fichier → contenu
for (const { key } of Icon.DESIGNS) {
  for (const preset of Theme.PRESETS) {
    const fg = Theme.iconFor({ preset: preset.id, icon: key, follow: true }).fg;
    const f = Icon.files(key, preset.id);
    images.push({ file: f.apple, svg: Icon.svg(key, fg, 180), size: 180, fg }, { file: f.i192, svg: Icon.svg(key, fg, 192), size: 192, fg },
      { file: f.i512, svg: Icon.svg(key, fg, 512), size: 512, fg }, { file: f.maskable, svg: Icon.svg(key, fg, 512, { maskable: true }), size: 512, fg });
    const isDefault = f.manifest === 'manifest.webmanifest';
    const prefix = isDefault ? '' : '../';
    texts.set(f.manifest, json({ ...manifest, id: './', start_url: prefix || './', scope: prefix || './', icons: iconList(f, prefix) }));
  }
}
const def = Icon.files('camera', 'sobre');
const defaultFg = Theme.iconFor({ preset: 'sobre', icon: 'camera' }).fg;
// favicon : coins arrondis (un onglet n'arrondit pas tout seul)
const rounded = (svg) => svg.replace(`<rect width="180" height="180" fill="${Icon.BG}"/>`, `<rect width="180" height="180" rx="38" fill="${Icon.BG}"/>`);
texts.set('icons/favicon.svg', `${rounded(Icon.svg('camera', defaultFg, 180)).replace(' width="180" height="180">', '>')}\n`);
images.push({ file: 'icons/favicon-32.png', svg: rounded(Icon.svg('camera', defaultFg, 32)), size: 32, keep: true }); // (coins transparents : laissé tel quel)

/**
 * PNG à palette, bien plus léger : une icône n'a que deux couleurs (le fond et le dessin) et leurs
 * mélanges sur les bords, ramenés ici à 32 teintes. rgba = pixels de l'image dessinée.
 */
function paletted(rgba, side, fg) {
  const LEVELS = 32;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const bg = rgb(Icon.BG), ink = rgb(fg);
  const span = ink.map((v, i) => v - bg[i]);
  const norm = span.reduce((n, v) => n + v * v, 0) || 1;
  const lines = Buffer.alloc((side + 1) * side); // 1 octet de filtre (0) puis un indice par pixel
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const o = (y * side + x) * 4;
      const a = span.reduce((n, v, i) => n + (rgba[o + i] - bg[i]) * v, 0) / norm;
      lines[y * (side + 1) + 1 + x] = Math.round(Math.min(1, Math.max(0, a)) * (LEVELS - 1));
    }
  }
  const palette = Buffer.from(Array.from({ length: LEVELS }, (_, n) => bg.map((v, i) => Math.round(v + (span[i] * n) / (LEVELS - 1)))).flat());
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0); header.writeUInt32BE(side, 4); header[8] = 8; header[9] = 3; // 8 bits, palette
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('PLTE', palette),
    chunk('IDAT', zlib.deflateSync(lines, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

if (WRITE) {
  const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
  const b = await chromium.launch();
  const page = await b.newPage();
  for (const { file, svg, size, keep, fg } of images) {
    const out = await page.evaluate(async ([markup, side, whole]) => {
      const img = new Image();
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = side; c.height = side;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, side, side);
      if (whole) return c.toDataURL('image/png').split(',')[1];
      const pixels = g.getImageData(0, 0, side, side).data;
      let text = '';
      for (let i = 0; i < pixels.length; i += 32768) text += String.fromCharCode.apply(null, pixels.subarray(i, i + 32768));
      return btoa(text);
    }, [svg, size, !!keep]);
    const bytes = Buffer.from(out, 'base64');
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), keep ? bytes : paletted(bytes, size, fg));
  }
  await b.close();
  for (const [file, content] of texts) {
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, file), content);
  }
  console.log(`${images.length} images et ${texts.size} fichiers écrits`);
} else {
  const errors = [];
  for (const { file } of images) if (!fs.existsSync(path.join(ROOT, file))) errors.push(`image absente : ${file}`);
  for (const [file, content] of texts) {
    if (!fs.existsSync(path.join(ROOT, file))) errors.push(`fichier absent : ${file}`);
    else if (read(file) !== content) errors.push(`fichier pas à jour : ${file}`);
  }
  // les icônes d'origine sont celles que la page désigne avant tout réglage
  const html = read('index.html');
  for (const f of [def.apple, def.i192]) if (!html.includes(`href="${f}"`)) errors.push(`index.html ne désigne pas ${f}`);
  console.log(errors.length ? errors.slice(0, 20).join('\n') : `OK : ${images.length} images et ${texts.size} fichiers d'icônes à jour`);
  process.exit(errors.length ? 1 : 0);
}
