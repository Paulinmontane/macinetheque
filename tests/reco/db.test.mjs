// Tests de la base pour la V6 (migration_v6_suggestions.sql) : types de refus, « friends_loved » v2
// (compatibilité lissée, avis négatifs, confidentialité, amis bloqués ou bannis, quota, droits).
//   KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env PGPASSWORD=postgres node tests/reco/db.test.mjs
import { execFileSync } from 'node:child_process';
import { user, rest, rpc, check, done, env } from '../social/lib.mjs';
const run = Date.now().toString(36).slice(-5);
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-At', '-c', q], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || 'postgres' } }).toString().trim();
const mk = async (name) => { const u = await user(`${name}-${run}@test.local`); u.pseudo = `${name}_${run}`; await rest(u, 'profiles', { method: 'POST', body: { user_id: u.id, pseudo: u.pseudo } }); return u; };
const [A, B, C, D, F, E] = await Promise.all(['moi', 'romain', 'lea', 'marc', 'fanny', 'inconnu'].map(mk));
const item = async (u, source, source_id, title, year, extra = {}) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { source, source_id, type: 'film', title, year, genres: ['Drame'], ...extra } })).data[0];
const rate = (u, it, rating) => rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating, watched_on: '2026-11-01' } });
const befriend = async (a, b, sharesNotes = true) => {
  await rpc(a, 'friend_request', { target_pseudo: b.pseudo }); await rpc(b, 'friend_accept', { other: a.id });
  if (sharesNotes) await rest(b, 'friend_shares', { method: 'POST', body: { owner: b.id, friend: a.id, shares: { notes: true } } });
};

// ---- les films : A en a vu deux (Dune, Heat) ; chaque ami a noté les mêmes et d'autres
const films = { dune: ['wikidata', `Q1${run}`, 'Dune', 2021], heat: ['wikidata', `Q2${run}`, 'Heat', 1995], parasite: ['wikidata', `Q3${run}`, 'Parasite', 2019], joker: ['wikidata', `Q4${run}`, 'Joker', 2019], vu: ['wikidata', `Q5${run}`, 'Déjà vu par moi', 2000] };
const mine = {};
mine.dune = await item(A, ...films.dune); mine.heat = await item(A, ...films.heat);
await rate(A, mine.dune, 5); await rate(A, mine.heat, 4);
// A a déjà vu « Déjà vu » via iTunes (identifiant Wikidata connu) : ne doit jamais être proposé
mine.vu = await item(A, 'itunes', `9${run}`, 'Un autre titre', 2000, { wikidata_id: films.vu[1] });
await rate(A, mine.vu, 4);

// B : 3 films en commun (Dune écart 0, Heat écart 2, « Déjà vu » via Wikidata écart 1 → écart moyen 1 → (3×75+300)/8 = 66 %), partage ses notes
await befriend(A, B);
const b = {}; for (const k of Object.keys(films)) b[k] = await item(B, ...films[k]);
await rate(B, b.dune, 5); await rate(B, b.heat, 2); await rate(B, b.parasite, 5); await rate(B, b.joker, 2); await rate(B, b.vu, 5);
// F : un seul film en commun, mêmes notes (100 % observés mais lissés), partage ses notes ; adore Joker
await befriend(A, F);
const f = {}; for (const k of ['dune', 'joker']) f[k] = await item(F, ...films[k]);
await rate(F, f.dune, 5); await rate(F, f.joker, 5);
// C : ami qui NE partage PAS ses notes ; D : ami bloqué ensuite ; E : pas ami
await befriend(A, C, false);
await rate(C, await item(C, ...films.parasite), 5);
await befriend(A, D);
const d = await item(D, 'wikidata', `Q6${run}`, 'Film de Marc', 2010); await rate(D, d, 5);
await rate(E, await item(E, 'wikidata', `Q7${run}`, 'Film d’un inconnu', 2012), 5);

let rows = (await rpc(A, 'friends_loved')).data;
const row = (id) => rows.find((r) => r.source_id === id);
check('friends_loved v2 répond avec fans, cons et score', Array.isArray(rows) && rows.every((r) => Array.isArray(r.fans) && Array.isArray(r.cons) && r.score != null), JSON.stringify(rows).slice(0, 200));
const para = row(films.parasite[1]);
check('Parasite : adoré par Romain (5★), compatibilité lissée 66 %', para?.fans.length === 1 && para.fans[0].pseudo === B.pseudo && para.fans[0].rating === 5 && para.fans[0].compat === 66, JSON.stringify(para?.fans));
const joker = row(films.joker[1]);
check('Joker : adoré par Fanny, « n’a pas aimé » de Romain (2★, compatible)', joker?.fans.some((x) => x.pseudo === F.pseudo && x.rating === 5) && joker.cons.some((x) => x.pseudo === B.pseudo && x.rating === 2), JSON.stringify(joker));
check('1 seul film en commun : 100 % observé devient 67 % (jamais 100 %)', joker?.fans.find((x) => x.pseudo === F.pseudo)?.compat === 67, JSON.stringify(joker?.fans));
check('les œuvres que j’ai déjà vues ne sont pas proposées (Dune, Heat)', !row(films.dune[1]) && !row(films.heat[1]));
check('même film vu via iTunes (identifiant Wikidata connu) : jamais proposé', !row(films.vu[1]));
check('un ami qui ne partage pas ses notes : rien ne sort', !rows.some((r) => r.fans.some((x) => x.pseudo === C.pseudo)));
check('quelqu’un qui n’est pas mon ami : rien ne sort', !rows.some((r) => r.title.includes('inconnu')));
check('aucune donnée privée dans la réponse (pas d’email)', !JSON.stringify(rows).includes('@'));
check('un avis de 2★ seul ne crée pas de suggestion', !rows.some((r) => r.fans.length === 0));
// bloqué
const before = rows.some((r) => r.title === 'Film de Marc');
await rest(A, 'blocks', { method: 'POST', body: { blocker: A.id, blocked: D.id } });
rows = (await rpc(A, 'friends_loved')).data;
check('ami bloqué : ses avis disparaissent', before && !rows.some((r) => r.title === 'Film de Marc'), `avant=${before}`);
// banni (par la base)
const g = await item(F, 'wikidata', `Q8${run}`, 'Film de Fanny', 2015); await rate(F, g, 5);
check('(avant bannissement) Fanny a un film proposé', (await rpc(A, 'friends_loved')).data.some((r) => r.title === 'Film de Fanny'));
sql(`update auth.users set banned_until = '2999-12-31' where id = '${F.id}'`);
rows = (await rpc(A, 'friends_loved')).data;
check('ami banni : ses avis disparaissent', !rows.some((r) => r.title === 'Film de Fanny' || r.fans.some((x) => x.pseudo === F.pseudo)));
sql(`update auth.users set banned_until = null where id = '${F.id}'`);
// droits
const anon = await fetch('http://localhost:54321/rest/v1/rpc/friends_loved', { method: 'POST', headers: { apikey: env.ANON, 'content-type': 'application/json' }, body: '{}' });
check('sans connexion : friends_loved est refusée', anon.status >= 400, String(anon.status));
check('rate_hit n’est pas appelable depuis l’API', (await rpc(A, 'rate_hit', { p_bucket: 'x', p_max: 1, p_window: '1 hour' })).status >= 400);
// quota : 120 appels par heure
const G = await mk('quota');
let limited = null;
for (let i = 1; i <= 125 && !limited; i += 1) { const r = await rpc(G, 'friends_loved'); if (r.status >= 400) limited = { i, body: JSON.stringify(r.data) }; }
check('quota : refus à partir du 121e appel dans l’heure', limited?.i === 121 && /limite_atteinte/.test(limited.body), JSON.stringify(limited));

// ---- types de refus
const dis = (u, source_id, kind) => rest(u, 'dismissed_suggestions', { method: 'POST', prefer: 'return=representation', body: { source: 'wikidata', source_id, type: 'film', title: `Refus ${source_id}`, ...(kind ? { kind } : {}) } });
check('refus sans type : « skip » par défaut', (await dis(A, `R0${run}`)).data[0]?.kind === 'skip');
for (const kind of ['skip', 'genre', 'more', 'seen']) check(`refus de type « ${kind} » accepté`, (await dis(A, `R-${kind}${run}`, kind)).status === 201);
check('type de refus inconnu : refusé par la base', (await dis(A, `Rx${run}`, 'zzz')).status >= 400);
check('les refus d’un autre compte sont invisibles', (await rest(B, `dismissed_suggestions?user_id=eq.${A.id}`)).data.length === 0);
check('on ne peut pas supprimer le refus de quelqu’un d’autre', ((await rest(B, `dismissed_suggestions?user_id=eq.${A.id}`, { method: 'DELETE', prefer: 'return=representation' })).data || []).length === 0);
check('on ne peut pas ajouter un refus au nom de quelqu’un d’autre', (await rest(B, 'dismissed_suggestions', { method: 'POST', body: { user_id: A.id, source: 'wikidata', source_id: 'zz', type: 'film', title: 'Faux' } })).status >= 400);
check('on ne peut pas changer le type d’un refus (pas de modification) ', (await rest(A, `dismissed_suggestions?source_id=eq.R-skip${run}`, { method: 'PATCH', prefer: 'return=representation', body: { kind: 'more' } })).status >= 400);
check('annuler un refus (supprimer le sien) fonctionne', (await rest(A, `dismissed_suggestions?source_id=eq.R-more${run}`, { method: 'DELETE', prefer: 'return=representation' })).data.length === 1);
check('anon : la table des refus est fermée', (await fetch('http://localhost:54321/rest/v1/dismissed_suggestions?select=kind', { headers: { apikey: env.ANON } })).status >= 400 || (await (await fetch('http://localhost:54321/rest/v1/dismissed_suggestions?select=kind', { headers: { apikey: env.ANON } })).json()).length === 0);
done();
