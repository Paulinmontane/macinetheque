// ============================================================================
//  Page « Explorer » (onglet de « Pour toi », idées bonus de la V6) : des idées rangées autrement.
//    - Ta playlist du week-end (3 œuvres variées : film court, grand film, série), la même toute la
//      semaine, renouvelée chaque vendredi (gardée dans mes réglages : la même sur tous mes appareils) ;
//    - La suite de ce que tu regardes : prochain épisode de mes séries en cours, suites, préquelles
//      et sagas des films que j'ai aimés (Wikidata) ;
//    - Pépites par pays / époque : « Cinéma coréen que tu pourrais aimer », « Classiques des années 70 » ;
//    - Rattrapage : « Il te reste 3 films de Christopher Nolan à voir » (filmographies Wikidata) ;
//    - un lien vers « Mes goûts ».
//  Tout part des suggestions déjà calculées (« Pour toi ») et de sources gratuites ; chaque section
//  est indépendante : si Wikidata ne répond pas, les autres s'affichent quand même. Aucune clé TMDB n'est
//  nécessaire. Les sections qui demandent des requêtes ne se remplissent qu'en arrivant à l'écran.
// ============================================================================
import { h, icon, isAbort, keepRead, keepWrite, normalize } from '../utils.js';
import { state, collection, ratingsOf, isInWatchlist, addToWatchlist, savePrefs, reloadPrefs } from '../store.js';
import { cachedSuggestions, loadSuggestions } from '../reco/engine.js';
import { attendre, classer, gouts, montrer } from '../moteur.js';
import { MIN_RATED } from '../reco/profile.js';
import {
  weekendKey, weekendPicks, lightCandidate, remainingWorks, catchUpTitle, sagaPicks, sagaLabel,
} from '../reco/bonus.js';
import { getFilmsFacts, sagasOf } from '../api/wikidata.js';
import { getFilmography } from '../api/people.js';
import { upNext, loadStartedShows } from './resume.js';
import { remember, thumbnail } from '../catalog.js';
import { poster, typeLabel, itemUrl, pageHeader } from '../ui/cards.js';
import { openQuickRate } from '../ui/quickrate.js';
import { showWatchAdded, startWatchAdded, showFailed } from '../ui/confirm.js';
import { onPageRefresh } from '../live.js';

const keyOf = (work) => `${work.source}:${work.source_id}`;
const qidOfItem = (item) => item.wikidata_id || (item.source === 'wikidata' ? item.source_id : null);

/** Ce que j'ai déjà vu (une note ou un visionnage), mis « à voir » ou refusé : pour ne pas le reproposer. */
function knownIndex() {
  const seen = new Set(); // qid, « source:id », « type|titre|année »
  const planned = new Set();
  for (const item of state.items.values()) {
    const keys = [keyOf(item), qidOfItem(item), `${item.type}|${normalize(item.title)}|${item.year || ''}`].filter(Boolean);
    const target = ratingsOf(item.id).length ? seen : isInWatchlist(item.id) ? planned : null;
    if (target) keys.forEach((k) => target.add(k));
  }
  for (const key of state.dismissed.keys()) seen.add(key);
  const has = (set, work) => set.has(keyOf(work)) || (work.wikidata_id && set.has(work.wikidata_id)) || (work.source === 'wikidata' && set.has(work.source_id))
    || set.has(`${work.type}|${normalize(work.title)}|${work.year || ''}`);
  return { isSeen: (work) => has(seen, work), isPlanned: (work) => has(planned, work) };
}

export function renderExplorer(root) {
  const controller = new AbortController();
  const { signal } = controller;
  const weekendBox = h('section', { class: 'explore-section weekend', 'aria-label': 'Ta playlist du week-end' });
  const nextBox = h('div', { class: 'reco-rows explore-next' });
  const facetsBox = h('div', { class: 'reco-rows explore-facets' });
  const catchBox = h('div', { class: 'reco-rows explore-catch' });
  const note = h('p', { class: 'reco-note explore-note', 'aria-live': 'polite' });
  root.replaceChildren(
    pageHeader('Explorer', 'Ton week-end, la suite de ce que tu regardes, tes pépites et tes personnes préférées.'),
    note, weekendBox, nextBox, facetsBox, catchBox,
    h('a', { class: 'explore-map', href: '#/gouts' },
      icon('chart', 20),
      h('span', {}, h('strong', {}, 'Mes goûts'), h('span', { class: 'muted' }, 'Ce qui compte dans tes suggestions, et ce que tu veux en retirer.')),
      icon('chevron', 18)));

  // ------------------------------------------------------------ petites briques d'affichage
  /** Une vignette : affiche (complétée par Wikipédia en arrivant à l'écran), titre, ligne d'infos. */
  function tile(work, meta, { badge = '' } = {}) {
    remember(work);
    const box = h('span', { class: 'reco-tile__poster' }, poster(work));
    const node = h('a', { class: 'reco-tile', href: itemUrl(work), dataset: { key: keyOf(work) } },
      box,
      h('span', { class: 'reco-tile__title' }, work.title),
      h('span', { class: 'reco-tile__meta' }, meta),
      ...(badge ? [h('span', { class: 'reco-tile__badge' }, badge)] : []));
    if (!work.thumb_url && !work.poster_url && work.wiki) {
      whenVisible(node, () => thumbnail(work, signal).then((url) => { if (url) { work.thumb_url = url; box.replaceChildren(poster(work)); } }).catch(() => {}));
    }
    return node;
  }
  /** Une rangée d'affiches (mêmes styles que les rangées de « Pour toi »). */
  function rowNode(id, title, tiles, sub = '') {
    return h('section', { class: 'reco-row', dataset: { row: id }, 'aria-label': title },
      h('h2', { class: 'reco-row__title' }, title),
      ...(sub ? [h('p', { class: 'reco-row__sub' }, sub)] : []),
      h('div', { class: 'reco-row__scroll' }, tiles));
  }
  const wait = (box, text) => box.replaceChildren(h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), text));

  // les sections « à requêtes » ne partent qu'en arrivant à l'écran
  const jobs = new WeakMap();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      jobs.get(entry.target)?.();
    }
  }, { rootMargin: '300px' });
  function whenVisible(node, job) { jobs.set(node, job); observer.observe(node); }

  // ------------------------------------------------------------ suggestions (point de départ)
  let ranked = null;
  async function loadRanked({ force = false } = {}) {
    const cached = force ? null : await cachedSuggestions();
    if (signal.aborted) return;
    if (!cached) note.replaceChildren(h('span', { class: 'spinner' }), 'Je prépare des idées d’après tes goûts…');
    try {
      const { candidates } = cached || await loadSuggestions({ signal });
      ranked = await attendre(classer(candidates));
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      note.textContent = 'Les sources ne répondent pas pour le moment : réessaie dans un instant.';
      return;
    }
    if (signal.aborted) return;
    note.textContent = '';
    drawWeekend();
    drawFacets();
  }

  // ------------------------------------------------------------ 7. playlist du week-end
  const week = weekendKey();
  const localKey = () => `macinetheque:weekend:${state.user?.id || ''}`;
  const storedWeekend = () => (state.v4 ? state.prefs?.weekend : keepRead(localKey())?.value) || null;
  async function storeWeekend(value) {
    if (!state.v4) { keepWrite(localKey(), value); return; }
    try {
      // déjà choisie cette semaine sur un autre appareil : on garde celle-là (la même partout)
      const online = (await reloadPrefs())?.weekend;
      if (online?.week === value.week && online.picks?.length) { if (!signal.aborted) drawWeekend(); return; }
      await savePrefs({ weekend: value });
    } catch { keepWrite(localKey(), value); /* réseau : gardée au moins ici */ }
  }
  function drawWeekend() {
    let stored = storedWeekend();
    if ((!stored || stored.week !== week || !stored.picks?.length) && ranked) {
      const picks = weekendPicks(ranked.vue().list, week).map((p) => ({ slot: p.slot, label: p.label, candidate: lightCandidate(p.entry.candidate), reason: p.entry.reasons?.[0]?.text || '' }));
      if (picks.length) { stored = { week, picks }; storeWeekend(stored); }
    }
    if (!stored || stored.week !== week || !stored.picks?.length) {
      weekendBox.replaceChildren();
      return;
    }
    const known = knownIndex();
    const [y, m, d] = week.split('-').map(Number);
    const since = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d));
    weekendBox.replaceChildren(
      h('div', { class: 'explore-head' },
        h('h2', { class: 'explore-title' }, 'Ta playlist du week-end'),
        h('p', { class: 'muted' }, `Trois idées variées depuis le vendredi ${since}. Nouvelle playlist chaque vendredi.`)),
      h('div', { class: 'weekend__grid' }, stored.picks.map((pick) => weekendCard(pick, known))));
  }
  function weekendCard(pick, known) {
    const work = pick.candidate;
    remember(work);
    const seen = known.isSeen(work);
    const actions = h('div', { class: 'weekend__actions' });
    const paintActions = () => {
      const k = knownIndex();
      if (k.isSeen(work)) { actions.replaceChildren(h('span', { class: 'weekend__done' }, icon('check', 16), 'Vu')); return; }
      const rate = h('button', { class: 'btn btn--small btn--primary', type: 'button', onClick: () => openQuickRate({ ...work, credits_at: null }, { onSaved: paintActions }) }, 'Déjà vu → noter');
      const later = k.isPlanned(work) ? h('span', { class: 'weekend__done' }, icon('bookmark', 16), 'Dans ta liste')
        : h('button', { class: 'btn btn--small', type: 'button', onClick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          const started = startWatchAdded(button); // coche et affiche qui file dès le toucher (après la V7)
          try { await addToWatchlist({ ...work, credits_at: null }); showWatchAdded(work, button, { onUndone: paintActions, started }); paintActions(); } catch { started?.cancel(); showFailed({}); paintActions(); }
        } }, icon('bookmark', 16), 'À voir');
      actions.replaceChildren(rate, later);
    };
    paintActions();
    const runtime = work.runtime > 0 ? (work.type === 'serie' ? `${work.runtime} min / épisode` : `${work.runtime} min`) : '';
    return h('article', { class: `weekend__card${seen ? ' is-done' : ''}`, dataset: { slot: pick.slot } },
      h('span', { class: 'weekend__slot' }, pick.label),
      h('a', { class: 'weekend__poster', href: itemUrl(work), tabindex: '-1', 'aria-hidden': 'true' }, poster(work)),
      h('div', { class: 'weekend__body' },
        h('h3', { class: 'weekend__title' }, h('a', { href: itemUrl(work) }, work.title)),
        h('p', { class: 'weekend__meta muted' }, [typeLabel(work), work.year, runtime, (work.genres || [])[0]].filter(Boolean).join(' · ')),
        ...(pick.reason ? [h('p', { class: 'weekend__why' }, pick.reason.charAt(0).toUpperCase() + pick.reason.slice(1))] : []),
        actions));
  }

  // ------------------------------------------------------------ 2. la suite de ce que tu regardes
  function drawNext() {
    // (les dates de diffusion viennent de TVMaze : la rangée se complète à mesure que les séries arrivent)
    const seriesBox = h('div', { class: 'explore-series' });
    const paintSeries = () => {
      const series = upNext().slice(0, 12).map(({ item, code, newSeason }) =>
        tile(item, `${newSeason ? 'Nouvelle saison' : 'Épisode suivant'} : ${code}`, { badge: newSeason ? 'Nouveau' : '' }));
      seriesBox.replaceChildren(...(series.length ? [rowNode('suite-series', 'Reprends tes séries', series, 'Le prochain épisode de tes séries en cours, déjà sorti.')] : []));
    };
    paintSeries();
    const sagaRow = h('div', { class: 'explore-sagas' });
    nextBox.replaceChildren(
      h('h2', { class: 'explore-title' }, 'La suite de ce que tu regardes'),
      seriesBox, sagaRow);
    whenVisible(sagaRow, () => drawSagas(sagaRow, () => !seriesBox.children.length));
    loadStartedShows(() => seriesBox.isConnected && !signal.aborted, paintSeries);
  }
  async function drawSagas(box, nothingElse) {
    // mes films aimés (4★ ou plus), avec leur identifiant Wikidata : les mieux notés et les plus récents d'abord
    const liked = collection()
      .filter((e) => e.item.type === 'film' && e.rating >= 4 && qidOfItem(e.item))
      .sort((a, b) => b.rating - a.rating || String(b.lastWatched).localeCompare(String(a.lastWatched)))
      .slice(0, 40);
    if (!liked.length) { if (nothingElse()) nextBox.replaceChildren(); return; }
    wait(box, 'Recherche des suites et des sagas de tes films préférés…');
    try {
      const titles = new Map(liked.map((e) => [qidOfItem(e.item), e.item.title]));
      const known = knownIndex();
      const links = await sagasOf([...titles.keys()], signal);
      const picks = sagaPicks(links, titles, (qid) => known.isSeen({ source: 'wikidata', source_id: qid, wikidata_id: qid }) || known.isPlanned({ source: 'wikidata', source_id: qid, wikidata_id: qid }));
      const facts = picks.length ? await getFilmsFacts(picks.map((p) => p.qid), signal, { keep: true }) : new Map();
      if (signal.aborted) return;
      const tiles = picks.map((pick) => {
        const fact = facts.get(pick.qid);
        if (!fact?.title) return null;
        const work = { source: 'wikidata', source_id: pick.qid, wikidata_id: pick.qid, type: 'film', title: fact.title, year: fact.year, genres: fact.genres, countries: fact.countries, runtime: fact.runtime, poster_url: fact.commonsImage, thumb_url: fact.commonsImage, wiki: fact.wiki };
        if (known.isSeen(work)) return null; // (vu sous un autre identifiant, ex. depuis iTunes)
        return tile(work, [fact.year, sagaLabel(pick)].filter(Boolean).join(' · '));
      }).filter(Boolean);
      if (!tiles.length) { box.replaceChildren(); if (nothingElse()) nextBox.replaceChildren(); return; }
      box.replaceChildren(rowNode('suite-films', 'Suites et sagas de tes films préférés', tiles));
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      box.replaceChildren(h('p', { class: 'muted' }, 'Les suites et sagas ne sont pas disponibles pour le moment (Wikidata ne répond pas).'));
    }
  }

  // ------------------------------------------------------------ 5. pépites par pays / époque
  function drawFacets() {
    if (!ranked) return;
    const rows = ranked.facets;
    facetsBox.replaceChildren(...rows.map((row) => rowNode(row.id, row.title, row.entries.map(({ candidate }) =>
      tile(candidate, [candidate.year, (candidate.genres || [])[0]].filter(Boolean).join(' · '))),
    row.kind === 'country' ? `D’après les films de ce pays que tu as aimés.` : `D’après tes films préférés de cette époque.`)));
  }

  // ------------------------------------------------------------ 9. rattrapage
  const drawCatchUp = () => montrer(gouts(), { remplacer: false, afficher: (tastes) => { if (!signal.aborted) paintCatchUp(tastes); } });
  function paintCatchUp(profile) {
    // mes 3 réalisateurs et mes 3 acteurs préférés
    const people = ['realisateur', 'acteur'].flatMap((role) => profile.personnes.filter((person) => person.role === role).slice(0, 3));
    if (profile.rated < MIN_RATED || !people.length) { catchBox.replaceChildren(); return; }
    const holder = h('div', { class: 'explore-catch__rows' });
    catchBox.replaceChildren(h('h2', { class: 'explore-title' }, 'Rattrapage'), holder);
    whenVisible(holder, () => fillCatchUp(holder, people));
  }
  async function fillCatchUp(holder, people) {
    wait(holder, 'Je regarde les filmographies de tes réalisateurs et acteurs préférés…');
    const rows = [];
    let failures = 0;
    for (const person of people) {
      if (signal.aborted || rows.length >= 4) break;
      try {
        const works = await getFilmography(person.id, signal);
        const known = knownIndex();
        const { remaining, seen } = remainingWorks(works, person.role, (work) => known.isSeen(work));
        if (!remaining.length || seen < 1) continue;
        const shown = remaining.slice(0, 12);
        const facts = await getFilmsFacts(shown.map((w) => w.source_id), signal, { keep: true }).catch((error) => { if (isAbort(error)) throw error; return new Map(); });
        const tiles = shown.map((work) => {
          const fact = facts.get(work.source_id) || {};
          const full = { ...work, wikidata_id: work.source_id, title: fact.title || work.title, genres: fact.genres || [], countries: fact.countries || [], runtime: fact.runtime || null, poster_url: fact.commonsImage || null, thumb_url: fact.commonsImage || null, wiki: fact.wiki || null };
          return tile(full, [work.year, known.isPlanned(full) ? 'dans ta liste' : ''].filter(Boolean).join(' · '));
        });
        rows.push(rowNode(`rattrapage:${person.id}`, catchUpTitle(person, remaining.length), tiles,
          `Tu en as déjà vu ${seen}${person.liked ? `, dont ${person.liked}` : ''}.`));
        holder.replaceChildren(...rows);
      } catch (error) {
        if (isAbort(error) || signal.aborted) return;
        failures += 1;
        if (failures >= 2 && !rows.length) break; // Wikidata ne répond pas : on n'insiste pas personne après personne
      }
    }
    if (signal.aborted) return;
    if (!rows.length) {
      holder.replaceChildren(h('p', { class: 'muted' }, failures
        ? 'Les filmographies ne sont pas disponibles pour le moment (Wikidata ne répond pas).'
        : 'Tu as déjà vu tous les films de tes réalisateurs et acteurs préférés. Bravo !'));
    }
  }

  // ------------------------------------------------------------ démarrage
  if (!state.items.size) {
    note.textContent = 'Note quelques films ou séries : cette page se remplira d’idées faites pour toi.';
  }
  drawNext();
  drawCatchUp();
  loadRanked();
  onPageRefresh(({ force }) => { drawWeekend(); drawFacets(); return force ? loadRanked({ force: false }) : Promise.resolve(); });
  return () => { controller.abort(); observer.disconnect(); };
}
