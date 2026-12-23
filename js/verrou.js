// ============================================================================
//  Verrou d'adresse (anti-copie) : le site ne marche que chez lui (ALLOWED_HOSTS,
//  js/config.js) et sur l'ordinateur de test. Ailleurs, rien ne démarre : pas de
//  connexion à la base, et le propriétaire est prévenu de l'adresse de la copie.
//  © MaCinéthèque, tous droits réservés.
// ============================================================================
import * as config from './config.js';

/** Adresse où le site a le droit de tourner, ou ordinateur de test. */
export function hostAllowed(host) {
  const allowed = Array.isArray(config.ALLOWED_HOSTS) && config.ALLOWED_HOSTS.length ? config.ALLOWED_HOSTS : null;
  if (!allowed) return true; // ancien js/config.js sans la liste : pas de verrou
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || allowed.includes(host);
}

/** Prévient le propriétaire qu'une copie s'est ouverte : l'adresse de la copie seulement, rien sur le visiteur. */
export function signalerCopie() {
  try { new Image().src = `${String(config.SUPABASE_URL || '').replace(/\/+$/, '')}/functions/v1/moteur/t.gif?d=${encodeURIComponent(location.origin)}`; } catch { /* sans importance */ }
}
