// ============================================================================
//  Vérifications de santé de MaCinéthèque (Edge Function « health-check »).
//  Lancée toutes les 6 heures par pg_cron (secret CRON_SECRET) ou par le bouton
//  « Lancer une vérification maintenant » de la page Admin (compte admin).
//  Chaque test est enregistré dans la table health_checks.
// ============================================================================
import { db, caller, json, CORS } from '../_shared/rest.js';
import { withDbSecrets } from '../_shared/rest.js';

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

export async function runChecks(env) {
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

export default async function handler(req, env) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  env = await withDbSecrets(env); // CRON_SECRET peut être rangé dans la base
  const who = await caller(req, env);
  if (!who) return json({ error: 'réservé à l’admin' }, 403);
  const checks = await runChecks(env);
  return json({ ok: checks.every((c) => c.status === 'ok'), checks });
}
