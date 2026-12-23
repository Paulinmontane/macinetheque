// V8 mission 4 (base) : recommandations, soirées ciné, « avec qui, où », vus par un utilisateur malveillant.
// Pile locale + comptes de test, jamais les vraies données.
//   KEYS_FILE=…/keys.env PGPASSWORD=postgres node tests/potes/db.test.mjs
import { execFileSync } from 'node:child_process';
import { user, rest, rpc, check, done } from '../social/lib.mjs';

const run = Date.now().toString(36);
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-tAc', q], { encoding: 'utf8', env: { ...process.env, PGPASSWORD: 'postgres' } }).trim();
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const friends = async (a, b) => { await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id }); };
const notifs = async (u, kind) => (await rest(u, `notifications?kind=eq.${kind}&order=id`)).data;
const [A, L, I, X] = await Promise.all(['moi', 'leo', 'ines', 'inconnu'].map(mk));
await friends(A, L); await friends(A, I);
const work = (n, extra = {}) => ({ source: 'wikidata', source_id: `Q${n}`, type: 'film', title: `Film ${n}`, year: 2014, poster_url: 'https://image.tmdb.org/t/p/w500/x.jpg', ...extra });
const inHours = (n) => new Date(Date.now() + n * 3600000).toISOString();

console.log('— 1. recommandations');
check('le site sait que la migration est là', (await rpc(A, 'potes_ready')).data === true);
check('sans connexion : refusé partout', (await Promise.all(['potes_ready', 'my_recos', 'my_nights'].map((f) => rpc(null, f)))).every((r) => r.status === 401 || r.status === 403));
let r = await rpc(L, 'recommend_work', { p_friends: [A.id], p_work: work(1), p_message: '  Regarde la fin sans pause.  ' });
check('Léo recommande Film 1 : envoyé', r.data?.sent === 1 && r.data?.already === 0, JSON.stringify(r));
let mine = (await rpc(A, 'my_recos')).data;
check('je la reçois, avec le petit mot', mine.length === 1 && mine[0].pseudo === L.pseudo && mine[0].message === 'Regarde la fin sans pause.' && mine[0].title === 'Film 1', JSON.stringify(mine));
let n = await notifs(A, 'recos');
check('notification : titre, mot, adresse de la fiche', n.length === 1 && n[0].title === `${L.pseudo} te recommande Film 1` && n[0].body === '« Regarde la fin sans pause. »' && n[0].url === `#/oeuvre/wikidata/Q1?reco=${mine[0].id}`, JSON.stringify(n));
r = await rpc(L, 'recommend_work', { p_friends: [A.id], p_work: work(1) });
check('deux fois la même : pas de doublon', r.data?.sent === 0 && r.data?.already === 1 && (await notifs(A, 'recos')).length === 1);
r = await rpc(X, 'recommend_work', { p_friends: [A.id], p_work: work(2) });
check('un inconnu ne peut rien m’envoyer', r.data?.sent === 0 && (await rpc(A, 'my_recos')).data.length === 1, JSON.stringify(r));
r = await rpc(L, 'recommend_work', { p_friends: [L.id], p_work: work(2) });
check('ni à soi-même', r.data?.sent === 0);
r = await rpc(L, 'recommend_work', { p_friends: [], p_work: work(2) });
check('sans ami choisi : message clair', r.status === 400 && /entre 1 et 10 amis/.test(r.data.message));
r = await rpc(L, 'recommend_work', { p_friends: [A.id], p_work: work(2, { source: 'pirate' }) });
check('œuvre invalide : refusée', r.status >= 400);
r = await rpc(L, 'recommend_work', { p_friends: [A.id], p_work: work(3, { poster_url: 'javascript:alert(1)' }), p_message: 'x'.repeat(900) });
const three = (await rpc(A, 'my_recos')).data.find((x) => x.source_id === 'Q3');
check('affiche douteuse retirée, mot limité à 200 caractères', three && three.poster_url === null && three.message.length === 200, JSON.stringify(three));
check('écriture directe dans la table : refusée', (await rest(L, 'recommendations', { method: 'POST', body: { from_user: L.id, to_user: X.id, ...work(9) } })).status >= 400);
check('Inès ne voit pas ce que Léo m’envoie', (await rpc(I, 'my_recos')).data.length === 0);
check('lecture directe de la table : refusée, même à Léo (il ne sait pas si j’ai regardé)', (await Promise.all([rest(L, 'recommendations?select=seen_at'), rest(A, 'recommendations'), rest(I, 'recommendations')])).every((x) => x.status === 403));
await rpc(I, 'recos_seen', { p_ids: [mine[0].id] });
check('une autre personne ne peut pas la marquer vue', (await rpc(A, 'my_recos')).data.length === 2);
await rpc(A, 'recos_seen', { p_ids: [mine[0].id] });
check('vue : elle disparaît, sa notification est lue', (await rpc(A, 'my_recos')).data.length === 1 && !!(await notifs(A, 'recos'))[0].read_at);
await rest(A, 'notification_prefs', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: A.id, types: { recos: { on: false } } } });
await rpc(L, 'recommend_work', { p_friends: [A.id], p_work: work(4) });
check('« Recommandations » coupé : pas de notification, mais la ligne reste', (await notifs(A, 'recos')).length === 2 && (await rpc(A, 'my_recos')).data.length === 2);
await rest(A, `notification_prefs?user_id=eq.${A.id}`, { method: 'PATCH', body: { types: {} } });

console.log('— 2. soirée ciné');
const films = [work(11), work(12, { title: 'Parasite' }), work(13)];
r = await rpc(L, 'night_create', { p_friends: [A.id, X.id], p_films: films, p_at: inHours(30) });
const N = r.data;
check('Léo propose une soirée', r.status === 200 && /^[0-9a-f-]{36}$/.test(N), JSON.stringify(r));
let night = (await rpc(A, 'my_nights')).data[0];
check('je la vois : 3 films, pas encore de votes', night?.id === N && !night.mine && night.owner === L.pseudo && night.films.length === 3 && night.status === 'open' && night.counts === null && night.my_choice === null, JSON.stringify(night));
check('l’inconnu n’est pas invité', night.members.length === 2 && (await rpc(X, 'my_nights')).data.length === 0);
check('fin du vote 2 h 30 avant', new Date(night.starts_at) - new Date(night.vote_until) === 2.5 * 3600000);
n = await notifs(A, 'soiree');
check('notification : « Soirée ciné de Léo »', n.length === 1 && n[0].title === `Soirée ciné de ${L.pseudo}` && /h.* : vote pour un des 3 films\.$/.test(n[0].body) && n[0].url === `#/ce-soir?soiree=${N}`, JSON.stringify(n));
check('tables fermées en direct', (await rest(A, 'movie_nights')).status >= 400 && (await rest(A, 'movie_night_members')).status >= 400);
check('fonctions internes fermées', (await Promise.all([rpc(A, 'night_tally', { p_night: N }), rpc(A, 'night_announce', { p_night: N, p_winner: 1 }), rpc(A, 'nights_finish_due')])).every((x) => x.status >= 400));
check('un non-invité ne peut pas voter', (await rpc(X, 'night_vote', { p_night: N, p_choice: 1 })).status === 400);
check('choix hors des 3 films : refusé', (await rpc(A, 'night_vote', { p_night: N, p_choice: 3 })).status === 400);
await rpc(A, 'night_vote', { p_night: N, p_choice: 0 });
night = (await rpc(L, 'my_nights')).data[0];
check('Léo voit que j’ai voté, pas pour quoi', night.members.find((m) => m.pseudo === A.pseudo).voted && night.counts === null && !JSON.stringify(night.members).includes('choice'));
await rpc(A, 'night_vote', { p_night: N, p_choice: 1 });
check('je change d’avis', (await rpc(A, 'my_nights')).data[0].my_choice === 1);
check('un invité ne peut ni trancher, ni annuler', (await rpc(A, 'night_decide', { p_night: N, p_choice: 1 })).status === 400 && (await rpc(A, 'night_cancel', { p_night: N }), (await rpc(L, 'my_nights')).data.length === 1));
await rpc(L, 'night_vote', { p_night: N, p_choice: 1 });
night = (await rpc(A, 'my_nights')).data[0];
check('tout le monde a voté : Parasite gagne aussitôt, 2 votes', night.status === 'done' && night.winner === 1 && JSON.stringify(night.counts) === '[0,2,0]', JSON.stringify(night));
n = await notifs(A, 'soiree');
check('notification « Parasite gagne »', n.length === 2 && n[1].title === 'Parasite gagne' && n[1].body.includes(L.pseudo) && !!n[0].read_at, JSON.stringify(n));
check('celui qui vote en dernier n’est pas prévenu (il le voit)', (await notifs(L, 'soiree')).length === 0);
check('voter après la fin : refusé', (await rpc(A, 'night_vote', { p_night: N, p_choice: 0 })).data?.message === 'Le vote est terminé.');

const N2 = (await rpc(A, 'night_create', { p_friends: [L.id, I.id], p_films: films, p_at: inHours(40) })).data;
await rpc(L, 'night_vote', { p_night: N2, p_choice: 0 }); await rpc(I, 'night_vote', { p_night: N2, p_choice: 2 });
sql(`update public.movie_nights set vote_until = now() - interval '1 minute' where id = '${N2}'`);
check('fin du vote : dépouillé par la tâche', (await rpc('service', 'nights_finish_due')).data === 1);
night = (await rpc(A, 'my_nights')).data.find((x) => x.id === N2);
check('égalité 1 partout : à l’organisateur de trancher', night.status === 'tie' && JSON.stringify(night.counts) === '[1,0,1]' && (await notifs(A, 'soiree')).at(-1).title === 'Égalité : à toi de trancher', JSON.stringify(night));
check('seulement parmi les films à égalité', (await rpc(A, 'night_decide', { p_night: N2, p_choice: 1 })).status === 400);
await rpc(A, 'night_decide', { p_night: N2, p_choice: 2 });
check('tranché : tout le monde est prévenu', (await rpc(I, 'my_nights')).data.find((x) => x.id === N2).winner === 2 && (await notifs(I, 'soiree')).at(-1).title === 'Film 13 gagne' && (await notifs(L, 'soiree')).at(-1).title === 'Film 13 gagne');
const N3 = (await rpc(A, 'night_create', { p_friends: [L.id], p_films: films, p_at: inHours(50) })).data;
await rpc(A, 'night_cancel', { p_night: N3 });
check('annulée : elle disparaît, l’invité est prévenu', !(await rpc(L, 'my_nights')).data.some((x) => x.id === N3) && (await notifs(L, 'soiree')).at(-1).title === 'Soirée ciné annulée');
const bad = async (args, re) => { const x = await rpc(A, 'night_create', { p_friends: [L.id], p_films: films, p_at: inHours(30), ...args }); return x.status === 400 && re.test(x.data.message); };
check('refus : 2 films, doublon, date passée, trop loin, inconnu seul', await bad({ p_films: films.slice(0, 2) }, /3 films/) && await bad({ p_films: [films[0], films[0], films[1]] }, /différents/) && await bad({ p_at: inHours(-1) }, /plus tard/) && await bad({ p_at: inHours(24 * 90) }, /60 jours/) && await bad({ p_friends: [X.id] }, /amis/));
sql(`update public.movie_nights set starts_at = now() - interval '31 days', vote_until = now() - interval '31 days' where id = '${N}'`);
await rpc('service', 'nights_finish_due');
check('soirée passée depuis plus de 30 jours : effacée', sql(`select count(*) from public.movie_nights where id = '${N}'`) === '0' && sql(`select count(*) from public.movie_nights where id = '${N2}'`) === '1');
// une soirée à venir d'Inès avec Léo et moi, une de Léo avec moi ; puis on se retire des amis
const N4 = (await rpc(A, 'night_create', { p_friends: [L.id, I.id], p_films: films, p_at: inHours(60) })).data;
const N5 = (await rpc(L, 'night_create', { p_friends: [A.id], p_films: films, p_at: inHours(70) })).data;
await rpc(L, 'night_vote', { p_night: N4, p_choice: 1 });
// on se retire des amis : plus de soirée ni de recommandation visible
await rest(A, `friendships?or=(and(requester.eq.${A.id},addressee.eq.${L.id}),and(requester.eq.${L.id},addressee.eq.${A.id}))`, { method: 'DELETE' });
check('plus amis : ses recommandations et mes soirées disparaissent chez l’autre', (await rpc(A, 'my_recos')).data.length === 0 && !(await rpc(L, 'my_nights')).data.some((x) => x.id === N2));
night = (await rpc(A, 'my_nights')).data.find((x) => x.id === N4);
check('il quitte aussi ma soirée à venir (Inès y reste, son vote à lui ne compte plus)', night.members.length === 2 && night.members.some((m) => m.pseudo === I.pseudo) && !(await rpc(L, 'my_nights')).data.some((x) => x.id === N4));
const before = (await notifs(L, 'soiree')).length;
await rpc(A, 'night_cancel', { p_night: N4 });
check('… et n’en reçoit plus de notification', (await notifs(L, 'soiree')).length === before && (await notifs(I, 'soiree')).at(-1).title === 'Soirée ciné annulée');
await rpc(L, 'night_vote', { p_night: N5, p_choice: 2 });
night = (await rpc(L, 'my_nights')).data.find((x) => x.id === N5);
check('sa soirée continue sans moi, et sans moi le résultat ne plante pas', night.status === 'done' && night.winner === 2 && night.members.length === 1 && (await notifs(A, 'soiree')).every((x) => x.body !== null && !x.url.includes(N5) || x.title.startsWith('Soirée ciné de')));
check('date du 1er du mois : « 1er »', sql(`select public.night_label(((date_trunc('month', (now() at time zone 'Europe/Paris') + interval '2 months')) + interval '20 hours 30 minutes') at time zone 'Europe/Paris')`).match(/^\S+ 1er \S+ 20 h 30$/) !== null);

console.log('— 2 bis. pseudos');
await rpc(X, 'friend_request', { target_pseudo: A.pseudo }); // une demande en attente
const names = async (u, ids) => (await rpc(u, 'pseudos', { ids })).data;
r = await names(A, [A.id, I.id, X.id, L.id]);
check('je lis ceux de mes amis et de mes demandes, pas ceux des autres', r.length === 3 && !r.some((p) => p.user_id === L.id) && r.every((p) => Object.keys(p).join() === 'user_id,pseudo'), JSON.stringify(r));
check('Inès ne lit pas celui d’un inconnu ; sans connexion : refusé', (await names(I, [X.id, L.id])).length === 0 && (await rpc(null, 'pseudos', { ids: [A.id] })).status >= 400);
sql(`update auth.users set banned_until = '2999-12-31' where id = '${X.id}'`);
check('compte suspendu : invisible', (await names(A, [X.id])).length === 0);
sql(`update auth.users set banned_until = null where id = '${X.id}'`);

console.log('— 3. avec qui, où');
const it = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Vu au ciné' } })).data[0];
r = await rest(A, 'ratings', { method: 'POST', prefer: 'return=representation', body: { item_id: it.id, rating: 5, watched_on: '2026-11-01', seen_with: ['Inès secret'], seen_where: 'Cinéma' } });
check('enregistré avec la note', r.status === 201 && r.data[0].seen_with[0] === 'Inès secret' && r.data[0].seen_where === 'Cinéma', JSON.stringify(r));
check('trop long ou trop de noms : refusé', (await rest(A, `ratings?id=eq.${r.data[0].id}`, { method: 'PATCH', body: { seen_where: 'x'.repeat(41) } })).status === 400 && (await rest(A, `ratings?id=eq.${r.data[0].id}`, { method: 'PATCH', body: { seen_with: Array(11).fill('a') } })).status === 400);
await rest(A, `profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: { share_notes: true, share_comments: true, share_watchlist: true, share_stats: true } });
await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: I.id, shares: { notes: true, comments: true, stats: true, series: true, recent: true, favorites: true, lists: true, goals: true, badges: true } } });
await rest(I, 'friend_shares', { method: 'POST', body: { owner: I.id, friend: A.id, shares: null } });
const seenByFriend = JSON.stringify(await Promise.all([
  rest(I, `ratings?user_id=eq.${A.id}`), rpc(I, 'friend_view', { friend: A.id }), rpc(I, 'profile_view', { target: A.id }), rpc(I, 'friends_feed', { before: null }),
  rpc(I, 'friends_ratings', { p_source: 'wikidata', p_source_id: `Q${run}` }), rpc(I, 'friends_activity'), rpc(I, 'friend_work', { friend: A.id, p_source: 'wikidata', p_id: `Q${run}` }),
]).then((all) => all.map((x) => x.data)));
check('un ami qui voit toutes mes notes ne voit ni « avec qui » ni « où »', !/Inès secret|seen_with|seen_where|"Cinéma"/.test(seenByFriend), seenByFriend.slice(0, 300));
check('(et il voit bien la note : le contrôle ci-dessus n’est pas vide)', seenByFriend.includes('Vu au ciné'), seenByFriend.slice(0, 600));
check('mes données exportées les contiennent', JSON.parse(sql(`select public.export_user('${A.id}')`)).notes[0].seen_where === 'Cinéma');
check('migration identique dans schema.sql', (() => { try { execFileSync('node', ['-e', `const fs=require('fs');const m=fs.readFileSync('supabase/migration_v8_potes.sql','utf8').trim();process.exit(fs.readFileSync('supabase/schema.sql','utf8').includes(m.slice(m.indexOf('alter table')))?0:1)`]); return true; } catch { return false; } })());
done();
