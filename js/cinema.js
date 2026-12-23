// ============================================================================
//  V8 mission 4 (6B) : les films de « À voir » qui viennent de sortir au cinéma
//  en France. Dates : TMDB (sorties en salle, France), gardées 1 jour dans le
//  navigateur. TMDB absent, en panne, ou film qu'il ne connaît pas : dates de
//  Wikidata. Sans réponse : pas de bandeau, jamais d'erreur.
// ============================================================================
import { state } from './store.js';
import { h, icon, remembered, isAbort, todayISO, shiftDate } from './utils.js';
import { frenchCinemaDay, call } from './api/tmdb.js';
import { releaseDates } from './api/upcoming.js';
import { poster, itemUrl } from './ui/cards.js';
import { getNotifyPrefs } from './push.js';
import * as watch from './watch.js';

export const DAYS_SHOWN = 28; // le bandeau reste 4 semaines après la sortie
const MAX_FILMS = 60;
const MAX_ROWS = 3;

const qidOf = (item) => (item.source === 'wikidata' ? item.source_id : item.wikidata_id);

/** Jour de sortie au cinéma en France de chaque film : Map(id → AAAA-MM-JJ). */
async function cinemaDays(films, signal) {
  const days = new Map();
  const ask = []; // films à demander à Wikidata
  if (!watch.available()) ask.push(...films);
  else {
    let next = 0;
    const worker = async () => {
      while (next < films.length && !signal?.aborted) {
        const film = films[next++];
        try {
          const ref = await watch.tmdbRefOf(film, { signal });
          if (!ref) { ask.push(film); continue; }
          const { day } = await remembered(`tmdb:salles:${ref.id}`, 1, async () => ({ day: frenchCinemaDay(await call(`/movie/${ref.id}/release_dates`, {}, { signal })) }));
          if (day) days.set(film.id, day);
        } catch (error) { if (isAbort(error)) return; ask.push(film); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }
  const qids = ask.map(qidOf).filter(Boolean);
  if (qids.length && !signal?.aborted) {
    const found = await releaseDates(qids, signal).catch(() => new Map());
    for (const film of ask) if (found.has(qidOf(film))) days.set(film.id, found.get(qidOf(film)));
  }
  return days;
}

/** Films de `entries` ([{ item, addedAt }]) au cinéma en ce moment, le plus récent d'abord : [{ item, addedAt, day }]. */
export async function nowInCinemas(entries, { signal, today = todayISO() } = {}) {
  const year = Number(today.slice(0, 4));
  const recent = entries.filter(({ item }) => item.type === 'film' && (!item.year || (item.year >= year - 1 && item.year <= year + 1))).slice(0, MAX_FILMS);
  if (!recent.length) return [];
  const days = await cinemaDays(recent.map((e) => e.item), signal);
  const from = shiftDate(today, -DAYS_SHOWN);
  return recent.map((e) => ({ ...e, day: days.get(e.item.id) })).filter((e) => e.day && e.day <= today && e.day >= from)
    .sort((a, b) => b.day.localeCompare(a.day));
}

const asDate = (iso) => new Date(`${iso}T12:00:00`);
/** « Sorti mercredi, dans ta liste depuis mars » */
export function cinemaText(day, addedAt, today = todayISO()) {
  const days = Math.round((asDate(today) - asDate(day)) / 86400000);
  const out = days === 0 ? 'Sorti aujourd’hui' : days === 1 ? 'Sorti hier'
    : days < 7 ? `Sorti ${asDate(day).toLocaleDateString('fr-FR', { weekday: 'long' })}`
      : `Sorti le ${asDate(day).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ')}`;
  const added = String(addedAt || '').slice(0, 7);
  const since = !/^\d{4}-\d{2}$/.test(added) || added >= today.slice(0, 7) ? ''
    : ` depuis ${asDate(`${added}-15`).toLocaleDateString('fr-FR', added.slice(0, 4) === today.slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' })}`;
  return `${out}, dans ta liste${since}`;
}

/** Remplit `slot` (en haut de « À voir ») : un bandeau par film au cinéma, 3 au plus, ou rien. */
export async function fillCinemaBanner(slot, entries, { signal } = {}) {
  // « Sorties au cinéma » coupé dans les Réglages : pas de bandeau non plus
  if (state.social && getNotifyPrefs().types.releases?.on === false) return;
  const films = await nowInCinemas(entries, { signal }).catch(() => []);
  if (signal?.aborted || !films.length) return;
  slot.replaceChildren(h('div', { class: 'prows prows--card cine' }, films.slice(0, MAX_ROWS).map(({ item, day, addedAt }) =>
    h('a', { class: 'prow prow--poster', href: itemUrl(item) },
      h('span', { class: 'prow__poster' }, poster(item, { lazy: false })),
      h('span', { class: 'prow__text' }, h('strong', {}, `${item.title} est au cinéma`), h('span', {}, cinemaText(day, addedAt))),
      icon('chevron', 16)))));
}
