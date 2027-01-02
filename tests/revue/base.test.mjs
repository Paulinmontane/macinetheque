// Revue complète (janvier 2027), partie base : migration_v8_revue.sql.
// Pile LOCALE seulement, comptes de test. Lancer : KEYS_FILE=… node tests/revue/base.test.mjs
import { execFileSync } from 'node:child_process';
const { user, rest, rpc, check, done } = await import('../social/lib.mjs');
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGPASSWORD: 'postgres' } }).trim();
const J = JSON.stringify;
const run = Date.now().toString(36).slice(-6);
let k = 0;
const mk = async (n) => { const u = await user(`rb${n}-${run}@test.local`); u.pseudo = `rb${n}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const friends = async (a, b) => { await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id }); };
const share = (a, b, shares) => rest(a, 'friend_shares', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { owner: a.id, friend: b.id, shares } });
const unfriend = (a, b) => rest(a, `friendships?or=(and(requester.eq.${a.id},addressee.eq.${b.id}),and(requester.eq.${b.id},addressee.eq.${a.id}))`, { method: 'DELETE' });
const item = async (u, o = {}) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', type: 'film', source_id: `Q8${Date.now() % 1e8}${k += 1}`, title: 'Film', year: 2020, ...o } })).data[0];
const note = (u, i, o) => rest(u, 'ratings', { method: 'POST', body: { item_id: i.id, rating: 4, ...o } });
const notifs = async (u) => (await rest(u, 'notifications?select=kind,ref,title,body&order=id')).data;
const ALL = Object.fromEntries(['notes', 'comments', 'watchlist', 'stats', 'progress', 'recent', 'goals', 'lists', 'activity'].map((x) => [x, true]));
const ban = (u) => sql(`update auth.users set banned_until='2999-12-31' where id='${u.id}'`);
const act = async (u) => (await rest(u, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { user_id: u.id, kind: 'rated', source: 'wikidata', source_id: 'Q1', type: 'film', title: 'Vu', rating: 4 } })).data?.[0];
const month = () => { const d = new Date(); return [new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1)).toISOString().slice(0, 10), new Date(Date.UTC(d.getFullYear(), d.getMonth() + 1, 0)).toISOString().slice(0, 10)]; };
const challenge = async (u, title = 'Défi') => (await rest(u, 'challenges', { method: 'POST', prefer: 'return=representation', body: { owner: u.id, title, kind: 'films', starts_on: month()[0], ends_on: month()[1] } })).data[0];
const member = (u, c, who, status = 'invited') => rest(u, 'challenge_members', { method: 'POST', prefer: 'return=minimal', body: { challenge_id: c.id, user_id: who.id, status } });

console.log('— 1. œuvre d’un ami');
{
  const [A, B] = await Promise.all([mk('a'), mk('b')]); await friends(A, B);
  const f = await item(A); await note(A, f, { comment: 'SECRET', watched_on: '2026-12-01' });
  const see = async (shares) => { await share(A, B, shares); return (await rpc(B, 'friend_work', { target: A.id, work_source: 'wikidata', work_id: f.source_id })).data; };
  const c = await see({ comments: true, recent: true });
  check('commentaires partagés sans les notes : pas de commentaire', c?.ratings?.length === 1 && c.ratings[0].comment === null && c.ratings[0].watched_on === '2026-12-01', J(c?.ratings));
  const d = await see({ comments: true, notes: true });
  check('notes + commentaires : tout s’affiche', d?.ratings?.[0]?.comment === 'SECRET' && Number(d.ratings[0].rating) === 4, J(d?.ratings));
  check('seulement « À voir » : rien pour une œuvre qui n’y est pas', await see({ watchlist: true }) === null);
  await rest(A, 'watchlist', { method: 'POST', body: { item_id: f.id } });
  const w = await see({ watchlist: true });
  check('… et l’œuvre si elle y est, sans note', w?.in_watchlist === true && !w.ratings.length, J(w));
}

console.log('— 2. ami retiré, bloqué, demande annulée');
{
  const [A, B, C, D] = await Promise.all([mk('c'), mk('d'), mk('e'), mk('f')]);
  await friends(A, B); await share(B, A, ALL); await share(A, B, ALL);
  const list = (await rest(A, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: A.id, name: 'Noël' } })).data[0];
  const shared = await rest(A, 'list_members', { method: 'POST', prefer: 'return=minimal', body: { list_id: list.id, user_id: B.id } });
  const members = () => sql(`select count(*) from public.list_members where list_id='${list.id}'`);
  check('liste partagée au départ', shared.status === 201 && members() === '1', J(shared));
  await rpc(C, 'friend_request', { target_pseudo: A.pseudo });
  const a = await act(A); await rest(B, 'activity_comments', { method: 'POST', body: { activity_id: a.id, user_id: B.id, body: 'coucou' } });
  await rpc(B, 'recommend_work', { p_friends: [A.id], p_work: { source: 'wikidata', source_id: 'Q55', type: 'film', title: 'Tenet' }, p_message: null });
  const before = (await notifs(A)).map((n) => n.ref.split(':')[0]).sort().join();
  check('A a reçu : demande de C, commentaire et recommandation de B', ['demande', 'commentaire', 'reco'].every((x) => before.includes(x)), before);
  await unfriend(C, A);
  check('demande annulée : sa notification part', !(await notifs(A)).some((n) => n.ref.startsWith('demande')), J(await notifs(A)));
  await rest(A, 'blocks', { method: 'POST', body: { blocker: A.id, blocked: B.id } });
  check('ami bloqué : ses notifications en attente partent', !(await notifs(A)).some((n) => /commentaire|reco/.test(n.ref)), J(await notifs(A)));
  check('… et la liste n’est plus partagée avec lui', members() === '0', members());
  await rest(A, `blocks?blocked=eq.${B.id}`, { method: 'DELETE' }); await friends(A, B);
  check('redevenus amis : la liste ne revient pas toute seule', members() === '0');
  await friends(A, D); await share(D, A, ALL);
  check('un autre ami n’est pas touché', sql(`select count(*) from public.friend_shares where owner='${D.id}'`) === '1');
}

console.log('— 3. demandes croisées');
{
  const [A, B] = await Promise.all([mk('g'), mk('h')]);
  const r = await Promise.all([rpc(A, 'friend_request', { target_pseudo: B.pseudo }), rpc(B, 'friend_request', { target_pseudo: A.pseudo })]);
  const rows = () => sql(`select string_agg(status, ',') from public.friendships where '${A.id}' in (requester, addressee)`);
  check('deux demandes au même instant : une seule ligne', ['pending', 'accepted'].includes(rows()), `${rows()} ${J(r.map((x) => x.data))}`);
  await rpc(A, 'friend_accept', { other: B.id }); await rpc(B, 'friend_accept', { other: A.id });
  check('… et amis après « Accepter »', rows() === 'accepted', rows());
}

console.log('— 4. suspendu ou bloqué : invisible');
{
  const [A, B, C, E] = await Promise.all([mk('i'), mk('j'), mk('k'), mk('l')]);
  for (const u of [B, C, E]) await friends(A, u);
  for (const u of [B, C]) await share(A, u, ALL);
  const c = await challenge(A); await member(A, c, A, 'joined'); await member(A, c, B); await member(A, c, C);
  const a = await act(A);
  for (const u of [B, C]) await rest(u, 'activity_comments', { method: 'POST', body: { activity_id: a.id, user_id: u.id, body: `de ${u.pseudo}` } });
  const seenBy = async (u) => { const t = (await rpc(u, 'activity_thread', { aid: a.id })).data.map((x) => x.pseudo); const m = (await rpc(u, 'my_challenges')).data[0].members.map((x) => x.pseudo); const n = (await rpc(u, 'friends_feed')).data.find((x) => x.id === a.id)?.comments; return J([t.length, m.length, n ?? '-']); };
  check('au départ : tout le monde se voit', await seenBy(B) === '[2,3,2]', await seenBy(B));
  await rest(B, 'blocks', { method: 'POST', body: { blocker: B.id, blocked: C.id } });
  check('B a bloqué C : ni l’un ni l’autre ne se voient (défi, commentaires, nombre)', await seenBy(B) === '[1,2,1]' && await seenBy(C) === '[1,2,1]', `${await seenBy(B)} ${await seenBy(C)}`);
  check('A les voit toujours tous les deux', (await rpc(A, 'activity_thread', { aid: a.id })).data.length === 2);
  ban(C);
  check('C suspendu : absent pour A', (await rpc(A, 'activity_thread', { aid: a.id })).data.length === 1 && (await rpc(A, 'my_challenges')).data[0].members.length === 2);
  await rest(A, `friend_shares?friend=eq.${E.id}`, { method: 'DELETE' });
  const pend = async () => (await rpc(A, 'my_pending_privacy')).data.map((x) => x.user_id);
  check('partage pas encore choisi pour E : demandé', (await pend()).includes(E.id));
  ban(E);
  check('… plus demandé si E est suspendu', !(await pend()).includes(E.id));
}

console.log('— 5. défis et rafales');
{
  const [A, B] = await Promise.all([mk('m'), mk('n')]); await friends(A, B); await share(B, A, {}); await share(A, B, ALL);
  const c = await challenge(A);
  check('inscrire un ami sans son accord : refusé', (await member(A, c, B, 'joined')).status === 403);
  check('l’inviter et me joindre en un seul envoi : accepté', (await rest(A, 'challenge_members', { method: 'POST', prefer: 'return=minimal', body: [{ challenge_id: c.id, user_id: A.id, status: 'joined' }, { challenge_id: c.id, user_id: B.id, status: 'invited' }] })).status === 201);
  check('il accepte lui-même', (await rest(B, `challenge_members?challenge_id=eq.${c.id}&user_id=eq.${B.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'joined', score: 2 } })).status === 204 && (await rpc(A, 'my_challenges')).data[0].members.find((m) => m.user_id === B.id)?.score === 2);
  await rest(A, `challenges?id=eq.${c.id}`, { method: 'PATCH', body: { starts_on: month()[1] } });
  check('défi lancé : ses dates ne changent plus', sql(`select starts_on from public.challenges where id='${c.id}'`) === month()[0]);
  await rest(A, `challenges?id=eq.${c.id}`, { method: 'DELETE' });
  check('défi supprimé : sa notification part', !(await notifs(B)).some((n) => n.ref.startsWith('defi')), J(await notifs(B)));
  const a = await act(B); await share(B, A, ALL);
  for (let i = 0; i < 75; i += 1) { const r = await rest(A, 'activity_comments', { method: 'POST', prefer: 'return=representation', body: { activity_id: a.id, user_id: A.id, body: `n${i}` } }); if (r.data?.[0]) sql(`update public.activity_comments set created_at = now() - interval '2 days' where id=${r.data[0].id}`); }
  const got = (await notifs(B)).filter((n) => n.ref.startsWith('commentaire')).length;
  check('75 commentaires dans la journée : 60 notifications au plus', got > 50 && got <= 60, String(got));
}

console.log('— 6. séries d’un profil');
{
  const [A, B] = await Promise.all([mk('o'), mk('p')]); await friends(A, B); await share(A, B, ALL);
  const meta = { 1: [[1, 50], [2, 50], [3, 50]], 2: [[1, 50], [2, 50]] };
  const mkS = (title) => item(A, { type: 'serie', source: 'tvmaze', source_id: `9${Date.now() % 1e7}${k += 1}`, title, seasons_meta: meta });
  const s1 = await mkS('Par saison'); await note(A, s1, { season: 1 }); await note(A, s1, { season: 2 });
  const s2 = await mkS('Mélangée'); await note(A, s2, { season: 1 }); await note(A, s2, { season: 2, episode: 1 });
  const s3 = await mkS('Épisodes'); for (const [s, e] of [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2]]) await note(A, s3, { season: s, episode: e });
  const rows = Object.fromEntries(JSON.parse(sql(`select json_agg(s) from public.series_progress('${A.id}') s`)).map((r) => [r.title, r]));
  check('notée saison par saison : terminée, dernier épisode S02E02', rows['Par saison']?.finished === true && rows['Par saison'].last_season === 2 && rows['Par saison'].last_episode === 2, J(rows['Par saison']));
  check('saison 1 entière + S02E01 : 3/3 et 1/2, en cours', J(rows['Mélangée']?.seasons) === J({ 1: [3, 3], 2: [2, 1] }) && rows['Mélangée'].finished === false && rows['Mélangée'].last_episode === 1, J(rows['Mélangée']));
  check('épisode par épisode : comme avant', rows['Épisodes']?.finished === true && J(rows['Épisodes'].seasons) === J({ 1: [3, 3], 2: [2, 2] }), J(rows['Épisodes']));
  check('le profil s’ouvre pour l’ami', !!(await rpc(B, 'profile_view', { target: A.id })).data?.pseudo);
}

console.log('— 7. soirée ciné, suppression de compte');
{
  const [A, B, C] = await Promise.all([mk('q'), mk('r'), mk('s')]); await friends(A, B); await friends(A, C);
  const films = ['a', 'b', 'c'].map((x, i) => ({ source: 'wikidata', source_id: `Q${i + 1}`, type: 'film', title: `F${x}`, year: 2000 }));
  const at = new Date(Date.now() + 2 * 86400000).toISOString();
  const night = async () => { const r = await rpc(A, 'night_create', { p_friends: [B.id, C.id], p_films: films, p_at: at }); return typeof r.data === 'string' ? r.data : r.data?.id || sql(`select id from public.movie_nights where owner='${A.id}' order by created_at desc limit 1`); };
  const n = await night();
  await rpc(A, 'night_vote', { p_night: n, p_choice: 1 }); await rpc(B, 'night_vote', { p_night: n, p_choice: 1 });
  check('C n’a pas voté : vote ouvert', sql(`select status from public.movie_nights where id='${n}'`) === 'open');
  await unfriend(A, C);
  check('C retiré : tous les autres ont voté, le résultat tombe', sql(`select status || winner from public.movie_nights where id='${n}'`) === 'done1', sql(`select status || coalesce(winner::text,'-') from public.movie_nights where id='${n}'`));
  await share(B, A, ALL); await share(A, B, ALL);
  const a = await act(B); await rest(A, 'activity_comments', { method: 'POST', body: { activity_id: a.id, user_id: A.id, body: 'mot de A' } });
  const n2 = await night(); await rpc(A, 'night_vote', { p_night: n2, p_choice: 0 });
  sql(`update public.notifications set read_at = now() where user_id='${B.id}'`);
  const del = await rpc(A, 'delete_my_account');
  check('compte effacé', del.status === 204 && sql(`select count(*) from auth.users where id='${A.id}'`) === '0', J(del));
  check('… son pseudo et ses mots quittent les notifications de ses amis, même lues', !J(await notifs(B)).includes(A.pseudo) && !J(await notifs(B)).includes(A.id), J(await notifs(B)));
}

console.log('— 8. administration');
{
  const [P, A, B, C] = await Promise.all([mk('t'), mk('u'), mk('v'), mk('w')]); await friends(A, B); await friends(A, C);
  sql(`insert into public.admins (user_id, permanent) values ('${P.id}', false)`);
  for (const u of [B, C]) await rpc(u, 'recommend_work', { p_friends: [A.id], p_work: { source: 'wikidata', source_id: 'Q55', type: 'film', title: 'Heat' }, p_message: null });
  check('suspendre → ok', (await rpc(P, 'admin_action', { action: 'bannir', target: B.id, note: 'test' })).data === 'ok');
  check('… sa recommandation en attente part, pas celle de C', (await notifs(A)).filter((n) => n.kind === 'recos').map((n) => n.title).join() === `${C.pseudo} te recommande Heat`, J(await notifs(A)));
  sql(`update public.notifications set read_at = now() where user_id='${A.id}'`);
  check('supprimer → ok, et plus rien de lui chez A', (await rpc(P, 'admin_action', { action: 'supprimer', target: C.id })).data === 'ok' && !J(await notifs(A)).includes(C.pseudo), J(await notifs(A)));
  sql(`delete from public.admins where user_id='${P.id}'`);
}
check('fonctions internes fermées aux visiteurs et aux membres', sql(`select bool_or(has_function_privilege(r, f::regprocedure, 'execute')) from unnest(array['anon','authenticated']) r, unnest(array['public.forget_person(uuid,uuid,boolean)','public.shown_to_me(uuid)','public.forget_notice()','public.series_progress(uuid)','public.notify(uuid,text,text,text,text,text)']) f`) === 'f' || process.env.AVANT === '1');
done();
