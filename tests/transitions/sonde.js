// ============================================================================
//  Sonde des transitions (V8, mission 8), injectée dans la page de test.
//  Elle ne change rien au site : elle regarde, image par image, ce qui se passe après un appui.
//    window.__trans.start(élément touché) … window.__trans.stop() → rapport :
//    - sauts        : un repère (titre, bouton, affiche, texte) change de place d'un coup, sans animation ;
//    - clignotements : un repère visible avant et après disparaît (ou pâlit) entre les deux ;
//    - coupures     : une fenêtre est retirée alors qu'on la voyait encore, ou apparaît d'un coup ;
//    - page vide    : la page n'a plus rien d'affiché pendant une ou plusieurs images ;
//    - restes       : calque, voile ou style oublié à la fin ;
//    - glides       : nombre de blocs qui ont glissé ;
//    - reponse      : temps entre l'appui et le premier changement dans la page.
// ============================================================================
(() => {
  const MARKS = 'h1,h2,h3,h4,button,a,img,p,label,summary,input,select,strong';
  const OVERLAY = '.modal,.confirm,.fullsheet,.story,.visit,.nexplain,.ctx,.badge-pop,.celebrate,.goal-pop,.nbubble-zone,.added-bar,.undo-bar,.toast,.tip';
  const keys = new WeakMap();
  const baseKey = (el) => {
    if (keys.has(el)) return keys.get(el);
    const cls = String(el.className?.baseVal ?? el.className ?? '').split(/\s+/).filter((c) => c && !/^is-/.test(c)).slice(0, 2).join('.');
    const text = el.tagName === 'IMG' ? (el.currentSrc || el.src).slice(-40) : (el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 36);
    const key = `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}|${text}`;
    keys.set(el, key);
    return key;
  };
  let s = null;
  const opacityOf = (el, cache) => {
    if (!el || el === document.documentElement) return 1;
    if (cache.has(el)) return cache.get(el);
    const st = getComputedStyle(el);
    const o = (st.visibility === 'hidden' ? 0 : Number(st.opacity)) * opacityOf(el.parentElement, cache);
    cache.set(el, o);
    return o;
  };
  // heure de fin prévue du départ de chaque fenêtre (elle ou son panneau) : retirée avant, elle est coupée
  const ends = (a, t) => {
    const layer = t.closest?.(OVERLAY); if (!layer || (t !== layer && t.parentElement !== layer)) return;
    const last = (a.startTime ?? document.timeline.currentTime) + Number(a.effect.getComputedTiming().endTime);
    if (Number.isFinite(last)) s.ends.set(layer, Math.max(s.ends.get(layer) || 0, last));
  };
  document.addEventListener('transitionrun', (event) => {
    if (!s || !event.target.getAnimations) return;
    for (const a of event.target.getAnimations()) if (a.transitionProperty) ends(a, event.target);
  }, true);
  function sample() {
    const W = window.innerWidth; const H = window.innerHeight;
    const moving = new Set();
    for (const a of document.getAnimations()) {
      const t = a.effect?.target; if (!t || a.playState === 'finished') continue;
      const prop = a.transitionProperty || '';
      if (prop && !/transform|translate|scale|width|height|top|left|bottom|grid|padding|margin/.test(prop)) continue;
      moving.add(t);
      ends(a, t);
      if (/^mc-glide/.test(a.id)) s.glides.add(t);
    }
    const isMoving = (el) => { for (let n = el; n; n = n.parentElement) if (moving.has(n)) return true; return false; };
    const cache = new Map(); const marks = new Map(); const seen = new Map(); let inView = 0;
    for (const el of document.querySelectorAll(MARKS)) {
      if (el.closest('.ghost,.flyer,.added-fly,[data-mc-flyer]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) continue;
      const base = baseKey(el); const n = seen.get(base) || 0; seen.set(base, n + 1);
      const op = opacityOf(el, cache);
      if (op > 0.5 && el.closest('#view')) inView += 1;
      marks.set(n ? `${base}#${n}` : base, [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Math.round(op * 100) / 100, isMoving(el) ? 1 : 0]);
    }
    const layers = [];
    for (const el of document.querySelectorAll(OVERLAY)) {
      const box = el.querySelector(':scope > .modal__panel, :scope > [class*=__box], :scope > [class*=__panel]') || el;
      const r = box.getBoundingClientRect(); const op = opacityOf(box, cache);
      const shown = Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0)) / Math.max(1, Math.min(r.height, H));
      layers.push([el, op, shown, Math.round(r.top)]);
      s.layers.set(el, { op, shown, top: Math.round(r.top), n: (s.layers.get(el)?.n || 0) + 1, first: s.layers.get(el)?.first || { op, shown, moving: isMoving(box) } });
    }
    const loading = [...document.querySelectorAll('#view .spinner, #view .skeleton, #view .sk, #view [class*=skeleton]')].some((e) => { const r = e.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < H && opacityOf(e, cache) > 0.1; });
    return { t: Math.round(performance.now() - s.t0), hash: location.hash, y: Math.round(window.scrollY), marks, inView, loading, ghost: !!document.querySelector('.ghost:not(.is-parked),.flyer') };
  }
  // le relevé se fait juste APRÈS l'image (message posté pendant requestAnimationFrame) : le site a
  // alors fini ses propres réglages de cette image, on mesure donc bien ce qui a été affiché
  const after = new MessageChannel();
  after.port1.onmessage = () => { if (s) s.frames.push(sample()); };
  const tick = () => { if (!s) return; after.port2.postMessage(0); s.raf = requestAnimationFrame(tick); };
  const describe = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).filter((c) => !/^is-/.test(c)).slice(0, 2).join('.')}`;
  const observer = new MutationObserver((records) => {
    if (!s) return;
    if (s.tap != null && s.first == null && records.some((r) => !(r.target.closest?.('.topbar .icon-btn') && r.type === 'attributes') && !(r.type === 'attributes' && /is-pressing/.test(`${r.oldValue || ''}${r.target.className}`)))) s.first = Math.round(performance.now() - s.t0 - s.tap);
    // le dernier relevé date d'une image : sur une machine lente la fenêtre y est encore visible, on vérifie
    // donc aussi que son animation de départ est allée jusqu'au bout
    const now = document.timeline.currentTime;
    for (const r of records) {
      for (const n of r.removedNodes) if (n.nodeType === 1 && s.layers.has(n)) { const l = s.layers.get(n); if (l.op > 0.06 && l.shown > 0.04 && !(now >= s.ends.get(n) - 20 && now < s.ends.get(n) + 400)) s.cuts.push(`${describe(n)} retirée encore visible (opacité ${l.op.toFixed(2)}, ${Math.round(l.shown * 100)} % à l’écran)`); }
    }
  });
  for (const type of ['pointerup', 'click']) document.addEventListener(type, () => { if (s && s.tap == null) s.tap = performance.now() - s.t0; }, true);
  window.__trans = {
    start(el = null) {
      s = { t0: performance.now(), frames: [], layers: new Map(), glides: new Set(), ends: new Map(), cuts: [], tap: null, first: null, el, key: el ? baseKey(el) : null, hash: location.hash };
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true, attributeOldValue: true });
      s.frames.push(sample());
      s.known = new Set(s.layers.keys());
      s.raf = requestAnimationFrame(tick);
    },
    stop() {
      if (!s) return null;
      s.frames.push(sample());
      cancelAnimationFrame(s.raf);
      const { frames, layers, cuts, el, key, known } = s;
      const out = { moved: location.hash !== s.hash, first: s.first, jumps: [], blinks: [], cuts: [...cuts], pops: [], empty: 0, loading: 0, left: [], redrawn: false, frames: frames.length, glides: s.glides.size };
      const a = frames[0]; const z = frames[frames.length - 1];
      // une page qui défile en douceur (retour en haut…) n'est pas un saut
      const scrolls = frames.slice(1).map((f, i) => f.y - frames[i].y);
      const soft = scrolls.filter((d) => d !== 0).length >= 5;
      for (let i = 1; i < frames.length; i += 1) {
        const p = frames[i - 1]; const f = frames[i]; let n = 0; let max = 0; let who = ''; const some = [];
        if (f.ghost || p.ghost || f.hash !== p.hash) continue; // changement de page en cours : jugé à part
        const next = frames[i + 1] || f;
        for (const [k, b] of f.marks) {
          const c = p.marks.get(k); if (!c || b[5] || c[5] || b[4] < 0.1 || c[4] < 0.1 || next.marks.get(k)?.[5]) continue; // (invisible, ou début d'un mouvement)
          const d = Math.max(Math.abs(b[0] - c[0]), Math.abs(b[1] - c[1]));
          if (d >= 4) { n += 1; if (some.length < 6) some.push(`${k.slice(0, 60)} ${c.slice(0, 2)}→${b.slice(0, 2)}`); if (d > max) { max = d; who = k; } }
        }
        if (n && !soft) out.jumps.push({ t: f.t, n, max, who, scroll: scrolls[i - 1], some });
      }
      if (!out.moved) for (const [k, b] of a.marks) {
        const c = z.marks.get(k); if (!c || b[4] < 0.9 || c[4] < 0.9 || Math.abs(b[1] - c[1]) > 3 || Math.abs(b[0] - c[0]) > 3) continue;
        let low = 1; let t = 0; let drop = 0; let before = 1; for (let i = 1; i < frames.length; i += 1) { const m = frames[i].marks.get(k); const o = m ? m[4] : 0; if (o < 0.7) t += frames[i].t - frames[i - 1].t; low = Math.min(low, o); drop = Math.max(drop, before - o); before = o; }
        if (low < 0.7 && drop > 0.4) out.blinks.push({ k, low, t });
      }
      for (const [node, l] of layers) if (!known.has(node) && l.first.op > 0.9 && l.first.shown > 0.9 && !l.first.moving) out.pops.push(describe(node));
      const enough = a.inView > 3 && z.inView > 3;
      for (let i = 1; i < frames.length; i += 1) { const dt = frames[i].t - frames[i - 1].t; if (enough && frames[i].inView === 0 && !frames[i].ghost) out.empty += dt; if (frames[i].loading) out.loading += dt; }
      if (z.loading) out.loading = 0; // (encore en train de charger à la fin : pas un éclair)
      if (el && !el.isConnected && z.marks.has(key)) out.redrawn = true;
      const has = (q, name) => { if (document.querySelector(q)) out.left.push(name); };
      has('.ghost:not(.is-parked)', 'calque'); has('.page-dim', 'voile'); has('.flyer', 'affiche volante'); has('.view.is-lifted', 'page soulevée'); has('#view [data-mc-hidden]', 'affiche cachée');
      const v = document.querySelector('#view'); if (v && (v.style.opacity || v.style.transform)) out.left.push('style de la page');
      s = null; observer.disconnect();
      return out;
    },
  };
})();
