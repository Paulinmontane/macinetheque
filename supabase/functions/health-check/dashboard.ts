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


// ---- health-check/handler.js
// ============================================================================
//  Vérifications de santé de MaCinéthèque (Edge Function « health-check »), V8.
//
//  Lancée par pg_cron (secret CRON_SECRET) toutes les 15 minutes : elle choisit
//  ce qui est dû (les tests ESSENTIELS toutes les 3 h, les autres toutes les 6 h,
//  un test en panne toutes les 15 minutes jusqu'à son retour). Ou bien lancée
//  depuis la page Admin : tous les tests, ou un seul (body { only: 'tmdb' }).
//
//  Un test en panne est retenté une fois avant d'être retenu. Quand un test
//  passe au rouge, puis quand il revient, le propriétaire reçoit une
//  notification. Chaque résultat est enregistré dans la table health_checks.
// ============================================================================


/** Les tests faits toutes les 3 h (les autres : toutes les 6 h). */
const ESSENTIAL = ['site', 'database', 'auth', 'tmdb', 'notifications', 'moteur'];
const EVERY_HOURS = { essential: 3, other: 6 };
const RETEST_MINUTES = 15; // un test en panne
const RETRY_DELAY_MS = 2000; // nouvel essai avant d'alerter
const LABELS = {
  site: 'Site en ligne', database: 'Base de données', auth: 'Connexion aux comptes', tmdb: 'TMDB (affiches, où regarder)',
  notifications: 'Notifications', tvmaze: 'TVMaze (séries)', itunes: 'iTunes (films)', wikidata: 'Wikidata (films)',
  search: 'Recherche test', mymemory: 'MyMemory (traduction)', translation: 'Traduction test', db_size: 'Taille de la base',
  errors: 'Erreurs récentes', cron: 'Tâches automatiques', moteur: 'Serveur des calculs',
};

/** Exécute une vérification en mesurant le temps ; ne lève jamais d'erreur. null = test impossible ici. */
async function measure(name, fn) {
  const t0 = Date.now();
  try {
    const result = await fn();
    if (result === null) return null;
    const { status = 'ok', message = '' } = result || {};
    return { check_name: name, status, ms: Date.now() - t0, message: String(message).slice(0, 300) };
  } catch (error) {
    return { check_name: name, status: 'error', ms: Date.now() - t0, message: String(error?.message || error).slice(0, 300) };
  }
}
async function get(url, { timeout = 10000, headers, method = 'GET' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const r = await fetch(url, { method, signal: controller.signal, headers: { 'User-Agent': 'MaCinetheque-health/1.0', ...headers } });
    return r;
  } finally { clearTimeout(timer); }
}
const slow = (ms) => (ms > 5000 ? 'warning' : 'ok');
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

/** Les tests, un par nom. */
function tests(env, base) {
  const site = env.SITE_URL || 'https://paulinmontane.github.io/macinetheque/';
  const sparql = 'https://query.wikidata.org/sparql?format=json&query=';
  const anon = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    site: async () => { const r = await get(site); const t = await r.text(); if (!r.ok) throw new Error(`HTTP ${r.status}`); return /MaCinéthèque|MaCin/.test(t) ? {} : { status: 'warning', message: 'page en ligne mais contenu inattendu' }; },
    database: async () => { const rows = await base.select('items?select=id&limit=1'); return { message: Array.isArray(rows) ? 'requête OK' : '?' }; },
    auth: async () => {
      const r = await get(`${env.SUPABASE_URL}/auth/v1/health`, { headers: { apikey: anon } });
      if (!r.ok) throw new Error(`le service de connexion répond HTTP ${r.status}`);
      await r.json();
      return { message: 'service de connexion OK' };
    },
    tmdb: async () => {
      let key = env.TMDB_API_KEY;
      if (!key) { // la clé publique du site, celle que les téléphones utilisent vraiment
        const r = await get(new URL('js/config.js', site).href);
        key = r.ok ? (await r.text()).match(/TMDB_API_KEY\s*=\s*'([0-9a-f]{32})'/)?.[1] : null;
      }
      if (!key) return { status: 'warning', message: 'pas de clé TMDB dans js/config.js (ni dans les secrets)' };
      const r = await get(`https://api.themoviedb.org/3/configuration?api_key=${key}`);
      if (r.status === 401) throw new Error('clé TMDB refusée');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { message: 'clé acceptée' };
    },
    notifications: async () => {
      if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw new Error('clés des notifications (VAPID) manquantes');
      const r = await get(`${env.SUPABASE_URL}/functions/v1/send-notifications`, { method: 'OPTIONS', headers: { apikey: anon } });
      if (!r.ok) throw new Error(`la fonction d’envoi répond HTTP ${r.status}`);
      const subs = await base.selectAll('push_subscriptions?select=user_id', 'endpoint');
      return { message: `fonction d’envoi OK, ${plural(subs.length, 'appareil abonné', 'appareils abonnés')}` };
    },
    moteur: async () => { // « Pour toi », statistiques, TMDB : absent tant que la fonction n'est pas déployée
      const r = await get(`${env.SUPABASE_URL}/functions/v1/moteur`, { headers: { apikey: anon } });
      if (r.status === 404) { await r.body?.cancel(); return null; }
      if (!r.ok) throw new Error(`le serveur des calculs répond HTTP ${r.status}`);
      return (await r.json())?.ok ? { message: 'serveur des calculs OK' } : { status: 'warning', message: 'réponse inattendue' };
    },
    tvmaze: async () => { const r = await get('https://api.tvmaze.com/search/shows?q=breaking%20bad'); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json(); return d.length ? {} : { status: 'warning', message: 'aucun résultat' }; },
    itunes: async () => { const r = await get('https://itunes.apple.com/search?term=inception&country=fr&media=movie&limit=3'); if (!r.ok) throw new Error(`HTTP ${r.status}`); await r.json(); return {}; },
    wikidata: async () => { const r = await get(sparql + encodeURIComponent('ASK { wd:Q25188 wdt:P31 wd:Q11424 }'), { headers: { Accept: 'application/sparql-results+json' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const d = await r.json(); return d.boolean ? {} : { status: 'warning', message: 'réponse inattendue' }; },
    search: async () => {
      const q = `SELECT ?f WHERE { SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch"; mwapi:search "Inception"; mwapi:language "fr". ?f wikibase:apiOutputItem mwapi:item. } } LIMIT 5`;
      const r = await get(sparql + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      return d.results.bindings.some((b) => /Q25188$/.test(b.f.value)) ? { message: '« Inception » trouvé' } : { status: 'warning', message: '« Inception » introuvable' };
    },
    mymemory: async () => { const r = await get('https://api.mymemory.translated.net/get?q=Hello&langpair=en|fr'); if (!r.ok) throw new Error(`HTTP ${r.status}`); return {}; },
    translation: async () => {
      const r = await get('https://api.mymemory.translated.net/get?q=Good%20morning&langpair=en|fr');
      const d = await r.json();
      const text = d?.responseData?.translatedText || '';
      if (/QUOTA|LIMIT/i.test(text) || d?.responseStatus === 429) return { status: 'warning', message: 'quota de traduction atteint pour aujourd’hui' };
      return /bonjour/i.test(text) ? { message: `« ${text} »` } : { status: 'warning', message: `traduction inattendue : ${text}` };
    },
    db_size: async () => { const mb = Number(await base.rpc('db_size_mb')); return { status: mb > 450 ? 'error' : mb > 350 ? 'warning' : 'ok', message: `${mb} Mo sur 500 Mo (offre gratuite)` }; },
    errors: async () => {
      const now = Date.now();
      const iso = (ms) => new Date(ms).toISOString();
      const recent = (await base.select(`error_log?select=id&at=gte.${iso(now - 86400000)}`)).length;
      const before = (await base.select(`error_log?select=id&at=gte.${iso(now - 2 * 86400000)}&at=lt.${iso(now - 86400000)}`)).length;
      const rising = recent >= 10 && recent > 2 * Math.max(1, before);
      return { status: recent >= 100 ? 'error' : rising ? 'warning' : 'ok', message: `${recent} erreur${recent > 1 ? 's' : ''} sur 24 h (${before} la veille)` };
    },
    cron: async () => {
      let jobs;
      try { jobs = await base.rpc('health_cron_status'); } catch (error) { if (/404/.test(error.message)) return null; throw error; } // sans la migration V8 : test impossible
      if (!Array.isArray(jobs) || !jobs.length) return { status: 'warning', message: 'aucune tâche automatique trouvée' };
      const problems = [];
      for (const job of jobs) {
        const name = String(job.job || '').replace('macinetheque-', '');
        if (job.active === false) problems.push(`${name} : arrêtée`);
        else if (job.status === 'failed') problems.push(`${name} : échec (${String(job.message || '').slice(0, 80)})`);
        else if (name === 'notifications' && job.at && Date.now() - Date.parse(job.at) > 3600000) problems.push(`${name} : pas passée depuis plus d’une heure`);
      }
      return problems.length ? { status: 'error', message: problems.join(' · ') } : { message: `${plural(jobs.length, 'tâche', 'tâches')} OK` };
    },
  };
}

/** Ce test doit-il passer maintenant (appel automatique) ? `last` : son dernier résultat. */
function isDue(name, last, now = Date.now()) {
  if (!last) return true;
  const age = now - Date.parse(last.at);
  if (last.status === 'error' && age >= (RETEST_MINUTES - 1) * 60000) return true;
  const hours = ESSENTIAL.includes(name) ? EVERY_HOURS.essential : EVERY_HOURS.other;
  return age >= hours * 3600000 - 10 * 60000; // (10 minutes de marge : la tâche passe toutes les 15)
}

/** Dernier résultat enregistré de chaque test. */
async function lastResults(base) {
  const map = new Map();
  for (const row of await base.select('health_checks?select=check_name,status,at&order=at.desc&limit=600')) if (!map.has(row.check_name)) map.set(row.check_name, row);
  return map;
}

/** Notification au propriétaire : un test vient de tomber en panne, ou de revenir. */
async function alertOwner(base, check, down) {
  const owners = await base.select('admins?select=user_id&permanent=eq.true');
  const label = LABELS[check.check_name] || check.check_name;
  const stamp = new Date().toISOString().slice(0, 16);
  for (const { user_id: uid } of owners) {
    await base.rpc('notify', {
      uid, kind: 'system', ref: `sante:${check.check_name}:${down ? 'rouge' : 'vert'}:${stamp}`,
      title: down ? `En panne : ${label}` : `Réparé : ${label}`,
      body: down ? `${check.message || 'Ne répond pas.'} Touche pour voir quoi faire.`.slice(0, 500) : `${label} marche de nouveau.`,
      url: '#/admin?onglet=sante',
    });
  }
}

/**
 * Lance les tests. `force` (page Admin) : tous ; `only` : un seul ; sinon ceux qui sont dus.
 * `retryDelay` ne sert qu'aux tests.
 */
async function runChecks(env, { force = false, only = null, retryDelay = RETRY_DELAY_MS } = {}) {
  const base = db(env);
  const all = tests(env, base);
  let previous = new Map();
  try { previous = await lastResults(base); } catch { /* base en panne : tout est dû, les tests le diront */ }
  const names = Object.keys(all).filter((name) => (only ? name === only : force || isDue(name, previous.get(name))));
  const checks = (await Promise.all(names.map(async (name) => {
    let check = await measure(name, all[name]);
    if (check?.status === 'error') { // un seul essai de plus avant d'alerter (un service lent n'est pas une panne)
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
      check = await measure(name, all[name]);
    }
    return check;
  }))).filter(Boolean);
  for (const c of checks) if (c.status === 'ok' && c.check_name !== 'db_size' && c.check_name !== 'errors' && c.check_name !== 'cron') c.status = slow(c.ms);
  if (checks.length) {
    await base.insert('health_checks', checks).catch((error) => console.log(`health_checks : ${error.message}`));
    for (const check of checks) {
      const was = previous.get(check.check_name)?.status === 'error';
      const down = check.status === 'error';
      if (was !== down) await alertOwner(base, check, down).catch((error) => console.log(`alerte : ${error.message}`));
      console.log(`santé ${check.check_name} : ${check.status}${check.message ? ` (${check.message})` : ''}`);
    }
  }
  return checks;
}

async function handler(req, env, options = {}) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  env = await withDbSecrets(env); // CRON_SECRET peut être rangé dans la base
  const who = await caller(req, env);
  if (!who) return json({ error: 'réservé à l’admin' }, 403);
  let body = {};
  try { body = await req.json(); } catch { body = {}; }
  const only = who === 'admin' && typeof body?.only === 'string' && Object.hasOwn(LABELS, body.only) ? body.only : null;
  const checks = await runChecks(env, { ...options, force: who === 'admin', only });
  return json({ ok: checks.every((c) => c.status === 'ok'), checks });
}


Deno.serve((req) => handler(req, Deno.env.toObject()));