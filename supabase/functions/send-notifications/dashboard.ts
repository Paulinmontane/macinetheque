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
    async insert(table, rows) {
      const r = await fetch(`${base}/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(rows) });
      if (!r.ok) throw new Error(`${table} : HTTP ${r.status} ${await r.text()}`);
    },
    async rpc(name, args = {}) {
      const r = await fetch(`${base}/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) });
      if (!r.ok) throw new Error(`${name} : HTTP ${r.status}`);
      return r.json();
    },
    async remove(path) {
      const r = await fetch(`${base}/${path}`, { method: 'DELETE', headers });
      if (!r.ok) throw new Error(`${path} : HTTP ${r.status}`);
    },
  };
}

/** Qui appelle ? 'cron' (secret partagé), 'admin' (compte admin connecté) ou null. */
async function caller(req, env) {
  if (env.CRON_SECRET && req.headers.get('x-cron-secret') === env.CRON_SECRET) return 'cron';
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  // la base dit elle-même si ce compte est admin (table « admins » ou app_metadata)
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/my_admin_status`, { method: 'POST', headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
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
//  Notifications push de MaCinéthèque (Edge Function « send-notifications »).
//
//  Lancée toutes les heures par pg_cron (secret x-cron-secret = CRON_SECRET), ou
//  par un utilisateur connecté pour sa notification TEST (son jeton : la
//  fonction n'écrit alors qu'à lui). Pour chaque utilisateur dont l'heure
//  choisie (heure de Paris) est l'heure actuelle :
//    - nouveaux épisodes sortis (TVMaze) des séries suivies (épisodes vus, série non abandonnée)
//    - films de la liste « à voir » sortis (Wikidata, date de sortie précise)
//    - récap du mois / de l'année prêt
//  Chaque notification n'est envoyée qu'une fois (table notifications_sent) ;
//  les abonnements expirés (404 / 410) sont supprimés.
//
//  Secrets à définir : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET
//  (facultatifs : VAPID_SUBJECT, SITE_URL). SUPABASE_* sont fournis par Supabase.
// ============================================================================



const DEFAULT_HOUR = 18;
const GRACE_DAYS = 2; // un épisode ou un film sorti il y a 2 jours au plus est encore annoncé (cron manqué)
const MAX_SERIES = 60; // séries vérifiées par utilisateur et par passage

// ---------------------------------------------------------------------------
//  Dates (heure de Paris)
// ---------------------------------------------------------------------------
/** { date: 'AAAA-MM-JJ', hour: 0-23 } à Paris. */
function parisNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}
const addDays = (key, days) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); };
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const ofMonth = (key) => { const name = MONTHS[Number(key.slice(5, 7)) - 1]; return /^[aeiouyéèâàô]/i.test(name) ? `d’${name}` : `de ${name}`; };
const epLabel = (e) => `S${String(e.season).padStart(2, '0')}E${String(e.number).padStart(2, '0')}`;
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const inList = (ids) => `in.(${ids.map((id) => encodeURIComponent(id)).join(',')})`;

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
//  Sources des notifications
// ---------------------------------------------------------------------------
/** Nouveaux épisodes des séries suivies : une notification par série. */
async function newEpisodes(base, uid, today, cache) {
  let series;
  try { series = await base.select(`items?select=id,title,source_id&user_id=eq.${uid}&type=eq.serie&source=eq.tvmaze&status=is.null`); } catch { // colonne « status » absente (migration pas collée)
    series = await base.select(`items?select=id,title,source_id&user_id=eq.${uid}&type=eq.serie&source=eq.tvmaze`);
  }
  if (!series.length) return [];
  const seen = new Set();
  const followed = new Set();
  for (const part of chunk(series.map((s) => s.id), 100)) {
    const rows = await base.select(`ratings?select=item_id,season,episode&user_id=eq.${uid}&episode=not.is.null&item_id=${inList(part)}&limit=20000`);
    for (const r of rows) { followed.add(r.item_id); seen.add(`${r.item_id}:${r.season}:${r.episode}`); }
  }
  const out = [];
  for (const show of series.filter((s) => followed.has(s.id)).slice(0, MAX_SERIES)) {
    let episodes = cache.get(show.source_id);
    if (!episodes) {
      try {
        const r = await fetch(`https://api.tvmaze.com/shows/${encodeURIComponent(show.source_id)}/episodes`, { headers: { 'User-Agent': 'MaCinetheque-notifications/1.0' } });
        episodes = r.ok ? await r.json() : [];
      } catch { episodes = []; } // TVMaze en panne : on réessaiera à la prochaine heure
      cache.set(show.source_id, episodes);
    }
    const fresh = episodes.filter((e) => e.airdate && e.airdate <= today && e.airdate >= addDays(today, -GRACE_DAYS) && e.number != null && !seen.has(`${show.id}:${e.season}:${e.number}`));
    if (!fresh.length) continue;
    fresh.sort((a, b) => a.season - b.season || a.number - b.number);
    out.push({
      kind: 'episode',
      refs: fresh.map((e) => `tvmaze:${show.source_id}:${epLabel({ season: e.season, number: e.number })}`),
      title: fresh.length > 1 ? `Nouveaux épisodes · ${show.title}` : `Nouvel épisode · ${show.title}`,
      body: fresh.length > 1 ? `${fresh.map(epLabel).join(', ')} sont sortis.` : `${epLabel(fresh[0])}${fresh[0].name ? ` « ${fresh[0].name} »` : ''} est sorti.`,
      url: `#/oeuvre/tvmaze/${show.source_id}`,
      tag: `episode-${show.source_id}`,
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

/** Films de la liste « à voir » qui sortent (ou viennent de sortir). */
async function cinemaReleases(base, uid, today) {
  const wl = await base.select(`watchlist?select=item_id&user_id=eq.${uid}`);
  if (!wl.length) return [];
  const year = Number(today.slice(0, 4));
  const films = [];
  for (const part of chunk(wl.map((w) => w.item_id), 100)) {
    films.push(...await base.select(`items?select=id,title,source_id,year&user_id=eq.${uid}&type=eq.film&source=eq.wikidata&id=${inList(part)}`));
  }
  const recent = films.filter((f) => !f.year || f.year >= year - 1); // inutile d'interroger les vieux films
  if (!recent.length) return [];
  const dates = await releaseDates(recent.map((f) => f.source_id));
  const out = [];
  for (const film of recent) {
    const day = dates.get(film.source_id);
    if (!day || day > today || day < addDays(today, -GRACE_DAYS)) continue;
    out.push({
      kind: 'cinema', refs: [`film:${film.source_id}`],
      title: 'Sortie au cinéma', body: day === today ? `« ${film.title} » sort aujourd’hui.` : `« ${film.title} » est sorti.`,
      url: `#/oeuvre/wikidata/${film.source_id}`, tag: `cinema-${film.source_id}`,
    });
  }
  return out;
}

/** Récap du mois dernier (les 3 premiers jours du mois), de l'année en cours (début décembre) ou passée (début janvier). */
async function recapsReady(base, uid, today) {
  const [y, m, d] = today.split('-').map(Number);
  if (d > 3) return [];
  const hasViewings = async (from, to) => (await base.select(`ratings?select=id&user_id=eq.${uid}&watched_on=gte.${from}&watched_on=lt.${to}&limit=1`)).length > 0;
  const unseen = async (kind, period) => !(await base.select(`recaps?select=seen_at&user_id=eq.${uid}&kind=eq.${kind}&period=eq.${period}`)).some((r) => r.seen_at);
  const out = [];
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const monthEnd = `${y}-${String(m).padStart(2, '0')}-01`;
  if (await hasViewings(`${prevMonth}-01`, monthEnd) && await unseen('month', prevMonth)) {
    out.push({ kind: 'recap', refs: [`month:${prevMonth}`], title: 'Ton récap est prêt', body: `Ton mois ${ofMonth(prevMonth)} en images : touche pour le voir.`, url: `#/recaps?ouvrir=month:${prevMonth}`, tag: 'recap' });
  }
  if (m === 12 && await hasViewings(`${y}-01-01`, `${y + 1}-01-01`) && await unseen('year', String(y))) {
    out.push({ kind: 'recap', refs: [`year:${y}:en-cours`], title: `Ton récap ${y} est prêt`, body: 'Ton année cinéma (version en cours) est disponible.', url: `#/recaps?ouvrir=year:${y}`, tag: 'recap-year' });
  }
  if (m === 1 && await hasViewings(`${y - 1}-01-01`, `${y}-01-01`) && await unseen('year', String(y - 1))) {
    out.push({ kind: 'recap', refs: [`year:${y - 1}`], title: `Ton récap ${y - 1} est prêt`, body: 'Ton année cinéma est terminée : découvre-la.', url: `#/recaps?ouvrir=year:${y - 1}`, tag: 'recap-year' });
  }
  return out;
}

// ---------------------------------------------------------------------------
//  Envoi à un utilisateur
// ---------------------------------------------------------------------------
/** Réserve les références (insertion dans notifications_sent) ; renvoie celles qui étaient libres. */
async function claim(base, uid, kind, refs, already) {
  const free = refs.filter((ref) => !already.has(`${kind}:${ref}`));
  const got = [];
  for (const ref of free) {
    try { await base.insert('notifications_sent', [{ user_id: uid, kind, ref }]); got.push(ref); } catch { /* déjà réservée par un autre passage */ }
  }
  return got;
}

async function notifyUser(base, env, vapid, uid, { test, today, hour, prefs, cache, summary }) {
  const subs = (await base.select(`push_subscriptions?select=endpoint,p256dh,auth&user_id=eq.${uid}`))
    .filter((sub) => pushHostAllowed(sub.endpoint, env.PUSH_EXTRA_HOSTS)); // seulement les vrais services de notification
  if (!subs.length) { summary.noDevice += 1; return; }

  let list = [];
  if (test) {
    list = [{ kind: 'test', refs: [], title: 'MaCinéthèque', body: 'Notification test : tout fonctionne !', url: '#/reglages', tag: 'test' }];
  } else {
    const notify = prefs.notify || {};
    if (Number(notify.hour ?? DEFAULT_HOUR) !== hour) return; // ce n'est pas son heure
    summary.users += 1;
    const sources = [['episodes', () => newEpisodes(base, uid, today, cache)], ['cinema', () => cinemaReleases(base, uid, today)], ['recap', () => recapsReady(base, uid, today)]];
    for (const [flag, load] of sources) {
      if (!notify[flag]) continue;
      try { list.push(...await load()); } catch (error) { summary.errors.push(`${flag} : ${error.message}`); }
    }
  }

  const already = new Set((test ? [] : await base.select(`notifications_sent?select=kind,ref&user_id=eq.${uid}`)).map((r) => `${r.kind}:${r.ref}`));
  for (const n of list) {
    const refs = test ? [] : await claim(base, uid, n.kind, n.refs, already);
    if (!test && !refs.length) { summary.duplicates += 1; continue; }
    const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag });
    let delivered = 0;
    for (const sub of subs) {
      if (sub.gone) continue;
      try {
        const result = await sendPush({ subscription: sub, payload, vapid });
        if (result.ok) delivered += 1;
        else if (result.gone) { sub.gone = true; summary.removed += 1; await base.remove(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`).catch(() => {}); } else summary.errors.push(`push : HTTP ${result.status}`);
      } catch (error) { summary.errors.push(`push : ${error.message}`); }
    }
    if (delivered) summary.sent += 1;
    else if (!test) for (const ref of refs) await base.remove(`notifications_sent?user_id=eq.${uid}&kind=eq.${encodeURIComponent(n.kind)}&ref=eq.${encodeURIComponent(ref)}`).catch(() => {}); // rien reçu : on réessaiera
  }
}

// ---------------------------------------------------------------------------
//  Point d'entrée
// ---------------------------------------------------------------------------
/** handler(req, env, { now }) — `now` ne sert qu'aux tests. */
async function handler(req, env, { now = new Date() } = {}) {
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
  const { date: today, hour } = parisNow(now);
  const summary = { ok: true, mode: who.role === 'cron' ? 'cron' : 'test', users: 0, sent: 0, duplicates: 0, removed: 0, noDevice: 0, errors: [] };
  const cache = new Map(); // épisodes TVMaze déjà lus pendant ce passage

  if (who.role === 'user') { // test : uniquement pour soi
    await notifyUser(base, env, vapid, who.id, { test: true, today, hour, prefs: {}, cache, summary });
    return json(summary);
  }
  const rows = await base.select('user_settings?select=user_id,prefs&prefs->notify=not.is.null&limit=5000');
  for (const row of rows) {
    try { await notifyUser(base, env, vapid, row.user_id, { test: false, today, hour, prefs: row.prefs || {}, cache, summary }); } catch (error) { summary.errors.push(`${row.user_id.slice(0, 8)} : ${error.message}`); }
  }
  return json(summary);
}


Deno.serve((req) => handler(req, Deno.env.toObject()));