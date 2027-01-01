// ============================================================================
//  Confirmation d'enregistrement « en grand ».
//
//  Un voile sombre recouvre la page ; au centre, une coche qui se dessine,
//  « Note enregistrée », le titre de l'œuvre et la note en grandes étoiles.
//  L'écran disparaît tout seul (ou d'un simple appui n'importe où).
//  En cas d'échec : même écran avec une croix et un bouton « Réessayer ».
//
//  Les animations sont décrites dans css/style.css (section « confirmation »)
//  et réduites à un simple fondu si le système demande moins d'animations.
// ============================================================================
import { h, svg } from '../utils.js';
import { vanish, liteMotion } from './motion.js';
import { logo } from './logo.js';
import { formatRating, splitRating } from '../rating.js';
import { friendsLine } from './friendsline.js';
import { playAdded, startAdded } from './added.js';
import { findItem, removeFromWatchlist } from '../store.js';

const STAR_PATH = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z';
const FADE_MS = 250; // durée du fondu d'apparition / de disparition
const HOLD_MS = 1200; // temps d'affichage d'une note enregistrée
const HOLD_SHORT_MS = 800; // … et d'une action secondaire (liste à voir, refus…)
const FRIENDS_HOLD_MS = 3500; // … quand les notes des amis s'affichent aussi (V9)

let current = null; // écran affiché en ce moment : { node, timer, onKey }

function close(immediate = false) {
  if (!current) return;
  const { node, timer, onKey } = current;
  current = null;
  clearTimeout(timer);
  document.removeEventListener('keydown', onKey);
  if (immediate) node.remove(); else vanish(node);
}

function open(node, { hold = null } = {}) {
  close(true); // un seul écran à la fois : le nouveau remplace l'ancien
  document.body.append(node);
  const onKey = (event) => { if (event.key === 'Escape' || event.key === 'Enter') close(); };
  document.addEventListener('keydown', onKey);
  current = { node, onKey, timer: hold ? setTimeout(() => close(), FADE_MS + hold) : null };
  // l'apparition se fait à l'image suivante, pour que la transition CSS joue
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
}

/**
 * Grande coche (ou croix) dans un cercle, qui se dessine à l'apparition de l'écran. Après la V7 : le trait
 * n'est plus « déroulé » (stroke-dashoffset, jamais confié à la carte graphique) ; une fenêtre glisse de
 * gauche à droite sur la coche, qui recule d'autant (deux translations : la carte graphique les joue seule).
 * Aussi utilisée par « Badge débloqué » (js/views/badges.js).
 */
export function mark(kind = 'ok') {
  const ring = svg('svg', { class: 'confirm__ringsvg', viewBox: '0 0 52 52' }, svg('circle', { class: 'confirm__ring', cx: 26, cy: 26, r: 23 }));
  const stroke = svg('svg', { class: 'confirm__strokesvg', viewBox: '0 0 52 52' },
    svg('path', { class: 'confirm__draw', d: kind === 'error' ? 'M18 18l16 16M34 18L18 34' : 'M15 27l7.5 7.5L37.5 19' }));
  const inner = h('span', { class: 'confirm__wipe-in' }, stroke);
  const wipe = h('span', { class: 'confirm__wipe' }, inner);
  if (wipe.animate && !liteMotion()) {
    // l'écran apparaît 2 images après sa création (transition CSS) : le trait part 0,14 s plus tard, comme avant
    const timing = { duration: 420, delay: 175, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'backwards' };
    wipe.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(0)' }], timing);
    inner.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], timing);
  }
  return h('span', { class: `confirm__mark confirm__mark--${kind}`, 'aria-hidden': 'true' }, ring, wipe);
}

/**
 * Écran de succès.
 *   label  : phrase principale (« Note enregistrée » par défaut)
 *   title  : titre de l'œuvre
 *   detail : précision (« Saison 2 », « S02E05 »…)
 *   rating : note de 1 à 5 → affichée en grandes étoiles, une par une
 *   short  : version courte (~0,8 s) pour les actions secondaires
 * V7 (mission 6) : par défaut, plus de grand écran mais un retour léger (js/ui/added.js) :
 *   from   : bouton ou étoiles touchés (une coche s'y dessine)
 *   poster : affiche qui file vers l'onglet `to` ('collection' | 'avoir')
 *   onUndo : bouton « Annuler » dans le bandeau
 *   work   : l'œuvre (entière) qu'on vient de noter → notes des amis (V9, js/ui/friendsline.js)
 *   started : coche et affiche déjà parties au toucher (startAdded, js/ui/added.js) : seulement le bandeau
 * Le grand écran ci-dessous reste au choix (Réglages > Appli et animations > Après un ajout).
 */
export function showSaved({ label = 'Note enregistrée', title = '', detail = '', rating = null, short = false, from = null, poster = null, to = null, onUndo = null, started = null, work = null } = {}) {
  const friends = work ? friendsLine(work) : null; // V9 : notes des amis, après la mienne
  if (playAdded({ label, title: [title, detail].filter(Boolean).join(' · '), rating, from, poster, to, onUndo, started, friends })) return;
  const stars = rating
    ? h('div', { class: 'confirm__stars', role: 'img', 'aria-label': `${formatRating(rating)} sur 5` },
      [1, 2, 3, 4, 5].map((n) => {
        const { full, half } = splitRating(rating);
        const isHalf = half && n === full + 1; // demi-étoile : moitié gauche colorée (dégradé à bord net)
        return svg('svg', {
          class: `confirm__star${n <= full ? ' is-on' : ''}`, viewBox: '0 0 24 24', style: `--i:${n - 1}`, 'aria-hidden': 'true',
        }, isHalf ? svg('defs', {}, svg('linearGradient', { id: 'confirm-half', x1: '0', x2: '1', y1: '0', y2: '0' },
          svg('stop', { offset: '50%', style: 'stop-color: var(--accent)' }), svg('stop', { offset: '50%', style: 'stop-color: var(--star-empty)' }))) : null,
        svg('path', { d: STAR_PATH, fill: isHalf ? 'url(#confirm-half)' : null }));
      }))
    : null;
  const node = h('div', { class: `confirm${short ? ' confirm--short' : ''}`, role: 'status', 'aria-live': 'assertive' },
    h('div', { class: 'confirm__box' },
      !short && h('div', { class: 'confirm__logo' }, logo(22)),
      mark('ok'),
      h('p', { class: 'confirm__label' }, label),
      title && h('p', { class: 'confirm__title' }, title),
      detail && h('p', { class: 'confirm__detail' }, detail),
      stars));
  node.addEventListener('click', () => close()); // un appui n'importe où ferme l'écran
  open(node, { hold: short ? HOLD_SHORT_MS : HOLD_MS });
  // grand écran : la ligne « Tes amis » s'ajoute sous les étoiles, et l'écran reste un peu plus longtemps
  friends?.then((line) => {
    if (!line || current?.node !== node) return;
    node.querySelector('.confirm__box').append(line);
    clearTimeout(current.timer);
    current.timer = setTimeout(() => close(), FRIENDS_HOLD_MS);
  });
}

/** Affiche de la carte (ou de la case) où se trouve le bouton touché. */
const posterNear = (from) => from?.closest?.('.reco, .card, .duo__card, .tn-card, article, li')?.querySelector('.poster') || null;

/**
 * « Ajouté à À voir », premier temps (après la V7) : AU TOUCHER, avant d'attendre la base, la coche se dessine
 * sur le bouton et l'affiche file vers l'onglet. À donner ensuite à showWatchAdded({ started }) ; en cas
 * d'échec : started?.cancel() (la coche est retirée).
 */
export function startWatchAdded(from = null) {
  return startAdded({ from, poster: posterNear(from), to: 'avoir' });
}

/**
 * « Ajouté à À voir » (V7, mission 6) : coche sur le bouton touché, affiche de la carte qui file vers
 * l'onglet « Pour toi » (où est « À voir »), bandeau « Annuler ».
 *   work : l'œuvre ajoutée ; from : bouton touché ; onUndone : redessiner la page après « Annuler »
 *   started : coche et affiche déjà parties au toucher (startWatchAdded) : seulement le bandeau
 */
export function showWatchAdded(work, from = null, { onUndone = null, started = null } = {}) {
  const poster = posterNear(from);
  showSaved({
    label: 'Ajouté à À voir', title: work.title, short: true, from, poster, to: 'avoir', started,
    onUndo: async () => {
      const known = findItem(work.source, String(work.source_id));
      if (known) await removeFromWatchlist(known.id);
      onUndone?.();
    },
  });
}

/**
 * Écran d'échec : reste affiché jusqu'à ce qu'on choisisse.
 *   onRetry : fonction qui relance l'envoi (ce qui a été saisi n'est pas perdu)
 */
export function showFailed({ message = '', onRetry = null } = {}) {
  const retry = h('button', { class: 'btn btn--primary', type: 'button' }, 'Réessayer');
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Fermer');
  const node = h('div', { class: 'confirm confirm--error', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Échec de l’enregistrement' },
    h('div', { class: 'confirm__box' },
      mark('error'),
      h('p', { class: 'confirm__label' }, 'Échec de l’enregistrement'),
      h('p', { class: 'confirm__detail' }, message || 'Vérifie ta connexion internet. Ce que tu as saisi n’est pas perdu.'),
      h('div', { class: 'confirm__actions' }, onRetry ? retry : null, cancel)));
  retry.addEventListener('click', (event) => { event.stopPropagation(); close(true); onRetry?.(); });
  cancel.addEventListener('click', (event) => { event.stopPropagation(); close(); });
  node.addEventListener('click', (event) => { if (event.target === node) close(); });
  open(node);
  (onRetry ? retry : cancel).focus({ preventScroll: true });
}

/** « Saison 2 », « S02E05 » : précision affichée sous le titre. */
export function levelLabel(season, episode) {
  if (season == null) return '';
  if (episode == null) return `Saison ${season}`;
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}
