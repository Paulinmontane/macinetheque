// ============================================================================
//  Sonde de fluidité (injectée dans la page par tests/fluidite/mesure.mjs).
//  Elle ne change rien au site : elle observe.
//   1. Chaque animation qui démarre (Web Animations, animations et transitions CSS) est
//      relevée, puis jugée avec les RÈGLES DE SAFARI SUR IPHONE (WebKit + Core Animation,
//      lues dans le code source de WebKit : KeyframeEffect::canBeAccelerated,
//      GraphicsLayerCA::addAnimation, KeyframeEffectStack::allowsAcceleration) :
//        « carte graphique » = l'iPhone la joue tout seul, à pleine vitesse, même si la page travaille ;
//        « processeur principal » = elle avance seulement quand la page a fini son travail
//          (60 images/s au mieux sur l'écran 120 Hz, 30 en mode économie d'énergie, à-coups sinon).
//   2. Les images du « processeur principal » (requestAnimationFrame) : écarts, pire image.
//   3. Les longues tâches (> 50 ms, Chromium seulement).
//  Utilisation : window.__fluid.start('nom') … window.__fluid.stop() → rapport.
// ============================================================================
(() => {
  const ACCEL = new Set(['transform', 'opacity', 'filter', 'backdropFilter', 'webkitBackdropFilter', 'translate', 'scale', 'rotate']);
  const NOT_PROPS = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const KEYWORDS = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

  /** Courbe → { kind: 'cubic' | 'linear-points' | 'steps' | 'linear', y1, y2 } */
  function curve(text = 'linear') {
    const t = String(text).trim();
    if (t === 'linear') return { kind: 'linear' };
    if (/^linear\(/.test(t)) return { kind: 'linear-points' };
    if (/^steps\(|^step-/.test(t)) return { kind: 'steps' };
    if (KEYWORDS[t]) return { kind: 'cubic', y1: KEYWORDS[t][1], y2: KEYWORDS[t][3] };
    const m = /^cubic-bezier\(([^)]*)\)/.exec(t);
    if (m) { const v = m[1].split(',').map(Number); return { kind: 'cubic', y1: v[1], y2: v[3] }; }
    return { kind: 'autre', text: t };
  }
  const outOfRange = (c) => c.kind === 'cubic' && (c.y1 < 0 || c.y1 > 1 || c.y2 < 0 || c.y2 > 1);

  /** Décrit un élément en quelques mots (classe utile). */
  function describe(el) {
    if (!el) return '?';
    const cls = (el.className?.baseVal ?? el.className ?? '').toString().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls ? `.${cls}` : ''}`;
  }

  /** Jugement d'UNE animation avec les règles de Safari (iPhone), sans tenir compte des autres. */
  function judge(anim) {
    const effect = anim.effect;
    if (!effect?.getKeyframes) return { gpu: false, why: 'pas d’effet' };
    let frames = [];
    try { frames = effect.getKeyframes(); } catch { /* rien */ }
    const timing = effect.getTiming ? effect.getTiming() : {};
    const props = new Set();
    if (anim.transitionProperty) props.add(anim.transitionProperty.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
    for (const k of frames) for (const key of Object.keys(k)) if (!NOT_PROPS.has(key)) props.add(key);
    const list = [...props];
    const accel = list.filter((p) => ACCEL.has(p));
    const others = list.filter((p) => !ACCEL.has(p));
    const base = { props: list, easing: timing.easing || 'linear', keyframes: frames.length, duration: Math.round(Number(timing.duration) || 0) };
    // images clés implicites (animation CSS sans 0 % ou 100 % : le navigateur les fabrique, « composite: replace »)
    base.implicit = anim.constructor?.name === 'CSSAnimation' ? [...new Set(frames.filter((k) => k.composite === 'replace').flatMap((k) => Object.keys(k).filter((key) => !NOT_PROPS.has(key) && ACCEL.has(key))))] : [];
    // simple changement de couleur (survol, bouton actif) : pas un mouvement, on le range à part
    if (!accel.length && list.length && list.every((p) => /color$/i.test(p) || p === 'fill' || p === 'stroke')) return { ...base, gpu: false, accelProps: false, color: true, why: 'changement de couleur (pas un mouvement)' };
    if (!accel.length) return { ...base, gpu: false, accelProps: false, why: `propriété que la carte graphique ne sait pas animer (${list.join(', ') || '?'})` };
    const target = effect.target;
    if (target instanceof SVGElement && !(target instanceof SVGSVGElement && !(target.parentNode instanceof SVGElement))) {
      return { ...base, gpu: false, accelProps: true, why: 'élément intérieur d’un dessin SVG (pas de calque à lui)' };
    }
    const effectCurve = curve(timing.easing);
    const frameCurves = frames.map((k) => curve(k.easing || 'linear'));
    if (effectCurve.kind === 'linear-points' || frameCurves.some((c) => c.kind === 'linear-points')) return { ...base, gpu: false, accelProps: true, why: 'courbe « linear() » (ressort calculé) : Safari ne la confie pas à la carte graphique' };
    if (effectCurve.kind === 'steps' || frameCurves.some((c) => c.kind === 'steps')) return { ...base, gpu: false, accelProps: true, why: 'courbe en escalier steps()' };
    if (outOfRange(effectCurve) && (frames.length !== 2 || frameCurves[0]?.kind !== 'linear')) return { ...base, gpu: false, accelProps: true, why: 'courbe qui dépasse (rebond cubic-bezier) sur plus de 2 étapes' };
    if (anim.playbackRate !== 1) return { ...base, gpu: false, accelProps: true, why: 'vitesse de lecture modifiée' };
    if (/reverse/.test(timing.direction || '')) return { ...base, gpu: false, accelProps: true, why: 'jouée à l’envers' };
    if (effect.composite && effect.composite !== 'replace') return { ...base, gpu: false, accelProps: true, why: 'composition « add »' };
    return { ...base, gpu: true, accelProps: true, partial: others.length ? others : null, why: others.length ? `carte graphique pour ${accel.join(', ')} ; processeur principal pour ${others.join(', ')}` : 'carte graphique' };
  }

  const seen = new WeakSet();
  let session = null;
  let raf = 0;

  /** Relève les nouvelles animations (appelé à chaque image et sur les événements d'animation). */
  function collect() {
    if (!session) return;
    let all = [];
    try { all = document.getAnimations(); } catch { return; }
    for (const anim of all) {
      if (seen.has(anim)) continue;
      seen.add(anim);
      const target = anim.effect?.target;
      const kind = anim.constructor?.name === 'CSSTransition' ? 'transition CSS' : anim.constructor?.name === 'CSSAnimation' ? 'animation CSS' : 'Web Animations';
      const verdict = judge(anim);
      session.anims.push({ at: Math.round(performance.now() - session.t0), kind, name: anim.animationName || anim.transitionProperty || '', target: describe(target), el: target, ...verdict });
    }
  }
  for (const type of ['animationstart', 'transitionrun', 'transitionstart']) document.addEventListener(type, collect, true);

  const tick = (t) => { if (!session) return; session.frames.push(t); collect(); raf = requestAnimationFrame(tick); };

  let longTasks = [];
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration }); }).observe({ type: 'longtask', buffered: true });
  } catch { longTasks = null; }
  // sauts de mise en page (Chromium) : un bloc qui bouge tout seul pendant l'animation se voit comme un « à-coup »,
  // même à 60 images/s. On garde tout (y compris juste après le toucher) avec les éléments qui ont bougé.
  let shifts = [];
  try {
    const name = (n) => (n && n.nodeType === 1 ? `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${n.classList.length ? `.${[...n.classList].slice(0, 2).join('.')}` : ''}` : n ? '#texte' : '?');
    // (un bloc qui GLISSE exprès vers sa nouvelle place (glide, ui/motion.js) ne saute pas à l'écran, même si
    //  Chromium compte parfois son déplacement : vérifié image par image. Ces entrées-là sont mises de côté.)
    const gliding = (node) => { for (let n = node?.nodeType === 1 ? node : node?.parentElement; n; n = n.parentElement) if (n.getAnimations().some((a) => /^mc-glide/.test(a.id))) return true; return false; };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const sources = e.sources || [];
        if (sources.length && sources.every((x) => gliding(x.node))) continue;
        shifts.push({ start: e.startTime, value: e.value, nodes: sources.map((x) => name(x.node)) });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { shifts = null; }

  // Instant du toucher (premier appui après start) et premier signe visible ensuite
  for (const type of ['pointerdown', 'touchstart', 'click']) {
    document.addEventListener(type, () => { if (session && session.tap == null) session.tap = Math.round(performance.now() - session.t0); }, true);
  }
  new MutationObserver((records) => {
    if (!session || session.feedback != null) return;
    for (const r of records) for (const n of r.addedNodes) {
      if (n.nodeType === 1 && /added-|confirm|ghost|flyer/.test(String(n.className?.baseVal ?? n.className))) { session.feedback = Math.round(performance.now() - session.t0); return; }
    }
  }).observe(document, { childList: true, subtree: true });

  window.__fluid = {
    start(label) {
      cancelAnimationFrame(raf);
      session = { label, t0: performance.now(), frames: [], anims: [], feedback: null };
      raf = requestAnimationFrame(tick);
      return true;
    },
    /** Marque l'instant du toucher (pour mesurer « toucher → premier retour »). */
    tapped() { if (session) session.tap = Math.round(performance.now() - session.t0); },
    stop() {
      if (!session) return null;
      collect();
      cancelAnimationFrame(raf);
      const s = session;
      session = null;
      // Effets d'un même élément : s'il y en a un que la carte graphique ne peut pas jouer, Safari
      // joue TOUS ceux de cet élément au processeur principal (KeyframeEffectStack::allowsAcceleration)
      const byEl = new Map();
      for (const a of s.anims) { if (!a.el) continue; if (!byEl.has(a.el)) byEl.set(a.el, []); byEl.get(a.el).push(a); }
      for (const group of byEl.values()) {
        let blocker = group.find((a) => a.accelProps && !a.gpu);
        // deux effets sur la même propriété accélérée, dont un avec des images clés implicites (même règle dans WebKit)
        if (!blocker) {
          const clash = group.find((a, i) => a.implicit?.length && group.some((b, j) => j !== i && b.accelProps && b.props.some((p) => a.implicit.includes(p))));
          if (clash) blocker = { why: `images clés implicites (« ${clash.name} ») sur une propriété déjà animée` };
        }
        if (!blocker) continue;
        for (const a of group) if (a.gpu) { a.gpu = false; a.why = `bloquée par une autre animation du même élément (${blocker.why})`; }
      }
      const gaps = s.frames.slice(1).map((t, i) => t - s.frames[i]);
      const end = performance.now();
      const tasks = longTasks ? longTasks.filter((e) => e.start >= s.t0 - 5 && e.start <= end) : null;
      return {
        label: s.label,
        ms: Math.round(end - s.t0),
        frames: gaps.length,
        fps: gaps.length ? Math.round((1000 * gaps.length) / gaps.reduce((x, y) => x + y, 0)) : 0,
        worst: gaps.length ? Math.round(Math.max(...gaps)) : 0,
        dropped: gaps.filter((g) => g > 20).length, // au moins une image ratée (60 Hz)
        hitches: gaps.filter((g) => g > 50).length, // à-coup bien visible
        // où tombent les images ratées (ms après le toucher, ou après le début de la mesure)
        slow: gaps.map((g, i) => ({ at: Math.round(s.frames[i] - s.t0 - (s.tap ?? 0)), ms: Math.round(g) })).filter((x) => x.ms > 20),
        longTasks: tasks ? tasks.map((e) => Math.round(e.duration)) : null,
        shift: shifts ? Math.round(1000 * shifts.filter((e) => e.start >= s.t0 - 5 && e.start <= end).reduce((x, e) => x + e.value, 0)) / 1000 : null,
        shifted: shifts ? [...new Set(shifts.filter((e) => e.start >= s.t0 - 5 && e.start <= end).flatMap((e) => e.nodes))] : null,
        tap: s.tap ?? null,
        feedback: s.feedback,
        anims: s.anims.map(({ el, ...rest }) => rest),
      };
    },
  };
})();
