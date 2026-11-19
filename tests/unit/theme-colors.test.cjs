// Test automatique des couleurs personnalisées : balaye toute la roue de teinte
// (0 → 360°, pas de 1°) avec plusieurs saturations et luminosités, dont les roses.
// Lancer : node tests/unit/theme-colors.test.cjs
const fs = require('fs'); const vm = require('vm'); const path = require('path');
const store = {};
const ctx = { window: {}, document: { documentElement: { style: { setProperty() {} }, setAttribute() {} }, querySelector: () => null },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } } };
ctx.window.matchMedia = () => ({ matches: false, addEventListener() {} });
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js/theme.js'), 'utf8'), ctx);
const T = ctx.window.MCTheme;
const HEX = /^#[0-9A-F]{6}$/; const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/;
const hslHex = (h, s, l) => { // conversion indépendante de celle du site
  const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
};
const errors = []; let count = 0;
const colors = [];
for (let h = 0; h <= 360; h += 1) for (const s of [0.25, 0.55, 0.85, 1]) for (const l of [0.2, 0.45, 0.6, 0.75, 0.9]) colors.push(hslHex(h % 360, s, l));
colors.push('#FF69B4', '#FFC0CB', '#FF1493', '#DB7093', '#C71585', '#FF00FF', '#E75480', '#F4C2C2', '#FC0FC0', '#FF007F', '#E30B5C', '#ff69b4', 'ff69b4', '#f0c', '#FF69B4FF', 'rose', '', null, '#GGGGGG', '#12345', 42);
for (const accent of colors) for (const mode of ['dark', 'light']) {
  count += 1;
  let p, t;
  try { t = T.normalize({ preset: 'custom', accent, mode }); p = T.palette(t, mode); } catch (e) { errors.push(`${accent}/${mode} : exception ${e.message}`); continue; }
  if (!HEX.test(t.accent)) errors.push(`${accent} : couleur enregistrée invalide ${t.accent}`);
  for (const [k, v] of Object.entries(p)) {
    if (['scheme'].includes(k)) continue;
    if (typeof v !== 'string' || !(HEX.test(v) || RGBA.test(v) || /^rgba\(0, 0, 0, 0\.\d+\)$|^rgba\(255, 255, 255, 0\.\d+\)$/.test(v))) errors.push(`${accent}/${mode} : --${k} = ${v}`);
  }
  const c = (a, b) => T.contrast(a, b);
  if (c(p['accent-ink'], p.accent) < 4.5) errors.push(`${accent}/${mode} : texte du bouton ${c(p['accent-ink'], p.accent).toFixed(2)}`);
  if (c(p['accent-ink'], p['accent-strong']) < 4.5 || c(p['accent-ink'], p['accent-press']) < 4.5) errors.push(`${accent}/${mode} : survol/appui illisible`);
  if (c(p['accent-text'], p.bg) < 4.5) errors.push(`${accent}/${mode} : lien illisible ${c(p['accent-text'], p.bg).toFixed(2)}`);
  if (c(p.accent, p.bg) < 3) errors.push(`${accent}/${mode} : accent invisible`);
  if (c(p.text, p.bg) < 7 || c(p.muted, p.surface) < 4.5) errors.push(`${accent}/${mode} : texte illisible`);
}
// une couleur invalide enregistrée (navigateur ou Supabase) revient au Bleu givré
for (const bad of ['{"preset":"custom","accent":"#GGG"}', '{"preset":"custom","accent":"rgb(1,2,3)"}', 'pas du json', '{"preset":"inconnu"}', '{"preset":"custom"}', 'null']) {
  const t = T.normalize((() => { try { return JSON.parse(bad); } catch { return null; } })());
  if (!(t.preset === 'givre' && t.accent === '#9ABAE6') && !(t.preset === 'custom' && t.accent === '#9ABAE6')) errors.push(`valeur enregistrée invalide ${bad} → ${JSON.stringify(t)}`);
}
console.log(errors.length ? `❌ ${errors.length} problèmes sur ${count} palettes :\n` + [...new Set(errors)].slice(0, 30).join('\n') : `✅ ${count} palettes (${colors.length} couleurs × sombre/clair, dont 15 roses) : toutes valides et lisibles`);
process.exit(errors.length ? 1 : 0);
