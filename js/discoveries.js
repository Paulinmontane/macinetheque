// ============================================================================
//  Les 26 découvertes (V8, mission 5) : tout ce que le site sait faire.
//  Un seul fichier de données. Une découverte se coche toute seule : soit
//  mes données le montrent (une note, un ami, une liste…), soit la fonction a
//  signalé qu'elle vient de servir (did('…') dans js/utils.js → js/guide.js).
//
//    id, title  : nom affiché (textes validés par Paulin, à ne pas changer)
//    sub        : la petite ligne d'explication
//    href       : où mène « Essayer » (adresse, ou fonction qui la renvoie)
//    target     : ce qu'on y entoure (sélecteurs CSS, le premier trouvé)
//    done       : est-ce déjà fait ?
//    when       : (facultatif) cachée si la fonction n'existe pas ici
// ============================================================================
import { state, collection } from './store.js';
import { wasDone } from './guide.js';
import { readClassement } from './ranking.js';
import { badgeCount, badgeExtra } from './views/badges.js';
import { itemUrl } from './ui/cards.js';
import { isStandalone } from './ui/motion.js';
import { defaultShares, sharedCount } from './friends.js';

const social = () => state.social;
const rated = (test) => state.ratings.some((row) => row.rating != null && test(row));

/** Adresse d'une fiche où essayer : ma dernière série, ou ma dernière œuvre ; sinon la Collection (barre de recherche). */
function lastWork(type = null) {
  const list = collection().filter((entry) => !type || entry.item.type === type);
  if (!list.length) return '#/';
  const last = list.reduce((a, b) => (String(b.lastWatched || '') > String(a.lastWatched || '') ? b : a));
  return itemUrl(last.item);
}
const SEARCH = '.search__field';

/** Un import sans trace (fait avant la V8) : beaucoup d'œuvres vues, sans note, d'un coup. */
const looksImported = () => state.ratings.filter((row) => row.rating == null && row.season == null).length >= 20;

export const GROUPS = [
  ['Noter', [
    { id: 'etoile', title: 'Noter à l’étoile ou à la demi-étoile', sub: 'De 0,5 à 5 sur la fiche d’une œuvre', href: () => lastWork(), target: ['#view .rating__row', SEARCH], done: () => rated(() => true) },
    { id: 'etoiles-glissees', title: 'Glisser le doigt sur les étoiles', sub: 'La note suit ton doigt', href: () => lastWork(), target: ['#view .rating__row', SEARCH], done: () => wasDone('etoiles-glissees') },
    { id: 'niveaux', title: 'Noter un épisode, une saison ou la série', sub: 'Chacun a ses étoiles', href: () => lastWork('serie'), target: ['#view .seasons', SEARCH], done: () => rated((row) => row.season != null) },
    { id: 'saison-vue', title: 'Marquer toute une saison comme vue', sub: 'Ouvre une saison : tout se coche d’un coup', href: () => lastWork('serie'), target: ['#view .seasons', SEARCH], done: () => wasDone('saison-vue') },
    { id: 'commentaire', title: 'Ajouter un commentaire et une date', sub: 'Sous les étoiles, sur la fiche', href: () => lastWork(), target: ['#view .rating__more', '#view .rating__row', SEARCH], done: () => state.ratings.some((row) => row.comment) },
    { id: 'classement', title: 'Affiner mon classement', sub: 'Tu as préféré lequel ?', href: '#/classement', target: [], done: () => Object.values(readClassement(state.prefs)).some((list) => Array.isArray(list) && list.length > 1) },
  ]],
  ['Choisir', [
    { id: 'pourquoi', title: 'Comprendre une suggestion (« Pourquoi ? »)', sub: 'Ce qui a compté dans chaque idée', href: '#/pour-toi', target: ['#view .reco__whybtn'], done: () => wasDone('pourquoi') },
    { id: 'reagir', title: 'Réagir à une suggestion', sub: 'Plus comme ça, pas mon genre…', href: '#/pour-toi', target: ['#view .react__toggle', '#view .react'], done: () => [...state.dismissed.values()].some((row) => !row.facets?.start) },
    { id: 'ce-soir', title: 'Ce soir', sub: '3 idées selon ton humeur', href: '#/ce-soir', target: [], done: () => wasDone('page:ce-soir') },
    { id: 'entre-potes', title: 'Choisir à plusieurs (Entre potes)', sub: 'Dans Ce soir, dis qui est là', href: '#/ce-soir', target: ['#view .tn-seg'], done: () => wasDone('entre-potes'), when: social },
    { id: 'explorer', title: 'Explorer', sub: 'Playlist du week-end, pépites, acteurs préférés', href: '#/explorer', target: [], done: () => wasDone('page:explorer') },
    { id: 'a-voir', title: 'À voir, et « Seulement ce que je peux regarder »', sub: 'Ta liste d’envies, filtrée par tes plateformes', href: '#/a-voir', target: ['#view .watch-filter'], done: () => state.watchlist.size > 0 || wasDone('a-voir') },
    { id: 'prochainement', title: 'Prochainement', sub: 'Films et épisodes qui arrivent', href: '#/prochainement', target: [], done: () => wasDone('page:prochainement') },
  ]],
  ['Amis', [
    { id: 'ajouter-ami', title: 'Ajouter un ami', sub: 'Avec son pseudo', href: '#/amis', target: ['#view .social__row'], done: () => (badgeExtra().friends || 0) > 0, when: social },
    { id: 'partage-choisi', title: 'Choisir ce que voient mes amis', sub: 'Tout est privé au départ', href: '#/profil/partage', target: ['#view .privacy__quick'], done: () => wasDone('partage-choisi') || sharedCount(defaultShares()) > 0, when: social },
    { id: 'amis-ont-aime', title: 'Mes amis ont aimé et Soirée à deux', sub: 'Leurs coups de cœur, et une idée pour vous deux', href: '#/amis-ont-aime', target: [], done: () => wasDone('page:amis-ont-aime'), when: social },
    { id: 'partager-liste', title: 'Partager une liste', sub: 'Ouvre une liste, puis Partager', href: '#/listes', target: [], done: () => (badgeExtra().sharedLists || 0) > 0, when: social },
  ]],
  ['Souvenirs', [
    { id: 'stats', title: 'Mes statistiques', sub: 'Temps passé, genres, acteurs', href: '#/stats', target: [], done: () => wasDone('page:stats') },
    { id: 'recap', title: 'Mon récap du mois', sub: 'Il arrive le 1er de chaque mois', href: '#/recaps', target: [], done: () => [...state.recaps.values()].some((row) => row.seen_at) },
    { id: 'objectif', title: 'Un objectif', sub: 'Un nombre de films, ou une série de jours', href: () => (state.social ? '#/objectifs' : '#/reglages/objectif'), target: [], done: () => (state.goals || []).length > 0 || Number(state.prefs?.goal?.films) > 0 },
    { id: 'badge', title: 'Un badge', sub: 'Vois lesquels sont proches', href: '#/badges', target: [], done: () => badgeCount().got > 0 },
  ]],
  ['Confort', [
    { id: 'menu-rapide', title: 'Le menu rapide (appui long)', sub: 'Garde le doigt sur une affiche', href: '#/', target: ['#view .card', SEARCH], done: () => wasDone('menu-rapide') },
    { id: 'gestes', title: 'Les gestes (glisser une carte, tirer une fiche)', sub: 'À droite : À voir. À gauche : retirer', href: '#/pour-toi', target: ['#view .swipe'], done: () => wasDone('carte-glissee') || wasDone('fiche-tiree') },
    { id: 'installer', title: 'Installer l’appli sur l’écran d’accueil', sub: 'Plein écran et notifications', href: '#/reglages/appli', target: ['#view .install__how'], done: () => isStandalone() || wasDone('installe') },
    { id: 'importer', title: 'Importer un historique', sub: 'Netflix, Prime Video ou Disney+', href: '#/importer', target: [], done: () => wasDone('import') || looksImported() },
    { id: 'couleurs', title: 'Changer les couleurs', sub: 'Et l’icône du site', href: '#/reglages/apparence', target: [], done: () => wasDone('couleurs') },
  ]],
];

/** Ordre de « À essayer maintenant » : du plus utile tout de suite au plus avancé. */
const TRY_FIRST = ['etoile', 'ce-soir', 'ajouter-ami', 'menu-rapide', 'pourquoi', 'importer', 'installer', 'a-voir', 'niveaux', 'saison-vue', 'partage-choisi', 'stats', 'explorer', 'gestes', 'reagir', 'prochainement', 'objectif', 'badge', 'couleurs', 'entre-potes', 'amis-ont-aime', 'etoiles-glissees', 'commentaire', 'classement', 'recap', 'partager-liste'];

const safeDone = (entry) => { try { return !!entry.done(); } catch { return false; } };

/** Les découvertes avec leur état : { groups: [[nom, [{…, isDone}]]], all, done } */
export function readDiscoveries() {
  const groups = GROUPS.map(([name, list]) => [name, list.filter((entry) => !entry.when || entry.when()).map((entry) => ({ ...entry, isDone: safeDone(entry) }))])
    .filter(([, list]) => list.length);
  const all = groups.flatMap(([, list]) => list);
  return { groups, all, done: all.filter((entry) => entry.isDone).length };
}
export const isDiscovered = (id) => { const entry = GROUPS.flatMap(([, list]) => list).find((e) => e.id === id); return !!entry && safeDone(entry); };
export const toTry = (all, n = 3) => TRY_FIRST.map((id) => all.find((entry) => entry.id === id)).filter((entry) => entry && !entry.isDone).slice(0, n);
export const hrefOf = (entry) => (typeof entry.href === 'function' ? entry.href() : entry.href);
