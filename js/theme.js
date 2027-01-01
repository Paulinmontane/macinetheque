// ============================================================================
//  Thèmes de couleurs (« Noir et blanc » par défaut depuis la V7) — script classique, chargé
//  dans le <head> AVANT l'affichage de la page : la bonne couleur est posée
//  dès le premier dessin, sans flash de l'ancienne.
//
//  Toutes les couleurs du site sont des variables CSS (--bg, --surface,
//  --accent…). V8 : la base est toujours « Noir et blanc » (noir, blanc, gris
//  neutres) ; une SEULE couleur d'accent s'y ajoute au choix (une des 8
//  couleurs Apple, ou « Ma couleur »), ajustée pour rester lisible (WCAG AA).
//
//  Le thème choisi (couleur, mode, dessin de l'icône) est gardé dans ce
//  navigateur (localStorage) et, une fois connecté, dans Supabase pour le
//  retrouver sur tous les appareils. Les icônes de l'écran d'accueil suivent
//  (js/app-icon.js). Utilisable par le reste du site via window.MCTheme.
// ============================================================================
(function () {
  'use strict';

  var STORAGE_KEY = 'macinetheque:theme';
  var WAITING_KEY = 'macinetheque:theme-attente'; // apparence pas encore enregistrée sur le compte : { user, theme }

  // ---- couleurs au choix -------------------------------------------------------
  // « d » : version sombre d'Apple (plus vive), « l » : version claire (plus profonde).
  var PRESETS = [
    { id: 'sobre', name: 'Noir et blanc', d: '#F4F4F5', l: '#111113' },
    { id: 'bleu', name: 'Bleu', d: '#0A84FF', l: '#007AFF' },
    { id: 'violet', name: 'Violet', d: '#BF5AF2', l: '#AF52DE' },
    { id: 'rose', name: 'Rose', d: '#FF375F', l: '#FF2D55' },
    { id: 'rouge', name: 'Rouge', d: '#FF453A', l: '#FF3B30' },
    { id: 'orange', name: 'Orange', d: '#FF9F0A', l: '#FF9500' },
    { id: 'jaune', name: 'Jaune', d: '#FFD60A', l: '#FFCC00' },
    { id: 'vert', name: 'Vert', d: '#30D158', l: '#34C759' },
    { id: 'graphite', name: 'Graphite', d: '#98989D', l: '#8E8E93' },
  ];
  // Anciens thèmes (avant la V8) : devenus « Ma couleur » avec leur couleur d'accent.
  var OLD_ACCENTS = {
    givre: '#9ABAE6', acier: '#84AFE9', 'argent-bleute': '#AFC4E3', duo: '#5B9BF0', glacier: '#5B9BF0',
    argent: '#D8D8DC', ambre: '#E8B04B', rouge: '#E5484D', sauge: '#6FBF8E', violet: '#9B7BF0',
  };
  var ICON_DESIGNS = ['camera', 'clap', 'etoile', 'bobine']; // dessins de js/app-icon.js
  var DEFAULT_CUSTOM = '#FF6B35'; // point de départ de « Ma couleur »
  var DEFAULT = { preset: 'sobre', accent: '#F4F4F5', mode: 'auto', icon: 'camera', follow: true, v: 8 }; // « auto » : suit le réglage clair / sombre du téléphone

  // Palettes exactes du « Noir et blanc » (V7) : uniquement des gris neutres.
  // Seul « danger » (supprimer, erreur) garde un rouge très discret pour rester reconnaissable.
  var SOBRE = {
    dark: {
      bg: '#0A0A0B', surface: '#141416', 'surface-2': '#1C1C1F', line: '#27272A', 'line-strong': '#3A3A3F',
      'star-empty': '#333338', text: '#F4F4F5', muted: '#A1A1A7', faint: '#8F8F93',
      accent: '#F4F4F5', 'accent-text': '#F4F4F5', 'accent-strong': '#FFFFFF', 'accent-press': '#D4D4D8', 'accent-ink': '#0A0A0B',
      success: '#D4D4D8', warning: '#C4C4C9', danger: '#E07A76',
    },
    light: {
      bg: '#F4F4F5', surface: '#FFFFFF', 'surface-2': '#EBEBED', line: '#DEDEE1', 'line-strong': '#C6C6CB',
      'star-empty': '#D4D4D8', text: '#111113', muted: '#55555B', faint: '#606066',
      accent: '#111113', 'accent-text': '#111113', 'accent-strong': '#2A2A2E', 'accent-press': '#3A3A3F', 'accent-ink': '#FFFFFF',
      success: '#404044', warning: '#505054', danger: '#B23A43',
    },
  };

  // ---- petites fonctions de couleur -----------------------------------------
  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) { return Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0'); }).join('').toUpperCase();
  }
  function rgbToHsl(rgb) {
    var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, h = 0, s = 0;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    return [h, s, l];
  }
  function hsl(h, s, l) {
    s = Math.min(1, Math.max(0, s)); l = Math.min(1, Math.max(0, l));
    var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2, rgb;
    if (h < 60) rgb = [c, x, 0]; else if (h < 120) rgb = [x, c, 0]; else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c]; else if (h < 300) rgb = [x, 0, c]; else rgb = [c, 0, x];
    return rgbToHex(rgb.map(function (v) { return (v + m) * 255; }));
  }
  function mix(a, b, amount) { // amount = part de b
    var x = hexToRgb(a), y = hexToRgb(b);
    return rgbToHex(x.map(function (v, i) { return v + (y[i] - v) * amount; }));
  }
  function luminance(hex) {
    var rgb = hexToRgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  function contrast(a, b) {
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  /** Éclaircit (fond sombre) ou fonce (fond clair) une couleur jusqu'au contraste voulu. */
  function ensureContrast(color, against, ratio) {
    var towards = luminance(against) < 0.2 ? '#FFFFFF' : '#000000';
    var c = color;
    for (var i = 1; i <= 20 && contrast(c, against) < ratio; i += 1) c = mix(color, towards, i * 0.05);
    return c;
  }
  function rgba(hex, alpha) {
    var rgb = hexToRgb(hex);
    return 'rgba(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ', ' + alpha + ')';
  }

  /** Couleur à partir d'une teinte (0-360), d'une saturation et d'une luminosité (0-1). */
  function hslHex(h, s, l) { return hsl(((h % 360) + 360) % 360, s, l); }
  function hslOf(hex) { return rgbToHsl(hexToRgb(hex) || hexToRgb(DEFAULT_CUSTOM)); }

  // ---- calcul d'une palette ------------------------------------------------
  function presetOf(theme) {
    for (var i = 0; i < PRESETS.length; i += 1) if (PRESETS[i].id === theme.preset) return PRESETS[i];
    return null;
  }
  /** Couleur choisie, avant ajustement, pour un mode. */
  function rawAccent(theme, mode) {
    if (theme.preset === 'custom') return hexToRgb(theme.accent) ? rgbToHex(hexToRgb(theme.accent)) : DEFAULT_CUSTOM;
    var preset = presetOf(theme) || PRESETS[0];
    return mode === 'light' ? preset.l : preset.d;
  }

  /** Toutes les variables CSS d'un thème dans un mode ('dark' ou 'light'). */
  function palette(theme, mode) {
    theme = theme || DEFAULT;
    var p = sobrePalette(mode);
    if (theme.preset === 'sobre' || (theme.preset !== 'custom' && !presetOf(theme))) return p;
    var raw = rawAccent(theme, mode);
    // l'accent doit se voir sur le fond (3:1)…
    var accent = ensureContrast(raw, p.bg, 3);
    // … et le texte posé dessus (boutons) doit rester lisible (4,5:1) : sombre ou blanc
    var ink = contrast('#0A0A0B', accent) >= contrast('#FFFFFF', accent) ? '#0A0A0B' : '#FFFFFF';
    accent = ensureContrast(accent, ink, 4.5);
    // texte coloré (liens, onglet actif) : lisible sur le fond ET sur les pastilles
    var text = ensureContrast(ensureContrast(accent, p.bg, 4.6), p['surface-2'], 4.6);
    text = ensureContrast(text, mix(p['surface-2'], accent, mode === 'light' ? 0.12 : 0.16), 4.6); // … et sur une pastille teintée (accent-soft)
    var inkIsDark = ink !== '#FFFFFF';
    p.accent = accent;
    p['accent-text'] = text;
    p['accent-ink'] = ink;
    p['accent-strong'] = ensureContrast(mix(accent, inkIsDark ? '#FFFFFF' : '#000000', 0.12), ink, 4.5);
    p['accent-press'] = ensureContrast(mix(accent, '#000000', 0.14), ink, 4.5);
    p['accent-soft'] = rgba(accent, mode === 'light' ? 0.12 : 0.16);
    p['accent-line'] = rgba(accent, 0.45);
    return p; // le logo et les titres restent neutres
  }

  /** Palette « Noir et blanc » : valeurs fixes + transparences calculées. */
  function sobrePalette(mode) {
    var base = SOBRE[mode === 'light' ? 'light' : 'dark'];
    var p = {};
    Object.keys(base).forEach(function (k) { p[k] = base[k]; });
    if (mode === 'light') {
      p.overlay = rgba(p.bg, 0.8);
      p['overlay-strong'] = rgba(p.surface, 0.94);
      p.scrim = rgba('#E4E4E7', 0.78);
      p.shimmer = 'rgba(0, 0, 0, 0.04)';
      p['shadow-color'] = 'rgba(0, 0, 0, 0.12)';
      p.scheme = 'light';
    } else {
      p.overlay = rgba(p.bg, 0.78);
      p['overlay-strong'] = rgba(p.bg, 0.9);
      p.scrim = rgba('#000000', 0.72);
      p.shimmer = 'rgba(255, 255, 255, 0.05)';
      p['shadow-color'] = 'rgba(0, 0, 0, 0.5)';
      p.scheme = 'dark';
    }
    p['accent-soft'] = rgba(p.accent, mode === 'light' ? 0.07 : 0.09);
    p['accent-line'] = rgba(p.accent, mode === 'light' ? 0.35 : 0.4);
    p.logo = p.text;
    p.title = p.text;
    return p;
  }

  // ---- lecture / application ----------------------------------------------
  function normalize(theme) {
    theme = theme && typeof theme === 'object' ? theme : {};
    var version = Number(theme.v) || 0;
    // Passage à la V7 (une seule fois) : un thème enregistré avant la V7 (sans « v: 7 »)
    // devient « Noir et blanc », en gardant le mode (sombre / clair / automatique).
    if (!(version >= 7)) theme = { preset: 'sobre', mode: theme.mode };
    // V8 : les anciens thèmes de couleur deviennent « Ma couleur » avec leur couleur
    var id = theme.preset;
    var accent = theme.accent;
    if (version < 8 && OLD_ACCENTS.hasOwnProperty(id)) { accent = OLD_ACCENTS[id]; id = 'custom'; }
    var rgb = hexToRgb(accent);
    // couleur personnalisée invalide (valeur abîmée dans le navigateur ou dans Supabase) → Noir et blanc
    if (id === 'custom' && !rgb) id = 'sobre';
    var preset = id === 'custom' ? null : (presetOf({ preset: id }) || PRESETS[0]);
    return {
      preset: preset ? preset.id : 'custom',
      accent: preset ? preset.d : rgbToHex(rgb),
      mode: theme.mode === 'light' || theme.mode === 'auto' ? theme.mode : 'dark',
      icon: ICON_DESIGNS.indexOf(theme.icon) >= 0 ? theme.icon : 'camera',
      follow: theme.follow !== false,
      v: 8,
    };
  }
  function stored() {
    try { return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') || DEFAULT); } catch (e) { return normalize(DEFAULT); }
  }
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function resolvedMode(theme) {
    if (theme.mode === 'auto') return media && media.matches ? 'light' : 'dark';
    return theme.mode;
  }

  var current = stored();
  var previewed = null; // thème seulement essayé (écran Personnaliser, pas encore enregistré)
  var listeners = [];

  function apply(theme) {
    var mode = resolvedMode(theme);
    var p = palette(theme, mode);
    var root = document.documentElement;
    Object.keys(p).forEach(function (key) { root.style.setProperty('--' + key, p[key]); });
    root.setAttribute('data-mode', mode);
    root.style.colorScheme = mode;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', p.bg);
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', mode);
    // iPhone (site installé) : heure et batterie en blanc sur fond sombre, en noir sur fond clair
    var status = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (status) status.setAttribute('content', mode === 'light' ? 'default' : 'black-translucent');
  }

  // ---- icônes de l'écran d'accueil ------------------------------------------
  /** Ce que doit être l'icône pour un thème : dessin, couleur du dessin et nom des fichiers. */
  function iconFor(theme) {
    var follow = theme.follow !== false;
    var fg = follow ? palette(theme, 'dark').accent : SOBRE.dark.text;
    var color = 'sobre';
    var custom = false;
    if (follow) {
      if (theme.preset === 'custom') { custom = true; color = nearestPreset(fg); } else color = theme.preset;
    }
    return { design: theme.icon || 'camera', color: color, fg: fg, custom: custom };
  }
  /** Couleur du site la plus proche (pour les icônes Android quand on a « Ma couleur »). */
  function nearestPreset(hex) {
    var a = hexToRgb(hex), best = 'sobre', dist = Infinity;
    PRESETS.forEach(function (preset) {
      var b = hexToRgb(palette({ preset: preset.id }, 'dark').accent);
      var d = Math.pow(a[0] - b[0], 2) * 2 + Math.pow(a[1] - b[1], 2) * 4 + Math.pow(a[2] - b[2], 2) * 3;
      if (d < dist) { dist = d; best = preset.id; }
    });
    return best;
  }
  /** Met les bonnes icônes dans la page (lues au moment d'« Ajouter à l'écran d'accueil »). */
  function syncIcons(theme) {
    if (window.MCIcon) { try { window.MCIcon.apply(iconFor(theme)); } catch (e) { /* l'icône d'origine reste */ } }
  }

  /** Change de thème : appliqué tout de suite ; `persist` = garder dans ce navigateur. */
  function set(theme, options) {
    current = normalize(theme);
    apply(previewed || current);
    syncIcons(current);
    if (!options || options.persist !== false) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(current)); } catch (e) { /* navigation privée */ }
    }
    listeners.forEach(function (fn) { try { fn(current); } catch (e) { /* un écouteur fautif ne bloque pas les autres */ } });
    return current;
  }
  /** Essaie un thème sans l'enregistrer (les icônes ne bougent pas) ; preview(null) : retour au thème enregistré. */
  function preview(theme) {
    previewed = theme ? normalize(theme) : null;
    apply(previewed || current);
    return previewed || current;
  }

  // mode « Automatique » : suit le réglage de l'appareil, même en cours de visite
  if (media) {
    var follow = function () { if ((previewed || current).mode === 'auto') apply(previewed || current); };
    if (media.addEventListener) media.addEventListener('change', follow); else if (media.addListener) media.addListener(follow);
  }

  apply(current); // ← avant le premier affichage
  syncIcons(current);

  window.MCTheme = {
    WAITING_KEY: WAITING_KEY,
    PRESETS: PRESETS,
    DEFAULT: normalize(DEFAULT),
    DEFAULT_CUSTOM: DEFAULT_CUSTOM,
    get: function () { return current; },
    set: set,
    preview: preview,
    reset: function () { return set(DEFAULT); },
    palette: palette,
    resolvedMode: function (theme) { return resolvedMode(theme || previewed || current); },
    normalize: normalize,
    contrast: contrast,
    hslHex: hslHex,
    hslOf: hslOf,
    iconFor: iconFor,
    onChange: function (fn) { listeners.push(fn); },
  };
})();
