// ============================================================================
//  Rien ne saute (V8, mission 8) : après un appui sur N'IMPORTE QUEL bouton, les
//  blocs que la page déplace glissent jusqu'à leur nouvelle place, et ce qui
//  apparaît arrive en fondu. Un seul mécanisme pour tout le site (« Plus
//  d'actions », « Pourquoi ? », une saison qu'on déplie, une ligne retirée, une
//  feuille qui grandit…) : les pages n'ont rien à faire, les futures non plus.
//
//  Comment : à l'appui, on relève la place des blocs visibles (un petit arbre :
//  bloc, sa place, ses enfants). Quand la page change, juste avant que l'image
//  s'affiche, on relève les nouvelles places et on compare :
//   - bloc déplacé         → il part de son ancienne place (technique « FLIP ») ;
//   - bloc redessiné       → reconnu par son type et son texte, traité pareil ;
//   - bloc ajouté          → fondu d'apparition ;
//   - « Chargement… » remplacé par le contenu → fondu aussi ;
//   - contenu remplacé par un AUTRE contenu (filtre, sous-onglet) → rien :
//     il change d'un coup, comme sur l'iPhone, sans passer par du vide.
//  Chaque bloc n'est comparé qu'à son parent : quand un panneau descend, ses
//  boutons descendent avec lui et ne sont pas animés une deuxième fois.
//
//  Fluidité : la propriété `translate` (et pas `transform`, déjà prise par les
//  boutons qui s'enfoncent et les panneaux), un ressort découpé en étapes
//  droites, l'opacité : tout est joué par la carte graphique, iPhone compris.
//  « Animations légères » ou « Réduire les animations » : rien n'est animé.
//  Pour exclure un élément (et ce qu'il contient) : attribut data-sans-glisse.
// ============================================================================
import { liteMotion, spring, sampleKeyframes, EASE_OUT } from './motion.js';

const MOVE = 'mc-glide-auto'; // nom des glissements de ce fichier
const FADE = 'mc-fondu-auto';
const PANELS = '.modal__panel, .fullsheet__box, .visit__foot, .added-bar'; // (visit__foot : boutons du bas de la visite de départ ; added-bar : bandeau « Annuler » qui change de texte)
const ROOTS = `#view, ${PANELS}`;
const LEAF = /^(svg|p|h[1-6]|button|label|select|input|textarea|img|canvas|summary|span|strong|em|small|br|time|i|b|video|iframe)$/;
const PRESSED = /^(button|a|summary|label)$/; // ce qui s'enfonce sous le doigt
const LIVE_MS = 4000; // après un appui, on suit la page pendant ce temps (réponse de la base, d'une source…)
const MARGIN = 320; // px au-dessus et au-dessous de l'écran : blocs relevés aussi (ils peuvent y entrer)
const MAX = 420; // blocs relevés au plus (page très longue)
const MIN = 4; // px : en dessous, l'œil ne voit pas de saut (et un bouton relâché reprend sa taille)

let scenes = new Map(); // racine (page, panneau) → { tree, y }
let until = 0;
let timer = 0;
let frame = 0;
let stale = false; // la page a défilé depuis le relevé : à refaire avant de comparer
let calm = 0;

// ---------------------------------------------------------------------------
//  Relevé des places
// ---------------------------------------------------------------------------
/** Décalage en cours d'un bloc qui glisse déjà (sa vraie place est ailleurs que là où on le voit). */
function offsetOf(el, gliding) {
  if (!gliding.has(el)) return [0, 0];
  const [x = 0, y = 0] = getComputedStyle(el).translate.split(' ').map((v) => parseFloat(v) || 0);
  return [x, y];
}

/** Arbre des blocs d'un élément. ax, ay : décalages en cours de ses parents (retirés des mesures). */
function read(el, ax, ay, ctx) {
  const kids = [];
  let beyond = 0;
  for (const child of el.children) {
    if (ctx.count > MAX) break;
    if (child.dataset?.sansGlisse !== undefined || child.classList.contains('glide-spacer')) continue;
    const r = child.getBoundingClientRect();
    if (!r.width && !r.height) continue; // caché
    ctx.count += 1;
    const [ox, oy] = offsetOf(child, ctx.gliding);
    const node = { el: child, x: r.left - ax - ox, y: r.top - ay - oy, w: r.width, h: r.height, ox, oy, kids: null };
    kids.push(node);
    const near = r.bottom > -MARGIN && r.top < ctx.height + MARGIN;
    if (!near) { if (r.top > ctx.height) beyond += 1; if (beyond > 8) break; continue; } // (la suite est encore plus loin)
    if (!LEAF.test(child.localName)) node.kids = read(child, ax + ox, ay + oy, ctx);
  }
  return kids;
}

function survey(root) {
  const gliding = new Set();
  for (const a of root.getAnimations({ subtree: true })) if (a.id === MOVE && a.playState === 'running') gliding.add(a.effect.target);
  const ctx = { count: 0, height: window.innerHeight, gliding };
  // la page elle-même peut être en train de glisser (changement de page) ou d'être tirée : ses blocs sont
  // comparés entre eux, son propre mouvement ne compte donc pas. Un panneau : sa place dans la fenêtre.
  const box = root.getBoundingClientRect();
  const panel = root.id !== 'view';
  const [, oy] = panel ? offsetOf(root, gliding) : [0, 0];
  return { panel, x: box.left, y: box.top - oy, top: panel ? root.offsetTop : 0, oy, scroll: window.scrollY, kids: read(root, 0, oy, ctx) };
}

// ---------------------------------------------------------------------------
//  Comparaison
// ---------------------------------------------------------------------------
const classOf = (el) => `${el.localName}.${String(el.className?.baseVal ?? el.className ?? '').split(/\s+/).filter((c) => c && !/^(is-|added-)/.test(c)).join('.')}`;
/** Texte d'un bloc, sans celui de ses affiches (le titre écrit à leur place tant que l'image n'est pas là). */
function textOf(el) {
  let text = el.getAttribute('aria-label') || el.textContent || '';
  if (!LEAF.test(el.localName)) for (const poster of el.querySelectorAll('.poster')) text = text.replace(poster.textContent, '');
  return text.trim().slice(0, 48);
}
const keyOf = (el) => `${classOf(el)}|${textOf(el)}`;
const isLoader = (el) => el.matches?.('.skeleton, .spinner, [class*="skeleton"]') || !!el.querySelector?.('.skeleton, .spinner, [class*="skeleton"]');

/**
 * Associe d'anciens blocs (partis) à de nouveaux (redessinés), de la façon la plus sûre à la moins sûre :
 *  0. même type et même texte ; 1. seul de son type des deux côtés (« la grille », « la note ») ;
 *  2. même type au même rang : une carte remplacée par une autre à la même place.
 */
function match(before, after, gone, fresh, pairs) {
  const group = (list, label) => { const m = new Map(); for (const n of list) { const k = label(n.el); if (!m.has(k)) m.set(k, []); m.get(k).push(n); } return m; };
  const pair = (old, node, sure) => { pairs.push([old, node, sure]); gone.splice(gone.indexOf(old), 1); fresh.splice(fresh.indexOf(node), 1); };
  const olds = group(gone, keyOf);
  for (const [k, list] of group(fresh, keyOf)) { const old = olds.get(k) || []; for (let i = 0; i < Math.min(old.length, list.length); i += 1) pair(old[i], list[i], 0); }
  if (!gone.length || !fresh.length) return;
  const types = group(before, classOf);
  for (const [k, list] of group(after, classOf)) if (list.length === 1 && types.get(k)?.length === 1 && fresh.includes(list[0]) && gone.includes(types.get(k)[0])) pair(types.get(k)[0], list[0], 1);
  for (const node of [...fresh]) { const old = before[after.indexOf(node)]; if (old && gone.includes(old) && classOf(old.el) === classOf(node.el)) pair(old, node, 2); }
}
/** Les blocs redessinés sont-ils toujours dans le même ordre ? (sinon : un tri) */
const sameOrder = (pairs, before) => { let last = -1; return pairs.every(([old]) => { const at = before.indexOf(old); const ok = at > last; last = at; return ok; }); };

/** Où en était le glissement d'un bloc que la page vient de redessiner ? (le nouveau reprend de là) */
function leftOf(node) {
  if (!node.glide) return [node.ox, node.oy];
  const { x, y, at, s } = node.glide;
  const step = Math.min(1, (performance.now() - at) / s.duration) * (s.points.length - 1);
  const i = Math.min(s.points.length - 2, Math.floor(step));
  const done = s.points[i] + (s.points[i + 1] - s.points[i]) * (step - i);
  return [x * (1 - done), y * (1 - done)];
}

/** Compare deux relevés ; (dx, dy) = déplacement du parent, que ses enfants suivent sans rien faire. */
function compare(before, after, dx, dy, plan) {
  if (!before || !after) return;
  const olds = new Map(before.map((n) => [n.el, n]));
  const pairs = [];
  const fresh = [];
  for (const node of after) {
    const old = olds.get(node.el);
    if (old) { pairs.push([old, node, 0]); olds.delete(node.el); } else fresh.push(node);
  }
  const gone = [...olds.values()];
  const kept = pairs.length;
  const loader = gone.length > 0 && gone.every((n) => isLoader(n.el));
  const total = fresh.length;
  if (gone.length && !loader) match(before, after, gone, fresh, pairs);
  // liste redessinée et presque entièrement différente (filtre), ou dans un autre ordre (tri) : elle change
  // d'un coup, sans cartes qui se croisent
  const again = pairs.slice(kept).sort((a, b) => after.indexOf(a[1]) - after.indexOf(b[1]));
  const others = fresh.length + again.filter(([, , sure]) => sure === 2).length;
  const swapped = total > 3 && (others > total / 2 || !sameOrder(again, before));
  pairs.forEach(([old, node], i) => {
    const mx = old.x - node.x;
    const my = old.y - node.y;
    if (old.el === node.el) { node.glide = old.glide; plan.move(node, mx - dx, my - dy); }
    else if (!swapped) { const [ox, oy] = leftOf(old); plan.move(node, mx - dx + ox, my - dy + oy); }
    compare(old.kids, node.kids, mx, my, plan);
  });
  // ajouté sans rien remplacer, ou à la place d'un « Chargement… », ou nouvelle carte d'une liste : fondu
  const types = new Set(again.map(([, node]) => classOf(node.el)));
  for (const node of fresh) if (!gone.length || loader || (!swapped && types.has(classOf(node.el)))) plan.show(node);
}

function settle() {
  frame = 0;
  if (!scenes.size) return;
  if (liteMotion() || performance.now() > until) { stop(); return; }
  const height = window.innerHeight;
  const s = spring({ response: 0.36, damping: 1 });
  // fenêtre ouverte par cet appui : relevée dès son arrivée (son contenu vient parfois après, elle grandira en douceur)
  for (const root of document.querySelectorAll(PANELS)) if (!scenes.has(root)) scenes.set(root, survey(root));
  for (const [root, old] of [...scenes]) {
    if (!root.isConnected) { scenes.delete(root); continue; }
    const now = survey(root);
    scenes.set(root, now);
    if (stale && !now.panel) continue; // (page défilée entre-temps : l'ancien relevé ne vaut plus rien ; une fenêtre, elle, n'a pas bougé)
    // autres animations en cours sur ces blocs (swipe, retrait d'une carte, glide() d'une fiche) : on n'y touche pas
    const busy = new Set();
    for (const a of root.getAnimations({ subtree: true })) {
      const el = a.effect?.target;
      if (!el || a.id === MOVE || a.id === FADE || a.effect.getComputedTiming().iterations === Infinity) continue;
      // une couleur ou une opacité qui change ne gêne pas ; ni un bouton qui se relève après le toucher (il doit suivre les autres)
      if (a.transitionProperty && (!/transform|translate|scale|height|width|margin/.test(a.transitionProperty) || (a.transitionProperty === 'transform' && PRESSED.test(el.localName)))) continue;
      busy.add(el);
    }
    const plan = {
      move(node, x, y) {
        const { el, ox, oy } = node;
        const sx = x + ox; // point de départ : là où on le voyait
        const sy = y + oy;
        if (Math.abs(x) < MIN && Math.abs(y) < MIN) return; // rien de nouveau (un glissement en cours continue)
        if (busy.has(el)) return;
        if (Math.abs(sx) > window.innerWidth || Math.abs(sy) > height * 1.2) return; // trop loin : il change de place d'un coup
        const top = node.y + sy;
        if ((node.y > height && top > height) || (node.y + node.h < 0 && top + node.h < 0)) return; // jamais visible
        slide(el, sx, sy, s);
        node.glide = { x: sx, y: sy, at: performance.now(), s };
      },
      show({ el, y, h }) {
        if (y > height || y + h < 0 || busy.has(el) || el.getAnimations().length) return; // (a déjà sa propre apparition)
        const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT });
        fade.id = FADE;
      },
    };
    if (now.panel) {
      // la feuille grandit ou rétrécit par le haut : elle monte ou descend en douceur, son contenu avec elle
      const up = old.top - now.top;
      if (Math.abs(up) >= MIN && Math.abs(up) < height) slide(root, 0, up + now.oy, s);
      compare(old.kids, now.kids, old.x - now.x, old.y - now.y, plan);
    } else {
      // page raccourcie alors qu'on était en bas : le navigateur la remonte d'un coup → elle glisse aussi
      const jumped = Math.abs(now.scroll - old.scroll) >= MIN && !document.querySelector('.view.is-lifted');
      compare(old.kids, now.kids, jumped ? 0 : old.x - now.x, jumped ? 0 : old.y - now.y, plan);
    }
  }
  stale = false;
}

function slide(el, x, y, s) {
  for (const a of el.getAnimations()) if (a.id === MOVE) a.cancel();
  const frames = sampleKeyframes({ translate: `${x}px ${y}px` }, { translate: '0px 0px' }, s.points);
  el.animate(frames, { duration: s.duration, easing: 'linear' }).id = MOVE;
}

// ---------------------------------------------------------------------------
//  Mise en route
// ---------------------------------------------------------------------------
/** La page a raccourci alors qu'on était en bas : c'est le navigateur qui la remonte, pas le doigt. */
function shortened() {
  const page = [...scenes.values()].find((scene) => !scene.panel);
  const end = document.documentElement.scrollHeight - window.innerHeight;
  return !!page && page.scroll > end + 1 && Math.abs(window.scrollY - end) <= 2;
}
/** Un changement qui peut déplacer des blocs ? (pas une image qui finit de charger, ni un bouton qui s'allume dans une barre) */
function matters(record) {
  if (record.target === document.body && record.type === 'childList') return [...record.addedNodes].some((n) => n.querySelector?.(PANELS)); // une fenêtre s'ouvre
  const el = record.target.nodeType === 1 ? record.target : record.target.parentElement;
  if (!el || (record.type === 'attributes' && record.attributeName === 'class' && el.closest('.poster, .star, .btn'))) return false;
  return !!el.closest(ROOTS) && !el.closest('.ghost');
}
const observer = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
  keepPlace();
  if (scenes.size && !frame && records.some(matters)) frame = requestAnimationFrame(settle);
}) : null;

// Chrome (Android, ordinateur) : quand la page se redessine et que le bouton touché, qui avait le focus, en fait
// partie, le navigateur mesure la page pendant qu'elle est vide et la remonte tout en haut. On la remet aussitôt à
// sa place, avant que l'image s'affiche. (Safari ne donne pas le focus aux boutons touchés : rien à faire.)
let touched = null; // bouton touché qui a le focus
let place = 0; // dernière position de défilement connue
let address = '';
function keepPlace() {
  if (!touched || touched.isConnected) return;
  touched = null;
  if (location.hash === address && place - window.scrollY >= MIN) window.scrollTo(0, place);
}

function stop() {
  clearTimeout(timer);
  cancelAnimationFrame(frame);
  frame = 0;
  scenes = new Map();
  touched = null;
  observer.disconnect();
}

/** Relève la page (et la fenêtre ouverte par-dessus), puis suit ses changements pendant quelques secondes. */
function begin() {
  if (frame) { cancelAnimationFrame(frame); settle(); } // (changement du bouton d'avant, pas encore affiché)
  const focus = document.activeElement;
  touched = focus?.closest?.('#view') && focus.id !== 'view' ? focus : null;
  place = window.scrollY;
  address = location.hash;
  if (liteMotion()) { if (touched) watch(); return; } // effets allégés : seulement la place dans la page
  const roots = [...document.querySelectorAll(ROOTS)].filter((el) => !el.closest('.ghost'));
  const scene = new Map();
  for (const root of [...roots.filter((el) => el.id === 'view'), ...roots.filter((el) => el.id !== 'view').slice(-2)]) scene.set(root, survey(root));
  scenes = scene;
  stale = false;
  until = performance.now() + LIVE_MS;
  watch();
}

function watch() {
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'aria-expanded'] });
  clearTimeout(timer);
  timer = setTimeout(stop, LIVE_MS + 100);
}

let started = false;
export function startFluide() {
  if (started || !observer || !Element.prototype.animate) return;
  started = true;
  // AVANT que les boutons réagissent (phase de capture) : la page est encore comme on la voit
  document.addEventListener('click', begin, true);
  document.addEventListener('change', begin, true);
  document.addEventListener('pointerdown', () => { if (!frame) stop(); }, { capture: true, passive: true }); // (un doigt qui glisse déplace lui-même les blocs)
  window.addEventListener('scroll', () => {
    if (!scenes.size && !touched) return;
    place = window.scrollY;
    if (!scenes.size || shortened()) return;
    stale = true;
    clearTimeout(calm);
    calm = setTimeout(() => { if (scenes.size && !frame) settle(); }, 90);
  }, { passive: true });
  // changement de page : js/ui/transitions.js s'en occupe (on ne compare jamais deux pages entre elles) …
  // (un « hashchange » sans adresse = la page se redessine sur place : là, on continue à suivre)
  window.addEventListener('hashchange', (event) => { if (event.newURL) stop(); });
  // … puis on suit la page affichée : son contenu arrive parfois après elle
  window.addEventListener('mc:page', (event) => { if (!event.detail?.redraw) { const here = location.hash; setTimeout(() => { if (location.hash === here && !scenes.size) begin(); }, 60); } });
}
