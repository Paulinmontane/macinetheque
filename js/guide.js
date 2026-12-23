// ============================================================================
//  Guide (V8, mission 5) : ce que le tuto retient de moi. Aucun affichage ici.
//    - le premier lancement (js/views/welcome.js) : écrans faits ou passés ;
//    - les astuces (js/tips.js) : vues, comprises, refusées, et quand ;
//    - les découvertes (js/discoveries.js) : fonctions déjà utilisées ;
//    - « Quoi de neuf » (js/news.js) : nouveautés déjà montrées.
//
//  Où c'est gardé : prefs.guide (table user_settings, colonne prefs) : AUCUNE
//  migration, et le même état sur tous mes appareils. Une copie reste sur
//  l'appareil (localStorage) si la base ne répond pas.
//  Deux appareils en même temps : on FUSIONNE (js : merge), rien ne se perd.
// ============================================================================
import { didSoFar } from './utils.js';
import { state, savePrefs, reloadPrefs } from './store.js';

const KEY = () => `macinetheque:guide:${state.user?.id || ''}`;
const MAX_LOG = 40;

/** Forme complète, quoi qu'il y ait dans la base (ancien, abîmé, absent). */
function clean(raw) {
  const g = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const map = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  return {
    start: typeof g.start === 'string' ? g.start : null, // premier jour du guide (instant ISO)
    visit: map(g.visit), // { 1: 'fait' | 'passe', …, fin: instant ISO }
    tips: map(g.tips), // { id: { n: fois montrée, last: instant, state: '' | 'ok' | 'non' } }
    log: Array.isArray(g.log) ? g.log.filter((x) => typeof x === 'string') : [], // instants où une astuce a été montrée
    done: map(g.done), // { fonction: 1 }
    open: map(g.open), // compteurs (fiches ouvertes, ouvertures de Pour toi)
    mode: map(g.mode), // { value: 'normal' | 'moins' | 'aucune', at }
    news: map(g.news), // { v8: 1 }
    noSubs: g.noSubs === true, // « Je n'ai aucun abonnement »
  };
}

/** Réunit deux états (deux appareils, ou la base et l'appareil) sans rien perdre. */
export function merge(a, b) {
  const x = clean(a);
  const y = clean(b);
  const tips = { ...x.tips };
  for (const [id, tip] of Object.entries(y.tips)) {
    const other = tips[id];
    if (!other) { tips[id] = tip; continue; }
    const recent = String(tip.last || '') >= String(other.last || '') ? tip : other;
    tips[id] = { n: Math.max(Number(tip.n) || 0, Number(other.n) || 0), last: recent.last || '', state: tip.state === 'ok' || other.state === 'ok' ? 'ok' : recent.state || '' };
  }
  const visit = { ...x.visit };
  for (const [key, value] of Object.entries(y.visit)) if (visit[key] !== 'fait') visit[key] = value;
  const open = { ...x.open };
  for (const [key, value] of Object.entries(y.open)) open[key] = Math.max(Number(value) || 0, Number(open[key]) || 0);
  const start = [x.start, y.start].filter(Boolean).sort()[0] || null;
  return {
    start, visit, tips, open,
    log: [...new Set([...x.log, ...y.log])].sort().slice(-MAX_LOG),
    done: { ...x.done, ...y.done },
    mode: String(y.mode.at || '') >= String(x.mode.at || '') ? { ...x.mode, ...y.mode } : x.mode,
    news: { ...x.news, ...y.news },
    noSubs: x.noSubs || y.noSubs,
  };
}

let guide = null; // état en mémoire
let owner = null; // compte auquel il appartient
let timer = 0;
let dirty = false;

const readLocal = () => { try { return JSON.parse(localStorage.getItem(KEY()) || 'null'); } catch { return null; } };
const writeLocal = () => { try { localStorage.setItem(KEY(), JSON.stringify(guide)); } catch { /* stockage indisponible */ } };

/** Mon état (préparé au premier appel ; change quand le compte change). */
export function readGuide() {
  if (!guide || owner !== state.user?.id) {
    owner = state.user?.id;
    guide = merge(readLocal(), state.prefs?.guide);
    dirty = false;
  }
  return guide;
}

/** Relit la version en ligne (un autre appareil a pu avancer) et la réunit avec la mienne. Jamais d'erreur. */
export async function refreshGuide() {
  const mine = readGuide();
  const uid = owner;
  await reloadPrefs().catch(() => null);
  if (state.user?.id !== uid) return guide;
  guide = merge(mine === guide ? mine : guide, state.prefs?.guide);
  return guide;
}

/** Enregistre un peu plus tard (plusieurs changements d'un coup = une seule écriture). */
export function saveGuide({ now = false } = {}) {
  if (!guide) return Promise.resolve();
  writeLocal();
  dirty = true;
  clearTimeout(timer);
  if (now) return flush();
  timer = setTimeout(flush, 2500);
  return Promise.resolve();
}
async function flush() {
  clearTimeout(timer);
  if (!dirty || !guide || owner !== state.user?.id || !state.v4) return;
  dirty = false;
  const uid = owner;
  try {
    await reloadPrefs();
    if (state.user?.id !== uid) return;
    guide = merge(state.prefs?.guide, guide);
    await savePrefs({ guide });
  } catch (error) { dirty = true; console.warn('[Guide] état non enregistré en ligne :', error.message); }
}

/** Change l'état puis l'enregistre. `change` reçoit l'état et le modifie sur place. */
export function updateGuide(change, options) {
  change(readGuide());
  return saveGuide(options);
}

// ---------------------------------------------------------------------------
//  Fonctions déjà utilisées
// ---------------------------------------------------------------------------
const watchers = new Set();
/** Prévenu quand une fonction est utilisée pour la première fois. */
export function onFirstUse(fn) { watchers.add(fn); return () => watchers.delete(fn); }
export const wasDone = (id) => !!readGuide().done[id];
/** Retient qu'une fonction a servi (une seule écriture par fonction, pour toujours). */
export function markDone(id) {
  if (!state.user || wasDone(id)) return;
  updateGuide((g) => { g.done[id] = 1; });
  for (const fn of watchers) fn(id);
}
/** Compte jusqu'à `max` seulement (après, plus aucune écriture). */
export function countOpen(id, max) {
  const n = Number(readGuide().open[id]) || 0;
  if (n < max) updateGuide((g) => { g.open[id] = n + 1; });
  return Math.min(max, n + 1);
}

let listening = false;
/** Branche l'écoute de « mc:fait » (js/utils.js, did) et reprend ce qui a été fait avant l'arrivée de ce fichier. */
export function listenUse() {
  if (listening) return;
  listening = true;
  for (const id of didSoFar) markDone(id);
  window.addEventListener('mc:fait', (event) => markDone(event.detail));
  // site mis en arrière-plan : on n'attend pas les 2,5 secondes
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}

/** Fréquence des astuces choisie dans Moi › Aide. */
export const MODES = [['normal', 'Normal'], ['moins', 'Moins'], ['aucune', 'Aucune']];
export const tipsMode = () => { const value = readGuide().mode.value; return MODES.some(([id]) => id === value) ? value : 'normal'; };
export const modeLabel = () => MODES.find(([id]) => id === tipsMode())[1];
export const setTipsMode = (value) => updateGuide((g) => { g.mode = { value, at: new Date().toISOString() }; }, { now: true });

/** Jours écoulés depuis le premier jour du guide (0 = aujourd'hui). */
export function guideDay(now = Date.now()) {
  const start = Date.parse(readGuide().start || '');
  if (!Number.isFinite(start)) return 0;
  const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  return Math.max(0, Math.round((midnight(now) - midnight(start)) / 86400000));
}
