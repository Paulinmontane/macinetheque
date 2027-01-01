// ============================================================================
//  Connexion à Supabase (comptes + base de données).
//  La bibliothèque officielle est chargée par index.html (lib/supabase.js)
//  et disponible dans window.supabase.
// ============================================================================
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { hostAllowed } from './verrou.js';

/** Vrai si js/config.js a bien été rempli. */
export const isConfigured =
  /^https?:\/\//.test(SUPABASE_URL) && SUPABASE_PUBLISHABLE_KEY.length > 20 && !SUPABASE_PUBLISHABLE_KEY.includes('COLLE_ICI');

/**
 * Adresse du site, du type https://pseudo.github.io/macinetheque/ : c'est là
 * que renvoient les liens des emails (confirmation, mot de passe oublié).
 * Elle doit figurer dans les « Redirect URLs » de Supabase (README, étape 5).
 */
export const SITE_URL = location.origin + location.pathname.replace(/index\.html$/, '');

// Si l'on arrive depuis un lien reçu par email, l'adresse contient un jeton
// (ou une erreur) après le « # ». On le note AVANT que Supabase ne le consomme.
const hashParams = new URLSearchParams(location.hash.startsWith('#/') ? '' : location.hash.slice(1));
export const urlAuth = {
  type: hashParams.get('type'), // « recovery » = lien de mot de passe oublié
  error: hashParams.get('error_description') || hashParams.get('error'),
  errorCode: hashParams.get('error_code'),
  otherAccount: false, // le lien était pour un autre compte que celui connecté ici : ignoré
};
// Un lien ne remplace jamais le compte déjà connecté par un autre (on noterait ses films chez quelqu'un d'autre sans le voir).
try {
  const owner = JSON.parse(atob(hashParams.get('access_token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
  const saved = JSON.parse(localStorage.getItem(`sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`));
  if (saved?.user?.id && saved.user.id !== owner) {
    Object.assign(urlAuth, { type: null, otherAccount: true });
    history.replaceState(null, '', `${location.pathname}${location.search}#/`);
  }
} catch { /* pas de lien, ou personne de connecté ici */ }

// (une copie hébergée ailleurs n'a pas de connexion à la base : js/verrou.js)
export const sb = isConfigured && hostAllowed(location.hostname)
  ? window.supabase.createClient(SUPABASE_URL.replace(/\/+$/, ''), SUPABASE_PUBLISHABLE_KEY.trim(), {
    auth: {
      persistSession: true, // on reste connecté (stockage local du navigateur)
      autoRefreshToken: true, // la session est prolongée automatiquement
      detectSessionInUrl: true, // lit le jeton des liens reçus par email
    },
  })
  : null;
