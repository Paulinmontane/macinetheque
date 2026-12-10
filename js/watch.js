// ============================================================================
//  Où regarder en France (V6 mission 3) : Netflix, Prime Video, Disney+, Canal+…
//  Source : TMDB « watch providers », dont les données sont fournies par JustWatch (mention
//  obligatoire : voir le pied du bloc et la page Réglages). Exactitude avant tout :
//    - on retrouve l'œuvre par son IDENTIFIANT TMDB (jamais par le seul nom : une œuvre dont le
//      titre et l'année ne correspondent pas à une fiche TMDB reste « inconnue ») ;
//    - chaque réponse est gardée 3 jours, avec sa date de vérification, affichée ;
//    - rien de connu → « Disponibilité inconnue », jamais une information devinée.
//  Sans clé TMDB : tout ce fichier reste muet (available() = false).
// ============================================================================
import * as tmdb from './api/tmdb.js';
import { h, remembered, formatDate, isAbort } from './utils.js';
import { state } from './store.js';

/** Les fonctions « où regarder » sont-elles disponibles ? (clé TMDB en place) */
export const available = () => tmdb.isEnabled();

/** Mes abonnements choisis dans les Réglages : [{ id, name, logo }]. */
export const myProviders = () => (Array.isArray(state.prefs?.providers) ? state.prefs.providers : []);
const mineIds = () => new Set(myProviders().map((entry) => entry.id));

/**
 * Identifiant TMDB d'une œuvre du site : { id, type } ou null (introuvable chez TMDB).
 * Gardé 30 jours dans le navigateur ; une œuvre enregistrée avec ses thèmes (item_tmdb) le donne tout de suite.
 */
export async function tmdbRefOf(item, { signal } = {}) {
  if (item.tmdb_id) return { id: item.tmdb_id, type: item.type };
  const row = item.id != null ? state.tmdbRows.get(item.id) : null;
  if (row?.tmdb_id) return { id: row.tmdb_id, type: item.type };
  const found = await remembered(`tmdb:id:${item.source}:${item.source_id}`, 30, async () => {
    const result = await tmdb.findId(item, { signal });
    return result ? { id: result.id } : { id: null };
  });
  return found.id ? { id: found.id, type: item.type } : null;
}

/**
 * Où regarder une œuvre : { known, ref, link, flatrate, rent, buy, free, ads, checkedAt }.
 * `known: false` = TMDB ne connaît pas cette œuvre (ou aucune plateforme n'est annoncée).
 * Lève une erreur si TMDB ne répond pas et qu'aucune réponse plus ancienne n'est gardée.
 */
export async function providersOf(item, { signal } = {}) {
  const ref = await tmdbRefOf(item, { signal });
  if (!ref) return { known: false, flatrate: [], rent: [], buy: [], free: [], ads: [], checkedAt: null };
  const data = await remembered(`tmdb:ou:${ref.type}:${ref.id}`, 3, async () => ({
    ...(await tmdb.watchProviders(ref.type, ref.id, { signal })), checkedAt: new Date().toISOString(),
  }));
  const any = ['flatrate', 'rent', 'buy', 'free', 'ads'].some((kind) => data[kind]?.length);
  return { known: any, ref, ...data };
}

/** Cette œuvre est-elle disponible « chez moi » : un de mes abonnements, ou gratuitement (sans abonnement) ? */
export function availableForMe(data) {
  const mine = mineIds();
  return (data.flatrate || []).some((entry) => mine.has(entry.id)) || !!data.free?.length || !!data.ads?.length;
}

const LABELS = [
  ['flatrate', 'Abonnement'], ['free', 'Gratuit'], ['ads', 'Gratuit avec publicité'], ['rent', 'Location'], ['buy', 'Achat'],
];

/** Logo d'une plateforme (image TMDB), avec son nom en texte alternatif. */
export function providerLogo(entry, { size = 'w92', mine = false } = {}) {
  if (!entry.logo) return h('span', { class: 'where__name' }, entry.name);
  const img = h('img', { class: `where__logo${mine ? ' is-mine' : ''}`, src: tmdb.imageUrl(entry.logo, size), alt: entry.name, title: entry.name, loading: 'lazy', decoding: 'async', width: 36, height: 36 });
  img.addEventListener('error', () => img.replaceWith(h('span', { class: 'where__name' }, entry.name)));
  return img;
}

/**
 * Le bloc « Où regarder en France » de la fiche d'une œuvre. Renvoie null sans clé TMDB.
 * Rempli en arrière-plan : la fiche ne l'attend pas.
 */
export function whereBlock(item, { signal } = {}) {
  if (!available()) return null;
  const body = h('div', { class: 'where__body' }, h('span', { class: 'spinner' }), h('span', { class: 'muted' }, ' Recherche des plateformes…'));
  const foot = h('p', { class: 'where__foot muted' });
  const section = h('section', { class: 'where', 'aria-label': 'Où regarder en France' }, h('h2', { class: 'where__title' }, 'Où regarder en France'), body, foot);

  const paint = (data) => {
    const mine = mineIds();
    const groups = LABELS.filter(([kind]) => data[kind]?.length).map(([kind, label]) =>
      h('div', { class: 'where__group' },
        h('span', { class: 'where__label' }, label),
        h('div', { class: 'where__logos' }, data[kind].map((entry) => providerLogo(entry, { mine: kind === 'flatrate' && mine.has(entry.id) })))));
    body.replaceChildren(...(groups.length ? groups : [h('p', { class: 'where__unknown' }, 'Disponibilité inconnue en France pour le moment.')]));
    foot.replaceChildren(
      data.checkedAt ? `Vérifié le ${formatDate(data.checkedAt.slice(0, 10))} · ` : '',
      'Données fournies par JustWatch',
      ...(data.link ? [' · ', h('a', { href: data.link, target: '_blank', rel: 'noopener noreferrer' }, 'voir sur TMDB')] : []));
  };

  providersOf(item, { signal }).then((data) => { if (!signal?.aborted) paint(data); }).catch((error) => {
    if (isAbort(error) || signal?.aborted) return;
    body.replaceChildren(h('p', { class: 'where__unknown' }, 'Disponibilité inconnue : TMDB ne répond pas pour le moment.'));
  });
  return section;
}

/** Petite pastille de la liste « À voir » : jusqu'à 3 logos d'abonnement (les miens d'abord) + « +N ». Vide si rien n'est connu. */
export function whereBadge(data) {
  const mine = mineIds();
  const subs = [...(data.flatrate || [])].sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)));
  const free = data.free?.length || data.ads?.length;
  if (!subs.length && !free) return null;
  return h('div', { class: 'where__badge', title: 'Où regarder en France (JustWatch)' },
    ...subs.slice(0, 3).map((entry) => providerLogo(entry, { size: 'w45', mine: mine.has(entry.id) })),
    ...(subs.length > 3 ? [h('span', { class: 'where__more' }, `+${subs.length - 3}`)] : []),
    ...(!subs.length && free ? [h('span', { class: 'where__free' }, 'Gratuit')] : []));
}
