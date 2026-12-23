// Petits outils communs aux Edge Functions (Deno), sans dépendance :
// appels REST à la base avec la clé de service, et vérification d'un admin.
export function db(env) {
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
export async function caller(req, env) {
  if (env.CRON_SECRET && req.headers.get('x-cron-secret') === env.CRON_SECRET) return 'cron';
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  // la base dit elle-même si ce compte est admin (table « admins » ou app_metadata)
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/my_admin_status`, { method: 'POST', headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: originOf(env) }, body: '{}' });
  if (!r.ok) return null;
  const status = await r.json();
  return status?.admin ? 'admin' : null;
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/**
 * Secrets rangés dans la table protégée public.app_secrets (lisible par le
 * serveur seulement) : évite de les saisir à la main dans le tableau de bord.
 * Un secret défini dans les réglages de la fonction reste prioritaire.
 */
export async function withDbSecrets(env) {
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
