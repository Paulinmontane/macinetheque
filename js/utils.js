// ============================================================================
//  Petites fonctions utilitaires partagées par tout le site.
// ============================================================================

/**
 * Crée un élément HTML. Exemple : h('a', { class: 'btn', href: '#/' }, 'Accueil')
 * Les textes passent par textContent : aucun risque d'injection de HTML.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Crée un élément SVG (les graphiques et les icônes). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Icônes au trait (dessinées à la main, aucun fichier externe). */
const ICONS = {
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  bookmark: 'M6 3h12v18l-6-4.5L6 21z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  friends: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-5.5 6.5-5.5s6.5 1.9 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c2.2.6 3.5 2.4 3.5 5.2',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  chevron: 'M9 6l6 6-6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  comment: 'M4 5h16v11H9l-5 4z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  back: 'M15 6l-6 6 6 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-1.7-1L15 3.5h-4l-.4 2.5a7.4 7.4 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 1.7-1l2.4 1 2-3.4z',
  replay: 'M4 5h16v14H4zM10 9.5v5l4.5-2.5z',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevron-down': 'M6 9l6 6 6-6',
  share: 'M12 3v12M7.5 7.5L12 3l4.5 4.5M5 13v6h14v-6',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  'eye-off': 'M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.5 6.6C3.6 8.5 2 12 2 12s3.6 7 10 7c1.7 0 3.2-.5 4.5-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2',
  sparkles: 'M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  refresh: 'M20 11a8 8 0 0 0-14.3-4.6L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.6L20 16M20 20v-4h-4',
  calendar: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4',
  download: 'M12 3v12M7.5 10.5L12 15l4.5-4.5M5 15v5h14v-5',
  'thumb-down': 'M8 14V4h9.5a2 2 0 0 1 2 1.6l1.2 6a2 2 0 0 1-2 2.4H14l.7 3.6a2 2 0 0 1-3.6 1.5zM8 14H4V4h4',
  // ---- V7 : icônes fines qui remplacent tous les emojis du site
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z',
  lock: 'M6 11h12v9.5H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  list: 'M9.5 6H20M9.5 12H20M9.5 18H20M4.6 6h.8M4.6 12h.8M4.6 18h.8',
  play: 'M8 5.5v13l10.5-6.5z',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM11.6 12h.8',
  pulse: 'M3 12h4l2.5-6 5 12 2.5-6h4',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z',
  flame: 'M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.3 3.6-8.3.5 2 1.5 3 2.6 3.6.3-2.8 1.5-5 3.3-6.6.2 3.6 3.5 5.5 3.5 10.5 0 4-2.7 7-6.5 7z',
  laugh: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 13.5c.9 2 2.3 3 4 3s3.1-1 4-3zM8.6 9.5h.8M14.6 9.5h.8',
  wow: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 17.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM8.6 9.5h.8M14.6 9.5h.8',
  clap: 'M8 10.5V20H4v-9.5zM8 10.5l3.4-6.3a1.8 1.8 0 0 1 3.3 1.2L14 9.5h5a2 2 0 0 1 2 2.3l-1.2 6.2A2.6 2.6 0 0 1 17.2 20H8',
  popcorn: 'M6 10.5h12L16.4 21H7.6zM10 10.5l.5 10.5M14 10.5l-.5 10.5M7 10.5A2.4 2.4 0 0 1 8.4 6a3 3 0 0 1 5.4-1.6 2.6 2.6 0 0 1 3.9 2.3 2 2 0 0 1-.7 3.8',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4',
  ghost: 'M5 20V10a7 7 0 0 1 14 0v10l-2.3-1.7L14.3 20 12 18.3 9.7 20l-2.4-1.7zM9.1 10.5h.8M14.1 10.5h.8',
  rocket: 'M12 3c3.5 2 5 5.5 5 9.5L15 16H9l-2-3.5C7 8.5 8.5 5 12 3zM9 16l-2.5 3.5L10 19M15 16l2.5 3.5L14 19M11.6 10h.8',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.4 2.5 3.5 5.5 3.5 9s-1.1 6.5-3.5 9c-2.4-2.5-3.5-5.5-3.5-9s1.1-6.5 3.5-9z',
  masks: 'M4 4.5h10V10a5 5 0 0 1-10 0zM7 8h.8M10.2 8h.8M7 11.5c1.1.9 2.9.9 4 0M14 8.5h6v5a5 5 0 0 1-7.6 4.3',
  tv: 'M3 7h18v12.5H3zM8 3l4 4 4-4',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  pin: 'M12 21v-6M8 3.5h8l-1 6 3 3v2.5H6v-2.5l3-3z',
  medal: 'M12 15.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM8.6 14l-1.6 7 5-2.5 5 2.5-1.6-7',
  trophy: 'M8 4h8v5.5a4 4 0 0 1-8 0zM8 6H4.5a3.5 3.5 0 0 0 3.8 4.2M16 6h3.5a3.5 3.5 0 0 1-3.8 4.2M12 13.5V17M8.5 20.5h7M10 17h4v3.5h-4z',
  more: 'M5 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0M10.8 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0M16.6 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0',
  logout: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  key: 'M7.5 16a4 4 0 1 1 3.7-5.5H21v3h-2v2.5h-3v-2.5h-4.8A4 4 0 0 1 7.5 16zM6.6 12h.8',
  palette: 'M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.2-1-1.6-1-2.6 0-1 .8-1.7 1.9-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3zM7.1 12h.8M8.6 7.5h.8M14.1 7h.8',
  data: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M11.6 7.5h.8',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.3a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2 1-1.2 1.9M11.6 17h.8',
  gift: 'M4 11h16v9.5H4zM3 7.5h18V11H3zM12 7.5v13M12 7.5S11 3 8.3 3.5 8 7.5 12 7.5zM12 7.5S13 3 15.7 3.5 16 7.5 12 7.5z',
  warning: 'M12 4l9 16H3zM12 10v4M11.6 17h.8',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5zM10 20.5a2.2 2.2 0 0 0 4 0',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  upload: 'M12 15V3M7.5 7.5L12 3l4.5 4.5M5 15v5h14v-5',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  shield: 'M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z',
};

/**
 * Icônes des anciens emojis (V7) : les réactions du fil et les icônes de listes
 * restent enregistrées telles quelles dans la base, mais s'affichent en icône fine.
 */
export const EMOJI_ICONS = {
  '❤️': 'heart', '❤': 'heart', '🔥': 'flame', '😂': 'laugh', '😮': 'wow', '👏': 'clap', '🍿': 'popcorn',
  '🎬': 'film', '⭐': 'star', '👻': 'ghost', '🚀': 'rocket', '🌍': 'globe', '🎭': 'masks', '📺': 'tv', '📋': 'list',
};
/** Icône d'une liste : clé d'icône (V7), ancien emoji converti, sinon l'icône « liste ». */
export function listIcon(value, size = 18) {
  const key = ICONS[value] ? value : EMOJI_ICONS[value] || 'list';
  return icon(key, size);
}
export const hasIcon = (name) => !!ICONS[name];
export function icon(name, size = 20) {
  return svg('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', class: 'icon',
  }, svg('path', { d: ICONS[name] || '' }));
}

/** Attend `ms` millisecondes de calme avant d'appeler fn (pour la recherche). */
export function debounce(fn, ms) {
  let timer;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

/** « Amélie » → « amelie » : minuscules, sans accents, pour comparer des titres. */
export function normalize(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
}

/** Titre réduit à ses lettres et chiffres, sans accents : « Spider-Man » = « spiderman ». */
export const compactTitle = (text) => normalize(text).replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Nombre de fautes d'écriture entre deux textes : une lettre en trop, en moins, changée
 * ou deux lettres échangées (« inceptoin » → « inception ») comptent pour UNE faute.
 */
export function typoDistance(a, b) {
  const x = compactTitle(a);
  const y = compactTitle(b);
  if (x === y) return 0;
  if (!x.length || !y.length) return Math.max(x.length, y.length);
  let before = Array.from({ length: y.length + 1 }, (_, j) => j); // ligne i-2
  let previous = before.slice();
  for (let i = 1; i <= x.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= y.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = previous;
    previous = row;
  }
  return previous[y.length];
}

/** Vrai si deux titres ne diffèrent que par des fautes de frappe (une faute pour 4 lettres, 3 lettres minimum). */
export function typoClose(typed, title) {
  const length = compactTitle(typed).length;
  if (length < 3) return false;
  const allowed = Math.max(1, Math.floor(length / 4));
  // le titre entier, ou seulement ce qui précède les deux-points : « Pirates of the Caribbean : La Malédiction… »
  const head = String(title || '').split(/\s*[:–—]\s|\s-\s/)[0];
  return typoDistance(typed, title) <= allowed || (head !== title && typoDistance(typed, head) <= allowed);
}

/** Retire les balises HTML d'un résumé (TVMaze renvoie du HTML). */
export function stripHtml(html) {
  if (!html) return '';
  return decodeEntities(
    String(html)
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  ).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** Décode les entités HTML courantes (&amp; &#39; …) sans passer par le DOM. */
export function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => named[name.toLowerCase()] ?? m);
}

/** Empreinte SHA-256 d'un texte (clé du cache de traduction). */
export async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * fetch + JSON avec délai maximum. Lève une erreur claire si la source ne
 * répond pas ; c'est à l'appelant d'afficher un message propre.
 */
export async function fetchJson(url, { signal, timeout = 12000, headers } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Délai dépassé', 'TimeoutError')), timeout);
  const onAbort = () => controller.abort(signal.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetch(url, { signal: controller.signal, headers });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// ---------------------------------------------------------------------------
//  Mémoire durable (dans le navigateur) des réponses des sources qui changent
//  très peu (Wikidata, TVMaze). Ce sont des données publiques, les mêmes pour
//  tout le monde : rien de personnel n'est gardé ici.
// ---------------------------------------------------------------------------
const KEEP = 'macinetheque:memoire:';
const KEEP_DAY = 86400000;
const KEEP_BIG = new Set(['wikidata:fiches', 'wikidata:equipes']); // mémoires « œuvre par œuvre » (triées à part, voir rememberedEach)

/** Réponse gardée sous `key` : { at, value } ou null. */
export function keepRead(key) {
  try { return JSON.parse(localStorage.getItem(KEEP + key) || 'null'); } catch { return null; }
}

/** Garde une réponse (sans erreur si le stockage est plein ou indisponible). */
export function keepWrite(key, value) {
  const text = JSON.stringify({ at: Date.now(), value });
  try {
    localStorage.setItem(KEEP + key, text);
  } catch {
    // stockage plein : on efface les anciennes réponses et on réessaie une fois
    try { forgetKept(0); localStorage.setItem(KEEP + key, text); } catch { /* tant pis : on fera sans */ }
  }
}

/** Efface les réponses gardées depuis plus de `days` jours. */
function forgetKept(days) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(KEEP) || KEEP_BIG.has(key.slice(KEEP.length))) continue;
      const at = JSON.parse(localStorage.getItem(key) || 'null')?.at || 0;
      if (Date.now() - at > days * KEEP_DAY) localStorage.removeItem(key);
    }
  } catch { /* rien */ }
}

let keptCleaned = false;
/**
 * Réponse gardée de moins de `days` jours, sinon `load()` (gardée à son tour).
 * Si la source ne répond pas, l'ancienne réponse sert quand même.
 * `failHours` : une demande qui a échoué (sans ancienne réponse) n'est pas
 * retentée pendant ce nombre d'heures (inutile d'attendre 20 s à chaque fois
 * une requête que la source n'arrive pas à traiter).
 */
export async function remembered(key, days, load, { failHours = 0 } = {}) {
  if (!keptCleaned) { keptCleaned = true; forgetKept(30); } // ménage une fois par visite
  const kept = keepRead(key);
  if (kept && Date.now() - kept.at < days * KEEP_DAY) return kept.value;
  const failed = failHours ? keepRead(`${key}#echec`) : null;
  if (!kept && failed && Date.now() - failed.at < failHours * 3600000) throw new Error('Source indisponible (nouvel essai plus tard)');
  try {
    const value = await load();
    keepWrite(key, value);
    return value;
  } catch (error) {
    if (isAbort(error)) throw error;
    if (kept) return kept.value; // source en panne : on se sert de l'ancienne réponse
    if (failHours) keepWrite(`${key}#echec`, true);
    throw error;
  }
}

/**
 * Mémoire « œuvre par œuvre » : renvoie Map(identifiant → valeur) pour `ids`.
 * Les valeurs gardées depuis moins de `days` jours servent directement ; les
 * autres sont demandées en une fois à `loadMissing(ids manquants)` (qui renvoie
 * une Map). Au plus `max` valeurs gardées sous `key` (les plus récentes).
 * Source en panne : les anciennes valeurs servent quand même.
 */
export async function rememberedEach(key, ids, days, loadMissing, { max = 600 } = {}) {
  const kept = keepRead(key)?.value || {}; // { id: { at, v } }
  const result = new Map();
  const missing = [];
  for (const id of new Set(ids)) {
    const entry = kept[id];
    if (entry && 'v' in entry && Date.now() - entry.at < days * KEEP_DAY) result.set(id, entry.v);
    else missing.push(id);
  }
  if (!missing.length) return result;
  let fresh;
  try {
    fresh = await loadMissing(missing);
  } catch (error) {
    if (isAbort(error)) throw error;
    missing.forEach((id) => kept[id] && 'v' in kept[id] && result.set(id, kept[id].v));
    if (!result.size) throw error;
    return result;
  }
  const now = Date.now();
  for (const [id, value] of fresh) { result.set(id, value); kept[id] = { at: now, v: value }; }
  const entries = Object.entries(kept).filter(([, entry]) => entry && 'v' in entry); // (ancien format ignoré)
  keepWrite(key, Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, max)));
  return result;
}

/** Vrai si l'erreur vient d'une annulation volontaire (nouvelle frappe, etc.). */
export function isAbort(error) {
  return error?.name === 'AbortError';
}

/** Date du jour au format AAAA-MM-JJ, à l'heure de Paris (quel que soit le réglage de l'appareil). */
export function todayISO() {
  // le format « en-CA » s'écrit justement AAAA-MM-JJ
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Décale une date AAAA-MM-JJ d'un nombre de jours (négatif = dans le passé). */
export function shiftDate(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** La veille, à l'heure de Paris. */
export function yesterdayISO() { return shiftDate(todayISO(), -1); }

/** « 2024-03-09 » → « 9 mars 2024 » (short : mois abrégé, « 9 oct. 2024 »). */
export function formatDate(iso, { short = false } = {}) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: short ? 'short' : 'long', year: 'numeric' })
    .format(new Date(y, m - 1, d));
}

/** 148 → « 2 h 28 » ; 45 → « 45 min ». */
export function formatDuration(minutes) {
  if (!minutes || minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}

/**
 * Temps de visionnage : « 45 min », « 12 h 35 min », ou « 3 j 4 h » au-delà
 * de deux jours (plus parlant que « 76 h »).
 */
export function formatTime(minutes) {
  const total = Math.round(minutes || 0);
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours < 48) return rest ? `${hours} h ${String(rest).padStart(2, '0')} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} j ${hours % 24} h` : `${days} j`;
}

/** Initiales d'un nom (« Bryan Cranston » → « BC ») pour les avatars sans photo. */
export function initials(name) {
  return String(name || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toLocaleUpperCase('fr')).join('');
}

/** Nombre au format français (4,2). */
export function formatNumber(value, digits = 0) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** Code pays « US » → « États-Unis ». */
export function countryName(code, fallback = '') {
  try {
    return new Intl.DisplayNames(['fr'], { type: 'region' }).of(code.toUpperCase()) || fallback;
  } catch {
    return fallback;
  }
}

/** Met une majuscule au début. */
export function capitalize(text) {
  const s = String(text || '').trim();
  return s ? s[0].toLocaleUpperCase('fr') + s.slice(1) : s;
}

// ---------------------------------------------------------------------------
//  Notifications discrètes en bas de l'écran
// ---------------------------------------------------------------------------
let toastTimer;
export function toast(message, kind = 'info') {
  let box = document.getElementById('toast');
  if (!box) {
    box = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
    getComputedStyle(box).opacity; // (V8) état de départ appliqué : même le premier message arrive en fondu, pas d'un coup
  }
  box.textContent = message;
  box.className = `toast toast--${kind} is-visible`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('is-visible'), kind === 'error' ? 5000 : 2600);
}

/**
 * V7 : page d'avant et page actuelle (adresses « #/… »), tenues à jour par app.js à chaque changement
 * de page. Sert aux liens « retour » : revenir en arrière dans l'historique quand on vient bien de là.
 */
export const navTrail = { prev: null, current: null };
/**
 * Y a-t-il une page du site DERRIÈRE celle-ci dans l'historique ? (sinon history.back() ne ferait rien, ou quitterait
 * le site). `navTrail.prev` et history.length ne le disent pas : ils comptent aussi les pages qui sont devant.
 * Numéros posés par js/ui/transitions.js (chargé après la première image : d'ici là, non).
 */
export const canGoBack = () => { try { return history.state.mcIdx > Number(sessionStorage.getItem('macinetheque:nav-premier')); } catch { return false; } };

/**
 * V8 : « cette fonction vient d'être utilisée » (page Découvertes et astuces, js/guide.js).
 * Appelable de partout, sans rien charger : js/guide.js lit la liste à son arrivée, puis écoute.
 */
export const didSoFar = [];
export function did(id) {
  didSoFar.push(id);
  window.dispatchEvent(new CustomEvent('mc:fait', { detail: id }));
}
