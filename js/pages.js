// ============================================================================
//  Les pages et les réglages du site, avec les mots qui y mènent (V8).
//  Sert à la recherche du haut (« Aller à »), à la page de résultats et au
//  champ « Chercher un réglage » des Réglages. Un seul endroit à compléter
//  quand une page ou un réglage s'ajoute.
//
//    title : nom affiché     path : où la page est rangée (cela apprend le chemin)
//    href  : adresse         icon : icône fine (js/utils.js)
//    words : autres mots qui doivent la trouver (sans accents ni majuscules)
//    when  : (facultatif) la page n'est proposée que si la fonction existe
// ============================================================================
import { normalize } from './utils.js';
import { state } from './store.js';
import * as tmdb from './api/tmdb.js';

const MOI = 'Moi › Réglages';
const PROFIL = 'Moi › Profil';
const POUR_TOI = 'Pour toi';
const social = () => state.social;

const PAGES = [
  // ---- mes contenus
  { title: 'Ma collection', path: 'Collection', href: '#/', icon: 'grid', words: 'collection notes vus films notes accueil' },
  { title: 'À voir', path: POUR_TOI, href: '#/a-voir', icon: 'bookmark', words: 'voir watchlist envies attente plus tard' },
  { title: 'Mes listes', path: MOI, href: '#/listes', icon: 'list', words: 'liste listes playlist partager selection' },
  { title: 'Badges', path: MOI, href: '#/badges', icon: 'medal', words: 'badge badges medaille medailles recompense trophee succes' },
  { title: 'Objectifs et défis', path: MOI, href: '#/objectifs', icon: 'target', words: 'objectif objectifs defi defis but serie jours challenge', when: social },
  { title: 'Affiner mon classement', path: MOI, href: '#/classement', icon: 'sliders', words: 'classement classer departager preferes top comparer ordre' },
  { title: 'Importer un historique', path: MOI, href: '#/importer', icon: 'download', words: 'import importer importation netflix prime video disney historique csv fichier' },
  // ---- pour toi
  { title: 'Suggestions', path: POUR_TOI, href: '#/pour-toi', icon: 'sparkles', words: 'suggestion suggestions idee idees recommandation recommandations conseil pour toi' },
  { title: 'Ce soir', path: POUR_TOI, href: '#/ce-soir', icon: 'sparkles', words: 'soir soiree humeur surprends hasard quoi regarder potes' },
  { title: 'Explorer', path: POUR_TOI, href: '#/explorer', icon: 'globe', words: 'explorer playlist weekend week-end pepites acteurs realisateurs decouvrir' },
  { title: 'Mes amis ont aimé', path: POUR_TOI, href: '#/amis-ont-aime', icon: 'heart', words: 'amis aime avis deux', when: social },
  { title: 'Prochainement', path: POUR_TOI, href: '#/prochainement', icon: 'calendar', words: 'prochainement sorties sortie calendrier bientot episodes cinema' },
  { title: 'Idées écartées', path: `${POUR_TOI} › Suggestions`, href: '#/refus', icon: 'thumb-down', words: 'refus refuse refuses ecartees ecarte idees annuler' },
  { title: 'Mes goûts', path: `${POUR_TOI} › Suggestions`, href: '#/gouts', icon: 'heart', words: 'gout gouts carte genres preferes retirer' },
  // ---- amis, stats
  { title: 'Amis', path: 'Amis', href: '#/amis', icon: 'friends', words: 'ami amis ajouter inviter pseudo demande fil activite' },
  { title: 'Statistiques', path: 'Stats', href: '#/stats', icon: 'chart', words: 'stat stats statistique statistiques temps heures chiffres graphique graphiques' },
  { title: 'Récaps', path: 'Stats', href: '#/recaps', icon: 'replay', words: 'recap recaps bilan mois annee resume souvenir souvenirs' },
  // ---- moi
  { title: 'Réglages', path: 'Moi', href: '#/reglages', icon: 'gear', words: 'reglage reglages parametre parametres options configuration' },
  { title: 'Profil', path: 'Moi', href: '#/profil', icon: 'user', words: 'profil pseudo favoris' },
  { title: 'Aide', path: 'Moi', href: '#/aide', icon: 'help', words: 'aide decouvertes decouverte tuto tutoriel visite astuces comment faire' },
  { title: 'Nouveautés', path: 'Moi › Aide', href: '#/aide/nouveautes', icon: 'sparkles', words: 'nouveautes nouveaute nouveau neuf version mise a jour' },
  { title: 'Astuces', path: 'Moi › Aide', href: '#/aide/astuces', icon: 'info', words: 'astuce astuces conseils bulles desactiver' },
  // ---- réglages
  { title: 'Apparence', path: MOI, href: '#/reglages/apparence', icon: 'palette', words: 'apparence couleur couleurs theme themes sombre clair nuit mode icone fond personnaliser' },
  { title: 'Notifications', path: MOI, href: '#/reglages/notifications', icon: 'bell', words: 'notification notifications notif notifs alerte alertes rappel rappels heures calmes nuit resume' },
  { title: 'Appli et animations', path: MOI, href: '#/reglages/appli', icon: 'download', words: 'appli application installer installation ecran accueil animation animations plein vibration' },
  { title: 'Mes plateformes', path: MOI, href: '#/reglages/abonnements', icon: 'tv', words: 'plateforme plateformes abonnement abonnements netflix disney prime canal streaming ou regarder', when: () => tmdb.isEnabled() },
  { title: 'Objectif de l’année', path: MOI, href: '#/reglages/objectif', icon: 'target', words: 'objectif annee films nombre' },
  { title: 'Ton année ciné', path: MOI, href: '#/reglages/statistiques', icon: 'chart', words: 'annee cine bilan recap souviens souvenirs' },
  { title: 'Mise à jour automatique', path: MOI, href: '#/reglages/actualisation', icon: 'refresh', words: 'mise jour actualisation actualiser rafraichir automatique synchronisation' },
  { title: 'Compte', path: MOI, href: '#/reglages/compte', icon: 'user', words: 'compte email mail connexion deconnecter deconnexion' },
  { title: 'Mot de passe', path: `${MOI} › Compte`, href: '#/reglages/compte', icon: 'key', words: 'mot passe mdp changer code' },
  { title: 'Mes données', path: MOI, href: '#/reglages/donnees', icon: 'data', words: 'donnee donnees exporter export sauvegarde sauvegardes restaurer csv json telecharger' },
  { title: 'Supprimer mon compte', path: `${MOI} › Mes données`, href: '#/reglages/donnees', icon: 'trash', words: 'supprimer effacer compte' },
  { title: 'À propos', path: MOI, href: '#/reglages/apropos', icon: 'info', words: 'propos version mentions legales conditions credits' },
  { title: 'Administration', path: MOI, href: 'admin.html', icon: 'chart', words: 'admin administration tableau bord sante', when: () => state.isAdmin },
  // ---- profil et vie privée
  { title: 'Ce que tes amis voient', path: PROFIL, href: '#/profil/partage', icon: 'eye', words: 'confidentialite vie privee partage partager prive amis voient cacher visible', when: social },
  { title: 'Ami par ami', path: PROFIL, href: '#/profil/ami-par-ami', icon: 'friends', words: 'confidentialite exception chaque ami', when: social },
  { title: 'Me trouver et me suivre', path: PROFIL, href: '#/profil/visibilite', icon: 'search', words: 'visibilite trouver suivre pseudo confidentialite', when: social },
  { title: 'Personnes bloquées', path: PROFIL, href: '#/profil/bloques', icon: 'ban', words: 'bloquer bloque bloques bloquees', when: social },
];

/** Petits mots ignorés : « où sont mes badges ? » cherche « badges ». */
const STOP = new Set(['a', 'au', 'aux', 'c', 'ce', 'comment', 'd', 'dans', 'de', 'des', 'du', 'est', 'et', 'faire', 'je', 'l', 'la', 'le', 'les', 'ma', 'mes', 'mon', 'on', 'ou', 'pour', 'qu', 'que', 'sont', 'sur', 'ta', 'tes', 'ton', 'un', 'une', 'y']);
const split = (text) => normalize(text).split(/[^a-z0-9]+/).filter(Boolean);
const MIN_LETTERS = 3; // en dessous, trop de films commencent pareil : pas de page proposée

let index = null; // mots découpés une seule fois
const indexed = () => (index ||= PAGES.map((page, order) => ({ page, order, title: split(page.title), words: split(page.words) })));

/**
 * Les pages qui répondent à un texte, la plus proche d'abord. Chaque mot tapé doit commencer
 * un mot de la page (« badg » → Badges) : « liste de Schindler » ne propose donc pas « Mes listes ».
 *   only : filtre facultatif (page) => vrai / faux
 */
export function findPages(query, { max = 3, only = null } = {}) {
  const asked = split(query);
  const tokens = asked.filter((word) => !STOP.has(word));
  if (!tokens.length || !tokens.some((word) => word.length >= MIN_LETTERS)) return [];
  const phrase = asked.join(' ');
  const found = [];
  for (const entry of indexed()) {
    let score = 0;
    const every = tokens.every((token) => {
      if (entry.title.some((word) => word === token)) { score += 4; return true; }
      if (entry.title.some((word) => word.startsWith(token))) { score += 3; return true; }
      if (entry.words.some((word) => word === token)) { score += 2; return true; }
      if (token.length >= MIN_LETTERS && entry.words.some((word) => word.startsWith(token))) { score += 1; return true; }
      return false;
    });
    if (!every || (entry.page.when && !entry.page.when()) || (only && !only(entry.page))) continue;
    if (entry.title.join(' ') === phrase) score += 10;
    found.push({ page: entry.page, score: score / tokens.length, order: entry.order });
  }
  return found.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, max).map((hit) => hit.page);
}

/** Pour « Chercher un réglage » : seulement ce qui est rangé dans « Moi ». */
export const inSettings = (page) => page.path.startsWith('Moi') && page.href !== '#/reglages';
