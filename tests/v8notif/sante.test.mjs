// Tests de la vérification de santé (V8) contre la pile Supabase LOCALE (jamais les vraies données) :
// quels tests sont dus, nouvel essai avant d'alerter, notification au propriétaire quand un test tombe
// puis revient, test seul, et fonctionnement sans la migration V8 (tâches planifiées).
//   KEYS_FILE=…/keys.env node tests/v8notif/sante.test.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import handler, { runChecks, isDue, ESSENTIAL } from '../../supabase/functions/health-check/handler.js';

const API = process.env.SUPABASE_URL || 'http://localhost:54321';
const file = process.env.KEYS_FILE ? Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2))) : {};
const ANON = process.env.SUPABASE_ANON_KEY || file.ANON;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || file.SERVICE;
if (!ANON || !SERVICE) { console.error('Clés manquantes'); process.exit(2); }
const sql = (q) => execFileSync('psql', ['-qtA', '-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', q], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim();
let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? '✅' : '❌'} ${label}${!cond && extra !== '' ? ' — ' + JSON.stringify(extra) : ''}`); };

// ---- services extérieurs simulés (la base et l'authentification sont les vraies, locales)
let broken = new Set(); // noms d'hôtes ou de chemins en panne
let calls = {};
const realFetch = globalThis.fetch;
let moteur = false; // serveur des calculs : absent tant qu'il n'est pas déployé
globalThis.fetch = (url, init) => {
  const s = String(url);
  const key = s.includes('themoviedb') ? 'tmdb' : s.includes('config.js') ? 'config' : s.includes('/functions/v1/') ? 'functions'
    : s.includes('tvmaze') ? 'tvmaze' : s.includes('itunes') ? 'itunes' : s.includes('wikidata.org') ? 'wikidata' : s.includes('mymemory') ? 'mymemory' : s.includes('paulinmontane') ? 'site' : null;
  if (!key) return realFetch(url, init);
  calls[key] = (calls[key] || 0) + 1;
  if (s.endsWith('/functions/v1/moteur')) return Promise.resolve(moteur ? new Response('{"ok":true}') : new Response('{}', { status: 404 }));
  if (broken.has(key)) return Promise.resolve(new Response('non', { status: 500 }));
  const body = {
    tmdb: '{}', config: `export const TMDB_API_KEY = '${'a'.repeat(32)}';`, functions: 'ok', tvmaze: '[1]', itunes: '{}',
    wikidata: JSON.stringify({ boolean: true, results: { bindings: [{ f: { value: 'http://www.wikidata.org/entity/Q25188' } }] } }),
    mymemory: JSON.stringify({ responseData: { translatedText: 'Bonjour' } }), site: '<title>MaCinéthèque</title>',
  }[key];
  return Promise.resolve(new Response(body, { status: 200 }));
};

const ENV = { SUPABASE_URL: API, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, CRON_SECRET: 'cron-test', VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'y' };

// ---- un propriétaire de test
const run = Date.now().toString(36);
const signup = async (name) => (await (await fetch(`${API}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: `${name}-${run}@test.local`, password: 'motdepasse123' }) })).json());
const boss = await signup('boss');
sql(`delete from public.health_checks; delete from public.admins where permanent; insert into public.admins (user_id, permanent) values ('${boss.user.id}', true)`);
const notes = () => JSON.parse(sql(`select coalesce(json_agg(json_build_object('ref', ref, 'title', title, 'body', body, 'url', url) order by id), '[]') from public.notifications where user_id = '${boss.user.id}'`));

// ---------------------------------------------------------------- quels tests sont dus
{
  const now = Date.parse('2026-12-22T12:00:00Z');
  const ago = (min, status = 'ok') => ({ at: new Date(now - min * 60000).toISOString(), status });
  ok(isDue('site', undefined, now) && isDue('tvmaze', undefined, now), 'jamais passé : dû');
  ok(!isDue('site', ago(60), now) && isDue('site', ago(175), now), 'essentiel : toutes les 3 h');
  ok(!isDue('tvmaze', ago(200), now) && isDue('tvmaze', ago(355), now), 'les autres : toutes les 6 h');
  ok(isDue('tvmaze', ago(15, 'error'), now) && !isDue('tvmaze', ago(5, 'error'), now), 'en panne : repassé toutes les 15 min');
  ok(ESSENTIAL.join() === 'site,database,auth,tmdb,notifications,moteur', 'essentiels : site, base, connexion, TMDB, notifications, serveur des calculs', ESSENTIAL);
}

// ---------------------------------------------------------------- premier passage : tout va bien
{
  const checks = await runChecks(ENV, { retryDelay: 1 });
  const names = checks.map((c) => c.check_name).sort();
  ok(names.length === 14 && names.includes('auth') && names.includes('tmdb') && names.includes('notifications') && names.includes('cron'), '14 tests, dont connexion, TMDB, notifications et tâches', names);
  const bad = checks.filter((c) => c.status === 'error');
  ok(!bad.length, 'aucune panne avec des services qui répondent', bad);
  ok(notes().length === 0, 'rien n’est annoncé quand tout va bien');
  const again = await runChecks(ENV, { retryDelay: 1 });
  ok(again.length === 0, 'juste après : rien à refaire', again.map((c) => c.check_name));
  moteur = true;
  const avec = await runChecks(ENV, { retryDelay: 1 });
  ok(avec.length === 1 && avec[0].check_name === 'moteur' && avec[0].status === 'ok', 'serveur des calculs déployé : son test apparaît', avec);
}

// ---------------------------------------------------------------- panne, nouvel essai, retour
{
  broken = new Set(['tvmaze']); calls = {};
  const checks = await runChecks(ENV, { force: true, only: 'tvmaze', retryDelay: 1 });
  ok(checks.length === 1 && checks[0].status === 'error' && calls.tvmaze === 2, 'un test seul : en panne après un nouvel essai', { checks, calls });
  const n = notes();
  ok(n.length === 1 && n[0].title === 'En panne : TVMaze (séries)' && /Touche pour voir quoi faire/.test(n[0].body) && n[0].url === '#/admin?onglet=sante' && /^sante:tvmaze:rouge:/.test(n[0].ref), 'le propriétaire reçoit « En panne »', n);
  await runChecks(ENV, { force: true, only: 'tvmaze', retryDelay: 1 });
  ok(notes().length === 1, 'toujours en panne : pas de deuxième notification');
  broken = new Set(); // réparé
  // 15 minutes plus tard (test automatique) : il repasse et prévient du retour
  sql(`update public.health_checks set at = at - interval '20 minutes' where check_name = 'tvmaze'`);
  calls = {};
  const back = await runChecks(ENV, { retryDelay: 1 });
  ok(back.some((c) => c.check_name === 'tvmaze' && c.status === 'ok') && back.every((c) => c.check_name === 'tvmaze'), 'repassé 15 min après : seulement celui qui était en panne', back.map((c) => c.check_name));
  const n2 = notes();
  ok(n2.length === 2 && n2[1].title === 'Réparé : TVMaze (séries)', '… puis « Réparé »', n2);

  // un raté isolé (réussit au deuxième essai) : pas d'alerte
  let once = true;
  const prev = globalThis.fetch;
  globalThis.fetch = (url, init) => (once && String(url).includes('itunes') ? ((once = false), Promise.resolve(new Response('non', { status: 503 }))) : prev(url, init));
  const c = await runChecks(ENV, { force: true, only: 'itunes', retryDelay: 1 });
  globalThis.fetch = prev;
  ok(c[0].status === 'ok' && notes().length === 2, 'raté puis réussi : noté OK, aucune alerte', c);
}

// ---------------------------------------------------------------- essentiels : détails
{
  broken = new Set(['config']);
  const [tmdb] = await runChecks(ENV, { force: true, only: 'tmdb', retryDelay: 1 });
  ok(tmdb.status === 'warning' && /pas de clé/.test(tmdb.message), 'TMDB sans clé lisible : attention, pas panne', tmdb);
  broken = new Set(['functions']);
  const [fnc] = await runChecks(ENV, { force: true, only: 'notifications', retryDelay: 1 });
  ok(fnc.status === 'error' && /HTTP 500/.test(fnc.message), 'fonction d’envoi qui ne répond pas : panne', fnc);
  broken = new Set();
  const [vapid] = await runChecks({ ...ENV, VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '' }, { force: true, only: 'notifications', retryDelay: 1 });
  ok(vapid.status === 'error' && /VAPID/.test(vapid.message), 'clés des notifications absentes : panne', vapid);
}

// ---------------------------------------------------------------- tâches planifiées
{
  sql(`select cron.schedule('macinetheque-essai', '1 1 1 1 *', 'select 1')`);
  const [c] = await runChecks(ENV, { force: true, only: 'cron', retryDelay: 1 });
  ok(c && c.status === 'ok' && /tâche/.test(c.message), 'tâches planifiées lues', c);
  sql(`select cron.unschedule('macinetheque-essai')`);
  // sans la migration V8 (fonction absente) : le test est sauté, rien n'est enregistré
  sql(`alter function public.health_cron_status() rename to health_cron_status_off; notify pgrst, 'reload schema'`);
  await new Promise((r) => setTimeout(r, 1500));
  const none = await runChecks(ENV, { force: true, only: 'cron', retryDelay: 1 });
  sql(`alter function public.health_cron_status_off() rename to health_cron_status; notify pgrst, 'reload schema'`);
  ok(none.length === 0, 'sans la migration V8 : test sauté', none);
  await new Promise((r) => setTimeout(r, 1500));
  ok((await fetch(`${API}/rest/v1/rpc/health_cron_status`, { method: 'POST', headers: { apikey: ANON, authorization: `Bearer ${ANON}`, 'content-type': 'application/json' }, body: '{}' })).status >= 400, 'la liste des tâches est fermée au public');
}

// ---------------------------------------------------------------- qui a le droit
{
  const call = async (headers, body) => handler(new Request('http://x', { method: 'POST', headers, body: JSON.stringify(body || {}) }), ENV, { retryDelay: 1 });
  ok((await call({})).status === 403, 'sans connexion : refusé');
  const other = await signup('autre');
  ok((await call({ authorization: `Bearer ${other.access_token}` })).status === 403, 'compte ordinaire : refusé');
  const res = await (await call({ authorization: `Bearer ${boss.access_token}` }, { only: 'site' })).json();
  ok(res.checks?.length === 1 && res.checks[0].check_name === 'site', 'l’admin relance un seul test', res);
}

sql(`delete from public.admins where user_id = '${boss.user.id}'`);
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
