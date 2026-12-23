// ============================================================================
//  « Choisis 5 films ou séries que tu adores » (V6 mission 3) : écran de démarrage à froid de
//  « Pour toi », pour qui a moins de 10 notes. Une grille d'affiches très connues (TMDB),
//  filtrable par genre ; chaque choix devient un « Plus comme ça » (+1 sur ses genres, thèmes,
//  réalisateurs). Ces choix comptent à moitié dès 10 notes, puis s'effacent peu à peu
//  (voir startFactor dans js/reco/profile.js). Affiché UNE seule fois, et on peut passer.
//  Sans clé TMDB, l'écran n'existe pas (pas d'affiches populaires fiables à proposer).
// ============================================================================
import { h, icon, toast, isAbort } from '../utils.js';
import { state, savePrefs, dismissSuggestion } from '../store.js';
import * as tmdb from '../api/tmdb.js';
import { popularPicks, resolveLight } from '../reco/tmdb-source.js';
import { poster } from '../ui/cards.js';

const GENRES = ['Action', 'Comédie', 'Drame', 'Science-fiction', 'Horreur', 'Thriller', 'Animation', 'Romance'];
const FLAG = () => `macinetheque:depart:${state.user?.id || ''}`;

/** Faut-il proposer l'écran de départ ? (TMDB en place, pas encore fait ni passé, moins de 10 notes) */
export function startWanted(rated) {
  if (!tmdb.isEnabled() || state.tmdb === false || !state.v6 || rated >= 10) return false; // (sans la migration V6, « plus comme ça » n'existe pas)
  if (state.prefs?.recoStart) return false;
  try { return !localStorage.getItem(FLAG()); } catch { return true; }
}

export async function markStart(value) {
  try { localStorage.setItem(FLAG(), value); } catch { /* stockage indisponible */ }
  try { await savePrefs({ recoStart: value }); } catch (error) { console.warn('[Départ] choix non gardé en ligne :', error.message); }
}

/** « 5 conseillés », « 3 choisis (5 conseillés) » */
export const pickCount = (n) => (n === 0 ? '5 conseillés' : `${n} choisi${n > 1 ? 's' : ''}${n < 5 ? ' (5 conseillés)' : ''}`);

/** Une affiche à choisir. `chosen` : Map « type:id » → œuvre, modifiée sur place. */
export function pickTile(light, chosen, onChange) {
  const key = `${light.type}:${light.tmdb_id}`;
  const button = h('button', { class: 'start__tile', type: 'button', 'aria-pressed': String(chosen.has(key)), 'aria-label': `${light.title}${light.year ? ` (${light.year})` : ''}` },
    poster({ title: light.title, thumb_url: tmdb.imageUrl(light.poster_path, 'w185') }),
    h('span', { class: 'start__check' }, icon('check', 16)),
    h('span', { class: 'start__title' }, light.title));
  button.addEventListener('click', () => {
    if (chosen.has(key)) chosen.delete(key); else chosen.set(key, light);
    button.setAttribute('aria-pressed', String(chosen.has(key)));
    onChange();
  });
  return button;
}

/**
 * Enregistre les choix (« Plus comme ça »), un à la fois : chaque œuvre est d'abord retrouvée sous son
 * identité Wikidata / TVMaze. Renvoie les œuvres retenues.
 */
export async function keepPicks(lights) {
  const kept = [];
  for (const light of lights) {
    try {
      const candidate = await resolveLight(light);
      if (candidate) { await dismissSuggestion(candidate, 'more'); kept.push(candidate); }
    } catch (error) { console.warn('[Départ] œuvre non retenue :', light.title, error.message); }
  }
  return kept;
}

/**
 * Le panneau. `onDone(n)` est appelé après les choix (n = nombre d'œuvres retenues) ; `onSkip()` si on passe.
 */
export function startPanel({ onDone, onSkip }) {
  const controller = new AbortController();
  const { signal } = controller;
  const chosen = new Map(); // « type:id » → œuvre
  let genre = '';
  let version = 0;

  const grid = h('div', { class: 'start__grid' });
  const count = h('span', { class: 'start__count', 'aria-live': 'polite' });
  const confirm = h('button', { class: 'btn btn--primary', type: 'button', disabled: true }, icon('check', 16), 'C’est mon choix');
  const skip = h('button', { class: 'link', type: 'button' }, 'Passer');
  const chips = ['', ...GENRES].map((name) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(name === genre), onClick: () => { genre = name; chips.forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.genre === name))); fill(); }, dataset: { genre: name } }, name || 'Tout'));
  const root = h('section', { class: 'panel start', 'aria-label': 'Choisis tes œuvres préférées' },
    h('div', { class: 'start__head' },
      h('div', {},
        h('h2', { class: 'panel__title' }, 'Choisis 5 films ou séries que tu adores'),
        h('p', { class: 'panel__sub' }, 'Pour te proposer de bonnes idées dès maintenant, même sans avoir noté grand-chose. Tu peux en choisir plus ou moins, et passer.')),
      skip),
    h('div', { class: 'start__chips', role: 'group', 'aria-label': 'Genre' }, chips),
    grid,
    h('div', { class: 'start__foot' }, count, confirm));

  const sync = () => {
    const n = chosen.size;
    confirm.disabled = n === 0;
    count.textContent = pickCount(n);
  };

  const tile = (light) => pickTile(light, chosen, sync);

  async function fill() {
    const mine = ++version;
    grid.replaceChildren(...Array.from({ length: 12 }, () => h('div', { class: 'start__tile skeleton', 'aria-hidden': 'true' })));
    try {
      const picks = await popularPicks(genre, { signal });
      if (mine !== version || signal.aborted) return;
      grid.replaceChildren(...(picks.length ? picks.map(tile) : [h('p', { class: 'muted' }, 'TMDB ne répond pas pour le moment. Tu peux passer : « Pour toi » marche aussi sans.')]));
    } catch (error) {
      if (isAbort(error) || mine !== version) return;
      grid.replaceChildren(h('p', { class: 'muted' }, 'TMDB ne répond pas pour le moment. Tu peux passer : « Pour toi » marche aussi sans.'));
    }
  }

  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    skip.disabled = true;
    confirm.replaceChildren(h('span', { class: 'spinner' }), 'Enregistrement…');
    const kept = (await keepPicks(chosen.values())).length;
    if (!kept) {
      toast('Impossible de retenir ces œuvres pour le moment. Réessaie dans un instant.', 'error');
      confirm.replaceChildren(icon('check', 16), 'C’est mon choix');
      confirm.disabled = false;
      skip.disabled = false;
      return;
    }
    await markStart('done');
    controller.abort();
    onDone(kept);
  });
  skip.addEventListener('click', async () => {
    await markStart('skip');
    controller.abort();
    onSkip();
  });

  sync();
  fill();
  return { node: root, stop: () => controller.abort() };
}
