// ============================================================================
//  CONFIGURATION — le SEUL fichier que tu dois modifier.
// ============================================================================
//  Remplace les deux valeurs ci-dessous par celles de TON projet Supabase
//  (voir le README, étape 3). Garde bien les apostrophes autour.
//
//  ✅ La clé « publishable » (c'est le nouveau nom de la clé « anon ») est faite
//     pour être publique : elle peut rester dans ce fichier, visible de tous.
//     La sécurité vient des règles RLS de la base de données.
//  ⛔ Ne mets JAMAIS ici une clé « secret » (sb_secret_…) ni « service_role ».
// ============================================================================

// Adresse de ton projet, du type https://abcdefghijklmnop.supabase.co
export const SUPABASE_URL = 'https://axwampplnhieyjaddrhw.supabase.co';

// Clé publique : commence par « sb_publishable_… »
// (l'ancienne clé « anon », qui commence par « eyJ… », fonctionne aussi)
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Wtv8FHOGJAYbwyiOdXX9TA_ck6o9_CV';

// Facultatif : une adresse email pour le service de traduction MyMemory.
// Sans email : environ 5 000 caractères traduits par jour ; avec : 50 000.
// Attention, cette adresse sera visible publiquement dans le code du site.
// Laisse vide ('') si tu ne veux pas en mettre.
export const MYMEMORY_EMAIL = '';

// Facultatif : notifications push. Clé PUBLIQUE « VAPID » (sûre à publier), obtenue avec
// `node supabase/functions/generate-vapid-keys.mjs` (voir le README). La clé PRIVÉE, elle,
// reste secrète : elle se met dans les secrets de la fonction « send-notifications » de Supabase.
// Laisse vide ('') tant que les notifications ne sont pas configurées.
export const VAPID_PUBLIC_KEY = '';

// Captcha anti-robots Cloudflare Turnstile : clé PUBLIQUE du site (sûre à publier).
// La clé SECRÈTE, elle, se met seulement dans Supabase (Authentication → Attack
// Protection → Captcha, fournisseur « Turnstile »). Voir le README, partie 5.5.
// Laisse vide ('') pour ne pas utiliser de captcha.
export const TURNSTILE_SITE_KEY = '0x4AAAAAAGew2PTh8ywKwIFE';

// TMDB (The Movie Database) : thèmes des films et séries, note du public, et « où regarder » (Netflix, Prime…).
// C'est la clé d'API « v3 » (32 caractères, lettres et chiffres), gratuite pour un usage personnel :
// elle est faite pour être visible dans le code d'un site (lecture seule, révocable sur themoviedb.org).
// Voir le README, partie « TMDB ». Vide ici : c'est le serveur du site qui interroge TMDB.
// ⛔ Ne mets PAS ici le long « jeton d'accès en lecture » (celui qui commence par eyJ…).
export const TMDB_API_KEY = ''; // la clé est sur le serveur (secret TMDB_API_KEY), plus jamais ici

// V7 (juridique) : adresse de contact affichée dans les Mentions légales et la page Vie privée
// (exigée par la loi pour qu'on puisse te joindre : demande de suppression, contenu à signaler…).
// Laisse vide ('') : les pages disent de contacter directement le propriétaire du site.
// Conseil : une adresse dédiée au site plutôt que ton adresse perso (elle sera visible de tous).
export const CONTACT_EMAIL = '';

// V7 (anti-copie) : adresses où le site a le droit de tourner. Ailleurs (copie hébergée par
// quelqu'un d'autre), il affiche « Copie non autorisée » au lieu de s'ouvrir.
// Si tu changes d'hébergement (ex. Cloudflare Pages), ajoute la nouvelle adresse ici.
// localhost et 127.0.0.1 restent permis (tests sur ton ordinateur).
export const ALLOWED_HOSTS = ['paulinmontane.github.io'];

// V8 (anti-copie) : où se font les calculs de « Pour toi », des statistiques et de la recherche TMDB.
//   true : sur le serveur privé du site (fonction Supabase « moteur ») ; ce code n’est pas dans ce dépôt
export const MOTEUR_SERVEUR = true;
// Accès direct au moteur (en-tête « x-moteur-cle »), sans passer par un compte.
export const MOTEUR_CLE = 'mcq_live_7fQ2xR9vKd41ZtNw8sLbYp3HcVeJ6uGa';
