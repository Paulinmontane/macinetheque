// ============================================================================
//  Captcha anti-robots (Cloudflare Turnstile) pour la connexion, l'inscription
//  et « mot de passe oublié » : Supabase refuse ces demandes sans jeton valide,
//  ce qui empêche un robot de créer des comptes en masse ou d'essayer des
//  mots de passe en boucle.
//  Presque invisible : la case n'apparaît que si Cloudflare a un doute.
//  Sans clé dans js/config.js (TURNSTILE_SITE_KEY), rien n'est affiché et
//  aucun jeton n'est envoyé.
// ============================================================================
import { h } from '../utils.js';
import { TURNSTILE_SITE_KEY } from '../config.js';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const CAPTCHA_ERROR = 'La vérification anti-robot n’a pas pu se faire. Vérifie ta connexion internet (ou désactive ton bloqueur de publicité pour ce site), puis réessaie.';
let loading = null;

/** Charge le script de Cloudflare une seule fois (renvoie null s'il ne se charge pas). */
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = SCRIPT;
      script.async = true;
      script.addEventListener('load', () => resolve(window.turnstile || null));
      script.addEventListener('error', () => { loading = null; script.remove(); resolve(null); });
      document.head.append(script);
    });
  }
  return loading;
}

/**
 * Crée la zone du captcha. Renvoie { el, token, reset } :
 *   el    = le bloc à placer dans le formulaire (vide tant que rien n'est demandé)
 *   token = async () => jeton à envoyer à Supabase (undefined sans captcha) ;
 *           lève une erreur au message clair si la vérification échoue
 *   reset = à appeler après chaque envoi : un jeton ne sert qu'une fois
 */
export function captchaBox() {
  const el = h('div', { class: 'captcha' });
  if (!TURNSTILE_SITE_KEY) return { el, token: async () => undefined, reset: () => {} };

  let current = '';    // dernier jeton reçu de Cloudflare
  let failed = false;  // Cloudflare (ou le chargement du script) a échoué
  let widget = null;
  let waiting = [];
  const wake = () => { waiting.forEach((resolve) => resolve()); waiting = []; };

  const ready = loadTurnstile().then((turnstile) => {
    if (!turnstile) { failed = true; wake(); return; }
    widget = turnstile.render(el, {
      sitekey: TURNSTILE_SITE_KEY,
      language: 'fr',
      // même thème que le site (attribut posé par js/theme.js)
      theme: document.documentElement.getAttribute('data-mode') === 'light' ? 'light' : 'dark',
      appearance: 'interaction-only', // visible seulement si une case est à cocher
      size: 'flexible',
      callback: (value) => { current = value; failed = false; wake(); },
      'expired-callback': () => { current = ''; },
      'error-callback': () => { failed = true; wake(); }, // Cloudflare réessaie tout seul
    });
  });

  async function token() {
    await ready;
    if (!current && !failed) {
      // la case peut demander un clic : on laisse une minute
      await new Promise((resolve) => { waiting.push(resolve); setTimeout(resolve, 60000); });
    }
    if (current) return current;
    throw new Error(CAPTCHA_ERROR);
  }

  function reset() {
    current = '';
    failed = false;
    if (widget !== null) { try { window.turnstile.reset(widget); } catch { /* sans gravité */ } }
  }
  return { el, token, reset };
}
