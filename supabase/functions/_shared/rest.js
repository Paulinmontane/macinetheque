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
export async function caller(req, env) {
  if (env.CRON_SECRET && req.headers.get('x-cron-secret') === env.CRON_SECRET) return 'cron';
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const user = await r.json();
  return user?.app_metadata?.role === 'admin' ? 'admin' : null;
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
