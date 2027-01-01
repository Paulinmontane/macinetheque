// ============================================================================
//  Fenêtre de notation rapide (« Déjà vu → noter ») : étoiles, commentaire et
//  date de visionnage, sans quitter la page. Pour une série, on choisit ce
//  qu'on note : la série entière, une saison ou un épisode.
// ============================================================================
import { h, icon, isAbort, todayISO } from '../utils.js';
import { vanish } from './motion.js';
import { state, saveRating, deleteRating, findItem, findSameWork, ratingsOf, getRating } from '../store.js';
import { loadSeries } from '../catalog.js';
import { seasonTitle } from '../anime.js';
import { starInput } from './stars.js';
import { datePicker } from './datepicker.js';
import { showSaved, showFailed, levelLabel } from './confirm.js';
import { typeLabel } from './cards.js';
import { withWhere } from './withwhere.js';

/**
 * Ouvre la fenêtre pour `item` (une œuvre au format du site).
 * `onSaved({ rating })` est appelée une fois la note enregistrée (sans argument après « Annuler »).
 * Ce qui est déjà noté (note, avis, date) est toujours repris, et seul ce qui est changé est enregistré.
 * Pour la visite de départ :
 *   prefill    : l'œuvre est aussi reconnue sous une autre source (même titre, même année) ;
 *   needRating : « Enregistrer » attend une note ;
 *   hint       : petite phrase sous les étoiles ;  onError : l'enregistrement a échoué.
 */
// origin (V7, mission 6) : bouton ou affiche d'où vient la demande → coche, et affiche qui file vers la Collection
export function openQuickRate(item, { onSaved = () => {}, origin = null, prefill = false, needRating = false, hint = null, onError = () => {} } = {}) {
  const controller = new AbortController();
  let rating = null;
  let level = 'serie'; // 'serie' | 'saison' | 'episode'
  let seasons = null; // saisons de la série (chargées à l'ouverture)
  let show = null; // la série chargée : les numéros proposés sont ceux de SA numérotation

  const stars = starInput({ value: null, label: `Note de ${item.title}`, size: 'lg', onChange: (n) => { rating = n; syncSave(); } });
  let dateChosen = false; // (sinon : la date déjà enregistrée, ou aujourd'hui)
  const date = datePicker({ onChange: () => { dateChosen = true; } }); // pré-rempli avec la date du jour
  const comment = h('textarea', { class: 'input input--area', rows: 3, maxlength: 5000, placeholder: 'Ton avis (facultatif)', 'aria-label': 'Commentaire' });
  // « avec qui, où » (V8) : facultatif, replié ; seulement pour l'œuvre entière
  const mine = prefill ? findSameWork(item) : findItem(item.source, String(item.source_id));
  const company = state.potes ? withWhere({ value: (mine && getRating(mine.id)) || {} }) : null;
  const shownCompany = company ? JSON.stringify(company.getValue()) : '';
  const save = h('button', { class: 'btn btn--primary', type: 'button' }, 'Enregistrer');
  const cancel = h('button', { class: 'btn', type: 'button' }, 'Annuler');
  const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));

  // ---- série : choix du niveau à noter
  const seasonSelect = h('select', { class: 'select', 'aria-label': 'Saison', hidden: true });
  const episodeSelect = h('select', { class: 'select', 'aria-label': 'Épisode', hidden: true });
  const levelNote = h('p', { class: 'muted', hidden: true });
  const levelButtons = [['serie', 'La série'], ['saison', 'Une saison'], ['episode', 'Un épisode']].map(([value, label]) =>
    h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(value === 'serie'), dataset: { level: value }, onClick: () => setLevel(value) }, label));

  function syncSave() {
    save.disabled = (level !== 'serie' && !seasons?.length) || (needRating && !rating);
  }
  let filled = false; // les champs montrent une note déjà enregistrée
  /** Ce qui est déjà noté pour le niveau choisi (ou null). */
  function existing() {
    if (!mine || (level !== 'serie' && !seasons?.length)) return null;
    return getRating(mine.id, level === 'serie' ? null : Number(seasonSelect.value), level === 'episode' ? Number(episodeSelect.value) : null);
  }
  /** L'affiche dans la fenêtre. */
  function showExisting() {
    const row = existing();
    dateChosen = false;
    if (row) {
      rating = row.rating ?? null;
      stars.setValue(rating);
      comment.value = row.comment || '';
      date.setValue(row.watched_on ?? null);
      filled = true;
    } else if (filled) { // on change de niveau : rien de l'ancien ne doit suivre
      rating = null;
      stars.setValue(null);
      comment.value = '';
      date.setValue(todayISO());
      filled = false;
    }
    syncSave();
  }

  function fillEpisodes() {
    const season = seasons?.find((s) => String(s.number) === seasonSelect.value);
    episodeSelect.replaceChildren(...(season?.episodes || []).map((ep) => h('option', { value: ep.number }, `Épisode ${ep.number} — ${ep.title}`)));
  }
  function setLevel(next) {
    level = next;
    levelButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.level === level)));
    const needsSeasons = level !== 'serie';
    seasonSelect.hidden = !needsSeasons || !seasons?.length;
    episodeSelect.hidden = level !== 'episode' || !seasons?.length;
    if (company) company.hidden = needsSeasons;
    levelNote.hidden = !needsSeasons || !!seasons?.length;
    levelNote.textContent = seasons === null ? 'Chargement des saisons…' : 'Les saisons ne peuvent pas être chargées pour le moment : note la série entière, ou réessaie plus tard.';
    syncSave();
    showExisting();
  }
  seasonSelect.addEventListener('change', () => { fillEpisodes(); showExisting(); });
  episodeSelect.addEventListener('change', showExisting);

  if (item.type === 'serie') {
    loadSeries(item.source_id, controller.signal).then((loaded) => {
      show = loaded;
      seasons = show.seasons || [];
      seasonSelect.replaceChildren(...seasons.map((s) => h('option', { value: s.number }, seasonTitle(seasons, s))));
      fillEpisodes();
      setLevel(level);
    }).catch((error) => { if (!isAbort(error)) { seasons = []; setLevel(level); } });
  }

  // ---- enregistrement
  async function submit() {
    let target = {};
    let runtime;
    if (item.type === 'serie' && level !== 'serie') {
      const season = seasons.find((s) => String(s.number) === seasonSelect.value);
      target = { season: season.number };
      if (level === 'episode') {
        const episode = season.episodes.find((ep) => String(ep.number) === episodeSelect.value);
        target.episode = episode.number;
        runtime = episode.runtime ?? undefined;
      }
    }
    save.disabled = true;
    const known = findItem(item.source, String(item.source_id));
    const isNew = !known || !ratingsOf(known.id).length; // l'œuvre entre dans ma collection
    const poster = origin?.closest?.('.reco, .card, .duo__card, article, li')?.querySelector('.poster') || (origin?.classList?.contains('poster') ? origin : null);
    try {
      // seulement ce qui a changé : ce qui a pu être écrit ailleurs entre-temps (avis, date) reste
      const row = existing();
      const text = comment.value.trim() || null;
      // (série : la numérotation des numéros choisis est retenue avec eux)
      const work = show && target.season != null ? { ...item, numbering: show.numbering, seasons: show.seasons } : item;
      const result = await saveRating(work, target, {
        ...(!row || rating !== (row.rating ?? null) ? { rating } : {}),
        ...(text !== (row?.comment ?? null) ? { comment: text } : {}),
        ...(dateChosen ? { watched_on: date.getValue() } : {}),
        ...(runtime !== undefined ? { runtime } : {}),
        ...(company && target.season == null && JSON.stringify(company.getValue()) !== shownCompany ? company.getValue() : {}),
      });
      shut();
      const done = { rating };
      showSaved({
        label: isNew ? 'Ajouté à ta collection' : rating ? 'Note enregistrée' : 'Marqué comme vu', title: item.title,
        detail: levelLabel(target.season ?? null, target.episode ?? null), rating, short: !rating,
        work: target.season == null && rating ? item : null, // V9 : notes des amis
        from: origin, poster, to: isNew ? 'collection' : null,
        // « Annuler » : seulement pour une œuvre qui vient d'entrer (elle en ressort)
        onUndo: isNew && !result?.offline ? async () => { const saved = findItem(item.source, String(item.source_id)); if (saved) await deleteRating(saved.id, target.season ?? null, target.episode ?? null); onSaved(); } : null,
      });
      onSaved(done);
    } catch (error) {
      console.error(error);
      save.disabled = false;
      onError(error);
      // la fenêtre reste ouverte : rien de ce qui a été saisi n'est perdu
      showFailed({ message: /futur/.test(error.message) ? error.message : '', onRetry: submit });
    }
  }

  const panel = h('div', { class: 'modal__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Noter ${item.title}` },
    h('div', { class: 'modal__head' },
      h('div', {},
        h('h2', { class: 'modal__title' }, item.title),
        h('p', { class: 'modal__sub' }, [typeLabel(item), item.year].filter(Boolean).join(' · '))),
      close),
    item.type === 'serie' && h('div', { class: 'modal__levels' },
      h('span', { class: 'field__label' }, 'Je note'),
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Ce que je note' }, levelButtons),
      h('div', { class: 'modal__selects' }, seasonSelect, episodeSelect),
      levelNote),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, needRating ? 'Ma note' : 'Ma note (facultative)'), h('div', { class: 'modal__stars' }, stars), ...(hint ? [h('p', { class: 'visit__hint' }, hint)] : [])),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Vu le'), date),
    h('label', { class: 'field' }, h('span', { class: 'field__label' }, 'Commentaire'), comment),
    ...(company ? [company] : []),
    h('div', { class: 'modal__foot' }, cancel, save));
  const modal = h('div', { class: 'modal' }, panel);

  function shut() {
    controller.abort();
    document.removeEventListener('keydown', onKey);
    vanish(modal);
  }
  // Échap ferme la fenêtre, sauf si l'écran de confirmation est par-dessus.
  const onKey = (event) => { if (event.key === 'Escape' && !document.querySelector('.confirm')) shut(); };
  document.addEventListener('keydown', onKey);
  modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
  cancel.addEventListener('click', shut);
  close.addEventListener('click', shut);
  save.addEventListener('click', submit);

  document.body.append(modal);
  syncSave();
  showExisting();
  requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
  panel.tabIndex = -1;
  panel.focus({ preventScroll: true }); // (pas sur une étoile : elle paraîtrait déjà choisie)
  return { close: shut };
}
