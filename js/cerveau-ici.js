// ============================================================================
//  Les calculs faits dans le navigateur (js/cerveau/), chargés à la demande.
//  Seul endroit du site qui nomme ce dossier : js/moteur.js et js/api/tmdb.js
//  passent par ici, et seulement quand MOTEUR_SERVEUR (js/config.js) est à false.
// ============================================================================
export const chargerCerveau = () => import('./cerveau/index.js');
