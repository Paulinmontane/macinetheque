// Tests des notifications (V8) contre la pile Supabase LOCALE de test (jamais les vraies données) :
// une raison par notification, 1 h entre deux, 10 par jour et limite par type, péremption, urgence,
// fuseau du téléphone, heures calmes, doublons, types coupés, « Tout couper », canal « app », résumé
// quotidien, hebdomadaire, série de jours, rappels de retour, test par type, rien pour ses propres actions.
//
// Lancer (pile locale démarrée, voir stack/up.sh) :
//   KEYS_FILE=<dossier de la pile>/keys.env node tests/unit/notifications.test.mjs
// (ou SUPABASE_ANON_KEY=… SUPABASE_SERVICE_ROLE_KEY=… node tests/unit/notifications.test.mjs)
//
// Le « téléphone » est un petit serveur HTTP local qui compte et déchiffre les envois.
import fs from 'node:fs';
import http from 'node:http';
import handler, { parisTime } from '../../supabase/functions/send-notifications/handler.js';
import { generateVapidKeys, b64uToBytes, bytesToB64u } from '../../supabase/functions/_shared/webpush.js';

const API = process.env.SUPABASE_URL || 'http://localhost:54321';
const file = process.env.KEYS_FILE ? Object.fromEntries(fs.readFileSync(process.env.KEYS_FILE, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2))) : {};
const ANON = process.env.SUPABASE_ANON_KEY || file.ANON;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || file.SERVICE;
if (!ANON || !SERVICE) { console.error('Clés manquantes : KEYS_FILE=…/keys.env ou SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY'); process.exit(2); }
const VAPID = await generateVapidKeys();
const ENV = { SUPABASE_URL: API, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, CRON_SECRET: 'cron-test', PUSH_EXTRA_HOSTS: 'localhost', VAPID_PUBLIC_KEY: VAPID.publicKey, VAPID_PRIVATE_KEY: VAPID.privateKey };

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? '✅' : '❌'} ${label}${!cond && extra !== '' ? ' — ' + JSON.stringify(extra) : ''}`); };

// ---------------------------------------------------------------------------
//  Petits outils : comptes, API, « téléphone »
// ---------------------------------------------------------------------------
const run = Date.now().toString(36);
async function rest(who, path, { method = 'GET', body, prefer } = {}) {
  const token = who === 'service' ? SERVICE : who?.token || ANON;
  const r = await fetch(`${API}/rest/v1/${path}`, { method, headers: { apikey: ANON, authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const rpc = (who, fn, args = {}) => rest(who, `rpc/${fn}`, { method: 'POST', body: args });
async function mkUser(name) {
  const email = `${name}-${run}@test.local`;
  const r = await fetch(`${API}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'motdepasse123', gotrue_meta_security: { captcha_token: 'XXXX.DUMMY.TOKEN.XXXX' } }) });
  const j = await r.json();
  const u = { token: j.access_token, id: j.user.id, pseudo: `${name}${run}`.slice(0, 24) };
  await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } });
  return u;
}

// « Téléphone » : reçoit les envois, les déchiffre (RFC 8291) avec la clé privée de l'abonnement.
const received = new Map(); // user_id → [message]
const failing = new Map(); // user_id → code HTTP à renvoyer (500, 410…)
const headersOf = new Map(); // user_id → en-têtes du dernier envoi
const phone = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const uid = req.url.slice(1);
  if (failing.has(uid)) { res.writeHead(failing.get(uid)); return res.end(); }
  headersOf.set(uid, req.headers);
  try { (received.get(uid) || received.set(uid, []).get(uid)).push(await decrypt(uid, new Uint8Array(Buffer.concat(chunks)))); } catch (error) { console.log('déchiffrement impossible', error.message); }
  res.writeHead(201); res.end();
}).listen(0);
const PORT = phone.address().port;
// les abonnements doivent être en https:// : on les redirige vers le serveur local en http
const realFetch = globalThis.fetch;
const tmdbDays = new Map(); // Q… → jour de sortie en France (null : TMDB le connaît, sans sortie en France)
const wikidataDays = new Map(); // Q… → jour (Wikidata simulé)
const tvmaze = new Map(); // id de série → épisodes simulés (TVMaze n'est pas appelé pour de vrai)
globalThis.fetch = (url, init) => {
  const s = String(url);
  if (s.startsWith(`https://localhost:${PORT}/`)) return realFetch(s.replace('https://', 'http://'), init);
  const m = s.match(/^https:\/\/api\.tvmaze\.com\/shows\/([^/]+)\/episodes/);
  if (m) return Promise.resolve(new Response(JSON.stringify(tvmaze.get(decodeURIComponent(m[1])) || []), { status: 200 }));
  // TMDB et Wikidata simulés (V8 mission 4) ; le vrai site n'est pas appelé non plus (il y cherche la clé TMDB)
  const reply = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  if (s.startsWith('https://paulinmontane.github.io/')) return Promise.resolve(new Response('', { status: 404 }));
  const find = s.match(/^https:\/\/api\.themoviedb\.org\/3\/find\/(Q\d+)/);
  if (find) return reply({ movie_results: tmdbDays.has(find[1]) ? [{ id: Number(find[1].slice(1)) }] : [] });
  const out = s.match(/^https:\/\/api\.themoviedb\.org\/3\/movie\/(\d+)\/release_dates/);
  if (out) { const d = tmdbDays.get(`Q${out[1]}`); return reply({ results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: `${DAY}T00:00:00.000Z` }] }, ...(d ? [{ iso_3166_1: 'FR', release_dates: [{ type: 3, release_date: `${d}T00:00:00.000Z` }] }] : [])] }); }
  if (s.startsWith('https://query.wikidata.org/') && wikidataDays.size) {
    const text = decodeURIComponent(`${s} ${init?.body || ''}`);
    return reply({ results: { bindings: [...wikidataDays].filter(([q]) => text.includes(q)).map(([q, d]) => ({ f: { value: `http://www.wikidata.org/entity/${q}` }, d: { value: `${d}T00:00:00Z` } })) } });
  }
  return realFetch(url, init);
};

const keysOf = new Map(); // user_id → { pair, ua, auth }
async function subscribe(u, tz = null) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ua = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  keysOf.set(u.id, { pair, ua, auth });
  const r = await rest('service', 'push_subscriptions', { method: 'POST', body: { endpoint: `https://localhost:${PORT}/${u.id}`, user_id: u.id, p256dh: bytesToB64u(ua), auth: bytesToB64u(auth), ...(tz ? { tz } : {}) } });
  if (r.status !== 201) throw new Error(`abonnement : ${JSON.stringify(r.data)}`);
}
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}
async function decrypt(uid, body) {
  const { pair, ua, auth } = keysOf.get(uid);
  const salt = body.slice(0, 16); const idlen = body[20]; const asPublic = body.slice(21, 21 + idlen); const cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, pair.privateKey, 256));
  const enc = new TextEncoder();
  const ikm = await hkdf(auth, secret, new Uint8Array([...enc.encode('WebPush: info\0'), ...ua, ...asPublic]), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  let end = plain.length - 1; while (end > 0 && plain[end] === 0) end -= 1; // retire le remplissage et le délimiteur 0x02
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end)));
}
const inbox = (u) => received.get(u.id) || [];

/** Un passage du cron à l'heure de Paris « AAAA-MM-JJ », hh h mm (limité à ces comptes). */
const at = (day, hour, minute = 2) => new Date(parisTime(day, hour).getTime() + minute * 60000);
async function cron(when, users) {
  const r = await handler(new Request('http://x', { method: 'POST', headers: { 'x-cron-secret': 'cron-test', 'content-type': 'application/json' }, body: '{}' }), ENV, { now: when, users: users.map((u) => u.id) });
  return r.json();
}
/** Range une notification (comme la base ou la fonction le font), créée à l'instant `when`. */
async function notif(u, kind, ref, title, when, url = '#/') {
  const r = await rpc('service', 'notify', { uid: u.id, kind, ref, title, body: `corps ${ref}`, url });
  if (r.data === true && when) await rest('service', `notifications?user_id=eq.${u.id}&kind=eq.${kind}&ref=eq.${encodeURIComponent(ref)}`, { method: 'PATCH', body: { created_at: when.toISOString() } });
  return r.data;
}
const prefs = (u, row) => rest('service', 'notification_prefs', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: u.id, ...row } });
const rows = async (u, q = '') => (await rest('service', `notifications?user_id=eq.${u.id}${q}&order=id`)).data;
const logs = async (u) => (await rest('service', `push_log?user_id=eq.${u.id}`)).data;

const DAY = '2026-12-03'; // jeudi
const NEXT = '2026-12-04';

// ---------------------------------------------------------------------------
//  1. Une raison par notification, au moins 1 h entre deux
// ---------------------------------------------------------------------------
{
  const u = await mkUser('une'); await subscribe(u);
  for (let i = 1; i <= 3; i++) await notif(u, 'friends', `ami-${i}`, `Ami ${i} a noté un film`, at(DAY, 10, 0), `#/profil/x${i}`);
  await cron(at(DAY, 10, 17), [u]);
  ok(inbox(u).length === 1 && inbox(u)[0].title === 'Ami 1 a noté un film' && inbox(u)[0].url === '#/profil/x1', 'une seule raison : la plus ancienne, avec son titre et son écran', inbox(u));
  ok(headersOf.get(u.id)?.urgency === 'high' && Number(headersOf.get(u.id)?.ttl) > 3600, 'en-têtes « Urgency: high » et durée de vie', headersOf.get(u.id));
  await cron(at(DAY, 10, 32), [u]);
  await cron(at(DAY, 11, 2), [u]);
  ok(inbox(u).length === 1, 'moins d’une heure après : rien', inbox(u));
  const s = await cron(at(DAY, 11, 17), [u]);
  ok(inbox(u).length === 2 && inbox(u)[1].title === 'Ami 2 a noté un film', 'une heure après : la suivante', s);
  ok((await rows(u, '&pushed_at=is.null')).length === 1 && (await logs(u)).every((l) => l.items === 1 && l.kind === 'friends'), 'push_log garde le type de chaque envoi', await logs(u));

  const p = await mkUser('priorite'); await subscribe(p);
  await notif(p, 'recaps', 'month:2026-11', 'Récap', at(DAY, 9, 0));
  await notif(p, 'series', 'tvmaze:1:S01E02', 'Nouvel épisode · Dark', at(DAY, 9, 30), '#/oeuvre/tvmaze/1');
  await notif(p, 'friends', 'x', 'Demande d’ami', at(DAY, 10, 0));
  await cron(at(DAY, 10, 2), [p]);
  ok(inbox(p)[0]?.title === 'Demande d’ami', 'les amis passent d’abord', inbox(p));

  const q = await mkUser('urgent'); await subscribe(q);
  await notif(q, 'friends', 'x', 'Demande', at(DAY, 10, 0));
  await cron(at(DAY, 10, 2), [q]);
  await notif(q, 'system', 'sante:site:rouge:1', 'Le site ne répond plus', at(DAY, 10, 10), '#/admin?onglet=sante');
  await notif(q, 'friends', 'y', 'Autre', at(DAY, 10, 10));
  await cron(at(DAY, 10, 17), [q]);
  ok(inbox(q).length === 2 && inbox(q)[1].title === 'Le site ne répond plus', 'urgence (site en panne) : passe sans attendre une heure, seule', inbox(q));

  const d = await mkUser('vieux'); await subscribe(d);
  await notif(d, 'releases', 'film:Q1', 'Sortie ancienne', at('2026-11-30', 10, 0));
  await cron(at(DAY, 10, 2), [d]);
  ok(inbox(d).length === 0 && (await rows(d)).length === 1, 'périmée (sortie de 3 jours) : reste dans la cloche, pas envoyée', inbox(d));
}

// ---------------------------------------------------------------------------
//  2. Heures calmes (s'appliquent à tout, même « système »)
// ---------------------------------------------------------------------------
{
  const u = await mkUser('calme'); await subscribe(u);
  await notif(u, 'system', 'maj-1', 'Site mis à jour', at(DAY, 22, 30));
  await cron(at(DAY, 22, 32), [u]);
  await cron(at(DAY, 23, 47), [u]);
  await cron(at(NEXT, 3, 2), [u]);
  await cron(at(NEXT, 7, 47), [u]);
  ok(inbox(u).length === 0, 'rien entre 22 h et 8 h (même une notification système)', inbox(u));
  await cron(at(NEXT, 8, 2), [u]);
  ok(inbox(u).length === 1, 'envoyée au premier passage après 8 h', inbox(u));

  const c = await mkUser('calme2'); await subscribe(c);
  await prefs(c, { quiet_start: 12, quiet_end: 14 });
  await notif(c, 'friends', 'x', 'Demande', at(DAY, 12, 0));
  await cron(at(DAY, 13, 2), [c]);
  ok(inbox(c).length === 0, 'heures calmes réglées (12 h – 14 h) respectées');
  await cron(at(DAY, 14, 2), [c]);
  ok(inbox(c).length === 1, '… puis envoi à 14 h');
}

// ---------------------------------------------------------------------------
//  3. 10 envois par jour au plus, et une limite par type
// ---------------------------------------------------------------------------
{
  const u = await mkUser('limite'); await subscribe(u);
  const add = async (kind, n) => { for (let i = 0; i < n; i++) await notif(u, kind, `${kind}-${i}`, `${kind} ${i}`, at(DAY, 7, 0)); };
  await add('friends', 7); await add('series', 6); await add('releases', 3);
  for (let h = 8; h <= 21; h++) await cron(at(DAY, h, 2), [u]);
  const kinds = inbox(u).map((m) => m.title.split(' ')[0]);
  ok(inbox(u).length === 10 && (await logs(u)).length === 10, 'au plus 10 envois dans la journée', inbox(u).length);
  ok(kinds.filter((k) => k === 'friends').length === 5 && kinds.filter((k) => k === 'series').length === 2, 'au plus 5 « amis » par jour, puis les autres types', kinds);
  await cron(at(NEXT, 8, 2), [u]);
  ok(inbox(u).length === 11, 'le lendemain, ça reprend', inbox(u).length);
}

// ---------------------------------------------------------------------------
//  3 bis. Fuseau du téléphone
// ---------------------------------------------------------------------------
{
  const u = await mkUser('tokyo'); await subscribe(u, 'Asia/Tokyo'); // UTC+9, soit Paris + 8 h en décembre
  await notif(u, 'friends', 'x', 'Demande', at(DAY, 14, 0));
  await cron(at(DAY, 15, 2), [u]); // 23 h à Tokyo
  ok(inbox(u).length === 0, 'fuseau du téléphone : 15 h à Paris = 23 h à Tokyo, rien');
  await cron(at(DAY, 23, 59), [u]); // 7 h 59 à Tokyo (heures calmes), 23 h 59 à Paris
  ok(inbox(u).length === 0, '7 h 59 à Tokyo : toujours rien');
  await cron(at(NEXT, 0, 2), [u]); // 8 h 02 à Tokyo, minuit à Paris
  ok(inbox(u).length === 1, '8 h à Tokyo : envoyée (alors qu’il est minuit à Paris)', inbox(u));
  const faux = await mkUser('fuseau-faux'); await subscribe(faux, 'Nulle/Part');
  await notif(faux, 'friends', 'x', 'Demande', at(DAY, 14, 0));
  await cron(at(DAY, 15, 2), [faux]);
  ok(inbox(faux).length === 1, 'fuseau inconnu : heure de Paris');
}

// ---------------------------------------------------------------------------
//  4. Pas de doublon
// ---------------------------------------------------------------------------
{
  const u = await mkUser('doublon'); await subscribe(u);
  const first = await notif(u, 'releases', 'film:Q42', 'Sortie au cinéma', at(DAY, 10, 0));
  const again = await notif(u, 'releases', 'film:Q42', 'Sortie au cinéma', at(DAY, 10, 0));
  ok(first === true && again === false && (await rows(u)).length === 1, 'même (type, ref) rangée une seule fois');
  await cron(at(DAY, 10, 2), [u]);
  await cron(at(DAY, 10, 17), [u]);
  await cron(at(DAY, 10, 32), [u]);
  ok(inbox(u).length === 1, 'envoyée une seule fois malgré plusieurs passages', inbox(u));
}

// ---------------------------------------------------------------------------
//  5. Type coupé, « Tout couper », canal « app », déjà lue
// ---------------------------------------------------------------------------
{
  const u = await mkUser('coupe'); await subscribe(u);
  await notif(u, 'friends', 'avant', 'Avant de couper', at(DAY, 10, 0));
  await prefs(u, { types: { friends: { on: false } } });
  ok(await notif(u, 'friends', 'apres', 'Après', at(DAY, 10, 0)) === false, 'type coupé : la notification n’est même pas créée');
  await cron(at(DAY, 10, 2), [u]);
  ok(inbox(u).length === 0, 'type coupé : rien n’est poussé (même ce qui attendait)');

  const a = await mkUser('toutoff'); await subscribe(a);
  await prefs(a, { all_off: true });
  await notif(a, 'friends', 'x', 'Demande', at(DAY, 10, 0));
  const s = await cron(at(DAY, 10, 2), [a]);
  ok(inbox(a).length === 0 && s.allOff === 1 && (await rows(a)).length === 1, '« Tout couper » : rien poussé (la notification reste dans le centre)', s);

  const p = await mkUser('appli'); await subscribe(p);
  await prefs(p, { types: { friends: { channel: 'app' } } });
  await notif(p, 'friends', 'x', 'Demande', at(DAY, 10, 0));
  await cron(at(DAY, 10, 2), [p]);
  await cron(at(DAY, 18, 2), [p]);
  const centre = await rest(p, 'notifications');
  ok(inbox(p).length === 0 && centre.data.length === 1 && !centre.data[0].pushed_at, 'canal « Seulement dans l’appli » : visible dans le centre, jamais poussé', centre.data);

  const r = await mkUser('lue'); await subscribe(r);
  await notif(r, 'friends', 'x', 'Demande', at(DAY, 10, 0));
  const id = (await rows(r))[0].id;
  ok((await rest(r, `notifications?id=eq.${id}`, { method: 'PATCH', body: { read_at: new Date().toISOString() } })).status < 300, 'le site peut marquer sa notification lue');
  await cron(at(DAY, 10, 2), [r]);
  ok(inbox(r).length === 0, 'déjà lue dans l’appli : pas poussée');
}

// ---------------------------------------------------------------------------
//  6. Résumé à l'heure choisie, hebdomadaire le dimanche
// ---------------------------------------------------------------------------
{
  const u = await mkUser('resume'); await subscribe(u);
  await prefs(u, { digest_hour: 19, types: { recaps: { freq: 'daily' } } });
  await notif(u, 'recaps', 'month:2026-11', 'Ton récap est prêt', at(DAY, 10, 0), '#/recaps?ouvrir=month:2026-11');
  await cron(at(DAY, 12, 2), [u]);
  await cron(at(DAY, 18, 47), [u]);
  ok(inbox(u).length === 0, 'regroupé du jour : rien avant l’heure du résumé (19 h)');
  await cron(at(DAY, 19, 2), [u]);
  ok(inbox(u).length === 1 && inbox(u)[0].url === '#/recaps?ouvrir=month:2026-11', 'envoyé à 19 h, ouvre le bon récap', inbox(u));

  const w = await mkUser('hebdo'); await subscribe(w);
  await prefs(w, { types: { goals: { freq: 'weekly' } } }); // résumé à 18 h (défaut)
  await notif(w, 'goals', 'presque:x:2026-12', 'Objectif presque atteint', at(DAY, 10, 0), '#/objectifs');
  await cron(at(DAY, 18, 2), [w]);
  await cron(at('2026-12-05', 18, 2), [w]); // samedi
  await cron(at('2026-12-06', 17, 47), [w]); // dimanche avant 18 h
  ok(inbox(w).length === 0, 'hebdomadaire : rien en semaine ni le dimanche avant l’heure');
  await cron(at('2026-12-06', 18, 2), [w]);
  ok(inbox(w).length === 1 && inbox(w)[0].url === '#/objectifs', 'hebdomadaire : envoyé le dimanche à 18 h', inbox(w));
}

// ---------------------------------------------------------------------------
//  7. Notification test pour chaque type (avec la connexion de l'utilisateur)
// ---------------------------------------------------------------------------
{
  const u = await mkUser('test'); await subscribe(u);
  const call = (who, body) => handler(new Request('http://x', { method: 'POST', headers: { authorization: `Bearer ${who.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }), ENV, { now: at(DAY, 23, 30) }).then((r) => r.json());
  const expected = { series: '#/prochainement', releases: '#/a-voir', friends: '#/amis', recaps: '#/recaps', goals: '#/objectifs', system: '#/reglages' };
  for (const kind of Object.keys(expected)) await call(u, { test: true, kind });
  ok(inbox(u).length === 6 && inbox(u).every((m, i) => m.url === Object.values(expected)[i]), 'test de chaque type reçu tout de suite (même à 23 h 30), chacun vers son écran', inbox(u).map((m) => m.url));
  ok((await logs(u)).length === 0, 'les tests ne comptent pas dans la limite de 10 par jour');
  await prefs(u, { types: { goals: { channel: 'app' } } });
  const t = await call(u, { test: true, kind: 'goals' });
  ok(t.inApp && inbox(u).length === 6 && (await rows(u, '&kind=eq.goals')).length === 1, 'test d’un type « Seulement dans l’appli » : arrive dans le centre, pas sur le téléphone', t);
  const bad = await handler(new Request('http://x', { method: 'POST', headers: { authorization: `Bearer ${u.token}` }, body: '{}' }), ENV);
  ok(bad.status === 400, 'un utilisateur ne peut pas lancer un vrai passage');
  const anon = await handler(new Request('http://x', { method: 'POST', body: '{}' }), ENV);
  ok(anon.status === 403, 'sans connexion ni secret : refusé');
}

// ---------------------------------------------------------------------------
//  8. Aucune notification pour ses propres actions (déclencheurs de la base)
// ---------------------------------------------------------------------------
{
  const a = await mkUser('alice'); const b = await mkUser('bob');
  await rpc(a, 'friend_request', { target_pseudo: b.pseudo });
  ok((await rows(a)).length === 0 && (await rows(b)).length === 1, 'demande d’ami : rien pour moi, une notification pour l’autre');
  await rpc(b, 'friend_accept', { other: a.id });
  ok((await rows(b, '&read_at=is.null')).length === 0 && (await rows(a)).length === 1, 'acceptation : rien pour celui qui accepte, une pour moi');
  await rest(a, 'friend_shares', { method: 'POST', body: { owner: a.id, friend: b.id, shares: { activity: true, notes: true } } });
  await rest(a, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Film commun' } });
  const bi = (await rest(b, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Film commun' } })).data[0];
  await rest(b, 'watchlist', { method: 'POST', body: { item_id: bi.id } });
  const before = (await rows(a)).length;
  await rest(a, 'activity', { method: 'POST', body: { user_id: a.id, kind: 'rated', source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Film commun', rating: 5 } });
  ok((await rows(a)).length === before, 'je note un film : aucune notification pour moi');
  ok((await rows(b, '&ref=like.activite:*')).length === 1, '… mais mon ami (qui l’a dans sa liste) en reçoit une');
}

// ---------------------------------------------------------------------------
//  9. Recherche quotidienne (7 h) : objectif à J-3, nouvel épisode ; envoi raté, abonnement expiré
// ---------------------------------------------------------------------------
{
  const u = await mkUser('scan'); await subscribe(u);
  await rest(u, 'goals', { method: 'POST', body: { user_id: u.id, kind: 'films', period: 'month', target: 10, title: 'Dix films', progress: { period: '2026-12', done: 8, target: 10, streak: 2, ends: '2026-12-31' } } });
  const s1 = await cron(at('2026-12-27', 6, 47), [u]);
  ok(s1.scanned === 0 && (await rows(u)).length === 0, 'avant 7 h : pas de recherche ; J-4 : pas encore de rappel', s1);
  const s2 = await cron(at('2026-12-28', 7, 2), [u]);
  const g = await rows(u, '&kind=eq.goals');
  // la base date la notification à l'heure réelle : on la recale sur la date simulée
  await rest('service', `notifications?user_id=eq.${u.id}`, { method: 'PATCH', body: { created_at: at('2026-12-28', 7, 2).toISOString() } });
  ok(s2.scanned === 1 && g.length === 1 && /Plus que 3 jours : encore 2 films/.test(g[0].body), 'objectif presque atteint à J-3 (8/10)', g);
  const s3 = await cron(at('2026-12-28', 7, 17), [u]);
  ok(s3.scanned === 0, 'recherche une seule fois par jour et par utilisateur', s3);
  await cron(at('2026-12-29', 7, 2), [u]);
  ok((await rows(u, '&kind=eq.goals')).length === 1, 'le rappel d’objectif n’est pas recréé le lendemain');
  ok(inbox(u).length === 0, 'créée à 7 h (heures calmes) : pas encore envoyée');
  await cron(at('2026-12-29', 8, 2), [u]);
  ok(inbox(u).length === 1 && inbox(u)[0].url === '#/objectifs', '… envoyée à 8 h, ouvre les objectifs', inbox(u));

  // série suivie : S01E01 vu, S01E02 sorti aujourd'hui (TVMaze simulé)
  const v = await mkUser('serie'); await subscribe(v);
  const sid = `T${run}`;
  const item = (await rest(v, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: sid, type: 'serie', title: 'Ma série' } })).data[0];
  await rest(v, 'ratings', { method: 'POST', body: { item_id: item.id, season: 1, episode: 1, watched_on: '2026-11-20' } });
  tvmaze.set(sid, [{ season: 1, number: 1, airdate: '2026-11-19', name: 'Un' }, { season: 1, number: 2, airdate: DAY, name: 'Deux' }, { season: 1, number: 3, airdate: '2026-12-10', name: 'Trois' }]);
  await cron(at(DAY, 7, 2), [v]);
  const sv = await rows(v, '&kind=eq.series');
  ok(sv.length === 1 && sv[0].ref === `tvmaze:${sid}:S01E02` && sv[0].title === 'Nouvel épisode · Ma série' && sv[0].url === `#/oeuvre/tvmaze/${sid}`, 'nouvel épisode d’une série suivie détecté (S01E02, pas S01E03 à venir)', sv);
  await cron(at(NEXT, 7, 2), [v]);
  ok((await rows(v, '&kind=eq.series')).length === 1, 'le même épisode n’est pas annoncé deux fois');

  // V7 mission 5 (bug « aucune notification en vrai ») : série notée EN ENTIER (sans épisode) → surveillée aussi ;
  // série seulement dans « À voir » → seulement le début d'une nouvelle saison
  const w = await mkUser('entiere'); await subscribe(w);
  const sidW = `W${run}`, sidL = `L${run}`;
  const whole = (await rest(w, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: sidW, type: 'serie', title: 'Série notée' } })).data[0];
  await rest(w, 'ratings', { method: 'POST', body: { item_id: whole.id, rating: 4, watched_on: '2026-11-20' } });
  const later = (await rest(w, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: sidL, type: 'serie', title: 'Série à voir' } })).data[0];
  await rest(w, 'watchlist', { method: 'POST', body: { item_id: later.id } });
  tvmaze.set(sidW, [{ season: 2, number: 1, airdate: DAY, name: 'Retour' }]);
  tvmaze.set(sidL, [{ season: 3, number: 4, airdate: DAY, name: 'Milieu' }, { season: 4, number: 1, airdate: DAY, name: 'Début' }]);
  await cron(at(DAY, 7, 2), [w]);
  const sw = (await rows(w, '&kind=eq.series')).map((n) => n.ref).sort();
  ok(sw.length === 2 && sw.includes(`tvmaze:${sidW}:S02E01`) && sw.includes(`tvmaze:${sidL}:S04E01`), 'série notée en entier et série « À voir » (début de saison seulement) : annoncées', sw);

  // envoi raté → pas marqué (réessai) ; abonnement expiré (410) → supprimé
  const f = await mkUser('rate'); await subscribe(f);
  await notif(f, 'friends', 'x', 'Demande', at(DAY, 10, 0));
  failing.set(f.id, 500);
  await cron(at(DAY, 10, 2), [f]);
  ok((await rows(f, '&pushed_at=is.null')).length === 1 && (await logs(f)).length === 0, 'envoi raté : la notification n’est pas marquée envoyée');
  failing.delete(f.id);
  await cron(at(DAY, 10, 17), [f]);
  ok(inbox(f).length === 1, '… et repart au passage suivant');
  failing.set(f.id, 410);
  await notif(f, 'friends', 'y', 'Autre', at(DAY, 11, 0));
  await cron(at(DAY, 11, 32), [f]); // plus d'une heure après le précédent
  ok((await rest('service', `push_subscriptions?user_id=eq.${f.id}`)).data.length === 0, 'abonnement expiré (410) supprimé');
}

// ---------------------------------------------------------------------------
//  10. Soir : la série de jours va s'éteindre
// ---------------------------------------------------------------------------
{
  const film = async (u, days) => {
    const item = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: `S${run}${u.id.slice(0, 4)}`, type: 'serie', title: 'Une série' } })).data[0];
    for (const [i, d] of days.entries()) {
      const r = await rest(u, 'ratings', { method: 'POST', body: { item_id: item.id, season: 1, episode: i + 1, watched_on: d } });
      if (r.status !== 201) throw new Error(`note : ${JSON.stringify(r.data)}`);
    }
  };
  const u = await mkUser('flamme'); await subscribe(u);
  await film(u, ['2026-11-30', '2026-12-01', '2026-12-02']); // 3 jours d'affilée jusqu'à la veille de DAY
  await cron(at(DAY, 17, 47), [u]);
  ok((await rows(u, '&kind=eq.streak')).length === 0, 'avant 18 h : pas de rappel de série');
  await cron(at(DAY, 18, 2), [u]);
  const n = await rows(u, '&kind=eq.streak');
  ok(n.length === 1 && n[0].ref === `serie:${DAY}` && /3 jours/.test(`${n[0].title} ${n[0].body}`), 'série de 3 jours sans rien aujourd’hui : rappel le soir', n);
  await rest('service', `notifications?user_id=eq.${u.id}`, { method: 'PATCH', body: { created_at: at(DAY, 18, 2).toISOString(), pushed_at: null } });
  await cron(at(DAY, 19, 17), [u]);
  await cron(at(DAY, 20, 2), [u]);
  const streaks = () => inbox(u).filter((m) => m.url === '#/ce-soir');
  ok(streaks().length === 1 && (await rows(u, '&kind=eq.streak')).length === 1, 'envoyé une seule fois, ouvre « Ce soir »', inbox(u));

  const v = await mkUser('tenue'); await subscribe(v);
  await film(v, ['2026-11-30', '2026-12-01', '2026-12-02', DAY]); // déjà un aujourd'hui
  await cron(at(DAY, 18, 2), [v]);
  ok((await rows(v, '&kind=eq.streak')).length === 0, 'déjà vu quelque chose aujourd’hui : pas de rappel');

  const w = await mkUser('rattrapee'); await subscribe(w);
  await film(w, ['2026-11-30', '2026-12-01', '2026-12-02']);
  await notif(w, 'streak', `serie:${DAY}`, 'Série', at(DAY, 18, 2));
  await film2(w, DAY);
  await cron(at(DAY, 18, 32), [w]);
  ok(inbox(w).every((m) => m.title !== 'Série') && (await rows(w, '&kind=eq.streak'))[0].read_at, 'noté entre-temps : le rappel est annulé', inbox(w));

  async function film2(u, d) {
    const item = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `T${run}${u.id.slice(0, 4)}`, type: 'film', title: 'Un autre' } })).data[0];
    const r = await rest(u, 'ratings', { method: 'POST', body: { item_id: item.id, rating: 4, watched_on: d } });
    if (r.status !== 201) throw new Error(`note : ${JSON.stringify(r.data)}`);
  }
}

// ---------------------------------------------------------------------------
//  11. Rappels de retour (24 / 48 / 72 h après la dernière visite)
// ---------------------------------------------------------------------------
{
  const visit = (u, day) => rest('service', 'daily_visits', { method: 'POST', body: { user_id: u.id, day } });
  const u = await mkUser('retour'); await subscribe(u);
  await visit(u, '2026-12-02'); // la veille de DAY
  const bodies = [];
  for (const [day, expected] of [[DAY, 1], [NEXT, 2], ['2026-12-05', 3], ['2026-12-06', 3]]) {
    await cron(at(day, 18, 2), [u]);
    const n = await rows(u, '&kind=eq.comeback');
    ok(n.length === expected, `${day} : ${expected} rappel(s) de retour au total`, n.map((x) => x.ref));
    if (n.length) bodies.push(n.at(-1).body);
    // datés à la date simulée, pour que la suite les voie anciens
    await rest('service', `notifications?user_id=eq.${u.id}&ref=eq.${encodeURIComponent(n.at(-1).ref)}`, { method: 'PATCH', body: { created_at: at(day, 18, 2).toISOString() } });
  }
  ok(new Set(bodies.slice(0, 3)).size === 3, 'trois textes différents', bodies);

  const v = await mkUser('revenu'); await subscribe(v);
  await visit(v, '2026-12-02');
  await notif(v, 'comeback', 'retour:2026-12-02:1', 'Envie ?', at(DAY, 18, 2));
  await visit(v, DAY); // la personne est revenue
  await cron(at(DAY, 18, 32), [v]);
  ok(inbox(v).length === 0 && (await rows(v, '&kind=eq.comeback'))[0].read_at, 'revenu entre-temps : rappel annulé');

  const c = await mkUser('pasrappel'); await subscribe(c);
  await visit(c, '2026-12-02');
  await prefs(c, { types: { comeback: { on: false }, streak: { on: false } } });
  await cron(at(DAY, 18, 2), [c]);
  ok((await rows(c)).length === 0, 'rappels coupés dans les Réglages : rien n’est même créé');
}

// ---------------------------------------------------------------------------
//  V8 mission 4 : sorties au cinéma (dates TMDB France), recommandations, soirées ciné
// ---------------------------------------------------------------------------
{
  ENV.TMDB_API_KEY = 'faux';
  const u = await mkUser('cine'); await subscribe(u);
  const add = async (id, title, extra = {}) => {
    const item = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${id}`, type: 'film', title, year: 2026, ...extra } })).data[0];
    await rest('service', 'watchlist', { method: 'POST', body: { user_id: u.id, item_id: item.id, added_at: '2026-03-04T10:00:00Z' } });
  };
  await add(7001, 'Dune'); await add(7002, 'Sorti hier'); await add(7003, 'Pas en France'); await add(7004, 'Plus tard'); await add(7005, 'Inconnu de TMDB'); await add(7006, 'Vieux film', { year: 1999 });
  tmdbDays.set('Q7001', DAY); tmdbDays.set('Q7002', '2026-12-02'); tmdbDays.set('Q7003', null); tmdbDays.set('Q7004', '2026-12-30');
  wikidataDays.set('Q7003', DAY); wikidataDays.set('Q7005', DAY);
  await cron(at(DAY, 7, 2), [u]);
  const got = await rows(u, '&kind=eq.releases');
  const by = Object.fromEntries(got.map((x) => [x.title, x]));
  ok(by['Dune sort aujourd’hui']?.body === 'Il est dans ta liste « À voir » depuis mars.' && by['Dune sort aujourd’hui'].url === '#/oeuvre/wikidata/Q7001', '« Dune sort aujourd’hui », dans ma liste depuis mars', got);
  ok(!!by['Sorti hier est au cinéma'], 'sorti hier : « est au cinéma »', Object.keys(by));
  ok(!!by['Inconnu de TMDB sort aujourd’hui'], 'inconnu de TMDB : date de Wikidata');
  ok(got.length === 3, 'rien pour une sortie à l’étranger, plus tard, ou un vieux film', Object.keys(by));
  await rest('service', 'app_secrets?name=eq.NOTIF_SCAN', { method: 'DELETE' });
  await cron(at(NEXT, 7, 2), [u]);
  ok((await rows(u, '&kind=eq.releases')).length === 3, 'le lendemain : pas de deuxième annonce');

  const off = await mkUser('sanscine'); await subscribe(off); await prefs(off, { types: { releases: { on: false } } });
  const it = (await rest(off, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: 'Q7001', type: 'film', title: 'Dune', year: 2026 } })).data[0];
  await rest(off, 'watchlist', { method: 'POST', body: { item_id: it.id } });
  await rest('service', 'app_secrets?name=eq.NOTIF_SCAN', { method: 'DELETE' });
  await cron(at(DAY, 7, 2), [off]);
  ok((await rows(off, '&kind=eq.releases')).length === 0, '« Sorties au cinéma » coupé : rien');
  delete ENV.TMDB_API_KEY;

  const s = await mkUser('soiree'); await subscribe(s);
  await notif(s, 'recos', 'reco:1', 'Léo te recommande Whiplash', at(DAY, 10, 0), '#/oeuvre/wikidata/Q1?reco=1');
  await notif(s, 'soiree', 'soiree:x', 'Soirée ciné de Léo', at(DAY, 10, 1), '#/ce-soir?soiree=x');
  await cron(at(DAY, 10, 2), [s]);
  await cron(at(DAY, 11, 17), [s]);
  ok(inbox(s).map((x) => x.title).join('|') === 'Soirée ciné de Léo|Léo te recommande Whiplash' && inbox(s)[0].url === '#/ce-soir?soiree=x', 'soirée d’abord, puis la recommandation, avec leur écran', inbox(s));
  for (const kind of ['recos', 'soiree']) {
    const r = await handler(new Request('http://x', { method: 'POST', headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ test: true, kind }) }), ENV);
    ok(r.status === 200, `bouton de test : « ${kind} »`, await r.clone().text());
  }
}

// ---------------------------------------------------------------------------
//  V8 mission 7 : très gros compte (la base ne renvoie jamais plus de 1 000 lignes à la fois)
// ---------------------------------------------------------------------------
{
  const u = await mkUser('immense'); await subscribe(u);
  const show = `9${String(Date.now()).slice(-7)}`;
  const item = (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: show, type: 'serie', title: 'Feuilleton' } })).data[0];
  const back = (n) => new Date(Date.parse(`${DAY}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  // 1 150 épisodes vus ; les 3 derniers jours de la série de jours sont dans les toutes dernières lignes
  const seen = Array.from({ length: 1150 }, (_, i) => ({ user_id: u.id, item_id: item.id, season: 1 + Math.floor(i / 50), episode: 1 + (i % 50), watched_on: i < 1147 ? back(60 + (i % 40)) : back(1150 - i) }));
  for (let i = 0; i < seen.length; i += 500) { const r = await rest(u, 'ratings', { method: 'POST', body: seen.slice(i, i + 500) }); if (r.status !== 201) throw new Error(JSON.stringify(r.data)); }
  tvmaze.set(show, [{ season: 23, number: 50, name: 'Déjà vu', airdate: back(1) }]);
  await cron(at(DAY, 18, 2), [u]);
  ok((await rows(u, '&kind=eq.series')).length === 0, '1 150 épisodes vus : le dernier, déjà vu, n’est pas annoncé', await rows(u, '&kind=eq.series'));
  const n = await rows(u, '&kind=eq.streak');
  ok(n.length === 1 && /3 jours/.test(`${n[0].title} ${n[0].body}`), '… et la série de 3 jours est bien vue', n);
}

phone.close();
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
