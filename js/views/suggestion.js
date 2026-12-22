// ============================================================================
//  V8 mission 3 : toucher une suggestion ouvre cette feuille (téléphone : elle
//  monte du bas ; ordinateur : une fenêtre) — un résumé qui donne envie, « Pourquoi
//  pour toi », et « Déjà vu », « À voir », « Bande-annonce ».
//  Le résumé : la phrase officielle de TMDB (en français) si elle existe, puis les
//  2 premières phrases du résumé. Aucun texte écrit par une IA.
// ============================================================================
import { h, icon, formatDuration, isAbort } from '../utils.js';
import { formatRating } from '../rating.js';
import { state, addToWatchlist } from '../store.js';
import { remember } from '../catalog.js';
import { poster, typeLabel, itemUrl } from '../ui/cards.js';
import { openQuickRate } from '../ui/quickrate.js';
import { openTrailer } from '../ui/trailer.js';
import { showWatchAdded, startWatchAdded, showFailed } from '../ui/confirm.js';
import { twoSentences, bestFriendNote } from '../reco/pitch.js';
import { loadFilmDetails } from '../reco/engine.js';
import { translateToFrench, looksEnglish } from '../api/translate.js';
import { friendsRatings } from '../friends.js';
import { mediaOf, cachedMedia, available } from '../media.js';

/** Un clic « normal » (ni molette, ni Ctrl / Cmd pour ouvrir dans un autre onglet) ? */
export const plainClick = (event) => !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/**
 * Ouvre la feuille d'une suggestion.
 *   why       : contenu de « Pourquoi pour toi » (textes et éléments), vide = bloc absent
 *   listed    : déjà dans « À voir »
 *   onSeen    : après « Déjà vu » (note enregistrée)
 *   onLater   : après « À voir » ; onLaterUndone : après « Annuler »
 */
export function openSuggestion(candidate, { why = [], listed = false, onSeen = () => {}, onLater = () => {}, onLaterUndone = null } = {}) {
  remember(candidate); // la fiche s'ouvrira instantanément
  const controller = new AbortController();
  const { signal } = controller;
  const href = itemUrl(candidate);
  const asItem = () => ({ ...candidate, credits_at: null });

  const meta = h('p', { class: 'sugg__meta' });
  const paintMeta = (runtime) => {
    meta.textContent = [typeLabel(candidate), candidate.year, runtime > 0 ? (candidate.type === 'serie' ? `${formatDuration(runtime)} par épisode` : formatDuration(runtime)) : null].filter(Boolean).join(' · ');
  };
  paintMeta(candidate.runtime);
  const posterBox = h('a', { class: 'sugg__poster', href, tabindex: '-1', 'aria-hidden': 'true' }, poster(candidate));
  const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));
  const head = h('article', { class: 'modal__head sugg__head' },
    posterBox,
    h('div', { class: 'sugg__id' },
      meta,
      h('h2', { class: 'modal__title' }, h('a', { href }, candidate.title)),
      h('p', { class: 'sugg__genres' }, (candidate.genres || []).slice(0, 2).join(', '))),
    close);

  const pitch = h('div', { class: 'sugg__pitch', 'aria-live': 'polite' },
    h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line skeleton--short' }));
  const whyText = h('p', {}, ...why);
  const friendLine = h('p', { hidden: true });
  const whyBox = h('div', { class: 'sugg__why', hidden: !why.length },
    icon('sparkles', 18),
    h('div', {}, h('p', { class: 'sugg__whytitle' }, 'Pourquoi pour toi'), ...(why.length ? [whyText] : []), friendLine));

  const seen = h('button', { class: 'btn btn--small btn--primary', type: 'button' }, icon('check', 16), 'Déjà vu');
  const later = h('button', { class: 'btn btn--small', type: 'button', disabled: listed }, icon('bookmark', 16), listed ? 'Dans ta liste' : 'À voir');
  const play = h('button', { class: 'btn btn--small sugg__play', type: 'button', hidden: true }, icon('play', 16), 'Bande-annonce');
  const fiche = h('a', { class: 'link sugg__more', href }, 'Voir la fiche');
  const panel = h('div', { class: 'modal__panel sugg', role: 'dialog', 'aria-modal': 'true', 'aria-label': candidate.title, tabindex: '-1' },
    head, pitch, whyBox, h('div', { class: 'sugg__acts' }, seen, later, play), fiche);
  const modal = h('div', { class: 'modal modal--sugg' }, panel);

  let closed = false;
  function shut() {
    if (closed) return;
    closed = true;
    controller.abort();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', shut);
    modal.classList.remove('is-visible');
    setTimeout(() => modal.remove(), 220);
  }
  // Échap ne ferme que la fenêtre du dessus (la note ou la bande-annonce s'ouvrent par-dessus)
  const onKey = (event) => {
    const open = document.querySelectorAll('body > .modal');
    if (event.key === 'Escape' && open[open.length - 1] === modal && !document.querySelector('.confirm')) shut();
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', shut); // « Voir la fiche » : la fiche s'ouvre, la feuille s'en va
  modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
  close.addEventListener('click', shut);

  seen.addEventListener('click', () => openQuickRate(asItem(), { origin: seen, onSaved: () => { shut(); onSeen(); } }));
  const addLater = async () => {
    later.disabled = true;
    const started = startWatchAdded(later);
    try {
      await addToWatchlist(asItem());
      showWatchAdded(candidate, later, { started, onUndone: onLaterUndone || onLater });
      later.replaceChildren(icon('bookmark', 16), 'Dans ta liste');
      setTimeout(() => { shut(); onLater(); }, 500); // le temps de voir la coche
    } catch (error) { started?.cancel(); later.disabled = false; showFailed({ onRetry: addLater }); }
  };
  later.addEventListener('click', addLater);

  let trailer = null;
  play.addEventListener('click', () => { if (trailer) openTrailer(trailer, candidate.title); });

  /** Le résumé sans TMDB : celui de la suggestion (ou sa fiche Wikipédia pour un film pas encore détaillé). */
  async function ownSummary() {
    if (candidate.blurb_fr) return candidate.blurb_fr;
    if (!candidate.summary_fr && !candidate.summary_original && candidate.type === 'film' && !candidate.detailed) {
      try { if (await loadFilmDetails(candidate, signal)) posterBox.replaceChildren(poster(candidate)); } catch (error) { if (isAbort(error)) throw error; }
    }
    if (candidate.summary_fr) return candidate.summary_fr;
    const original = candidate.summary_original;
    if (!original) return '';
    if (!looksEnglish(original)) return original;
    try { return await translateToFrench(twoSentences(original), signal); } catch (error) { if (isAbort(error)) throw error; return original; }
  }

  function paint(media, summary) {
    const text = twoSentences(summary);
    const tagline = media?.tagline || '';
    pitch.replaceChildren(...(tagline || text
      ? [...(tagline ? [h('p', { class: 'sugg__tagline' }, tagline)] : []), ...(text ? [h('p', {}, text)] : [])]
      : [h('p', { class: 'muted' }, 'Pas de résumé disponible.')]));
    if (media?.runtime) paintMeta(candidate.runtime || media.runtime);
    trailer = media?.trailer || null;
    play.hidden = !trailer;
  }

  async function fill() {
    let media = available() ? cachedMedia(candidate) : null;
    if (!media && available()) media = await mediaOf(candidate).catch(() => null);
    if (signal.aborted) return;
    // le résumé français de TMDB est écrit pour donner envie ; sinon celui que le site connaît
    const summary = media?.overview || await ownSummary();
    if (!signal.aborted) paint(media, summary);
  }
  fill().catch((error) => { if (!isAbort(error)) paint(null, candidate.summary_fr || candidate.summary_original || ''); });

  // « Léo lui a mis 4,5 » : seulement pour une note d'ami de 4 étoiles ou plus
  if (state.v4) {
    friendsRatings(candidate.source, candidate.source_id).then((rows) => {
      const best = bestFriendNote(rows);
      if (!best || signal.aborted) return;
      friendLine.textContent = `${best.pseudo} lui a mis ${formatRating(best.rating)}.`;
      friendLine.hidden = false;
      whyBox.hidden = false;
    }).catch(() => {});
  }

  document.body.append(modal);
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.focus({ preventScroll: true });
  return { close: shut };
}
