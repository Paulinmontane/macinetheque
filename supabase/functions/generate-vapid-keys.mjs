// ============================================================================
//  Génère une paire de clés VAPID pour les notifications push.
//  Utilisation (Node 18 ou plus) :   node supabase/functions/generate-vapid-keys.mjs
//   - la clé PUBLIQUE se colle dans js/config.js (VAPID_PUBLIC_KEY)
//   - la clé PRIVÉE est un SECRET : à mettre dans les secrets de la fonction
//     « send-notifications » (VAPID_PRIVATE_KEY), jamais dans le site ni sur GitHub.
// ============================================================================
import { webcrypto } from 'node:crypto';

const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
const publicKey = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])); // 65 octets : 0x04 || x || y

console.log('Clé PUBLIQUE (à coller dans js/config.js → VAPID_PUBLIC_KEY, et dans les secrets : VAPID_PUBLIC_KEY) :');
console.log(publicKey);
console.log('\nClé PRIVÉE (secret de la fonction : VAPID_PRIVATE_KEY — à garder pour toi, ne la publie jamais) :');
console.log(jwk.d);
