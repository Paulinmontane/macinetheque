// ============================================================================
//  Mouvements (V7, mission 2) : ce qui sert à tous les gestes et à toutes les
//  transitions du site, écrit à la main (aucune bibliothèque) :
//   - des ressorts « façon iPhone » : la courbe est calculée une fois, puis le
//     navigateur la joue tout seul (Web Animations, sans passer par le script) ;
//   - la vitesse du doigt au moment où on le lève (pour lancer le ressort) ;
//   - « moins d'animations » (réglage du téléphone) et téléphones lents.
//  Règle d'or : on n'anime QUE transform et opacity. Le navigateur les joue
//  sans recalculer la page, donc à 60 images par seconde même si le site
//  travaille au même moment (chargement d'une fiche, d'images…).
//
//  Fluidité sur iPhone (après la V7, « animations saccadées ») : Safari confie
//  une animation à la carte graphique de l'iPhone (Core Animation) SEULEMENT
//  si sa courbe est une courbe de Bézier ordinaire. Une courbe « linear(…) »
//  (celle qu'on utilisait pour les ressorts) ou « steps() », une courbe qui
//  dépasse (rebond) sur plus de deux étapes, ou un autre effet du même élément
//  qui ne peut pas y aller : l'animation reste sur le processeur principal
//  (60 images/s au mieux sur l'écran 120 Hz, 30 en économie d'énergie, et des
//  à-coups dès que la page travaille). Règles lues dans le code de WebKit
//  (KeyframeEffect::canBeAccelerated, GraphicsLayerCA::addAnimation,
//  KeyframeEffectStack::allowsAcceleration). Donc ici :
//    - un ressort n'est plus une courbe linear() : play() l'écrit en une suite
//      d'étapes droites (une image clé tous les ~14 ms, exactement la même
//      courbe), ce que la carte graphique sait jouer seule ;
//    - le banc tests/fluidite/ vérifie ces règles sur toutes les animations.
// ============================================================================

const query = (text) => (window.matchMedia ? window.matchMedia(text) : { matches: false });
const reduceQuery = query('(prefers-reduced-motion: reduce)');
const standaloneQuery = query('(display-mode: standalone)');

/** Le téléphone demande moins d'animations (iPhone : Accessibilité > Mouvement > Réduire les animations). */
export const prefersReducedMotion = () => reduceQuery.matches;

/** Site ouvert depuis l'écran d'accueil (appli installée), sans la barre de Safari. */
export const isStandalone = () => standaloneQuery.matches || navigator.standalone === true;

/** iPhone ou iPad (un iPad récent se présente comme un Mac : on le reconnaît à son écran tactile). */
export const isIOS = () => /iP(hone|od|ad)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Écran tactile. */
export const isTouch = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;

/** Mise en page « téléphone » : barre d'onglets en bas (même seuil que css/style.css). */
export const isPhoneLayout = () => window.innerWidth < 860;

// ---------------------------------------------------------------------------
//  Téléphone lent : effets allégés (fondus courts au lieu des glissements)
// ---------------------------------------------------------------------------
// Forçage possible (tests, ou pour comparer) : localStorage « macinetheque:mouvement » = « complet » ou « leger ».
const FORCE_KEY = 'macinetheque:mouvement';
const AUTO_KEY = 'macinetheque:mouvement-auto';
let forced = (() => { try { return localStorage.getItem(FORCE_KEY); } catch { return null; } })();
// très peu de mémoire ou de processeurs : on allège d'emblée
const weakDevice = () => (navigator.deviceMemory > 0 && navigator.deviceMemory <= 2) || (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2);
let lite = (() => {
  if (forced === 'complet') return false;
  if (forced === 'leger') return true;
  try { if (sessionStorage.getItem(AUTO_KEY) === 'leger') return true; } catch { /* navigation privée */ }
  return weakDevice();
})();
let slowRuns = 0;
// Image « vraiment lente » : plus de 50 ms (moins de 20 images/s). Les images du processeur principal à
// 30 images/s (≈ 33 ms) sont normales en mode économie d'énergie de l'iPhone : ce n'est pas un téléphone lent.
const JANK_MS = 50;
const JANK_RUNS = 3; // animations ratées d'affilée avant de passer en effets allégés

/** Effets allégés : « moins d'animations » demandé par le téléphone, ou téléphone trop lent. */
export const liteMotion = () => lite || prefersReducedMotion();

/**
 * V8 (mission 8) : la feuille de style suit le même réglage que le script. La classe « is-lite » sur <html>
 * remplace les glissements écrits en CSS (panneaux, bulles, bandeaux…) par de simples fondus (css/gestures.css).
 * Avant, « Légères » ne changeait que les animations jouées par le script : un panneau glissait encore.
 */
const markLite = () => { globalThis.document?.documentElement?.classList.toggle('is-lite', liteMotion()); };
markLite();
reduceQuery.addEventListener?.('change', markLite);

/** Choix fait dans Réglages > Appli : « auto » (par défaut), « complet » ou « leger ». */
export const motionPreference = () => (forced === 'complet' || forced === 'leger' ? forced : 'auto');
export function setMotionPreference(value) {
  forced = value === 'complet' || value === 'leger' ? value : null;
  try {
    if (forced) localStorage.setItem(FORCE_KEY, forced); else localStorage.removeItem(FORCE_KEY);
    sessionStorage.removeItem(AUTO_KEY);
  } catch { /* navigation privée */ }
  lite = forced === 'leger' ? true : forced === 'complet' ? false : weakDevice();
  slowRuns = 0;
  markLite();
}

// Journal des dernières animations (images par seconde), lisible par les tests : window.MCMotion.log
const log = [];
window.MCMotion = { log, liteMotion, isStandalone };

/**
 * Compteur d'images : on le lance au début d'une animation, on l'arrête à la fin.
 *   const meter = frameMeter('glisser'); … ; meter.stop() → { fps, worst, slowShare, jankShare, frames }
 * Il compte les images du processeur principal (requestAnimationFrame) : utile pour les tests et pour
 * repérer un téléphone VRAIMENT trop lent. Mais ce n'est pas ce que l'on voit : les animations jouées par la
 * carte graphique restent fluides même quand ces images ralentissent (page en construction, mode économie
 * d'énergie de l'iPhone à 30 images/s). D'où une règle prudente : les 2 premières images (le travail qui a
 * lancé l'animation) ne comptent pas ; une image n'est « ratée » qu'au-delà de 50 ms ; et il faut plus de la
 * moitié d'images ratées sur 3 animations d'affilée, page visible, pour passer en effets allégés (sauf
 * forçage « complet »). Avant (V7) : un tiers d'images à plus de 34 ms deux fois → déclenché à tort.
 */
export function frameMeter(kind) {
  const times = [];
  let running = true;
  let raf = 0;
  const tick = (t) => { times.push(t); if (running) raf = requestAnimationFrame(tick); };
  raf = requestAnimationFrame(tick);
  return {
    stop() {
      if (!running) return null;
      running = false;
      cancelAnimationFrame(raf);
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      const total = gaps.reduce((a, b) => a + b, 0);
      const steady = gaps.slice(2); // sans les 2 premières images (dessin de la page, lancement)
      const stats = {
        kind,
        frames: gaps.length,
        fps: gaps.length ? Math.round((1000 * gaps.length) / total) : 0,
        worst: gaps.length ? Math.round(Math.max(...gaps)) : 0,
        slowShare: gaps.length ? gaps.filter((g) => g > 34).length / gaps.length : 0,
        jankShare: steady.length ? steady.filter((g) => g > JANK_MS).length / steady.length : 0,
      };
      log.push(stats);
      if (log.length > 60) log.shift();
      const visible = !globalThis.document || document.visibilityState === 'visible';
      if (steady.length >= 8 && visible && forced !== 'complet') {
        slowRuns = stats.jankShare > 0.5 ? slowRuns + 1 : 0;
        if (slowRuns >= JANK_RUNS && !lite) {
          lite = true;
          markLite();
          try { sessionStorage.setItem(AUTO_KEY, 'leger'); } catch { /* navigation privée */ }
        }
      }
      return stats;
    },
  };
}

// ---------------------------------------------------------------------------
//  Ressorts
// ---------------------------------------------------------------------------
const FALLBACK = 'cubic-bezier(0.32, 0.72, 0, 1)'; // courbe des transitions d'iOS (valeurs qu'on ne sait pas découper)
const springCache = new Map();

/**
 * Courbe d'un ressort, comme les animations d'iOS.
 *   response : durée « ressentie » du ressort, en secondes (0,3 vif … 0,5 doux) ;
 *   damping  : 1 = aucun rebond ; 0,85 = un très léger rebond à l'arrivée ;
 *   velocity : vitesse de départ, en « trajets par seconde » (doigt qui lance le mouvement) :
 *              vitesse du doigt (px/s) ÷ distance qui reste à parcourir (px).
 * Renvoie { easing, duration, points, fallbackDuration } pour play() (duration en ms) :
 *   points : la position du ressort (0 au départ, 1 à l'arrivée) à intervalles réguliers. play() en fait
 *            une animation en étapes droites, que la carte graphique de l'iPhone joue toute seule.
 *            (Avant : une courbe « linear(…) », que Safari laisse au processeur principal → saccades.)
 *   easing / fallbackDuration : courbe de Bézier de secours, si les valeurs ne se découpent pas.
 */
export function spring({ response = 0.42, damping = 1, velocity = 0 } = {}) {
  const v = Math.max(-20, Math.min(40, Number.isFinite(velocity) ? velocity : 0));
  const key = `${response}|${damping}|${v.toFixed(2)}`;
  if (springCache.has(key)) return springCache.get(key);
  const omega = (2 * Math.PI) / response; // pulsation propre
  const zeta = damping;
  const x0 = 1; // écart à l'arrivée (1 = tout le trajet reste à faire)
  const v0 = -v; // l'écart diminue quand on avance
  const gap = (t) => {
    if (zeta < 1) {
      const wd = omega * Math.sqrt(1 - zeta * zeta);
      return Math.exp(-zeta * omega * t) * (x0 * Math.cos(wd * t) + ((v0 + zeta * omega * x0) / wd) * Math.sin(wd * t));
    }
    return Math.exp(-omega * t) * (x0 + (v0 + omega * x0) * t); // amortissement critique
  };
  // durée : jusqu'à ce que l'écart reste sous 1/1000 du trajet
  const dt = 1 / 240;
  let end = 0;
  for (let t = 0; t < 2.5; t += dt) if (Math.abs(gap(t)) > 0.001) end = t;
  const duration = Math.max(0.12, end + dt);
  // une étape toutes les ~14 ms (entre 16 et 48 étapes) : à l'œil, exactement la courbe du ressort
  const steps = Math.min(48, Math.max(16, Math.round(duration * 72)));
  const points = [];
  for (let i = 0; i <= steps; i += 1) points.push(Number((1 - gap((i / steps) * duration)).toFixed(4)));
  points[0] = 0;
  points[steps] = 1;
  const result = { easing: FALLBACK, duration: Math.round(duration * 1000), points, fallbackDuration: Math.round(Math.min(duration, 0.55) * 1000) };
  springCache.set(key, result);
  return result;
}

// ---------------------------------------------------------------------------
//  Découpage d'une animation en étapes droites (pour les ressorts)
// ---------------------------------------------------------------------------
const NUMBER = /(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]*)/gi;

/** Valeur CSS → { skeleton, parts: [[nombre, unité]…] } ; « translate3d(12px,0,0) » → « translate3d(#,#,#) ». */
function tokens(value) {
  const text = String(value);
  const parts = [];
  const skeleton = text.replace(NUMBER, (_, n, unit) => { parts.push([Number(n), unit.toLowerCase()]); return '#'; });
  return { skeleton, parts };
}

/**
 * Valeur intermédiaire entre a et b (t de 0 à 1, peut dépasser 1 pour un rebond), ou null si les deux
 * valeurs n'ont pas la même forme (alors on ne découpe pas).
 */
function mix(a, b, t) {
  const A = tokens(a);
  const B = tokens(b);
  if (A.skeleton !== B.skeleton || A.parts.length !== B.parts.length) return null;
  let i = 0;
  let failed = false;
  const out = A.skeleton.replace(/#/g, () => {
    const [na, ua] = A.parts[i];
    const [nb, ub] = B.parts[i];
    i += 1;
    // un 0 sans unité va avec n'importe quelle unité (« translate3d(0,0,0) » ↔ « translate3d(120px,0,0) »)
    const unit = ua === ub ? ua : (na === 0 && !ua) ? ub : (nb === 0 && !ub) ? ua : null;
    if (unit === null) { failed = true; return '0'; }
    const n = na + (nb - na) * t;
    return `${Number(n.toFixed(4))}${unit}`;
  });
  return failed ? null : out;
}

/**
 * Deux images clés + les points d'un ressort → la même animation en étapes droites (linéaires entre elles).
 * Renvoie null si une valeur ne se découpe pas (play() garde alors la courbe de secours).
 */
export function sampleKeyframes(from, to, points) {
  const props = Object.keys(from).filter((key) => key !== 'offset' && key !== 'easing' && key !== 'composite');
  if (!props.length || props.some((key) => !(key in to))) return null;
  const last = points.length - 1;
  const frames = [];
  for (let i = 0; i <= last; i += 1) {
    const frame = { offset: i / last };
    for (const key of props) {
      const value = i === 0 ? String(from[key]) : i === last ? String(to[key]) : mix(from[key], to[key], points[i]);
      if (value === null) return null;
      frame[key] = value;
    }
    frames.push(frame);
  }
  return frames;
}

/** Courbes simples (fondus). */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

/**
 * Joue une animation et renvoie une promesse résolue à la fin (ou à l'annulation).
 * L'état final reste affiché (fill) : release() libère ensuite l'animation.
 * Avec un ressort (les options viennent de spring()), les deux images clés sont découpées en étapes droites
 * qui suivent la courbe du ressort : la carte graphique (iPhone compris) la joue sans le processeur principal.
 */
export function play(el, keyframes, { duration, easing = EASE_OUT, delay = 0, points = null, fallbackDuration = null } = {}) {
  if (!el?.animate) return Promise.resolve(null);
  let frames = keyframes;
  let curve = easing;
  let time = duration;
  if (points) {
    const sampled = keyframes.length === 2 ? sampleKeyframes(keyframes[0], keyframes[1], points) : null;
    if (sampled) { frames = sampled; curve = 'linear'; } else time = fallbackDuration ?? duration;
  }
  const animation = el.animate(frames, { duration: time, easing: curve, delay, fill: 'both' });
  return animation.finished.then(() => animation, () => animation);
}

/** Libère les animations d'un élément (après avoir posé, si besoin, les styles finaux). */
export function release(el) {
  if (!el?.getAnimations) return;
  for (const animation of el.getAnimations()) animation.cancel();
}

/**
 * V8 (mission 8) : retire une fenêtre (panneau, bandeau, bulle, écran plein…) une fois son animation de
 * départ VRAIMENT finie. Avant, chaque fenêtre avait sa propre minuterie, souvent plus courte que sa
 * transition (220 ms pour un panneau qui descend en 240 à 300 ms) : le panneau disparaissait d'un coup alors
 * qu'il en restait un quart à l'écran.
 *   node  : la fenêtre ; sa classe « is-visible » est retirée ici, ce qui lance ses transitions CSS
 * Renvoie une promesse tenue quand la fenêtre est partie. `max` : filet de sécurité (onglet caché…).
 */
export function vanish(node, { max = 700 } = {}) {
  if (!node) return Promise.resolve();
  node.classList.remove('is-visible');
  // getAnimations() applique d'abord les styles : les transitions lancées par la ligne du dessus y sont déjà.
  // Seulement les transitions (un spinner tourne sans fin) de la fenêtre et de son panneau : un détail à
  // l'intérieur peut avoir un départ retardé (étoiles une par une), on ne l'attend pas.
  const mine = (target) => target === node || target?.parentElement === node;
  const running = node.isConnected && node.getAnimations ? node.getAnimations({ subtree: true }).filter((a) => 'transitionProperty' in a && mine(a.effect?.target)) : [];
  const gone = () => { node.remove(); };
  if (!running.length) { gone(); return Promise.resolve(); }
  // La fenêtre pâlit tout entière : une fois à zéro, plus rien ne se voit. On n'attend pas son panneau, qui peut
  // bouger plus longtemps : invisible, elle bloquerait les boutons du dessous.
  const fade = running.filter((a) => a.effect.target === node && a.transitionProperty === 'opacity');
  return Promise.race([
    Promise.all((fade.length ? fade : running).map((a) => a.finished.catch(() => {}))),
    new Promise((ok) => { setTimeout(ok, max); }),
  ]).then(gone);
}

// ---------------------------------------------------------------------------
//  Blocs qui glissent au lieu de sauter (après la V7)
// ---------------------------------------------------------------------------
const GLIDE = 'mc-glide';
/**
 * Applique un changement de la page (`change`, synchrone) sans que rien ne saute :
 *  - `anchor` (l'élément que l'on vient de toucher, par exemple les étoiles) reste exactement à sa place
 *    à l'écran : si un bouton apparaît plus haut (la rangée passe sur deux lignes), la page défile d'autant,
 *    dans la même image (Safari avant la version 27 ne le fait pas tout seul) ;
 *  - les blocs de `blocks` que le changement déplace glissent de leur ancienne place à la nouvelle
 *    (technique « FLIP » : mesurer, changer, remesurer, repartir de l'ancienne place). Seul `transform`
 *    est animé, sur un ressort sans rebond découpé en étapes droites : Safari le confie à la carte graphique,
 *    et le bloc démarre en douceur au lieu de bondir dès la première image.
 * `blocks` ne doit jamais contenir un bloc ET son parent (les décalages s'additionneraient).
 * Renvoie ce que renvoie `change`.
 */
export function glide(blocks, change, { anchor = null, response = 0.36 } = {}) {
  const list = liteMotion() ? [] : [...blocks].filter((el) => el?.isConnected && el.animate);
  const root = document.documentElement;
  const keep = anchor?.isConnected ? anchor.getBoundingClientRect().top : null;
  const before = list.map((el) => el.getBoundingClientRect());
  if (keep != null) root.style.overflowAnchor = 'none'; // le navigateur ne corrige pas en plus de nous
  const result = change();
  if (keep != null) {
    const delta = anchor.isConnected ? anchor.getBoundingClientRect().top - keep : 0;
    if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
    // Page devenue plus courte alors qu'on était tout en bas : le navigateur a remonté la page et il ne reste
    // plus de place pour la remettre. On rajoute tout en bas la hauteur qui manque (une cale invisible, qui
    // part avec la page au prochain changement de page), puis on remet l'élément touché à sa place.
    const rest = anchor.isConnected ? anchor.getBoundingClientRect().top - keep : 0;
    if (rest >= 1) {
      const host = anchor.closest('#view') || document.body;
      let spacer = host.querySelector(':scope > .glide-spacer');
      if (!spacer) {
        spacer = document.createElement('div');
        spacer.className = 'glide-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        host.append(spacer);
      }
      spacer.style.height = `${(parseFloat(spacer.style.height) || 0) + rest}px`;
      window.scrollBy({ top: rest, behavior: 'instant' });
    }
    requestAnimationFrame(() => { root.style.overflowAnchor = ''; });
  }
  // un glissement encore en cours repart de là où le bloc se trouve à l'écran (mesuré ci-dessus)
  for (const el of list) for (const animation of el.getAnimations()) if (animation.id === GLIDE) animation.cancel();
  const height = window.innerHeight;
  const s = spring({ response, damping: 1 });
  list.forEach((el, i) => {
    if (!el.isConnected) return;
    const a = before[i];
    const b = el.getBoundingClientRect();
    if ((!a.width && !a.height) || (!b.width && !b.height)) return; // caché avant ou après : rien à faire glisser
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    if ((a.bottom < 0 && b.bottom < 0) || (a.top > height && b.top > height)) return; // hors de l'écran avant et après
    const from = { transform: `translate3d(${dx}px,${dy}px,0)` };
    const to = { transform: 'translate3d(0,0,0)' };
    const frames = sampleKeyframes(from, to, s.points);
    const animation = frames ? el.animate(frames, { duration: s.duration, easing: 'linear' }) : el.animate([from, to], { duration: s.fallbackDuration, easing: s.easing });
    animation.id = GLIDE;
  });
  return result;
}

// ---------------------------------------------------------------------------
//  Vitesse du doigt
// ---------------------------------------------------------------------------
/** Retient les positions des 100 dernières millisecondes ; velocity() → { x, y } en px/ms. */
export function tracker() {
  const points = [];
  return {
    add(x, y, t = performance.now()) {
      points.push({ x, y, t });
      while (points.length > 2 && t - points[0].t > 100) points.shift();
    },
    velocity(now = performance.now()) {
      const recent = points.filter((p) => now - p.t <= 100);
      if (recent.length < 2) return { x: 0, y: 0 };
      const a = recent[0];
      const b = recent[recent.length - 1];
      const dt = Math.max(8, b.t - a.t);
      return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
    },
  };
}

/** Résistance élastique au-delà d'une limite (comme le bord d'une liste sur l'iPhone). */
export function rubber(distance, limit) {
  if (distance <= limit) return distance;
  const extra = distance - limit;
  return limit + extra / (1 + extra / (limit * 0.9));
}
