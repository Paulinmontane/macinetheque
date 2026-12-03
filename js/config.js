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

// Facultatif : publicités (V5). Qui voit des pubs se règle dans l'Administration
// (onglet « Pubs »), pas ici. Ici, seulement QUELLE régie affiche les pubs :
//   'maison'  → pubs du site lui-même (mettent en avant une fonction), sans cookie ;
//   'adsense' → Google AdSense : remplis aussi ADSENSE_CLIENT (« ca-pub-… ») et
//               un numéro d'emplacement par page dans ADSENSE_SLOTS (voir le README).
export const ADS_PROVIDER = 'maison';
export const ADSENSE_CLIENT = '';
export const ADSENSE_SLOTS = { accueil: '', 'pour-toi': '' };
