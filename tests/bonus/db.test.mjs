// Tests de la base pour les idées bonus de la V6 (migration_v6_bonus.sql) : duo_match (« Soirée à deux »).
// Pile locale + comptes de test, jamais les vraies données.
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/bonus/db.test.mjs
import { execFileSync } from 'node:child_process';
import { user, rest, rpc, check, done } from '../social/lib.mjs';
const run = Date.now().toString(36).slice(-5);
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-At', '-c', q], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString().trim();
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const [A, B, C, D, E, F] = await Promise.all(['moi', 'lea', 'secret', 'bloque', 'inconnu', 'debutant'].map(mk));
const item = async (u, source_id, title, genres, extra = {}) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id, type: 'film', title, year: 2010, genres, ...extra } })).data[0];
const rate = (u, it, rating) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01' } });
const befriend = async (a, b, sharesNotes = false) => {
  await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id });
  if (sharesNotes) await rest(b, 'friend_shares', { method: 'POST', body: { owner: b.id, friend: a.id, shares: { notes: true } } });
};
const villeneuve = [{ id: `Q9${run}`, name: 'Denis Villeneuve' }];
/** Un ami « fan de science-fiction, n'aime pas les comédies », qui a vu Arrival. */
async function sciFiFan(u) {
  const films = [
    ['Q1', 'SF 1', ['Science-fiction'], 5, { directors: villeneuve }], ['Q2', 'SF 2', ['Science-fiction'], 5], ['Q3', 'SF 3', ['Science-fiction', 'Drame'], 4],
    ['Q4', 'Comédie 1', ['Comédie'], 1], ['Q5', 'Comédie 2', ['Comédie'], 2], [`QA${run}`, 'Arrival', ['Science-fiction'], 5, { directors: villeneuve }],
  ];
  for (const [id, title, genres, r, extra] of films) await rate(u, await item(u, id === `QA${run}` ? id : `${id}${run}${u.pseudo.slice(0, 2)}`, title, genres, extra), r);
}
await sciFiFan(B); await sciFiFan(C); await sciFiFan(D);
await rate(C, await item(C, `Q6${run}C`, 'Film solo', ['Drame'], { directors: [{ id: `Q8${run}`, name: 'Réalisateur solo' }] }), 5); // un réalisateur noté une seule fois
await befriend(A, B, true); // Léa me montre ses notes
await befriend(A, C, false); // « secret » ne me montre rien
await befriend(A, D, true);
await befriend(A, F, true);
await rest(A, 'blocks', { method: 'POST', body: { blocker: A.id, blocked: D.id } });
await rate(F, await item(F, `QF${run}`, 'Un seul', ['Drame']), 5); // « débutant » : 1 seule note

const works = [
  { k: `wikidata:QX${run}`, q: `QX${run}`, g: ['Science-fiction'], d: [villeneuve[0].id] }, // SF de Villeneuve, pas vue
  { k: `wikidata:QY${run}`, q: `QY${run}`, g: ['Comédie'] }, // comédie
  { k: `wikidata:QA${run}`, q: `QA${run}`, g: ['Science-fiction'] }, // Arrival : déjà vue par l'ami
  { k: `itunes:777${run}`, q: '', g: ['Western'] }, // genre inconnu de l'ami
];
const byKey = (rows) => new Map((Array.isArray(rows) ? rows : []).map((r) => [r.k, r.match]));

// ---- un ami qui me montre ses notes
let r = await rpc(A, 'duo_match', { p_friend: B.id, p_works: works });
let m = byKey(r.data);
check('duo_match répond pour un ami (200)', r.status === 200, JSON.stringify(r.data));
check('ne renvoie que des clés et des niveaux d’accord (aucune note, aucun titre)', Array.isArray(r.data) && r.data.every((row) => Object.keys(row).sort().join(',') === 'k,match'), JSON.stringify(r.data));
check('science-fiction de son réalisateur préféré : très bon accord', m.get(`wikidata:QX${run}`) >= 75, JSON.stringify([...m]));
check('comédie (genre qu’il n’aime pas) : accord faible', m.get(`wikidata:QY${run}`) < 45, JSON.stringify([...m]));
check('genre inconnu : accord neutre (50)', m.get(`itunes:777${run}`) === 50);
check('ami qui partage ses notes : ce qu’il a déjà vu (Arrival) est retiré', !m.has(`wikidata:QA${run}`));

// ---- un ami qui ne me montre pas ses notes : on ne dit rien de ce qu'il a vu
r = await rpc(A, 'duo_match', { p_friend: C.id, p_works: works });
m = byKey(r.data);
check('ami qui ne partage pas ses notes : ça marche quand même (accords calculés)', r.status === 200 && m.get(`wikidata:QX${run}`) >= 75, JSON.stringify(r.data));
check('ami qui ne partage pas ses notes : on ne révèle pas ce qu’il a vu (Arrival reste)', m.has(`wikidata:QA${run}`));
check('ami qui ne partage pas ses notes : un genre noté moins de 3 fois ne dit rien (comédie : 2 notes → accord neutre 50)', m.get(`wikidata:QY${run}`) === 50, JSON.stringify([...m]));
check('ami qui ne partage pas ses notes : accords arrondis à 5 près (pas de note précise à deviner)', [...m.values()].every((v) => v % 5 === 0), JSON.stringify([...m]));
// œuvre inventée « un seul réalisateur » : un réalisateur noté une seule fois ne compte pas
r = await rpc(A, 'duo_match', { p_friend: C.id, p_works: [{ k: 'x:solo', g: [], d: [`Q8${run}`] }] });
check('ami qui ne partage pas ses notes : un réalisateur noté une seule fois ne dit rien (50)', byKey(r.data).get('x:solo') === 50, JSON.stringify(r.data));

// ---- refus
r = await rpc(A, 'duo_match', { p_friend: E.id, p_works: works });
check('pas ami : refusé (pas_ami)', r.status >= 400 && /pas_ami/.test(JSON.stringify(r.data)), JSON.stringify(r.data));
r = await rpc(A, 'duo_match', { p_friend: D.id, p_works: works });
check('ami bloqué : refusé', r.status >= 400 && /pas_ami/.test(JSON.stringify(r.data)), JSON.stringify(r.data));
r = await rpc(A, 'duo_match', { p_friend: F.id, p_works: works });
check('ami avec trop peu de notes : message clair (pas_assez_de_notes)', r.status >= 400 && /pas_assez_de_notes/.test(JSON.stringify(r.data)), JSON.stringify(r.data));
r = await rpc(A, 'duo_match', { p_friend: A.id, p_works: works });
check('soi-même : refusé', r.status >= 400 && /pas_ami/.test(JSON.stringify(r.data)));
r = await rpc(A, 'duo_match', { p_friend: B.id, p_works: Array.from({ length: 81 }, (_, i) => ({ k: `x:${i}` })) });
check('plus de 80 œuvres : refusé', r.status >= 400 && /trop_d_oeuvres/.test(JSON.stringify(r.data)));
r = await rpc(A, 'duo_match', { p_friend: B.id, p_works: [{ k: 'x:1', g: 'pas une liste', d: { a: 1 } }, 'texte', { q: 'sans clé' }] });
check('données bizarres : pas d’erreur, seules les œuvres valides sont traitées', r.status === 200 && r.data.length === 1 && r.data[0].k === 'x:1', JSON.stringify(r.data));
r = await rpc(null, 'duo_match', { p_friend: B.id, p_works: works });
check('sans être connecté : interdit', r.status === 401 || r.status === 403 || (r.status === 200 && !r.data?.length), `${r.status} ${JSON.stringify(r.data)}`);
check('la fonction est « security definer », sans accès pour anon', sql("select prosecdef from pg_proc where proname = 'duo_match'") === 't' && sql("select has_function_privilege('anon', 'public.duo_match(uuid, jsonb)', 'execute')") === 'f');

// ---- limite anti-abus : 60 par heure
sql(`delete from public.rate_limits where user_id = '${A.id}'`);
let last;
for (let i = 0; i < 61; i += 1) last = await rpc(A, 'duo_match', { p_friend: B.id, p_works: works.slice(0, 1) });
check('limite : la 61e recherche de l’heure est refusée (limite_atteinte)', last.status >= 400 && /limite_atteinte/.test(JSON.stringify(last.data)), JSON.stringify(last.data));

// ---- rejouable
let replay = 'ok';
try { execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-f', new URL('../../supabase/migration_v6_bonus.sql', import.meta.url).pathname], { env: { ...process.env, PGPASSWORD: 'postgres' }, stdio: 'pipe' }); } catch (error) { replay = error.stderr?.toString(); }
check('migration_v6_bonus.sql est rejouable (collée deux fois : aucune erreur)', replay === 'ok', replay);
const schema = (await import('node:fs')).readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');
check('schema.sql contient la même fonction', schema.includes('create or replace function public.duo_match(p_friend uuid, p_works jsonb)'));
done();
