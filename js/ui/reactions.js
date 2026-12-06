// ============================================================================
//  Réagir à une suggestion (V6) : « Pas intéressé », « Pas mon genre »,
//  « Plus comme ça », « Vu, je ne note pas » — et ANNULER pendant 8 secondes.
//  Sans la migration V6 (state.v6), il ne reste que « Pas intéressé », comme avant.
//  Les calculs (effet de chaque réaction sur mes goûts) sont dans js/reco/profile.js.
// ============================================================================
import { h, icon } from '../utils.js';
import { state, dismissSuggestion, undoDismiss } from '../store.js';

export const REACTIONS = [
  { kind: 'skip', label: 'Pas intéressé', hint: 'Ne plus me le proposer', done: 'Compris, pas pour toi' },
  { kind: 'genre', label: 'Pas mon genre', hint: 'Moins de suggestions de ce genre', done: 'Compris : moins de ce genre', v6: true },
  { kind: 'more', label: 'Plus comme ça', hint: 'Plus de suggestions dans ce style', done: 'Noté : plus de suggestions comme ça', v6: true },
  { kind: 'seen', label: 'Vu, je ne note pas', hint: 'Déjà vu : ne plus le proposer, sans changer mes goûts', done: 'Compris : déjà vu', v6: true },
];

/** Les réactions possibles (une seule sans la migration V6). */
export const availableReactions = () => REACTIONS.filter((reaction) => !reaction.v6 || state.v6);

const UNDO_MS = 8000;
let undoTimer = null;
let undoNode = null;

/** Barre d'annulation en bas de l'écran : « Refusé · Annuler », disparaît seule après 8 secondes. */
export function undoBar(message, onUndo) {
  closeUndo();
  const undo = h('button', { class: 'undo-bar__btn', type: 'button' }, 'Annuler');
  undoNode = h('div', { class: 'undo-bar', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'undo-bar__text' }, message), undo);
  undo.addEventListener('click', async () => {
    undo.disabled = true;
    closeUndo();
    try { await onUndo(); } catch (error) { console.warn('[Suggestions] annulation impossible :', error.message); }
  });
  document.body.append(undoNode);
  requestAnimationFrame(() => requestAnimationFrame(() => undoNode?.classList.add('is-visible')));
  undoTimer = setTimeout(closeUndo, UNDO_MS);
}

export function closeUndo() {
  clearTimeout(undoTimer);
  const node = undoNode;
  undoNode = null;
  if (!node) return;
  node.classList.remove('is-visible');
  setTimeout(() => node.remove(), 250);
}

/**
 * Enregistre une réaction, puis propose de l'annuler.
 *   onDone() : la carte peut disparaître       onUndone() : le refus est annulé, on peut la remontrer
 */
export async function react(candidate, reaction, { onDone = () => {}, onUndone = () => {} } = {}) {
  await dismissSuggestion(candidate, reaction.kind);
  onDone();
  undoBar(`${reaction.done} · ${candidate.title}`, async () => {
    await undoDismiss(candidate.source, candidate.source_id);
    onUndone();
  });
}

/**
 * Le bouton de réaction d'une carte : un simple « Pas intéressé » sans la migration V6,
 * sinon un menu « Réagir ▾ » avec les quatre choix.
 *   onPick(reaction) : appelée au choix ; `busy(true/false)` désactive les boutons pendant l'envoi.
 */
export function reactionControl({ onPick }) {
  const reactions = availableReactions();
  if (reactions.length === 1) {
    const only = h('button', { class: 'btn btn--small btn--ghost', type: 'button' }, reactions[0].label);
    only.addEventListener('click', () => onPick(reactions[0]));
    return only;
  }
  const toggle = h('button', { class: 'btn btn--small btn--ghost react__toggle', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, 'Réagir', icon('chevron-down', 14));
  const menu = h('ul', { class: 'react__menu', role: 'menu', hidden: true },
    reactions.map((reaction) => h('li', { role: 'none' }, h('button', { class: 'react__item', type: 'button', role: 'menuitem', dataset: { kind: reaction.kind }, onClick: () => { close(); onPick(reaction); } },
      h('strong', {}, reaction.label), h('small', {}, reaction.hint)))));
  const box = h('div', { class: 'react' }, toggle, menu);
  const onOutside = (event) => { if (!box.contains(event.target)) close(); };
  const onKey = (event) => { if (event.key === 'Escape') { close(); toggle.focus(); } };
  function close() {
    menu.hidden = true;
    menu.style.transform = '';
    menu.classList.remove('react__menu--up');
    toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey);
  }
  toggle.addEventListener('click', () => {
    if (!menu.hidden) { close(); return; }
    menu.hidden = false;
    // le menu s'ouvre sous le bouton, aligné à droite ; sur un petit écran on le décale pour qu'il reste entièrement visible
    const rect = menu.getBoundingClientRect();
    const view = document.documentElement.clientWidth;
    if (rect.left < 8) menu.style.transform = `translateX(${Math.round(8 - rect.left)}px)`;
    else if (rect.right > view - 8) menu.style.transform = `translateX(${Math.round(view - 8 - rect.right)}px)`;
    // pas assez de place sous le bouton (barre d'onglets du bas) : le menu s'ouvre vers le haut
    const bar = document.querySelector('.nav--bottom');
    const floor = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().top : window.innerHeight;
    if (rect.bottom > floor - 8 && toggle.getBoundingClientRect().top - rect.height - 14 > 56) menu.classList.add('react__menu--up');
    toggle.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
  });
  return box;
}
