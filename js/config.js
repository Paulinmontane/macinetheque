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
// Voir le README, partie « TMDB ». Laisse vide ('') : le site marche comme avant, sans thèmes ni « où regarder ».
// ⛔ Ne mets PAS ici le long « jeton d'accès en lecture » (celui qui commence par eyJ…).
export const TMDB_API_KEY = 'f802923228081216f8729403c8aec3db';
