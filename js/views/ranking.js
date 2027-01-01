// ============================================================================
//  « Affiner mon classement » (V7, mission 6) : l'affichage.
//   - refinePrompt : petit encadré sobre sous les étoiles, juste après une note
//     (« Tu as préféré lequel ? »), 3 questions au plus, bouton « Passer »,
//     lien « Ne plus proposer » (désactivable aussi sur la page) ;
//   - renderRanking : la page #/classement (Réglages > Mes contenus, et lien
//     depuis la Collection) : chaque note, ses œuvres dans l'ordre, un bouton
//     « Affiner » par note, et une recherche pour replacer une œuvre à la main.
//  Les règles (dichotomie, rangement) sont dans js/ranking.js ; le classement
//  est gardé dans mes préférences (aucune migration à coller).
// ============================================================================
import { h, icon, toast, normalize } from '../utils.js';
import { state, collection, savePrefs } from '../store.js';
import { formatRating } from '../rating.js';
import { poster, pageHeader, emptyState, itemUrl } from '../ui/cards.js';
import {
  bucketKey, workKey, readClassement, refineEnabled, bucketEntries, refineCandidates,
  startRefine, nextQuestion, answer, placed, withBucket,
} from '../ranking.js';

const kindWord = (type, n) => (type === 'serie' ? (n > 1 ? 'séries' : 'série') : (n > 1 ? 'films' : 'film'));
const ordinal = (n) => (n === 1 ? '1re' : `${n}e`);

/** Enregistre le nouvel ordre d'une case. */
function saveBucket(type, rating, keys) {
  const next = withBucket(readClassement(state.prefs), type, rating, keys);
  return savePrefs({ classement: next });
}

/**
 * Le questionnaire « tu as préféré lequel ? » pour placer UNE œuvre dans sa case.
 *   entry : l'œuvre à placer ({ item, rating }) ; onEnd(résumé | null) : fini (null = passé)
 * Renvoie l'élément, ou null s'il n'y a personne à qui la comparer.
 */
export function refineQuiz(entry, { onEnd = () => {}, compact = false } = {}) {
  const { item } = entry;
  const type = item.type === 'serie' ? 'serie' : 'film';
  const rating = entry.rating;
  const classement = readClassement(state.prefs);
  const ordered = bucketEntries(collection(), type, rating, classement);
  const key = workKey(item);
  const others = refineCandidates(ordered, classement, type, rating, key);
  if (!others.length) return null;
  const byKey = new Map(ordered.map((e) => [workKey(e.item), e.item]));
  let st = startRefine(key, others);
  const compared = new Set(); // œuvres vraiment montrées

  const choices = h('div', { class: 'refine__choices' });
  const step = h('span', { class: 'refine__step' });
  const skip = h('button', { class: 'btn btn--small refine__skip', type: 'button' }, 'Passer');
  const box = h('section', { class: `refine${compact ? ' refine--compact' : ''}`, 'aria-label': 'Affiner mon classement' },
    h('div', { class: 'refine__head' },
      h('p', { class: 'refine__title' }, 'Tu as préféré lequel ?'),
      step),
    h('p', { class: 'refine__sub muted' }, `Pour départager tes ${kindWord(type, 2)} à ${formatRating(rating)} ★. Facultatif.`),
    choices,
    h('div', { class: 'refine__foot' }, skip));

  const choice = (work, preferNew) => h('button', { class: 'refine__choice', type: 'button', onClick: () => pick(preferNew) },
    h('span', { class: 'refine__poster' }, poster(work, { lazy: false })),
    h('span', { class: 'refine__name' }, work.title),
    ...(work.year ? [h('span', { class: 'refine__year muted' }, String(work.year))] : []));

  function draw() {
    const otherKey = nextQuestion(st);
    const other = byKey.get(otherKey);
    step.textContent = `${st.asked + 1} / ${Math.min(st.max, Math.ceil(Math.log2(st.others.length + 1)))}`;
    choices.replaceChildren(choice(item, true), h('span', { class: 'refine__or', 'aria-hidden': 'true' }, 'ou'), choice(other, false));
    choices.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
  }

  async function pick(preferNew) {
    compared.add(nextQuestion(st));
    st = answer(st, preferNew);
    if (nextQuestion(st)) { draw(); return; }
    // fini : la case est rangée (les œuvres jamais comparées restent après, non classées)
    const listed = new Set(classement[bucketKey(type, rating)] || []);
    const list = placed(st).filter((k) => k === key || listed.has(k) || compared.has(k));
    choices.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await saveBucket(type, rating, list);
      const rank = bucketEntries(collection(), type, rating, readClassement(state.prefs)).findIndex((e) => workKey(e.item) === key) + 1;
      const total = ordered.length;
      onEnd({ rank, total, text: `${ordinal(rank)} sur ${total} de tes ${kindWord(type, total)} à ${formatRating(rating)} ★` });
    } catch (error) {
      toast(`Classement non enregistré : ${error.message}`, 'error');
      onEnd(null);
    }
  }
  skip.addEventListener('click', () => onEnd(null));
  draw();
  return box;
}

/**
 * Encadré proposé juste après avoir noté une œuvre entière (fiche) : null si l'option est
 * désactivée ou s'il n'y a aucune autre œuvre de même type et de même note.
 */
export function refinePrompt(item, rating) {
  if (!refineEnabled(state.prefs) || rating == null) return null;
  const entry = collection().find((e) => e.item.source === item.source && e.item.source_id === item.source_id);
  if (!entry || entry.basis !== 'direct' || entry.rating !== Number(rating)) return null;
  const wrap = h('div', { class: 'refine-wrap' });
  const leave = () => {
    if (!wrap.isConnected) return;
    const gone = wrap.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in' });
    if (gone) gone.finished.then(() => wrap.remove(), () => wrap.remove()); else wrap.remove();
  };
  const quiz = refineQuiz(entry, {
    onEnd: (result) => {
      if (!result) { leave(); return; }
      wrap.replaceChildren(h('p', { class: 'refine__done' }, icon('check', 16), `Classé ${result.text}.`,
        h('a', { class: 'link link--small', href: '#/classement' }, 'Mon classement')));
      setTimeout(leave, 6000);
    },
  });
  if (!quiz) return null;
  const off = h('button', { class: 'link link--small refine__off', type: 'button' }, 'Ne plus proposer');
  off.addEventListener('click', async () => {
    leave();
    try { await savePrefs({ refine_off: true }); toast('Ne sera plus proposé. Tu peux le réactiver dans Réglages > Mon classement.'); } catch (error) { toast(error.message, 'error'); }
  });
  quiz.querySelector('.refine__foot').append(off);
  wrap.append(quiz);
  return wrap;
}

// ============================================================================
//  Page « Affiner mon classement » (#/classement)
// ============================================================================
const pageState = { type: 'film' };

export function renderRanking(root) {
  // option : proposer d'affiner après chaque note
  const toggle = h('input', { type: 'checkbox', class: 'switch__input', id: 'pref-refine', checked: refineEnabled(state.prefs) || null });
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    try { await savePrefs({ refine_off: !toggle.checked }); toast(toggle.checked ? 'Proposé après chaque note' : 'Plus proposé après une note'); } catch (error) { toggle.checked = !toggle.checked; toast(error.message, 'error'); }
    toggle.disabled = false;
  });
  const option = h('section', { class: 'panel' }, h('div', { class: 'switches' }, h('label', { class: 'switch privacy__row', for: 'pref-refine' },
    h('span', { class: 'privacy__text' }, h('strong', {}, 'Proposer après chaque note'),
      h('span', { class: 'muted' }, 'Après une note, 2 ou 3 questions « tu as préféré lequel ? » parmi tes œuvres de même note. Toujours facultatif.')),
    toggle, h('span', { class: 'switch__track', 'aria-hidden': 'true' }))));

  const types = [['film', 'Films'], ['serie', 'Séries']].map(([value, label]) => h('button', {
    class: 'segmented__btn', type: 'button', 'aria-pressed': String(pageState.type === value),
    onClick: () => { pageState.type = value; types.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === label))); draw(); },
  }, label));
  const search = h('input', { class: 'input input--search', type: 'search', placeholder: 'Replacer une œuvre : cherche son titre', 'aria-label': 'Replacer une œuvre à la main' });
  const found = h('div', { class: 'rank-found' });
  const zone = h('div', { class: 'rank-zone' }); // questionnaire en cours (en haut, bien visible)
  const buckets = h('div', { class: 'rank-buckets' });

  const direct = () => collection().filter((e) => e.basis === 'direct' && e.rating != null);

  /** Lance le questionnaire pour une œuvre, en haut de la page. */
  function runQuiz(entry) {
    const quiz = refineQuiz(entry, {
      onEnd: (result) => {
        zone.replaceChildren(...(result ? [h('p', { class: 'refine__done' }, icon('check', 16), `« ${entry.item.title} » : ${result.text}.`)] : []));
        draw();
      },
    });
    if (!quiz) { toast('Aucune autre œuvre de même note pour la départager.'); return; }
    zone.replaceChildren(h('p', { class: 'rank-zone__about' }, `Placer « ${entry.item.title} »`), quiz);
    zone.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  search.addEventListener('input', () => {
    const needle = normalize(search.value.trim());
    if (needle.length < 2) { found.replaceChildren(); return; }
    const hits = direct().filter((e) => normalize(e.item.title).includes(needle)).slice(0, 6);
    found.replaceChildren(...(hits.length
      ? hits.map((e) => h('button', { class: 'rank-found__hit', type: 'button', onClick: () => { search.value = ''; found.replaceChildren(); runQuiz(e); } },
        h('span', {}, e.item.title), h('span', { class: 'muted' }, `${formatRating(e.rating)} ★`)))
      : [h('p', { class: 'muted' }, 'Aucune œuvre notée ne correspond.')]));
  });

  function draw() {
    const classement = readClassement(state.prefs);
    const all = direct().filter((e) => (e.item.type === 'serie') === (pageState.type === 'serie'));
    const notes = [...new Set(all.map((e) => e.rating))].sort((a, b) => b - a);
    const blocks = notes.map((rating) => {
      const ordered = bucketEntries(all, pageState.type, rating, classement);
      if (ordered.length < 2) return null;
      const listed = new Set(classement[`${pageState.type}|${rating}`] || []);
      const next = ordered.find((e) => !listed.has(workKey(e.item)));
      const refine = h('button', { class: 'btn btn--small', type: 'button', disabled: !next || null, onClick: () => next && runQuiz(next) }, next ? 'Affiner' : 'Tout est classé');
      return h('section', { class: 'panel rank-bucket' },
        h('div', { class: 'rank-bucket__head' },
          h('h2', { class: 'panel__title' }, `${formatRating(rating)} ★`),
          h('span', { class: 'muted' }, `${ordered.length} ${kindWord(pageState.type, ordered.length)}`),
          refine),
        h('ol', { class: 'rank-list' }, ordered.map((e, i) => h('li', { class: `rank-row${listed.has(workKey(e.item)) ? '' : ' is-unranked'}` },
          h('span', { class: 'rank-row__num' }, listed.has(workKey(e.item)) ? String(i + 1) : '–'),
          h('a', { class: 'rank-row__link', href: itemUrl(e.item) },
            h('span', { class: 'rank-row__poster' }, poster(e.item)),
            h('span', { class: 'rank-row__title' }, e.item.title),
            ...(e.item.year ? [h('span', { class: 'muted' }, String(e.item.year))] : []))))));
    }).filter(Boolean);
    buckets.replaceChildren(...(blocks.length ? blocks : [emptyState({
      iconName: 'list',
      title: 'Rien à départager pour l’instant',
      text: `Dès que deux de tes ${kindWord(pageState.type, 2)} auront la même note, tu pourras dire lequel tu as préféré.`,
    })]));
  }

  root.replaceChildren(
    pageHeader('Affiner mon classement', 'Départage les œuvres qui ont la même note. Les non classées (–) viennent après, de la plus récente à la plus ancienne.', ['#/reglages', 'Réglages']),
    option,
    h('div', { class: 'toolbar' }, h('div', { class: 'toolbar__row' },
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Type d’œuvre' }, types), search)),
    found, zone, buckets);
  draw();
  return () => {};
}
