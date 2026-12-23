// ============================================================================
//  Astuces au bon moment (V8, mission 5) : le SEUL module qui en montre.
//  17 astuces, étalées sur deux mois, validées mot pour mot par Paulin.
//
//  Les 7 règles :
//   1. jamais à l'ouverture, jamais pendant qu'on note, qu'on importe ou qu'on regarde un récap ;
//   2. une par visite au maximum ; par semaine : 5, puis 3, puis 2, 2, puis 1 ;
//   3. déclenchée par une action ; sinon à une date limite, si la personne est revenue ;
//   4. 140 caractères, une idée, et un bouton qui emmène à l'endroit et l'entoure ;
//   5. ignorée : s'efface après 8 s, revient une fois 5 jours plus tard ; refusée : pas avant 14 jours ;
//   6. fonction déjà utilisée : l'astuce n'apparaît jamais ;
//   7. réglable dans Moi › Aide : Normal, Moins ou Aucune.
//
//  Trois formats : la bulle (un geste ou un bouton précis), la carte (à essayer
//  tout de suite) et le bandeau (le bon moment). L'état est dans js/guide.js.
// ============================================================================
import { h, icon } from './utils.js';
import { state, collection } from './store.js';
import { formatRating } from './rating.js';
import { busy } from './live.js';
import { readGuide, updateGuide, countOpen, markDone, guideDay, tipsMode } from './guide.js';
import { isDiscovered } from './discoveries.js';
import { badgeCount, badgeExtra } from './views/badges.js';
import { bucketEntries, readClassement } from './ranking.js';
import { itemUrl } from './ui/cards.js';
import { isStandalone, isIOS, glide } from './ui/motion.js';
import { pushSupport } from './push.js';

const HOLD_MS = 8000; // une astuce ignorée s'efface seule
const SETTLE_MS = 1300; // on laisse la page se poser
const DAY_MS = 86400000;
const VISIT_GAP_MS = 30 * 60 * 1000; // nouvelle visite après 30 minutes d'absence

// ---------------------------------------------------------------------------
//  Ce que je fais déjà (déclencheurs)
// ---------------------------------------------------------------------------
const notes = () => state.ratings.filter((row) => row.rating != null).length;
const films = () => collection().filter((entry) => entry.item.type === 'film').length;
const lastSerie = () => {
  const list = collection().filter((entry) => entry.item.type === 'serie');
  return list.length ? list.reduce((a, b) => (String(b.lastWatched || '') > String(a.lastWatched || '') ? b : a)).item : null;
};
/** La note que portent au moins 8 films pas encore départagés, ou null. */
function crowdedNote() {
  const entries = collection();
  const classement = readClassement(state.prefs);
  const all = [...new Set(entries.filter((e) => e.item.type === 'film' && e.basis === 'direct' && e.rating != null).map((e) => e.rating))].sort((a, b) => b - a);
  return all.find((note) => bucketEntries(entries, 'film', note, classement).length >= 8) ?? null;
}
const opened = (id) => Number(readGuide().open[id]) || 0;
const visited = (page) => !!readGuide().done[`page:${page}`];

// ---------------------------------------------------------------------------
//  Les 17 astuces, dans l'ordre du calendrier
//    from  : premier jour possible (jour 0 = premier lancement)
//    ready : le déclencheur            limit : jour à partir duquel on s'en passe (facultatif)
//    used  : fonction déjà connue → jamais montrée
//    href, target : où mène le bouton, et ce qu'il entoure
// ---------------------------------------------------------------------------
export const TIPS = [
  { id: 'menu-rapide', format: 'bulle', from: 1, limit: 4, icon: 'grid', ready: () => opened('fiche') >= 3, used: () => isDiscovered('menu-rapide'),
    text: 'Appui long sur une affiche : noter, mettre « À voir » ou partager sans ouvrir la fiche.', href: '#/', target: ['#view .card'], needs: () => collection().length > 0 },
  { id: 'pourquoi', format: 'carte', from: 1, icon: 'sparkles', ready: () => notes() >= 3, used: () => isDiscovered('pourquoi'),
    text: 'Pour toi se remplit. Touche « Pourquoi ? » pour voir ce qui a compté.', href: '#/pour-toi', target: ['#view .reco__whybtn'] },
  { id: 'niveaux', format: 'bulle', from: 1, icon: 'tv', ready: () => !!lastSerie(), used: () => isDiscovered('niveaux') && isDiscovered('saison-vue'),
    text: 'Pour une série, note la série, une saison ou un épisode. « Toute la saison vue » va plus vite.', href: () => itemUrl(lastSerie()), target: ['#view .season', '#view .seasons'] },
  { id: 'installer', format: 'carte', from: 1, icon: 'download', ready: () => state.watchlist.size > 0 && isIOS(), used: () => isStandalone(),
    text: 'Ajoute le site à ton écran d’accueil : plein écran et notifications (nouvel épisode, film arrivé sur ta plateforme).', href: '#/reglages/appli', target: ['#view .install__how'] },
  { id: 'importer', format: 'carte', from: 4, icon: 'download', ready: () => collection().length < 20, used: () => isDiscovered('importer'),
    text: 'Tu as un historique Netflix, Prime ou Disney+ ? Importe-le : ta collection se remplit en 2 minutes.', href: '#/importer', target: [] },
  { id: 'ce-soir', format: 'carte', from: 8, icon: 'sparkles', ready: () => new Date().getHours() >= 18, used: () => visited('ce-soir'),
    text: 'Ce soir : 3 idées selon ton humeur. « Surprends-moi » en tire une au hasard.', href: '#/ce-soir', target: [] },
  { id: 'stats', format: 'bandeau', from: 1, icon: 'chart', ready: () => notes() >= 10, used: () => visited('stats'),
    text: 'Tes statistiques sont prêtes : temps passé, genres, acteurs préférés.', href: '#/stats', target: [] },
  { id: 'ajouter-ami', format: 'carte', from: 10, icon: 'friends', ready: () => state.social && badgeExtra().friends === 0, used: () => isDiscovered('ajouter-ami'),
    text: 'Ajoute un ami avec son pseudo. Il ne voit rien de toi tant que tu n’as pas choisi.', href: '#/amis', target: ['#view .social__row'] },
  { id: 'listes', format: 'bulle', from: 15, limit: 24, icon: 'list', ready: () => state.watchlist.size >= 5, used: () => visited('listes') || visited('liste'),
    text: 'Range tes envies dans des listes (Films de Noël…) et partage-les avec un ami.', href: '#/listes', target: [], anchor: ['#view .door[href="#/listes"]'] },
  { id: 'glisser', format: 'bulle', from: 15, limit: 26, icon: 'sparkles', ready: () => opened('pour-toi') >= 5, used: () => isDiscovered('gestes'),
    text: 'Glisse une carte vers la droite pour l’ajouter à « À voir », vers la gauche pour la retirer.', href: '#/pour-toi', target: ['#view .swipe'] },
  { id: 'classement', format: 'bulle', from: 15, icon: 'sliders', ready: () => crowdedNote() != null, used: () => isDiscovered('classement') || visited('classement'),
    text: () => `Départage tes films à ${formatRating(crowdedNote() || 4)} étoiles : « tu as préféré lequel ? »`, href: '#/classement', target: [], anchor: ['#view .collection__refine'] },
  { id: 'week-end', format: 'carte', from: 15, icon: 'calendar', ready: () => new Date().getDay() === 5, used: () => visited('explorer'),
    text: 'Ta playlist du week-end est prête.', href: '#/explorer', target: ['#view .weekend'] },
  { id: 'objectif', format: 'bulle', from: 29, icon: 'target', ready: () => films() >= 15, used: () => isDiscovered('objectif'),
    text: 'Fixe-toi un objectif de l’année, ou une série de jours.', href: () => (state.social ? '#/objectifs' : '#/reglages/objectif'), target: [], anchor: ['#view .door-card'] },
  { id: 'badges', format: 'bandeau', from: 29, icon: 'medal', ready: () => badgeCount().got > 0, used: () => visited('badges'),
    text: () => `Il y a ${badgeCount().all} badges à gagner. Vois lesquels sont proches.`, href: '#/badges', target: [] },
  { id: 'gouts', format: 'carte', from: 29, icon: 'heart', ready: () => notes() >= 25, used: () => visited('gouts'),
    text: 'Mes goûts : retire ce qui ne te ressemble pas.', href: '#/gouts', target: [] },
  { id: 'apparence', format: 'carte', from: 52, icon: 'palette', ready: () => true, used: () => visited('reglages/apparence') || isDiscovered('couleurs'),
    text: 'Change les couleurs et l’icône du site.', href: '#/reglages/apparence', target: [] },
  { id: 'donnees', format: 'carte', from: 60, icon: 'data', ready: () => true, used: () => !!readGuide().done.export, once: true,
    text: 'Tes notes sont sauvegardées chaque lundi. Tu peux aussi tout exporter.', href: '#/reglages/donnees', target: [] },
];

// Deux cartes du premier lancement, hors des 17 (mêmes règles, une seule fois chacune)
const EXTRA = [
  { id: 'finir-visite', format: 'carte', from: 3, icon: 'clock', once: true, tag: 'Démarrage', yes: 'Finir',
    ready: () => missing().length > 0, used: () => false,
    text: 'Il te reste 2 minutes pour finir le démarrage.', run: () => import('./views/welcome.js').then((m) => m.openVisit({ only: missing() })) },
  // notifications : demandées au premier ajout à « À voir », sur un appareil qui les accepte (iPhone : site installé)
  { id: 'notifications', format: 'carte', from: 0, icon: 'bell', once: true, tag: 'Notifications', yes: 'Activer',
    ready: () => state.watchlist.size > 0 && state.v4 && canAskPush(), used: () => false,
    text: 'Veux-tu être prévenu ? Nouvel épisode, film de « À voir » arrivé sur ta plateforme.', run: () => askPush() },
];
let missingScreens = () => [];
const missing = () => missingScreens();
/** js/views/welcome.js dit quels écrans du démarrage ont été passés et restent à faire. */
export const setMissingScreens = (fn) => { missingScreens = fn; };

const canAskPush = () => { const s = pushSupport(); return s.supported && s.configured && !s.oldIos && s.permission === 'default'; };
async function askPush() {
  const [{ explainPush }, { enablePush }, { toast }] = await Promise.all([import('./views/notify-settings.js'), import('./push.js'), import('./utils.js')]);
  if (!(await explainPush('ask'))) return;
  try { await enablePush(); toast('Notifications activées sur cet appareil'); } catch (error) {
    if (error.denied) await explainPush('denied'); else toast(error.message, 'error');
  }
}

// ---------------------------------------------------------------------------
//  Visites (gardées sur l'appareil : une visite est propre à un appareil)
// ---------------------------------------------------------------------------
const VISIT_KEY = 'macinetheque:visite-astuces';
let memory = null;
function readVisit() {
  try { memory = JSON.parse(localStorage.getItem(VISIT_KEY) || 'null') || memory; } catch { /* stockage indisponible : en mémoire */ }
  return memory && typeof memory === 'object' ? memory : { last: 0, pages: 0, shown: false };
}
function writeVisit(visit) {
  memory = visit;
  try { localStorage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch { /* en mémoire */ }
}
/** Je suis là : prolonge la visite, ou en commence une nouvelle après 30 minutes d'absence. */
function touchVisit({ page = false } = {}) {
  const now = Date.now();
  let visit = readVisit();
  if (now - (visit.last || 0) > VISIT_GAP_MS || visit.user !== state.user?.id) visit = { user: state.user?.id, pages: 0, shown: false };
  visit = { ...visit, last: now, pages: visit.pages + (page ? 1 : 0) };
  writeVisit(visit);
  return visit;
}
/** Plus d'astuce avant la prochaine visite (le premier lancement ou « Quoi de neuf » vient de prendre la place). */
export function visitTaken() { writeVisit({ ...touchVisit(), shown: true }); }

// ---------------------------------------------------------------------------
//  Le droit d'en montrer une
// ---------------------------------------------------------------------------
/** Plafond de la semaine `week` (0 = la première) selon le réglage. */
export function weeklyCap(week, mode = 'normal') {
  if (mode === 'aucune') return 0;
  const normal = week === 0 ? 5 : week === 1 ? 3 : week <= 3 ? 2 : 1;
  if (mode !== 'moins') return normal;
  if (week > 3) return week % 2 === 0 ? 1 : 0; // une toutes les deux semaines
  return Math.max(1, Math.floor(normal / 2));
}
function underCap() {
  const g = readGuide();
  const start = Date.parse(g.start || '');
  if (!Number.isFinite(start)) return false;
  const week = Math.floor(guideDay() / 7);
  const thisWeek = g.log.filter((at) => Math.floor(guideDay(Date.parse(at)) / 7) === week).length;
  return thisWeek < weeklyCap(week, tipsMode());
}

/** Cette astuce peut-elle être montrée maintenant ? */
export function eligible(tip, day = guideDay()) {
  const past = readGuide().tips[tip.id] || {};
  const n = Number(past.n) || 0;
  if (past.state === 'ok') return false;
  if (n >= (tip.once ? 1 : 2)) return false;
  if (n > 0) {
    const waited = Date.now() - (Date.parse(past.last || '') || 0);
    if (waited < (past.state === 'non' ? 14 : 5) * DAY_MS) return false;
  }
  if (day < tip.from) return false;
  try {
    if (tip.used()) return false;
    if (tip.needs && !tip.needs()) return false;
    return !!tip.ready() || (tip.limit != null && day >= tip.limit);
  } catch { return false; }
}
export const nextTip = () => [...EXTRA, ...TIPS].find((tip) => eligible(tip)) || null;

// Pages calmes où une astuce peut arriver (jamais une fiche, l'import, un écran de réglage…)
const CALM = new Set(['', 'collection', 'pour-toi', 'ce-soir', 'explorer', 'amis-ont-aime', 'a-voir', 'prochainement', 'amis', 'stats', 'recaps', 'listes', 'badges', 'objectifs', 'reglages']);
const pageOf = (hash = location.hash) => hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
const isCalmPage = () => { const parts = pageOf(); return parts.length <= 1 && CALM.has(parts[0] || ''); };
const OVERLAYS = '.modal, .story, .visit, .quickrate, .confirm, .badge-pop, .celebrate, .fullsheet, .ctx, .nexplain, .added-bar, .undo-bar, .toast.is-visible, .search.is-open, .added-fly, .ghost, .splash';
const calm = () => document.visibilityState === 'visible' && !busy() && !document.querySelector(OVERLAYS) && isCalmPage();

// ---------------------------------------------------------------------------
//  Montrer « l'endroit » : page assombrie, élément entouré
// ---------------------------------------------------------------------------
let spot = null;
function dropSpot() {
  if (!spot) return;
  cancelAnimationFrame(spot.frame);
  clearTimeout(spot.timer);
  for (const [name, fn] of spot.off) window.removeEventListener(name, fn, true);
  spot.node.classList.remove('is-visible');
  const { node } = spot;
  setTimeout(() => node.remove(), 260);
  spot = null;
}
const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const findTarget = (selectors) => { for (const s of selectors || []) { const el = [...document.querySelectorAll(s)].find(seen); if (el) return el; } return null; };

/** Entoure un élément (le reste s'assombrit) ; il est suivi si la page défile. */
function putSpot(el, { selectors = null, ms = 0, follow = null } = {}) {
  dropSpot();
  const node = h('div', { class: 'spot', 'aria-hidden': 'true' });
  document.body.append(node);
  spot = { node, el, frame: 0, timer: 0, off: [] };
  const mine = spot;
  const place = () => {
    if (spot !== mine) return;
    if (!mine.el.isConnected) { const again = findTarget(selectors); if (again) mine.el = again; else { dropSpot(); return; } } // page redessinée
    const r = mine.el.getBoundingClientRect();
    const pad = 6;
    node.style.transform = `translate3d(${Math.round(r.left - pad)}px,${Math.round(r.top - pad)}px,0)`;
    node.style.width = `${Math.round(r.width + pad * 2)}px`;
    node.style.height = `${Math.round(r.height + pad * 2)}px`;
    follow?.(r);
    mine.frame = requestAnimationFrame(place);
  };
  const radius = parseFloat(getComputedStyle(el).borderRadius) || 0;
  node.style.borderRadius = `${Math.min(28, Math.max(12, radius + 6))}px`;
  place();
  requestAnimationFrame(() => node.classList.add('is-visible'));
  if (ms) {
    mine.timer = setTimeout(dropSpot, ms);
    const stop = () => dropSpot();
    setTimeout(() => { if (spot === mine) for (const name of ['pointerdown', 'keydown']) { window.addEventListener(name, stop, true); mine.off.push([name, stop]); } }, 300);
  }
}

let guiding = 0;
/** « Me montrer » / « Essayer » : va à la page, attend que l'endroit existe, y descend et l'entoure 4 secondes. */
export async function showMe(href, target = []) {
  const run = ++guiding;
  closeTip();
  if (href && location.hash !== href && !(href === '#/' && !location.hash)) location.hash = href;
  if (!target?.length) return;
  for (let i = 0; i < 60; i += 1) { // 7 s au plus (suggestions en cours de calcul…)
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (run !== guiding || document.querySelector('.visit')) return;
    if (i < 4) continue; // la page s'installe
    const el = findTarget(target);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.top < 90 || r.bottom > window.innerHeight - 100) {
      const top = window.scrollY + r.top - Math.max(100, (window.innerHeight - Math.min(r.height, window.innerHeight * 0.5)) / 2);
      window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    if (run === guiding && el.isConnected) putSpot(el, { selectors: target, ms: 4000 });
    return;
  }
}

// ---------------------------------------------------------------------------
//  Affichage
// ---------------------------------------------------------------------------
let current = null; // { tip, node, stop }
/** Texte de l'astuce ; espaces insécables avant « : ? ! » et dans les guillemets (jamais un « : » seul en début de ligne). */
const textOf = (tip) => (typeof tip.text === 'function' ? tip.text() : tip.text).replace(/ ([:?!;»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');
const hrefOf = (tip) => (typeof tip.href === 'function' ? tip.href() : tip.href);

function answer(tip, stateName) { updateGuide((g) => { g.tips[tip.id] = { ...(g.tips[tip.id] || { n: 1, last: new Date().toISOString() }), state: stateName }; }); }

function follow(tip) {
  answer(tip, 'ok');
  const { run } = tip;
  const href = run ? null : hrefOf(tip);
  closeTip();
  if (run) run(); else showMe(href, tip.target);
}

/** Retire l'astuce affichée (elle compte déjà comme montrée). */
export function closeTip({ instant = false } = {}) {
  if (!current) return;
  const { node, stop, format } = current;
  current = null;
  stop();
  if (format === 'bulle') {
    dropSpot();
    node.classList.remove('is-visible');
    setTimeout(() => node.remove(), instant ? 0 : 240);
    return;
  }
  if (!node.isConnected) return;
  // carte et bandeau : ce qui est dessous remonte en glissant, sans saut
  const after = []; for (let el = node.nextElementSibling; el; el = el.nextElementSibling) after.push(el);
  const above = node.getBoundingClientRect().bottom < 0; // déjà passé en défilant : la lecture ne bouge pas
  glide(above ? [] : after, () => node.remove(), above && after[0] ? { anchor: after[0] } : {});
}

/** Compte 8 secondes pendant que l'astuce est vraiment visible ; un doigt, la souris ou le clavier dessus met en pause. */
function selfErase(node) {
  let left = HOLD_MS;
  let held = false;
  const hold = () => { held = true; };
  const free = () => { held = false; };
  // souris : seulement si elle bouge dessus (une souris immobile là où l'astuce arrive ne la garde pas)
  let from = null;
  node.addEventListener('pointermove', (event) => { const at = `${event.clientX},${event.clientY}`; if (from && from !== at) hold(); from = at; });
  node.addEventListener('pointerdown', hold); node.addEventListener('pointerleave', () => { from = null; free(); });
  node.addEventListener('focusin', hold); node.addEventListener('focusout', free);
  const timer = setInterval(() => {
    if (held || document.visibilityState !== 'visible' || document.querySelector('.modal, .story, .visit')) return;
    left -= 250;
    if (left <= 0) closeTip();
  }, 250);
  return () => clearInterval(timer);
}

const button = (label, cls, onClick) => h('button', { class: cls, type: 'button', onClick }, label);

function build(tip) {
  const text = h('p', { class: 'tip__text' }, textOf(tip));
  if (tip.format === 'bandeau') {
    return h('aside', { class: 'tip tip--bandeau', role: 'status', dataset: { tip: tip.id } }, icon(tip.icon, 20), text,
      button('Voir', 'btn btn--small', () => follow(tip)));
  }
  if (tip.format === 'carte') {
    return h('aside', { class: 'tip tip--carte', role: 'status', dataset: { tip: tip.id } },
      h('span', { class: 'tip__tag' }, tip.tag || 'Découverte'), text,
      h('div', { class: 'tip__actions' },
        button(tip.yes || 'Essayer', 'btn btn--small btn--primary', () => follow(tip)),
        button('Plus tard', 'btn btn--small btn--ghost', () => { answer(tip, 'non'); closeTip(); })));
  }
  return h('div', { class: 'tip tip--bulle', role: 'status', dataset: { tip: tip.id } },
    h('span', { class: 'tip__arrow', 'aria-hidden': 'true' }),
    h('p', { class: 'tip__label' }, 'Astuce'), text,
    h('div', { class: 'tip__actions' },
      button('Me montrer', 'tip__btn tip__btn--main', () => follow(tip)),
      button('Compris', 'tip__btn', () => { answer(tip, 'ok'); closeTip(); })));
}

/** Où poser une carte ou un bandeau : sous le titre de la page et ses raccourcis. */
function insertInPage(node) {
  const head = document.querySelector('#view .page-head, #view .settings__title');
  if (!head) return false;
  let at = head;
  while (at.nextElementSibling?.matches('.doors, .door-cards, .settings__search')) at = at.nextElementSibling;
  const after = []; for (let el = at.nextElementSibling; el; el = el.nextElementSibling) after.push(el);
  glide(after, () => at.after(node));
  return true;
}

/** Bulle : au-dessus ou au-dessous de l'élément entouré, flèche vers lui ; sans élément, en bas de l'écran. */
function placeBubble(node, el, selectors) {
  document.body.append(node);
  if (!el) { node.classList.add('is-alone'); return; }
  const arrow = node.querySelector('.tip__arrow');
  putSpot(el, { selectors, follow: (r) => {
    const w = node.offsetWidth;
    const H = node.offsetHeight;
    const left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left + r.width / 2 - w / 2));
    const bar = document.querySelector('.nav--bottom');
    const floor = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().top : window.innerHeight;
    const below = r.bottom + 18 + H < floor - 8;
    const top = below ? r.bottom + 18 : Math.max(70, r.top - H - 18);
    node.classList.toggle('is-below', below);
    node.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0)`;
    arrow.style.left = `${Math.round(Math.min(w - 24, Math.max(24, r.left + r.width / 2 - left)))}px`;
  } });
}

function show(tip) {
  const node = build(tip);
  if (tip.format === 'bulle') {
    const selectors = tip.anchor || tip.target;
    const el = findTarget(selectors);
    const r = el?.getBoundingClientRect();
    const bar = document.querySelector('.nav--bottom')?.offsetHeight || 0;
    placeBubble(node, r && r.top >= 60 && r.top < window.innerHeight - bar - 60 ? el : null, selectors); // (assez visible pour être entouré)
  } else if (!insertInPage(node)) return false;
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-visible')));
  current = { tip, node, format: tip.format, stop: selfErase(node) };
  const at = new Date().toISOString();
  writeVisit({ ...touchVisit(), shown: true });
  updateGuide((g) => {
    const past = g.tips[tip.id] || {};
    g.tips[tip.id] = { n: (Number(past.n) || 0) + 1, last: at, state: '' };
    g.log = [...g.log, at];
  });
  return true;
}

// ---------------------------------------------------------------------------
//  Le bon moment
// ---------------------------------------------------------------------------
let waiting = 0;
function schedule(tries = 6) {
  clearTimeout(waiting);
  waiting = setTimeout(() => {
    if (current || !state.user) return;
    const visit = readVisit();
    if (visit.shown || visit.pages < 2 || !underCap()) return; // jamais à l'ouverture, une par visite
    const tip = isCalmPage() ? nextTip() : null;
    if (!tip) return;
    // une carte pousse la page : seulement si on en est encore au début
    if (!calm() || (tip.format !== 'bulle' && window.scrollY > 60)) { if (tries > 0) schedule(tries - 1); return; }
    show(tip);
  }, SETTLE_MS);
}

/** Appelée à chaque page affichée (js/app.js, « mc:page »). */
function onPage({ redraw }) {
  if (redraw) { // même page redessinée (données relues) : la carte est remise à sa place
    if (current && current.format !== 'bulle' && !current.node.isConnected) insertInPage(current.node);
    return;
  }
  closeTip({ instant: true });
  dropSpot();
  touchVisit({ page: true });
  const parts = pageOf();
  const page = parts[0] || '';
  if (page === 'oeuvre') countOpen('fiche', 3);
  if (page === 'pour-toi') countOpen('pour-toi', 5);
  if (['ce-soir', 'explorer', 'prochainement', 'amis-ont-aime', 'stats', 'listes', 'liste', 'classement', 'badges', 'gouts'].includes(page)) markDone(`page:${page}`);
  if (page === 'reglages' && parts[1] === 'apparence') markDone('page:reglages/apparence');
  schedule();
}

let started = false;
export function startTips() {
  touchVisit({ page: !started });
  if (started) return;
  started = true;
  window.addEventListener('mc:page', (event) => onPage(event.detail || {}));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const visit = touchVisit();
    if (!visit.pages) touchVisit({ page: true }); // retour après une longue absence : c'est l'ouverture, on n'affiche rien
  });
}
