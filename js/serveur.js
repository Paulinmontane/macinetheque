// ============================================================================
//  Liaison avec le serveur privé du site (fonction Supabase « moteur »).
//
//  Tant que MOTEUR_SERVEUR vaut false (js/config.js), rien ici ne sert : les
//  calculs se font dans le navigateur (js/cerveau/). Une fois le serveur en place,
//  « Pour toi », les statistiques, les récaps et tout ce qui vient de TMDB lui sont
//  demandés. Les demandes faites au même moment partent ensemble (un seul aller-retour).
//
//  La demande est volontairement « simple » (texte, sans en-tête particulier) : le
//  navigateur l'envoie directement, sans demander d'abord la permission au serveur.
// ============================================================================
import * as config from './config.js';

const surOrdinateur = () => typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
function choisi() { // ordinateur de test : localStorage « macinetheque:moteur » = « serveur » force le mode serveur
  try { return surOrdinateur() && localStorage.getItem('macinetheque:moteur') === 'serveur'; } catch { return false; }
}
/** Les calculs sont-ils faits par le serveur ? (sinon : dans le navigateur) */
export const surServeur = config.MOTEUR_SERVEUR === true || choisi();

export const ADRESSE = `${String(config.SUPABASE_URL || '').replace(/\/+$/, '')}/functions/v1/moteur`;
const DELAI = 15000; // au-delà, on considère que le serveur ne répond pas
const PAR_ENVOI = 40; // demandes réunies au plus dans un envoi

/** Erreur du serveur : `status` (404, 429, 401…) ; `serveurMuet` = injoignable ou en panne. */
function erreur(message, champs = {}) { return Object.assign(new Error(message), champs); }

/** Une grosse demande (la liste des suggestions) est compressée : 5 à 10 fois plus légère en 4G. */
async function emballer(texte) {
  if (texte.length < 4000 || typeof CompressionStream === 'undefined') return texte;
  return new Response(new Blob([texte]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

async function envoyer(demandes) {
  const { sb } = await import('./supabase.js');
  const { data } = await sb.auth.getSession();
  const jeton = data?.session?.access_token;
  if (!jeton) throw erreur('Connexion nécessaire', { status: 401 });
  const body = await emballer(JSON.stringify({ jeton, demandes }));
  const minuteur = new AbortController();
  const fin = setTimeout(() => minuteur.abort(), DELAI);
  try {
    const reponse = await fetch(ADRESSE, { method: 'POST', body, signal: minuteur.signal, credentials: 'omit' });
    const texte = await reponse.json().catch(() => null);
    if (!reponse.ok || !Array.isArray(texte?.reponses)) throw erreur(texte?.erreur || `Serveur indisponible (${reponse.status})`, { status: reponse.status, serveurMuet: reponse.status >= 500 || !texte });
    return texte.reponses;
  } catch (error) {
    if (error.status) throw error;
    throw erreur('Le serveur ne répond pas', { serveurMuet: true });
  } finally { clearTimeout(fin); }
}

let file = [];
let depart = null;
function partir() {
  depart = null;
  while (file.length) {
    const lot = file.splice(0, PAR_ENVOI);
    envoyer(lot.map((d) => d.demande)).then((reponses) => lot.forEach((d, i) => {
      const r = reponses[i];
      if (r && 'ok' in r) d.oui(r.ok); else d.non(erreur(r?.erreur || 'Réponse illisible', { status: r?.status }));
    }), (error) => lot.forEach((d) => d.non(error)));
  }
}

/**
 * Pose une question au serveur : demander('stats', { … }) → sa réponse.
 * Annulée (signal) : la promesse est rejetée tout de suite, comme un fetch annulé.
 */
export function demander(quoi, corps = {}, { signal } = {}) {
  return new Promise((oui, non) => {
    if (signal?.aborted) { non(new DOMException('Annulé', 'AbortError')); return; }
    signal?.addEventListener('abort', () => non(new DOMException('Annulé', 'AbortError')), { once: true });
    file.push({ demande: { quoi, ...corps }, oui, non });
    depart ??= setTimeout(partir, 5);
  });
}
