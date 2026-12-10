// Tests de la base pour la table item_tmdb (V6 mission 3) : chacun ne voit et ne modifie que SES lignes,
// limites de taille, suppression en cascade, migration rejouable. Pile locale + comptes de test uniquement.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/tmdb/db.test.mjs
import { execFileSync } from 'node:child_process';
import { user, rest, check, done } from '../social/lib.mjs';

const run = Date.now().toString(36).slice(-5);
const A = await user(`tmdb-a-${run}@test.local`);
const B = await user(`tmdb-b-${run}@test.local`);
const item = async (u, n) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id: `Q8${run.length}${n}${Date.now() % 100000}`, type: 'film', title: `Film ${n}` } })).data[0];
const a1 = await item(A, 1);
const a2 = await item(A, 2);
const b1 = await item(B, 3);
const row = (it, extra = {}) => ({ item_id: it.id, tmdb_id: 550, keywords: ['time travel', 'dream'], rating_public: 8.4, votes_public: 25000, ...extra });

// ---- ajout, lecture, mise à jour de SES lignes
let r = await rest(A, 'item_tmdb', { method: 'POST', prefer: 'return=representation', body: row(a1) });
check('ajouter la fiche TMDB de sa propre œuvre', r.status === 201 && r.data[0].tmdb_id === 550 && r.data[0].user_id === A.id, JSON.stringify(r));
r = await rest(A, 'item_tmdb', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: row(a1, { rating_public: 8.5 }) });
check('« upsert » : la même œuvre est mise à jour, pas dupliquée', (r.status === 200 || r.status === 201) && (await rest(A, 'item_tmdb?select=*')).data.length === 1 && (await rest(A, 'item_tmdb?select=rating_public')).data[0].rating_public === 8.5);
r = await rest(A, 'item_tmdb', { method: 'POST', prefer: 'return=representation', body: row(a2, { tmdb_id: null, keywords: [], rating_public: null, votes_public: null }) });
check('« introuvable chez TMDB » (tmdb_id vide) est enregistrable', r.status === 201 && r.data[0].tmdb_id === null);

// ---- isolation entre comptes
r = await rest(B, 'item_tmdb?select=*');
check('un autre compte ne voit aucune de mes lignes', r.status === 200 && r.data.length === 0, JSON.stringify(r.data));
r = await rest(B, 'item_tmdb', { method: 'POST', body: row(a1) });
check('un autre compte ne peut pas ajouter une ligne sur MON œuvre', r.status >= 400, String(r.status));
r = await rest(B, 'item_tmdb', { method: 'POST', body: { ...row(b1), user_id: A.id } });
check('… ni se faire passer pour moi (user_id d’un autre)', r.status >= 400, String(r.status));
await rest(B, 'item_tmdb', { method: 'POST', body: row(b1, { tmdb_id: 603 }) });
r = await rest(A, `item_tmdb?item_id=eq.${b1.id}&select=*`);
check('je ne vois pas les lignes de l’autre compte', r.data.length === 0);
r = await rest(B, `item_tmdb?item_id=eq.${a1.id}`, { method: 'PATCH', prefer: 'return=representation', body: { tmdb_id: 1 } });
check('un autre compte ne peut pas modifier ma ligne', !r.data?.length, JSON.stringify(r.data));
r = await rest(B, `item_tmdb?item_id=eq.${a1.id}`, { method: 'DELETE', prefer: 'return=representation' });
check('… ni la supprimer', !r.data?.length && (await rest(A, `item_tmdb?item_id=eq.${a1.id}&select=tmdb_id`)).data.length === 1);
r = await rest(null, 'item_tmdb?select=*');
check('sans connexion : aucun accès', r.status === 401 || r.status === 403 || (Array.isArray(r.data) && !r.data.length), String(r.status));
r = await rest(A, `item_tmdb?item_id=eq.${a1.id}`, { method: 'PATCH', prefer: 'return=representation', body: { item_id: b1.id } });
check('je ne peux pas rattacher ma ligne à l’œuvre de quelqu’un d’autre', r.status >= 400 || !r.data?.length, JSON.stringify(r));

// ---- limites de taille (anti-abus)
r = await rest(A, 'item_tmdb', { method: 'POST', body: row((await item(A, 4)), { keywords: Array.from({ length: 41 }, (_, i) => `mot ${i}`) }) });
check('plus de 40 mots-clés : refusé', r.status >= 400, String(r.status));
r = await rest(A, 'item_tmdb', { method: 'POST', body: row((await item(A, 5)), { keywords: Array.from({ length: 40 }, () => 'x'.repeat(200)) }) });
check('mots-clés démesurés (taille totale) : refusé', r.status >= 400, String(r.status));
r = await rest(A, 'item_tmdb', { method: 'POST', body: row((await item(A, 6)), { rating_public: 11 }) });
check('note du public hors de 0 à 10 : refusée', r.status >= 400, String(r.status));
r = await rest(A, 'item_tmdb', { method: 'POST', body: row((await item(A, 7)), { votes_public: -3 }) });
check('nombre de votes négatif : refusé', r.status >= 400, String(r.status));

// ---- suppression de l'œuvre : sa fiche TMDB part avec elle
await rest(A, `items?id=eq.${a1.id}`, { method: 'DELETE' });
check('supprimer l’œuvre supprime sa fiche TMDB', (await rest(A, `item_tmdb?item_id=eq.${a1.id}&select=*`)).data.length === 0);

// ---- migration rejouable, droits, RLS
const psql = (sql) => execFileSync('psql', ['-q', '-t', '-A', '-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString().trim();
check('la sécurité par ligne (RLS) est active sur item_tmdb', psql("select relrowsecurity from pg_class where oid = 'public.item_tmdb'::regclass") === 't');
check('anon n’a aucun droit sur item_tmdb', psql("select count(*) from information_schema.role_table_grants where table_name = 'item_tmdb' and grantee = 'anon'") === '0');
try {
  execFileSync('psql', ['-q', '-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', new URL('../../supabase/migration_v6_tmdb.sql', import.meta.url).pathname], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' }, stdio: 'pipe' });
  check('la migration se rejoue sans erreur ni perte de données', (await rest(A, 'item_tmdb?select=*')).data.length === 1);
} catch (error) { check('la migration se rejoue sans erreur', false, String(error.stderr || error)); }
done();
