import fs from 'node:fs';
export const env = Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE || new URL('./keys.env', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
const API = 'http://localhost:54321';
export async function user(email, password = 'motdepasse123') {
  let r = await fetch(`${API}/auth/v1/signup`, { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  let j = await r.json();
  if (!j.access_token) { r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }); j = await r.json(); }
  return { token: j.access_token, id: j.user.id, email };
}
export async function rest(u, path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${API}/rest/v1/${path}`, { method, headers: { apikey: env.ANON, authorization: `Bearer ${u?.token || (u === 'service' ? env.SERVICE : env.ANON)}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
export const rpc = (u, fn, args = {}) => rest(u, `rpc/${fn}`, { method: 'POST', body: args });
let pass = 0, fail = 0;
export function check(name, cond, extra = '') { if (cond) { pass++; console.log(`✅ ${name}`); } else { fail++; console.log(`❌ ${name} ${extra}`); } }
export function done() { console.log(`\n${pass} réussis, ${fail} échoués`); process.exit(fail ? 1 : 0); }
