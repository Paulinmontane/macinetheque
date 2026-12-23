// ============================================================================
//  Page « Ce soir » (#/ce-soir, onglet Pour toi) : quoi regarder ce soir.
//  Variante C choisie par Paulin : une barre de filtres complète, puis 3
//  propositions, chacune avec sa raison, « À voir » et « Pas ce soir ».
//
//    Seul / Entre potes (choix des amis présents à chaque fois)
//    Tout · Films · Séries · Moins de 100 min
//    mes plateformes (Réglages > Abonnements, avec TMDB)
//    Genres · Durée max · Années (petits panneaux qui s'ouvrent sur place)
//    « Humeur détectée » (d'après l'historique, le jour, l'heure) : à appliquer ou non
//    3 propositions · « Autre chose » · « Surprends-moi »
//    tout en bas, seulement « Entre potes » : la petite ligne « Soirée ciné » (V8, js/views/movienight.js)
//
//  Les calculs sont dans js/reco/tonight.js ; les idées viennent des suggestions
//  (js/reco/engine.js, déjà calculées pour « Pour toi ») et de ma liste « À voir ».
//  Rien n'est enregistré dans la base, sauf « À voir » ; les refus restent sur l'appareil.
// ============================================================================
import { h, icon, isAbort, did } from '../utils.js';
import { sb } from '../supabase.js';
import { state, addToWatchlist, isInWatchlist, findItem, ratingsOf } from '../store.js';
import { cachedSuggestions, loadSuggestions } from '../reco/engine.js';
import { attendre, classer } from '../moteur.js';
import {
  detectMoods, tonightPicks, refusalWeights, whyText, surprise, durationText, YEAR_RANGES, MAX_DURATIONS, SHOWN,
} from '../reco/tonight.js';
import { remember } from '../catalog.js';
import { poster, typeLabel, itemUrl, emptyState } from '../ui/cards.js';
import { showWatchAdded, startWatchAdded, showFailed } from '../ui/confirm.js';
import { openSuggestion, plainClick } from './suggestion.js';
import { nightRows, openNight, openNewNight, openNightById } from './movienight.js';
import { myNights } from '../potes.js';
import * as watch from '../watch.js';

const keyOf = (work) => `${work.source}:${work.source_id}`;
// réglages gardés tant que l'onglet reste ouvert (comme dans « Pour toi »)
const filters = { kind: '', short: false, maxMinutes: 0, years: '', genres: [], platforms: [] };
const session = { mates: false, present: new Set(), mood: null, offset: 0 };
const providersCache = new Map(); // clé → [ids de plateformes en abonnement]
const groupCache = new Map(); // « ami:clé » → accord 0-100 (gardé pendant la visite)

// ---------------------------------------------------------------- refus (« Pas ce soir »), sur l'appareil
const REFUSALS = () => `macinetheque:soir:${state.user?.id}`;
function readRefusals() { try { const list = JSON.parse(localStorage.getItem(REFUSALS()) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } }
function addRefusal(work) {
  const keep = readRefusals().filter((r) => Date.now() - r.at < 60 * 86400000).slice(-299);
  keep.push({ key: keyOf(work), genres: (work.genres || []).slice(0, 6), at: Date.now() });
  try { localStorage.setItem(REFUSALS(), JSON.stringify(keep)); } catch { /* stockage plein */ }
}

/** Raison d'une suggestion, en clair (la première raison du classement). */
function reasonOf(entry) {
  const first = entry.reasons?.[0];
  if (!first) return entry.discovery ? 'Une découverte, hors de tes habitudes, très appréciée du public.' : '';
  if (first.liked?.title) return `Parce que tu as aimé ${first.liked.title}.`;
  if (first.kind === 'themes') return 'Dans tes thèmes préférés.';
  const text = String(first.text || '');
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : '';
}

export function renderTonight(root, { query = '' } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  let entries = []; // [{ candidate, rank, fromList, reason }]
  let moods = detectMoods({ items: state.items, ratings: state.ratings, now: new Date() });
  if (session.mood && !moods.some((m) => m.key === session.mood)) session.mood = null;
  let friends = [];
  let group = null; // { matches, seen, seenKnown }
  let groupNote = '';
  let loading = true;
  let message = '';
  let surprised = null;
  let checking = false;
  let nights = []; // mes soirées ciné en cours (V8, avec migration_v8_potes.sql)

  const body = h('div', { class: 'tonight-page' });
  root.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', { class: 'page-title' }, 'Ce soir'), h('p', { class: 'page-sub' }, 'Quoi regarder ce soir, d’après tes goûts, ton humeur et qui est là.')),
    body);

  // ------------------------------------------------------------ données
  function watchlistEntries() {
    return [...state.watchlist.entries()].sort((a, b) => String(b[1]).localeCompare(String(a[1])))
      .map(([id]) => state.items.get(id)).filter((item) => item && !ratingsOf(item.id).length)
      .map((item, i) => ({ candidate: item, rank: i, fromList: true, reason: '' }));
  }
  let turn = 0; // seul le dernier classement demandé compte
  async function build(candidates) {
    turn += 1;
    const mine = turn;
    // (moteur en panne : la liste « À voir » suffit)
    const ranked = await attendre(classer(candidates)).then((result) => result.vue().list, () => []);
    if (mine !== turn || signal.aborted) return false;
    compose(ranked);
    return true;
  }
  function compose(ranked) {
    const mine = watchlistEntries();
    const listed = new Set(mine.map((e) => keyOf(e.candidate)));
    const total = Math.max(ranked.length, 1);
    entries = [
      ...mine.map((e) => ({ ...e, rank: Math.round((e.rank / Math.max(1, mine.length)) * total * 0.5) })),
      ...ranked.filter((e) => !listed.has(keyOf(e.candidate))).map((e, i) => ({ candidate: e.candidate, rank: i, fromList: false, reason: reasonOf(e) })),
    ];
  }

  async function load() {
    compose([]);
    draw();
    const cached = await cachedSuggestions().catch(() => null);
    if (signal.aborted) return;
    if (cached?.candidates?.length) { await build(cached.candidates); if (signal.aborted) return; loading = false; draw(); return; }
    // pas encore de suggestions : on les prépare (comme « Pour toi »)
    try {
      const result = await loadSuggestions({ signal, onUpdate: ({ candidates }) => { build(candidates).then((ok) => { if (ok) draw(); }); } });
      if (signal.aborted) return;
      await build(result.candidates);
      if (signal.aborted) return;
    } catch (error) { if (isAbort(error)) return; }
    loading = false;
    draw();
  }

  // ------------------------------------------------------------ plateformes (TMDB)
  const platformsOn = () => watch.available() && filters.platforms.length > 0;
  function checkPlatforms(list) {
    const todo = list.filter((e) => !providersCache.has(keyOf(e.candidate))).slice(0, 40);
    if (!todo.length || checking) return;
    checking = true;
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !signal.aborted) {
        const work = todo[next++].candidate;
        try {
          const data = await watch.providersOf(work, { signal });
          providersCache.set(keyOf(work), (data.flatrate || []).map((p) => p.id));
        } catch (error) { if (isAbort(error)) return; providersCache.set(keyOf(work), []); }
      }
    };
    Promise.all([worker(), worker(), worker(), worker()]).finally(() => { checking = false; if (!signal.aborted) draw(); });
  }

  // ------------------------------------------------------------ entre potes
  let groupRun = 0;
  async function computeGroup() {
    const run = ++groupRun;
    const present = friends.filter((f) => session.present.has(f.id));
    if (!session.mates || !present.length) { group = null; groupNote = ''; draw(); return; }
    const pool = tonightPicks(entries, { filters, refusals: refusalWeights(readRefusals()) }).list.slice(0, 80);
    const keys = pool.map((e) => e.key);
    // (dit seulement si ça dure : sinon la ligne arrivait et repartait aussitôt, et la page descendait puis remontait)
    const patience = setTimeout(() => { if (run === groupRun && !signal.aborted) { groupNote = 'On croise vos goûts…'; draw(); } }, 600);
    const payload = pool.map((e) => ({ k: e.key, q: e.candidate.wikidata_id || (e.candidate.source === 'wikidata' ? e.candidate.source_id : ''), g: (e.candidate.genres || []).slice(0, 6), d: (e.candidate.directors || []).map((p) => p.id).filter(Boolean).slice(0, 4) }));
    const notes = [];
    const perFriend = await Promise.all(present.map(async (friend) => {
      const missing = payload.filter((p) => !groupCache.has(`${friend.id}:${p.k}`));
      if (missing.length) {
        const { data, error } = await sb.rpc('duo_match', { p_friend: friend.id, p_works: missing });
        if (error) {
          notes.push(/pas_assez_de_notes/.test(error.message || '') ? `${friend.pseudo} n’a pas encore assez de notes : ses goûts ne comptent pas.` : `Goûts de ${friend.pseudo} indisponibles pour le moment.`);
          return null;
        }
        for (const row of data || []) groupCache.set(`${friend.id}:${row.k}`, Number(row.match));
      }
      return friend;
    }));
    let seen = new Set();
    let seenKnown = false;
    const { data: seenRows, error: seenError } = await sb.rpc('tonight_seen', { p_friends: present.map((f) => f.id), p_keys: keys });
    if (!seenError) { seen = new Set((seenRows || []).map((r) => r.k)); seenKnown = true; }
    clearTimeout(patience);
    if (run !== groupRun || signal.aborted) return;
    const counted = perFriend.filter(Boolean);
    const matches = new Map();
    for (const k of keys) {
      const values = counted.map((f) => groupCache.get(`${f.id}:${k}`)).filter((v) => v != null);
      if (values.length) matches.set(k, values.reduce((a, b) => a + b, 0) / values.length);
    }
    group = { matches, seen, seenKnown };
    groupNote = notes.join(' ');
    session.offset = 0;
    draw();
  }

  // ------------------------------------------------------------ dessin
  const chip = (label, pressed, onClick, extra = {}) => h('button', { class: 'tn-chip', type: 'button', 'aria-pressed': String(!!pressed), onClick, ...extra }, label);
  let openPanel = ''; // 'genres' | 'duree' | 'annees' | ''
  const changed = () => { session.offset = 0; surprised = null; message = ''; draw(); if (session.mates && session.present.size) computeGroup(); };

  /** Mes soirées ciné : lues seulement en mode « Entre potes » (rien n'est demandé quand on regarde seul). */
  async function loadNights() {
    if (!state.potes || !session.mates) return;
    const list = await myNights().catch(() => null);
    if (!list || signal.aborted) return;
    nights = list;
    draw();
  }
  const nightBlock = () => (state.potes && session.mates && friends.length ? [nightRows(nights, {
    onOpen: (night) => openNight(night, { onChange: loadNights }),
    onNew: () => openNewNight({ friends: friends.map(({ id, pseudo }) => ({ id, pseudo })), present: session.present, onDone: loadNights }),
  })] : []);

  function companion() {
    const seg = h('div', { class: 'tn-seg', role: 'group', 'aria-label': 'Avec qui ?' },
      h('button', { type: 'button', 'aria-pressed': String(!session.mates), onClick: () => { session.mates = false; group = null; changed(); } }, 'Seul'),
      h('button', { type: 'button', 'aria-pressed': String(session.mates), onClick: () => { session.mates = true; changed(); loadNights(); } }, 'Entre potes'));
    if (!session.mates) return [seg];
    if (!state.social) return [seg, h('p', { class: 'muted tn-note' }, 'Ajoute des amis (onglet Amis) pour préparer une soirée entre potes.')];
    const who = friends.length
      ? h('div', { class: 'tn-mates' }, friends.map((f) => h('button', {
        class: 'tn-mate', type: 'button', 'aria-pressed': String(session.present.has(f.id)), 'aria-label': `${f.pseudo} est là`,
        onClick: () => { if (session.present.has(f.id)) session.present.delete(f.id); else { session.present.add(f.id); did('entre-potes'); } changed(); },
      }, h('span', { class: 'tn-mate__av', 'aria-hidden': 'true' }, (f.pseudo[0] || '?').toLocaleUpperCase('fr')), h('span', { class: 'tn-mate__name' }, f.pseudo))))
      : h('p', { class: 'muted tn-note' }, 'Ajoute des amis (onglet Amis) pour préparer une soirée entre potes.');
    return [seg, h('p', { class: 'muted tn-note' }, 'Qui est là ce soir ? Le programme évite ce que l’un de vous a déjà vu (quand il partage ses notes) et croise vos goûts.'), who,
      ...(groupNote ? [h('p', { class: 'muted tn-note', 'aria-live': 'polite' }, groupNote)] : [])];
  }

  function filterBar() {
    const rows = [];
    rows.push(h('div', { class: 'tn-chips', role: 'group', 'aria-label': 'Type et durée' },
      ...[['', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([v, label]) => chip(label, filters.kind === v, () => { filters.kind = v; changed(); })),
      chip('Moins de 100 min', filters.short, () => { filters.short = !filters.short; changed(); })));
    if (watch.available()) {
      const mine = watch.myProviders();
      rows.push(mine.length
        ? h('div', { class: 'tn-chips', role: 'group', 'aria-label': 'Mes plateformes' }, mine.map((p) => chip(p.name, filters.platforms.includes(p.id), () => {
          filters.platforms = filters.platforms.includes(p.id) ? filters.platforms.filter((id) => id !== p.id) : [...filters.platforms, p.id];
          changed();
        })))
        : h('div', { class: 'tn-chips' }, h('a', { class: 'tn-chip tn-chip--link', href: '#/reglages/abonnements' }, 'Choisir mes plateformes')));
    }
    const genresLabel = filters.genres.length ? `Genres : ${filters.genres.length > 1 ? `${filters.genres.length}` : filters.genres[0]}` : 'Genres : tous';
    const durLabel = `Durée max : ${(MAX_DURATIONS.find(([v]) => v === filters.maxMinutes) || MAX_DURATIONS[0])[1].toLowerCase()}`;
    const yearsLabel = `Années : ${(YEAR_RANGES.find(([v]) => v === filters.years) || YEAR_RANGES[0])[1].toLowerCase()}`;
    const toggle = (name) => () => { openPanel = openPanel === name ? '' : name; draw(); };
    rows.push(h('div', { class: 'tn-chips', role: 'group', 'aria-label': 'Plus de filtres' },
      chip(genresLabel, filters.genres.length || openPanel === 'genres', toggle('genres'), { 'aria-expanded': String(openPanel === 'genres') }),
      chip(durLabel, filters.maxMinutes || openPanel === 'duree', toggle('duree'), { 'aria-expanded': String(openPanel === 'duree') }),
      chip(yearsLabel, filters.years || openPanel === 'annees', toggle('annees'), { 'aria-expanded': String(openPanel === 'annees') })));
    if (openPanel === 'genres') {
      const counts = new Map();
      for (const e of entries) for (const g of e.candidate.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
      const list = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([g]) => g);
      rows.push(h('div', { class: 'tn-panel', role: 'group', 'aria-label': 'Genres' },
        chip('Tous', !filters.genres.length, () => { filters.genres = []; changed(); }),
        ...list.map((g) => chip(g, filters.genres.includes(g), () => { filters.genres = filters.genres.includes(g) ? filters.genres.filter((x) => x !== g) : [...filters.genres, g]; changed(); }))));
    } else if (openPanel === 'duree') {
      rows.push(h('div', { class: 'tn-panel', role: 'group', 'aria-label': 'Durée maximale' }, MAX_DURATIONS.map(([v, label]) => chip(label, filters.maxMinutes === v, () => { filters.maxMinutes = v; changed(); }))));
    } else if (openPanel === 'annees') {
      rows.push(h('div', { class: 'tn-panel', role: 'group', 'aria-label': 'Années' }, YEAR_RANGES.map(([v, label]) => chip(label, filters.years === v, () => { filters.years = v; changed(); }))));
    }
    return rows;
  }

  function moodBox() {
    const current = moods.find((m) => m.key === session.mood) || null;
    const top = current || moods[0];
    if (!top) return [];
    const applied = !!current && current.key === top.key;
    const card = h('button', { class: 'tn-mood', type: 'button', 'aria-pressed': String(applied), onClick: () => { session.mood = applied ? null : top.key; changed(); } },
      h('strong', {}, `Humeur détectée : ${top.label}`),
      h('span', {}, `${top.reason} ${applied ? 'Appuie pour la retirer.' : 'Appuie pour l’appliquer.'}`));
    const others = moods.filter((m) => m.key !== top.key);
    return [card, ...(others.length ? [h('div', { class: 'tn-chips tn-chips--moods', role: 'group', 'aria-label': 'Autres humeurs' },
      h('span', { class: 'tn-chips__lead' }, 'Ou :'),
      ...others.map((m) => chip(m.label, false, () => { session.mood = m.key; changed(); }, { title: m.reason })))] : [])];
  }

  function card(pick) {
    const work = pick.candidate;
    remember(work);
    const known = findItem(work.source, work.source_id);
    const listed = pick.fromList || (known && isInWatchlist(known.id));
    const providers = providersCache.get(pick.key);
    const mine = watch.myProviders().filter((p) => providers?.includes(p.id)).map((p) => p.name);
    const meta = [work.year, typeLabel(work), durationText(work), mine[0]].filter(Boolean).join(' · ');
    const add = listed
      ? h('button', { class: 'btn btn--small tn-add', type: 'button', disabled: true }, 'Dans ta liste')
      : h('button', { class: 'btn btn--small btn--primary tn-add', type: 'button', onClick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        const started = startWatchAdded(button); // coche et affiche qui file dès le toucher (après la V7)
        try {
          await addToWatchlist({ ...work, credits_at: null });
          showWatchAdded(work, button, { onUndone: () => draw(), started });
          message = `« ${work.title} » ajouté à « À voir ».`;
          draw();
        } catch { started?.cancel(); button.disabled = false; showFailed({}); }
      } }, 'À voir');
    const no = h('button', { class: 'btn btn--small tn-no', type: 'button', onClick: () => {
      addRefusal(work);
      message = 'Noté : il en proposera moins comme ça.';
      surprised = null;
      draw();
    } }, 'Pas ce soir');
    const names = friends.filter((f) => session.present.has(f.id)).map((f) => f.pseudo);
    const reason = whyText(pick, { mood: moods.find((m) => m.key === session.mood), group: session.mates && group ? group : null, names });
    const node = h('article', { class: 'tn-card', dataset: { key: pick.key } },
      h('a', { class: 'tn-card__poster', href: itemUrl(work), tabindex: '-1', 'aria-hidden': 'true' }, poster(work)),
      h('div', { class: 'tn-card__body' },
        h('h3', { class: 'tn-card__title' }, h('a', { href: itemUrl(work) }, work.title)),
        h('p', { class: 'tn-card__meta' }, meta),
        h('p', { class: 'tn-card__why' }, reason),
        h('div', { class: 'tn-card__acts' }, add, no)));
    // V8 : toucher la carte (hors boutons) ouvre la feuille de la suggestion
    node.addEventListener('click', (event) => {
      if (!plainClick(event) || event.target.closest('button')) return;
      event.preventDefault();
      openSuggestion(work, {
        why: [reason],
        listed,
        onSeen: () => { entries = entries.filter((e) => keyOf(e.candidate) !== pick.key); if (surprised?.key === pick.key) surprised = null; draw(); },
        onLater: () => { message = `« ${work.title} » ajouté à « À voir ».`; draw(); },
        onLaterUndone: () => draw(),
      });
    });
    return node;
  }

  function draw() {
    if (signal.aborted) return;
    const mood = moods.find((m) => m.key === session.mood) || null;
    const { list, waiting } = tonightPicks(entries, {
      filters, mood, refusals: refusalWeights(readRefusals()),
      providers: platformsOn() ? providersCache : null, group: session.mates ? group : null,
    });
    if (platformsOn() && waiting) {
      const pool = tonightPicks(entries, { filters: { ...filters, platforms: [] }, mood, refusals: refusalWeights(readRefusals()) }).list;
      checkPlatforms(pool);
    }
    const n = list.length;
    if (session.offset >= n) session.offset = 0;
    let shown = list.slice(session.offset, session.offset + SHOWN);
    if (shown.length < SHOWN && n > SHOWN) shown = [...shown, ...list.slice(0, SHOWN - shown.length)];
    if (surprised) shown = [surprised, ...shown.filter((p) => p.key !== surprised.key)].slice(0, SHOWN);
    // plateformes des propositions affichées (pour les écrire sous le titre)
    if (watch.available() && watch.myProviders().length) checkPlatforms(shown);

    const count = loading && !n ? 'Préparation des idées…' : `${n} idée${n > 1 ? 's' : ''}${platformsOn() && waiting ? ` (vérification des plateformes : ${waiting} restante${waiting > 1 ? 's' : ''})` : ''}`;
    const results = shown.length ? h('div', { class: 'tn-results' }, shown.map(card))
      : loading ? h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Préparation des idées…')
        : emptyState({ iconName: 'sparkles', title: 'Rien ne correspond', text: entries.length ? 'Change un filtre ou une humeur : il y aura sûrement quelque chose.' : 'Note quelques œuvres ou ajoute-en à « À voir » : on trouvera des idées pour ce soir.' });
    body.replaceChildren(
      ...companion(),
      ...filterBar(),
      ...moodBox(),
      h('p', { class: 'tn-label' }, count),
      results,
      ...(n > SHOWN ? [h('button', { class: 'btn btn--block tn-more', type: 'button', onClick: () => { session.offset = (session.offset + SHOWN) % n; surprised = null; message = ''; draw(); } }, 'Autre chose')] : []),
      ...(n ? [h('button', { class: 'btn btn--block tn-surprise', type: 'button', onClick: () => {
        surprised = surprise(list);
        message = surprised ? 'Tirage au hasard parmi ce qui te correspond.' : '';
        draw();
      } }, icon('sparkles', 16), 'Surprends-moi')] : []),
      h('p', { class: 'tn-msg', 'aria-live': 'polite' }, message),
      ...nightBlock());
  }

  // amis (pour « Entre potes ») : chargés tout de suite, sans attendre
  if (state.social) {
    import('../friends.js').then((m) => m.loadFriendships()).then((data) => {
      if (signal.aborted) return;
      friends = data.friends || [];
      for (const id of [...session.present]) if (!friends.some((f) => f.id === id)) session.present.delete(id);
      draw();
      if (session.mates && session.present.size) computeGroup();
    }).catch(() => {});
  }
  load();
  loadNights();
  // notification touchée (#/ce-soir?soiree=…) : la soirée s'ouvre par-dessus ; l'adresse redevient simple
  const asked = new URLSearchParams(query).get('soiree');
  if (asked && state.potes) {
    history.replaceState(history.state, '', '#/ce-soir');
    openNightById(asked, { onChange: loadNights });
  }
  return () => controller.abort();
}
