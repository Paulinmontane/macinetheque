// ============================================================================
//  Page « Pour toi » : des films et des séries proposés d'après MES goûts
//  (jamais d'après mes amis : leur section est « Mes amis ont aimé »).
//  Chaque suggestion dit pourquoi elle est là (jusqu'à deux raisons + un bouton
//  « Pourquoi ? »), et se traite sans quitter la page : « Déjà vu → noter », « À voir »,
//  ou « Réagir » (pas intéressé, pas mon genre, plus comme ça, vu sans noter) avec
//  8 secondes pour annuler. Une suggestion sur 8 sort de ma zone de confort.
// ============================================================================
import { h, icon, toast, formatDate, isAbort } from '../utils.js';
import { state, addToWatchlist } from '../store.js';
import {
  loadSuggestions, cachedSuggestions, isCacheFresh, rank, loadFilmDetails, saveCache,
} from '../reco/engine.js';
import { MIN_RATED, explainParts } from '../reco/profile.js';
import { react, reactionControl } from '../ui/reactions.js';
import { translateToFrench, looksEnglish } from '../api/translate.js';
import { remember } from '../catalog.js';
import { poster, typeLabel, itemUrl, emptyState, pageHeader } from '../ui/cards.js';
import { openQuickRate } from '../ui/quickrate.js';
import { showSaved, showFailed } from '../ui/confirm.js';
import { addToListButton } from './lists.js';
import { onPageRefresh } from '../live.js';

const STEP = 12; // nombre de suggestions affichées à la fois (« Voir plus » en ajoute autant)
const filters = { type: 'all', genre: '' }; // gardés tant que l'onglet reste ouvert
const keyOf = (candidate) => `${candidate.source}:${candidate.source_id}`;

/** Les deux premières phrases d'un résumé (assez pour une carte). */
function blurbOf(text, max = 240) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export function renderForYou(root) {
  const controller = new AbortController();
  const { signal } = controller;
  let candidates = []; // toutes les œuvres candidates (cache ou recherche)
  let shown = []; // clés des suggestions affichées, dans l'ordre
  let generatedAt = null;
  let seedsKey = ''; // résumé des goûts ayant servi à chercher ces candidats
  let loading = false;
  let cacheTimer = null;
  let visible = STEP; // nombre de suggestions affichées
  let waiting = null; // nouvelles suggestions prêtes, pas encore affichées

  // ---- la migration V2 n'est pas encore appliquée : on explique quoi faire
  if (!state.v2) {
    root.replaceChildren(
      pageHeader('Pour toi', 'Des idées de films et de séries d’après tes notes.'),
      h('div', { class: 'banner' },
        h('p', {}, h('strong', {}, 'Une dernière étape pour activer les suggestions.')),
        h('p', {}, 'Dans Supabase, ouvre « SQL Editor », colle le contenu du fichier ', h('code', {}, 'supabase/migration_v2.sql'), ' puis clique sur « Run ». Recharge ensuite cette page. Tes notes ne sont pas touchées.')));
    return () => {};
  }

  const list = h('div', { class: 'recos' });
  const note = h('p', { class: 'reco-note', 'aria-live': 'polite' });
  const more = h('button', { class: 'btn reco-more', type: 'button', hidden: true }, 'Voir plus de suggestions');
  more.addEventListener('click', () => { visible += STEP; redraw(); });
  // « Nouvelles suggestions — afficher » : rien ne bouge tant qu'on ne l'a pas demandé
  const fresh = h('button', { class: 'reco-fresh', type: 'button', hidden: true }, icon('sparkles', 16), 'Nouvelles suggestions prêtes — afficher');
  fresh.addEventListener('click', () => { if (waiting) apply(waiting); });
  const cold = h('div', { class: 'banner', hidden: true });
  const genreSelect = h('select', { class: 'select', 'aria-label': 'Genre' });
  const refresh = h('button', { class: 'btn btn--small reco-bar__refresh', type: 'button' }, icon('refresh', 16), 'Rafraîchir');
  const typeButtons = [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([value, label]) =>
    h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(filters.type === value), onClick: (event) => {
      filters.type = value;
      typeButtons.forEach((button) => button.setAttribute('aria-pressed', String(button === event.currentTarget)));
      redraw();
    } }, label));
  genreSelect.addEventListener('change', () => { filters.genre = genreSelect.value; redraw(); });
  refresh.addEventListener('click', () => load(true));
  const refused = h('a', { class: 'reco-bar__refused', href: '#/refus' });
  const countRefused = () => { refused.textContent = state.dismissed.size ? `Mes refus (${state.dismissed.size})` : 'Mes refus'; };
  countRefused();

  root.replaceChildren(
    pageHeader('Pour toi', 'Des idées de films et de séries d’après tes goûts.'),
    h('div', { class: 'reco-bar' },
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Type d’œuvre' }, typeButtons),
      genreSelect, refused, refresh),
    cold, fresh, note, list, more);

  // ------------------------------------------------------------------ affichage
  const setNote = (text, busy = false) => note.replaceChildren(...(busy ? [h('span', { class: 'spinner' })] : []), text);

  let lastProfile = null; // profil du dernier classement (pour « Pourquoi ? »)
  function ranked() { const result = rank(candidates, filters); lastProfile = result.profile; return result; }

  /** Met à jour la liste des genres et le bandeau « note au moins 3 œuvres ». */
  function syncChrome({ profile, genres }) {
    if (filters.genre && !genres.includes(filters.genre)) filters.genre = '';
    genreSelect.replaceChildren(h('option', { value: '' }, 'Tous les genres'), ...genres.map((g) => h('option', { value: g, selected: g === filters.genre }, g)));
    const few = profile.rated < MIN_RATED;
    cold.hidden = !few;
    if (few) {
      const missing = MIN_RATED - profile.rated;
      cold.replaceChildren(
        h('p', {}, h('strong', {}, `Note encore ${missing} œuvre${missing > 1 ? 's' : ''} pour des suggestions vraiment personnalisées.`)),
        h('p', {}, 'En attendant, voici des films et des séries très populaires. Plus tu notes, plus les idées te ressembleront.'));
    }
  }

  /** Redessine toute la liste (au chargement, ou quand un filtre change). */
  function redraw() {
    const result = ranked();
    syncChrome(result);
    const top = result.list.slice(0, visible);
    shown = top.map((entry) => keyOf(entry.candidate));
    more.hidden = result.list.length <= visible;
    if (!top.length) {
      list.replaceChildren(...(loading ? skeletons() : [emptyState({
        iconName: 'sparkles',
        title: candidates.length ? 'Plus de suggestion avec ces filtres' : 'Pas de suggestion pour le moment',
        text: candidates.length ? 'Change de filtre, ou rafraîchis pour en chercher d’autres.' : 'Les sources ne répondent peut-être pas. Réessaie dans un instant.',
        action: h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, 'Rafraîchir'),
      })]));
      return;
    }
    list.replaceChildren(...top.map((entry) => card(entry)));
  }

  function skeletons() {
    return Array.from({ length: 4 }, () => h('div', { class: 'reco', 'aria-hidden': 'true' },
      h('div', { class: 'reco__poster' }, h('div', { class: 'poster skeleton' })),
      h('div', { class: 'reco__body' },
        h('div', { class: 'skeleton skeleton--line skeleton--short' }), h('div', { class: 'skeleton skeleton--line' }),
        h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line skeleton--short' }))));
  }

  /** « Parce que tu as aimé Inception (même réalisateur : Nolan) · aussi avec Léo » : jusqu'à deux raisons, toutes vraies. */
  function whyLine(entry) {
    const [first, second] = entry.reasons || [];
    if (!first) return [];
    const via = first.liked?.via;
    const lead = !first.liked ? [first.text]
      : via === 'plus' ? ['Dans l’esprit de ', h('em', {}, first.liked.title), ` (tu voulais « plus comme ça » ; ${first.text})`]
        : ['Parce que tu as aimé ', h('em', {}, first.liked.title), ` (${first.text})`];
    return [...lead, ...(second ? [` · ${second.text}`] : [])];
  }

  /** Le panneau « Pourquoi ? » : la part de chaque critère dans le score, sans rien inventer. */
  function explainPanel(entry) {
    if (entry.discovery) {
      return h('div', { class: 'reco__explain' },
        h('p', {}, 'Cette suggestion sort volontairement de ta zone de confort (une sur huit) : elle est très appréciée du public, mais loin de tes genres, réalisateurs et acteurs habituels.'),
        h('p', { class: 'muted' }, 'Elle n’a pas été choisie d’après tes goûts : ne la compte pas contre eux si elle ne te dit rien (« Pas intéressé »).'));
    }
    const { for: pro, against } = explainParts(entry.parts || {});
    return h('div', { class: 'reco__explain' },
      h('p', {}, 'Ce qui a compté dans cette suggestion :'),
      h('ul', { class: 'explain' }, pro.map((part) => h('li', { class: 'explain__row' },
        h('span', { class: 'explain__label' }, part.label),
        h('span', { class: 'explain__bar', 'aria-hidden': 'true' }, h('span', { class: 'explain__fill', style: `width:${part.share}%` })),
        h('span', { class: 'explain__share' }, `${part.share} %`)))),
      ...(against.length ? [h('p', { class: 'muted' }, `Ce qui joue contre : ${against.map((x) => x.label.toLowerCase()).join(', ')} (tu aimes moins).`)] : []),
      h('p', { class: 'muted' }, `Calculé d'après tes ${state.ratings.length ? 'notes' : 'goûts'}${currentCenter() ? `, ta moyenne est de ${currentCenter()}★` : ''}.`));
  }
  const currentCenter = () => { const m = lastProfile?.mean; return m == null ? '' : m.toFixed(1).replace('.', ','); };

  /** Une suggestion : affiche, titre, raisons, résumé, actions. */
  function card(entry) {
    const { candidate } = entry;
    remember(candidate); // la fiche s'ouvrira instantanément si on clique dessus
    const posterBox = h('a', { class: 'reco__poster', href: itemUrl(candidate), tabindex: '-1', 'aria-hidden': 'true' }, poster(candidate));
    const summary = h('p', { class: 'reco__summary' });
    const explain = h('div', { hidden: true });
    const whyButton = h('button', { class: 'reco__whybtn', type: 'button', 'aria-expanded': 'false' }, 'Pourquoi ?');
    whyButton.addEventListener('click', () => {
      const open = explain.hidden;
      if (open && !explain.firstChild) explain.append(explainPanel(entry));
      explain.hidden = !open;
      whyButton.setAttribute('aria-expanded', String(open));
    });
    const why = h('p', { class: 'reco__why' }, ...whyLine(entry), ' ', whyButton);

    const seen = h('button', { class: 'btn btn--small btn--primary', type: 'button' }, icon('check', 16), 'Déjà vu → noter');
    const later = h('button', { class: 'btn btn--small', type: 'button' }, icon('bookmark', 16), 'À voir');
    const reaction = reactionControl({ onPick: (picked) => dismiss(picked) });
    const node = h('article', { class: 'reco', dataset: { key: keyOf(candidate) } },
      posterBox,
      h('div', { class: 'reco__body' },
        h('div', { class: 'reco__meta' },
          h('span', { class: `badge badge--${candidate.type}` }, typeLabel(candidate)),
          ...(entry.discovery ? [h('span', { class: 'badge badge--discovery' }, 'Sors de ta zone')] : []),
          h('span', {}, [candidate.year, (candidate.countries || [])[0], (candidate.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · '))),
        h('h2', { class: 'reco__title' }, h('a', { href: itemUrl(candidate) }, candidate.title)),
        why, explain,
        summary),
      h('div', { class: 'reco__actions' }, seen, later, ...(state.v4 ? [addToListButton(candidate)] : []), reaction));

    // -- résumé et affiche : complétés quand la carte arrive à l'écran
    const paintSummary = () => { summary.textContent = candidate.blurb_fr || blurbOf(candidate.summary_fr) || blurbOf(candidate.summary_original) || ''; };
    paintSummary();
    let attempts = 0;
    whenVisible(node, async function fill() {
      try {
        if (candidate.type === 'film' && !candidate.detailed) {
          if (await loadFilmDetails(candidate, signal)) {
            posterBox.replaceChildren(poster(candidate));
            scheduleCacheSave();
          } else if ((attempts += 1) < 3 && node.isConnected) {
            // Wikipédia n'a pas répondu : nouvel essai un peu plus tard
            setTimeout(() => { if (node.isConnected && !signal.aborted) fill(); }, 7000 * attempts);
          }
        }
        // résumé en anglais : on traduit seulement le début (service gratuit limité)
        const english = !candidate.summary_fr && !candidate.blurb_fr && candidate.summary_original;
        if (english && looksEnglish(english)) {
          candidate.blurb_fr = await translateToFrench(blurbOf(english), signal);
          scheduleCacheSave();
        }
        paintSummary();
      } catch (error) { if (!isAbort(error)) paintSummary(); /* traduction indisponible : texte d'origine */ }
    });

    // -- actions
    const busy = (value) => { [seen, later, ...node.querySelectorAll('.react button')].forEach((button) => { button.disabled = value; }); };
    // ce qui sera enregistré : les champs du site (pas le résumé raccourci de la carte)
    const asItem = () => ({ ...candidate, credits_at: null });

    seen.addEventListener('click', () => openQuickRate(asItem(), { onSaved: () => replace(node) }));
    const addLater = async () => {
      busy(true);
      try {
        await addToWatchlist(asItem());
        showSaved({ label: 'Ajouté à ta liste à voir', title: candidate.title, short: true });
        replace(node);
      } catch (error) { busy(false); showFailed({ onRetry: addLater }); }
    };
    // réaction (pas intéressé, pas mon genre, plus comme ça, vu sans noter) : 8 secondes pour annuler
    const dismiss = async (picked) => {
      busy(true);
      try {
        await react(candidate, picked, {
          onDone: () => { countRefused(); replace(node); },
          onUndone: () => { countRefused(); redraw(); },
        });
      } catch (error) { busy(false); showFailed({ onRetry: () => dismiss(picked) }); }
    };
    later.addEventListener('click', addLater);
    return node;
  }

  /** Fait disparaître une carte en douceur, puis la remplace par la suggestion suivante. */
  function replace(node) {
    const key = node.dataset.key;
    node.classList.add('is-leaving');
    setTimeout(() => {
      // le profil vient de changer (nouvelle note, ajout, refus) : on reclasse ce qui reste
      const result = ranked();
      syncChrome(result);
      shown = shown.filter((k) => k !== key);
      const next = result.list.find((entry) => !shown.includes(keyOf(entry.candidate)));
      if (next) {
        const fresh = card(next);
        fresh.classList.add('is-entering');
        node.replaceWith(fresh);
        shown.push(keyOf(next.candidate));
        requestAnimationFrame(() => requestAnimationFrame(() => fresh.classList.remove('is-entering')));
      } else {
        node.remove();
        if (!list.children.length) redraw();
      }
    }, 330);
  }

  // ------------------------------------------------------------------ chargement différé
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      jobs.get(entry.target)?.();
    }
  }, { rootMargin: '200px' });
  const jobs = new WeakMap();
  function whenVisible(node, job) { jobs.set(node, job); observer.observe(node); }

  /** Les affiches et résumés récupérés rejoignent le cache (une écriture groupée). */
  function scheduleCacheSave() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => { cacheTimer = null; if (candidates.length && seedsKey) saveCache(seedsKey, candidates, generatedAt || undefined); }, 4000);
  }

  // ------------------------------------------------------------------ chargement
  const dayOf = (iso) => formatDate(String(iso).slice(0, 10));

  /** Affiche un résultat (cache ou calcul) et retient de quand il date. */
  function apply(result) {
    waiting = null;
    fresh.hidden = true;
    candidates = result.candidates;
    generatedAt = result.generatedAt;
    seedsKey = result.seedsKey;
    visible = STEP;
    redraw();
    setNote(result.failures && !result.fromCache
      ? `Suggestions du ${dayOf(generatedAt)} — une source n’a pas répondu, la liste est peut-être incomplète.`
      : `Suggestions du ${dayOf(generatedAt)}. Elles se renouvellent chaque jour, et dès que tes goûts changent.`);
  }

  /**
   * 1) les dernières suggestions gardées s'affichent tout de suite (même anciennes) ;
   * 2) si elles ne sont plus à jour (plus de 24 h, ou mes goûts ont changé), de
   *    nouvelles sont calculées en arrière-plan ; elles remplacent la liste
   *    seulement si rien n'était affiché, sinon un bandeau propose de les voir.
   * `force` (bouton « Rafraîchir », tirer pour actualiser) : nouveau calcul affiché directement.
   */
  async function load(force = false) {
    if (loading) return;
    loading = true;
    refresh.disabled = true;
    refresh.classList.add('is-loading');
    try {
      let cached = null;
      if (!force) {
        cached = await cachedSuggestions();
        if (signal.aborted) return;
        if (cached) apply({ ...cached, fromCache: true });
      }
      if (!candidates.length) redraw(); // squelettes
      if (cached && await isCacheFresh(cached, signal)) return;
      if (signal.aborted) return;
      // Une liste est déjà affichée : elle reste visible pendant le calcul (pas de
      // squelettes). Calcul automatique : un bandeau propose les nouvelles ;
      // « Rafraîchir » : elles remplacent directement l'ancienne liste.
      const visible = candidates.length > 0;
      const showing = visible && !force;
      if (visible && force) setNote('Recherche de nouvelles suggestions…', true);
      if (!visible) candidates = [];
      const result = await loadSuggestions({
        signal,
        onStep: (text) => { if (!visible) setNote(text, true); },
        onUpdate: (partial) => { if (!visible && partial.candidates.length) { candidates = partial.candidates; redraw(); } },
      });
      if (signal.aborted) return;
      if (showing && result.candidates.length) { waiting = result; fresh.hidden = false; } else if (result.candidates.length || !visible) apply(result);
      else setNote('Les sources ne répondent pas pour le moment : voici les suggestions précédentes.');
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      console.error(error);
      if (candidates.length) { setNote(''); toast('Impossible de renouveler les suggestions pour le moment.', 'error'); return; }
      setNote('');
      list.replaceChildren(emptyState({
        iconName: 'sparkles',
        title: 'Suggestions indisponibles',
        text: 'Les sources de films et de séries ne répondent pas pour le moment. Réessaie dans un instant.',
        action: h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, 'Réessayer'),
      }));
      toast('Impossible de charger les suggestions pour le moment.', 'error');
    } finally {
      loading = false;
      if (!signal.aborted) {
        refresh.disabled = false;
        refresh.classList.remove('is-loading');
        if (!candidates.length) redraw();
      }
    }
  }
  load(false);
  // tirer pour actualiser : nouveau calcul ; actualisation automatique : simple reclassement
  onPageRefresh(({ force }) => (force ? load(true) : (candidates.length && redraw(), countRefused(), Promise.resolve())));

  // Nettoyage quand on quitte la page.
  return () => {
    controller.abort();
    observer.disconnect();
    if (cacheTimer) { clearTimeout(cacheTimer); if (candidates.length && seedsKey) saveCache(seedsKey, candidates, generatedAt || undefined); }
  };
}
