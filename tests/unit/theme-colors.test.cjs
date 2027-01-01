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
const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const errors = []; let count = 0;
const colors = [];
for (let h = 0; h <= 360; h += 1) for (const s of [0.25, 0.55, 0.85, 1]) for (const l of [0.2, 0.45, 0.6, 0.75, 0.9]) colors.push(hslHex(h % 360, s, l));
colors.push('#FF69B4', '#FFC0CB', '#FF1493', '#DB7093', '#C71585', '#FF00FF', '#E75480', '#F4C2C2', '#FC0FC0', '#FF007F', '#E30B5C', '#ff69b4', 'ff69b4', '#f0c', '#FF69B4FF', 'rose', '', null, '#GGGGGG', '#12345', 42);
for (const accent of colors) for (const mode of ['dark', 'light']) {
  count += 1;
  let p, t;
  try { t = T.normalize({ preset: 'custom', accent, mode, v: 8 }); p = T.palette(t, mode); } catch (e) { errors.push(`${accent}/${mode} : exception ${e.message}`); continue; }
  if (!HEX.test(t.accent)) errors.push(`${accent} : couleur enregistrée invalide ${t.accent}`);
  for (const [k, v] of Object.entries(p)) {
    if (['scheme'].includes(k)) continue;
    if (typeof v !== 'string' || !(HEX.test(v) || RGBA.test(v) || /^rgba\(0, 0, 0, 0\.\d+\)$|^rgba\(255, 255, 255, 0\.\d+\)$/.test(v))) errors.push(`${accent}/${mode} : --${k} = ${v}`);
  }
  const c = (a, b) => T.contrast(a, b);
  if (c(p['accent-ink'], p.accent) < 4.5) errors.push(`${accent}/${mode} : texte du bouton ${c(p['accent-ink'], p.accent).toFixed(2)}`);
  if (c(p['accent-ink'], p['accent-strong']) < 4.5 || c(p['accent-ink'], p['accent-press']) < 4.5) errors.push(`${accent}/${mode} : survol/appui illisible`);
  const soft = mix(p['surface-2'], p.accent, mode === 'light' ? 0.12 : 0.16); // pastille teintée (accent-soft) posée sur une carte
  if (c(p['accent-text'], soft) < 4.5) errors.push(`${accent}/${mode} : texte coloré illisible sur sa pastille ${c(p['accent-text'], soft).toFixed(2)}`);
  if (c(p['accent-text'], p.bg) < 4.5) errors.push(`${accent}/${mode} : lien illisible ${c(p['accent-text'], p.bg).toFixed(2)}`);
  if (c(p.accent, p.bg) < 3) errors.push(`${accent}/${mode} : accent invisible`);
  if (c(p.text, p.bg) < 7 || c(p.muted, p.surface) < 4.5) errors.push(`${accent}/${mode} : texte illisible`);
}
// une couleur invalide enregistrée (navigateur ou Supabase) revient au « Noir et blanc » (V7)
for (const bad of ['{"preset":"custom","accent":"#GGG","v":8}', '{"preset":"custom","accent":"rgb(1,2,3)","v":8}', 'pas du json', '{"preset":"inconnu","v":8}', '{"preset":"custom","v":8}', 'null']) {
  const t = T.normalize((() => { try { return JSON.parse(bad); } catch { return null; } })());
  if (!(t.preset === 'sobre' && t.accent === '#F4F4F5')) errors.push(`valeur enregistrée invalide ${bad} → ${JSON.stringify(t)}`);
}
// V7 : un thème enregistré avant la V7 devient « Noir et blanc » une seule fois, en gardant le mode
for (const [old, mode] of [[{ preset: 'givre', accent: '#9ABAE6', mode: 'light' }, 'light'], [{ preset: 'custom', accent: '#FF69B4', mode: 'auto' }, 'auto'], [{ preset: 'rouge', mode: 'dark' }, 'dark']]) {
  const t = T.normalize(old);
  if (t.preset !== 'sobre' || t.mode !== mode || t.v !== 8) errors.push(`ancien thème ${JSON.stringify(old)} → ${JSON.stringify(t)}`);
}
// V8 : un ancien thème de couleur choisi après la V7 devient « Ma couleur » avec la même couleur
for (const [old, accent] of [[{ preset: 'givre', mode: 'dark', v: 7 }, '#9ABAE6'], [{ preset: 'violet', mode: 'light', v: 7 }, '#9B7BF0'], [{ preset: 'custom', accent: '#ff69b4', mode: 'auto', v: 7 }, '#FF69B4']]) {
  const t = T.normalize(old);
  if (t.preset !== 'custom' || t.accent !== accent || t.mode !== old.mode) errors.push(`ancien thème V7 ${JSON.stringify(old)} → ${JSON.stringify(t)}`);
}
// V8 : les 8 couleurs Apple et « Noir et blanc » restent choisies, avec l'icône qui suit
if (T.PRESETS.length !== 9) errors.push(`${T.PRESETS.length} couleurs au lieu de 9`);
for (const preset of T.PRESETS) for (const mode of ['dark', 'light']) {
  const t = T.normalize({ preset: preset.id, mode, icon: 'clap', follow: false, v: 8 });
  if (t.preset !== preset.id || t.icon !== 'clap' || t.follow !== false) errors.push(`couleur ${preset.id} perdue : ${JSON.stringify(t)}`);
  const p = T.palette(t, mode); const c = (a, b) => T.contrast(a, b);
  if (c(p['accent-ink'], p.accent) < 4.5 || c(p['accent-ink'], p['accent-strong']) < 4.5 || c(p['accent-ink'], p['accent-press']) < 4.5
    || c(p['accent-text'], p.bg) < 4.5 || c(p['accent-text'], p.surface) < 4.5 || c(p['accent-text'], p['surface-2']) < 4.5 || c(p.accent, p.bg) < 3) errors.push(`${preset.id} ${mode} : contraste insuffisant`);
  // une seule couleur ajoutée : fonds, textes et logo restent ceux du « Noir et blanc »
  const base = T.palette({ preset: 'sobre', v: 8 }, mode);
  for (const k of ['bg', 'surface', 'surface-2', 'line', 'text', 'muted', 'logo', 'title', 'star-empty']) if (p[k] !== base[k]) errors.push(`${preset.id} ${mode} : --${k} a changé (${p[k]})`);
}
// icônes : la couleur suit (dessin clair ou coloré sur fond sombre), ou reste blanche si « suit la couleur » est coupé
if (T.iconFor({ preset: 'bleu', icon: 'bobine', follow: true }).color !== 'bleu') errors.push('icône bleue attendue');
const off = T.iconFor({ preset: 'bleu', icon: 'bobine', follow: false });
if (off.color !== 'sobre' || off.fg !== '#F4F4F5') errors.push(`icône qui ne suit pas : ${JSON.stringify(off)}`);
const perso = T.iconFor({ preset: 'custom', accent: '#FF2040', icon: 'camera', follow: true });
if (!perso.custom || !['rose', 'rouge'].includes(perso.color)) errors.push(`couleur libre rouge → ${JSON.stringify(perso)}`);
// palette « Noir et blanc » : uniquement des gris (sauf « danger »), lisible dans les deux modes
for (const mode of ['dark', 'light']) {
  const p = T.palette({ preset: 'sobre', v: 8 }, mode);
  for (const [k, v] of Object.entries(p)) {
    const m = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/.exec(v);
    if (m && k !== 'danger') { const c = m.slice(1).map((x) => parseInt(x, 16)); if (Math.max(...c) - Math.min(...c) > 6) errors.push(`Noir et blanc ${mode} : --${k} = ${v} n'est pas un gris`); }
  }
  const c = (a, b) => T.contrast(a, b);
  if (c(p['accent-ink'], p.accent) < 4.5 || c(p.text, p.bg) < 7 || c(p.muted, p.surface) < 4.5 || c(p.faint, p['surface-2']) < 4.5 || c(p.accent, p.bg) < 3) errors.push(`Noir et blanc ${mode} : contraste insuffisant`);
}
console.log(errors.length ? `❌ ${errors.length} problèmes sur ${count} palettes :\n` + [...new Set(errors)].slice(0, 30).join('\n') : `✅ ${count} palettes (${colors.length} couleurs × sombre/clair, dont 15 roses) : toutes valides et lisibles`);
process.exit(errors.length ? 1 : 0);
