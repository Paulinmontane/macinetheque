// ============================================================================
//  Sections de la page Réglages liées à TMDB (V6 mission 3) :
//    - « Mes abonnements » : les plateformes que j'ai (Netflix, Prime Video…) ; elles servent au filtre
//      « Seulement ce que je peux regarder » de la liste « À voir » et sont mises en avant sur les fiches ;
//    - « À propos et sources » : mentions obligatoires de TMDB et de JustWatch, et les autres sources du site.
//  Sans clé TMDB, « Mes abonnements » n'apparaît pas et « À propos » ne cite pas TMDB.
//  Les abonnements sont gardés dans state.prefs (table user_settings, colonne prefs) via savePrefs().
// ============================================================================
import { legalLinks } from './legal.js';
import { h, toast, remembered, isAbort } from '../utils.js';
import { state, savePrefs } from '../store.js';
import * as tmdb from '../api/tmdb.js';
import { providerLogo, myProviders } from '../watch.js';

const SHOWN = 40; // plateformes proposées (les plus répandues en France d'abord)

export function subscriptionsSection() {
  if (!tmdb.isEnabled()) return null;
  const chosen = new Map(myProviders().map((entry) => [entry.id, entry]));
  const grid = h('div', { class: 'subs__grid', role: 'group', 'aria-label': 'Mes abonnements' }, h('span', { class: 'spinner' }));
  const status = h('p', { class: 'muted settings__hint', 'aria-live': 'polite' });
  let saving = Promise.resolve();

  const save = () => {
    // les enregistrements se suivent (on ne perd pas un clic rapide) ; seuls l'identifiant, le nom et le logo sont gardés
    saving = saving.then(() => savePrefs({ providers: [...chosen.values()].map(({ id, name, logo }) => ({ id, name, logo })) }))
      .then(() => { status.textContent = chosen.size ? `${chosen.size} abonnement${chosen.size > 1 ? 's' : ''} enregistré${chosen.size > 1 ? 's' : ''}.` : 'Aucun abonnement choisi.'; })
      .catch((error) => toast(error.message, 'error'));
  };

  remembered('tmdb:plateformes', 7, () => tmdb.providerList()).then((list) => {
    const shown = list.slice(0, SHOWN);
    for (const mine of chosen.values()) if (!shown.some((entry) => entry.id === mine.id)) shown.push(mine); // un abonnement déjà choisi reste visible
    grid.replaceChildren(...shown.map((entry) => {
      const button = h('button', { class: 'subs__item', type: 'button', 'aria-pressed': String(chosen.has(entry.id)), title: entry.name },
        providerLogo(entry), h('span', { class: 'subs__name' }, entry.name));
      button.addEventListener('click', () => {
        if (chosen.has(entry.id)) chosen.delete(entry.id); else chosen.set(entry.id, entry);
        button.setAttribute('aria-pressed', String(chosen.has(entry.id)));
        save();
      });
      return button;
    }));
  }).catch((error) => {
    if (isAbort(error)) return;
    grid.replaceChildren(h('p', { class: 'muted' }, 'La liste des plateformes ne se charge pas pour le moment (TMDB ne répond pas). Réessaie dans un instant.'));
  });

  return h('section', { class: 'panel' },
    h('h2', { class: 'panel__title' }, 'Mes abonnements'),
    h('p', { class: 'panel__sub' }, 'Touche les plateformes que tu as (en France). Dans « À voir », tu pourras ne garder que ce que tu peux regarder, et tes plateformes sont entourées sur les fiches.'),
    grid, status,
    ...(state.v4 ? [] : [h('p', { class: 'muted settings__hint' }, 'Ce réglage reste sur cet appareil tant que le fichier supabase/migration_v4.sql n’est pas collé dans Supabase (voir le README).')]));
}

export function aboutSection() {
  const on = tmdb.isEnabled();
  return h('section', { class: 'panel about' },
    h('h2', { class: 'panel__title' }, 'À propos et sources'),
    h('p', { class: 'panel__sub' }, 'MaCinéthèque est un site personnel, sans publicité, pour noter ses films et ses séries.'),
    ...(on ? [
      h('div', { class: 'about__tmdb' },
        h('a', { href: 'https://www.themoviedb.org', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'TMDB (The Movie Database)' },
          h('img', { class: 'about__logo', src: 'icons/tmdb-logo.svg', alt: 'TMDB', width: 190, height: 25, loading: 'lazy' })),
        h('p', { class: 'about__text' }, 'This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.')),
      h('p', { class: 'muted about__text' }, 'Thèmes des films et séries, notes du public et suggestions : TMDB. « Où regarder » : données fournies par JustWatch (via TMDB).'),
    ] : []),
    h('p', { class: 'muted about__text' }, 'Autres sources : Wikidata et Wikipédia (films), ',
      h('a', { class: 'link', href: 'https://www.tvmaze.com', target: '_blank', rel: 'noopener noreferrer' }, 'TVMaze'),
      ' (séries, licence CC BY-SA), iTunes (affiches et films), MyAnimeList via Jikan (animes), MyMemory (traduction des résumés). Détails dans les mentions légales.'),
    // V7 (juridique) : les trois pages, et le droit d'auteur du site
    legalLinks(),
    h('p', { class: 'muted about__text' }, `© ${new Date().getFullYear()} MaCinéthèque · tous droits réservés.`));
}
