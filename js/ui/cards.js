// ============================================================================
//  Affiches, grilles, squelettes de chargement et états vides.
// ============================================================================
import { isAnime } from '../anime.js';
import { h, icon, navTrail, canGoBack } from '../utils.js';

/** Adresse de la fiche d'une œuvre. */
export function itemUrl(item) {
  return `#/oeuvre/${item.source}/${encodeURIComponent(item.source_id)}`;
}

/** Type affiché sur les cartes et les fiches : Film, Série, Anime ou Film d'anime. */
export function typeLabel(item) {
  if (isAnime(item)) return item.type === 'serie' ? 'Anime' : 'Film d’anime';
  return item.type === 'serie' ? 'Série' : 'Film';
}

/**
 * Image d'affiche. Si l'image manque ou ne charge pas, on affiche un
 * rectangle sobre avec le titre, pour ne jamais avoir d'image cassée.
 */
// Affiches TVMaze : la version « originale » pèse souvent plus de 1 Mo. En
// vignette, on prend la version moyenne (210 × 295 px, environ 30 Ko).
const smallPoster = (url) => (url ? url.replace('static.tvmaze.com/uploads/images/original_untouched/', 'static.tvmaze.com/uploads/images/medium_portrait/') : url);

export function poster(item, { size = 'thumb', lazy = true, defer = false } = {}) {
  const url = size === 'full' ? (item.poster_url || item.thumb_url) : smallPoster(item.thumb_url || item.poster_url);
  const box = h('div', { class: 'poster' });
  const placeholder = () => {
    box.classList.add('poster--empty');
    box.replaceChildren(h('span', { class: 'poster__title' }, item.title || ''));
  };
  if (!url) { placeholder(); return box; }
  // `loading` AVANT `src` : sinon le navigateur télécharge l'image tout de suite (même hors de l'écran)
  // defer (après la V6) : l'image n'est demandée qu'à l'appel de box.load() (voir nearLoader)
  const img = h('img', { loading: lazy ? 'lazy' : 'eager', decoding: 'async', alt: `Affiche de ${item.title}`, ...(defer ? {} : { src: url }) });
  // Après la V7 : une affiche déjà en cache (retour sur une page, collection redessinée) s'affiche d'un coup,
  // sans fondu. Avant, toutes les affiches de la grille refaisaient leur fondu en même temps (60 calques
  // d'animation créés d'un coup, pendant l'affiche qui revient à sa place) : à-coup sur iPhone.
  let asked = performance.now();
  // V8 (mission 8) : image déjà en mémoire (grille retriée, page redessinée) : elle est prête tout de suite, on ne
  // passe même pas une image d'écran par la case vide (« load » n'arrive qu'à l'image suivante : ça clignotait)
  if (img.complete && img.naturalWidth > 0) { img.decoding = 'sync'; box.classList.add('is-instant', 'is-loaded'); }
  img.addEventListener('load', () => { if (performance.now() - asked < 120) box.classList.add('is-instant'); box.classList.add('is-loaded'); });
  img.addEventListener('error', placeholder);
  if (defer) box.load = () => { if (!img.getAttribute('src')) { asked = performance.now(); img.src = url; } };
  box.append(img);
  return box;
}

/**
 * (après la V6) Charge les affiches seulement quand elles approchent de l'écran (250 px).
 * Le chargement « paresseux » du navigateur les demande jusqu'à 2 500 px à l'avance : sur un
 * téléphone en 4G, ces images en trop passaient avant les réponses des sources de recherche.
 *   const near = nearLoader(); near.watch(élément, () => …); near.stop() en quittant la page
 */
export function nearLoader(margin = '250px 0px') {
  if (typeof IntersectionObserver !== 'function') return { watch: (node, fn) => fn(), stop: () => {} };
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      entry.target.__near?.();
    }
  }, { rootMargin: margin });
  return {
    watch(node, fn) { node.__near = fn; observer.observe(node); },
    stop: () => observer.disconnect(),
  };
}

/** Carte d'une grille : affiche + (pastille de note) + titre + ligne d'infos. */
export function card(item, { badge = null, meta = '', action = null, defer = false } = {}) {
  return h('article', { class: 'card' },
    h('a', { class: 'card__link', href: itemUrl(item), 'aria-label': `${item.title}${item.year ? ` (${item.year})` : ''}` },
      h('div', { class: 'card__poster' },
        poster(item, { defer }),
        badge && h('span', { class: `card__badge${String(badge).startsWith('≈') ? ' card__badge--indicative' : ''}`, title: String(badge).startsWith('≈') ? 'Moyenne indicative (pas de note directe)' : null }, badge),
        h('span', { class: 'card__type' }, typeLabel(item))),
      h('h2', { class: 'card__title' }, item.title),
      h('p', { class: 'card__meta' }, meta || item.year || ' ')),
    action);
}

export function grid(cards) { return h('div', { class: 'grid' }, cards); }

/**
 * Grille dessinée par paliers : les `chunk` premières cartes tout de suite, les suivantes
 * quand on s'approche du bas de la page. Dessiner 1 400 cartes d'un coup fige la page
 * plusieurs secondes sur téléphone ; ici l'écran est prêt aussitôt, quelle que soit la taille.
 *   build(entrée, rang) → une carte ; startAt : cartes à dessiner d'emblée (retour sur la page)
 *   onShown(n) : appelée à chaque palier, avec le nombre de cartes dessinées
 * Renvoie { nodes, stop } : `nodes` à mettre dans la page (la grille + un repère invisible),
 * `stop()` à appeler avant de redessiner (arrête la surveillance du défilement).
 */
export function lazyGrid(entries, build, { chunk = 60, startAt = 0, onShown = null } = {}) {
  const box = h('div', { class: 'grid' });
  const marker = h('div', { class: 'grid__more', 'aria-hidden': 'true' });
  let shown = 0;
  let observer = null;
  const more = (count) => {
    const next = Math.min(entries.length, shown + count);
    const cards = [];
    for (let i = shown; i < next; i += 1) cards.push(build(entries[i], i));
    box.append(...cards);
    shown = next;
    onShown?.(shown);
    if (shown >= entries.length) { observer?.disconnect(); marker.remove(); } else if (observer) { observer.unobserve(marker); observer.observe(marker); } // « re-regarde » : encore visible → palier suivant
  };
  more(Math.max(chunk, startAt));
  if (shown < entries.length && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver((list) => { if (list.some((entry) => entry.isIntersecting)) more(chunk); }, { rootMargin: '1500px 0px' });
    observer.observe(marker);
  } else if (shown < entries.length) more(entries.length); // navigateur sans IntersectionObserver : tout d'un coup
  return { nodes: [box, marker], stop: () => observer?.disconnect() };
}

/** Grille de cartes « fantômes » affichée pendant le chargement. */
export function skeletonGrid(count = 12) {
  return h('div', { class: 'grid', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('div', { class: 'card card--skeleton' },
      h('div', { class: 'card__poster skeleton' }),
      h('div', { class: 'skeleton skeleton--line' }),
      h('div', { class: 'skeleton skeleton--line skeleton--short' }))));
}

/** État vide soigné : icône, titre, explication, bouton éventuel. */
export function emptyState({ iconName = 'grid', title, text, action = null }) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty__icon' }, icon(iconName, 28)),
    h('h2', { class: 'empty__title' }, title),
    text && h('p', { class: 'empty__text' }, text),
    action);
}

/** En-tête de page : titre + sous-titre. */
/**
 * V7 : lien « retour » en haut d'une page secondaire (ouverte depuis Moi, Pour toi, la cloche…).
 * - parent : la page d'où l'on vient normalement (ex. « #/reglages ») ;
 * - si on arrive d'une autre page du site (ex. Objectifs ouvert depuis le Profil), le lien ramène
 *   simplement à la page d'avant (comme le geste retour de l'iPhone) et s'appelle « Retour ».
 * Sans page d'avant (adresse ouverte directement), il mène au parent.
 */
export function backLink(parent, label) {
  const prev = navTrail.prev;
  const fromParent = prev === parent || (prev && prev.split('?')[0] === parent);
  const elsewhere = !fromParent && prev && prev !== navTrail.current;
  const link = h('a', { class: 'back', href: parent }, icon('back', 18), elsewhere ? 'Retour' : label);
  link.addEventListener('click', (event) => {
    if ((fromParent || elsewhere) && canGoBack()) { event.preventDefault(); history.back(); }
  });
  return link;
}

/** En-tête de page. back = [adresse parente, nom] : ajoute le lien « retour » au-dessus du titre (V7). */
export function pageHeader(title, subtitle = '', back = null) {
  return h('header', { class: 'page-head' },
    ...(back ? [backLink(...back)] : []),
    h('h1', { class: 'page-title' }, title),
    subtitle && h('p', { class: 'page-sub' }, subtitle));
}
