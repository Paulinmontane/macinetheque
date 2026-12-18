// ============================================================================
//  Graphiques légers, dessinés en SVG (aucune librairie).
//   - barChart : barres verticales (répartition des notes, activité par mois)
//   - rankList : classement à barres horizontales (genres, pays)
//  Une seule couleur d'accent ; survol / toucher = bulle avec la valeur exacte.
//  Chaque graphique est doublé d'un tableau invisible pour les lecteurs d'écran.
// ============================================================================
import { h, svg, formatNumber } from '../utils.js';

/** Choisit des graduations « rondes » (0, 5, 10…) pour l'axe vertical. */
function niceTicks(max, count = 4) {
  if (max <= 0) return [0, 1];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough));
  const ticks = [];
  for (let value = 0; value < max + step; value += step) ticks.push(value);
  return ticks;
}

/** Tableau équivalent au graphique, lu par les lecteurs d'écran uniquement. */
function dataTable(caption, data, unit) {
  // (le tableau est placé dans un bloc invisible : un <table> seul ne se laisse pas masquer proprement)
  return h('div', { class: 'sr-only' }, h('table', {},
    h('caption', {}, caption),
    h('tbody', {}, data.map((d) => h('tr', {}, h('th', { scope: 'row' }, d.name || d.label), h('td', {}, `${formatNumber(d.value)} ${unit}`))))));
}

/**
 * Barres verticales.
 *   data       : [{ label, name?, value }]  (label = texte sous la barre)
 *   unit       : (n) => « 3 œuvres »        (texte de la bulle)
 *   showValues : affiche la valeur au-dessus de chaque barre (peu de barres)
 *   labelOffset : quand une étiquette sur 2 est affichée, décale le départ (1 = on commence à la 2e barre)
 */
export function barChart({ data, caption, unit = (n) => String(n), showValues = false, height = 190, labelOffset = 0 }) {
  const wrap = h('div', { class: 'chart' });
  const tooltip = h('div', { class: 'chart__tip', hidden: true });
  const max = Math.max(...data.map((d) => d.value), 0);

  function draw() {
    const width = Math.max(wrap.clientWidth, 240);
    const margin = { top: showValues ? 22 : 10, right: 4, bottom: 24, left: 26 };
    const plotW = width - margin.left - margin.right;
    const plotH = height - margin.top - margin.bottom;
    const ticks = niceTicks(max);
    const top = ticks[ticks.length - 1];
    const y = (value) => margin.top + plotH - (value / top) * plotH;
    const band = plotW / data.length;
    const barW = Math.min(Math.max(band - 6, 4), 46); // barres fines, 2 px d'air minimum
    // n'affiche qu'une étiquette sur 2 ou 3 si la place manque
    const every = Math.ceil(34 / band);

    const root = svg('svg', { class: 'chart__svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': caption });

    // grille horizontale discrète + graduations
    for (const tick of ticks) {
      root.append(
        svg('line', { class: tick === 0 ? 'chart__axis' : 'chart__grid', x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick) }),
        svg('text', { class: 'chart__tick', x: margin.left - 6, y: y(tick) + 3.5, 'text-anchor': 'end' }, formatNumber(tick)));
    }

    data.forEach((d, i) => {
      const x = margin.left + band * i + (band - barW) / 2;
      const barH = (d.value / top) * plotH;
      const r = Math.min(4, barW / 2, barH); // sommet arrondi, base posée sur l'axe
      const base = margin.top + plotH;
      const bar = svg('path', {
        class: 'chart__bar',
        d: barH > 0
          ? `M${x},${base} V${base - barH + r} Q${x},${base - barH} ${x + r},${base - barH} H${x + barW - r} Q${x + barW},${base - barH} ${x + barW},${base - barH + r} V${base} Z`
          : '',
      });
      const group = svg('g', { class: 'chart__col' }, bar);
      if (showValues && d.value > 0) {
        group.append(svg('text', { class: 'chart__value', x: x + barW / 2, y: base - barH - 7, 'text-anchor': 'middle' }, formatNumber(d.value)));
      }
      if ((i + (every > 1 ? labelOffset : 0)) % every === 0) {
        group.append(svg('text', { class: 'chart__label', x: x + barW / 2, y: height - 7, 'text-anchor': 'middle' }, d.label));
      }
      // zone sensible : toute la hauteur de la colonne, plus large que la barre
      const hit = svg('rect', { class: 'chart__hit', x: margin.left + band * i, y: margin.top, width: band, height: plotH + margin.bottom, tabindex: 0, role: 'img', 'aria-label': `${d.name || d.label} : ${unit(d.value)}` });
      const show = () => {
        tooltip.replaceChildren(h('strong', {}, unit(d.value)), h('span', {}, d.name || d.label));
        tooltip.hidden = false;
        const tipW = tooltip.offsetWidth;
        tooltip.style.left = `${Math.min(Math.max(x + barW / 2 - tipW / 2, 0), width - tipW)}px`;
        tooltip.style.top = `${Math.max(base - barH - tooltip.offsetHeight - 8, 0)}px`;
        root.classList.add('is-hovering');
        group.classList.add('is-active');
      };
      const hide = () => { tooltip.hidden = true; root.classList.remove('is-hovering'); group.classList.remove('is-active'); };
      // souris : la bulle suit le survol ; doigt : un toucher l'affiche et elle
      // reste jusqu'au toucher suivant (ailleurs sur le graphique ou la page)
      hit.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') show(); });
      hit.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') hide(); });
      hit.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse') return;
        root.querySelectorAll('.chart__col.is-active').forEach((other) => other.classList.remove('is-active'));
        show();
        const away = (e) => { if (!group.contains(e.target)) { hide(); document.removeEventListener('pointerdown', away, true); } };
        setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
      });
      hit.addEventListener('focus', show);
      hit.addEventListener('blur', hide);
      group.append(hit);
      root.append(group);
    });

    wrap.replaceChildren(root, tooltip, dataTable(caption, data, ''));
  }

  // redessine quand la largeur disponible change (rotation du téléphone…)
  let lastWidth = 0;
  let wasShown = false;
  const observer = new ResizeObserver(() => {
    // graphique retiré de la page (période changée…) : on arrête de l'observer
    if (!wrap.isConnected) { if (wasShown) observer.disconnect(); return; }
    wasShown = true;
    if (wrap.clientWidth && wrap.clientWidth !== lastWidth) { lastWidth = wrap.clientWidth; draw(); }
  });
  observer.observe(wrap);
  return wrap;
}

/**
 * Classement à barres horizontales.
 *   data : [{ label, value, note? }]  (note = texte secondaire, ex. « ★ 4,2 »)
 */
export function rankList({ data, caption, unit = (n) => String(n) }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return h('div', { class: 'rank' },
    h('ol', { class: 'rank__list', 'aria-label': caption }, data.map((d) =>
      h('li', { class: 'rank__row', title: `${d.label} : ${unit(d.value)}${d.note ? ` · ${d.note}` : ''}` },
        h('span', { class: 'rank__label' }, d.label),
        h('span', { class: 'rank__track' }, h('span', { class: 'rank__bar', style: { width: `${Math.max((d.value / max) * 100, 2)}%` } })),
        h('span', { class: 'rank__value' }, formatNumber(d.value)),
        h('span', { class: 'rank__note' }, d.note || '')))));
}

// ---------------------------------------------------------------------------
//  V7 mission 3 : calendrier « un carré par jour » et radar (en gris, via les variables du thème)
// ---------------------------------------------------------------------------
const MONTH_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const dayName = (date) => { const [y, m, d] = date.split('-').map(Number); return `${d} ${MONTH_LONG[m - 1]} ${y}`; };

/**
 * Calendrier : une colonne par semaine, un carré par jour, de plus en plus clair quand on regarde plus.
 *   calendar : résultat de calendarHeatmap (js/stats/core.js)
 * Il défile à l'horizontale (on arrive sur la semaine d'aujourd'hui). Toucher un carré affiche son jour et le temps vu.
 */
export function heatmapChart({ calendar, caption, format }) {
  const cell = 12; const gap = 3; const top = 16;
  const width = calendar.weeks.length * (cell + gap);
  const height = top + 7 * (cell + gap);
  const root = svg('svg', { class: 'heat__svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': caption });
  for (const m of calendar.months) root.append(svg('text', { class: 'heat__month', x: m.week * (cell + gap), y: 10 }, m.label));
  calendar.weeks.forEach((week, w) => week.days.forEach((day, d) => {
    if (day.future) return;
    root.append(svg('rect', { class: `heat__cell heat__l${day.level}`, x: w * (cell + gap), y: top + d * (cell + gap), width: cell, height: cell, rx: 3, 'data-date': day.date, 'data-minutes': day.minutes }));
  }));
  const tip = h('p', { class: 'heat__tip', 'aria-live': 'polite' }, 'Touche un carré pour voir le jour.');
  root.addEventListener('pointerdown', (event) => {
    const rect = event.target.closest('.heat__cell');
    if (!rect) return;
    const minutes = Number(rect.dataset.minutes);
    root.querySelectorAll('.heat__cell.is-picked').forEach((el) => el.classList.remove('is-picked'));
    rect.classList.add('is-picked');
    tip.textContent = `${dayName(rect.dataset.date)} : ${minutes ? format(minutes) : 'rien de vu'}`;
  });
  const scroller = h('div', { class: 'heat__scroll', tabindex: '0', role: 'group', 'aria-label': `${caption} (défile à l’horizontale)` }, root);
  // on arrive sur les semaines les plus récentes
  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; });
  return h('div', { class: 'heat' }, scroller, tip);
}

/**
 * Radar : une branche par entrée (6 à 8 de préférence), la forme grise montre où sont tes goûts.
 *   data : [{ label, value }]
 */
export function radarChart({ data, caption }) {
  const size = 280; const c = size / 2; const radius = size / 2 - 46;
  const n = data.length;
  const max = Math.max(...data.map((d) => d.value), 1);
  const point = (i, k) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [c + Math.cos(a) * radius * k, c + Math.sin(a) * radius * k]; };
  const root = svg('svg', { class: 'radar__svg', viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': `${caption} : ${data.map((d) => `${d.label} ${d.value}`).join(', ')}` });
  for (const k of [1 / 3, 2 / 3, 1]) root.append(svg('polygon', { class: 'radar__ring', points: data.map((_, i) => point(i, k).join(',')).join(' ') }));
  data.forEach((_, i) => { const [x, y] = point(i, 1); root.append(svg('line', { class: 'radar__axis', x1: c, y1: c, x2: x, y2: y })); });
  root.append(svg('polygon', { class: 'radar__shape', points: data.map((d, i) => point(i, d.value / max).join(',')).join(' ') }));
  data.forEach((d, i) => {
    const [x, y] = point(i, 1.22);
    root.append(svg('text', { class: 'radar__label', x, y: y + 3, 'text-anchor': x < c - 4 ? 'end' : x > c + 4 ? 'start' : 'middle' }, d.label.length > 16 ? `${d.label.slice(0, 15)}…` : d.label));
  });
  return h('div', { class: 'radar' }, root);
}
