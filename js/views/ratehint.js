// ============================================================================
//  Bandeau de notation intelligent (fiche d'une série que je regarde) — V5.
//
//  Propose la prochaine action logique, d'après ma progression :
//    - « Tu as vu S04E04 ? »  : étoiles + date (aujourd'hui par défaut), un appui ;
//    - « Noter la saison 4 ? » : saison finie sans note de saison ;
//    - « Noter <série> ? »     : toute la série vue sans note globale.
//  Le calcul est dans js/stats/core.js (ratingSuggestion), le même que « À reprendre ».
//  Jamais obligatoire :
//    - « Plus tard » : caché jusqu'au prochain chargement du site ;
//    - « Ne plus proposer pour cette série » : enregistré dans mes réglages
//      (user_settings.prefs.noRateHint), donc valable sur tous mes appareils.
// ============================================================================
import { h, toast, todayISO } from '../utils.js';
import { state, findItem, saveRating, savePrefs } from '../store.js';
import { ratingSuggestion } from '../stats/core.js';
import { episodeCode, seasonsOfMeta } from '../anime.js';
import { starInput } from '../ui/stars.js';
import { datePicker } from '../ui/datepicker.js';
import { showSaved, showFailed, levelLabel } from '../ui/confirm.js';

const later = new Set(); // séries mises de côté avec « Plus tard » (jusqu'au rechargement)
const keyOf = (item) => `${item.source}:${item.source_id}`;
const muted = (item) => later.has(keyOf(item)) || (Array.isArray(state.prefs?.noRateHint) && state.prefs.noRateHint.includes(keyOf(item)));

/**
 * Le bandeau d'une série (élément toujours présent, caché quand il n'y a
 * rien à proposer). Appeler `.update()` après chaque changement de note.
 *   item : la série telle qu'affichée (avec ses saisons TVMaze si chargées)
 *   onSaved : prévient la fiche qu'une note a changé
 */
export function rateHint(item, { onSaved = () => {} } = {}) {
  const box = h('section', { class: 'rate-hint', 'aria-label': 'Suggestion de notation', hidden: true });

  /** Épisodes connus avec leur date de sortie (pour ne jamais proposer un épisode pas encore sorti). */
  const episodes = () => (item.seasons || []).filter((s) => s.number > 0)
    .flatMap((s) => s.episodes.map((ep) => ({ season: s.number, episode: ep.number, title: ep.title || null, runtime: ep.runtime || null, airdate: ep.airdate || null })));

  function update() {
    const saved = findItem(item.source, item.source_id);
    const tip = saved && !muted(item) ? ratingSuggestion(saved, state.ratings, episodes(), todayISO()) : null;
    box.hidden = !tip;
    if (!tip) { box.replaceChildren(); return; }
    const code = tip.kind === 'episode' ? episodeCode(item.seasons || seasonsOfMeta(saved.seasons_meta), tip.season, tip.episode) : '';
    const title = tip.kind === 'episode' ? `Tu as vu ${code} ?` : tip.kind === 'saison' ? `Noter la saison ${tip.season} ?` : `Noter ${item.title} ?`;
    const sub = tip.kind === 'episode' ? (tip.title || 'Le prochain épisode') : tip.kind === 'saison' ? 'Tu as vu tous ses épisodes.' : 'Tu as vu toute la série.';
    const level = tip.kind === 'episode' ? { season: tip.season, episode: tip.episode } : tip.kind === 'saison' ? { season: tip.season } : {};
    const date = tip.kind === 'episode' ? datePicker({ label: 'Vu le' }) : null;

    async function save(rating) {
      box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        const current = state.ratings.find((r) => r.item_id === saved.id && (r.season ?? null) === (level.season ?? null) && (r.episode ?? null) === (level.episode ?? null));
        await saveRating(item, level, {
          rating,
          ...(date ? { watched_on: date.getValue() } : !current ? { watched_on: todayISO() } : {}),
          ...(tip.kind === 'episode' && tip.runtime ? { runtime: tip.runtime } : {}),
        });
        showSaved({ label: rating ? 'Note enregistrée' : 'Marqué comme vu', title: item.title, detail: levelLabel(level.season ?? null, level.episode ?? null), rating, short: !rating, work: level.season == null && rating ? item : null });
        onSaved();
        update(); // passe à la suggestion suivante
      } catch (error) {
        console.error(error);
        box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        showFailed({ message: /futur/.test(error.message) ? error.message : '', onRetry: () => save(rating) });
      }
    }

    async function never() {
      later.add(keyOf(item));
      update();
      try {
        const list = Array.isArray(state.prefs?.noRateHint) ? state.prefs.noRateHint : [];
        await savePrefs({ noRateHint: [...new Set([...list, keyOf(item)])] });
        toast('Plus de suggestion pour cette série');
      } catch (error) {
        console.error(error);
        toast('Caché pour cette visite seulement (réglage non enregistré).', 'error');
      }
    }

    box.replaceChildren(
      h('div', { class: 'rate-hint__head' },
        h('h2', { class: 'rate-hint__title' }, title),
        h('span', { class: 'rate-hint__sub' }, sub)),
      h('div', { class: 'rate-hint__row' },
        starInput({ value: null, size: 'sm', label: `Note : ${title}`, onChange: (n) => { if (n) save(n); } }),
        ...(tip.kind === 'episode' ? [h('button', { class: 'btn btn--small', type: 'button', onClick: () => save(null) }, 'Vu, sans note')] : [])),
      // date : « aujourd'hui » par défaut, le sélecteur complet seulement si on veut la changer (bandeau discret)
      ...(date ? [h('details', { class: 'rate-hint__date' }, h('summary', {}, 'Vu aujourd’hui · changer la date'), date)] : []),
      h('div', { class: 'rate-hint__later' },
        h('button', { class: 'link', type: 'button', onClick: () => { later.add(keyOf(item)); update(); } }, 'Plus tard'),
        h('button', { class: 'link', type: 'button', onClick: never }, 'Ne plus proposer pour cette série')));
  }

  box.update = update;
  update();
  return box;
}
