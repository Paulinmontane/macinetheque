// ============================================================================
//  Page « Pour toi » : des films et des séries proposés d'après MES goûts
//  (jamais d'après mes amis : leur section est « Mes amis ont aimé »).
//  Chaque suggestion dit pourquoi elle est là (jusqu'à deux raisons + un bouton
//  « Pourquoi ? »), et se traite sans quitter la page : « Déjà vu → noter », « À voir »,
//  ou « Réagir » (pas intéressé, pas mon genre, plus comme ça, vu sans noter) avec
//  8 secondes pour annuler. Une suggestion sur 8 sort de ma zone de confort.
//  Avec TMDB (V6 mission 3) : des rangées d'affiches au-dessus de la liste (« Parce que tu as aimé… »,
//  « Dans tes thèmes préférés », « Pépites peu connues »), le thème parmi les raisons, et un écran
//  « Choisis 5 films que tu adores » tant qu'on a moins de 10 notes.
//  Idées bonus de la V6 : « Ce soir, je regarde… » (durée, humeur, seul ou à plusieurs : la liste est
//  réordonnée, voir js/reco/bonus.js) et, avec TMDB, les plateformes de chaque suggestion et le filtre
//  « Seulement sur mes plateformes » (mes abonnements choisis dans les Réglages).
// ============================================================================
import { h, icon, toast, formatDate, isAbort } from '../utils.js';
import { state, addToWatchlist, findItem, removeFromWatchlist } from '../store.js';
import {
  loadSuggestions, cachedSuggestions, isCacheFresh, rank, loadFilmDetails, saveCache, tmdbActive,
} from '../reco/engine.js';
import { MIN_RATED, explainParts } from '../reco/profile.js';
import { buildRows } from '../reco/rows.js';
import { themeLabel } from '../reco/themes.js';
import { startPanel, startWanted } from './startpick.js';
import { react, reactionControl, undoBar, REACTIONS } from '../ui/reactions.js';
import { swipeable } from '../ui/swipe.js';
import { translateToFrench, looksEnglish } from '../api/translate.js';
import { remember } from '../catalog.js';
import { poster, typeLabel, itemUrl, emptyState, pageHeader } from '../ui/cards.js';
import { openQuickRate } from '../ui/quickrate.js';
import { showSaved, showFailed } from '../ui/confirm.js';
import { addToListButton } from './lists.js';
import { onPageRefresh } from '../live.js';
import { tonightOrder, MOODS, SHORT_MINUTES } from '../reco/bonus.js';
import * as watch from '../watch.js';

const STEP = 12; // nombre de suggestions affichées à la fois (« Voir plus » en ajoute autant)
const LIST_FIRST = 6; // (après la V6) les 6 meilleures idées restent dans la liste, jamais dans une rangée d'affiches
// gardés tant que l'onglet reste ouvert ; tonight = « Ce soir, je regarde… », mine = seulement sur mes plateformes
const filters = { type: 'all', genre: '', tonight: { short: false, mood: '', company: '' }, mine: false };
const tonightOn = () => filters.tonight.short || !!filters.tonight.mood || !!filters.tonight.company;
const availability = new Map(); // « source:id » → plateformes (TMDB), gardé tant que l'onglet reste ouvert
const keyOf = (candidate) => `${candidate.source}:${candidate.source_id}`;

/** Les deux premières phrases d'un résumé (assez pour une carte). */
function blurbOf(text, max = 240) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

// Noms français des thèmes : le dictionnaire d'abord, sinon traduction à la demande (service gratuit, cache partagé)
const themeNames = new Map();
async function frenchTheme(keyword, signal) {
  if (themeNames.has(keyword)) return themeNames.get(keyword);
  let name = themeLabel(keyword);
  if (!name) {
    try { name = (await translateToFrench(keyword, signal)).trim().toLowerCase() || keyword; } catch (error) { if (isAbort(error)) throw error; name = keyword; }
  }
  themeNames.set(keyword, name);
  return name;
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
  const rowsBox = h('div', { class: 'reco-rows' }); // rangées d'affiches (avec TMDB)
  const startBox = h('div', { class: 'reco-start' }); // « Choisis 5 films » (avec TMDB, moins de 10 notes)
  let start = null;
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
  // ---- « Ce soir, je regarde… » : un panneau de choix rapides (rien n'est enregistré)
  const tonightButton = h('button', { class: 'btn btn--small reco-bar__tonight', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'reco-tonight' }, icon('sparkles', 16), 'Ce soir…');
  const tonightPanel = h('div', { class: 'tonight', id: 'reco-tonight', hidden: true });
  const tonightNote = h('p', { class: 'tonight__note muted', 'aria-live': 'polite' });
  tonightButton.addEventListener('click', () => {
    tonightPanel.hidden = !tonightPanel.hidden;
    tonightButton.setAttribute('aria-expanded', String(!tonightPanel.hidden));
  });
  const chip = (label, pressed, onClick, data = {}) => {
    const button = h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(pressed), dataset: data }, label);
    button.addEventListener('click', onClick);
    return button;
  };
  function drawTonight() {
    const t = filters.tonight;
    const group = (title, children) => h('div', { class: 'tonight__group', role: 'group', 'aria-label': title }, h('span', { class: 'tonight__label' }, title), ...children);
    tonightPanel.replaceChildren(
      group('Durée', [chip(`Moins de ${Math.floor(SHORT_MINUTES / 60)} h ${SHORT_MINUTES % 60}`, t.short, () => { t.short = !t.short; changed(); }, { tonight: 'short' })]),
      group('Humeur', Object.entries(MOODS).map(([id, mood]) => chip(mood.label, t.mood === id, () => { t.mood = t.mood === id ? '' : id; changed(); }, { mood: id }))),
      group('Avec qui', [['seul', 'Seul'], ['groupe', 'À plusieurs']].map(([id, label]) => chip(label, t.company === id, () => { t.company = t.company === id ? '' : id; changed(); }, { company: id }))),
      ...(tonightOn() ? [h('button', { class: 'btn btn--small btn--ghost tonight__reset', type: 'button', onClick: () => { filters.tonight = { short: false, mood: '', company: '' }; changed(); } }, 'Tout effacer')] : []),
      tonightNote);
    tonightButton.classList.toggle('btn--active', tonightOn());
  }
  function changed() { drawTonight(); visible = STEP; redraw(); }
  drawTonight();

  // ---- avec TMDB : « Seulement sur mes plateformes » (si j'ai choisi mes abonnements dans les Réglages)
  const whereOn = watch.available();
  const mineToggle = whereOn && watch.myProviders().length
    ? h('label', { class: 'switch reco-bar__mine' },
      h('input', { type: 'checkbox', class: 'switch__input', checked: filters.mine || null, onChange: (event) => { filters.mine = event.target.checked; visible = STEP; redraw(); } }),
      h('span', { class: 'switch__label' }, 'Seulement sur mes plateformes'))
    : null;
  if (!mineToggle) filters.mine = false; // plus d'interrupteur (abonnements retirés) : le filtre ne doit pas rester actif sans moyen de l'enlever
  const refused = h('a', { class: 'reco-bar__refused', href: '#/refus' });
  const countRefused = () => { refused.textContent = state.dismissed.size ? `Mes refus (${state.dismissed.size})` : 'Mes refus'; };
  countRefused();

  root.replaceChildren(
    pageHeader('Pour toi', 'Des idées de films et de séries d’après tes goûts.'),
    h('div', { class: 'reco-bar' },
      h('div', { class: 'segmented', role: 'group', 'aria-label': 'Type d’œuvre' }, typeButtons),
      genreSelect, tonightButton, ...(mineToggle ? [mineToggle] : []), refused,
      h('a', { class: 'reco-bar__link', href: '#/gouts' }, 'Ma carte des goûts'), refresh),
    tonightPanel, cold, startBox, fresh, note, rowsBox, list, more);

  // ------------------------------------------------------------------ affichage
  const setNote = (text, busy = false) => note.replaceChildren(...(busy ? [h('span', { class: 'spinner' })] : []), text);

  let lastProfile = null; // profil du dernier classement (pour « Pourquoi ? »)
  function ranked() { const result = rank(candidates, filters); lastProfile = result.profile; return result; }

  /** Met à jour la liste des genres et le bandeau « note au moins 3 œuvres ». */
  function syncChrome({ profile, genres }) {
    if (filters.genre && !genres.includes(filters.genre)) filters.genre = '';
    genreSelect.replaceChildren(h('option', { value: '' }, 'Tous les genres'), ...genres.map((g) => h('option', { value: g, selected: g === filters.genre }, g)));
    if (!start && startWanted(profile.rated)) {
      const reload = () => { start = null; startBox.replaceChildren(); load(true); };
      start = startPanel({ onDone: (n) => { toast(`${n} choix noté${n > 1 ? 's' : ''} : on cherche des idées dans ce style`); reload(); }, onSkip: () => { start = null; startBox.replaceChildren(); } });
      startBox.replaceChildren(start.node);
    }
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
    // (après la V6) une œuvre n'apparaît qu'une fois sur la page : les meilleures idées restent dans la
    // liste (avec leurs raisons et leurs boutons), les rangées d'affiches choisissent parmi les autres,
    // puis la liste continue sans reprendre ce que les rangées montrent
    const all = arranged(result.list);
    const inRows = drawRows(result, { keep: all.slice(0, LIST_FIRST).map((entry) => keyOf(entry.candidate)) });
    const ordered = all.filter((entry) => !inRows.has(keyOf(entry.candidate)));
    const top = ordered.slice(0, visible);
    shown = top.map((entry) => keyOf(entry.candidate));
    more.hidden = ordered.length <= visible;
    if (!top.length) {
      list.replaceChildren(...(loading ? skeletons() : [emptyState({
        iconName: 'sparkles',
        title: filters.mine && checking ? 'Recherche de ce qui est sur tes plateformes…' : candidates.length ? 'Plus de suggestion avec ces filtres' : 'Pas de suggestion pour le moment',
        text: candidates.length ? 'Change de filtre, ou rafraîchis pour en chercher d’autres.' : 'Les sources ne répondent peut-être pas. Réessaie dans un instant.',
        action: h('button', { class: 'btn', type: 'button', onClick: () => load(true) }, 'Rafraîchir'),
      })]));
      return;
    }
    list.replaceChildren(...top.map((entry) => card(entry)));
  }

  /**
   * L'ordre affiché : « Ce soir, je regarde… » réordonne (et « court » retire ce qui est trop long) ;
   * « Seulement sur mes plateformes » garde ce qui est disponible chez moi (vérifié avec TMDB, par paquets).
   */
  let checking = false;
  function arranged(list) {
    let out = list;
    if (tonightOn()) {
      const { list: reordered, matched } = tonightOrder(out, filters.tonight);
      out = reordered;
      const { mood, company } = filters.tonight;
      const ideas = (n) => `${n} idée${n > 1 ? 's' : ''}`;
      const who = company === 'seul' ? ' (seul)' : company === 'groupe' ? ' (à plusieurs)' : '';
      tonightNote.textContent = !out.length ? 'Rien ne correspond : essaie un autre choix.'
        : mood ? `${ideas(matched)} pour « ${MOODS[mood].label.toLowerCase()} »${who} en tête de liste.`
          : company === 'seul' ? `${ideas(matched)} à savourer seul en tête de liste : séries, drames, thrillers, documentaires…`
            : company === 'groupe' ? `${ideas(matched)} à partager en tête de liste : comédies, aventures, films grand public…`
              : `${ideas(out.length)} pour ce soir.`;
    } else tonightNote.textContent = '';
    if (filters.mine && whereOn) {
      const unknown = out.slice(0, 60).filter((entry) => !availability.has(keyOf(entry.candidate)));
      if (unknown.length) checkPlatforms(unknown.map((entry) => entry.candidate));
      out = out.filter((entry) => { const data = availability.get(keyOf(entry.candidate)); return data && watch.availableForMe(data); });
    }
    return out;
  }
  /** Vérifie les plateformes de plusieurs suggestions (4 à la fois), puis redessine. */
  let platformRun = null;
  function checkPlatforms(list) {
    if (platformRun) return;
    checking = true;
    let next = 0;
    const worker = async () => {
      while (next < list.length && !signal.aborted) {
        const candidate = list[next++];
        try { availability.set(keyOf(candidate), await watch.providersOf(candidate, { signal })); } catch (error) { if (isAbort(error)) return; availability.set(keyOf(candidate), { known: false }); }
      }
    };
    platformRun = Promise.all([worker(), worker(), worker(), worker()]).finally(() => {
      platformRun = null; checking = false;
      if (!signal.aborted) redraw();
    });
  }

  /**
   * Rangées d'affiches : seulement avec TMDB (sans lui, la liste fait tout le travail), et pas pendant « Ce soir ».
   * (après la V6) `keep` : œuvres gardées pour la liste, que les rangées ne prennent pas.
   * Renvoie (et retient dans `rowKeys`) les clés des œuvres placées dans les rangées.
   */
  let rowKeys = new Set();
  function drawRows(result, { keep = [] } = {}) {
    const avoid = new Set(keep);
    const pool = avoid.size ? result.list.filter((entry) => !avoid.has(keyOf(entry.candidate))) : result.list;
    const rows = tmdbActive() && !tonightOn() && !filters.mine ? buildRows(pool, result.profile) : [];
    rowsBox.replaceChildren(...rows.map(rowNode));
    rowKeys = new Set(rows.flatMap((row) => row.entries.map((entry) => keyOf(entry.candidate))));
    return rowKeys;
  }

  function rowNode(row) {
    const tiles = row.entries.map(({ candidate }) => {
      remember(candidate);
      return h('a', { class: 'reco-tile', href: itemUrl(candidate), dataset: { key: keyOf(candidate) } },
        poster(candidate),
        h('span', { class: 'reco-tile__title' }, candidate.title),
        h('span', { class: 'reco-tile__meta' }, [candidate.year, (candidate.genres || [])[0]].filter(Boolean).join(' · ')));
    });
    const sub = row.kind === 'themes' && row.themes?.length ? themesLine(row.themes) : null;
    return h('section', { class: 'reco-row', dataset: { row: row.id }, 'aria-label': row.title },
      h('h2', { class: 'reco-row__title' }, row.title),
      ...(sub ? [sub] : []),
      h('div', { class: 'reco-row__scroll' }, tiles));
  }

  /** « Autour de : voyage dans le temps, rêves » (les thèmes que j'aime le plus, traduits). */
  function themesLine(themes) {
    const spans = themes.map((keyword) => h('span', { class: 'reco__theme' }, themeLabel(keyword) || keyword));
    themes.forEach((keyword, i) => { if (!themeLabel(keyword)) frenchTheme(keyword, signal).then((name) => { spans[i].textContent = name; }).catch(() => {}); });
    const line = h('p', { class: 'reco-row__sub' }, 'Autour de : ');
    spans.forEach((span, i) => line.append(i ? ', ' : '', span));
    return line;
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
    // une raison « même thème : … » : le thème est traduit en français (en anglais le temps de la traduction)
    const text = (reason) => {
      if (reason.kind !== 'themes') return [reason.text];
      const span = h('span', { class: 'reco__theme' }, themeLabel(reason.keyword) || reason.keyword);
      if (!themeLabel(reason.keyword)) frenchTheme(reason.keyword, signal).then((name) => { span.textContent = name; }).catch(() => {});
      return ['même thème : ', span];
    };
    const via = first.liked?.via;
    const lead = !first.liked ? text(first)
      : via === 'plus' ? ['Dans l’esprit de ', h('em', {}, first.liked.title), ' (tu voulais « plus comme ça » ; ', ...text(first), ')']
        : ['Parce que tu as aimé ', h('em', {}, first.liked.title), ' (', ...text(first), ')'];
    return [...lead, ...(second ? [' · ', ...text(second)] : [])];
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
    const metaLine = h('div', { class: 'reco__meta' },
          h('span', { class: `badge badge--${candidate.type}` }, typeLabel(candidate)),
          ...(entry.discovery ? [h('span', { class: 'badge badge--discovery' }, 'Sors de ta zone')] : []),
          h('span', {}, [candidate.year, (candidate.countries || [])[0], (candidate.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · ')),
          ...(candidate.runtime > 0 ? [h('span', { class: 'reco__runtime' }, candidate.type === 'serie' ? `${candidate.runtime} min / épisode` : `${candidate.runtime} min`)] : []));
    const node = h('article', { class: 'reco', dataset: { key: keyOf(candidate) } },
      posterBox,
      h('div', { class: 'reco__body' },
        metaLine,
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
    // -- où regarder (avec TMDB) : les logos des plateformes, quand la carte arrive à l'écran
    if (whereOn) {
      const paintWhere = (data) => { const badge = data && watch.whereBadge(data); if (badge && node.isConnected !== false) metaLine.append(badge); };
      const known = availability.get(keyOf(candidate));
      if (known) paintWhere(known);
      else {
        const watchJob = () => watch.providersOf(candidate, { signal }).then((data) => { availability.set(keyOf(candidate), data); paintWhere(data); }).catch(() => {});
        whereJobs.set(node, watchJob);
        whereObserver.observe(node);
      }
    }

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
    // V7 : glisser la carte (téléphone) — vers la gauche « Pas intéressé », vers la droite « À voir », chacun avec « Annuler »
    const swipeDismiss = () => react(candidate, REACTIONS[0], {
      onDone: () => { countRefused(); replace(node, { instant: true }); },
      onUndone: () => { countRefused(); redraw(); },
    });
    const swipeLater = async () => {
      await addToWatchlist(asItem());
      replace(node, { instant: true });
      undoBar(`Ajouté à À voir · ${candidate.title}`, async () => {
        const saved = findItem(candidate.source, candidate.source_id);
        if (saved) await removeFromWatchlist(saved.id);
        redraw();
      });
    };
    return swipeable(node, {
      left: { label: 'Pas intéressé', iconName: 'eye-off', run: swipeDismiss },
      right: { label: 'À voir', iconName: 'bookmark', run: swipeLater },
    });
  }

  /** Fait disparaître une carte en douceur, puis la remplace par la suggestion suivante. */
  function replace(node, { instant = false } = {}) {
    const key = node.dataset.key;
    const outer = node.parentElement?.classList.contains('swipe') ? node.parentElement : node; // (carte glissable : son enveloppe)
    if (!instant) node.classList.add('is-leaving'); // (après un glissement, la carte est déjà sortie de l'écran)
    setTimeout(() => {
      // le profil vient de changer (nouvelle note, ajout, refus) : on reclasse ce qui reste
      const result = ranked();
      syncChrome(result);
      shown = shown.filter((k) => k !== key);
      // la suivante respecte les filtres en cours (« Ce soir… », « Seulement sur mes plateformes ») et n'est
      // pas déjà dans une rangée d'affiches (après la V6 : les rangées ne bougent pas, pas de doublon)
      const next = arranged(result.list).find((entry) => !shown.includes(keyOf(entry.candidate)) && !rowKeys.has(keyOf(entry.candidate)));
      if (next) shown.push(keyOf(next.candidate));
      if (next) {
        const fresh = card(next);
        fresh.classList.add('is-entering');
        outer.replaceWith(fresh);
        requestAnimationFrame(() => requestAnimationFrame(() => fresh.classList.remove('is-entering')));
      } else {
        outer.remove();
        if (!list.children.length) redraw();
      }
    }, instant ? 0 : 330);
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
  // plateformes (TMDB) : même principe, avec leur propre observateur (une carte a deux tâches)
  const whereJobs = new WeakMap();
  const whereObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      whereObserver.unobserve(entry.target);
      whereJobs.get(entry.target)?.();
    }
  }, { rootMargin: '200px' });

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
    start?.stop();
    observer.disconnect();
    whereObserver.disconnect();
    if (cacheTimer) { clearTimeout(cacheTimer); if (candidates.length && seedsKey) saveCache(seedsKey, candidates, generatedAt || undefined); }
  };
}
