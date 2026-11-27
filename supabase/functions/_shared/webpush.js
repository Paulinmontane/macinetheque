// ============================================================================
//  Web Push sans dépendance : chiffrement du message (RFC 8291, « aes128gcm »)
//  et signature VAPID (RFC 8292, JWT ES256), uniquement avec WebCrypto
//  (crypto.subtle) : fonctionne dans Deno (Edge Functions) et dans Node 22.
// ============================================================================
const enc = new TextEncoder();

// ---- base64url <-> octets
export function b64uToBytes(text) {
  const base64 = String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
export function bytesToB64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
};

/** Clé publique brute (65 octets : 0x04 || x || y) → JWK. */
function publicJwk(raw) {
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('clé publique P-256 invalide');
  return { kty: 'EC', crv: 'P-256', x: bytesToB64u(raw.slice(1, 33)), y: bytesToB64u(raw.slice(33, 65)), ext: true };
}
const importPublic = (raw, usages = []) => crypto.subtle.importKey('jwk', publicJwk(raw), { name: 'ECDH', namedCurve: 'P-256' }, true, usages);

/** HKDF (extraction + expansion) → `length` octets. */
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/**
 * Chiffre un message pour un abonnement push (RFC 8291, un seul enregistrement).
 *   payload    : texte ou octets
 *   uaPublic   : clé publique de l'abonnement (p256dh), base64url
 *   authSecret : secret d'authentification (auth), base64url
 *   asKeyPair, salt : seulement pour les tests (vecteur de la RFC) ; sinon générés au hasard
 * Renvoie le corps de la requête (Uint8Array) : en-tête + message chiffré.
 */
export async function encryptPayload({ payload, uaPublic, authSecret, asKeyPair = null, salt = null }) {
  const data = typeof payload === 'string' ? enc.encode(payload) : payload;
  if (data.length > 3993) throw new Error('message trop long pour un seul enregistrement'); // 4096 − 86 (en-tête et balise) − 1 (délimiteur)
  const ua = typeof uaPublic === 'string' ? b64uToBytes(uaPublic) : uaPublic;
  const auth = typeof authSecret === 'string' ? b64uToBytes(authSecret) : authSecret;
  const pair = asKeyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublic(ua) }, pair.privateKey, 256));
  const saltBytes = salt || crypto.getRandomValues(new Uint8Array(16));

  // clé intermédiaire (liée aux deux clés publiques), puis clé et nonce de chiffrement
  const ikm = await hkdf(auth, secret, concat(enc.encode('WebPush: info\0'), ua, asPublic), 32);
  const cek = await hkdf(saltBytes, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(saltBytes, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(data, new Uint8Array([2])))); // 0x02 : dernier enregistrement

  const header = concat(saltBytes, new Uint8Array([0, 0, 0x10, 0]), new Uint8Array([asPublic.length]), asPublic); // rs = 4096
  return concat(header, cipher);
}

/** Paire de clés VAPID depuis la clé publique (65 octets, base64url) et la clé privée (32 octets, base64url). */
async function vapidKey(publicKey, privateKey) {
  const pub = b64uToBytes(publicKey);
  const jwk = { ...publicJwk(pub), d: privateKey };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/**
 * En-tête « Authorization » VAPID pour un service push (RFC 8292).
 *   endpoint : adresse de l'abonnement (seule son origine sert d'« audience »)
 *   subject  : « mailto:… » ou « https://… » (contact du site)
 */
/** Nouvelle paire de clés VAPID : { publicKey (65 octets, base64url), privateKey (d, base64url) }. */
export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: bytesToB64u(raw), privateKey: jwk.d };
}

export async function vapidAuthorization({ endpoint, publicKey, privateKey, subject, now = Date.now(), ttl = 12 * 3600 }) {
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + ttl, sub: subject })));
  const signed = `${header}.${claims}`;
  // WebCrypto signe en « r || s » (64 octets) : exactement le format attendu par un JWT ES256
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(publicKey, privateKey), enc.encode(signed)));
  return `vapid t=${signed}.${bytesToB64u(signature)}, k=${publicKey}`;
}

/** Vérifie la signature d'un JWT VAPID avec la clé publique (utile aux tests). */
export async function verifyVapidJwt(jwt, publicKey) {
  const [h, c, s] = jwt.split('.');
  const key = await crypto.subtle.importKey('jwk', publicJwk(b64uToBytes(publicKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64uToBytes(s), enc.encode(`${h}.${c}`));
}

/**
 * Services de notification des navigateurs (Chrome, Firefox, Safari, Edge) :
 * on n'envoie rien ailleurs, même si une adresse inconnue a été enregistrée.
 * `extra` : hôtes en plus, séparés par des virgules (tests seulement).
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function pushHostAllowed(endpoint, extra = '') {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return false;
    const hosts = PUSH_HOSTS.concat(String(extra || '').split(',').map((h) => h.trim()).filter(Boolean));
    return hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
  } catch { return false; }
}

/**
 * Envoie un message à un abonnement. Renvoie { ok, status, gone } :
 * `gone` vaut true quand l'abonnement a expiré (404 / 410) : il faut le supprimer.
 */
export async function sendPush({ subscription, payload, vapid, ttl = 86400, urgency = 'normal', fetchFn = fetch }) {
  const body = await encryptPayload({ payload, uaPublic: subscription.p256dh, authSecret: subscription.auth });
  const authorization = await vapidAuthorization({ endpoint: subscription.endpoint, ...vapid });
  const response = await fetchFn(subscription.endpoint, {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency },
    body,
  });
  return { ok: response.status >= 200 && response.status < 300, status: response.status, gone: response.status === 404 || response.status === 410 };
}
