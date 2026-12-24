// V5 mission 3 — bannissement, testé directement contre l'API (comme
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
check('liste admin vide pour un non-admin', ((await rpc(A, 'admin_users')).data || []).length === 0);

// ---------------------------------------------------------------- bannissement
// C est amie avec A, et a une œuvre + une liste partagée par lien
await rpc(A, 'friend_request', { target_pseudo: C.pseudo }); await rpc(C, 'friend_accept', { other: A.id });
await rest(C, 'friend_shares', { method: 'POST', body: { owner: C.id, friend: A.id, shares: null } });
await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `Q${run}`, type: 'film', title: 'Dune' } });
const lst = (await rest(C, 'lists', { method: 'POST', prefer: 'return=representation', body: { user_id: C.id, name: 'Mes films', visibility: 'link' } })).data?.[0];
check('avant : A voit C dans ses amis', (await rest(A, 'friendships')).data.length === 1 && (await rpc(A, 'pseudos', { ids: [C.id] })).data.length === 1);
check('A ne lit pas la ligne de profil de C (vie privée V8)', (await rest(A, `profiles?user_id=eq.${C.id}`)).data.length === 0);
// V7 : plus de lien public (listes partagées aux amis inscrits seulement) → public_list ne renvoie jamais rien.
check('avant : la liste de C existe (lien public désactivé en V7)', !!lst && (await rpc(null, 'public_list', { token: lst.share_token })).data == null);

check('un non-admin ne peut pas bannir', (await rpc(A, 'admin_action', { action: 'bannir', target: C.id })).data === 'pas_admin');
check('un non-admin ne peut pas débannir', (await rpc(A, 'admin_action', { action: 'debannir', target: C.id })).data === 'pas_admin');
check('impossible de se bannir soi-même', (await rpc(ADM, 'admin_action', { action: 'bannir', target: ADM.id })).data === 'soi_meme');
check('l’admin bannit C avec un motif', (await rpc(ADM, 'admin_action', { action: 'bannir', target: C.id, note: 'Spam dans les commentaires' })).data === 'ok');

let r = await rest(C, 'items');
check('C (connexion encore ouverte) ne lit plus rien', r.status === 403 && /compte_suspendu/.test(JSON.stringify(r.data)), JSON.stringify(r));
r = await rest(C, 'items', { method: 'POST', body: { source: 'wikidata', source_id: `Q2${run}`, type: 'film', title: 'Alien' } });
check('C ne peut plus rien écrire', r.status === 403, JSON.stringify(r));
r = await rpc(C, 'my_admin_status');
check('C ne peut plus appeler de fonction', r.status === 403);
const login = await fetch('http://localhost:54321/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: (await import('../social/lib.mjs')).env.ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email: C.email, password: 'motdepasse123', ...(await import('../social/lib.mjs')).CAPTCHA }) }).then((x) => x.json());
check('C ne peut plus se reconnecter (Supabase refuse)', !login.access_token && /banned/i.test(JSON.stringify(login)), JSON.stringify(login));
check('A ne voit plus C dans ses amis', (await rest(A, 'friendships')).data.length === 0);
check('A ne lit plus le pseudo de C', (await rpc(A, 'pseudos', { ids: [C.id] })).data.length === 0);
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
// ---- caches partagés (migration_v5_securite2.sql) : voir et effacer les ajouts d'un compte sans le bannir
const n = Date.now() % 1e9;
await rest(B, 'translations_cache', { method: 'POST', body: [{ hash: `b${n}`.padEnd(64, 'b'), translated: 'fausse traduction' }, { hash: `c${n}`.padEnd(64, 'c'), translated: 'autre' }] });
await rest(B, 'people', { method: 'POST', body: { id: `Q9${n}`, name: 'Faux acteur' } });
await rest(A, 'translations_cache', { method: 'POST', body: { hash: `a${n}`.padEnd(64, 'a'), translated: 'traduction honnête' } });
check('admin : le nombre d’ajouts aux caches de B est visible (3)', ((await rpc(ADM, 'admin_users')).data || []).find((u) => u.id === B.id)?.ajouts_caches === 3);
check('un compte normal ne peut pas effacer les ajouts d’un autre', (await rpc(A, 'admin_action', { action: 'purger_caches', target: B.id })).data === 'pas_admin');
check('admin : « purger_caches » accepté', (await rpc(ADM, 'admin_action', { action: 'purger_caches', target: B.id })).data === 'ok');
const left = execSync(`PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -tAc "select (select count(*) from public.translations_cache where hash in ('${`b${n}`.padEnd(64, 'b')}', '${`c${n}`.padEnd(64, 'c')}')) + (select count(*) from public.people where id = 'Q9${n}'), (select count(*) from public.translations_cache where hash = '${`a${n}`.padEnd(64, 'a')}')"`).toString().trim();
check('ajouts de B effacés, ceux de A gardés', left === '0|1', left);
check('B n’est pas banni pour autant', ((await rpc(ADM, 'admin_users')).data || []).find((u) => u.id === B.id)?.banni === false);
check('action notée dans le journal', ((await rest(ADM, 'admin_log?action=eq.purger_caches')).data || []).length >= 1);
done();
