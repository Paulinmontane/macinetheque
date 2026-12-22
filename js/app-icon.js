// ============================================================================
//  Icônes de l'écran d'accueil (V8) — script classique, chargé dans le <head>
//  AVANT js/theme.js. 4 dessins sobres (Caméra, Clap, Étoile pellicule,
//  Bobine), sur fond sombre, dans la couleur choisie.
//
//  - Les couleurs du site ont des fichiers tout prêts (icons/theme/ et
//    manifests/, fabriqués par tests/unit/icones.mjs).
//  - « Ma couleur » : l'iPhone reçoit une image dessinée sur place ; Android
//    reçoit l'icône de la couleur du site la plus proche.
//
//  Le même dessin sert au site (aperçu SVG), à l'image dessinée sur place et
//  aux fichiers : il n'est décrit qu'ici.
// ============================================================================
(function () {
  'use strict';

  var BG = '#0A0A0B'; // fond des icônes : le même pour toutes les couleurs
  var SIZE = 180; // tous les dessins sont sur un carré de 180 × 180

  // ---- formes (en « chemins » SVG, lisibles aussi par le dessin sur place) ----
  function circle(cx, cy, r) {
    return 'M' + (cx - r) + ' ' + cy + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0z';
  }
  function box(x, y, w, h, r) {
    return 'M' + (x + r) + ' ' + y + 'h' + (w - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + (h - 2 * r)
      + 'a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + r + 'h' + (2 * r - w) + 'a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + (-r)
      + 'v' + (2 * r - h) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + (-r) + 'z';
  }
  var STAR = 'M90 61L98.4 85.4L124.2 85.9L103.6 101.4L111 126L90 111.4L69 126L76.4 101.4L55.8 85.9L81.6 85.4z';
  var HOLES = [46, 70, 94, 118].map(function (y) { return box(49, y, 9, 12, 2) + box(122, y, 9, 12, 2); }).join('');

  // « d » : le chemin ; « w » : épaisseur du trait ; « f » : rempli.
  // « t » : déplacements appliqués au dessin (comme l'attribut transform de SVG).
  var DESIGNS = [
    { key: 'camera', name: 'Caméra', desc: 'La caméra du site', t: [['translate', 90, 90], ['scale', 1.25], ['translate', -56, -48]], shapes: [
      { d: circle(27, 22, 14) + circle(61, 22, 14) + box(7, 44, 72, 44, 6) + 'M79 56L105 44V88L79 76z', w: 7 },
      { d: circle(27, 22, 3.5) + circle(61, 22, 3.5), f: true },
    ] },
    { key: 'clap', name: 'Clap', desc: 'Un clap de cinéma', shapes: [
      { d: box(38, 84, 104, 62, 8), w: 9 },
      { d: box(38, 50, 104, 26, 6) + 'M62 50L52 76M88 50L78 76M114 50L104 76', w: 9, t: [['rotate', -9, 38, 78]] },
      { d: 'M80 104V128L100 116z', w: 9, f: true },
    ] },
    { key: 'etoile', name: 'Étoile pellicule', desc: 'Une étoile dans une bande de film', shapes: [
      { d: box(40, 30, 100, 120, 12), w: 8 },
      { d: HOLES, f: true },
      { d: STAR, w: 2, f: true },
    ] },
    { key: 'bobine', name: 'Bobine', desc: 'Une bobine de film', shapes: [
      { d: circle(90, 90, 54), w: 9 },
      { d: circle(90, 60, 11) + circle(118.5, 80.7, 11) + circle(107.6, 114.3, 11) + circle(72.4, 114.3, 11) + circle(61.5, 80.7, 11) + circle(90, 90, 8), f: true },
    ] },
  ];

  function design(key) {
    for (var i = 0; i < DESIGNS.length; i += 1) if (DESIGNS[i].key === key) return DESIGNS[i];
    return DESIGNS[0];
  }
  // « maskable » (Android découpe les bords) : le dessin est réduit pour rester dans la zone sûre
  var MASK = [['translate', 90, 90], ['scale', 0.82], ['translate', -90, -90]];

  function transforms(list) {
    return list.map(function (t) { return t[0] + '(' + t.slice(1).join(' ') + ')'; }).join(' ');
  }
  /** Le dessin en SVG (texte). size = côté en pixels ; options.maskable = dessin réduit. */
  function svg(key, fg, size, options) {
    var d = design(key);
    var outer = (options && options.maskable ? MASK : []).concat(d.t || []);
    var paths = d.shapes.map(function (s) {
      return '<path d="' + s.d + '"' + (s.t ? ' transform="' + transforms(s.t) + '"' : '')
        + ' fill="' + (s.f ? fg : 'none') + '"' + (s.w ? ' stroke="' + fg + '" stroke-width="' + s.w + '"' : '') + '/>';
    }).join('');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + SIZE + ' ' + SIZE + '" width="' + size + '" height="' + size + '">'
      + '<rect width="' + SIZE + '" height="' + SIZE + '" fill="' + BG + '"/>'
      + '<g' + (outer.length ? ' transform="' + transforms(outer) + '"' : '') + ' stroke-linejoin="round" stroke-linecap="round">' + paths + '</g></svg>';
  }

  function applyTransforms(ctx, list) {
    (list || []).forEach(function (t) {
      if (t[0] === 'translate') ctx.translate(t[1], t[2]);
      else if (t[0] === 'scale') ctx.scale(t[1], t[1]);
      else { ctx.translate(t[2], t[3]); ctx.rotate(t[1] * Math.PI / 180); ctx.translate(-t[2], -t[3]); }
    });
  }
  /** Image PNG (adresse « data: ») dessinée sur place : pour « Ma couleur ». */
  function dataUrl(key, fg, size) {
    var canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    var ctx = canvas.getContext('2d');
    ctx.scale(size / SIZE, size / SIZE);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, SIZE, SIZE);
    var d = design(key);
    applyTransforms(ctx, d.t);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.fillStyle = fg; ctx.strokeStyle = fg;
    d.shapes.forEach(function (s) {
      ctx.save();
      applyTransforms(ctx, s.t);
      var path = new window.Path2D(s.d);
      if (s.f) ctx.fill(path);
      if (s.w) { ctx.lineWidth = s.w; ctx.stroke(path); }
      ctx.restore();
    });
    return canvas.toDataURL('image/png');
  }

  /** Adresses des fichiers d'une couleur du site (color = identifiant de couleur). */
  function files(key, color) {
    var base = 'icons/theme/' + design(key).key + '-' + color;
    var isDefault = design(key).key === 'camera' && color === 'sobre';
    return {
      apple: base + '-180.png', i192: base + '-192.png', i512: base + '-512.png', maskable: base + '-maskable-512.png',
      manifest: isDefault ? 'manifest.webmanifest' : 'manifests/' + design(key).key + '-' + color + '.webmanifest',
    };
  }

  function link(selector, rel) {
    var node = document.querySelector(selector);
    if (!node) return null;
    if (node.getAttribute('rel') !== rel) node.setAttribute('rel', rel);
    return node;
  }
  var applied = null; // dernier choix posé dans la page
  /** Pose les icônes dans la page : { design, color, fg, custom } (voir MCTheme.iconFor). */
  function apply(icon) {
    var signature = [icon.design, icon.color, icon.fg, icon.custom].join('|');
    if (signature === applied) return;
    var start = applied === null && icon.design === 'camera' && icon.color === 'sobre' && !icon.custom;
    applied = signature;
    if (start) return; // l'icône d'origine : la page est déjà bonne
    var f = files(icon.design, icon.color);
    var apple = icon.custom ? dataUrl(icon.design, icon.fg, 180) : f.apple;
    var favicon = icon.custom ? dataUrl(icon.design, icon.fg, 64) : f.i192;
    var touch = link('link[rel="apple-touch-icon"]', 'apple-touch-icon');
    if (touch) touch.setAttribute('href', apple);
    var manifest = link('link[rel="manifest"]', 'manifest');
    if (manifest) manifest.setAttribute('href', f.manifest);
    // un seul favicon : les autres (SVG, 32 px…) montreraient encore l'ancien dessin
    var icons = document.querySelectorAll('link[rel="icon"]');
    for (var i = 1; i < icons.length; i += 1) icons[i].parentNode.removeChild(icons[i]);
    if (icons.length) { icons[0].removeAttribute('type'); icons[0].removeAttribute('sizes'); icons[0].setAttribute('href', favicon); }
  }

  window.MCIcon = { BG: BG, DESIGNS: DESIGNS, design: design, svg: svg, dataUrl: dataUrl, files: files, apply: apply };
})();
