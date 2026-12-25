// ============================================================================
//  Transitions entre les pages et gestes de navigation (V7, mission 2).
//   - Ouvrir une page « au-dessus » (fiche, catégorie de réglages, liste…) :
//     elle arrive de la droite, la page d'avant recule un peu dans l'ombre,
//     comme sur l'iPhone. Revenir : elle repart vers la droite.
//   - Toucher une affiche : l'affiche « s'agrandit » jusqu'à la fiche ; au
//     retour, elle retourne se ranger à sa place (si sa carte est à l'écran).
//   - Changer d'onglet : fondu très court (aucun glissement, comme sur iOS).
//   - Appli installée sur l'iPhone : glisser depuis le bord gauche revient en
//     arrière ; la page d'avant apparaît dessous et suit le doigt.
//   - Fiche : tout en haut, la tirer vers le bas la referme.
//  Dans Safari (pas installé), le geste retour natif de Safari a sa propre
//  animation : on n'en rajoute pas (hasUAVisualTransition).
//  Seuls transform et opacity sont animés ; « moins d'animations » → fondus.
//
//  Fonctionnement : juste avant de dessiner la nouvelle page, la page affichée
//  est déplacée telle quelle dans un « calque » fixe (beforeRoute) ; la nouvelle
//  page se dessine à sa place, puis les deux bougent ensemble (afterRoute).
//  Après une ouverture, le calque de la page d'avant est gardé de côté (caché) :
//  c'est lui qu'on voit dessous pendant un geste retour.
// ============================================================================
import { h, did } from '../utils.js';
import { spring, play, release, tracker, rubber, frameMeter, liteMotion, isStandalone, isIOS, isPhoneLayout, isTouch, EASE_OUT, EASE_IN } from './motion.js';

let view = null; // la zone <main id="view"> où les pages se dessinent
let tabOf = () => null; // onglet (barre du bas) d'une adresse, fourni par app.js
let shownHash = null; // page affichée (pour savoir d'où l'on part)
let pending = null; // transition préparée par beforeRoute, jouée par afterRoute
let running = null; // transition en cours : { settle } pour la terminer d'un coup
let tap = null; // dernière affiche touchée : { hash, box, at }
let lastPop = null; // dernier retour / avance de l'historique : { ua, at }
let interactive = null; // geste terminé (bord gauche, fiche tirée) qui attend l'affichage de la page d'avant
const under = new Map(); // numéro d'entrée d'historique → calque de la page « en dessous » (gardé caché)
const MAX_UNDER = 4;

const root = document.documentElement;
const clean = (hash) => { const raw = (hash || '#/').split('?')[0]; try { return decodeURIComponent(raw); } catch { return raw; } };
const isFiche = (hash) => /^#\/oeuvre\//.test(clean(hash));

// Pages « racine » : un onglet de la barre du bas ou un de ses sous-onglets (Pour toi, Stats, Moi)
const ROOTS = new Set(['', 'collection', 'pour-toi', 'explorer', 'amis-ont-aime', 'a-voir', 'prochainement', 'amis', 'stats', 'recaps', 'reglages', 'profil', 'aide', 'recherche']);
/** Profondeur d'une page : 0 = onglet, 1 = page ouverte par-dessus, 2 = fiche d'une œuvre ou d'une personne. */
export function levelOf(hash) {
  const parts = clean(hash).replace(/^#\/?/, '').split('/').filter(Boolean);
  const page = parts[0] || '';
  if (page === 'oeuvre' || page === 'personne' || (page === 'profil' && parts[2] === 'oeuvre')) return 2;
  if (page === 'recherche') return 0;
  return ROOTS.has(page) && parts.length <= 1 ? 0 : 1;
}

// ---------------------------------------------------------------------------
//  Numéro de chaque entrée de l'historique : savoir si l'on avance ou si l'on recule
// ---------------------------------------------------------------------------
const IDX_KEY = 'macinetheque:nav-max';
const FIRST_KEY = 'macinetheque:nav-premier';
const readNumber = (key) => { try { return Number(sessionStorage.getItem(key)) || 0; } catch { return 0; } };
let maxIdx = readNumber(IDX_KEY);
let firstIdx = readNumber(FIRST_KEY);
let currentIdx = null;

function trackIndex() {
  const state = history.state;
  let idx = state && typeof state.mcIdx === 'number' ? state.mcIdx : null;
  let direction = 'none';
  if (idx === null) {
    maxIdx += 1;
    idx = maxIdx;
    try { sessionStorage.setItem(IDX_KEY, String(maxIdx)); } catch { /* navigation privée */ }
    try { history.replaceState({ ...(state && typeof state === 'object' ? state : {}), mcIdx: idx }, ''); } catch { /* rien */ }
    if (currentIdx !== null) direction = 'forward';
  } else if (currentIdx !== null) direction = idx < currentIdx ? 'back' : idx > currentIdx ? 'forward' : 'none';
  if (!firstIdx) { firstIdx = idx; try { sessionStorage.setItem(FIRST_KEY, String(idx)); } catch { /* rien */ } }
  currentIdx = idx;
  return { idx, direction };
}
/** Une page d'avant existe dans l'appli (sinon « retour » quitterait le site). */
export const canGoBack = () => currentIdx !== null && currentIdx > firstIdx;
/** Numéro de l'entrée d'historique affichée (les panneaux s'en servent pour leurs propres entrées). */
export const historyIndex = () => (currentIdx === null ? trackIndex().idx : currentIdx);

// ---------------------------------------------------------------------------
//  Calques
// ---------------------------------------------------------------------------
/** Déplace la page affichée (telle quelle, au pixel près) dans un calque fixe, et vide la zone des pages. */
function capture() {
  const rect = view.getBoundingClientRect();
  const page = h('div', { class: `${view.className.replace(/\bis-[\w-]+/g, '')} ghost__page` });
  page.style.cssText = `top:${Math.round(rect.top)}px;left:${Math.round(rect.left)}px;width:${Math.round(rect.width)}px`;
  page.append(...view.childNodes);
  for (const node of page.querySelectorAll('[id]')) node.removeAttribute('id'); // (jamais deux fois le même identifiant)
  const layer = h('div', { class: 'ghost', 'aria-hidden': 'true', inert: true }, page);
  document.body.append(layer);
  return layer;
}
const blankLayer = () => { const layer = h('div', { class: 'ghost ghost--blank', 'aria-hidden': 'true', inert: true }); document.body.append(layer); return layer; };
const makeDim = (z, opacity = 0) => { const dim = h('div', { class: 'page-dim', 'aria-hidden': 'true' }); dim.style.zIndex = z; dim.style.opacity = opacity; document.body.append(dim); return dim; };

// Page d'un calque rangé : gardée HORS du document tant qu'aucun doigt ne s'approche (sinon le document
// contiendrait deux fois certains éléments : recherches dans la page, lecteurs d'écran, tests). Elle revient
// dans son calque, invisible, dès qu'un doigt touche le bord gauche ou une fiche tout en haut (« is-warm »).
const stowed = new WeakMap(); // calque rangé → sa page
function stow(layer) {
  const page = layer?.firstChild;
  if (!page || !layer.classList.contains('is-parked')) return;
  stowed.set(layer, page);
  page.remove();
}
function unstow(layer) {
  const page = layer && stowed.get(layer);
  if (!page) return;
  stowed.delete(layer);
  if (!layer.firstChild) layer.append(page);
}
/** Prépare (invisible) la page d'avant, avant même que le doigt bouge. */
function warmLayer(layer) { if (layer) { unstow(layer); layer.classList.add('is-warm'); } }
/** Geste abandonné avant de commencer : la page d'avant ressort du document. */
function coolLayer(layer) { if (layer) { layer.classList.remove('is-warm'); stow(layer); } }

/** Range un calque (caché) : la page qu'on retrouvera en revenant de l'entrée `idx`. */
function park(idx, layer) {
  if (!layer?.isConnected) return;
  for (const node of [layer, layer.firstChild]) { if (node) { release(node); node.style.transform = ''; node.style.opacity = ''; } }
  layer.classList.remove('ghost--above', 'is-warm');
  layer.classList.add('is-parked');
  layer.style.zIndex = '';
  for (const node of layer.querySelectorAll('[data-mc-hidden]')) { node.style.visibility = ''; delete node.dataset.mcHidden; }
  const old = under.get(idx);
  if (old && old !== layer) old.remove();
  under.set(idx, layer);
  for (const key of [...under.keys()]) {
    if (key > idx || key <= idx - MAX_UNDER) { under.get(key)?.remove(); under.delete(key); }
  }
  stow(layer);
}
/** Oublie les calques des pages au-dessus de `idx` (on est revenu en arrière, ou parti ailleurs). */
function forgetAbove(idx, { including = false } = {}) {
  for (const key of [...under.keys()]) {
    if (key > idx || (including && key === idx)) { under.get(key)?.remove(); under.delete(key); }
  }
}
/** Tout oublier (changement de taille d'écran, déconnexion…). */
export function forgetLayers() { for (const layer of under.values()) layer.remove(); under.clear(); }

const hide = (node) => { if (node) { node.style.visibility = 'hidden'; node.dataset.mcHidden = '1'; } };
const unhide = (node) => { if (node) { node.style.visibility = ''; delete node.dataset.mcHidden; } };

/** Soulève la zone des pages au-dessus des calques (fond opaque, ombre) le temps d'une animation. */
let fillWatch = null; // surveille la hauteur de la page soulevée (contenu arrivé pendant l'animation)
function lift(extra = '') {
  // sous une page courte, son fond est prolongé jusqu'en bas de l'écran, et pas plus loin : le document ne
  // s'allonge jamais pendant l'animation (sinon on pourrait y défiler, et la page sauterait à la fin).
  // Si la page grandit entre-temps (contenu chargé), le fond prolongé raccourcit d'autant.
  const room = window.innerHeight - view.getBoundingClientRect().bottom; // place libre sous la page, à l'écran
  const height0 = view.offsetHeight;
  const fill = () => view.style.setProperty('--mc-fill', `${Math.max(0, Math.floor(room - (view.offsetHeight - height0)))}px`);
  fill();
  fillWatch?.disconnect();
  fillWatch = null;
  if (room > 0 && typeof ResizeObserver === 'function') { fillWatch = new ResizeObserver(fill); fillWatch.observe(view); }
  view.classList.add('is-lifted', ...extra.split(' ').filter(Boolean));
}
function unlift() {
  release(view);
  fillWatch?.disconnect();
  fillWatch = null;
  view.style.removeProperty('--mc-fill');
  view.classList.remove('is-lifted', 'is-morphing', 'is-edge', 'is-pulled');
  view.style.transform = '';
  view.style.opacity = '';
  view.style.transformOrigin = '';
}

// ---------------------------------------------------------------------------
//  Avant / après le dessin d'une page (appelés par route() dans app.js)
// ---------------------------------------------------------------------------
/**
 * Prépare la transition vers `nextHash` : décide laquelle jouer et met la page actuelle de côté.
 * redraw : la même page se redessine (actualisation) → rien à faire.
 */
export function beforeRoute(nextHash, { redraw = false } = {}) {
  const from = shownHash;
  if (redraw && from === nextHash) return null;
  settle(); // une transition encore en cours se termine d'un coup
  const { idx, direction } = trackIndex();
  shownHash = nextHash;
  root.classList.toggle('page-fiche', isFiche(nextHash));
  if (!from || clean(from) === clean(nextHash)) {
    if (direction === 'back') forgetAbove(idx);
    return null; // premier affichage, ou mêmes filtres / même page
  }
  if (interactive) { // fin d'un geste : la page d'avant est déjà en place (dessous), sans autre animation
    const plan = { kind: 'interactive', gesture: interactive, idx };
    interactive = null;
    pending = plan;
    return plan;
  }
  const uaAnimated = lastPop?.ua && performance.now() - lastPop.at < 400; // Safari a déjà animé son geste retour
  const kind = uaAnimated ? 'none' : choose(from, nextHash, direction);
  if (direction === 'back') forgetAbove(idx);
  else if (kind !== 'push' && kind !== 'morph') forgetAbove(idx, { including: true });
  if (kind === 'none' || !view) return null;
  const fresh = tap && performance.now() - tap.at < 1500 && clean(tap.hash) === clean(nextHash) ? tap : null;
  tap = null;
  if (kind === 'morph' && !fresh) window.MCMotion.why = 'affiche touchée inconnue';
  const plan = { kind: kind === 'morph' && !fresh ? (isPhoneLayout() ? 'push' : 'fade') : kind, from, to: nextHash, idx, tap: fresh, ghost: capture() };
  pending = plan;
  // page pas encore chargée (rare : elle est préchargée) : on n'attend pas plus de 0,4 s pour l'animer
  plan.watchdog = setTimeout(() => { if (pending === plan) { pending = null; plan.ghost.remove(); } }, 400);
  return plan;
}

/** Quelle transition entre deux pages ? (« moins d'animations » ou téléphone lent : un simple fondu) */
function choose(from, to, direction) {
  const fromLevel = levelOf(from);
  const toLevel = levelOf(to);
  const phone = isPhoneLayout();
  if (liteMotion()) return 'fade';
  if (direction === 'back') {
    if (fromLevel > toLevel || (fromLevel === toLevel && fromLevel > 0)) return isFiche(from) ? 'morph-back' : (phone ? 'pop' : 'fade');
    return 'fade';
  }
  if (toLevel > fromLevel || (toLevel === fromLevel && toLevel > 0)) return isFiche(to) ? 'morph' : (phone ? 'push' : 'fade');
  if (toLevel < fromLevel && tabOf(from) === tabOf(to)) return phone ? 'pop' : 'fade'; // onglet touché à nouveau : retour à son début
  return 'fade';
}

/** Joue la transition préparée, une fois la nouvelle page dessinée (et son défilement en place). */
export function afterRoute(plan) {
  if (!plan || plan !== pending) return;
  pending = null;
  clearTimeout(plan.watchdog);
  if (plan.kind === 'interactive') { finishGesture(plan); return; }
  const run = { push: runPush, pop: runPop, fade: runFade, morph: runMorph, 'morph-back': runMorphBack }[plan.kind] || runFade;
  run(plan);
}

/** Termine tout de suite la transition en cours (nouvelle navigation pendant l'animation). */
function settle() {
  if (pending) {
    clearTimeout(pending.watchdog);
    // page redirigée avant d'être dessinée (#/ami/… → #/profil/…) : l'ancienne page revient à sa place,
    // pour que la transition suivante parte bien d'elle
    if (view && !view.firstChild && pending.ghost?.firstChild) view.append(...pending.ghost.firstChild.childNodes);
    pending.ghost?.remove();
    pending = null;
  }
  const current = running;
  running = null;
  current?.settle();
}

/** Lance des animations et range tout à la fin (ou tout de suite si une autre navigation arrive). */
function animate(kind, animations, cleanup) {
  const meter = frameMeter(kind);
  let cleaned = false;
  const finish = () => {
    if (cleaned) return;
    cleaned = true;
    meter.stop();
    if (running === entry) running = null;
    cleanup();
  };
  const entry = { settle: finish };
  running = entry;
  Promise.all(animations).then(finish, finish);
  return entry;
}

// ---------------------------------------------------------------------------
//  Les transitions
// ---------------------------------------------------------------------------
const SLIDE = () => spring({ response: 0.42, damping: 1 });

/** Ouvrir par-dessus : la nouvelle page arrive de la droite, l'ancienne recule de 30 % dans l'ombre. */
function runPush(plan) {
  const W = window.innerWidth;
  const layer = plan.ghost;
  layer.style.zIndex = 10;
  const dim = makeDim(11);
  lift('is-edge');
  const s = SLIDE();
  animate('ouvrir', [
    play(view, [{ transform: `translate3d(${W}px,0,0)` }, { transform: 'translate3d(0,0,0)' }], s),
    play(layer.firstChild, [{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${Math.round(-0.3 * W)}px,0,0)` }], s),
    play(dim, [{ opacity: 0 }, { opacity: 1 }], s),
  ], () => { dim.remove(); unlift(); park(plan.idx, layer); });
}

/** Revenir : la page quittée repart vers la droite, celle d'avant revient de l'ombre. */
function runPop(plan) {
  if (!isPhoneLayout()) { runFade(plan); return; }
  const W = window.innerWidth;
  const layer = plan.ghost;
  layer.classList.add('ghost--above');
  layer.style.zIndex = 14;
  const dim = makeDim(13, 1);
  lift();
  const s = spring({ response: 0.38, damping: 1 });
  animate('revenir', [
    play(layer, [{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${W}px,0,0)` }], s),
    play(view, [{ transform: `translate3d(${Math.round(-0.3 * W)}px,0,0)` }, { transform: 'translate3d(0,0,0)' }], s),
    play(dim, [{ opacity: 1 }, { opacity: 0 }], s),
  ], () => { layer.remove(); dim.remove(); unlift(); });
}

/** Changer d'onglet : l'ancienne page s'efface (très court) sur la nouvelle, déjà en place. */
function runFade(plan) {
  const layer = plan.ghost;
  layer.classList.add('ghost--above');
  layer.style.zIndex = 14;
  animate('fondu', [play(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: liteMotion() ? 120 : 170, easing: EASE_OUT })], () => layer.remove());
}

/**
 * Affiche « volante » : une copie de l'image, posée au-dessus de tout le temps du trajet.
 * Ses coins passent de `radius` (départ) à `endRadius` (arrivée). Après la V7 : plus d'animation de
 * border-radius (jamais confiée à la carte graphique : elle redessinait l'image à chaque image sur le
 * processeur principal). À la place, deux copies superposées : dessous la plus arrondie, toujours visible ;
 * dessus la moins arrondie, qui apparaît ou s'efface en fondu (corners()), joué par la carte graphique.
 */
function flyer(rect, src, radius, endRadius = radius) {
  const copy = () => h('img', { src, alt: '', decoding: 'sync' });
  const clip = h('div', { class: 'flyer__clip' }, copy());
  const node = h('div', { class: 'flyer', 'aria-hidden': 'true' }, clip);
  node.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  clip.style.borderRadius = `${Math.max(radius, endRadius)}px`;
  if (Math.abs(radius - endRadius) >= 0.5) {
    const top = h('div', { class: 'flyer__clip flyer__clip--top' }, copy());
    top.style.borderRadius = `${Math.min(radius, endRadius)}px`;
    node.append(top);
    const from = radius < endRadius ? 1 : 0; // départ moins arrondi : la copie du dessus est visible au départ
    node.corners = { top, from, to: 1 - from };
  }
  document.body.append(node);
  return node;
}
/** Fondu des coins de l'affiche volante (voir flyer), au rythme du trajet `timing`. */
function corners(fly, timing) {
  const c = fly.corners;
  return c ? play(c.top, [{ opacity: c.from }, { opacity: c.to }], timing) : Promise.resolve(null);
}
const radiusOf = (node) => parseFloat(getComputedStyle(node).borderTopLeftRadius) || 12;
const loadedImg = (box) => { const img = box?.querySelector('img'); return img && img.complete && img.naturalWidth > 0 ? img : null; };
const onScreen = (rect, margin = 0) => rect.width > 8 && rect.bottom > margin && rect.top < window.innerHeight - margin && rect.right > 0 && rect.left < window.innerWidth;

/** Toucher une affiche : elle s'agrandit jusqu'à la place de l'affiche de la fiche ; la fiche apparaît autour. */
function runMorph(plan) {
  const box = plan.tap?.box;
  const target = view.querySelector('.item__poster .poster');
  const img = loadedImg(box);
  const from = box?.isConnected ? box.getBoundingClientRect() : null;
  const to = target?.getBoundingClientRect();
  if (!img || !from || !to || !onScreen(from) || !onScreen(to) || to.width < 40) {
    // (pour les tests : pourquoi l'affiche ne s'est pas agrandie)
    window.MCMotion.why = !img ? 'image pas chargée' : !from ? 'affiche de départ absente' : !to ? 'affiche de la fiche absente' : 'hors de l’écran';
    (isPhoneLayout() ? runPush : runFade)(plan);
    return;
  }
  const layer = plan.ghost;
  layer.style.zIndex = 10;
  const scale = from.width / to.width;
  const fly = flyer(to, img.currentSrc || img.src, radiusOf(box) / scale, radiusOf(target));
  hide(box);
  lift('is-morphing');
  const s = spring({ response: 0.5, damping: 0.86 });
  animate('agrandir', [
    play(fly, [{ transform: `translate3d(${from.left - to.left}px,${from.top - to.top}px,0) scale(${scale})` }, { transform: 'translate3d(0,0,0) scale(1)' }], s),
    corners(fly, s),
    play(view, [{ opacity: 0, transform: 'translate3d(0,18px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 300, delay: 40, easing: EASE_OUT }),
    play(layer, [{ opacity: 1 }, { opacity: 0.55 }], { duration: 300, easing: EASE_OUT }),
  ], () => { fly.remove(); unlift(); park(plan.idx, layer); });
}

/** Cherche, dans la page affichée, l'affiche de la carte qui mène à `hash`. */
function cardPosterFor(container, hash) {
  const wanted = clean(hash);
  for (const link of container.querySelectorAll('a[href^="#/oeuvre/"]')) {
    if (clean(link.getAttribute('href')) !== wanted) continue;
    const box = link.querySelector('.poster') || link.closest('.reco, .card, article, li')?.querySelector('.poster');
    if (box && onScreen(box.getBoundingClientRect(), 70)) return box;
  }
  return null;
}

/** Revenir d'une fiche : son affiche retourne se ranger dans sa carte (si la carte est à l'écran). */
function runMorphBack(plan) {
  const layer = plan.ghost;
  const poster = layer.querySelector('.item__poster .poster');
  const card = cardPosterFor(view, plan.from);
  const img = loadedImg(poster) || loadedImg(card);
  const from = poster?.getBoundingClientRect();
  const to = card?.getBoundingClientRect();
  if (!img || !from || !to || !onScreen(from)) {
    window.MCMotion.why = !img ? 'image pas chargée' : !from ? 'affiche de la fiche absente' : !to ? 'carte pas à l’écran' : 'hors de l’écran';
    (isPhoneLayout() ? runPop : runFade)(plan);
    return;
  }
  const scale = to.width / from.width;
  const fly = flyer(from, img.currentSrc || img.src, radiusOf(poster), radiusOf(card) / scale);
  hide(poster);
  hide(card);
  layer.classList.add('ghost--above');
  layer.style.zIndex = 14;
  const s = spring({ response: 0.44, damping: 0.9 });
  animate('ranger', [
    play(fly, [{ transform: 'translate3d(0,0,0) scale(1)' }, { transform: `translate3d(${to.left - from.left}px,${to.top - from.top}px,0) scale(${scale})` }], s),
    corners(fly, s),
    play(layer, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: EASE_OUT }),
  ], () => { unhide(card); fly.remove(); layer.remove(); });
}

/** Fin d'un geste : la page d'avant vient d'être redessinée exactement là où son calque était affiché. */
function finishGesture(plan) {
  const { gesture } = plan;
  unlift();
  gesture.layer?.remove();
  gesture.dim?.remove();
  gesture.fly?.remove();
  under.delete(plan.idx + 1);
  forgetAbove(plan.idx);
}

// ---------------------------------------------------------------------------
//  Affiche touchée : point de départ de l'agrandissement, et fiche préchargée
// ---------------------------------------------------------------------------
function posterOf(link) {
  return link.querySelector('.poster') || link.closest('.reco, .card, .lrow, .activity, .friendwork, article, li')?.querySelector('.poster') || null;
}
function onTap(event) {
  const link = event.target.closest?.('a[href^="#/oeuvre/"]');
  if (!link || event.defaultPrevented) return;
  const box = posterOf(link);
  tap = box ? { hash: link.getAttribute('href'), box, at: performance.now() } : null;
}
let warm = null; // dernière fiche préchargée (une à la fois)
let pressed = null; // doigt posé sur une affiche : { key, source, id, x, y, timer }
/** Précharge la fiche (et le code de la page fiche) : la page s'ouvrira déjà remplie. */
function warmUp(target) {
  if (!target || warm === target.key) return;
  warm = target.key;
  import('../catalog.js').then((m) => m.warmItem?.(target.source, target.id)).catch(() => {});
  import('../views/item.js').catch(() => {});
}
function onPress(event) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  const link = event.target.closest?.('a[href^="#/oeuvre/"]');
  if (!link) return;
  const match = /^#\/oeuvre\/([^/?]+)\/([^/?]+)/.exec(link.getAttribute('href'));
  if (!match) return;
  let id = match[2];
  try { id = decodeURIComponent(id); } catch { /* tel quel */ }
  clearTimeout(pressed?.timer);
  const target = { key: match[0], source: match[1], id, x: event.clientX, y: event.clientY };
  // le doigt qui ne fait que passer (défilement) ne charge rien : on attend qu'il se pose vraiment
  target.timer = setTimeout(() => { if (pressed === target) { pressed = null; warmUp(target); } }, event.pointerType === 'mouse' ? 0 : 70);
  pressed = target;
}
function onPressMove(event) {
  if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 8) { clearTimeout(pressed.timer); pressed = null; }
}
function onPressEnd(event) {
  if (!pressed) return;
  const target = pressed;
  pressed = null;
  clearTimeout(target.timer);
  if (event.type === 'pointerup') warmUp(target); // doigt levé sur place : c'est un vrai toucher, la page arrive
}

// ---------------------------------------------------------------------------
//  Geste retour : glisser depuis le bord gauche (appli installée sur l'iPhone)
// ---------------------------------------------------------------------------
const EDGE = 24; // px : zone du bord où le geste commence
let edge = null;
let frame = 0;
const schedule = (paint) => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); };
const forcedEdge = () => { try { return localStorage.getItem('macinetheque:geste-retour') === 'toujours'; } catch { return false; } };

function edgeAllowed() {
  return isTouch() && isPhoneLayout() && ((isStandalone() && isIOS()) || forcedEdge())
    && levelOf(shownHash) >= 1 && canGoBack() && !running && !pending && !interactive
    && !document.querySelector('.modal, .ctx, .story, .fullsheet, .visit, .nexplain, .confirm.is-visible');
}

function onEdgeDown(event) {
  if (event.pointerType !== 'touch' || !event.isPrimary || edge || event.clientX > EDGE) return;
  if (!edgeAllowed() || event.target.closest?.('.topbar, .nav--bottom, input, textarea, select, [data-no-swipe]')) return;
  const layer = under.get(currentIdx) || null;
  warmLayer(layer); // la page d'avant se prépare (invisible) avant même que le doigt bouge
  edge = { id: event.pointerId, x0: event.clientX, y0: event.clientY, x: 0, active: false, moves: tracker(), layer };
  edge.moves.add(event.clientX, event.clientY);
}

function onEdgeMove(event) {
  if (!edge || event.pointerId !== edge.id) return;
  const dx = event.clientX - edge.x0;
  const dy = event.clientY - edge.y0;
  edge.moves.add(event.clientX, event.clientY);
  if (!edge.active) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { cancelEdgeEarly(); return; }
    if (dx < 8) return;
    startEdge(event);
  }
  edge.x = Math.max(0, dx - 8);
  schedule(paintEdge);
}

function cancelEdgeEarly() {
  coolLayer(edge?.layer);
  edge = null;
}

function startEdge(event) {
  edge.active = true;
  try { event.target.setPointerCapture?.(event.pointerId); } catch { /* rien */ }
  const layer = edge.layer || blankLayer();
  unstow(layer);
  layer.classList.remove('is-parked', 'is-warm');
  layer.style.zIndex = 10;
  edge.layer = layer;
  edge.dim = makeDim(11, 1);
  lift('is-edge');
  edge.W = window.innerWidth;
  edge.meter = frameMeter('geste-retour');
}

function paintEdge() {
  if (!edge?.active) return;
  const { x, W, layer, dim } = edge;
  const p = Math.min(1, x / W);
  view.style.transform = `translate3d(${x}px,0,0)`;
  if (layer.firstChild) layer.firstChild.style.transform = `translate3d(${Math.round(-0.3 * W * (1 - p))}px,0,0)`;
  dim.style.opacity = String(1 - p);
}

function onEdgeUp(event) {
  if (!edge || event.pointerId !== edge.id) return;
  const g = edge;
  edge = null;
  if (!g.active) { coolLayer(g.layer); return; }
  cancelAnimationFrame(frame);
  frame = 0;
  paintEdgeFor(g);
  const v = event.type === 'pointercancel' ? 0 : g.moves.velocity().x; // px/ms
  const commit = event.type !== 'pointercancel' && ((g.x > g.W * 0.35 && v > -0.15) || v > 0.45);
  const remaining = commit ? g.W - g.x : g.x;
  const s = spring({ response: 0.36, damping: 1, velocity: remaining > 1 ? (Math.abs(v) * 1000) / remaining : 0 });
  const startPage = Math.round(-0.3 * g.W * (1 - g.x / g.W));
  const anims = [
    play(view, [{ transform: `translate3d(${g.x}px,0,0)` }, { transform: `translate3d(${commit ? g.W : 0}px,0,0)` }], s),
    play(g.dim, [{ opacity: 1 - g.x / g.W }, { opacity: commit ? 0 : 1 }], s),
    ...(g.layer.firstChild ? [play(g.layer.firstChild, [{ transform: `translate3d(${startPage}px,0,0)` }, { transform: `translate3d(${commit ? 0 : Math.round(-0.3 * g.W)}px,0,0)` }], s)] : []),
  ];
  view.style.transform = '';
  Promise.all(anims).then(() => {
    g.meter.stop();
    if (commit) goBackAfterGesture({ layer: g.layer, dim: g.dim });
    else {
      unlift();
      g.dim.remove();
      if (under.get(currentIdx) === g.layer) park(currentIdx, g.layer); else g.layer.remove();
    }
  });
}
function paintEdgeFor(g) { const keep = edge; edge = g; paintEdge(); edge = keep; }

/** Le geste est validé : la page quittée est sortie de l'écran, la page d'avant est en place dessous. */
function goBackAfterGesture(gesture) {
  interactive = gesture;
  view.style.opacity = '0'; // (en attendant que la page d'avant soit redessinée à sa place, au même endroit)
  history.back();
  // sécurité : si l'historique ne bouge pas (rare), on remet la page telle qu'elle était
  setTimeout(() => {
    if (interactive !== gesture) return;
    interactive = null;
    unlift();
    gesture.dim?.remove();
    gesture.fly?.remove();
    if (under.get(currentIdx) === gesture.layer) park(currentIdx, gesture.layer); else gesture.layer?.remove();
  }, 900);
}

// ---------------------------------------------------------------------------
//  Fiche : tirer vers le bas (tout en haut de la page) pour la refermer
// ---------------------------------------------------------------------------
const PULL_IGNORE = 'input, textarea, select, [contenteditable="true"], .modal, .ctx, .story, .visit, .stars--input, .chart, [data-no-pull], .reco-row__scroll';
let pull = null;

function onPullStart(event) {
  if (pull || !isFiche(shownHash) || event.touches.length !== 1 || window.scrollY > 0 || running || pending || interactive) return;
  if (event.target.closest?.(PULL_IGNORE) || !event.target.closest?.('#view')) return;
  const t = event.touches[0];
  pull = { x0: t.clientX, y0: t.clientY, d: 0, active: false, moves: tracker() };
  pull.moves.add(t.clientX, t.clientY);
  const layer = under.get(currentIdx);
  warmLayer(layer);
  pull.layer = layer || null;
}

function onPullMove(event) {
  if (!pull) return;
  const t = event.touches[0];
  const dx = t.clientX - pull.x0;
  const dy = t.clientY - pull.y0;
  pull.moves.add(t.clientX, t.clientY);
  if (!pull.active) {
    // doigt qui descend tout en haut de la fiche : pas de rebond de Safari pendant qu'on décide
    if (dy >= 2 && Math.abs(dx) < dy && event.cancelable) event.preventDefault();
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
    if (dy <= 0 || Math.abs(dx) > dy || window.scrollY > 0) { coolLayer(pull.layer); pull = null; return; }
    startPull();
  }
  if (event.cancelable) event.preventDefault(); // pas de rebond de Safari pendant le geste
  pull.d = Math.max(0, dy - 6);
  schedule(paintPull);
}

function startPull() {
  pull.active = true;
  const layer = pull.layer || blankLayer();
  unstow(layer);
  layer.classList.remove('is-parked', 'is-warm');
  layer.style.zIndex = 10;
  pull.layer = layer;
  pull.dim = makeDim(11, 1);
  pull.H = window.innerHeight;
  const top = view.getBoundingClientRect().top;
  view.style.transformOrigin = `50% ${Math.round(pull.H * 0.42 - top)}px`;
  lift('is-pulled');
  pull.meter = frameMeter('tirer-fiche');
}

const pullShape = (d, H) => {
  const y = rubber(d, H * 0.3) * 0.62;
  return { y, scale: 1 - Math.min(0.14, d / (H * 2.6)), dim: Math.max(0.15, 1 - d / (H * 0.55)) };
};
function paintPull() {
  if (!pull?.active) return;
  const { y, scale, dim } = pullShape(pull.d, pull.H);
  view.style.transform = `translate3d(0,${y}px,0) scale(${scale})`;
  pull.dim.style.opacity = String(dim);
}

function onPullEnd(event) {
  if (!pull) return;
  const g = pull;
  pull = null;
  if (!g.active) { coolLayer(g.layer); return; }
  cancelAnimationFrame(frame);
  frame = 0;
  const v = event.type === 'touchcancel' ? 0 : g.moves.velocity().y;
  const commit = event.type !== 'touchcancel' && (g.d > 110 || (v > 0.5 && g.d > 24));
  if (commit) did('fiche-tiree');
  const shape = pullShape(g.d, g.H);
  const current = `translate3d(0,${shape.y}px,0) scale(${shape.scale})`;
  if (!commit) {
    const s = spring({ response: 0.34, damping: 0.92 });
    Promise.all([
      play(view, [{ transform: current }, { transform: 'translate3d(0,0,0) scale(1)' }], s),
      play(g.dim, [{ opacity: shape.dim }, { opacity: 1 }], s),
    ]).then(() => {
      g.meter.stop();
      unlift();
      g.dim.remove();
      if (under.get(currentIdx) === g.layer) park(currentIdx, g.layer); else g.layer.remove();
    });
    view.style.transform = '';
    return;
  }
  // validé : l'affiche retourne dans sa carte (page d'en dessous) si on la voit ; sinon la fiche descend et s'efface
  const poster = view.querySelector('.item__poster .poster');
  const card = g.layer.firstChild ? cardPosterFor(g.layer, shownHash) : null;
  const img = loadedImg(poster) || loadedImg(card);
  const anims = [play(g.dim, [{ opacity: shape.dim }, { opacity: 0 }], { duration: 260, easing: EASE_OUT })];
  let fly = null;
  if (img && card && poster && onScreen(poster.getBoundingClientRect())) {
    const from = poster.getBoundingClientRect(); // (déjà réduite par le geste)
    const to = card.getBoundingClientRect();
    const scale = to.width / from.width;
    fly = flyer(from, img.currentSrc || img.src, radiusOf(poster) * shape.scale, radiusOf(card) / scale);
    hide(poster);
    hide(card);
    const s = spring({ response: 0.42, damping: 0.9 });
    anims.push(
      play(fly, [{ transform: 'translate3d(0,0,0) scale(1)' }, { transform: `translate3d(${to.left - from.left}px,${to.top - from.top}px,0) scale(${scale})` }], s),
      corners(fly, s),
      play(view, [{ transform: current, opacity: 1 }, { transform: current, opacity: 0 }], { duration: 200, easing: EASE_OUT }),
    );
  } else {
    anims.push(play(view, [{ transform: current, opacity: 1 }, { transform: `translate3d(0,${g.H * 0.6}px,0) scale(${shape.scale})`, opacity: 0 }], { duration: 260, easing: EASE_IN }));
  }
  view.style.transform = '';
  Promise.all(anims).then(() => {
    g.meter.stop();
    unhide(card);
    const gesture = { layer: g.layer, dim: g.dim, fly };
    if (canGoBack()) goBackAfterGesture(gesture);
    else { interactive = gesture; view.style.opacity = '0'; location.hash = '#/'; } // fiche ouverte par un lien : on va à l'accueil
  });
}

// ---------------------------------------------------------------------------
//  Mise en route
// ---------------------------------------------------------------------------
let started = false;
/**
 * À appeler à chaque nouvelle zone de pages (après la connexion).
 * shown : page déjà affichée quand ce fichier arrive (il est chargé juste après le premier affichage) :
 * elle devient le point de départ de la prochaine transition.
 */
export function initTransitions(options) {
  view = options.view;
  tabOf = options.tabOf || tabOf;
  shownHash = null;
  pending = null;
  running = null;
  interactive = null;
  forgetLayers();
  if (options.shown) {
    trackIndex(); // numéro de l'entrée d'historique affichée (savoir ensuite si l'on avance ou recule)
    shownHash = options.shown;
    root.classList.toggle('page-fiche', isFiche(shownHash));
  }
  root.classList.toggle('is-standalone', isStandalone());
  root.classList.toggle('is-ios', isIOS());
  if (started) return;
  started = true;
  window.addEventListener('popstate', (event) => { lastPop = { ua: event.hasUAVisualTransition === true, at: performance.now() }; });
  document.addEventListener('click', onTap, true);
  document.addEventListener('pointerdown', onPress, { passive: true, capture: true });
  document.addEventListener('pointermove', onPressMove, { passive: true, capture: true });
  document.addEventListener('pointerup', onPressEnd, { passive: true, capture: true });
  document.addEventListener('pointercancel', onPressEnd, { passive: true, capture: true });
  window.addEventListener('scroll', () => { if (pressed) { clearTimeout(pressed.timer); pressed = null; } }, { passive: true });
  // geste retour (bord gauche)
  document.addEventListener('pointerdown', onEdgeDown, { passive: true });
  document.addEventListener('pointermove', onEdgeMove, { passive: true });
  document.addEventListener('pointerup', onEdgeUp, { passive: true });
  document.addEventListener('pointercancel', onEdgeUp, { passive: true });
  // fiche tirée vers le bas
  if (isTouch()) {
    document.addEventListener('touchstart', onPullStart, { passive: true });
    document.addEventListener('touchmove', onPullMove, { passive: false });
    document.addEventListener('touchend', onPullEnd, { passive: true });
    document.addEventListener('touchcancel', onPullEnd, { passive: true });
  }
  // écran tourné ou redimensionné : les pages mises de côté n'ont plus la bonne largeur
  let width = window.innerWidth;
  window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - width) > 40) { width = window.innerWidth; forgetLayers(); } });
}

/** La fiche possède le geste « tirer vers le bas » : le « tirer pour actualiser » doit l'ignorer. */
export const pullBelongsToPage = () => isFiche(shownHash);
