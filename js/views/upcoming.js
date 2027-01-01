// ============================================================================
//  Page « Prochainement » : sorties de films (Wikidata), prochains épisodes de
//  mes séries et nouvelles séries très attendues (TVMaze), avec une section
//  « Pour toi » tirée de mon profil de goûts. Chaque source est indépendante :
//  si l'une ne répond pas, l'autre s'affiche quand même.
//  (V6 bonus) « De tes réalisateurs et acteurs préférés » : leurs prochains films annoncés (Wikidata),
//  avec « À voir » pour être prévenu le jour de la sortie (notifications « sorties »).
// ============================================================================
import { h, icon, toast, formatDate, todayISO, shiftDate, isAbort } from '../utils.js';
import { state, findItem, ratingsOf, isInWatchlist, addToWatchlist, removeFromWatchlist, subscribe } from '../store.js';
import { loadItem, thumbnail } from '../catalog.js';
import { poster, itemUrl, emptyState, pageHeader } from '../ui/cards.js';
import { upcomingFilms, upcomingPremieres, nextEpisode, showUpdates, releaseDates, kept, keep, isRecent } from '../api/upcoming.js';
import { onPageRefresh } from '../live.js';
import { getFilmsFacts, getCredits, upcomingByPeople } from '../api/wikidata.js';
import { attendre, gouts, noter } from '../moteur.js';
import { MIN_RATED } from '../reco/profile.js';

// ----------------------------------------------------------------- dates
const toUTC = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
/** Nombre de jours entre aujourd'hui et une date AAAA-MM-JJ. */
export function daysUntil(iso) { return Math.round((toUTC(iso) - toUTC(todayISO())) / 86400000); }
/** « Aujourd'hui », « Demain », « Dans 12 jours »… */
export function countdown(iso) {
  const n = daysUntil(iso);
  if (n < 0) return 'Disponible';
  if (n === 0) return 'Aujourd’hui';
  return n === 1 ? 'Demain' : `Dans ${n} jours`;
}
/** Lundi de la semaine d'une date. */
function mondayOf(iso) {
  const dow = (new Date(toUTC(iso)).getUTCDay() + 6) % 7; // lundi = 0
  return shiftDate(iso, -dow);
}
function weekLabel(monday) {
  const [y, m, d] = monday.split('-').map(Number);
  return `Semaine du ${new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d))}`;
}

export function renderUpcoming(root) {
  const controller = new AbortController();
  const { signal } = controller;
  // Dernières versions gardées dans le navigateur : affichées tout de suite,
  // puis remplacées en silence quand les sources ont répondu.
  const me = state.user?.id || '';
  const keptMine = kept(`mine:${me}`)?.value || {};
  try { localStorage.removeItem(`macinetheque:prochainement:foryou:${me}`); } catch { /* indisponible */ } // ancienne copie (raisons « [object Object] » d'avant le correctif)
  const keptForYou = kept(`foryou2:${me}`);
  const data = {
    films: kept('films')?.value || null, filmsError: null, // sorties de films (null = chargement)
    mine: Object.values(keptMine).filter((e) => e.next).map((e) => ({ show: e.show, next: e.next, mine: true })), mineLoading: true, // prochains épisodes de mes séries
    premieres: kept('premieres')?.value || null, premieresError: null, // nouvelles séries attendues
    available: [], // films de ma liste « à voir » enfin sortis
    forYou: keptForYou?.value || null, forYouState: keptForYou ? 'ok' : 'loading', // sélection « Pour toi »
    people: null, peopleState: 'loading', // (V6 bonus) prochains films de mes réalisateurs et acteurs préférés
  };
  let filter = 'all';
  const syncs = new Set(); // boutons « À voir » à mettre à jour
  const posterObserver = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) { posterObserver.unobserve(entry.target); entry.target.__load?.(); }
  }, { rootMargin: '300px' }) : null;

  const content = h('div', { class: 'up__content' });
  const tabs = h('div', { class: 'up__tabs', role: 'group', 'aria-label': 'Filtrer' },
    [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([key, label]) => {
      const b = h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(key === filter), dataset: { filter: key } }, label);
      b.addEventListener('click', () => {
        filter = key;
        for (const other of tabs.children) other.setAttribute('aria-pressed', String(other.dataset.filter === key));
        drawNow();
      });
      return b;
    }));
  root.replaceChildren(pageHeader('Prochainement', 'Les sorties à venir : films, nouveaux épisodes et séries attendues'), tabs, content);

  // ------------------------------------------------------- bouton « À voir »
  function watchButton(item) {
    const button = h('button', { class: 'btn btn--small up-card__btn', type: 'button' });
    const sync = () => {
      const saved = findItem(item.source, item.source_id);
      const inList = isInWatchlist(saved?.id);
      button.replaceChildren(icon(inList ? 'check' : 'plus', 16), 'À voir');
      button.classList.toggle('btn--active', inList);
      button.setAttribute('aria-pressed', String(inList));
    };
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const saved = findItem(item.source, item.source_id);
        if (isInWatchlist(saved?.id)) { await removeFromWatchlist(saved.id); toast('Retiré de ta liste à voir'); } else {
          // on enregistre la fiche complète (résumé, saisons…), pas seulement la carte
          const full = saved || await loadItem(item.source, item.source_id, signal);
          await addToWatchlist(full);
          toast('Ajouté à ta liste à voir');
        }
      } catch (error) {
        if (!isAbort(error)) toast(`Impossible d’enregistrer : ${error.message}`, 'error');
      }
      button.disabled = false;
      sync();
    });
    syncs.add(sync);
    sync();
    return button;
  }

  // ------------------------------------------------------------- une carte
  /** entry : { item, date, label, badge, reason, when (texte de date à la place de la date exacte) } */
  function upCard({ item, date, label, badge = null, reason = null, when = null }) {
    let box = poster(item);
    const holder = h('div', { class: 'up-card__poster' }, box);
    if (!item.thumb_url && !item.poster_url && item.wiki) { // film Wikidata : l'affiche vient de Wikipédia, chargée à l'approche
      holder.__load = async () => {
        const url = await thumbnail(item, signal).catch(() => null);
        if (url && holder.isConnected) { box = poster({ ...item, thumb_url: url }); holder.replaceChildren(box); }
      };
      if (posterObserver) posterObserver.observe(holder); else holder.__load();
    }
    const saved = findItem(item.source, item.source_id);
    return h('article', { class: 'up-card' },
      h('a', { class: 'up-card__link', href: itemUrl(item), 'aria-label': item.title },
        h('div', { class: 'up-card__top' }, holder,
          h('span', { class: `up-card__when${badge ? ' up-card__when--ok' : ''}` }, badge || countdown(date))),
        h('h3', { class: 'up-card__title' }, item.title),
        h('p', { class: 'up-card__meta' }, [label, when || formatDate(date, { short: true })].filter(Boolean).join(' · ')),
        ...(reason ? [h('p', { class: 'up-card__reason' }, reason)] : [])),
      watchButton(saved ? { ...item, source: saved.source, source_id: saved.source_id } : item));
  }

  const weeks = (entries) => {
    const groups = new Map();
    for (const entry of entries) {
      const key = mondayOf(entry.date);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([monday, list]) =>
      h('section', { class: 'up-week' }, h('h3', { class: 'up-week__title' }, weekLabel(monday)),
        h('div', { class: 'up-grid' }, list.map(upCard))));
  };
  const skeleton = (count = 6) => h('div', { class: 'up-grid', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('div', { class: 'up-card up-card--skeleton' },
      h('div', { class: 'up-card__poster skeleton' }), h('div', { class: 'skeleton skeleton--line' }), h('div', { class: 'skeleton skeleton--line skeleton--short' }))));
  const note = (text, retry) => h('div', { class: 'up-note', role: 'status' }, h('p', {}, text),
    ...(retry ? [h('button', { class: 'btn btn--small', type: 'button', onClick: retry }, icon('refresh', 16), 'Réessayer')] : []));

  // ------------------------------------------------------------ entrées
  const filmEntries = () => {
    const list = (data.films || []).map((film) => ({ item: film, date: film.date, label: 'Film' }));
        return list.sort((a, b) => a.date.localeCompare(b.date));
  };
  const serieEntries = () => {
    const seen = new Set();
    const out = [];
    for (const { show, next, mine } of [...data.mine, ...(data.premieres || [])]) {
      if (seen.has(show.source_id)) continue;
      seen.add(show.source_id);
      const label = next.number === 1 ? (next.season === 1 ? 'Nouvelle série' : `Nouvelle saison ${next.season}`) : `S${next.season}É${next.number}`;
      out.push({ item: show, date: next.date, label, mine });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  };

  // -------------------------------------------------------------- dessin
  // (après la V6) Les réponses arrivent par dizaines : les redessins sont regroupés, et l'écart entre deux
  // redessins vaut 4 fois le temps du dernier (de 16 à 400 ms) : la page ne passe jamais plus d'un cinquième
  // de son temps à se redessiner (sur téléphone, redessiner à chaque réponse la bloquait 2 à 4 s en tout),
  // et un ordinateur rapide redessine presque aussitôt.
  let drawTimer = null;
  let lastDraw = 0;
  let drawCost = 0;
  function draw() {
    if (drawTimer) return;
    const gap = Math.min(400, Math.max(16, drawCost * 4));
    drawTimer = setTimeout(() => { drawTimer = null; if (!signal.aborted) drawNow(); }, Math.max(0, gap - (performance.now() - lastDraw)));
  }
  function drawNow() {
    clearTimeout(drawTimer);
    drawTimer = null;
    const started = performance.now();
    paint();
    lastDraw = performance.now();
    drawCost = lastDraw - started;
  }
  function paint() {
    syncs.clear();
    const parts = [];
    // Pour toi
    if (data.forYouState !== 'none') {
      const picks = (data.forYou || []).filter((p) => filter === 'all' || p.item.type === filter);
      parts.push(h('section', { class: 'up-foryou' },
        h('h2', { class: 'section-title' }, icon('sparkles', 18), ' Pour toi'),
        data.forYouState === 'loading' ? h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Je cherche les sorties qui te correspondent…')
          : data.forYouState === 'cold' ? h('p', { class: 'muted' }, 'Note quelques films ou séries : je repérerai ici les sorties qui te correspondent.')
            : picks.length ? h('div', { class: 'up-row' }, picks.map(upCard))
              : h('p', { class: 'muted' }, 'Rien de particulier pour tes goûts dans les prochaines sorties.')));
    }
    // (V6 bonus) De tes réalisateurs et acteurs préférés
    if (filter !== 'serie' && data.peopleState !== 'none') {
      parts.push(h('section', { class: 'up-foryou up-people' },
        h('h2', { class: 'section-title' }, icon('user', 18), ' De tes réalisateurs et acteurs préférés'),
        data.peopleState === 'loading' ? h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Je cherche les prochains films de tes personnes préférées…')
          : data.peopleState === 'cold' ? h('p', { class: 'muted' }, 'Note quelques films : je repérerai ici les prochains films de tes réalisateurs et acteurs préférés.')
            : data.people?.length ? h('div', {},
              h('p', { class: 'muted up-people__hint' }, 'Ajoute-les à « À voir » : tu seras prévenu le jour de leur sortie (notifications « sorties de ta liste à voir »).'),
              h('div', { class: 'up-row' }, data.people.map(upCard)))
              : h('p', { class: 'muted' }, 'Aucun nouveau film annoncé pour tes réalisateurs et acteurs préférés pour le moment.')));
    }
    // Films
    if (filter !== 'serie') {
      const entries = filmEntries();
      const coming = entries.filter((e) => daysUntil(e.date) >= 0);
      parts.push(h('section', { class: 'up-section' },
        h('h2', { class: 'section-title' }, 'Films'),
        ...(data.available.length ? [h('div', { class: 'up-week' }, h('h3', { class: 'up-week__title' }, 'Disponible maintenant'),
          h('div', { class: 'up-grid' }, data.available.map((e) => upCard({ ...e, badge: 'Disponible' }))))] : []),
        data.films === null && !data.filmsError ? skeleton()
          : data.filmsError ? note('Les sorties de films n’ont pas pu être chargées (Wikidata ne répond pas).', loadFilms)
            : coming.length ? h('div', {}, weeks(coming))
              : emptyState({ iconName: 'calendar', title: 'Aucune sortie trouvée', text: 'Aucun film connu n’est annoncé dans les prochains mois.' })));
    }
    // Séries
    if (filter !== 'film') {
      const entries = serieEntries();
      const loading = data.mineLoading || data.premieres === null;
      parts.push(h('section', { class: 'up-section' },
        h('h2', { class: 'section-title' }, 'Séries'),
        ...(data.premieresError ? [note('Les nouvelles séries attendues n’ont pas pu être chargées (TVMaze ne répond pas).', loadPremieres)] : []),
        entries.length ? h('div', {}, weeks(entries))
          : loading ? skeleton()
            : emptyState({ iconName: 'calendar', title: 'Pas de nouvel épisode annoncé', text: 'Commence une série ou ajoute-en une à ta liste « à voir » : ses prochains épisodes apparaîtront ici.' }),
        ...(entries.length && loading ? [h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Recherche d’autres séries…')] : [])));
    }
    content.replaceChildren(...parts);
  }

  // ---------------------------------------------------------- chargements
  // Durées de validité des copies gardées (en heures)
  // (après la V6) premières : 12 h (les séries très attendues sont annoncées des semaines à l'avance)
  const FRESH = { films: 12, premieres: 12, mine: 6, foryou: 6 };

  async function loadFilms({ force = false } = {}) {
    data.filmsError = null;
    if (!force && data.films && isRecent(kept('films'), FRESH.films)) {
      computeForYou();
      await loadAvailable().catch(() => {}); // dates des films de ma liste, sans bloquer le reste
      if (!signal.aborted) draw();
      return;
    }
    if (!data.films) draw();
    try {
      data.films = await upcomingFilms(signal, 120, { force });
      keep('films', data.films);
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      if (!data.films) data.filmsError = error.message; // on garde l'ancienne liste si on en a une
    }
    if (signal.aborted) return;
    draw(); // les sorties s'affichent sans attendre la suite
    computeForYou({ force });
    // ensuite : dates de sortie des films de ma liste « à voir » (jamais bloquant)
    try { await loadAvailable(); } catch (error) { if (isAbort(error) || signal.aborted) return; }
    if (!signal.aborted) draw();
  }

  /** Films de ma liste « à voir » : sortis depuis que je les ai ajoutés, ou à venir hors liste connue. */
  async function loadAvailable() {
    const wl = [...state.watchlist.entries()].map(([id, at]) => ({ item: state.items.get(id), at })).filter((e) => e.item?.type === 'film');
    const qidOfItem = (it) => (it.source === 'wikidata' ? it.source_id : it.wikidata_id);
    const candidates = wl.filter((e) => qidOfItem(e.item) && e.item.year >= Number(String(e.at).slice(0, 4)));
    if (!candidates.length) return;
    const dates = await releaseDates(candidates.map((e) => qidOfItem(e.item)), signal);
    const today = todayISO();
    data.available = [];
    for (const { item, at } of candidates) {
      const date = dates.get(qidOfItem(item));
      if (!date) continue;
      if (date <= today && date > String(at).slice(0, 10)) data.available.push({ item, date, label: 'Film' });
      else if (date > today && !(data.films || []).some((f) => f.source_id === qidOfItem(item))) data.films = [...(data.films || []), { ...item, date, links: 0 }];
    }
  }

  /**
   * Prochains épisodes de mes séries (commencées ou « à voir ») : seules les
   * séries pas vérifiées depuis 6 h sont redemandées à TVMaze, 4 à la fois.
   * (après la V6) Avant cela, une seule requête demande à TVMaze quelles séries ont changé
   * depuis la dernière vérification : les autres gardent leur réponse, sans requête.
   */
  async function loadMine({ force = false } = {}) {
    const started = new Set(state.ratings.filter((r) => r.episode != null).map((r) => r.item_id));
    const shows = [...state.items.values()].filter((it) => it.type === 'serie' && it.source === 'tvmaze' && it.status !== 'abandoned'
      && (started.has(it.id) || state.watchlist.has(it.id)));
    const cache = { ...(kept(`mine:${me}`)?.value || {}) };
    const now = Date.now();
    const limit = now - FRESH.mine * 3600000;
    const stale = (saved) => force || !cache[saved.id] || cache[saved.id].t < limit;
    await confirmUnchanged(shows.filter(stale), cache, now, { force });
    // 60 demandes au plus par visite (TVMaze en limite le nombre) : d'abord les séries jamais vérifiées, puis les plus
    // anciennes ; les suivantes passeront à la prochaine visite, et celles déjà connues restent affichées
    const age = (saved) => cache[saved.id]?.t || 0;
    const todo = shows.filter(stale).sort((a, b) => age(a) - age(b) || b.id - a.id).slice(0, 60);
    const rebuild = () => {
      data.mine = shows.map((saved) => cache[saved.id]).filter((e) => e?.next).map((e) => ({ show: e.show, next: e.next, mine: true }));
    };
    rebuild();
    let next = 0;
    let lastDrawn = 0;
    // plus de pause entre deux séries : en cas de « trop de demandes » (429), TVMaze conseille
    // simplement d'attendre un peu et de réessayer (c'est ce que fait nextEpisode)
    const worker = async () => {
      while (next < todo.length && !signal.aborted) {
        const saved = todo[next++];
        try {
          const { show, next: ep } = await nextEpisode(saved.source_id, signal);
          cache[saved.id] = { t: Date.now(), show: { ...show, id: saved.id }, next: ep };
        } catch (error) { if (isAbort(error)) return; /* cette série : on garde l'ancienne réponse */ }
        rebuild();
        if (!signal.aborted && Date.now() - lastDrawn > 400) { lastDrawn = Date.now(); draw(); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    for (const id of Object.keys(cache)) if (!shows.some((saved) => String(saved.id) === id)) delete cache[id];
    keep(`mine:${me}`, cache);
    data.mineLoading = false;
    if (!signal.aborted) draw();
  }

  /**
   * (après la V6) Copies à revérifier : TVMaze dit en une requête quelles séries ont changé
   * depuis un jour ou une semaine. Une série qui n'a pas changé depuis sa dernière vérification,
   * et dont l'épisode annoncé n'est pas encore passé, garde sa réponse (marquée vérifiée maintenant).
   * En cas d'échec, rien n'est marqué : chaque série est revérifiée comme avant.
   */
  async function confirmUnchanged(staleShows, cache, now, { force }) {
    const today = todayISO();
    const checkable = staleShows.filter((saved) => {
      const entry = cache[saved.id];
      return !force && entry && entry.t > now - 6.5 * 86400000 && (!entry.next || entry.next.date >= today);
    });
    if (checkable.length < 2) return; // une ou deux séries : autant les redemander directement
    try {
      const since = checkable.every((saved) => cache[saved.id].t > now - 23 * 3600000) ? 'day' : 'week';
      const updates = await showUpdates(since, signal);
      for (const saved of checkable) {
        const changed = Number(updates?.[saved.source_id] || 0) * 1000;
        if (changed < cache[saved.id].t) cache[saved.id] = { ...cache[saved.id], t: now };
      }
    } catch (error) {
      if (isAbort(error)) return;
      // TVMaze ne répond pas à cette question : on revérifie série par série
    }
  }

  async function loadPremieres({ force = false } = {}) {
    data.premieresError = null;
    if (!force && data.premieres && isRecent(kept('premieres'), FRESH.premieres)) { draw(); computeForYou(); return; }
    if (!data.premieres) draw();
    try {
      const list = await upcomingPremieres(signal, 14, (part) => { if (!signal.aborted && !data.premieres) { data.premieres = part; draw(); } });
      data.premieres = list;
      keep('premieres', list);
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      if (!data.premieres) { data.premieresError = error.message; data.premieres = []; }
    }
    if (signal.aborted) return;
    draw();
    computeForYou({ force });
  }

  /** « Pour toi » : sorties proches de mes goûts (même profil que la page Pour toi). */
  let forYouRun = 0;
  async function computeForYou({ force = false } = {}) {
    // on attend les deux sources ; une source en panne compte comme une liste vide
    // (sinon la section « Pour toi » chercherait sans fin)
    if ((data.films === null && !data.filmsError) || data.premieres === null) return;
    if (!force && data.forYouState === 'ok' && isRecent(kept(`foryou2:${me}`), FRESH.foryou)) return; // sélection récente gardée
    const run = ++forYouRun;
    try {
      const { rated } = await attendre(gouts());
      if (run !== forYouRun || signal.aborted) return;
      if (rated < MIN_RATED) { data.forYouState = 'cold'; draw(); return; }
      const films = (data.films || []).filter((f) => f.source === 'wikidata' && !ratingsOf(findItem('wikidata', f.source_id)?.id).length)
        .sort((a, b) => b.links - a.links).slice(0, 60);
      const qids = films.map((f) => f.source_id);
      // fiches et équipes gardées deux semaines dans le navigateur : instantané la fois suivante
      const [facts, credits] = await Promise.all([
        qids.length ? getFilmsFacts(qids, signal, { keep: true }) : new Map(),
        qids.length ? getCredits(qids, signal, { keep: true }).catch(() => new Map()) : new Map(),
      ]);
      if (run !== forYouRun || signal.aborted) return;
      const found = []; // { item, date, label, candidate }
      for (const film of films) {
        const f = facts.get(film.source_id);
        if (!f) continue;
        const c = credits.get(film.source_id) || {};
        const candidate = { type: 'film', genres: f.genres, countries: f.countries, year: film.year, directors: f.directors, actors: c.actors || [], popularity: 0 };
        found.push({ item: film, date: film.date, label: 'Film', candidate });
      }
      for (const { show, next } of data.premieres || []) {
        if (findItem('tvmaze', show.source_id)) continue;
        found.push({ item: show, date: next.date, label: 'Nouvelle série', candidate: { type: 'serie', genres: show.genres, countries: show.countries, year: show.year, popularity: 0 } });
      }
      const notes = found.length ? await noter(found.map((entry) => entry.candidate)) : [];
      if (run !== forYouRun || signal.aborted) return;
      const scored = found.map(({ item, date, label }, i) => ({ item, date, label, value: notes[i].value, reason: reasonOf(notes[i]) }));
      data.forYou = scored.filter((s) => s.value >= 0.3).sort((a, b) => b.value - a.value).slice(0, 8);
      data.forYouState = 'ok';
      keep(`foryou2:${me}`, data.forYou);
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      data.forYouState = 'none'; // calcul impossible : on n'affiche pas la section
    }
    if (!signal.aborted) draw();
  }
  /** « Parce que tu as aimé X · même réalisateur : … », ou null si rien de mes goûts ne l'explique. */
  const reasonOf = ({ reason, reasonKey }) => (reasonKey === 'populaire' ? null
    : `${reason.liked?.title ? `Parce que tu as aimé ${reason.liked.title} · ` : ''}${reason.text}`);

  /** (V6 bonus) Les prochains films de mes réalisateurs (6) et acteurs (8) préférés, gardés 1 jour. */
  async function loadPeople() {
    try {
      const { rated, personnes: people } = await attendre(gouts());
      if (signal.aborted) return;
      if (rated < MIN_RATED || !people.length) { data.peopleState = 'cold'; draw(); return; }
      const byId = new Map(people.map((p) => [p.id, p]));
      const rows = await upcomingByPeople(people.map((p) => p.id), signal);
      const films = new Map(); // un film, même avec deux de mes personnes préférées, n'apparaît qu'une fois
      for (const row of rows) {
        if (findItem('wikidata', row.qid) && ratingsOf(findItem('wikidata', row.qid).id).length) continue; // déjà vu
        const old = films.get(row.qid);
        if (!old || (row.role === 'realisateur' && old.role !== 'realisateur')) films.set(row.qid, row);
      }
      const chosen = [...films.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 16);
      const facts = chosen.length ? await getFilmsFacts(chosen.map((r) => r.qid), signal, { keep: true }) : new Map();
      if (signal.aborted) return;
      data.people = chosen.map((row) => {
        const fact = facts.get(row.qid);
        if (!fact?.title) return null;
        const person = byId.get(row.person);
        const yearOnly = row.date.endsWith('-01-01'); // Wikidata ne connaît souvent que l'année
        const item = { source: 'wikidata', source_id: row.qid, wikidata_id: row.qid, type: 'film', title: fact.title, year: Number(row.date.slice(0, 4)),
          genres: fact.genres, countries: fact.countries, runtime: fact.runtime, poster_url: fact.commonsImage, thumb_url: fact.commonsImage, wiki: fact.wiki };
        return { item, date: row.date, label: 'Film', badge: yearOnly ? `En ${row.date.slice(0, 4)}` : null, when: yearOnly ? `sortie prévue en ${row.date.slice(0, 4)}` : null,
          reason: person ? (row.role === 'realisateur' ? `Nouveau film de ${person.name}` : `Avec ${person.name}`) : null };
      }).filter(Boolean).slice(0, 12);
      data.peopleState = 'ok';
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      data.peopleState = 'none'; // Wikidata ne répond pas : la section n'est pas affichée
    }
    if (!signal.aborted) draw();
  }

  const unsubscribe = subscribe(() => { for (const sync of syncs) sync(); });
  drawNow();
  loadFilms();
  loadPremieres();
  loadMine();
  loadPeople();
  // tirer pour actualiser : tout est redemandé ; toutes les 5 min : seulement ce qui a vieilli
  onPageRefresh(({ force }) => Promise.all([loadFilms({ force }), loadPremieres({ force }), loadMine({ force })]), { every: 5 * 60 * 1000 });
  return () => { controller.abort(); unsubscribe(); posterObserver?.disconnect(); };
}
