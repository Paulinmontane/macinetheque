// ============================================================================
//  V8 mission 4 (5A) : « Avec qui, où » — une petite ligne facultative sous le
//  commentaire. Repliée par défaut, jamais demandée, visible par moi seul.
//    « + Ajouter avec qui, où »  →  Avec qui (mes amis, Famille, Autre)
//                                   Où (Maison, Cinéma, mes plateformes, Autre)
//  Rangé dans ratings.seen_with / seen_where (migration_v8_potes.sql).
// ============================================================================
import { h, icon } from '../utils.js';
import { state } from '../store.js';
import { myProviders } from '../watch.js';
import { myFriends, names } from '../potes.js';

const MAX_WITH = 10;
const PLACES = ['Maison', 'Cinéma'];
let friendsAsked = null; // une seule demande par visite

/** Mots que j'ai déjà utilisés (les plus fréquents d'abord). */
function used(field) {
  const counts = new Map();
  for (const row of state.ratings) for (const v of [].concat(row[field] || [])) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}
const unique = (list) => { const seen = new Set(); return list.filter((v) => { const k = v.toLocaleLowerCase('fr'); return !seen.has(k) && seen.add(k); }); };

/** « Avec Léo et Inès · Cinéma » (ou '' si rien n'est rempli). */
export function withWhereText(value) {
  return [value.seen_with?.length ? `Avec ${names(value.seen_with)}` : '', value.seen_where || ''].filter(Boolean).join(' · ');
}

/**
 *   value    : { seen_with, seen_where }
 *   onChange : appelée après chaque changement avec la nouvelle valeur
 * L'élément renvoyé possède getValue() et setValue(valeur).
 */
export function withWhere({ value = {}, onChange = () => {} } = {}) {
  const clean = (v) => ({ seen_with: v?.seen_with?.length ? [...v.seen_with] : null, seen_where: v?.seen_where || null });
  let current = clean(value);
  let open = false;
  let friends = [];
  const box = h('div', { class: 'ww' });

  function change(patch) { current = clean({ ...current, ...patch }); paint(); onChange({ ...current }); }

  const chip = (label, pressed, onClick) => h('button', { class: 'chipbtn', type: 'button', 'aria-pressed': String(pressed), onClick }, label);
  /** « Autre » : un petit champ remplace le bouton. */
  function other(label, add) {
    const button = h('button', { class: 'chipbtn', type: 'button', 'aria-label': `Autre (${label})` }, icon('plus', 14), 'Autre');
    button.addEventListener('click', () => {
      const input = h('input', { class: 'input ww__other', type: 'text', maxlength: 40, 'aria-label': label, placeholder: label, enterkeyhint: 'done' });
      let done = false;
      const finish = () => { if (done) return; done = true; const text = input.value.trim().replace(/\s+/g, ' '); if (text) add(text); else paint(); };
      input.addEventListener('blur', finish);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(); }
        if (event.key === 'Escape') { event.stopPropagation(); input.value = ''; finish(); }
      });
      button.replaceWith(input);
      input.focus();
    });
    return button;
  }

  function paint() {
    const text = withWhereText(current);
    if (!open) {
      box.replaceChildren(h('button', { class: `ww__toggle${text ? ' is-set' : ''}`, type: 'button', 'aria-expanded': 'false', onClick: () => { open = true; load(); paint(); box.querySelector('.chipbtn')?.focus({ preventScroll: true }); } },
        icon(text ? 'friends' : 'plus', 15), text || 'Ajouter avec qui, où'));
      return;
    }
    const mates = current.seen_with || [];
    const people = unique([...friends, 'Famille', ...mates, ...used('seen_with').slice(0, 6)]).slice(0, 24);
    const places = unique([...PLACES, ...myProviders().map((p) => p.name), ...(current.seen_where ? [current.seen_where] : []), ...used('seen_where').slice(0, 4)]).slice(0, 16);
    box.replaceChildren(
      h('div', { class: 'ww__group', role: 'group', 'aria-label': 'Avec qui' }, h('span', { class: 'field__label' }, 'Avec qui'),
        h('div', { class: 'datepick' }, people.map((name) => chip(name, mates.includes(name), () => change({ seen_with: mates.includes(name) ? mates.filter((x) => x !== name) : [...mates, name].slice(-MAX_WITH) }))),
          other('Avec qui ?', (name) => change({ seen_with: unique([...mates, name]).slice(-MAX_WITH) })))),
      h('div', { class: 'ww__group', role: 'group', 'aria-label': 'Où' }, h('span', { class: 'field__label' }, 'Où'),
        h('div', { class: 'datepick' }, places.map((name) => chip(name, current.seen_where === name, () => change({ seen_where: current.seen_where === name ? null : name }))),
          other('Où ?', (name) => change({ seen_where: name })))),
      h('p', { class: 'muted ww__note' }, 'Une seule des deux infos suffit. Visible par toi seul.'));
  }

  function load() {
    if (friends.length) return;
    friendsAsked ||= myFriends().catch(() => { friendsAsked = null; return []; });
    friendsAsked.then((list) => {
      friends = list.map((f) => f.pseudo);
      if (open && box.isConnected && !box.querySelector('.ww__other')) paint(); // (pas pendant qu'on tape)
    });
  }

  box.getValue = () => ({ ...current });
  box.setValue = (next) => { const v = clean(next); if (JSON.stringify(v) === JSON.stringify(current)) return; current = v; paint(); };
  paint();
  return box;
}
