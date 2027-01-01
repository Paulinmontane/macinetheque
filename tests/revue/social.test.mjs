// Relecture de décembre 2026, partie « social » : notifications, objectifs, dates à l'heure de Paris, badges.
// Contre la pile Supabase LOCALE de test (jamais les vraies données), sans navigateur, avec un faux service push.
//   KEYS_FILE=<dossier de la pile>/keys.env node tests/revue/social.test.mjs
import { user, rest, rpc, env, check, done } from '../social/lib.mjs';
import * as fn from '../../supabase/functions/send-notifications/handler.js';
import { generateVapidKeys } from '../../supabase/functions/_shared/webpush.js';
import * as core from '../../js/stats/core.js';
import { computeBadges, badgesOfYear } from '../../js/badges.js';

const { default: handler, freshEpisodes, followInfo, seriesOfDay, inNumbering } = fn;
const J = (x) => JSON.stringify(x);
const run = Date.now().toString(36).slice(-6);

// ---------------------------------------------------------------------------
//  Outils : comptes, faux téléphone, faux TVMaze, passage simulé de la fonction
// ---------------------------------------------------------------------------
const KEYS = await generateVapidKeys();
const ENV = { SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: env.ANON, SUPABASE_SERVICE_ROLE_KEY: env.SERVICE, CRON_SECRET: 'cron-social', VAPID_PUBLIC_KEY: KEYS.publicKey, VAPID_PRIVATE_KEY: KEYS.privateKey, PUSH_EXTRA_HOSTS: 'push.social.test', TMDB_API_KEY: 'x' };
const tmdb = {}; // chemin de l'API TMDB (« movie/<id>/release_dates ») → réponse
const tvmaze = {}; // « shows/<id>/episodes » ou « alternatelists/<id>/alternateepisodes » → réponse
const real = globalThis.fetch;
globalThis.fetch = (url, init) => {
  const s = String(url);
  if (s.startsWith('http://localhost')) return real(url, init);
  if (s.startsWith('https://push.social.test/')) return Promise.resolve(new Response('', { status: 201 }));
  const film = /^https:\/\/api\.themoviedb\.org\/3\/([^?]+)/.exec(s)?.[1];
  if (film in tmdb) return Promise.resolve(new Response(J(tmdb[film])));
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
const dire = console.log;
async function passage(now, users) {
  console.log = () => {}; // (journal de la fonction)
  const r = await handler(new Request('http://x/', { method: 'POST', headers: { 'x-cron-secret': 'cron-social' }, body: '{}' }), ENV, { now: new Date(now), users: users.map((u) => u.id) }).finally(() => { console.log = dire; });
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

// ---------------------------------------------------------------------------
//  Compte suspendu : plus rien
// ---------------------------------------------------------------------------
{
  const [S, T] = [await mk('susp'), await mk('actif')];
  for (const u of [S, T]) for (const d of ['12', '13', '14']) await note(u, await item(u), { watched_on: `2026-12-${d}` });
  await rest('service', 'account_bans', { method: 'POST', body: { user_id: S.id } });
  await passage('2026-12-15T17:30:00Z', [S, T]); await passage('2026-12-15T17:45:00Z', [S, T]);
  check('suspendu : ni notification ni envoi', !(await notifs(S)).length && !(await sent(S)).length, J(await sent(S)));
  check('… et les autres comptes les reçoivent', (await sent(T)).length === 1, J(await sent(T)));
  await rest('service', `account_bans?user_id=eq.${S.id}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
//  Plus de 60 séries suivies : chacune son tour
// ---------------------------------------------------------------------------
{
  const list = (n) => Array.from({ length: n }, (_, i) => i);
  const over = (n, days) => new Set(days.flatMap((d) => seriesOfDay(list(n), d))).size;
  const days = ['2026-12-30', '2026-12-31', '2027-01-01'];
  check('60 séries ou moins : toutes, chaque jour', over(60, days.slice(0, 1)) === 60 && !seriesOfDay([], days[0]).length);
  check('70, 121 et 180 séries : toutes vues en 3 jours, à cheval sur l’année', over(70, days) === 70 && over(121, days) === 121 && over(180, days) === 180, J([over(70, days), over(121, days), over(180, days)]));
  check('jamais plus de 60 par jour', days.every((d) => seriesOfDay(list(175), d).length <= 60));
  const U = await mk('soixante');
  const rows = (await rest(U, 'items', { method: 'POST', prefer: 'return=representation', body: list(70).map((i) => ({ source: 'tvmaze', type: 'serie', source_id: String(990000 + i), title: `Série ${i}` })) })).data;
  await rest(U, 'ratings', { method: 'POST', body: rows.map((x) => ({ item_id: x.id, season: 1, episode: 1, rating: 4, watched_on: '2026-12-01' })) });
  for (const x of rows) tvmaze[`shows/${x.source_id}/episodes`] = [{ id: 1, season: 1, number: 1, airdate: '2026-11-01' }, { id: 2, season: 1, number: 2, airdate: '2026-12-26', name: 'Suite' }];
  for (const d of ['26', '27', '28']) await passage(`2026-12-${d}T06:05:00Z`, [U]);
  const n = (await notifs(U, '&kind=eq.series')).length;
  check('70 séries, un nouvel épisode chacune : toutes annoncées', n === 70, n);
}

// ---------------------------------------------------------------------------
//  Objectif presque atteint : revérifié avant l'envoi, temps en heures
// ---------------------------------------------------------------------------
{
  const prog = (doneN, target, period = '2026-12') => ({ period, done: doneN, target, streak: 0, ends: '2026-12-31' });
  const goal = async (u, o) => (await rest(u, 'goals', { method: 'POST', prefer: 'return=representation', body: { user_id: u.id, period: 'month', ...o } })).data[0];
  const G = await mk('presque');
  await rest('service', 'notification_prefs', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: G.id, types: { goals: { freq: 'daily' } } } }); // « résumé du jour » : préparé à 7 h, envoyé à 18 h
  const films = await goal(G, { kind: 'films', target: 10, progress: prog(9, 10) });
  const temps = await goal(G, { kind: 'minutes', target: 3000, progress: prog(2500, 3000) });
  const retire = await goal(G, { kind: 'episodes', target: 20, progress: prog(15, 20) });
  await passage('2026-12-28T06:05:00Z', [G]);
  const avant = await notifs(G);
  check('trois objectifs presque atteints : trois notifications préparées', avant.length === 3, J(avant));
  const body = avant.find((n) => n.ref.includes(temps.id))?.body || '';
  check('objectif de temps annoncé en heures', body.includes('encore 8 h 20 pour') && body.includes('(41 h 40 sur 50 h)'), body);
  await rest(G, `goals?id=eq.${films.id}`, { method: 'PATCH', body: { progress: prog(10, 10) } }); // vu dans la journée
  await rest(G, `goals?id=eq.${retire.id}`, { method: 'PATCH', body: { archived_at: '2026-12-28T12:00:00Z' } });
  await passage('2026-12-28T17:05:00Z', [G]);
  const etat = Object.fromEntries((await notifs(G)).map((n) => [n.ref.split(':')[1], !!n.pushed_at]));
  check('atteint ou retiré entre-temps : pas envoyé ; l’autre l’est', etat[films.id] === false && etat[retire.id] === false && etat[temps.id] === true, J(etat));

  // 31 décembre → 1er janvier : l'objectif 2026 non atteint n'est plus annoncé en 2027
  const N = await mk('nouvelan');
  await rest('service', 'notification_prefs', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: N.id, types: { goals: { freq: 'daily' } } } });
  await goal(N, { kind: 'films', period: 'year', target: 50, progress: prog(48, 50, '2026') });
  await rest('service', 'notifications', { method: 'POST', body: { user_id: N.id, kind: 'goals', ref: `presque:${(await rest(N, 'goals?select=id')).data[0].id}:2026`, title: 'Objectif presque atteint', body: 'x', created_at: '2026-12-31T18:00:00Z' } });
  await passage('2027-01-01T17:05:00Z', [N]);
  check('1er janvier : « presque atteint » de 2026 n’est plus envoyé', !(await sent(N)).length, J(await sent(N)));
  await rest('service', 'notifications', { method: 'POST', body: { user_id: N.id, kind: 'goals', ref: `reached:${films.id}:2026`, title: 'Objectif atteint', body: 'x', created_at: '2027-01-01T10:00:00Z' } });
  await passage('2027-01-01T18:10:00Z', [N]);
  check('… mais « Objectif atteint » l’est toujours', (await sent(N)).length === 1, J(await sent(N)));
}

// ---------------------------------------------------------------------------
//  Numérotation choisie (« alt:17 ») : épisode déjà vu, numéro du site
// ---------------------------------------------------------------------------
{
  const eps = [{ id: 1, season: 1, number: 12, airdate: '2026-12-01' }, { id: 2, season: 2, number: 1, airdate: '2026-12-25', name: 'Retour' }, { id: 3, season: 2, number: 2, airdate: '2026-12-25', name: 'Suite' }, { id: 4, season: 2, number: 3, airdate: '2026-12-25', name: 'Fin' }];
  const alt = [{ season: 1, number: 12, _embedded: { episodes: [{ id: 1 }] } }, { season: 1, number: 13, _embedded: { episodes: [{ id: 2 }] } }, { season: 1, number: 14, _embedded: { episodes: [{ id: 3 }] } }]; // le dernier épisode n'est pas encore dans la liste
  const seen = followInfo([{ season: 1, episode: 12 }, { season: 1, episode: 13 }], false);
  const fresh = freshEpisodes(inNumbering(eps, alt), seen, '2026-12-25').map((e) => e.id).join();
  check('épisode déjà vu sous un autre numéro : pas « nouveau »', fresh === '3,4', fresh);
  const U = await mk('numeros');
  const add = async (id, numbering) => {
    const s = await item(U, { source: 'tvmaze', type: 'serie', source_id: id, title: `Anime ${id}` });
    if (numbering) await rest(U, `items?id=eq.${s.id}`, { method: 'PATCH', body: { numbering } });
    for (const episode of [12, 13]) await note(U, s, { season: 1, episode, watched_on: '2026-12-20' });
  };
  for (const id of ['881', '882', '883', '884']) tvmaze[`shows/${id}/episodes`] = id === '882' ? eps.slice(0, 3) : eps.slice(0, 4);
  tvmaze['alternatelists/17/alternateepisodes'] = alt;
  tvmaze['alternatelists/18/alternateepisodes'] = alt;
  await add('881'); await add('882', 'alt:17'); await add('883', 'alt:18'); await add('884', 'alt:404'); // 404 : liste introuvable
  await passage('2026-12-25T06:05:00Z', [U]);
  const n = Object.fromEntries((await notifs(U, '&kind=eq.series')).map((x) => [x.ref.split(':')[1], x]));
  check('numérotation d’origine : comme avant', n['881']?.body === 'S02E01, S02E02, S02E03 sont sortis.' && n['881'].title === 'Nouvelle saison · Anime 881', J(n['881']));
  check('numérotation choisie : le numéro du site, sans l’épisode déjà vu', n['882']?.body === 'S01E14 « Suite » est sorti le 25/12/2026.' && n['882'].title === 'Nouvel épisode · Anime 882', J(n['882']));
  check('un épisode pas encore dans la liste : annoncé sans numéro', n['883']?.body === '2 épisodes sont sortis.' && n['883'].title === 'Nouveaux épisodes · Anime 883', J(n['883']));
  check('liste introuvable : annoncé sans numéro', n['884']?.body === '3 épisodes sont sortis.', J(n['884']));
  await passage('2026-12-26T06:05:00Z', [U]);
  const encore = (await notifs(U, '&kind=eq.series')).length;
  check('rien n’est annoncé deux fois le lendemain', encore === 4, encore);
}

// ---------------------------------------------------------------------------
//  Sortie au cinéma : chaque compte a sa propre fiche TMDB du film
// ---------------------------------------------------------------------------
{
  const sortie = (jour) => ({ results: [{ iso_3166_1: 'FR', release_dates: [{ type: 3, release_date: `${jour}T00:00:00.000Z` }] }] });
  tmdb['movie/101/release_dates'] = sortie('2027-03-10');
  tmdb['movie/102/release_dates'] = sortie('2027-09-01');
  const [A, B] = (await Promise.all([mk('sor_a'), mk('sor_b')])).sort((x, y) => (x.id < y.id ? -1 : 1)); // (traités dans cet ordre)
  const source_id = `Q77${Date.now() % 1e7}`;
  for (const [u, id] of [[A, 101], [B, 102]]) {
    const f = await item(u, { title: 'Attendu', year: 2027, source_id });
    await rest(u, 'watchlist', { method: 'POST', body: { item_id: f.id } });
    await rest(u, 'item_tmdb', { method: 'POST', body: { item_id: f.id, tmdb_id: id } });
  }
  await passage('2027-03-10T09:00:00Z', [A, B]);
  const de = async (u) => (await notifs(u, '&kind=eq.releases')).map((n) => n.title).join();
  check('film attendu : annoncé à qui sa fiche dit « aujourd’hui », pas à l’autre', /Attendu/.test(await de(A)) && !(await de(B)), J([await de(A), await de(B)]));
}

// ---------------------------------------------------------------------------
//  Dates à l'heure de Paris : objectifs et badges créés entre minuit et 1 h
// ---------------------------------------------------------------------------
{
  const jour = core.dayInParis || ((v) => String(v || '').slice(0, 10));
  check('0 h 30 le 1er janvier à Paris est bien le 1er janvier', jour('2026-12-31T23:30:00+00:00') === '2027-01-01' && jour('2026-12-31T22:59:59Z') === '2026-12-31', jour('2026-12-31T23:30:00+00:00'));
  check('… l’été aussi (deux heures d’écart), et sans date ou avec un simple jour', jour('2026-07-14T22:10:00Z') === '2026-07-15' && jour('2026-12-31') === '2026-12-31' && jour(null) === '' && jour(undefined) === '');
  const film = (n, date, extra = {}) => [{ id: `f${n}`, type: 'film', title: `F${n}`, duration_minutes: 100, genres: [], countries: [] }, { id: `r${n}`, item_id: `f${n}`, season: null, episode: null, rating: 4, watched_on: date, created_at: '2026-12-20T12:00:00Z', ...extra }];
  const set = (list) => ({ items: new Map(list.map(([i]) => [i.id, i])), ratings: list.map(([, r]) => r) });
  const { items, ratings } = set([film(1, '2026-12-20')]);
  const data = core.viewingsOf(items, ratings, 901);
  const past = (period, created_at, today) => core.goalStatus({ kind: 'films', target: 50, period, created_at }, data, today).history.map((h) => h.key).join();
  check('objectif de 2027 créé le 1er janvier à 0 h 30 : 2026 n’est pas « manqué »', past('year', '2026-12-31T23:30:00+00:00', '2027-01-01') === '', past('year', '2026-12-31T23:30:00+00:00', '2027-01-01'));
  check('… pareil par mois, semaine et jour', !past('month', '2026-12-31T23:30:00+00:00', '2027-01-01') && !past('week', '2026-12-27T23:30:00+00:00', '2026-12-28') && !past('day', '2026-12-24T23:30:00+00:00', '2026-12-25'));
  check('objectif créé le 31 décembre à 23 h 30 : 2026 dans l’historique le 1er janvier', past('year', '2026-12-31T22:30:00+00:00', '2027-01-01') === '2026', past('year', '2026-12-31T22:30:00+00:00', '2027-01-01'));
  check('objectif sans date de création : pas d’historique', past('year', null, '2027-01-01') === '');

  const nuit = set([film(2, null, { created_at: '2026-12-31T23:30:00+00:00' })]);
  const premiere = computeBadges(nuit.items, nuit.ratings, { rev: 902, today: '2027-01-01' }).find((b) => b.id === 'premiere-note');
  check('badge d’une note sans date, à 0 h 30 : daté du 1er janvier', premiere.dates[0] === '2027-01-01', premiere.dates[0]);
}

done();
