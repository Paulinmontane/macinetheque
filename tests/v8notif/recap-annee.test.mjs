// Notification « Ton récap 2026 est prêt » : passage du 31 décembre 2026 au 1er janvier 2027, 7 h à Paris.
// Contre la pile Supabase LOCALE de test (jamais les vraies données), sans navigateur, avec un faux service push.
//   KEYS_FILE=<dossier de la pile>/keys.env node tests/v8notif/recap-annee.test.mjs
import { user, rest, rpc, env, check, done } from '../social/lib.mjs';
import handler from '../../supabase/functions/send-notifications/handler.js';
import { generateVapidKeys } from '../../supabase/functions/_shared/webpush.js';

const J = (x) => JSON.stringify(x);
const run = Date.now().toString(36).slice(-6);

// ---------------------------------------------------------------------------
//  Outils : comptes, faux téléphone, faux TVMaze, passage simulé de la fonction
// ---------------------------------------------------------------------------
const KEYS = await generateVapidKeys();
const ENV = { SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: env.ANON, SUPABASE_SERVICE_ROLE_KEY: env.SERVICE, CRON_SECRET: 'cron-social', VAPID_PUBLIC_KEY: KEYS.publicKey, VAPID_PRIVATE_KEY: KEYS.privateKey, PUSH_EXTRA_HOSTS: 'push.social.test', TMDB_API_KEY: 'x' };
const tvmaze = {}; // « shows/<id>/episodes » ou « alternatelists/<id>/alternateepisodes » → réponse
const real = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const s = String(url);
  if (s.startsWith('http://localhost')) return real(url, init);
  if (s.startsWith('https://push.social.test/')) return Promise.resolve(new Response('', { status: 201 }));
  const path = /^https:\/\/api\.tvmaze\.com\/([^?]+)/.exec(s)?.[1];
  return Promise.resolve(path in tvmaze ? new Response(J(tvmaze[path])) : new Response('{}', { status: 404 }));
};
async function mk(name) {
  const u = await user(`${name}-${run}@test.local`);
  u.pseudo = `${name}_${run}`;
  await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } });
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  await rest(u, 'push_subscriptions', { method: 'POST', body: { endpoint: `https://push.social.test/${u.pseudo}`, user_id: u.id, p256dh, auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), tz: 'Europe/Paris' } });
  return u;
}
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', type: 'film', source_id: `Q${Math.floor(Math.random() * 1e9)}`, title: 'Film', ...o } })).data[0];
const note = (u, i, o) => rest(u, 'ratings', { method: 'POST', body: { item_id: i.id, rating: 4, ...o } });
const debut = new Date(Date.now() - 5000).toISOString();
async function passage(now, users) {
  const r = await handler(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': 'cron-social' }, body: '{}' }), ENV, { now: new Date(now), users: users.map((u) => u.id) });
  // la base date les notifications de l'heure réelle : on les remet à l'heure simulée
  await rest('service', `notifications?user_id=in.(${users.map((u) => u.id)})&created_at=gte.${debut}&created_at=lte.${new Date(Date.now() + 5000).toISOString()}`, { method: 'PATCH', body: { created_at: now } });
  return r.json();
}
const notifs = async (u, extra = '') => (await rest(u, `notifications?select=kind,ref,title,body,pushed_at,read_at&order=id${extra}`)).data;
const sent = async (u) => (await rest('service', `push_log?select=sent_at,title&user_id=eq.${u.id}&order=sent_at`)).data;

// ---------------------------------------------------------------------------
//  Passage du 31 décembre 2026 au 1er janvier 2027, 7 h à Paris (6 h UTC)
// ---------------------------------------------------------------------------
{
  // A : « Ton année ciné » activée, version « en cours » ouverte en décembre ; B : option désactivée (défaut) ;
  // C : activée, version définitive déjà ouverte le 1er janvier à 0 h 10 ; D : activée, jamais ouvert
  const [A, B, C, D] = [await mk('ran_a'), await mk('ran_b'), await mk('ran_c'), await mk('ran_d')];
  const ouvert = { [A.id]: '2026-12-31T22:59:00Z', [C.id]: '2026-12-31T23:10:00Z' };
  for (const u of [A, B, C, D]) {
    await note(u, await item(u, { title: 'Dune', year: 2021 }), { watched_on: '2026-12-05' });
    if (u !== B) await rest(u, 'user_settings', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: u.id, prefs: { year_recap: true } } });
    if (ouvert[u.id]) await rest('service', 'recaps', { method: 'POST', body: { user_id: u.id, kind: 'year', period: '2026', data: {}, signature: 'x', seen_at: ouvert[u.id] } });
  }
  const refs = async (u) => (await notifs(u, '&kind=eq.recaps')).map((n) => n.ref).join(' ');
  await passage('2026-12-31T06:02:00Z', [A, B, C, D]); await passage('2027-01-01T05:58:00Z', [A, B, C, D]); // 31 décembre 7 h 02, 1er janvier 6 h 58
  check('31 décembre et 1er janvier avant 7 h : aucun récap annoncé', !(await refs(A)) && !(await refs(D)), [await refs(A), await refs(D)]);
  await passage('2027-01-01T06:02:00Z', [A, B, C, D]);
  check('1er janvier 7 h : récap de l’année annoncé même si la version « en cours » a été ouverte en décembre', await refs(A) === 'month:2026-12 year:2026', await refs(A));
  check('… et à qui ne l’a jamais ouvert', await refs(D) === 'month:2026-12 year:2026', await refs(D));
  check('… mais pas si « Ton année ciné » n’est pas activé (seulement le mois)', await refs(B) === 'month:2026-12', await refs(B));
  check('… ni si la version définitive est déjà ouverte', await refs(C) === 'month:2026-12', await refs(C));
  for (const t of ['2027-01-01T07:02:00Z', '2027-01-01T09:02:00Z', '2027-01-02T07:02:00Z', '2027-01-02T09:02:00Z', '2027-01-03T07:02:00Z']) await passage(t, [A, B]);
  const day = async (u) => (await sent(u)).filter((l) => /récap/.test(l.title)).map((l) => `${l.sent_at.slice(0, 10)} ${l.title}`).join(' | ');
  check('envois : décembre le 1er, l’année le 2, une seule fois', await day(A) === '2027-01-01 Ton récap est prêt | 2027-01-02 Ton récap 2026 est prêt', await day(A));
  check('option désactivée : seulement décembre', await day(B) === '2027-01-01 Ton récap est prêt', await day(B));
}
{
  // début décembre : la version « en cours » suit la même option
  const [A, B] = [await mk('dec_a'), await mk('dec_b')];
  for (const u of [A, B]) await note(u, await item(u), { watched_on: '2026-10-05' });
  await rest(A, 'user_settings', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, prefs: { year_recap: true } } });
  await passage('2026-12-01T06:02:00Z', [A, B]);
  const [a, b] = [await notifs(A), await notifs(B)];
  check('1er décembre : « Ton récap 2026 » seulement avec l’option', a.some((n) => n.ref === 'year:2026:en-cours') && !b.length, J([a, b]));
}

done();
