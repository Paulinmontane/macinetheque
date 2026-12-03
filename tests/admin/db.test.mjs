// V5 mission 3 — pubs et bannissement, testés directement contre l'API (comme
// un utilisateur malveillant le ferait). Pile locale démarrée, puis :
//   ADMIN_EMAIL=<compte déclaré admin permanent> KEYS_FILE=<pile>/keys.env node tests/admin/db.test.mjs
// Le compte admin est créé par le test ; il doit être rendu admin permanent avec
//   insert into public.admins (user_id, permanent) select id, true from auth.users where email = '<ADMIN_EMAIL>';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
import { execSync } from 'node:child_process';

const run = Date.now().toString(36).slice(-5);
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const ADM = await mk('admin'), A = await mk('alice'), B = await mk('bob'), C = await mk('chloe');
// l'admin : déclaré dans la base (comme Paulin), via psql sur la pile locale
execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -qc "insert into public.admins (user_id, permanent) values ('${ADM.id}', true) on conflict do nothing"`);
const show = async (u) => (await rpc(u, 'my_ads')).data?.show;
// remise à zéro des réglages du site (tests rejouables)
await rpc(ADM, 'admin_set_site_ads', { ads_enabled: true, close_friends_free: true });

// ---------------------------------------------------------------- pubs
check('pubs visibles par défaut pour un compte normal', await show(A) === true);
check('jamais de pub pour l’admin', await show(ADM) === false);
let r = await rest(A, 'ad_status', { method: 'POST', body: { user_id: A.id, ad_free: true } });
check('impossible de s’ajouter soi-même « sans pub » (insertion directe)', r.status >= 400 && await show(A) === true, JSON.stringify(r));
r = await rpc(A, 'admin_set_ads', { target: A.id, ad_free: true });
check('impossible via la fonction admin', r.data === 'pas_admin' && await show(A) === true, JSON.stringify(r));
r = await rest(A, 'site_settings?id=eq.1', { method: 'PATCH', body: { ads_enabled: false } });
check('impossible de couper les pubs du site', (await rest(A, 'site_settings')).data[0]?.ads_enabled === true, JSON.stringify(r));
check('un non-admin ne peut pas couper les pubs via la fonction', (await rpc(A, 'admin_set_site_ads', { ads_enabled: false })).data === 'pas_admin');

check('admin : B passe « sans pub »', (await rpc(ADM, 'admin_set_ads', { target: B.id, ad_free: true })).data === 'ok' && await show(B) === false);
check('B lit son propre statut', (await rest(B, 'ad_status')).data?.[0]?.ad_free === true);
check('A ne voit pas le statut de B', (await rest(A, `ad_status?user_id=eq.${B.id}`)).data?.length === 0);
r = await rest(B, `ad_status?user_id=eq.${B.id}`, { method: 'PATCH', body: { ad_free: false, close_friend: true } });
check('B ne peut pas modifier sa ligne', (await rest(B, 'ad_status')).data?.[0]?.close_friend === false, JSON.stringify(r));
check('admin : C dans « Amis proches » → sans pub', (await rpc(ADM, 'admin_set_ads', { target: C.id, close_friend: true })).data === 'ok' && await show(C) === false);
await rpc(ADM, 'admin_set_site_ads', { close_friends_free: false });
check('groupe « Amis proches » remis avec pubs → C en a', await show(C) === true && await show(B) === false);
await rpc(ADM, 'admin_set_site_ads', { close_friends_free: true });
await rpc(ADM, 'admin_set_site_ads', { ads_enabled: false });
check('interrupteur global coupé → plus de pub pour personne', await show(A) === false && await show(C) === false);
await rpc(ADM, 'admin_set_site_ads', { ads_enabled: true });
check('interrupteur global rallumé → A revoit des pubs', await show(A) === true);
const list = (await rpc(ADM, 'admin_users')).data || [];
check('liste admin : colonnes sans_pub et ami_proche', list.find((u) => u.id === B.id)?.sans_pub === true && list.find((u) => u.id === C.id)?.ami_proche === true);
check('liste admin vide pour un non-admin', ((await rpc(A, 'admin_users')).data || []).length === 0);

// ---------------------------------------------------------------- bannissement
// C est amie avec A, et a une œuvre + une liste partagée par lien
await rpc(A, 'friend_request', { target_pseudo: C.pseudo }); await rpc(C, 'friend_accept', { other: A.id });
await rest(C, 'friend_shares', { method: 'POST', body: { owner: C.id, friend: A.id, shares: null } });
await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Dune' } });
const lst = (await rest(C, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: C.id, name: 'Mes films', visibility: 'link' } })).data?.[0];
check('avant : A voit C dans ses amis', (await rest(A, 'friendships')).data.length === 1 && (await rest(A, `profiles?user_id=eq.${C.id}`)).data.length === 1);
check('avant : le lien public de la liste de C marche', !!lst && (await rpc(null, 'public_list', { token: lst.share_token })).data?.name === 'Mes films');

check('un non-admin ne peut pas bannir', (await rpc(A, 'admin_action', { action: 'bannir', target: C.id })).data === 'pas_admin');
check('un non-admin ne peut pas débannir', (await rpc(A, 'admin_action', { action: 'debannir', target: C.id })).data === 'pas_admin');
check('impossible de se bannir soi-même', (await rpc(ADM, 'admin_action', { action: 'bannir', target: ADM.id })).data === 'soi_meme');
check('l’admin bannit C avec un motif', (await rpc(ADM, 'admin_action', { action: 'bannir', target: C.id, note: 'Spam dans les commentaires' })).data === 'ok');

r = await rest(C, 'items');
check('C (connexion encore ouverte) ne lit plus rien', r.status === 403 && /compte_suspendu/.test(JSON.stringify(r.data)), JSON.stringify(r));
r = await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `Q2${run}`, type: 'film', title: 'Alien' } });
check('C ne peut plus rien écrire', r.status === 403, JSON.stringify(r));
r = await rpc(C, 'my_ads');
check('C ne peut plus appeler de fonction', r.status === 403);
const login = await fetch('http://localhost:54321/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: (await import('../social/lib.mjs')).env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: C.email, password: 'motdepasse123' }) }).then((x) => x.json());
check('C ne peut plus se reconnecter (Supabase refuse)', !login.access_token && /banned/i.test(JSON.stringify(login)), JSON.stringify(login));
check('A ne voit plus C dans ses amis', (await rest(A, 'friendships')).data.length === 0);
check('A ne lit plus le profil de C', (await rest(A, `profiles?user_id=eq.${C.id}`)).data.length === 0);
check('le profil de C est fermé (friend_view)', JSON.stringify((await rpc(A, 'friend_view', { friend: C.id })).data || null).indexOf('Dune') < 0);
check('le lien public de sa liste ne s’ouvre plus', (await rpc(null, 'public_list', { token: lst.share_token })).data == null);
check('C introuvable dans la recherche de pseudos', !JSON.stringify((await rpc(B, 'search_pseudos', { q: 'chloe' })).data || []).includes(C.id));
const banned = ((await rpc(ADM, 'admin_users')).data || []).find((u) => u.id === C.id);
check('liste admin : banni + motif', banned?.banni === true && banned?.motif_ban === 'Spam dans les commentaires', JSON.stringify(banned));
const log = (await rest(ADM, 'admin_log?order=at.desc&limit=1')).data?.[0];
check('journal : bannissement avec motif', log?.action === 'bannir' && log?.detail === 'Spam dans les commentaires');
check('un non-admin ne lit pas le journal', ((await rest(A, 'admin_log')).data || []).length === 0);

check('l’admin débannit C', (await rpc(ADM, 'admin_action', { action: 'debannir', target: C.id })).data === 'ok');
const C2 = await user(C.email);
check('C se reconnecte', !!C2.token);
check('ses données sont intactes', (await rest(C2, 'items')).data?.length === 1);
check('A revoit C dans ses amis', (await rest(A, 'friendships')).data.length === 1);
check('motif effacé de la liste admin', ((await rpc(ADM, 'admin_users')).data || []).find((u) => u.id === C.id)?.motif_ban == null);
done();
