// Edge Function « health-check » de MaCinéthèque — fichier unique généré par build-dashboard.mjs.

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


// ---- health-check/handler.js
// ============================================================================
//  Vérifications de santé de MaCinéthèque (Edge Function « health-check »).
//  Lancée toutes les 6 heures par pg_cron (secret CRON_SECRET) ou par le bouton
//  « Lancer une vérification maintenant » de la page Admin (compte admin).
//  Chaque test est enregistré dans la table health_checks.
// ============================================================================


/** Exécute une vérification en mesurant le temps ; ne lève jamais d'erreur. */
async function measure(name, fn) {
  const t0 = Date.now();
  try {
    const { status = 'ok', message = '' } = (await fn()) || {};
    return { check_name: name, status, ms: Date.now() - t0, message: String(message).slice(0, 300) };
  } catch (error) {
    return { check_name: name, status: 'error', ms: Date.now() - t0, message: String(error?.message || error).slice(0, 300) };
  }
}
async function get(url, { timeout = 10000, headers } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const r = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'MaCinetheque-health/1.0', ...headers } });
    return r;
  } finally { clearTimeout(timer); }
}
const slow = (ms) => (ms > 5000 ? 'warning' : 'ok');

async function runChecks(env) {
  const base = db(env);
  const site = env.SITE_URL || 'https://paulinmontane.github.io/macinetheque/';
  const sparql = 'https://query.wikidata.org/sparql?format=json&query=';
  const checks = await Promise.all([
    measure('site', async () => { const r = await get(site); const t = await r.text(); if (!r.ok) throw new Error(`HTTP ${r.status}`); return /MaCinéthèque|MaCin/.test(t) ? {} : { status: 'warning', message: 'page en ligne mais contenu inattendu' }; }),
    measure('database', async () => { const rows = await base.select('items?select=id&limit=1'); return { message: Array.isArray(rows) ? 'requête OK' : '?' }; }),
    measure('tvmaze', async () => { const r = await get('https://api.tvmaze.com/search/shows?q=breaking%20bad'); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json(); return d.length ? {} : { status: 'warning', message: 'aucun résultat' }; }),
    measure('itunes', async () => { const r = await get('https://itunes.apple.com/search?term=inception&country=fr&media=movie&limit=3'); if (!r.ok) throw new Error(`HTTP ${r.status}`); await r.json(); return {}; }),
    measure('wikidata', async () => { const r = await get(sparql + encodeURIComponent('ASK { wd:Q25188 wdt:P31 wd:Q11424 }'), { headers: { Accept: 'application/sparql-results+json' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json(); return d.boolean ? {} : { status: 'warning', message: 'réponse inattendue' }; }),
    measure('search', async () => {
      const q = `SELECT ?f WHERE { SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch"; mwapi:search "Inception"; mwapi:language "fr". ?f wikibase:apiOutputItem mwapi:item. } } LIMIT 5`;
      const r = await get(sparql + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      return d.results.bindings.some((b) => /Q25188$/.test(b.f.value)) ? { message: '« Inception » trouvé' } : { status: 'warning', message: '« Inception » introuvable' };
    }),
    measure('mymemory', async () => { const r = await get('https://api.mymemory.translated.net/get?q=Hello&langpair=en|fr'); if (!r.ok) throw new Error(`HTTP ${r.status}`); return {}; }),
    measure('translation', async () => {
      const r = await get('https://api.mymemory.translated.net/get?q=Good%20morning&langpair=en|fr');
      const d = await r.json();
      const text = d?.responseData?.translatedText || '';
      if (/QUOTA|LIMIT/i.test(text) || d?.responseStatus === 429) return { status: 'warning', message: 'quota de traduction atteint pour aujourd’hui' };
      return /bonjour/i.test(text) ? { message: `« ${text} »` } : { status: 'warning', message: `traduction inattendue : ${text}` };
    }),
    measure('db_size', async () => { const mb = Number(await base.rpc('db_size_mb')); return { status: mb > 450 ? 'error' : mb > 350 ? 'warning' : 'ok', message: `${mb} Mo sur 500 Mo (offre gratuite)` }; }),
    measure('errors', async () => {
      const now = Date.now();
      const iso = (ms) => new Date(ms).toISOString();
      const recent = (await base.select(`error_log?select=id&at=gte.${iso(now - 86400000)}`)).length;
      const before = (await base.select(`error_log?select=id&at=gte.${iso(now - 2 * 86400000)}&at=lt.${iso(now - 86400000)}`)).length;
      const rising = recent >= 10 && recent > 2 * Math.max(1, before);
      return { status: recent >= 100 ? 'error' : rising ? 'warning' : 'ok', message: `${recent} erreur${recent > 1 ? 's' : ''} sur 24 h (${before} la veille)` };
    }),
  ]);
  for (const c of checks) if (c.status === 'ok' && c.check_name !== 'db_size' && c.check_name !== 'errors') c.status = slow(c.ms);
  await base.insert('health_checks', checks);
  return checks;
}

async function handler(req, env) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  env = await withDbSecrets(env); // CRON_SECRET peut être rangé dans la base
  const who = await caller(req, env);
  if (!who) return json({ error: 'réservé à l’admin' }, 403);
  const checks = await runChecks(env);
  return json({ ok: checks.every((c) => c.status === 'ok'), checks });
}


Deno.serve((req) => handler(req, Deno.env.toObject()));