// ============================================================================
//  Statistiques : temps de visionnage, compteurs, notes, genres, pays et
//  acteurs — pour la période choisie (jour, semaine, mois, année ou depuis toujours).
//  Tous les calculs sont demandés à js/moteur.js ; ici on ne fait que les afficher.
// ============================================================================
import { formatRating, binValue } from '../rating.js';
import { h, icon, formatNumber, formatTime, formatDuration, todayISO, initials, isAbort, toast } from '../utils.js';
import { vanish } from '../ui/motion.js';
import { state, collection, loadTmdbRows } from '../store.js';
import { emptyState, pageHeader, poster, itemUrl } from '../ui/cards.js';
import { barChart, rankList } from '../ui/charts.js';
import { starDisplay } from '../ui/stars.js';
import {
  viewingsOf, shiftPeriod, periodLabel, weekStart, addDays, DEFAULT_FILM_MINUTES, DEFAULT_EPISODE_MINUTES, matchesGenre,
} from '../stats/core.js';
import { montrer, stats } from '../moteur.js';
import { timeTab, publicPanel, tastesTab, recordsTab, friendsTab } from './stats-more.js';
import { topCompatFriend as topFriend } from '../friends.js';
import { shareStat } from '../recap/share.js';
import { ensureStatsData } from '../stats/complete.js';
import { goalCard } from './badges.js';
import { statsDoors } from '../ui/doors.js';
import { episodeCode, seasonsOfMeta } from '../anime.js';

// Visionnages calculés une seule fois par version des données (dates de la barre de période, classement entre amis).
const viewings = () => viewingsOf(state.items, state.ratings, state.rev);

// Réglages gardés tant que l'onglet reste ouvert
const view = { period: { kind: 'all', key: '' }, actors: 'all', notes: 'works', tab: 'resume', kind: 'all', genre: '' };
const TABS = [['resume', 'Résumé'], ['temps', 'Temps'], ['notes', 'Notes'], ['gouts', 'Goûts'], ['amis', 'Amis'], ['records', 'Records']];
const MONTHS_SHORT = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
const WEEKDAYS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

/** Semaine en court, pour le bouton : « 9 – 15 nov. 2026 ». */
function weekShort(monday) {
  const end = addDays(monday, 6);
  const [, m1, d1] = monday.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  const month = (m) => (MONTHS_SHORT[m - 1].length > 4 ? `${MONTHS_SHORT[m - 1]}.` : MONTHS_SHORT[m - 1]);
  return m1 === m2 ? `${d1} – ${d2} ${month(m2)} ${y2}` : `${d1} ${month(m1)} – ${d2} ${month(m2)} ${y2}`;
}
const plural = (n, word, words = `${word}s`) => `${formatNumber(n)} ${n > 1 ? words : word}`;

/** Période « actuelle » d'un type : aujourd'hui, ce mois-ci, cette année. */
function currentPeriod(kind, today = todayISO()) {
  if (kind === 'day') return { kind, key: today };
  if (kind === 'week') return { kind, key: weekStart(today) };
  if (kind === 'month') return { kind, key: today.slice(0, 7) };
  if (kind === 'year') return { kind, key: today.slice(0, 4) };
  return { kind: 'all', key: '' };
}

/** Date du premier visionnage gardé par les filtres (films / séries, genre), pour borner la barre de période. */
function firstDate() {
  let first = null;
  for (const { date, item } of viewings().viewings) {
    if (date && (!first || date < first) && (view.kind === 'all' || item.type === view.kind) && (!view.genre || matchesGenre(item, view.genre))) first = date;
  }
  return first;
}

const STATS_SUB = 'Ton temps de visionnage, tes genres, tes acteurs préférés.';

export function renderStats(root) {
  const controller = new AbortController();
  if (!collection().length) {
    root.replaceChildren(pageHeader('Statistiques', STATS_SUB), statsDoors(), emptyState({
      iconName: 'chart', title: 'Pas encore de statistiques',
      text: 'Note quelques films ou épisodes, ou importe ton historique Netflix / Prime Video : tes chiffres et tes graphiques apparaîtront ici.',
      action: h('a', { class: 'btn', href: '#/importer' }, icon('download', 18), 'Importer Netflix / Prime Video'),
    }));
    return () => {};
  }

  let cast = new Map(); // distribution des œuvres (chargée en arrière-plan)
  const progress = h('p', { class: 'reco-note stats-progress', 'aria-live': 'polite' });
  const body = h('div', { class: 'stats-body' });
  root.replaceChildren(pageHeader('Statistiques', STATS_SUB), statsDoors(), progress, body);

  let dessine = -1; // version des données du dernier affichage
  let turn = 0; // seul le dernier affichage demandé compte (on peut changer de période avant la réponse)
  function draw() {
    if (!body.isConnected) return;
    turn += 1;
    const mine = turn;
    dessine = state.rev;
    const today = todayISO();
    const { kind, genre, period } = view;
    const live = () => mine === turn && body.isConnected;
    montrer(stats({ period, kind, genre, today }, cast), {
      afficher: (p) => { if (live()) paint(p, today); },
      // rien de connu pour cette période : les boutons répondent tout de suite, les chiffres arrivent. V8 (mission 8) :
      // ceux d'avant restent en place, pâlis, au lieu de vider la page (elle remontait, puis redescendait)
      attente: () => {
        if (!live()) return;
        const before = [...body.children].slice(3).filter((el) => !el.matches('.reco-note, .empty'));
        before.forEach((el) => el.classList.add('is-late'));
        body.replaceChildren(tabBar(), periodBar(today), filterBar(), ...(before.length ? before : [h('p', { class: 'reco-note' }, h('span', { class: 'spinner' }), 'Calcul de tes statistiques…')]));
      },
      echec: () => { if (live()) body.replaceChildren(tabBar(), periodBar(today), filterBar(), emptyState({ iconName: 'chart', title: 'Tes statistiques ne se chargent pas', text: 'Vérifie ta connexion, puis réessaie dans un instant.', action: h('button', { class: 'btn', type: 'button', onClick: draw }, 'Réessayer') })); },
    });
  }

  /** p : tout ce que js/moteur.js sait de la période (s, streak, peak, week, calendar, more, gap, records, year, actors…). */
  function paint(p, today) {
    const ctx = { p, s: p.s, today, rankPanel };
    let content;
    if (view.tab === 'temps') content = timeTab(ctx);
    else if (view.tab === 'notes') content = [notesSection(p.s), publicPanel(ctx)];
    else if (view.tab === 'gouts') content = [...tastesTab(ctx), actorsSection(p)];
    else if (view.tab === 'amis') content = [friendsTab({ today, myFilms: (year) => new Set(viewings().viewings.filter((v) => v.kind === 'film' && v.date?.startsWith(year)).map((v) => v.itemId)).size })];
    else if (view.tab === 'records') content = recordsTab(ctx);
    else content = resumeTab(ctx);
    body.replaceChildren(
      tabBar(),
      periodBar(today),
      filterBar(),
      ...content.filter(Boolean),
      shareBar(ctx),
    );
  }

  // ------------------------------------------------------------------ onglets, filtres, partage
  function tabBar() {
    return h('div', { class: 'stats-tabs', role: 'tablist', 'aria-label': 'Sections des statistiques' }, TABS.map(([key, label]) =>
      h('button', { class: 'stats-tab', type: 'button', role: 'tab', 'aria-selected': String(view.tab === key), dataset: { tab: key },
        onClick: () => { view.tab = key; draw(); } }, label)));
  }

  /** Films / séries et genre : valables pour tous les onglets. */
  function filterBar() {
    const genres = [...new Set(collection().flatMap((e) => e.item.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
    const kinds = [['all', 'Tout'], ['film', 'Films'], ['serie', 'Séries']].map(([value, label]) =>
      h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(view.kind === value), dataset: { kind: value }, onClick: () => { view.kind = value; draw(); } }, label));
    const select = h('select', { class: 'select stats-filters__genre', 'aria-label': 'Filtrer par genre' },
      h('option', { value: '' }, 'Tous les genres'),
      genres.map((g) => h('option', { value: g, selected: g === view.genre }, g)));
    select.addEventListener('change', () => { view.genre = select.value; draw(); });
    return h('div', { class: 'stats-filters' }, h('div', { class: 'segmented segmented--small', role: 'group', 'aria-label': 'Films ou séries' }, kinds), select);
  }

  /** Résumé : temps, compteurs, objectif et projection « à ce rythme ». */
  function resumeTab({ p, s }) {
    const goal = goalCard(); // objectif de l'année (null s'il n'y en a pas)
    const { key: year, films: yearFilms, projected } = p.year || {};
    return [
      timeSection(s, p.day),
      countersSection(s),
      ...(goal ? [goal] : []),
      projected != null ? h('section', { class: 'panel stats-projection' },
        h('h2', { class: 'panel__title' }, 'À ce rythme'),
        h('p', { class: 'stats-verdict' }, `${plural(projected, 'film')} au 31 décembre`),
        h('p', { class: 'panel__sub' }, `${plural(yearFilms, 'film vu', 'films vus')} depuis le 1er janvier ${year}. Une estimation : elle change avec ton rythme.`)) : null,
      companionCards(p),
    ];
  }

  /** « Vu le plus avec » et « Au cinéma » (V8) : seulement si j'ai rempli « avec qui, où ». */
  function companionCards({ companions }) {
    if (!state.potes) return null;
    const { top, cinema } = companions;
    const card = (label, value, detail) => h('div', { class: 'stile' }, h('span', { class: 'stile__label' }, label), h('span', { class: 'stile__value' }, value), h('span', { class: 'stile__detail' }, detail));
    const works = (entry) => (entry.films ? ['film', 'films'] : ['œuvre', 'œuvres'])[entry.count > 1 ? 1 : 0];
    const cards = [
      ...(top ? [card('Vu le plus avec', top.name, `${formatNumber(top.count)} ${works(top)}`)] : []),
      ...(cinema ? [card('Au cinéma', formatNumber(cinema.count), `${works(cinema)} cette année`)] : []),
    ];
    return cards.length ? h('div', { class: 'stiles stats-with' }, cards) : null;
  }

  /** L'image à partager : choisie selon l'onglet ouvert. Rien n'est envoyé : c'est toi qui choisis où l'envoyer. */
  function shareSpec({ p: paquet, s }) {
    const p = periodLabel(view.period);
    if (view.tab === 'temps') { const st = paquet.streak; return st.days ? { kicker: p, value: `${st.days} ${st.days > 1 ? 'jours' : 'jour'}`, caption: 'd’affilée devant un film ou une série' } : null; }
    if (view.tab === 'notes') return s.average != null ? { kicker: p, value: `${formatNumber(s.average, 1)} ★`, caption: `ma note moyenne sur ${plural(s.rated, 'note')}` } : null;
    if (view.tab === 'gouts') return s.genres[0] ? { kicker: p, value: s.genres[0].label, caption: `mon genre n°1 · ${plural(s.genres[0].value, 'œuvre')}` } : null;
    if (view.tab === 'amis') { const f = topFriend(); return f ? { kicker: 'Goûts en commun', value: `${f.score} %`, caption: `avec ${f.pseudo}` } : null; }
    if (view.tab === 'records') { const r = paquet.records; return r.best ? { kicker: `${p} · mon mieux noté`, value: r.best.title, caption: `${formatRating(r.best.rating)} sur 5`, small: true } : null; }
    return s.minutes ? { kicker: p, value: formatTime(s.minutes), caption: `${plural(s.films, 'film')} · ${plural(s.series, 'série')} · ${plural(s.episodes, 'épisode')}` } : null;
  }

  function shareBar(ctx) {
    const button = h('button', { class: 'btn stats-share', type: 'button' }, icon('share', 18), 'Partager cette stat en image');
    button.addEventListener('click', async () => {
      const spec = shareSpec(ctx);
      if (!spec) { toast('Rien à partager pour le moment sur cette période.'); return; }
      button.disabled = true;
      try {
        const how = await shareStat(spec);
        if (how === 'downloaded') toast('Image enregistrée dans tes téléchargements');
      } catch (error) { console.error(error); toast('Impossible de créer l’image pour le moment.', 'error'); }
      button.disabled = false;
    });
    return h('div', { class: 'stats-sharebar' }, button);
  }

  // ------------------------------------------------------------------ période
  function periodBar(today) {
    const p = view.period;
    const kinds = [['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année'], ['all', 'Depuis toujours']].map(([kind, label]) =>
      h('button', { class: 'segmented__btn', type: 'button', 'aria-label': label, 'aria-pressed': String(p.kind === kind), onClick: () => { view.period = currentPeriod(kind, today); draw(); } },
        kind === 'all' ? [h('span', { class: 'period__long' }, label), h('span', { class: 'period__short' }, 'Toujours')] : label));
    const bar = h('div', { class: 'period' }, h('div', { class: 'segmented period__kinds', role: 'group', 'aria-label': 'Période' }, kinds));
    if (p.kind === 'all') return bar;

    const first = firstDate() || today;
    const atEnd = shiftPeriod(p, 1).key > currentPeriod(p.kind, today).key;
    const atStart = shiftPeriod(p, -1).key < currentPeriod(p.kind, first).key;
    const go = (step) => { view.period = shiftPeriod(view.period, step); draw(); };
    const prev = h('button', { class: 'icon-btn icon-btn--border', type: 'button', 'aria-label': 'Période précédente', disabled: atStart, onClick: () => go(-1) }, icon('chevron-left', 18));
    const next = h('button', { class: 'icon-btn icon-btn--border', type: 'button', 'aria-label': 'Période suivante', disabled: atEnd, onClick: () => go(1) }, icon('chevron', 18));

    // saut direct à une date : calendrier natif (jour) ou listes (mois, année) — rien à taper
    let jump;
    if (p.kind === 'day' || p.kind === 'week') {
      // semaine : on touche n'importe quel jour dans le calendrier, la semaine qui le contient s'affiche
      const week = p.kind === 'week';
      const native = h('input', { class: 'chipbtn__native', type: 'date', value: p.key, min: week ? weekStart(first) : first, max: today, 'aria-label': week ? 'Choisir un jour de la semaine voulue' : 'Choisir un jour' });
      native.addEventListener('change', () => {
        if (native.value && native.value <= today) { view.period = { kind: p.kind, key: week ? weekStart(native.value) : native.value }; draw(); }
      });
      jump = h('span', { class: 'chipbtn__wrap period__jump' }, h('button', { class: 'chipbtn chipbtn--date', type: 'button', tabindex: '-1' }, icon('calendar', 15), week ? weekShort(p.key) : periodLabel(p)), native);
      native.addEventListener('click', () => { try { native.showPicker(); } catch { /* calendrier déjà ouvert */ } });
    } else {
      const options = [];
      if (p.kind === 'month') {
        for (let key = currentPeriod('month', today).key; key >= first.slice(0, 7); key = shiftPeriod({ kind: 'month', key }, -1).key) options.push([key, periodLabel({ kind: 'month', key })]);
      } else {
        for (let y = Number(today.slice(0, 4)); y >= Number(first.slice(0, 4)); y -= 1) options.push([String(y), String(y)]);
      }
      if (!options.some(([key]) => key === p.key)) options.push([p.key, periodLabel(p)]);
      jump = h('select', { class: 'select period__select', 'aria-label': p.kind === 'month' ? 'Choisir un mois' : 'Choisir une année' },
        options.map(([key, label]) => h('option', { value: key, selected: key === p.key }, label)));
      jump.addEventListener('change', () => { view.period = { kind: p.kind, key: jump.value }; draw(); });
    }
    bar.append(h('div', { class: 'period__nav' }, prev, jump, next));
    return bar;
  }

  // ------------------------------------------------------------------ temps de visionnage
  function timeSection(s, day) {
    const p = view.period;
    const share = s.minutes ? Math.round((s.filmMinutes / s.minutes) * 100) : 0;
    const head = h('div', { class: 'time__head' },
      h('div', {},
        h('p', { class: 'time__label' }, `Temps de visionnage · ${periodLabel(p)}`),
        h('p', { class: 'time__total' }, s.minutes ? formatTime(s.minutes) : '0 min'),
        s.estimatedMinutes > 0 && h('p', { class: 'time__estimate', title: `Durée inconnue : ${DEFAULT_FILM_MINUTES} min par film, ${DEFAULT_EPISODE_MINUTES} min par épisode` }, `dont ${formatTime(s.estimatedMinutes)} en durée estimée`)),
      s.perDay != null ? h('p', { class: 'time__avg' }, h('strong', {}, formatTime(s.perDay)), ' par jour en moyenne')
        : s.perMonth != null ? h('p', { class: 'time__avg' }, h('strong', {}, formatTime(s.perMonth)), ' par mois en moyenne') : null);
    const split = s.minutes ? h('div', { class: 'split' },
      h('div', { class: 'split__bar', role: 'img', 'aria-label': `Films ${share} %, séries ${100 - share} %` },
        h('span', { class: 'split__films', style: { width: `${share}%` } }),
        h('span', { class: 'split__series', style: { width: `${100 - share}%` } })),
      h('div', { class: 'split__legend' },
        h('span', {}, h('i', { class: 'dot dot--films' }), `Films ${formatTime(s.filmMinutes)} · ${share} %`),
        h('span', {}, h('i', { class: 'dot dot--series' }), `Séries ${formatTime(s.seriesMinutes)} · ${100 - share} %`))) : null;

    let chart;
    if (p.kind === 'day') {
      chart = day?.length ? dayList(day.map((v) => ({ ...v, item: state.items.get(v.itemId) })).filter((v) => v.item)) : h('p', { class: 'muted panel__empty' }, 'Rien de vu ce jour-là.');
    } else if (s.buckets.length) {
      // mois sur un petit écran : une barre par semaine (31 barres seraient illisibles)
      if (p.kind === 'month' && window.innerWidth < 560) {
        const weeks = [];
        for (const b of s.buckets) {
          const day = Number(b.key.slice(8, 10));
          const index = Math.floor((day - 1) / 7);
          if (!weeks[index]) weeks[index] = { from: day, to: day, minutes: 0 };
          weeks[index].to = day;
          weeks[index].minutes += b.minutes;
        }
        chart = barChart({
          data: weeks.map((w) => ({ label: `${w.from}-${w.to}`, name: `du ${w.from} au ${w.to} ${periodLabel(p)}`, value: w.minutes / 60 })),
          caption: 'Temps de visionnage par semaine (en heures)',
          unit: (hours) => formatTime(hours * 60),
          height: 160,
        });
        return h('section', { class: 'panel time' }, head, split, chart);
      }
      const label = (key) => (p.kind === 'week' ? `${WEEKDAYS[(new Date(`${key}T12:00:00Z`).getUTCDay() + 6) % 7]} ${Number(key.slice(8, 10))}` : p.kind === 'month' ? String(Number(key.slice(8, 10))) : p.kind === 'year' ? MONTHS_SHORT[Number(key.slice(5, 7)) - 1] : key);
      const name = (key) => (p.kind === 'month' || p.kind === 'week' ? periodLabel({ kind: 'day', key }) : p.kind === 'year' ? periodLabel({ kind: 'month', key }) : key);
      chart = barChart({
        data: s.buckets.map((b) => ({ label: label(b.key), name: name(b.key), value: b.minutes / 60 })),
        caption: `Temps de visionnage par ${p.kind === 'month' || p.kind === 'week' ? 'jour' : p.kind === 'year' ? 'mois' : 'année'} (en heures)`,
        unit: (hours) => formatTime(hours * 60),
        height: window.innerWidth < 560 ? 160 : 190,
      });
    } else {
      chart = h('p', { class: 'muted panel__empty' }, 'Aucune date de visionnage connue.');
    }
    return h('section', { class: 'panel time' }, head, split, chart);
  }

  /**
   * Liste d'un jour : une ligne par film, une ligne par série (« 6 épisodes ·
   * 4 h 30 », à déplier) — même après un import de 200 épisodes le même jour,
   * la liste reste courte.
   */
  function dayList(views) {
    const groups = [];
    const bySeries = new Map();
    for (const v of views) {
      if (v.kind !== 'episode') { groups.push({ item: v.item, views: [v] }); continue; }
      if (!bySeries.has(v.itemId)) { const g = { item: v.item, views: [] }; bySeries.set(v.itemId, g); groups.push(g); }
      bySeries.get(v.itemId).views.push(v);
    }
    const code = (v) => `${episodeCode(seasonsOfMeta(v.item.seasons_meta), v.season, v.episode)}${v.viaSeason ? ' (saison vue)' : ''}`;
    return h('ul', { class: 'daylist' }, groups.map(({ item, views: list }) => {
      const minutes = list.reduce((sum, v) => sum + v.minutes, 0);
      const estimated = list.some((v) => v.estimated);
      const film = list[0].kind === 'film';
      const rating = film ? list[0].rating : null;
      const meta = film ? `Film · ${formatDuration(minutes)}${estimated ? ' (estimée)' : ''}`
        : `${list.length === 1 ? code(list[0]) : `${plural(list.length, 'épisode')}`} · ${formatTime(minutes)}${estimated ? ' (estimé)' : ''}`;
      const row = h('li', {},
        h('a', { class: 'daylist__item', href: itemUrl(item) },
          h('span', { class: 'daylist__poster' }, poster(item)),
          h('span', { class: 'daylist__text' },
            h('span', { class: 'daylist__title' }, item.title),
            h('span', { class: 'daylist__meta' }, meta)),
          ...(rating ? [starDisplay(rating)] : [])));
      if (list.length > 1) {
        const sorted = [...list].sort((a, b) => a.season - b.season || a.episode - b.episode);
        const details = h('p', { class: 'daylist__episodes', hidden: true }, sorted.map(code).join(' · '));
        const toggle = h('button', { class: 'link link--small daylist__toggle', type: 'button', 'aria-expanded': 'false' }, 'Voir les épisodes');
        toggle.addEventListener('click', () => {
          details.hidden = !details.hidden;
          toggle.setAttribute('aria-expanded', String(!details.hidden));
          toggle.textContent = details.hidden ? 'Voir les épisodes' : 'Masquer les épisodes';
        });
        row.append(toggle, details);
      }
      return row;
    }));
  }

  // ------------------------------------------------------------------ compteurs
  function countersSection(s) {
    const tile = (value, label, sub = '') => h('div', { class: 'tile' },
      h('span', { class: 'tile__value' }, value), h('span', { class: 'tile__label' }, label), sub && h('span', { class: 'tile__sub' }, sub));
    return h('div', { class: 'tiles' },
      tile(formatNumber(s.films), s.films > 1 ? 'Films vus' : 'Film vu'),
      tile(formatNumber(s.series), s.series > 1 ? 'Séries regardées' : 'Série regardée'),
      tile(formatNumber(s.seasons), s.seasons > 1 ? 'Saisons terminées' : 'Saison terminée'),
      tile(formatNumber(s.episodes), s.episodes > 1 ? 'Épisodes vus' : 'Épisode vu', s.animeEpisodes ? `dont ${formatNumber(s.animeEpisodes)} d’anime` : ''),
      tile(s.average != null ? formatNumber(s.average, 1) : '—', 'Note moyenne', s.average != null ? `sur 5 · ${plural(s.rated, 'note')}` : 'aucune note sur la période'));
  }

  // ------------------------------------------------------------------ notes
  function notesSection(s) {
    const counts = view.notes === 'episodes' ? s.distributionEpisodes : s.distributionWorks;
    const word = view.notes === 'episodes' ? 'épisode' : 'note';
    const buttons = [['works', 'Films, séries, saisons'], ['episodes', 'Épisodes']].map(([value, label]) =>
      h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(view.notes === value), onClick: () => { view.notes = value; draw(); } }, label));
    return h('section', { class: 'panel' },
      h('div', { class: 'panel__head' },
        h('h2', { class: 'panel__title' }, 'Répartition des notes'),
        h('div', { class: 'segmented segmented--small', role: 'group', 'aria-label': 'Notes à afficher' }, buttons)),
      counts.some(Boolean)
        ? barChart({ data: counts.map((value, i) => { const note = binValue(i, counts.length); return { label: `${formatRating(note)} ★`, name: `${formatRating(note)} étoile${note > 1 ? 's' : ''}`, value }; }), caption: 'Répartition des notes', unit: (n) => plural(n, word), showValues: true, labelOffset: counts.length === 10 ? 1 : 0 })
        : h('p', { class: 'muted panel__empty' }, 'Aucune note sur la période.'));
  }

  function rankPanel(title, sub, list) {
    return h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, title), h('p', { class: 'panel__sub' }, sub),
      list.length
        ? rankList({ data: list.slice(0, 8).map((d) => ({ label: d.label, value: d.value, note: d.average != null ? `★ ${formatNumber(d.average, 1)}` : '' })), caption: title, unit: (n) => plural(n, 'œuvre') })
        : h('p', { class: 'muted panel__empty' }, 'Rien sur la période.'));
  }

  // ------------------------------------------------------------------ acteurs
  function actorsSection(p) {
    const filters = [['film', 'Films'], ['serie', 'Séries'], ['all', 'Les deux']].map(([value, label]) =>
      h('button', { class: 'segmented__btn', type: 'button', 'aria-pressed': String(view.actors === value), onClick: () => { view.actors = value; draw(); } }, label));
    const section = h('section', { class: 'panel actors' },
      h('div', { class: 'panel__head' },
        h('h2', { class: 'panel__title' }, 'Acteurs'),
        h('div', { class: 'segmented segmented--small', role: 'group', 'aria-label': 'Acteurs de' }, filters)));
    if (!state.v3) {
      section.append(h('p', { class: 'muted panel__empty' }, 'Colle le fichier supabase/migration_v3.sql dans Supabase pour activer les statistiques sur les acteurs.'));
      return section;
    }
    if (!cast.size) {
      section.append(h('p', { class: 'muted panel__empty' }, h('span', { class: 'spinner' }), ' Recherche des acteurs de tes films et séries…'));
      return section;
    }
    const a = p.actors[view.actors];
    const block = (title, list, figure, empty) => h('div', { class: 'actors__block' },
      h('h3', { class: 'actors__title' }, title),
      list.length ? [
        h('button', { class: 'actor-hero', type: 'button', onClick: () => openActor(list[0], p) },
          avatar(list[0], 'lg'), h('span', { class: 'actor-hero__name' }, list[0].name), h('span', { class: 'actor-hero__figure' }, figure(list[0]))),
        h('ol', { class: 'actor-list', start: 2 }, list.slice(1, 10).map((person, i) => h('li', {},
          h('button', { class: 'actor-row', type: 'button', onClick: () => openActor(person, p) },
            h('span', { class: 'actor-row__rank' }, String(i + 2)), avatar(person, 'sm'),
            h('span', { class: 'actor-row__name' }, person.name), h('span', { class: 'actor-row__figure' }, figure(person)))))),
      ] : h('p', { class: 'muted panel__empty' }, empty));
    section.append(h('div', { class: 'actors__grid' },
      block('Acteur le plus regardé', a.mostWatched, (x) => `${formatTime(x.minutes)} · ${plural(x.works, 'œuvre')}`, 'Pas encore d’acteur sur cette période.'),
      block('Acteur préféré', a.favorite, (x) => `${formatNumber(x.average, 1)}★ de moyenne sur ${plural(x.rated, 'œuvre')}`, 'Il faut au moins 2 œuvres notées avec le même acteur.')));
    return section;
  }

  /** Fiche d'un acteur : photo, œuvres où je l'ai vu, temps total, note moyenne. */
  function openActor(person, p) {
    const all = p.sheets[person.id] || person;
    const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer' }, icon('close', 18));
    const works = all.items.map((id) => state.items.get(id)).filter(Boolean);
    const panel = h('div', { class: 'modal__panel actor-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': person.name },
      h('div', { class: 'modal__head' }, h('span'), close),
      h('div', { class: 'actor-sheet__head' }, avatar(person, 'xl'),
        h('h2', { class: 'modal__title' }, person.name),
        h('p', { class: 'modal__sub' }, [formatTime(all.minutes), plural(works.length, 'œuvre vue', 'œuvres vues'), all.average != null ? `${formatNumber(all.average, 1)}★ de moyenne` : null].filter(Boolean).join(' · '))),
      h('a', { class: 'btn btn--small actor-sheet__more', href: `#/personne/${encodeURIComponent(person.id)}`, onClick: () => shut() }, 'Voir sa filmographie'),
      h('div', { class: 'actor-sheet__works' }, works.map((item) => {
        const note = collection().find((e) => e.item.id === item.id)?.rating;
        return h('a', { class: 'actor-sheet__work', href: itemUrl(item), onClick: () => shut() },
          poster(item), h('span', { class: 'actor-sheet__title' }, item.title),
          note != null ? h('span', { class: 'actor-sheet__note' }, `★ ${formatNumber(note, Number.isInteger(note) ? 0 : 1)}`) : null);
      })));
    const modal = h('div', { class: 'modal' }, panel);
    const shut = () => { vanish(modal); document.removeEventListener('keydown', onKey); };
    const onKey = (event) => { if (event.key === 'Escape') shut(); };
    close.addEventListener('click', shut);
    modal.addEventListener('click', (event) => { if (event.target === modal) shut(); });
    document.addEventListener('keydown', onKey);
    document.body.append(modal);
    requestAnimationFrame(() => requestAnimationFrame(() => modal.classList.add('is-visible')));
    panel.tabIndex = -1; panel.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ chargement
  draw();
  if (state.user && state.tmdb == null) loadTmdbRows().then(() => { if (view.tab === 'notes') draw(); }).catch(() => {});
  // (la ligne d'attente pousse la page : seulement si le calcul dure, sinon tout descendrait puis remonterait)
  let wait = '';
  const late = setTimeout(() => { if (wait) progress.replaceChildren(h('span', { class: 'spinner' }), wait); wait = null; }, 600);
  const ready = () => { clearTimeout(late); wait = ''; progress.replaceChildren(); };
  ensureStatsData(controller.signal, (text) => { if (wait === null) progress.replaceChildren(h('span', { class: 'spinner' }), text); else wait = text; })
    .then((found) => {
      cast = found;
      ready();
      if (view.tab === 'gouts' || state.rev !== dessine) draw(); // les acteurs ne sont que dans « Goûts » ; ailleurs, seulement si une durée a changé
    })
    .catch((error) => { ready(); if (!isAbort(error)) console.warn(error); });
  return () => { clearTimeout(late); controller.abort(); };
}

/** Photo ronde d'un acteur, ou ses initiales s'il n'y en a pas. */
export function avatar(person, size = 'sm') {
  const box = h('span', { class: `avatar avatar--${size}`, 'aria-hidden': 'true' }, h('span', { class: 'avatar__initials' }, initials(person.name)));
  if (person.photo) {
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '', src: person.photo });
    img.addEventListener('load', () => box.classList.add('has-photo'));
    img.addEventListener('error', () => img.remove());
    box.append(img);
  }
  return box;
}
