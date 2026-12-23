// Test de la sauvegarde et du retour arrière de la base (supabase/sauvegarde/).
// Pile locale + comptes de test uniquement (jamais les vraies données). ATTENTION :
// la pile est recréée de zéro (cas « base perdue »).
//   PILE=…/pile-locale node tests/sauvegarde/db.test.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PILE = process.env.PILE || '/mnt/project-files/outils/pile-locale';
const REPO = path.resolve(import.meta.dirname, '../..');
const DIR = `${REPO}/supabase/sauvegarde`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sauvegarde-'));
process.env.KEYS_FILE = `${PILE}/keys.env`;
const up = () => {
  execFileSync('bash', [`${PILE}/up.sh`, REPO], { stdio: 'ignore' });
  // l'API peut mettre quelques secondes à lire le schéma : on attend qu'elle réponde vraiment
  const anon = /^ANON=(.*)$/m.exec(fs.readFileSync(`${PILE}/keys.env`, 'utf8'))[1];
  execFileSync('curl', ['-sf', '--retry', '30', '--retry-delay', '1', '--retry-all-errors', '-o', '/dev/null', '-H', `apikey: ${anon}`, '-H', `authorization: Bearer ${anon}`, 'http://localhost:54321/rest/v1/']);
};
const psql = (args, input) => execFileSync('psql', ['-h', 'localhost', '-p', '54322', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', ...args], { input, env: { ...process.env, PGPASSWORD: 'postgres' }, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
const sql = (q) => psql(['-f', '-'], q);
const fails = (q) => { try { sql(q); return ''; } catch (e) { return String(e.stderr); } };
// psql bloque node : une connexion HTTP gardée ouverte peut se fermer entre-temps, on n'en garde pas
const fetchNormal = globalThis.fetch;
globalThis.fetch = (url, o = {}) => fetchNormal(url, { ...o, headers: { ...o.headers, connection: 'close' } });

up();
let { user, rest, check, done } = await import('../social/lib.mjs');

const tablesOf = (s) => sql(`select tablename from pg_tables where schemaname='${s}' order by 1`).split('\n');
// différences entre la base et la copie, sur les colonnes de la copie (sans les clés secrètes)
const diff = () => tablesOf('sauvegarde_avant_v8').filter((t) => !t.startsWith('_') && t !== 'app_secrets').map((t) => {
  const cols = sql(`select sauvegarde_outils.colonnes('sauvegarde_avant_v8.${t}','public.${t}')`);
  const n = Number(sql(`select count(*) from ((select ${cols} from public.${t} except all select ${cols} from sauvegarde_avant_v8.${t}) union all (select ${cols} from sauvegarde_avant_v8.${t} except all select ${cols} from public.${t})) d`));
  return n ? `${t}:${n}` : '';
}).filter(Boolean).join(' ');
const count = (q) => Number(sql(`select count(*) from ${q}`));

// ------------------------------------------------------------ des données de test
const item = async (u, o) => (await rest(u, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', genres: ['Drame'], directors: ['Une « réalisatrice »'], actors: [], countries: ['France'], year: 2010, runtime: 110, ...o } })).data[0];
const A = await user('sauvegarde-a@test.local');
const B = await user('sauvegarde-b@test.local');
const items = [];
for (let i = 1; i <= 6; i += 1) {
  const u = i > 4 ? B : A;
  const it = await item(u, { source_id: `Q90${i}`, title: `Film ${i} : "guillemets", virgule\net $d$ à la ligne` });
  items.push(it);
  await rest(u, 'ratings', { method: 'POST', body: { item_id: it.id, rating: 3.5, comment: `Avis ${i} ✓`, watched_on: '2026-01-0' + i } });
}
await rest(A, 'watchlist', { method: 'POST', body: { item_id: items[3].id } });
sql(`insert into public.user_settings (user_id, prefs) values ('${A.id}', '{"a":1}') on conflict (user_id) do update set prefs = excluded.prefs;
     insert into public.profiles (user_id, pseudo) values ('${A.id}','sauvA'), ('${B.id}','sauvB') on conflict do nothing;
     insert into public.friendships (requester, addressee, status) values ('${A.id}','${B.id}','accepted');
     insert into public.app_secrets (name, value) values ('CRON_SECRET','ancien') on conflict (name) do update set value = excluded.value;`);

// ------------------------------------------------------------ outils et copie
psql(['-f', `${DIR}/outils.sql`]);
psql(['-f', `${DIR}/outils.sql`]);
check('outils.sql se colle deux fois sans erreur', true);
const copie = sql(`select * from sauvegarde_outils.copier('avant_v8')`);
check('copie faite (tables du site + comptes)', /items\|6/.test(copie) && /ratings\|6/.test(copie) && /_comptes\|\d/.test(copie), copie);
check('copie identique à la base', diff() === '', diff());
check('une copie existante n’est pas écrasée', /existe déjà/.test(fails(`select * from sauvegarde_outils.copier('avant_v8')`)));
for (const role of ['anon', 'authenticated']) {
  check(`${role} ne peut pas lire la copie`, /permission denied/.test(fails(`set role ${role}; select * from sauvegarde_avant_v8.items`)));
  check(`${role} ne peut pas lancer les outils`, /permission denied/.test(fails(`set role ${role}; select * from sauvegarde_outils.restaurer('avant_v8')`)));
}
const api = await rest(A, 'rpc/restaurer', { method: 'POST', body: { nom: 'avant_v8' } });
check('les outils sont invisibles depuis l’API', api.status === 404, `${api.status}`);

// ------------------------------------------------------------ une « V8 » qui tourne mal
sql(`alter table public.items add column mood text not null default 'neuf';
     create table public.v8_notes (id bigint generated always as identity primary key, item_id bigint not null references public.items(id) on delete cascade);`);
await rest(A, `items?id=eq.${items[0].id}`, { method: 'DELETE' });                  // film supprimé (et sa note)
await rest(A, `ratings?item_id=eq.${items[1].id}`, { method: 'PATCH', body: { rating: 1 } }); // note abîmée
const nouveau = await item(A, { source_id: 'Q999', title: 'Ajouté après la copie' });
await rest(A, 'ratings', { method: 'POST', body: { item_id: nouveau.id, rating: 5 } });
sql(`insert into public.v8_notes (item_id) values (${nouveau.id}); update public.app_secrets set value = 'neuf' where name = 'CRON_SECRET';`);

// ------------------------------------------------------------ 1. remettre ce qui manque
sql(`select * from sauvegarde_outils.recuperer('avant_v8')`);
check('récupérer : le film supprimé et sa note reviennent', count(`public.items where id=${items[0].id}`) === 1 && count(`public.ratings where item_id=${items[0].id}`) === 1);
check('récupérer : rien de ce qui a été ajouté n’est perdu', count(`public.items where id=${nouveau.id}`) === 1 && count(`public.v8_notes`) === 1);
check('récupérer : les lignes modifiées ne bougent pas', sql(`select rating from public.ratings where item_id=${items[1].id}`).startsWith('1'));

// ------------------------------------------------------------ 2. tout remettre
sql(`select * from sauvegarde_outils.restaurer('avant_v8')`);
check('restaurer : la base est identique à la copie', diff() === '', diff());
check('restaurer : ce qui a été ajouté après est retiré (V8 comprise)', count(`public.items where id=${nouveau.id}`) === 0 && count('public.v8_notes') === 0);
check('restaurer : les compteurs (déclencheurs) ne sont pas gonflés', sql('select coalesce(sum(notes),0) from public.daily_stats') === sql('select coalesce(sum(notes),0) from sauvegarde_avant_v8.daily_stats'));
check('restaurer : la clé secrète actuelle est gardée', sql(`select value from public.app_secrets where name='CRON_SECRET'`) === 'neuf');
const secours = sql(`select nspname from pg_namespace where nspname like 'sauvegarde_avant_retour_%'`);
check('restaurer : l’état d’avant est gardé dans une copie de secours', secours && count(`${secours}.items where id=${nouveau.id}`) === 1);
const apres = await item(A, { source_id: 'Q1000', title: 'Après le retour' });
check('après le retour, on peut ajouter et noter normalement', !!apres?.id && (await rest(A, 'ratings', { method: 'POST', body: { item_id: apres.id, rating: 4 } })).status === 201);
check('après le retour, les numéros ne sont pas reculés (aucun id réutilisé)', apres?.id > nouveau.id, `${apres?.id} ${nouveau.id}`);
check('après le retour, l’ami voit toujours les notes partagées', (await rest(B, 'rpc/friend_view', { method: 'POST', body: { friend: A.id } })).status === 200);

// ------------------------------------------------------------ compte supprimé après la copie
sql(`delete from auth.users where id='${B.id}'`);
sql(`select * from sauvegarde_outils.restaurer('avant_v8')`);
check('un compte supprimé depuis la copie ne revient pas', count(`public.items where user_id='${B.id}'`) === 0 && count(`public.profiles where user_id='${B.id}'`) === 0 && count('public.friendships') === 0 && count(`auth.users where id='${B.id}'`) === 0);
check('les données des autres sont là', count(`public.items where user_id='${A.id}'`) === 4);

// ------------------------------------------------------------ structure : schema.sql rejouable sur des données
const avantSchema = count('public.ratings');
psql(['--single-transaction', '-f', `${REPO}/supabase/schema.sql`]); // comme le SQL Editor
check('recoller schema.sql ne perd ni ne change aucune donnée (demi-étoiles comprises)', count('public.ratings') === avantSchema && count('public.ratings where rating = 3.5') > 0, `${avantSchema} ${count('public.ratings')}`);

const droits = () => sql(`select string_agg(oid::regprocedure::text || ' ' || coalesce(proacl::text,'public'), ';' order by oid::regprocedure::text) from pg_proc where pronamespace='public'::regnamespace`);
const droitsAvant = droits();
psql(['--single-transaction', '-f', `${REPO}/supabase/schema.sql`]);
const ecart = () => { const a = droitsAvant.split(';'); const b = droits().split(';'); return `avant : ${a.filter((x) => !b.includes(x)).join(' ')} / après : ${b.filter((x) => !a.includes(x)).join(' ')}`; };
check('recoller schema.sql encore : mêmes droits sur les fonctions', droits() === droitsAvant, ecart());

// ------------------------------------------------------------ base perdue : export, pile neuve, rechargement
sql('drop table public.v8_notes; alter table public.items drop column mood;');
const json = sql(`select sauvegarde_outils.exporter('avant_v8')`);
const data = JSON.parse(json);
check('export : toutes les tables, les comptes et la structure', data.tables.items.length === 6 && data.tables._comptes.length === 2 && data.structure.fonctions.length > 10 && data.structure.regles_rls.length > 10);
check('export : aucune clé secrète', !data.tables.app_secrets && !/"ancien"/.test(json));
const csv = `${TMP}/export.csv`; // comme le téléchargement du SQL Editor
fs.writeFileSync(csv, `sauvegarde\n"${json.replaceAll('"', '""')}"\n`);
up(); // tout est perdu
check('pile neuve : la base est vide', count('public.items') === 0 && count('auth.users') === 0);
psql(['-f', `${DIR}/outils.sql`]);
fs.writeFileSync(`${TMP}/recharger.sql`, execFileSync('node', [`${DIR}/recharger.mjs`, csv], { maxBuffer: 1 << 28 }));
psql(['-f', `${TMP}/recharger.sql`]);
check('sans les comptes, restaurer refuse (rien n’est vidé)', /recreer_comptes/.test(fails(`select * from sauvegarde_outils.restaurer('avant_v8')`)));
check('les 2 comptes sont recréés', sql(`select sauvegarde_outils.recreer_comptes('avant_v8')`) === '2');
sql(`select * from sauvegarde_outils.restaurer('avant_v8')`);
check('base perdue puis reconstruite : identique à la copie', diff() === '', diff());
({ user, rest } = await import(`../social/lib.mjs?neuf`));
const again = await user('sauvegarde-a@test.local');
const vus = (await rest(again, 'items?select=id,title')).data;
check('le mot de passe d’avant marche et les films sont là', again.id === A.id && vus.length === 4, JSON.stringify(vus));
// les numéros automatiques repartent après les lignes remises (sinon « duplicate key » au premier ajout)
const neuf = await rest(again, 'items', { method: 'POST', prefer: 'return=representation', body: { type: 'film', source: 'wikidata', source_id: 'Q2000', title: 'Après la base perdue', genres: [], directors: [], actors: [], countries: [], year: 2020, runtime: 90 } });
check('base reconstruite : on peut ajouter un film', neuf.status === 201, JSON.stringify(neuf.data));
const note = await rest(again, 'ratings', { method: 'POST', body: { item_id: neuf.data?.[0]?.id, rating: 4 } });
check('base reconstruite : on peut le noter', note.status === 201, JSON.stringify(note.data));
const enRetard = sql(`create function pg_temp.en_retard() returns setof text language plpgsql as $$
  declare r record; dernier bigint; plus_grand bigint;
  begin
    for r in select c.table_name as t, c.column_name as col, pg_get_serial_sequence('public.' || quote_ident(c.table_name), c.column_name) as seq
             from information_schema.columns c where c.table_schema = 'public' and (c.is_identity = 'YES' or c.column_default like 'nextval(%') loop
      execute format('select case when is_called then last_value else last_value - 1 end from %s', r.seq) into dernier;
      execute format('select max(%I) from public.%I', r.col, r.t) into plus_grand;
      if plus_grand > dernier then return next r.t; end if;
    end loop;
  end $$;
  select coalesce(string_agg(x, ' '), '') from pg_temp.en_retard() x`);
check('base reconstruite : aucun compteur en retard, sur aucune table', enRetard === '', enRetard);
check('chacun ne voit toujours que ses données', ((await rest(again, `items?user_id=eq.${B.id}`)).data || []).length === 0);
fs.rmSync(TMP, { recursive: true, force: true });
done();
