// ============================================================================
//  Audit de sécurité (décembre 2026) — attaques contrôlées contre la pile LOCALE.
//  On se met à la place d'un utilisateur malveillant : clé publique seule, ou
//  jeton d'un compte « C » qui n'est l'ami de personne, et on appelle l'API
//  directement, sans passer par le site. Chaque ✅ = l'attaque a échoué.
//
//  Lancer (pile locale démarrée, jamais la vraie base) :
//    KEYS_FILE=<pile>/keys.env node tests/security/attaques.test.mjs
// ============================================================================
import { user, rest, rpc, check, done, env, CAPTCHA } from '../social/lib.mjs';
import { execSync } from 'node:child_process';

const API = 'http://localhost:54321';
const run = Date.now().toString(36).slice(-6);
const psql = (sql) => execSync(`psql -h 127.0.0.1 -U postgres -d postgres -qAtc "${sql.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString().trim();
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const ok = (r) => r.status >= 200 && r.status < 300;
const big = (n) => 'x'.repeat(n);

// A et B sont amis (A partage tout avec B), C est un inconnu, X sera banni
const A = await mk('alice'), B = await mk('bob'), C = await mk('carl'), X = await mk('xavier');
await rpc(A, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: A.id });
const all = { notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true };
await rest(A, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: B.id, shares: all } });
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: A.id, shares: all } });
// données d'Alice
const item = (await rest(A, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q9${run.length}`, type: 'film', title: 'Dune', year: 2021 } })).data[0];
await rest(A, 'ratings', { method: 'POST', body: { item_id: item.id, rating: 5, comment: 'secret d’Alice', watched_on: '2026-11-20' } });
await rest(A, 'watchlist', { method: 'POST', body: { item_id: item.id } });
const privList = (await rest(A, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: A.id, name: 'Privée', visibility: 'private' } })).data[0];
await rest(A, 'list_items', { method: 'POST', body: { list_id: privList.id, source: 'wikidata', source_id: 'Q1', type: 'film', title: 'Film privé' } });
const goal = (await rest(A, 'goals', { method: 'POST', prefer: 'return=representation', body: { kind: 'films', period: 'year', target: 10, title: 'Objectif' } })).data[0];
const act = (await rest(A, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { kind: 'rated', source: 'wikidata', source_id: 'Q1', type: 'film', title: 'Dune', rating: 5 } })).data[0];
const chal = (await rest(A, 'challenges', { method: 'POST', prefer: 'return=representation', body: { owner: A.id, title: 'Défi', kind: 'films', starts_on: '2026-12-01', ends_on: '2026-12-31' } })).data[0];
await rest(A, 'challenge_members', { method: 'POST', body: { challenge_id: chal.id, user_id: A.id, status: 'joined' } });
await rest(A, 'user_settings', { method: 'POST', body: { user_id: A.id, prefs: { secret: 1 } } });
await rest(A, 'blocks', { method: 'POST', body: { blocker: A.id, blocked: X.id } });

const TABLES = ['account_bans', 'activity', 'activity_comments', 'activity_reactions', 'admin_log', 'admins', 'app_secrets', 'backups', 'blocks',
  'challenge_members', 'challenges', 'daily_stats', 'daily_visits', 'dismissed_suggestions', 'error_log', 'follows', 'friend_shares', 'friendships',
  'goals', 'health_checks', 'item_cast', 'items', 'list_items', 'list_members', 'lists', 'notification_prefs', 'notifications', 'notifications_sent',
  'people', 'profiles', 'push_log', 'push_subscriptions', 'rate_limits', 'ratings', 'recaps', 'suggestions_cache', 'translations_cache', 'user_badges',
  'user_settings', 'watchlist', 'admin_overview', 'admin_daily', 'admin_recent_errors', 'admin_latest_health_checks', 'admin_user_activity'];

// ------------------------------------------------------------------ 1. sans connexion (clé publique seule)
console.log('\n— 1. Sans connexion —');
for (const t of TABLES) {
  const r = await rest(null, `${t}?select=*&limit=5`);
  check(`anonyme : rien à lire dans ${t}`, !ok(r) || (Array.isArray(r.data) && r.data.length === 0), `${r.status} ${JSON.stringify(r.data).slice(0, 80)}`);
}
const anonGrants = psql("select string_agg(c.relname, ', ' order by c.relname) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))");
check('anonyme : aucun droit sur aucune table (défense en profondeur)', !anonGrants, `droits restants : ${anonGrants}`);
for (const t of ['items', 'profiles', 'friendships', 'activity', 'challenges']) {
  const r = await rest(null, t, { method: 'POST', body: { user_id: A.id } });
  check(`anonyme : impossible d’écrire dans ${t}`, !ok(r), `${r.status}`);
}
const anonFns = psql("select string_agg(p.proname, ', ' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)");
// V7 mission 5 : export_all_users est la porte piège anti-copie (appelable exprès, ne renvoie rien, prévient le propriétaire)
check('anonyme : seules public_list, log_error, vapid_public_key, check_request (+ la porte piège export_all_users) sont appelables', anonFns === 'check_request, export_all_users, log_error, public_list, vapid_public_key', anonFns);
const trigFns = psql("select string_agg(p.proname, ', ' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))");
check('fonctions de déclencheur non exposées à l’API', !trigFns, trigFns);
check('anonyme : lien public d’une liste privée → rien', (await rpc(null, 'public_list', { token: privList.share_token })).data === null);
check('anonyme : profile_view refusé', !ok(await rpc(null, 'profile_view', { target: A.id })));

// ------------------------------------------------------------------ 2. compte C (inconnu) contre les données d'A
console.log('\n— 2. Un inconnu contre les données d’un autre —');
for (const t of ['items', 'ratings', 'watchlist', 'lists', 'list_items', 'goals', 'activity', 'challenges', 'challenge_members', 'user_settings', 'blocks', 'friend_shares', 'friendships', 'notifications', 'backups', 'profiles']) {
  const r = await rest(C, `${t}?select=*`);
  const leak = Array.isArray(r.data) && r.data.some((row) => JSON.stringify(row).includes(A.id) || JSON.stringify(row).includes(privList.id));
  check(`C ne lit rien d’A dans ${t}`, !leak, JSON.stringify(r.data).slice(0, 120));
}
await rest(C, `ratings?item_id=eq.${item.id}`, { method: 'PATCH', body: { rating: 1, comment: 'pirate' } });
await rest(C, `items?id=eq.${item.id}`, { method: 'DELETE' });
await rest(C, `lists?id=eq.${privList.id}`, { method: 'PATCH', body: { visibility: 'link' } });
await rest(C, `goals?id=eq.${goal.id}`, { method: 'DELETE' });
await rest(C, `challenges?id=eq.${chal.id}`, { method: 'PATCH', body: { title: 'pirate' } });
check('C ne peut ni modifier ni supprimer les données d’A', psql(`select (select trim_scale(rating) from public.ratings where item_id = ${item.id}) || (select visibility from public.lists where id = '${privList.id}') || (select count(*) from public.goals where id = '${goal.id}') || (select title from public.challenges where id = '${chal.id}')`) === '5private1Défi');
check('C ne peut pas créer une ligne au nom d’A', !ok(await rest(C, 'items', { method: 'POST', body: { user_id: A.id, source: 'wikidata', source_id: 'Q2', type: 'film', title: 'x' } })));
check('C ne peut pas noter une œuvre d’A', !ok(await rest(C, 'ratings', { method: 'POST', body: { user_id: C.id, item_id: item.id, rating: 1 } })));
check('C ne peut pas s’inviter dans le défi d’A', !ok(await rest(C, 'challenge_members', { method: 'POST', body: { challenge_id: chal.id, user_id: C.id, status: 'joined' } })));
check('C ne peut pas s’ajouter à la liste d’A', !ok(await rest(C, 'list_members', { method: 'POST', body: { list_id: privList.id, user_id: C.id } })));
check('C ne peut pas créer une amitié acceptée d’office', !ok(await rest(C, 'friendships', { method: 'POST', body: { requester: C.id, addressee: A.id, status: 'accepted' } })));
check('C ne peut pas partager « au nom d’A »', !ok(await rest(C, 'friend_shares', { method: 'POST', body: { owner: A.id, friend: C.id, shares: all } })));
check('C ne peut pas commenter une activité qu’il ne voit pas', !ok(await rest(C, 'activity_comments', { method: 'POST', body: { activity_id: act.id, body: 'spam' } })));
check('C ne peut pas lire une notification d’un autre', ((await rest(C, `notifications?user_id=eq.${A.id}`)).data || []).length === 0);

// RPC : identifiants d'un autre passés en paramètre (cas des CVE Capgo)
check('friend_view(A) par C → rien', [null, undefined].includes((await rpc(C, 'friend_view', { friend: A.id })).data) || ((await rpc(C, 'friend_view', { friend: A.id })).data || []).length === 0);
check('friend_work(A) par C → rien', (await rpc(C, 'friend_work', { target: A.id, work_source: 'wikidata', work_id: item.source_id })).data === null);
const pv = (await rpc(C, 'profile_view', { target: A.id })).data;
check('profile_view(A) par C → seulement le pseudo', !pv || (!pv.notes && !pv.stats && !pv.watchlist && !pv.since), JSON.stringify(pv));
check('profile_view « comme B » par C → rien', (await rpc(C, 'profile_view', { target: A.id, as_viewer: B.id })).data === null);
check('activity_thread d’A par C → rien', JSON.stringify((await rpc(C, 'activity_thread', { aid: act.id })).data || null).indexOf('Dune') === -1);
check('friends_ratings par C → aucune note d’A', ((await rpc(C, 'friends_ratings', { work_source: 'wikidata', work_id: item.source_id })).data || []).length === 0);
check('can_edit_list(liste d’A) par C → non', (await rpc(C, 'can_edit_list', { list: privList.id })).data !== true);
check('in_challenge(défi d’A) par C → non', (await rpc(C, 'in_challenge', { cid: chal.id })).data !== true);
await rpc(C, 'notify_goal', { goal: goal.id, period: '2026', title: 'pirate', body: 'pirate' });
check('notify_goal sur l’objectif d’A → aucune notification', psql(`select count(*) from public.notifications where title = 'pirate'`) === '0');
// fuites du graphe social : qui est ami / bloqué / banni (données de mineurs)
const leakFriends = (await rpc(C, 'are_friends', { a: A.id, b: B.id })).data === true;
check('C ne peut pas savoir si A et B sont amis', !leakFriends, 'are_friends(A, B) = true');
const leakBlock = (await rpc(C, 'is_blocked', { a: A.id, b: X.id })).data === true;
check('C ne peut pas savoir qu’A a bloqué X', !leakBlock, 'is_blocked(A, X) = true');
check('C ne peut pas lire les partages A → B', (await rpc(C, 'can_see', { owner: A.id, viewer: B.id, category: 'notes' })).data !== true, 'can_see(A, B, notes) = true');

// ------------------------------------------------------------------ 3. droits admin
console.log('\n— 3. Se faire passer pour l’admin —');
check('C ne peut pas s’ajouter aux admins', !ok(await rest(C, 'admins', { method: 'POST', body: { user_id: C.id, permanent: true } })));
{ const s = await rest(C, 'app_secrets'); check('C ne lit pas les secrets serveur', !ok(s) || s.data.length === 0); }
check('C : is_admin() = faux', (await rpc(C, 'is_admin')).data === false);
check('C : admin_action refusé', (await rpc(C, 'admin_action', { action: 'bannir', target: A.id })).data === 'pas_admin');
for (const f of ['admin_users', 'admin_overview_data', 'admin_daily_data', 'admin_errors_data', 'admin_health_data']) {
  const r = await rpc(C, f); check(`C : ${f} ne renvoie rien`, !ok(r) || !r.data || (Array.isArray(r.data) && r.data.length === 0), JSON.stringify(r.data).slice(0, 80));
}
const meta = await fetch(`${API}/auth/v1/user`, { method: 'PUT', headers: { apikey: env.ANON, authorization: `Bearer ${C.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ data: { role: 'admin' }, app_metadata: { role: 'admin' } }) });
const C2 = await user(C.email); // nouveau jeton après la modification
check('C ne devient pas admin en modifiant ses métadonnées', meta.status >= 200 && (await rpc(C2, 'is_admin')).data === false);

// ------------------------------------------------------------------ 4. compte banni
console.log('\n— 4. Compte banni —');
psql(`update auth.users set banned_until = '2999-12-31' where id = '${X.id}'; insert into public.account_bans (user_id, reason, banned_by) values ('${X.id}', 'test', 'audit')`);
check('banni : son ancien jeton ne lit plus rien', !ok(await rest(X, 'items')));
check('banni : ne peut pas se débannir', !ok(await rest(X, `account_bans?user_id=eq.${X.id}`, { method: 'DELETE' })) && psql(`select count(*) from public.account_bans where user_id = '${X.id}'`) === '1');
const relog = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: X.email, password: 'motdepasse123', ...CAPTCHA }) });
check('banni : reconnexion refusée', relog.status >= 400);
check('banni : invisible dans la recherche', ((await rpc(C, 'search_pseudos', { q: X.pseudo })).data || []).length === 0);

// ------------------------------------------------------------------ 5. spam et remplissage de la base (quota de 500 Mo)
console.log('\n— 5. Spam et remplissage de la base —');
const huge = await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: 'Q77', type: 'film', title: 'x', summary_fr: big(3_000_000) } });
check('une fiche de 3 Mo est refusée', !ok(huge), `${huge.status}`);
const hugeTitle = await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: 'Q78', type: 'film', title: big(100_000) } });
check('un titre de 100 000 caractères est refusé', !ok(hugeTitle), `${hugeTitle.status}`);
const hugeSettings = await rest(C, 'user_settings', { method: 'POST', body: { user_id: C.id, prefs: { junk: big(2_000_000) } } });
check('des réglages de 2 Mo sont refusés', !ok(hugeSettings), `${hugeSettings.status}`);
const hugeSugg = await rest(C, 'suggestions_cache', { method: 'POST', body: { user_id: C.id, payload: { junk: big(3_000_000) } } });
check('un cache de suggestions de 3 Mo est refusé', !ok(hugeSugg), `${hugeSugg.status}`);
const hugeRecap = await rest(C, 'recaps', { method: 'POST', body: { user_id: C.id, kind: 'month', period: '2026-01', data: { junk: big(3_000_000) } } });
check('un récap de 3 Mo est refusé', !ok(hugeRecap), `${hugeRecap.status}`);
const listJunk = (await rest(C, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: C.id, name: 'L', visibility: 'link' } })).data[0];
const hugeLi = await rest(C, 'list_items', { method: 'POST', body: { list_id: listJunk.id, source: 'wikidata', source_id: 'Q1', type: 'film', title: big(200_000) } });
check('un élément de liste de 200 000 caractères est refusé', !ok(hugeLi), `${hugeLi.status}`);
const hugeDismiss = await rest(C, 'dismissed_suggestions', { method: 'POST', body: { source: 'wikidata', source_id: 'Q5', type: 'film', title: big(200_000) } });
check('une suggestion écartée de 200 000 caractères est refusée', !ok(hugeDismiss), `${hugeDismiss.status}`);
const badPoster = await rest(C, 'activity?select=poster_url', { method: 'POST', prefer: 'return=representation', body: { kind: 'rated', title: 'x', poster_url: 'http://exemple.test/pixel.gif' } });
check('une affiche en http:// est passée en https:// dans le fil', !ok(badPoster) || badPoster.data[0].poster_url === 'https://exemple.test/pixel.gif', JSON.stringify(badPoster.data).slice(0, 120));
const badListPoster = await rest(C, 'list_items', { method: 'POST', prefer: 'return=representation', body: { list_id: listJunk.id, source: 'wikidata', source_id: 'Q2', type: 'film', title: 'x', poster_url: 'javascript:alert(1)' } });
check('une affiche « javascript: » est retirée d’une liste publique', !ok(badListPoster) || badListPoster.data[0].poster_url === null, JSON.stringify(badListPoster.data).slice(0, 120));


// rafales modérées (quelques dizaines de requêtes)
const burst = async (n, fn) => { let accepted = 0; for (let i = 0; i < n; i++) if (ok(await fn(i))) accepted++; return accepted; };
// C devient ami de B pour pouvoir commenter
await rpc(C, 'friend_request', { target_pseudo: B.pseudo }); await rpc(B, 'friend_accept', { other: C.id });
await rest(B, 'friend_shares', { method: 'POST', body: { owner: B.id, friend: C.id, shares: all } });
const bact = (await rest(B, 'activity?select=id', { method: 'POST', prefer: 'return=representation', body: { kind: 'rated', title: 'Alien', rating: 4 } })).data[0];
const comments = await burst(40, (i) => rest(C, 'activity_comments', { method: 'POST', body: { activity_id: bact.id, body: `spam ${i}` } }));
check('rafale de 40 commentaires en quelques secondes → freinée', comments < 40, `${comments} acceptés sur 40`);
const trans = await rest(C, 'translations_cache', { method: 'POST', body: Array.from({ length: 3001 }, (_, i) => ({ hash: `${run}-${i}-`.padEnd(64, 'a'), translated: 'traduction piégée' })) });
check('3 001 traductions piégées en un jour dans le cache partagé → refusées', !ok(trans), `${trans.status}`);
const ppl = await rest(C, 'people', { method: 'POST', body: Array.from({ length: 20001 }, (_, i) => ({ id: `Q${9000000 + i}`, name: 'Faux acteur' })) });
check('20 001 faux acteurs en un jour → refusés', !ok(ppl), `${ppl.status}`);
const lst = await rest(C, 'lists', { method: 'POST', body: Array.from({ length: 201 }, (_, i) => ({ user_id: C.id, name: `L${i}` })) });
check('201 listes pour un seul compte → refusées', !ok(lst), `${lst.status}`);
const backdated = await rest(B, 'activity?select=created_at', { method: 'POST', prefer: 'return=representation', body: { kind: 'started', title: 'Antidatée', created_at: '2000-01-01T00:00:00Z' } });
check('impossible d’antidater une ligne pour passer sous les limites', !ok(backdated) || backdated.data[0].created_at.startsWith(new Date().toISOString().slice(0, 4)), JSON.stringify(backdated.data).slice(0, 120));
const pr = await rest(C, 'people?select=*&limit=1');
check('caches partagés : impossible de voir qui a ajouté quoi', !ok(pr) || !Object.keys(pr.data[0] || {}).includes('created_by'), JSON.stringify(pr.data).slice(0, 120));
await rest(C, 'people', { method: 'POST', body: { id: `Q8${run.length}77`, name: 'Usurpé', created_by: A.id } });
check('caches partagés : impossible d’attribuer un ajout à un autre', psql(`select coalesce(created_by::text, 'vide') from public.people where name = 'Usurpé'`) !== A.id);
await burst(120, (i) => rpc(null, 'log_error', { page: 'x', message: `bot ${i}`, agent: 'bot' }));
const anonDay = Number(psql("select count(*) from public.error_log where at > now() - interval '1 day' and message like 'bot %'"));
check('un anonyme ne peut pas remplir le journal d’erreurs (120 appels → 100 au plus)', anonDay <= 100, `${anonDay} lignes`);
await rpc(B, 'log_error', { page: 'x', message: `vraie erreur ${run}`, agent: 'test' });
check('… et les vraies erreurs d’un compte connecté sont toujours enregistrées', psql(`select count(*) from public.error_log where message = 'vraie erreur ${run}'`) === '1');
const many = await rest(C, 'items', { method: 'POST', body: Array.from({ length: 1000 }, (_, i) => ({ source: 'wikidata', source_id: `Q${100000 + i}`, type: 'film', title: `t${i}` })) });
check('1 000 fiches d’un coup restent possibles (import Netflix)', ok(many), `${many.status} ${JSON.stringify(many.data).slice(0, 120)}`);
const nfr = await burst(8, async () => { await rpc(C, 'friend_request', { target_pseudo: A.pseudo }); return rest(A, `friendships?requester=eq.${C.id}`, { method: 'DELETE' }); });
const notifA = Number(psql(`select count(*) from public.notifications where user_id = '${A.id}' and kind = 'friends'`));
check('demande d’ami refusée puis renvoyée en boucle → A n’est pas inondée de notifications', notifA <= 3, `${notifA} notifications pour ${nfr} refus`);

// ------------------------------------------------------------------ 5 bis. Edge Functions (servies par la pile locale)
console.log('\n— 5 bis. Fonctions serveur (notifications, santé) —');
const fnCall = (name, headers = {}, body = {}) => fetch(`${API}/functions/v1/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.text() }));
const fnUp = (await fnCall('send-notifications').catch(() => null)) !== null;
if (fnUp) {
  check('send-notifications sans jeton → refusé', (await fnCall('send-notifications')).status === 403);
  check('send-notifications avec la clé publique seule → refusé', (await fnCall('send-notifications', { authorization: `Bearer ${env.ANON}`, apikey: env.ANON })).status === 403);
  check('send-notifications avec un faux secret de tâche planifiée → refusé', (await fnCall('send-notifications', { 'x-cron-secret': 'devine' })).status === 403);
  check('un compte ne peut demander que la notification test (pas l’envoi à tous)', (await fnCall('send-notifications', { authorization: `Bearer ${C.token}`, apikey: env.ANON }, {})).status === 400);
  check('health-check sans être admin → refusé', (await fnCall('health-check', { authorization: `Bearer ${C.token}`, apikey: env.ANON })).status === 403);
  await rest(C, 'notification_prefs', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { user_id: C.id, types: { system: { on: true, channel: 'app' } } } });
  for (let i = 0; i < 15; i++) await fnCall('send-notifications', { authorization: `Bearer ${C.token}`, apikey: env.ANON }, { test: true, kind: 'system' });
  const tests = Number(psql(`select count(*) from public.notifications where user_id = '${C.id}' and ref like 'test:%'`));
  check('15 notifications test en boucle → 10 au plus dans la base', tests <= 10, `${tests} lignes`);
} else console.log('   (fonctions serveur non servies par cette pile : partie sautée)');

// ------------------------------------------------------------------ 6. mots de passe et connexion (réglages de la pile locale = ceux du site)
console.log('\n— 6. Connexion —');
const tok = (email, password) => fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password, ...CAPTCHA }) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const wrongPass = await tok(A.email, 'mauvais-mdp'), unknown = await tok(`personne-${run}@test.local`, 'mauvais-mdp');
check('même message pour « email inconnu » et « mauvais mot de passe »', wrongPass.body.msg === unknown.body.msg || wrongPass.body.error_description === unknown.body.error_description, `${JSON.stringify(wrongPass.body)} / ${JSON.stringify(unknown.body)}`);
const weak = await fetch(`${API}/auth/v1/signup`, { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: `faible-${run}@test.local`, password: '123456', ...CAPTCHA }) });
console.log(`   (info) inscription avec le mot de passe « 123456 » : ${weak.status < 300 ? 'acceptée' : 'refusée'} sur la pile locale (longueur minimale réglée par PASSWORD_MIN)`);

done();
