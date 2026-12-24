// Les calculs (goûts, classement, statistiques, recherche TMDB) sont faits par le serveur privé du site :
// rien à charger dans le navigateur (voir MOTEUR_SERVEUR, js/config.js).
export const chargerCerveau = () => Promise.reject(new Error('Calculs indisponibles : le serveur du site est nécessaire'));
