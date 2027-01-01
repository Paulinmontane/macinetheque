// Edge Function « send-notifications » de MaCinéthèque — fichier unique généré par build-dashboard.mjs.

// À coller tel quel dans Supabase (Edge Functions → Deploy a new function → Via Editor).

// @ts-nocheck

// ---- _shared/rest.js
// Petits outils communs aux Edge Functions (Deno), sans dépendance :
// appels REST à la base avec la clé de service, et vérification d'un admin.
function db(env) {
  const base = `${env.SUPABASE_URL}/rest/v1`;
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
  return {
    async select(path) {
      const r = await fetch(`${base}/${path}`, { headers });
      if (!r.ok) throw new Error(`${path} : HTTP ${r.status}`);
      return r.json();
    },
    /**
     * Toutes les lignes, même très nombreuses : la base n'en renvoie jamais plus de 1 000 à la fois
     * (quel que soit `limit`), on lit donc page par page. `order` : une colonne sans doublon.
     */
    async selectAll(path, order = 'id', size = 1000) {
      const rows = [];
      for (;;) {
        const part = await this.select(`${path}&order=${order}&limit=${size}&offset=${rows.length}`);
        rows.push(...part);
        if (part.length < size) return rows;
      }
    },
    async insert(table, rows) {
      const r = await fetch(`${base}/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(rows) });
      if (!r.ok) throw new Error(`${table} : HTTP ${r.status} ${await r.text()}`);
    },
    async rpc(name, args = {}) {
      const r = await fetch(`${base}/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
      if (!r.ok) throw new Error(`${name} : HTTP ${r.status}`);
      return r.json();
    },
    /** Modifie des lignes (PATCH) et renvoie celles qui ont changé. */
    async update(path, patch) {
      const r = await fetch(`${base}/${path}`, { method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(patch) });
      if (!r.ok) throw new Error(`${path} : HTTP ${r.status} ${await r.text()}`);
      return r.json();
    },
    /** Ajoute ou remplace des lignes (clé primaire). */
    async upsert(table, rows) {
      const r = await fetch(`${base}/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
      if (!r.ok) throw new Error(`${table} : HTTP ${r.status} ${await r.text()}`);
    },
    async remove(path) {
      const r = await fetch(`${base}/${path}`, { method: 'DELETE', headers });
      if (!r.ok) throw new Error(`${path} : HTTP ${r.status}`);
    },
  };
}

// adresse du site : la base n'accepte que les demandes qui viennent de lui
const originOf = (env) => { try { return new URL(env.SITE_URL).origin; } catch { return 'https://paulinmontane.github.io'; } };

/** Qui appelle ? 'cron' (secret partagé), 'admin' (compte admin connecté) ou null. */
async function caller(req, env) {
  if (env.CRON_SECRET && req.headers.get('x-cron-secret') === env.CRON_SECRET) return 'cron';
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  // la base dit elle-même si ce compte est admin (table « admins » ou app_metadata)
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/my_admin_status`, { method: 'POST', headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: originOf(env) }, body: '{}' });
  if (!r.ok) return null;
  const status = await r.json();
  return status?.admin ? 'admin' : null;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/**
 * Secrets rangés dans la table protégée public.app_secrets (lisible par le
 * serveur seulement) : évite de les saisir à la main dans le tableau de bord.
 * Un secret défini dans les réglages de la fonction reste prioritaire.
 */
async function withDbSecrets(env) {
  if (env.CRON_SECRET && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return env;
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/app_secrets?select=name,value`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` } });
    if (!r.ok) return env;
    const rows = await r.json();
    const own = Object.fromEntries(Object.entries(env).filter(([, v]) => v));
    // les deux clés VAPID vont ensemble : jamais une clé des réglages avec l'autre de la base
    if (!(own.VAPID_PUBLIC_KEY && own.VAPID_PRIVATE_KEY)) { delete own.VAPID_PUBLIC_KEY; delete own.VAPID_PRIVATE_KEY; }
    return { ...Object.fromEntries(rows.map((row) => [row.name, row.value])), ...own };
  } catch { return env; }
}


// ---- _shared/webpush.js
// ============================================================================
//  Web Push sans dépendance : chiffrement du message (RFC 8291, « aes128gcm »)
//  et signature VAPID (RFC 8292, JWT ES256), uniquement avec WebCrypto
//  (crypto.subtle) : fonctionne dans Deno (Edge Functions) et dans Node 22.
// ============================================================================
const enc = new TextEncoder();

// ---- base64url <-> octets
function b64uToBytes(text) {
  const base64 = String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function bytesToB64u(bytes) {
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
async function encryptPayload({ payload, uaPublic, authSecret, asKeyPair = null, salt = null }) {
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
async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: bytesToB64u(raw), privateKey: jwk.d };
}

async function vapidAuthorization({ endpoint, publicKey, privateKey, subject, now = Date.now(), ttl = 12 * 3600 }) {
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + ttl, sub: subject })));
  const signed = `${header}.${claims}`;
  // WebCrypto signe en « r || s » (64 octets) : exactement le format attendu par un JWT ES256
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await vapidKey(publicKey, privateKey), enc.encode(signed)));
  return `vapid t=${signed}.${bytesToB64u(signature)}, k=${publicKey}`;
}

/** Vérifie la signature d'un JWT VAPID avec la clé publique (utile aux tests). */
async function verifyVapidJwt(jwt, publicKey) {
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
function pushHostAllowed(endpoint, extra = '') {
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
async function sendPush({ subscription, payload, vapid, ttl = 86400, urgency = 'normal', fetchFn = fetch }) {
  const body = await encryptPayload({ payload, uaPublic: subscription.p256dh, authSecret: subscription.auth });
  const authorization = await vapidAuthorization({ endpoint: subscription.endpoint, ...vapid });
  const response = await fetchFn(subscription.endpoint, {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency },
    body,
  });
  return { ok: response.status >= 200 && response.status < 300, status: response.status, gone: response.status === 404 || response.status === 410 };
}


// ---- send-notifications/handler.js
// ============================================================================
//  Notifications de MaCinéthèque (Edge Function « send-notifications »), V8.
//
//  Lancée toutes les 15 minutes par pg_cron (secret x-cron-secret = CRON_SECRET),
//  ou par un utilisateur connecté pour une notification TEST (body { test: true,
//  kind }) : envoyée tout de suite, à lui seul, sans compter dans la limite.
//
//  1. Recherche des événements (une fois par jour et par utilisateur, au
//     passage de 7 h à Paris ou au premier passage qui suit) :
//       - nouveaux épisodes des séries suivies (TVMaze)              → series
//       - films de la liste « à voir » qui sortent au cinéma en France
//         (TMDB, sinon Wikidata)                                  → releases
//       - récap du mois / de l'année prêt                            → recaps
//       - objectif mensuel / annuel presque atteint, à J-3 de la fin → goals
//     Chaque événement est rangé avec rpc notify() : table notifications
//     (centre de notifications ET file d'attente), jamais deux fois le même
//     (user_id, kind, ref). Les notifications « amis » sont créées par la base
//     elle-même (déclencheurs), jamais pour ses propres actions.
//
//  1 bis. Le soir (à partir de 18 h chez la personne) : « ta série de jours va
//       s'éteindre » (streak) et les rappels de retour 24 / 48 / 72 h (comeback).
//
//  2. Livraison (à chaque passage), pour chaque utilisateur qui a un téléphone abonné.
//     Règles V8 (réglages dans RULES ci-dessous) :
//       - rien si « Tout couper » ; rien pendant les heures calmes (défaut 22 h – 8 h,
//         heure DU TÉLÉPHONE : push_subscriptions.tz, sinon Paris) ;
//       - UNE raison par notification ; au moins 1 h entre deux (sauf urgence : alerte
//         copie ou site en panne) ; au plus 10 par jour, et une limite par type ;
//       - « immédiat » : dès que possible ; « résumé du jour » / « hebdo » (choix de
//         la personne) : les nouveautés de CE type sont alors regroupées ;
//       - périmé (trop vieux pour son type) : reste dans la cloche, n'est plus poussé ;
//       - en-tête « Urgency: high » (le téléphone n'attend pas pour l'afficher) ;
//       - canal « app » : seulement dans le centre de notifications, jamais poussé ;
//       - déjà lue dans l'appli : pas poussée ; envoi raté : pas marqué (réessai
//         au passage suivant) ; abonnements expirés (404 / 410) supprimés.
//
//  Secrets : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET (créés tout seuls
//  et rangés dans la table app_secrets s'ils manquent ; facultatifs : VAPID_SUBJECT,
//  SITE_URL). SUPABASE_* sont fournis par Supabase.
// ============================================================================



const KINDS = ['series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree']; // platforms : créées par le site (V7) ; streak, comeback : V8 ; recos, soiree : créées par la base (V8 mission 4)

/** Les réglages des envois, au même endroit. */
const RULES = {
  perDay: 10, // envois par jour et par personne (jour du fuseau du téléphone)
  gapMinutes: 58, // au moins 1 h entre deux (la tâche passe toutes les 15 min : 58 évite de sauter un passage)
  kindPerDay: { series: 4, releases: 3, platforms: 3, friends: 5, recaps: 1, goals: 2, streak: 1, comeback: 1, system: 3, recos: 3, soiree: 4 },
  // péremption en heures : plus vieux, reste dans la cloche mais n'est plus poussé
  expiryHours: { series: 72, releases: 48, platforms: 72, friends: 72, recaps: 240, goals: 72, streak: 6, comeback: 20, system: 168, recos: 72, soiree: 24 },
  priority: ['system', 'soiree', 'recos', 'friends', 'releases', 'series', 'platforms', 'streak', 'goals', 'recaps', 'comeback'], // qui part d'abord
  eveningHour: 18, // série de jours et rappels de retour : à partir de cette heure
  streakMinDays: 3, // « ta série s'éteint » à partir de 3 jours d'affilée
  comebackDays: [1, 2, 3], // rappels de retour : 24, 48 et 72 h après la dernière visite
};
const SCAN_HOUR = 7; // recherche quotidienne des événements à partir de 7 h
const GRACE_DAYS = 2; // un épisode ou un film sorti il y a 2 jours au plus est encore annoncé
const MAX_SERIES = 60; // séries vérifiées par utilisateur et par jour (au-delà : chacune son tour, voir seriesOfDay)
const DEFAULT_PREFS = { all_off: false, quiet_start: 22, quiet_end: 8, digest_hour: 18, types: {} };
const DEFAULT_TYPE = { on: true, freq: 'immediate', channel: 'push' };

/** Écran ouvert par un envoi qui regroupe plusieurs notifications d'un même type. */
const KIND_URL = { series: '#/prochainement', releases: '#/a-voir', friends: '#/amis', recaps: '#/recaps', goals: '#/objectifs', system: '#/notifications', platforms: '#/a-voir', streak: '#/ce-soir', comeback: '#/a-voir', recos: '#/amis', soiree: '#/ce-soir' };
/** « 4 nouveautés de tes amis » */
const GROUP_LABEL = {
  series: 'nouveautés de tes séries', releases: 'sorties de ta liste à voir', friends: 'nouveautés de tes amis',
  recaps: 'récaps prêts', goals: 'nouvelles de tes objectifs', system: 'messages de MaCinéthèque', recos: 'films recommandés', soiree: 'nouvelles de tes soirées ciné',
};

// ---------------------------------------------------------------------------
//  Dates : heure de Paris, ou fuseau du téléphone (V8)
// ---------------------------------------------------------------------------
const PARIS = 'Europe/Paris';
const formats = new Map(); // fuseau → Intl.DateTimeFormat (coûteux à créer)
function formatOf(tz) {
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  return formats.get(tz);
}
const partsIn = (tz, at) => Object.fromEntries(formatOf(tz).formatToParts(at).map((p) => [p.type, p.value]));

/** Le fuseau du téléphone s'il est connu et valide, sinon Paris. */
function safeZone(tz) {
  if (typeof tz !== 'string' || !tz) return PARIS;
  try { formatOf(tz); return tz; } catch { return PARIS; }
}

/** { date: 'AAAA-MM-JJ', hour: 0-23, weekday: 0 (dimanche) - 6 } dans un fuseau. */
function zonedNow(now = new Date(), tz = PARIS) {
  const p = partsIn(tz, now);
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: Number(p.hour), weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
}
const parisNow = (now = new Date()) => zonedNow(now, PARIS);
/** L'instant où il est `hour` h 00 dans le fuseau `tz` le jour `dateKey` (heure d'été comprise). */
function zonedTime(dateKey, hour = 0, tz = PARIS) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hour);
  const offset = (at) => { const p = partsIn(tz, new Date(at)); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000; };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t);
}
const parisTime = (dateKey, hour = 0) => zonedTime(dateKey, hour, PARIS);
const addDays = (key, days) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); };
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const ofMonth = (key) => { const name = MONTHS[Number(key.slice(5, 7)) - 1]; return /^[aeiouyéèâàô]/i.test(name) ? `d’${name}` : `de ${name}`; };
const epLabel = (e) => `S${String(e.season).padStart(2, '0')}E${String(e.number).padStart(2, '0')}`;
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const inList = (ids) => `in.(${ids.map((id) => encodeURIComponent(id)).join(',')})`;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/** Les heures calmes s'appliquent-elles à cette heure ? (début = fin : pas d'heures calmes) */
function inQuietHours(hour, start, end) {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** Réglage d'un type (valeurs par défaut comprises), comme public.notif_pref() dans la base. */
function typePref(prefs, kind) {
  const own = prefs?.types?.[kind];
  return { ...DEFAULT_TYPE, ...(own && typeof own === 'object' ? own : {}) };
}

/**
 * Dernier créneau d'envoi passé, à l'instant `at`, pour une fréquence :
 * « day » → aujourd'hui à digestHour (ou hier si l'heure n'est pas encore passée) ;
 * « week » → le dernier dimanche à digestHour.
 */
function lastSlot(freq, at, digestHour, tz) {
  const { date, hour, weekday } = zonedNow(at, tz);
  if (freq === 'week') {
    let sunday = addDays(date, -weekday);
    if (weekday === 0 && hour < digestHour) sunday = addDays(sunday, -7);
    return zonedTime(sunday, digestHour, tz);
  }
  return zonedTime(hour >= digestHour ? date : addDays(date, -1), digestHour, tz);
}
/** « immediate », « daily » ou « weekly » */
const freqOf = (pref) => (pref.freq === 'daily' || pref.freq === 'weekly' ? pref.freq : 'immediate');
/** Une notification est-elle prête à partir à l'instant `at` ? */
function isDue(n, pref, at, digestHour, tz = PARIS) {
  const freq = freqOf(pref);
  if (freq === 'immediate') return true;
  return new Date(n.created_at) < lastSlot(freq === 'weekly' ? 'week' : 'day', at, digestHour, tz);
}

/** Alerte copie ou site en panne : passe sans attendre l'heure entre deux (jamais la nuit). */
const isUrgent = (n) => n.kind === 'system' && /^(copie:|sante:[a-z_]+:rouge)/.test(String(n.ref || ''));

/** Durée de vie en heures (un type en « résumé » ou « hebdo » attend son créneau sans périmer). */
const lifeHours = (kind, pref = {}) => (RULES.expiryHours[kind] || 72) + ({ daily: 24, weekly: 168 }[freqOf(pref)] || 0);

/** Trop vieille pour son type ? (la série de jours : au plus tard le soir même) */
function isExpired(n, at, tz = PARIS, pref = {}) {
  const created = new Date(n.created_at);
  if (at - created > lifeHours(n.kind, pref) * 3600000) return true;
  return n.kind === 'streak' && zonedNow(created, tz).date !== zonedNow(at, tz).date;
}

/**
 * Ce qui part maintenant : la notification la plus importante (une seule raison),
 * ou le regroupement d'un type que la personne a mis en « résumé » ou « hebdo ».
 *   candidates : prêtes, non périmées, limite par type pas atteinte
 *   gapOk      : faux si un envoi date de moins d'une heure (seules les urgentes passent)
 */
function pickBatch(candidates, prefs, gapOk) {
  const rank = (n) => (isUrgent(n) ? -1 : RULES.priority.indexOf(n.kind) >= 0 ? RULES.priority.indexOf(n.kind) : 99);
  const list = candidates.filter((n) => gapOk || isUrgent(n))
    .sort((a, b) => rank(a) - rank(b) || String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);
  const first = list[0];
  if (!first) return [];
  if (freqOf(typePref(prefs, first.kind)) === 'immediate' || isUrgent(first)) return [first];
  return list.filter((n) => n.kind === first.kind && !isUrgent(n));
}

/** La phrase la moins récemment utilisée (jamais deux fois la même d'affilée). `used` : de la plus récente à la plus ancienne. */
function freshVariant(variants, used) {
  const age = (v) => { const i = used.indexOf(v.body); return i < 0 ? Infinity : i; };
  return variants.reduce((best, v) => (age(v) > age(best) ? v : best), variants[0]);
}

/** Un seul message pour une ou plusieurs notifications (« 5 nouveautés »). */
function compose(list) {
  if (list.length === 1) { const n = list[0]; return { title: n.title, body: n.body || '', url: n.url || '#/', tag: `n${n.id}` }; }
  const kinds = [...new Set(list.map((n) => n.kind))];
  const single = kinds.length === 1 ? kinds[0] : '';
  const urls = [...new Set(list.map((n) => n.url))];
  const shown = list.slice(0, 3).map((n) => n.title).join(' · ');
  return {
    title: single ? `${list.length} ${GROUP_LABEL[single]}` : `${list.length} nouveautés`,
    body: list.length > 3 ? `${shown} · et ${plural(list.length - 3, 'autre', 'autres')}` : shown,
    // types mélangés : le centre de notifications ; un seul type : son écran (ou l'adresse commune)
    url: !single ? '#/notifications' : (urls.length === 1 ? urls[0] : KIND_URL[single]),
    tag: `g${list[0].id}`,
  };
}

// ---------------------------------------------------------------------------
//  Qui appelle ?
// ---------------------------------------------------------------------------
async function identify(req, env) {
  if (env.CRON_SECRET && req.headers.get('x-cron-secret') === env.CRON_SECRET) return { role: 'cron' };
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const user = await r.json();
  return user?.id ? { role: 'user', id: user.id } : null;
}

// ---------------------------------------------------------------------------
//  1. Recherche des événements
// ---------------------------------------------------------------------------
/**
 * Séries surveillées (V7 mission 5 : corrige « aucune notification en vrai »).
 * Avant, seule une série dont au moins un ÉPISODE était noté était suivie : une
 * série notée en entier ou par saison, ou rangée dans « À voir », ne donnait
 * jamais rien (3 séries surveillées sur 16 chez le propriétaire). Maintenant :
 *   - épisodes notés : chaque nouvel épisode pas encore vu ;
 *   - série ou saisons notées sans détail d'épisode : les nouveaux épisodes
 *     d'une saison qui n'a pas été notée ;
 *   - série dans « À voir » (pas encore commencée) : seulement le début d'une
 *     nouvelle saison (épisode 1), pour ne pas déranger à chaque épisode ;
 *   - série abandonnée : jamais.
 * Fonction pure : `episodes` vient de TVMaze, `follow` de followInfo().
 */
function freshEpisodes(episodes, follow, today, known = new Set(), showId = '') {
  return (episodes || []).filter((e) => {
    if (!e.airdate || e.airdate > today || e.airdate < addDays(today, -GRACE_DAYS) || e.number == null) return false;
    if (known.has(`${showId}:${epLabel(e)}`)) return false; // déjà annoncé
    const as = e.as || [e]; // ses numéros dans les notes de la personne (voir inNumbering)
    if (as.length && as.every((a) => follow.episodes.has(`${a.season}:${a.number}`))) return false; // déjà vu
    if (follow.mode === 'watchlist') return (as.length ? as : [e]).some((a) => a.number === 1);
    if (follow.mode === 'seasons') return !as.length || !as.every((a) => follow.seasons.has(a.season));
    return true; // épisodes notés, ou série notée en entier : tout nouvel épisode est une nouveauté
  });
}

/**
 * Ajoute à chaque épisode `as` : ses numéros dans la numérotation choisie sur le site (« alt:17 »,
 * voir js/numbering.js), ou [] si cette liste ne le contient pas encore. `alt` vient de TVMaze.
 */
function inNumbering(episodes, alt) {
  const as = new Map(); // identifiant TVMaze de l'épisode → [{ season, number }]
  for (const row of alt || []) {
    if (row.season == null || row.number == null) continue;
    for (const e of row._embedded?.episodes || []) as.set(e.id, [...(as.get(e.id) || []), { season: row.season, number: row.number }]);
  }
  return (episodes || []).map((e) => ({ ...e, as: as.get(e.id) || [] }));
}

/** Comment l'utilisateur suit une série, d'après ses notes et sa liste « À voir ». null = pas suivie. */
function followInfo(rows, inWatchlist) {
  const episodes = new Set();
  const seasons = new Set();
  let whole = false;
  for (const r of rows || []) {
    if (r.episode != null) episodes.add(`${r.season}:${r.episode}`);
    else if (r.season != null) seasons.add(r.season);
    else whole = true;
  }
  if (episodes.size) return { mode: 'episodes', episodes, seasons };
  if (seasons.size && !whole) return { mode: 'seasons', episodes, seasons };
  if (whole) return { mode: 'whole', episodes, seasons };
  return inWatchlist ? { mode: 'watchlist', episodes, seasons } : null;
}

/**
 * Les séries à vérifier aujourd'hui : toutes, ou au-delà de MAX_SERIES une part différente chaque jour
 * (un épisode reste annonçable GRACE_DAYS jours : rien n'est manqué jusqu'à 3 parts).
 */
function seriesOfDay(followed, today) {
  const parts = Math.ceil(followed.length / MAX_SERIES) || 1;
  const part = daysBetween('2026-01-01', today) % parts;
  return followed.slice(part * MAX_SERIES, (part + 1) * MAX_SERIES);
}

/** Nouveaux épisodes des séries suivies : une notification par série (ref = les épisodes annoncés). */
async function newEpisodes(base, uid, today, cache) {
  let series;
  try { series = await base.selectAll(`items?select=id,title,source_id,numbering&user_id=eq.${uid}&type=eq.serie&source=eq.tvmaze&status=is.null`); } catch { // colonne « status » ou « numbering » absente (migration pas collée)
    series = await base.selectAll(`items?select=id,title,source_id&user_id=eq.${uid}&type=eq.serie&source=eq.tvmaze`);
  }
  if (!series.length) return [];
  const rowsOf = new Map();
  const wanted = new Set();
  for (const part of chunk(series.map((s) => s.id), 100)) {
    for (const r of await base.selectAll(`ratings?select=item_id,season,episode&user_id=eq.${uid}&item_id=${inList(part)}`)) {
      if (!rowsOf.has(r.item_id)) rowsOf.set(r.item_id, []);
      rowsOf.get(r.item_id).push(r);
    }
    for (const w of await base.select(`watchlist?select=item_id&user_id=eq.${uid}&item_id=${inList(part)}`)) wanted.add(w.item_id);
  }
  // épisodes déjà annoncés (ref « tvmaze:<id>:S01E02,S01E03 », aussi le format de la V4)
  const known = new Set();
  for (const n of await base.selectAll(`notifications?select=ref&user_id=eq.${uid}&kind=eq.series&ref=like.tvmaze:*`)) {
    const [, id, labels = ''] = n.ref.split(':');
    for (const label of labels.split(',')) known.add(`${id}:${label}`);
  }
  const read = async (path) => {
    if (!cache.has(path)) {
      let list = []; // TVMaze en panne : on réessaiera demain (ou au prochain passage)
      try {
        const r = await fetch(`https://api.tvmaze.com/${path}`, { headers: { 'User-Agent': 'MaCinetheque-notifications/1.0' } });
        if (r.ok) list = await r.json();
      } catch { /* même chose */ }
      cache.set(path, list);
    }
    return cache.get(path);
  };
  const out = [];
  const followed = series.map((s) => [s, followInfo(rowsOf.get(s.id), wanted.has(s.id))]).filter(([, f]) => f);
  for (const [show, follow] of seriesOfDay(followed, today)) {
    let episodes = await read(`shows/${encodeURIComponent(show.source_id)}/episodes`);
    const [, list] = /^alt:(\d+)$/.exec(show.numbering || '') || []; // pas la numérotation d'origine
    // inutile de lire la deuxième liste si rien n'est sorti ces derniers jours
    if (list && episodes.some((e) => e.airdate && e.airdate <= today && e.airdate >= addDays(today, -GRACE_DAYS))) episodes = inNumbering(episodes, await read(`alternatelists/${list}/alternateepisodes?embed=episodes`));
    const fresh = freshEpisodes(episodes, follow, today, known, show.source_id);
    if (!fresh.length) continue;
    fresh.sort((a, b) => a.season - b.season || a.number - b.number);
    let ref = `tvmaze:${show.source_id}:`; // toujours les numéros d'origine : changer de numérotation ne fait rien réannoncer
    for (const e of fresh) { const next = `${ref}${ref.endsWith(':') ? '' : ','}${epLabel(e)}`; if (next.length > 300) break; ref = next; }
    const numbers = fresh.flatMap((e) => e.as || [e]); // les numéros que la personne voit sur le site
    const labels = fresh.every((e) => !e.as || e.as.length) ? [...new Set(numbers.map(epLabel))] : []; // un numéro inconnu : aucun n'est écrit
    const newSeason = numbers.some((e) => e.number === 1);
    const many = (labels.length || fresh.length) > 1;
    const name = fresh[0].name ? `« ${fresh[0].name} »` : '';
    out.push({
      kind: 'series', ref,
      title: newSeason ? `Nouvelle saison · ${show.title}` : `${many ? 'Nouveaux épisodes' : 'Nouvel épisode'} · ${show.title}`,
      body: many ? `${labels.join(', ') || `${fresh.length} épisodes`} sont sortis.` : `${[labels[0], name].filter(Boolean).join(' ') || 'Un épisode'} est sorti le ${fresh[0].airdate.split('-').reverse().join('/')}.`,
      url: `#/oeuvre/tvmaze/${show.source_id}`,
    });
  }
  return out;
}

/** Date de sortie précise (jour) d'une liste de films Wikidata : Map(Qid → AAAA-MM-JJ), la France d'abord. */
async function releaseDates(qids) {
  const dates = new Map();
  for (const part of chunk(qids, 40)) {
    const query = `SELECT ?f ?d ?c WHERE { VALUES ?f { ${part.map((q) => `wd:${q}`).join(' ')} } ?f p:P577 ?s. ?s psv:P577 ?v. ?v wikibase:timeValue ?d; wikibase:timePrecision ?p. FILTER(?p >= 11) OPTIONAL { ?s pq:P291 ?c } }`;
    const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'MaCinetheque-notifications/1.0' } });
    if (!r.ok) throw new Error(`Wikidata : HTTP ${r.status}`);
    const rows = (await r.json()).results.bindings;
    const best = new Map(); // Qid → { france, any }
    for (const b of rows) {
      const qid = b.f.value.split('/').pop();
      const day = b.d.value.slice(0, 10);
      const entry = best.get(qid) || { france: null, any: null };
      if (b.c?.value.endsWith('/Q142') && (!entry.france || day < entry.france)) entry.france = day;
      if (!entry.any || day < entry.any) entry.any = day;
      best.set(qid, entry);
    }
    for (const [qid, e] of best) dates.set(qid, e.france || e.any);
  }
  return dates;
}

/** Jour de sortie en salle en France d'après TMDB (« release_dates », types 2 et 3 : cinéma), ou null. Fonction pure. */
function frenchCinemaDay(data) {
  const fr = (data?.results || []).find((r) => r.iso_3166_1 === 'FR')?.release_dates || [];
  const days = (type) => fr.filter((d) => d.type === type).map((d) => String(d.release_date || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return days(3)[0] || days(2)[0] || null; // 3 = sortie nationale, 2 = sortie limitée (à défaut)
}

/** Clé TMDB : secret TMDB_API_KEY, sinon celle (publique) de js/config.js du site. '' = pas de clé. */
let tmdbKey = null;
async function getTmdbKey(env) {
  if (env.TMDB_API_KEY) return env.TMDB_API_KEY;
  if (tmdbKey) return tmdbKey;
  const site = env.SITE_URL || 'https://paulinmontane.github.io/macinetheque/';
  const r = await fetch(new URL('js/config.js', site)).catch(() => null);
  tmdbKey = (r?.ok ? (await r.text()).match(/TMDB_API_KEY\s*=\s*'([0-9a-f]{32})'/)?.[1] : null) || null;
  return tmdbKey || '';
}

/**
 * Dates de sortie en France : Map(id de l'œuvre → AAAA-MM-JJ). TMDB d'abord (la vraie date des salles
 * françaises) ; un film que TMDB ne connaît pas (ou sans clé) : Wikidata, comme avant.
 */
async function cinemaDates(base, uid, films, env, cache) {
  const dates = new Map();
  const known = new Map(); // œuvre → identifiant TMDB déjà enregistré par le site (ou 'aucune' : pas de sortie en salle en France)
  const key = await getTmdbKey(env);
  if (key) {
    try { for (const part of chunk(films.map((f) => f.id), 100)) for (const row of await base.select(`item_tmdb?select=item_id,tmdb_id&user_id=eq.${uid}&item_id=${inList(part)}`)) if (row.tmdb_id) known.set(row.item_id, row.tmdb_id); } catch { /* table absente */ }
    const get = async (path) => {
      const r = await fetch(`https://api.themoviedb.org/3${path}${path.includes('?') ? '&' : '?'}api_key=${key}`);
      if (!r.ok) throw new Error(`TMDB : HTTP ${r.status}`);
      return r.json();
    };
    for (const film of films) {
      const id = known.has(film.id) ? `tmdb:${known.get(film.id)}` : `${film.source}:${film.source_id}`; // (le même film peut avoir deux identifiants TMDB selon les comptes)
      if (!cache.has(id)) {
        try {
          const qid = film.source === 'wikidata' ? film.source_id : film.wikidata_id;
          const tmdb = known.get(film.id) || (qid ? (await get(`/find/${encodeURIComponent(qid)}?external_source=wikidata_id`)).movie_results?.[0]?.id : null);
          cache.set(id, tmdb ? frenchCinemaDay(await get(`/movie/${tmdb}/release_dates`)) || 'aucune' : null); // 'aucune' : TMDB le connaît, sans sortie en salle en France
        } catch { continue; } // TMDB muet pour ce film : Wikidata, et nouvel essai demain
      }
      if (cache.get(id) === 'aucune') known.set(film.id, 'aucune');
      else if (cache.get(id)) dates.set(film.id, cache.get(id));
    }
  }
  const rest = films.filter((f) => !dates.has(f.id) && known.get(f.id) !== 'aucune' && f.source === 'wikidata');
  if (rest.length) {
    try {
      const found = await releaseDates(rest.map((f) => f.source_id));
      for (const f of rest) if (found.has(f.source_id)) dates.set(f.id, found.get(f.source_id));
    } catch (error) { if (!dates.size) throw error; }
  }
  return dates;
}

/** « depuis mars », « depuis mars 2025 », ou '' (ajouté ce mois-ci). */
function sinceMonth(addedAt, today) {
  const added = String(addedAt || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(added) || added >= today.slice(0, 7)) return '';
  return ` depuis ${MONTHS[Number(added.slice(5)) - 1]}${added.slice(0, 4) === today.slice(0, 4) ? '' : ` ${added.slice(0, 4)}`}`;
}

/** Films de la liste « à voir » qui sortent au cinéma aujourd'hui (ou il y a 2 jours au plus). */
async function cinemaReleases(base, uid, today, env, cache) {
  const wl = await base.selectAll(`watchlist?select=item_id,added_at&user_id=eq.${uid}`, 'item_id');
  if (!wl.length) return [];
  const year = Number(today.slice(0, 4));
  const films = [];
  for (const part of chunk(wl.map((w) => w.item_id), 100)) {
    films.push(...await base.select(`items?select=id,title,source,source_id,wikidata_id,year&user_id=eq.${uid}&type=eq.film&id=${inList(part)}`));
  }
  const recent = films.filter((f) => !f.year || f.year >= year - 1); // inutile d'interroger les vieux films
  if (!recent.length) return [];
  const added = new Map(wl.map((w) => [w.item_id, w.added_at]));
  const dates = await cinemaDates(base, uid, recent, env, cache);
  const out = [];
  for (const film of recent) {
    const day = dates.get(film.id);
    if (!day || day > today || day < addDays(today, -GRACE_DAYS)) continue;
    out.push({
      kind: 'releases', ref: `film:${film.source_id}`,
      title: day === today ? `${film.title} sort aujourd’hui` : `${film.title} est au cinéma`,
      body: `Il est dans ta liste « À voir »${sinceMonth(added.get(film.id), today)}.`,
      url: `#/oeuvre/${film.source}/${encodeURIComponent(film.source_id)}`,
    });
  }
  return out;
}

/** Récap du mois dernier (les 3 premiers jours du mois), de l'année en cours (début décembre) ou passée (début janvier). */
async function recapsReady(base, uid, today) {
  const [y, m, d] = today.split('-').map(Number);
  if (d > 3) return [];
  const hasViewings = async (from, to) => (await base.select(`ratings?select=id&user_id=eq.${uid}&watched_on=gte.${from}&watched_on=lt.${to}&limit=1`)).length > 0;
  // `since` : ouvert avant cet instant, il redevient nouveau (comme isSeen() dans js/recap/service.js)
  const unseen = async (kind, period, since = null) => !(await base.select(`recaps?select=seen_at&user_id=eq.${uid}&kind=eq.${kind}&period=eq.${period}`))
    .some((r) => r.seen_at && (!since || Date.parse(r.seen_at) >= Date.parse(since)));
  const out = [];
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const monthEnd = `${y}-${String(m).padStart(2, '0')}-01`;
  if (await hasViewings(`${prevMonth}-01`, monthEnd) && await unseen('month', prevMonth)) {
    out.push({ kind: 'recaps', ref: `month:${prevMonth}`, title: 'Ton récap est prêt', body: `Ton mois ${ofMonth(prevMonth)} en images : touche pour le voir.`, url: `#/recaps?ouvrir=month:${prevMonth}` });
  }
  // « Ton année ciné » est une option, désactivée au départ (comme yearRecapOn() du site)
  const yearOn = (m === 12 || m === 1) && (await base.select(`user_settings?select=prefs&user_id=eq.${uid}`))[0]?.prefs?.year_recap === true;
  if (yearOn && m === 12 && await hasViewings(`${y}-01-01`, `${y + 1}-01-01`) && await unseen('year', String(y))) {
    out.push({ kind: 'recaps', ref: `year:${y}:en-cours`, title: `Ton récap ${y} est prêt`, body: 'Ton année cinéma (version en cours) est disponible.', url: `#/recaps?ouvrir=year:${y}` });
  }
  if (yearOn && m === 1 && await hasViewings(`${y - 1}-01-01`, `${y}-01-01`) && await unseen('year', String(y - 1), `${y}-01-01T00:00:00+01:00`)) { // la version « en cours » ouverte en décembre ne compte pas
    out.push({ kind: 'recaps', ref: `year:${y - 1}`, title: `Ton récap ${y - 1} est prêt`, body: 'Ton année cinéma est terminée : découvre-la.', url: `#/recaps?ouvrir=year:${y - 1}` });
  }
  return out;
}

/** Fin de période d'un objectif : dernier jour du mois ou de l'année. */
function periodEnd(period, today) {
  if (period === 'year') return `${today.slice(0, 4)}-12-31`;
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
const GOAL_UNITS = { films: ['film', 'films'], series: ['série terminée', 'séries terminées'], episodes: ['épisode', 'épisodes'], genre: ['œuvre', 'œuvres'] };

/** « 45 min », « 8 h », « 8 h 20 » : un objectif de temps est enregistré en minutes. */
const inHours = (minutes) => { const n = Math.round(minutes); const rest = n % 60; return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`; };

/**
 * Objectifs mensuels / annuels presque atteints (au moins la moitié faite)
 * à 3 jours ou moins de la fin de la période, d'après goals.progress
 * (instantané { period, done, target, streak, ends } écrit par le site).
 */
async function goalsNearlyDone(base, uid, today) {
  const goals = await base.select(`goals?select=id,kind,genre,period,target,title,progress&user_id=eq.${uid}&archived_at=is.null&period=in.(month,year)`);
  const out = [];
  for (const g of goals) {
    const p = g.progress;
    if (!p || typeof p !== 'object' || !Number.isFinite(Number(p.done))) continue;
    const current = g.period === 'year' ? today.slice(0, 4) : today.slice(0, 7);
    if (p.period && String(p.period) !== current) continue; // instantané d'une période passée
    const ends = /^\d{4}-\d{2}-\d{2}/.test(String(p.ends || '')) ? String(p.ends).slice(0, 10) : periodEnd(g.period, today);
    const left = daysBetween(today, ends);
    const target = Number(p.target) || g.target;
    const done = Number(p.done);
    if (left < 0 || left > 3 || done >= target || done < target / 2) continue;
    const [one, many] = GOAL_UNITS[g.kind] || ['œuvre', 'œuvres'];
    const missing = target - done;
    const time = g.kind === 'minutes';
    const what = g.title || `ton objectif ${g.period === 'year' ? 'de l’année' : 'du mois'}`;
    out.push({
      kind: 'goals', ref: `presque:${g.id}:${current}`,
      title: 'Objectif presque atteint',
      body: `${left === 0 ? 'Dernier jour' : `Plus que ${plural(left, 'jour', 'jours')}`} : encore ${time ? inHours(missing) : `${missing} ${missing > 1 ? many : one}`}${g.kind === 'genre' && g.genre ? ` (${g.genre})` : ''} pour « ${what} » (${time ? `${inHours(done)} sur ${inHours(target)}` : `${done}/${target}`}).`,
      url: '#/objectifs',
    });
  }
  return out;
}

/** Cherche les événements d'un utilisateur et les range dans notifications (sans doublon). */
async function scanUser(base, uid, prefs, { today, cache, env, summary }) {
  const sources = [
    ['series', () => newEpisodes(base, uid, today, cache)],
    ['releases', () => cinemaReleases(base, uid, today, env, cache)],
    ['recaps', () => recapsReady(base, uid, today)],
    ['goals', () => goalsNearlyDone(base, uid, today)],
  ];
  for (const [kind, load] of sources) {
    if (!typePref(prefs, kind).on) continue; // type coupé : inutile de chercher
    try {
      for (const n of await load()) {
        if (await base.rpc('notify', { uid, kind: n.kind, ref: n.ref, title: n.title, body: n.body, url: n.url })) summary.created += 1;
      }
    } catch (error) { summary.errors.push(`${kind} : ${error.message}`); }
  }
}

// ---------------------------------------------------------------------------
//  2. Livraison
// ---------------------------------------------------------------------------
/** Envoie un message à tous les appareils d'un utilisateur ; renvoie le nombre d'appareils atteints. */
async function pushTo(base, subs, message, vapid, summary, { kind = 'test', ttl = 86400 } = {}) {
  const payload = JSON.stringify(message);
  let delivered = 0;
  for (const sub of subs) {
    if (sub.gone) continue;
    try {
      const result = await sendPush({ subscription: sub, payload, vapid, ttl, urgency: 'high' });
      console.log(`notification envoyée (${kind}) : ${result.status}`); // journal de la fonction : de quoi comprendre un envoi qui n'arrive pas
      if (result.ok) delivered += 1;
      else if (result.gone) { sub.gone = true; summary.removed += 1; await base.remove(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`).catch(() => {}); } else summary.errors.push(`push : HTTP ${result.status}`);
    } catch (error) { summary.errors.push(`push : ${error.message}`); }
  }
  return delivered;
}

/** Une raison d'envoyer n'a plus lieu d'être : la personne a regardé quelque chose, elle est revenue, ou l'objectif est atteint. */
async function stillNeeded(base, uid, n, { today }) {
  if (n.kind === 'streak') return !(await base.select(`ratings?select=id&user_id=eq.${uid}&watched_on=eq.${today}&limit=1`)).length;
  if (n.kind === 'comeback') {
    const last = String(n.ref || '').split(':')[1]; // « retour:<dernière visite>:<jours> »
    return !/^\d{4}-\d{2}-\d{2}$/.test(last) || !(await base.select(`daily_visits?select=day&user_id=eq.${uid}&day=gt.${last}&limit=1`)).length;
  }
  if (n.kind === 'goals') {
    const [, id, period] = /^presque:([0-9a-f-]{36}):(\d{4}(?:-\d{2})?)$/.exec(String(n.ref || '')) || []; // « presque:<objectif>:<période> »
    if (!id) return true; // « Objectif atteint », défis
    const [g] = await base.select(`goals?select=target,progress&user_id=eq.${uid}&id=eq.${id}&archived_at=is.null`);
    if (!g || !today.startsWith(period)) return false; // objectif retiré, ou période finie
    return !(String(g.progress?.period) === period && Number(g.progress.done) >= (Number(g.progress.target) || g.target));
  }
  return true;
}

/** Envois récents (25 h) : la colonne « kind » n'existe qu'après la migration V8. */
async function recentPushes(base, uid, now) {
  const since = encodeURIComponent(new Date(now.getTime() - 25 * 3600000).toISOString());
  const until = encodeURIComponent(now.toISOString());
  const path = (cols) => `push_log?select=${cols}&user_id=eq.${uid}&sent_at=gte.${since}&sent_at=lte.${until}`;
  try { return await base.select(path('id,sent_at,kind')); } catch { return base.select(path('id,sent_at')); }
}

async function deliver(base, vapid, uid, prefs, subs, { now, summary }) {
  if (prefs.all_off) { summary.allOff += 1; return; }
  const tz = safeZone(subs.find((sub) => sub.tz)?.tz); // le plus récent des appareils qui a dit son fuseau
  const { date: today, hour } = zonedNow(now, tz);
  if (inQuietHours(hour, prefs.quiet_start, prefs.quiet_end)) { summary.quiet += 1; return; }
  const logs = await recentPushes(base, uid, now);
  const midnight = zonedTime(today, 0, tz);
  const sentToday = logs.filter((l) => new Date(l.sent_at) >= midnight);
  if (sentToday.length >= RULES.perDay) { summary.limited += 1; return; }
  const gapOk = !logs.some((l) => now - new Date(l.sent_at) < RULES.gapMinutes * 60000);
  const perKind = {};
  for (const l of sentToday) if (l.kind) perKind[l.kind] = (perKind[l.kind] || 0) + 1;

  const oldest = Math.max(...Object.values(RULES.expiryHours)) + 168; // + l'attente d'un résumé hebdomadaire
  const cutoff = new Date(now.getTime() - oldest * 3600000).toISOString();
  const pending = await base.select(`notifications?select=id,kind,ref,title,body,url,created_at&user_id=eq.${uid}&pushed_at=is.null&read_at=is.null&created_at=gte.${encodeURIComponent(cutoff)}&order=created_at.asc&limit=200`);
  let candidates = pending.filter((n) => {
    const p = typePref(prefs, n.kind);
    // canal « app » (seulement dans le centre), types coupés, périmées, type déjà au maximum : pas maintenant
    return p.on !== false && p.channel !== 'app' && !isExpired(n, now, tz, p)
      && (perKind[n.kind] || 0) < (RULES.kindPerDay[n.kind] || RULES.perDay)
      && isDue(n, p, now, prefs.digest_hour, tz);
  });
  let batch = pickBatch(candidates, prefs, gapOk);
  // série, rappel ou objectif devenus inutiles : on les retire (lus), puis on rechoisit
  while (batch.length) {
    const drop = new Set();
    for (const n of batch) if (!(await stillNeeded(base, uid, n, { today }))) drop.add(n.id);
    if (!drop.size) break;
    await base.update(`notifications?id=${inList([...drop])}`, { read_at: now.toISOString() }).catch(() => {});
    candidates = candidates.filter((n) => !drop.has(n.id));
    batch = pickBatch(candidates, prefs, gapOk);
  }
  if (!batch.length) { if (candidates.length) summary.waiting += 1; return; }

  // on réserve d'abord (pushed_at) : deux passages en même temps n'enverront pas deux fois la même chose
  const claimed = await base.update(`notifications?id=${inList(batch.map((n) => n.id))}&pushed_at=is.null&read_at=is.null`, { pushed_at: now.toISOString() });
  if (!claimed.length) return;
  claimed.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);
  const message = compose(claimed);
  const kind = claimed[0].kind;
  const left = Math.round((lifeHours(kind, typePref(prefs, kind)) * 3600000 - (now - new Date(claimed[0].created_at))) / 1000);
  const delivered = await pushTo(base, subs, message, vapid, summary, { kind, ttl: Math.min(172800, Math.max(60, left || 86400)) });
  if (!delivered) { // rien reçu : on rend les notifications au prochain passage
    await base.update(`notifications?id=${inList(claimed.map((n) => n.id))}`, { pushed_at: null }).catch(() => {});
    return;
  }
  const line = { user_id: uid, sent_at: now.toISOString(), title: message.title, items: claimed.length };
  try { await base.insert('push_log', [{ ...line, kind }]); } catch { await base.insert('push_log', [line]); } // sans la migration V8 : pas de colonne « kind »
  summary.sent += 1;
  summary.items += claimed.length;
}

// ---------------------------------------------------------------------------
//  1 bis. Le soir : série de jours qui va s'éteindre, rappels de retour
// ---------------------------------------------------------------------------
/** Nombre de jours d'affilée avec un visionnage, jusqu'à la veille de `today` (0 si déjà un aujourd'hui). */
function streakBefore(days, today) {
  const set = new Set(days);
  if (set.has(today)) return 0;
  let n = 0;
  for (let day = addDays(today, -1); set.has(day); day = addDays(day, -1)) n += 1;
  return n;
}

const STREAK_TEXTS = (n) => [
  { title: 'Ta série s’éteint ce soir', body: `${n} jours d’affilée avec un film ou un épisode : un de plus avant minuit et ça continue.` },
  { title: `${n} jours d’affilée`, body: 'Ne casse pas ta série maintenant : un épisode ce soir suffit.' },
  { title: 'Encore quelques heures', body: `Ta série de ${n} jours tient à un visionnage d’ici minuit.` },
  { title: `Ta série de ${n} jours`, body: 'Elle s’arrête à minuit si tu ne notes rien aujourd’hui.' },
];
/** `n` : nombre d'œuvres dans « À voir ». Un texte par jour d'absence, de plus en plus insistant. */
const COMEBACK_TEXTS = (days, n) => {
  const list = n > 0 ? `${plural(n, 'œuvre t’attend', 'œuvres t’attendent')} dans « À voir ».` : 'Un tour dans « Pour toi » pour trouver quoi regarder ?';
  if (days === 1) return [
    { title: 'Envie d’un film ce soir ?', body: list },
    { title: 'Ce soir, on regarde quoi ?', body: n > 0 ? 'Ta liste « À voir » a des idées pour toi.' : 'Pour toi a des idées, si tu veux.' },
    { title: 'La séance est ouverte', body: n > 0 ? 'Choisis dans ta liste « À voir » : le plus dur est de commencer.' : 'Note le dernier film vu, les idées suivront.' },
  ];
  if (days === 2) return [
    { title: 'Ta cinémathèque t’attend', body: list },
    { title: 'Deux soirs sans rien', body: 'Tu as vu quelque chose ? Note-le avant d’oublier.' },
    { title: 'Et le dernier film ?', body: 'Ta note manque encore à MaCinéthèque.' },
  ];
  return [
    { title: 'Ça fait trois jours', body: list },
    { title: 'On reprend ?', body: 'Ta liste, tes notes et tes amis sont toujours là.' },
    { title: 'Dernier rappel', body: 'On ne t’embêtera plus : reviens quand tu veux.' },
  ];
};

/** Les rappels du soir d'un utilisateur (jamais à quelqu'un qui n'est pas abonné : voir l'appelant). */
async function eveningUser(base, uid, prefs, { today, summary }) {
  const make = async (kind, ref, variants, url) => {
    const used = (await base.select(`notifications?select=body&user_id=eq.${uid}&kind=eq.${kind}&order=created_at.desc&limit=8`)).map((r) => r.body);
    const text = freshVariant(variants, used);
    if (await base.rpc('notify', { uid, kind, ref, title: text.title, body: text.body, url })) summary.created += 1;
  };
  if (typePref(prefs, 'streak').on !== false) {
    const rows = await base.selectAll(`ratings?select=watched_on&user_id=eq.${uid}&watched_on=gte.${addDays(today, -120)}&watched_on=lte.${today}`);
    const n = streakBefore(rows.map((r) => r.watched_on), today);
    if (n >= RULES.streakMinDays) await make('streak', `serie:${today}`, STREAK_TEXTS(n), KIND_URL.streak);
  }
  if (typePref(prefs, 'comeback').on !== false) {
    const [visit] = await base.select(`daily_visits?select=day&user_id=eq.${uid}&order=day.desc&limit=1`);
    const away = visit ? daysBetween(visit.day, today) : 0;
    if (RULES.comebackDays.includes(away)) {
      const wanted = (await base.select(`watchlist?select=item_id&user_id=eq.${uid}&limit=500`)).length;
      await make('comeback', `retour:${visit.day}:${away}`, COMEBACK_TEXTS(away, wanted), wanted ? '#/a-voir' : '#/pour-toi');
    }
  }
}

/** Une fois par soir et par personne (l'état est gardé dans app_secrets : NOTIF_SOIR). */
async function eveningScan(base, subsOf, prefsOf, { now, summary }) {
  let done = {};
  try { done = JSON.parse((await base.select('app_secrets?select=value&name=eq.NOTIF_SOIR'))[0]?.value || '{}') || {}; } catch { done = {}; }
  const fresh = {}; // on ne garde que les comptes encore abonnés
  for (const [uid, subs] of subsOf) {
    const prefs = prefsOf(uid);
    const tz = safeZone(subs.find((sub) => sub.tz)?.tz);
    const { date: today, hour } = zonedNow(now, tz);
    fresh[uid] = done[uid] || '';
    if (prefs.all_off || hour < RULES.eveningHour || inQuietHours(hour, prefs.quiet_start, prefs.quiet_end) || done[uid] === today) continue;
    try { await eveningUser(base, uid, prefs, { today, summary }); fresh[uid] = today; } catch (error) { summary.errors.push(`soir ${uid.slice(0, 8)} : ${error.message}`); }
  }
  if (JSON.stringify(fresh) !== JSON.stringify(done)) await base.upsert('app_secrets', [{ name: 'NOTIF_SOIR', value: JSON.stringify(fresh) }]).catch(() => {});
}

// ---------------------------------------------------------------------------
//  Notification test (un type précis, envoyée tout de suite)
// ---------------------------------------------------------------------------
const TEST_MESSAGES = {
  series: { title: 'Nouvel épisode · Ta série', body: 'Notification test : S01E02 est sorti.', url: '#/prochainement' },
  releases: { title: 'Sortie au cinéma', body: 'Notification test : « Ton film » sort aujourd’hui.', url: '#/a-voir' },
  friends: { title: 'Nouvelle demande d’ami', body: 'Notification test : quelqu’un veut devenir ton ami.', url: '#/amis' },
  recaps: { title: 'Ton récap est prêt', body: 'Notification test : ton mois en images.', url: '#/recaps' },
  goals: { title: 'Objectif presque atteint', body: 'Notification test : plus que 3 jours pour ton objectif.', url: '#/objectifs' },
  system: { title: 'MaCinéthèque', body: 'Notification test : tout fonctionne !', url: '#/reglages' },
  platforms: { title: 'Ton film', body: 'Notification test : vient d’arriver sur ta plateforme. Il est dans ta liste « À voir ».', url: '#/a-voir' },
  streak: { title: 'Ta série s’éteint ce soir', body: 'Notification test : un épisode avant minuit et elle continue.', url: '#/ce-soir' },
  recos: { title: 'Un ami te recommande un film', body: 'Notification test : « Regarde la fin sans pause. »', url: '#/amis' },
  soiree: { title: 'Soirée ciné', body: 'Notification test : samedi 20 h 30, vote pour un des 3 films.', url: '#/ce-soir' },
  comeback: { title: 'Envie d’un film ce soir ?', body: 'Notification test : ta liste « À voir » t’attend.', url: '#/a-voir' },
};

async function sendTest(base, env, vapid, uid, kind, now) {
  const summary = { ok: true, mode: 'test', kind, sent: 0, inApp: false, removed: 0, noDevice: 0, errors: [] };
  const message = { ...TEST_MESSAGES[kind], tag: `test-${kind}` };
  let prefs = DEFAULT_PREFS;
  try { prefs = { ...DEFAULT_PREFS, ...((await base.select(`notification_prefs?select=*&user_id=eq.${uid}`))[0] || {}) }; } catch { /* migration pas collée : réglages par défaut */ }
  if (typePref(prefs, kind).channel === 'app') { // « Seulement dans l'appli » : le test arrive dans le centre de notifications
    try {
      summary.inApp = !!await base.rpc('notify', { uid, kind, ref: `test:${now.getTime()}`, title: message.title, body: message.body, url: message.url });
    } catch (error) { summary.errors.push(error.message); }
    return summary;
  }
  const subs = (await base.select(`push_subscriptions?select=endpoint,p256dh,auth&user_id=eq.${uid}`)).filter((sub) => pushHostAllowed(sub.endpoint, env.PUSH_EXTRA_HOSTS));
  if (!subs.length) { summary.noDevice = 1; return summary; }
  if (await pushTo(base, subs, message, vapid, summary)) summary.sent = 1; // ne compte pas dans la limite (pas de push_log)
  return summary;
}

// ---------------------------------------------------------------------------
//  Point d'entrée
// ---------------------------------------------------------------------------
/**
 * handler(req, env, { now, users }) — `now` (date simulée) et `users` (limiter
 * le passage à ces comptes) ne servent qu'aux tests.
 */
async function handler(req, env, { now = new Date(), users = null } = {}) {
  env = await withDbSecrets(env); // CRON_SECRET et clés VAPID peuvent être rangés dans la base
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST seulement' }, 405);
  const who = await identify(req, env);
  if (!who) return json({ error: 'non autorisé' }, 403);
  // pas encore de clés : la fonction les crée elle-même et les range dans la base (table protégée)
  if (!env.VAPID_PUBLIC_KEY && !env.VAPID_PRIVATE_KEY && env.SUPABASE_SERVICE_ROLE_KEY) {
    const keys = await generateVapidKeys();
    const saved = await fetch(`${env.SUPABASE_URL}/rest/v1/app_secrets`, { method: 'POST', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify([{ name: 'VAPID_PUBLIC_KEY', value: keys.publicKey }, { name: 'VAPID_PRIVATE_KEY', value: keys.privateKey }]) }).catch(() => null);
    if (saved?.ok) env = await withDbSecrets({ ...env, CRON_SECRET: env.CRON_SECRET });
  }
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return json({ error: 'VAPID non configuré : clés VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY manquantes dans les secrets de la fonction' }, 503);
  const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || env.SITE_URL || 'https://paulinmontane.github.io/macinetheque/' };
  const base = db(env);

  if (who.role === 'user') { // test : uniquement pour soi
    let body = {};
    try { body = await req.json(); } catch { body = {}; }
    if (!body?.test) return json({ error: 'seule la notification test est permise' }, 400);
    return json(await sendTest(base, env, vapid, who.id, KINDS.includes(body.kind) ? body.kind : 'system', now));
  }

  const { date: today, hour } = parisNow(now);
  const summary = { ok: true, mode: 'cron', scanned: 0, created: 0, users: 0, sent: 0, items: 0, quiet: 0, limited: 0, waiting: 0, allOff: 0, removed: 0, noDevice: 0, errors: [] };
  const only = Array.isArray(users) ? new Set(users) : null;
  let banned = new Set(); // comptes suspendus : ni recherche, ni envoi
  try { banned = new Set((await base.selectAll('account_bans?select=user_id', 'user_id')).map((r) => r.user_id)); } catch { /* table absente (migration pas collée) */ }
  const keep = (uid) => (!only || only.has(uid)) && !banned.has(uid);

  let prefRows;
  try { prefRows = await base.selectAll('notification_prefs?select=*', 'user_id'); } catch {
    return json({ ...summary, ok: false, error: 'Table notification_prefs absente : colle d’abord supabase/migration_v5_social.sql dans Supabase.' }, 503);
  }
  const prefsOf = new Map(prefRows.map((row) => [row.user_id, { ...DEFAULT_PREFS, ...row }]));
  const prefs = (uid) => prefsOf.get(uid) || DEFAULT_PREFS;
  const subsOf = new Map();
  let subRows; // le plus récent d'abord : son fuseau fait foi (la colonne « tz » arrive avec la migration V8)
  try { subRows = await base.selectAll('push_subscriptions?select=user_id,endpoint,p256dh,auth,tz', 'created_at.desc,endpoint'); } catch { subRows = await base.selectAll('push_subscriptions?select=user_id,endpoint,p256dh,auth', 'created_at.desc,endpoint'); }
  for (const sub of subRows) {
    if (!pushHostAllowed(sub.endpoint, env.PUSH_EXTRA_HOSTS) || !keep(sub.user_id)) continue; // seulement les vrais services de notification
    subsOf.set(sub.user_id, [...(subsOf.get(sub.user_id) || []), sub]);
  }

  // 1. recherche quotidienne (à partir de 7 h) : qui a déjà été vu aujourd'hui est noté dans app_secrets (NOTIF_SCAN)
  if (hour >= SCAN_HOUR) {
    let scan = { day: today, done: [] };
    try {
      const saved = JSON.parse((await base.select('app_secrets?select=value&name=eq.NOTIF_SCAN'))[0]?.value || 'null');
      if (saved?.day === today && Array.isArray(saved.done)) scan = saved;
    } catch { /* état illisible : on recommence la journée (sans risque, notify() évite les doublons) */ }
    const done = new Set(scan.done);
    const todo = [...new Set([...prefsOf.keys(), ...subsOf.keys()])].filter((uid) => keep(uid) && !done.has(uid));
    const cache = new Map(); // épisodes TVMaze déjà lus pendant ce passage
    for (const uid of todo) {
      try { await scanUser(base, uid, prefs(uid), { today, cache, env, summary }); } catch (error) { summary.errors.push(`${uid.slice(0, 8)} : ${error.message}`); }
      done.add(uid);
      summary.scanned += 1;
      await base.upsert('app_secrets', [{ name: 'NOTIF_SCAN', value: JSON.stringify({ day: today, done: [...done] }) }]).catch(() => {});
    }
  }

  // 1 bis. série de jours et rappels de retour, en soirée
  await eveningScan(base, subsOf, prefs, { now, summary });

  // 1 ter. soirées ciné dont le vote est fini : le gagnant est annoncé (la fonction arrive avec migration_v8_potes.sql)
  await base.rpc('nights_finish_due', {}).catch(() => {});

  // 2. livraison : seulement ceux qui ont un téléphone (ou un ordinateur) abonné
  for (const [uid, subs] of subsOf) {
    summary.users += 1;
    try { await deliver(base, vapid, uid, prefs(uid), subs, { now, summary }); } catch (error) { summary.errors.push(`${uid.slice(0, 8)} : ${error.message}`); }
  }
  summary.noDevice = [...prefsOf.keys()].filter((uid) => keep(uid) && !subsOf.has(uid)).length;
  console.log(`passage : ${summary.created} créées, ${summary.sent} envoyées, ${summary.removed} appareils retirés, ${summary.errors.length} erreurs`);
  return json(summary);
}


Deno.serve((req) => handler(req, Deno.env.toObject()));