// ============================================================================
//  Page Statistiques, V7 mission 3 : les panneaux des onglets
//  (Temps, Notes, Goûts, Amis, Records). Les calculs sont dans js/stats/core.js ;
//  ici on ne fait que les afficher. Tout est en noir, blanc et gris (variables du thème).
// ============================================================================
import { formatRating } from '../rating.js';
import { h, formatNumber, formatTime, formatDate } from '../utils.js';
import { state } from '../store.js';
import { friendCompatRows } from '../friends.js';
import { itemUrl } from '../ui/cards.js';
import { barChart, rankList, heatmapChart, radarChart } from '../ui/charts.js';
import {
  calendarHeatmap, weekdayStats, longestStreak, peakTimes, recordsOf, peopleAndDecades, publicGap, monthName,
} from '../stats/core.js';

const WEEKDAYS_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const WEEKDAYS_SHORT = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
const plural = (n, word, words = `${word}s`) => `${formatNumber(n)} ${n > 1 ? words : word}`;

/** Une tuile : petit titre, grande valeur, détail (lien facultatif vers une œuvre). */
function tile(label, value, detail = '', href = null, wide = false) {
  const body = [h('span', { class: 'stile__label' }, label), h('span', { class: 'stile__value' }, value), ...(detail ? [h('span', { class: 'stile__detail' }, detail)] : [])];
  return href ? h('a', { class: `stile${wide ? ' stile--wide' : ''}`, href }, ...body) : h('div', { class: `stile${wide ? ' stile--wide' : ''}` }, ...body);
}
const panel = (title, ...content) => h('section', { class: 'panel' }, h('h2', { class: 'panel__title' }, title), ...content);
const empty = (text) => h('p', { class: 'muted panel__empty' }, text);

// ---------------------------------------------------------------------------
//  Temps : calendrier, jours de la semaine, série de jours d'affilée
// ---------------------------------------------------------------------------
export function timeTab({ views, allViews, today }) {
  const streak = longestStreak(views);
  const peak = peakTimes(views);
  const week = weekdayStats(views);
  const calendar = calendarHeatmap(allViews, today, 53);
  const tiles = h('div', { class: 'stiles' },
    tile('Plus longue série', streak.days ? plural(streak.days, 'jour') : '—', streak.days > 1 ? `d’affilée, du ${formatDate(streak.from, { short: true })} au ${formatDate(streak.to, { short: true })}` : streak.days ? 'un seul jour' : 'pas encore de série'),
    tile('Tu regardes surtout', peak.weekday != null ? `le ${WEEKDAYS_LONG[peak.weekday]}` : '—', peak.weekday != null ? `${formatTime(week[peak.weekday].minutes)} sur la période` : ''),
    tile('Plus gros mois', peak.month ? `${monthName(peak.month)[0].toUpperCase()}${monthName(peak.month).slice(1)} ${peak.month.slice(0, 4)}` : '—', peak.month ? formatTime(peak.monthMinutes) : ''));
  const weekChart = week.some((w) => w.minutes)
    ? barChart({
      data: week.map((w, i) => ({ label: WEEKDAYS_SHORT[i], name: WEEKDAYS_LONG[i], value: w.minutes / 60 })),
      caption: 'Temps de visionnage par jour de la semaine (en heures)', unit: (hours) => formatTime(hours * 60), height: 160,
    })
    : empty('Rien de vu sur la période.');
  return [
    panel('Calendrier', h('p', { class: 'panel__sub' }, 'Les 12 derniers mois : un carré par jour, plus il est clair, plus tu as regardé.'),
      allViews.some((v) => v.date) ? heatmapChart({ calendar, caption: 'Calendrier des 12 derniers mois', format: formatTime }) : empty('Aucune date de visionnage connue.')),
    tiles,
    panel('Par jour de la semaine', weekChart),
  ];
}

// ---------------------------------------------------------------------------
//  Notes : toi contre le public (note TMDB)
// ---------------------------------------------------------------------------
export function publicPanel({ views, ratings }) {
  const box = panel('Toi contre le public');
  if (state.tmdb === false) return null; // migration TMDB pas collée : on ne montre pas ce panneau
  if (state.tmdb == null) { box.append(empty('Chargement des notes du public…')); return box; }
  const gap = publicGap(views, ratings, state.items, state.tmdbRows);
  if (!gap) { box.append(empty('Pas encore assez d’œuvres avec la note du public (TMDB) pour comparer : il en faut au moins 5. Elles arrivent au fil de tes visites.')); return box; }
  const sign = gap.delta > 0 ? '+' : gap.delta < 0 ? '−' : '';
  const verdict = { genereux: 'Tu es plutôt généreux.', severe: 'Tu es plutôt sévère.', proche: 'Tu notes comme le public.' }[gap.verdict];
  const mark = Math.max(3, Math.min(97, 50 + gap.delta * 50));
  box.append(
    h('p', { class: 'stats-verdict' }, verdict),
    h('p', { class: 'panel__sub' }, `${formatNumber(gap.mine, 1)} pour toi, ${formatNumber(gap.public, 1)} pour le public sur ${plural(gap.count, 'œuvre')} (${sign}${formatNumber(Math.abs(gap.delta), 1)}).`),
    h('div', { class: 'gauge', role: 'img', 'aria-label': `${verdict} Écart de ${sign}${formatNumber(Math.abs(gap.delta), 1)} point` }, h('span', { class: 'gauge__mark', style: { left: `${mark}%` } })),
    h('div', { class: 'gauge__labels' }, h('span', {}, 'sévère'), h('span', {}, 'comme le public'), h('span', {}, 'généreux')),
    h('h3', { class: 'stats-sub' }, 'Là où tu diffères le plus'),
    h('ul', { class: 'gaplist' }, gap.gaps.slice(0, 4).map((g) => h('li', {}, h('a', { class: 'gaplist__row', href: itemUrl(g.item) },
      h('span', { class: 'gaplist__text' }, h('strong', {}, g.item.title), h('span', { class: 'muted' }, `toi ${formatRating(g.mine)} · public ${formatNumber(g.public, 1)}`)),
      h('span', { class: 'gaplist__gap' }, `${g.gap > 0 ? '+' : '−'}${formatNumber(Math.abs(g.gap), 1)}`))))));
  return box;
}

// ---------------------------------------------------------------------------
//  Goûts : radar des genres, réalisateurs, décennies
// ---------------------------------------------------------------------------
export function tastesTab({ s, views, ratings, rankPanel }) {
  const more = peopleAndDecades(views, ratings, state.items);
  const genres = s.genres.slice(0, 7);
  return [
    panel('Carte de tes genres', genres.length >= 3
      ? radarChart({ data: genres.map((g) => ({ label: g.label, value: g.value })), caption: 'Tes genres' })
      : empty('Il faut au moins 3 genres différents sur la période pour dessiner la carte.')),
    h('div', { class: 'stats-grid' },
      rankPanel('Genres préférés', 'Œuvres vues sur la période · note moyenne', s.genres),
      rankPanel('Réalisateurs les plus vus', 'Œuvres vues sur la période · note moyenne', more.directors),
      rankPanel('Décennies', 'Année de sortie des œuvres vues', more.decades),
      rankPanel('Pays les plus regardés', 'Pays de production · note moyenne', s.countries)),
  ];
}

// ---------------------------------------------------------------------------
//  Records
// ---------------------------------------------------------------------------
export function recordsTab({ views, ratings }) {
  if (!views.length) return [empty('Rien de vu sur la période.')];
  const r = recordsOf(views, ratings, state.items);
  const peak = peakTimes(views);
  const link = (w) => (w ? itemUrl(w) : null);
  const list = [
    r.longest && tile('Le plus long', r.longest.title, formatTime(r.longest.minutes), link(r.longest)),
    r.oldest && tile('Le plus ancien', r.oldest.title, `sorti en ${r.oldest.year}`, link(r.oldest)),
    r.best && tile('Le mieux noté', r.best.title, `${formatRating(r.best.rating)} sur 5`, link(r.best)),
    r.worst && tile('Le moins bien noté', r.worst.title, `${formatRating(r.worst.rating)} sur 5`, link(r.worst)),
    r.binge && tile('Série la plus bingée', r.binge.title, `${plural(r.binge.episodes, 'épisode')} le ${formatDate(r.binge.date, { short: true })}`, link(r.binge)),
    r.topDay && tile('Jour record', formatDate(r.topDay.date, { short: true }), formatTime(r.topDay.minutes)),
    peak.month && tile('Plus gros mois', `${monthName(peak.month)[0].toUpperCase()}${monthName(peak.month).slice(1)} ${peak.month.slice(0, 4)}`, formatTime(peak.monthMinutes)),
  ].filter(Boolean);
  return [h('div', { class: 'stiles stiles--records' }, list)];
}

// ---------------------------------------------------------------------------
//  Amis : compatibilité de goûts et classement de fin d'année
//  Seulement avec les amis qui partagent leurs notes (la base décide, voir friend_view).
// ---------------------------------------------------------------------------
const friendFilmsOfYear = (notes, year) => new Set(notes.filter((n) => n.type === 'film' && String(n.watched_on || '').startsWith(year)).map((n) => `${n.source}:${n.source_id}`)).size;

export function friendsTab({ today, myFilms }) {
  const box = h('div', { class: 'stats-friends' }, panel('Compatibilité de goûts', h('p', { class: 'muted' }, h('span', { class: 'spinner' }), ' Lecture des notes de tes amis…')));
  if (!state.social) {
    box.replaceChildren(panel('Amis', empty('Les fonctions « amis » ne sont pas encore activées sur ce site.')));
    return box;
  }
  friendCompatRows().then((rows) => {
    if (!box.isConnected) return;
    const sharing = rows.filter((r) => r.sharesNotes).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.pseudo.localeCompare(b.pseudo, 'fr'));
    const silent = rows.filter((r) => !r.sharesNotes);
    const year = today.slice(0, 4);
    const items = [];
    if (!rows.length) {
      items.push(panel('Compatibilité de goûts', empty('Pas encore d’ami. Ajoute des amis dans l’onglet « Amis » : tu verras ici à quel point vos goûts se ressemblent.')));
    } else {
      items.push(panel('Compatibilité de goûts',
        h('p', { class: 'panel__sub' }, '100 % = exactement les mêmes notes sur les œuvres que vous avez vues tous les deux.'),
        sharing.length ? h('ul', { class: 'compatlist' }, sharing.map((r) => h('li', {}, h('a', { class: 'compatlist__row', href: `#/ami/${r.id}` },
          h('span', { class: 'avatar avatar--sm', 'aria-hidden': 'true' }, h('span', { class: 'avatar__initials' }, r.pseudo.slice(0, 1).toUpperCase())),
          h('span', { class: 'compatlist__text' }, h('strong', {}, r.pseudo),
            h('span', { class: 'compatlist__bar', role: 'img', 'aria-label': r.score != null ? `${r.score} pour cent` : 'aucune œuvre en commun' }, h('span', { style: { width: `${r.score ?? 0}%` } })),
            h('span', { class: 'muted' }, r.score != null ? plural(r.common, 'œuvre', 'œuvres') + ' en commun' : 'aucune œuvre en commun')),
          h('span', { class: 'compatlist__score' }, r.score != null ? `${r.score} %` : '—')))))
          : empty('Aucun de tes amis ne partage ses notes pour l’instant.'),
        silent.length ? h('p', { class: 'privacy__note' }, `${plural(silent.length, 'ami ne partage', 'amis ne partagent')} pas ${silent.length > 1 ? 'leurs' : 'ses'} notes : rien à comparer.`) : null));
      // ---- classement de fin d'année : seulement si tu l'as activé, et seulement en décembre
      const on = state.prefs?.year_ranking === true;
      const december = today.slice(5, 7) === '12';
      const rank = h('section', { class: 'panel', 'data-testid': 'year-ranking' }, h('h2', { class: 'panel__title' }, `Classement ${year}`));
      if (!on) rank.append(h('p', { class: 'muted' }, 'Désactivé. Tu peux l’activer dans ', h('a', { class: 'link', href: '#/profil/fin-annee' }, 'Profil › Fin d’année'), '.'));
      else if (!december) rank.append(h('p', { class: 'muted' }, 'Le classement des films vus entre amis s’ouvre en décembre.'));
      else {
        const me = { pseudo: 'Toi', films: myFilms(year), me: true };
        const list = [me, ...sharing.filter((r) => r.notes).map((r) => ({ pseudo: r.pseudo, films: friendFilmsOfYear(r.notes, year), me: false }))].sort((a, b) => b.films - a.films || Number(b.me) - Number(a.me));
        rank.append(h('p', { class: 'panel__sub' }, `Films vus en ${year}, avec les amis qui partagent leurs notes.`),
          h('ol', { class: 'yrank' }, list.map((r, i) => h('li', { class: `yrank__row${r.me ? ' is-me' : ''}` }, h('span', { class: 'yrank__n' }, String(i + 1)), h('span', { class: 'yrank__name' }, r.pseudo), h('span', { class: 'yrank__v' }, plural(r.films, 'film'))))));
      }
      items.push(rank);
    }
    box.replaceChildren(...items);
  }).catch((error) => { if (box.isConnected) box.replaceChildren(panel('Amis', empty('Les notes de tes amis ne se chargent pas pour le moment. Réessaie plus tard.'))); console.warn('[Stats] amis :', error?.message); });
  return box;
}
