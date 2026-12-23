// Tests de la base (migration_v5_social.sql) : confidentialité, recherche, fil, objectifs, notifications.
import { user, rest, rpc, check, done } from './lib.mjs';
const run = Date.now().toString(36);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}${run}`.slice(0, 24); await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const A = await mk('alice'), B = await mk('bob'), C = await mk('carl'), D = await mk('dora'), E = await mk('eve');
await rest(D, `profiles?user_id=eq.${D.id}`, { method: 'PATCH', body: { discoverable: false } });

// données d'Alice : un film noté, une série (2 saisons de 3 épisodes, S1 vue), une liste à voir
const film = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: 'Q1', type: 'film', title: `Dune ${run}`, year: 2021 } })).data[0];
const serie = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'tvmaze', source_id: 'S1', type: 'serie', title: 'Dark', seasons_meta: { 1: [[1, 50], [2, 50], [3, 50]], 2: [[1, 50], [2, 50], [3, 50]] } } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: film.id, rating: 5, comment: 'Chef-d’œuvre', watched_on: '2026-11-20' } });
for (const ep of [1, 2, 3]) await rest(A, 'ratings', { method: 'POST', body: { item_id: serie.id, season: 1, episode: ep, rating: 4, watched_on: '2026-11-2' + ep } });
await rest(A, 'ratings', { method: 'POST', body: { item_id: serie.id, season: 2, episode: 1, watched_on: '2026-11-25' } });
// Bob a Dune dans sa liste à voir
const bfilm = (await rest(B, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: 'Q1', type: 'film', title: `Dune ${run}` } })).data[0];
await rest(B, 'watchlist', { method: 'POST', body: { item_id: bfilm.id } });

// --- amitié + notifications de demande
check('demande envoyée', (await rpc(A, 'friend_request', { target_pseudo: B.pseudo })).data === 'envoyee');
let nb = (await rest(B, 'notifications?kind=eq.friends')).data;
check('Bob reçoit « Nouvelle demande d’ami »', nb.length === 1 && /veut devenir/.test(nb[0].body), JSON.stringify(nb));
check('Alice ne reçoit rien pour sa propre demande', (await rest(A, 'notifications')).data.length === 0);
await rpc(B, 'friend_accept', { other: A.id });
check('Alice reçoit « Demande acceptée »', (await rest(A, 'notifications?kind=eq.friends')).data.some((n) => /accepté/.test(n.body)));
check('la demande de Bob est marquée lue après acceptation', (await rest(B, 'notifications?kind=eq.friends')).data.every((n) => n.read_at));

// --- rien de visible tant qu'Alice n'a pas choisi
let pv = (await rpc(B, 'profile_view', { target: A.id })).data;
check('Bob voit le profil d’Alice comme ami', pv?.relation === 'friend' && pv.pseudo === A.pseudo);
check('… mais aucune catégorie avant le choix d’Alice', !pv.notes && !pv.series && !pv.stats && Object.values(pv.shares).every((v) => v === false));
check('Alice a Bob dans « choix à faire »', (await rpc(A, 'my_pending_privacy')).data.some((r) => r.user_id === B.id));
check('friend_work bloqué avant le choix', (await rpc(B, 'friend_work', { target: A.id, work_source: 'wikidata', work_id: 'Q1' })).data === null);

// --- « Tout partager avec cette personne »
const all = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
check('Alice choisit « Tout partager » pour Bob', (await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: all } })).status === 201);
pv = (await rpc(B, 'profile_view', { target: A.id })).data;
check('Bob voit les notes et commentaires', pv.notes?.[0]?.rating === 5 && pv.notes[0].comment === 'Chef-d’œuvre');
check('Bob voit la série en cours (S02 · 1/3)', pv.series?.some((s) => s.title === 'Dark' && !s.finished && s.last_season === 2 && s.seasons['2'][1] === 1 && s.seasons['2'][0] === 3), JSON.stringify(pv.series));
check('Bob voit les derniers films', pv.recent_films?.[0]?.title === film.title);
const fw = (await rpc(B, 'friend_work', { target: A.id, work_source: 'tvmaze', work_id: 'S1' })).data;
check('vue détaillée : notes épisode par épisode', fw?.ratings?.filter((r) => r.episode != null).length === 4 && fw.ratings.some((r) => r.rating === 4));
check('Alice n’a plus Bob dans « choix à faire »', !(await rpc(A, 'my_pending_privacy')).data.some((r) => r.user_id === B.id));

// --- exception : Bob ne voit plus que les notes
await rest(A, `friend_shares?owner=eq.${A.id}&friend=eq.${B.id}`, { method: 'PATCH', body: { shares: { ...Object.fromEntries(Object.keys(all).map((k) => [k, false])), notes: true } } });
pv = (await rpc(B, 'profile_view', { target: A.id })).data;
check('exception par ami : notes oui, commentaires non', pv.notes?.[0]?.rating === 5 && pv.notes[0].comment == null && !pv.series && !pv.stats);
const fw2 = (await rpc(B, 'friend_work', { target: A.id, work_source: 'wikidata', work_id: 'Q1' })).data;
check('vue détaillée : commentaire masqué', fw2.ratings[0].rating === 5 && fw2.ratings[0].comment == null);
// réglage commun : shares vide → suit les colonnes du profil
await rest(A, `friend_shares?owner=eq.${A.id}&friend=eq.${B.id}`, { method: 'PATCH', body: { shares: null } });
check('réglage commun tout privé → rien', !(await rpc(B, 'profile_view', { target: A.id })).data.notes);
await rest(A, `profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: { share_notes: true, share_activity: true, share_stats: true } });
pv = (await rpc(B, 'profile_view', { target: A.id })).data;
check('réglage commun notes+activité+stats → visibles', !!pv.notes && !!pv.stats && Array.isArray(pv.activity) && !pv.watchlist);
// aperçu « comme un ami »
check('aperçu « comme un ami » fidèle', JSON.stringify((await rpc(A, 'profile_view', { target: A.id, as_viewer: '00000000-0000-0000-0000-000000000000' })).data.shares) === JSON.stringify(pv.shares));
check('aperçu impossible sur le profil d’un autre', (await rpc(B, 'profile_view', { target: A.id, as_viewer: B.id })).data === null);

// --- un inconnu ne voit rien, même par l'API
const pc = (await rpc(C, 'profile_view', { target: A.id })).data;
check('inconnu : seulement le pseudo', pc?.relation === 'none' && !pc.notes && !pc.stats && !pc.since);
check('inconnu : friend_work vide', (await rpc(C, 'friend_work', { target: A.id, work_source: 'wikidata', work_id: 'Q1' })).data === null);
check('inconnu : table des notes illisible', (await rest(C, `ratings?user_id=eq.${A.id}`)).data.length === 0);
check('inconnu : choix de partage illisibles', (await rest(C, 'friend_shares')).data.length === 0);
check('Bob ne peut pas écrire un choix de partage au nom d’Alice', (await rest(B, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: all } })).status >= 400);
check('Bob ne peut pas modifier le profil d’Alice', (await rest(B, `profiles?user_id=eq.${A.id}`, { method: 'PATCH', prefer: 'return=representation', body: { share_comments: true } })).data.length === 0);

// --- recherche de pseudos
await rpc(B, 'friend_request', { target_pseudo: E.pseudo }); await rpc(E, 'friend_accept', { other: B.id });
let s = (await rpc(A, 'search_pseudos', { q: E.pseudo.slice(0, 5) })).data;
check('recherche : ami d’ami avec 1 ami en commun', s[0]?.pseudo === E.pseudo && s[0].mutual === 1, JSON.stringify(s));
check('recherche : jamais l’email', s.every((r) => !JSON.stringify(r).includes('@')));
check('recherche : état « ami »', (await rpc(A, 'search_pseudos', { q: B.pseudo.slice(0, 4) })).data.find((r) => r.pseudo === B.pseudo)?.state === 'ami');
check('recherche : compte « introuvable » non listé', !(await rpc(A, 'search_pseudos', { q: D.pseudo.slice(0, 5) })).data.some((r) => r.pseudo === D.pseudo));
check('recherche : 1 caractère → rien', (await rpc(A, 'search_pseudos', { q: 'a' })).data.length === 0);
await rest(A, 'blocks', { method: 'POST', body: { blocker: A.id, blocked: C.id } });
check('bloqué : Carl ne trouve plus Alice', !(await rpc(C, 'search_pseudos', { q: A.pseudo.slice(0, 6) })).data.some((r) => r.pseudo === A.pseudo));
check('bloqué : demande d’ami impossible', (await rpc(C, 'friend_request', { target_pseudo: A.pseudo })).data === 'introuvable');
check('bloqué : profil invisible', (await rpc(C, 'profile_view', { target: A.id })).data === null);
let limited = false;
for (let i = 0; i < 45 && !limited; i++) limited = (await rpc(E, 'search_pseudos', { q: 'zz' })).status >= 400;
check('recherche : limite de fréquence', limited);

// --- fil d'activité, réactions, commentaires
const act = (await rest(A, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { user_id: A.id, kind: 'rated', source: 'wikidata', source_id: 'Q1', type: 'film', title: film.title, rating: 5 } })).data[0];
const feed = (await rpc(B, 'friends_feed')).data;
check('Bob voit l’activité d’Alice dans son fil', feed.some((a) => a.id === act.id && a.rating === 5));
check('Bob reçoit « Alice a noté Dune 5★ » (dans sa liste à voir)', (await rest(B, 'notifications?kind=eq.friends')).data.some((n) => n.title.includes('a noté') && n.body.includes('liste à voir')));
check('Carl ne voit pas cette activité', (await rest(C, `activity?id=eq.${act.id}&select=id`)).data.length === 0 && !(await rpc(C, 'friends_feed')).data.length);
check('Bob réagit', (await rest(B, 'activity_reactions', { method: 'POST', body: { activity_id: act.id, user_id: B.id, emoji: '🔥' } })).status === 201);
check('Bob commente', (await rest(B, 'activity_comments', { method: 'POST', body: { activity_id: act.id, user_id: B.id, body: 'Trop bien !' } })).status === 201);
check('Alice est prévenue du commentaire', (await rest(A, 'notifications?kind=eq.friends')).data.some((n) => /commenté/.test(n.title)));
check('Carl ne peut pas commenter', (await rest(C, 'activity_comments', { method: 'POST', body: { activity_id: act.id, user_id: C.id, body: 'spam' } })).status >= 400);
check('emoji inconnu refusé', (await rest(E, 'activity_reactions', { method: 'POST', body: { activity_id: act.id, user_id: E.id, emoji: 'x' } })).status >= 400);

// --- notifications : pas d'écriture directe
check('le site ne peut pas créer de notification', (await rest(B, 'notifications', { method: 'POST', body: { user_id: B.id, kind: 'system', ref: 'x', title: 'x' } })).status >= 400);
check('le site ne peut pas appeler notify()', (await rpc(B, 'notify', { uid: B.id, kind: 'system', ref: 'x', title: 'x', body: '', url: '#/' })).status >= 400);
const one = (await rest(B, 'notifications')).data[0];
check('marquer lue : oui', (await rest(B, `notifications?id=eq.${one.id}`, { method: 'PATCH', body: { read_at: new Date().toISOString() } })).status < 300);
check('changer le texte : non', (await rest(B, `notifications?id=eq.${one.id}`, { method: 'PATCH', body: { title: 'piraté' } })).status >= 400);
// type coupé → plus rien de créé
await rest(B, 'notification_prefs', { method: 'POST', body: { user_id: B.id, types: { friends: { on: false } } } });
await rest(A, 'activity', { method: 'POST', body: { user_id: A.id, kind: 'finished', source: 'wikidata', source_id: 'Q1', type: 'film', title: film.title } });
check('type « Amis » coupé : aucune nouvelle notification', !(await rest(B, 'notifications?kind=eq.friends')).data.some((n) => /terminé/.test(n.title)));

// --- « Tes amis ont adoré »
const loved = (await rpc(B, 'friends_loved')).data;
check('« Tes amis ont adoré » propose Dune à Bob', loved.some((w) => w.source_id === 'Q1' && w.fans[0].pseudo === A.pseudo), JSON.stringify(loved));
check('… mais pas à Alice (déjà vu)', !(await rpc(A, 'friends_loved')).data.some((w) => w.source_id === 'Q1'));

// --- objectifs et défis
const goal = (await rest(A, 'goals', { method: 'POST', prefer: 'return=representation', body: { user_id: A.id, kind: 'films', period: 'month', target: 5, visible: true, progress: { period: '2026-12', done: 2, target: 5 } } })).data[0];
check('objectif créé', !!goal?.id);
check('Bob ne lit pas la table des objectifs d’Alice', (await rest(B, `goals?user_id=eq.${A.id}`)).data.length === 0);
check('objectifs non partagés → absents du profil', !(await rpc(B, 'profile_view', { target: A.id })).data.goals);
await rest(A, `profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: { share_goals: true } });
check('objectifs partagés → visibles avec la progression', (await rpc(B, 'profile_view', { target: A.id })).data.goals?.[0]?.progress?.done === 2);
const chr = await rest(A, 'challenges', { method: 'POST', prefer: 'return=representation', body: { owner: A.id, title: 'Décembre', kind: 'films', starts_on: '2026-12-01', ends_on: '2026-12-31' } }); const ch = chr.data[0];
check('défi : Alice s’inscrit', (await rest(A, 'challenge_members', { method: 'POST', body: { challenge_id: ch.id, user_id: A.id, status: 'joined' } })).status === 201);
check('défi : invite Bob (ami)', (await rest(A, 'challenge_members', { method: 'POST', body: { challenge_id: ch.id, user_id: B.id } })).status === 201);
check('défi : ne peut pas inviter Eve (pas amie)', (await rest(A, 'challenge_members', { method: 'POST', body: { challenge_id: ch.id, user_id: E.id } })).status >= 400);
check('défi : Bob met son score', (await rest(B, `challenge_members?challenge_id=eq.${ch.id}&user_id=eq.${B.id}`, { method: 'PATCH', prefer: 'return=representation', body: { status: 'joined', score: 3 } })).data.length === 1);
check('défi : Bob ne change pas le score d’Alice', (await rest(B, `challenge_members?challenge_id=eq.${ch.id}&user_id=eq.${A.id}`, { method: 'PATCH', prefer: 'return=representation', body: { score: 0 } })).data.length === 0);
const board = (await rpc(B, 'my_challenges')).data.find((c) => c.id === ch.id);
check('défi : classement visible', board?.members?.[0]?.score === 3);
check('défi : Eve ne voit pas le défi', !(await rest(E, `challenges?id=eq.${ch.id}`)).data.length);

// --- suivre
check('suivre impossible par défaut', (await rest(E, 'follows', { method: 'POST', body: { follower: E.id, followee: A.id } })).status >= 400);
await rest(A, `profiles?user_id=eq.${A.id}`, { method: 'PATCH', body: { allow_follow: true } });
check('suivre possible si autorisé', (await rest(E, 'follows', { method: 'POST', body: { follower: E.id, followee: A.id } })).status === 201);
pv = (await rpc(E, 'profile_view', { target: A.id })).data;
check('abonnée : voit le réglage commun (notes) mais pas la liste à voir', pv.relation === 'follower' && !!pv.notes && !pv.watchlist);
check('abonnée : voit l’activité dans son fil', (await rpc(E, 'friends_feed')).data.some((a) => a.id === act.id));
check('objectif atteint : notify_goal crée une notification lue', (await rpc(A, 'notify_goal', { goal: goal.id, period: '2026-12', title: 'Objectif atteint', body: '5 films' })).status < 300
  && (await rest(A, 'notifications?kind=eq.goals')).data[0]?.read_at);
done();
