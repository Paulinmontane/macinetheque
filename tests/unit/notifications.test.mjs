// Tests des notifications (V5) contre la pile Supabase LOCALE de test (jamais les vraies données) :
// regroupement, heures calmes, limite de 3 par jour, doublons, types coupés, « Tout couper »,
// canal « app », résumé quotidien, hebdomadaire, test par type, aucune notification pour ses propres actions.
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
const phone = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const uid = req.url.slice(1);
  if (failing.has(uid)) { res.writeHead(failing.get(uid)); return res.end(); }
  try { (received.get(uid) || received.set(uid, []).get(uid)).push(await decrypt(uid, new Uint8Array(Buffer.concat(chunks)))); } catch (error) { console.log('déchiffrement impossible', error.message); }
  res.writeHead(201); res.end();
}).listen(0);
const PORT = phone.address().port;
// les abonnements doivent être en https:// : on les redirige vers le serveur local en http
const realFetch = globalThis.fetch;
const tvmaze = new Map(); // id de série → épisodes simulés (TVMaze n'est pas appelé pour de vrai)
globalThis.fetch = (url, init) => {
  const s = String(url);
  if (s.startsWith(`https://localhost:${PORT}/`)) return realFetch(s.replace('https://', 'http://'), init);
  const m = s.match(/^https:\/\/api\.tvmaze\.com\/shows\/([^/]+)\/episodes/);
  if (m) return Promise.resolve(new Response(JSON.stringify(tvmaze.get(decodeURIComponent(m[1])) || []), { status: 200 }));
  return realFetch(url, init);
};

const keysOf = new Map(); // user_id → { pair, ua, auth }
async function subscribe(u) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ua = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  keysOf.set(u.id, { pair, ua, auth });
  const r = await rest('service', 'push_subscriptions', { method: 'POST', body: { endpoint: `https://localhost:${PORT}/${u.id}`, user_id: u.id, p256dh: bytesToB64u(ua), auth: bytesToB64u(auth) } });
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
//  1. 5 événements → UN seul envoi
// ---------------------------------------------------------------------------
{
  const u = await mkUser('grp'); await subscribe(u);
  for (let i = 1; i <= 5; i++) await notif(u, 'friends', `ami-${i}`, `Ami ${i} a noté un film`, at(DAY, 10, 0), `#/profil/x${i}`);
  const s = await cron(at(DAY, 10, 17), [u]);
  ok(inbox(u).length === 1, '5 nouveautés d’amis → un seul envoi', inbox(u));
  ok(inbox(u)[0]?.title === '5 nouveautés de tes amis', 'titre « 5 nouveautés de tes amis »', inbox(u)[0]?.title);
  ok(inbox(u)[0]?.url === '#/amis', 'l’envoi groupé ouvre l’écran Amis', inbox(u)[0]?.url);
  ok((await rows(u, '&pushed_at=is.null')).length === 0 && (await logs(u))[0]?.items === 5, 'les 5 sont marquées envoyées, push_log = 1 envoi de 5', s);

  const m = await mkUser('mix'); await subscribe(m);
  const kinds = ['friends', 'friends', 'series', 'releases', 'recaps'];
  for (const [i, k] of kinds.entries()) await notif(m, k, `mix-${i}`, `Événement ${i}`, at(DAY, 10, 0));
  await cron(at(DAY, 10, 17), [m]);
  ok(inbox(m).length === 1 && inbox(m)[0].title === '5 nouveautés' && inbox(m)[0].url === '#/notifications', 'types mélangés → « 5 nouveautés », ouvre le centre de notifications', inbox(m));

  const one = await mkUser('one'); await subscribe(one);
  await notif(one, 'series', 'tvmaze:1:S01E02', 'Nouvel épisode · Dark', at(DAY, 10, 0), '#/oeuvre/tvmaze/1');
  await cron(at(DAY, 10, 17), [one]);
  ok(inbox(one)[0]?.title === 'Nouvel épisode · Dark' && inbox(one)[0]?.url === '#/oeuvre/tvmaze/1', 'une seule notification : son titre et son écran (la fiche de la série)', inbox(one));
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
//  3. Au plus 3 envois par jour ; le 3e reprend ce qui devait partir aujourd'hui
// ---------------------------------------------------------------------------
{
  const u = await mkUser('limite'); await subscribe(u);
  await prefs(u, { types: { series: { freq: 'daily' } } });
  for (const h of [9, 10, 11, 12, 13]) {
    await notif(u, 'friends', `l${h}`, `Ami ${h}`, at(DAY, h, 0));
    if (h === 10) await notif(u, 'series', 'tvmaze:9:S01E01', 'Nouvel épisode', at(DAY, 10, 30)); // résumé de 18 h
    await cron(at(DAY, h, 2), [u]);
  }
  ok(inbox(u).length === 3 && (await logs(u)).length === 3, 'au plus 3 envois dans la journée', inbox(u).map((m) => m.title));
  ok(inbox(u)[2]?.title === '2 nouveautés', 'le 3e envoi reprend aussi le résumé du jour (série en « regroupé du jour »)', inbox(u)[2]);
  await cron(at(DAY, 18, 2), [u]);
  ok(inbox(u).length === 3, 'limite atteinte : plus rien même à l’heure du résumé');
  await cron(at(NEXT, 8, 2), [u]);
  ok(inbox(u).length === 4 && inbox(u)[3].title === '2 nouveautés de tes amis', 'le lendemain matin : ce qui attendait part en un envoi', inbox(u)[3]);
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
  ok((await logs(u)).length === 0, 'les tests ne comptent pas dans la limite de 3 par jour');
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
  await cron(at(DAY, 11, 2), [f]);
  ok((await rest('service', `push_subscriptions?user_id=eq.${f.id}`)).data.length === 0, 'abonnement expiré (410) supprimé');
}

phone.close();
console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
