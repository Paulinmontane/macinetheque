// ============================================================================
//  « Quoi de neuf » : les nouveautés de chaque version (V8, mission 5).
//  À chaque nouvelle version : ajouter un bloc EN HAUT de NEWS avec un nouvel
//  `id` ; il est montré une seule fois à chacun, au premier lancement qui suit.
//    lines : 3 lignes au maximum (celles de la petite feuille)
//    more  : le reste, visible seulement dans Moi › Aide › Nouveautés
//    when  : (facultatif) ligne cachée tant que la fonction n'existe pas
// ============================================================================
import { state } from './store.js';
import * as tmdb from './api/tmdb.js';

export const NEWS = [
  {
    id: 'v8',
    name: 'V8',
    lines: [
      { icon: 'search', title: 'Tout se trouve plus vite', text: 'La recherche du haut mène aussi aux pages et aux réglages.', href: '#/aide' },
      { icon: 'palette', title: 'Tes couleurs, ton icône', text: 'Choisis la couleur du site et son icône.', href: '#/reglages/apparence' },
      { icon: 'sparkles', title: 'Des suggestions expliquées', text: 'Touche une idée : pourquoi elle te va, et sa bande-annonce.', href: '#/pour-toi' },
    ],
    more: [
      { icon: 'help', title: 'La page Aide', text: 'Tout ce que le site sait faire, coché quand c’est fait.', href: '#/aide' },
      { icon: 'bell', title: 'Notifications rangées par thème', text: 'Une à la fois, jamais la nuit, et tu choisis lesquelles.', href: '#/reglages/notifications' },
      { icon: 'film', title: 'Au cinéma en ce moment', text: 'Tes films « À voir » qui viennent de sortir, en haut de la liste.', href: '#/a-voir', when: () => tmdb.isEnabled() },
      { icon: 'check', title: 'Tout glisse, rien ne saute', text: 'Chaque bouton répond aussitôt, et la page bouge en douceur.', href: '#/reglages/appli' },
      { icon: 'replay', title: 'Tu te souviens ?', text: 'Dans tes récaps, une œuvre que tu avais aimée à la même période.', href: '#/recaps' },
      { icon: 'friends', title: 'Recommander à un ami', text: 'Depuis une fiche : Partager, puis Recommander à un ami.', href: '#/amis', when: () => state.potes },
      { icon: 'popcorn', title: 'Soirée ciné', text: 'Propose des films, tes potes votent.', href: '#/ce-soir', when: () => state.potes },
    ],
  },
];

const visible = (line) => !line.when || line.when();
export const newsLines = (entry) => entry.lines.filter(visible).slice(0, 3);
export const newsAll = (entry) => [...entry.lines, ...entry.more].filter(visible);
export const latestNews = () => NEWS[0];
