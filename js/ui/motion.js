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

/** Effets allégés : « moins d'animations » demandé par le téléphone, ou téléphone trop lent. */
export const liteMotion = () => lite || prefersReducedMotion();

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
}

// Journal des dernières animations (images par seconde), lisible par les tests : window.MCMotion.log
const log = [];
window.MCMotion = { log, liteMotion, isStandalone };

/**
 * Compteur d'images : on le lance au début d'une animation, on l'arrête à la fin.
 *   const meter = frameMeter('glisser'); … ; meter.stop() → { fps, worst, slowShare, frames }
 * Si plus d'un tiers des images ont été trop lentes (moins de 30 par seconde) deux fois de suite,
 * le reste de la visite passe en effets allégés (sauf forçage « complet »).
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
      const stats = {
        kind,
        frames: gaps.length,
        fps: gaps.length ? Math.round((1000 * gaps.length) / total) : 0,
        worst: gaps.length ? Math.round(Math.max(...gaps)) : 0,
        slowShare: gaps.length ? gaps.filter((g) => g > 34).length / gaps.length : 0,
      };
      log.push(stats);
      if (log.length > 60) log.shift();
      if (stats.frames >= 8 && forced !== 'complet') {
        slowRuns = stats.slowShare > 1 / 3 ? slowRuns + 1 : 0;
        if (slowRuns >= 2 && !lite) {
          lite = true;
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
const linearSupported = (() => { try { return CSS.supports('animation-timing-function', 'linear(0, 0.5, 1)'); } catch { return false; } })();
const FALLBACK = 'cubic-bezier(0.32, 0.72, 0, 1)'; // courbe des transitions d'iOS (navigateurs plus anciens)
const springCache = new Map();

/**
 * Courbe d'un ressort, comme les animations d'iOS.
 *   response : durée « ressentie » du ressort, en secondes (0,3 vif … 0,5 doux) ;
 *   damping  : 1 = aucun rebond ; 0,85 = un très léger rebond à l'arrivée ;
 *   velocity : vitesse de départ, en « trajets par seconde » (doigt qui lance le mouvement) :
 *              vitesse du doigt (px/s) ÷ distance qui reste à parcourir (px).
 * Renvoie { easing, duration } pour Web Animations (duration en ms).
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
  let result;
  if (!linearSupported) result = { easing: FALLBACK, duration: Math.round(Math.min(duration, 0.55) * 1000) };
  else {
    const steps = Math.min(64, Math.max(24, Math.round(duration * 72)));
    const points = [];
    for (let i = 0; i <= steps; i += 1) points.push(Number((1 - gap((i / steps) * duration)).toFixed(4)));
    points[0] = 0;
    points[steps] = 1;
    result = { easing: `linear(${points.join(', ')})`, duration: Math.round(duration * 1000) };
  }
  springCache.set(key, result);
  return result;
}

/** Courbes simples (fondus). */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

/**
 * Joue une animation et renvoie une promesse résolue à la fin (ou à l'annulation).
 * L'état final reste affiché (fill) : `done()` le fige en style « en dur » puis libère l'animation.
 */
export function play(el, keyframes, { duration, easing = EASE_OUT, delay = 0 } = {}) {
  if (!el?.animate) return Promise.resolve(null);
  const animation = el.animate(keyframes, { duration, easing, delay, fill: 'both' });
  return animation.finished.then(() => animation, () => animation);
}

/** Libère les animations d'un élément (après avoir posé, si besoin, les styles finaux). */
export function release(el) {
  if (!el?.getAnimations) return;
  for (const animation of el.getAnimations()) animation.cancel();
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
