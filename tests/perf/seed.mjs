// ============================================================================
//  Comptes de test pour mesurer la vitesse (V6, mission 2). Pile LOCALE seulement.
//
//    perf-vide@test.local   : compte neuf, aucune donnée
//    perf-plein@test.local  : compte « très rempli » (le pire cas réaliste)
//        - 1 100 films + 260 séries = 1 360 œuvres, plus 200 films « à voir »
//        - plus de 7 000 notes : 1 100 films, une série de 1 100 épisodes (21 saisons),
//          5 séries de 150 épisodes, le reste entre 8 et 60 épisodes, des commentaires
//        - 12 amis (profils, partages ouverts, 300 œuvres chacun dont beaucoup en commun),
//          fil d'activité, réactions, commentaires, 150 notifications,
//          6 listes, 3 objectifs, 60 refus de suggestions, des badges
//    perf-ami1..12@test.local : les amis (mot de passe « motdepasse123 »)
//
//  Les données sont fabriquées (tirage déterministe), jamais les vraies.
//  Rejouable : relance la pile (up.sh) pour repartir de zéro.
//    KEYS_FILE=/mnt/project-files/outils/pile-locale/keys.env node tests/perf/seed.mjs
// ============================================================================
import { execFileSync } from 'node:child_process';
import { user, rpc } from '../social/lib.mjs';

const DB = 'postgresql://postgres:postgres@localhost:54322/postgres';
const sql = (text) => execFileSync('psql', [DB, '-q', '-v', 'ON_ERROR_STOP=1', '-X'], { input: `\\o /dev/null\n${text}`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });

// rejouable : on efface d'abord les anciens comptes de test (cascade : toutes leurs données)
sql(`delete from auth.users where email like 'perf-%@test.local';`);

const vide = await user('perf-vide@test.local');
const plein = await user('perf-plein@test.local');
const amis = [];
for (let i = 1; i <= 12; i += 1) amis.push(await user(`perf-ami${i}@test.local`));
console.log('comptes créés');

// ---- profils : pseudo + partage ouvert (comme après « Tout partager »)
const shares = JSON.stringify({ notes: true, comments: true, watchlist: true, stats: true, progress: true, recent: true, goals: true, lists: true, activity: true });
sql(`
insert into public.profiles (user_id, pseudo, share_notes, share_comments, share_watchlist, share_stats, share_progress, share_recent, share_goals, share_lists, share_activity)
values ('${plein.id}', 'perf_plein', true, true, true, true, true, true, true, true, true),
       ('${vide.id}', 'perf_vide', false, false, false, false, false, false, false, false, false)
on conflict (user_id) do nothing;
${amis.map((a, i) => `insert into public.profiles (user_id, pseudo, share_notes, share_comments, share_watchlist, share_stats, share_progress, share_recent, share_goals, share_lists, share_activity)
  values ('${a.id}', 'perf_ami${i + 1}', true, true, true, true, true, true, true, true, true) on conflict (user_id) do nothing;
insert into public.friendships (requester, addressee, status) values ('${plein.id}', '${a.id}', 'accepted') on conflict do nothing;
insert into public.friend_shares (owner, friend, shares) values ('${a.id}', '${plein.id}', '${shares}'), ('${plein.id}', '${a.id}', '${shares}') on conflict do nothing;`).join('\n')}
`);

// ---- catalogue fabriqué : mêmes identifiants chez moi et chez mes amis (« amis ont aimé », notes en commun)
//  films : source 'wikidata', Q900001… ; séries : source 'tvmaze', 700001…
//  fonction SQL qui range une œuvre du catalogue chez un utilisateur
// fonctions SQL temporaires (une session psql = un appel sql() : on les redéfinit à chaque fois)
const PRELUDE = `
create or replace function pg_temp.film(uid uuid, g int) returns void language sql as $f$
  insert into public.items (user_id, source, source_id, type, title, year, countries, genres, poster_url, summary_fr, summary_original, runtime,
                            wikidata_id, directors, actors, credits_at, meta_at, cast_at, refreshed_at)
  select uid, 'wikidata', 'Q' || (900000 + g), 'film', 'Film de test n° ' || g, 1950 + (g % 75),
    array[(array['États-Unis','France','Royaume-Uni','Japon','Corée du Sud','Italie'])[1 + g % 6]],
    array[(array['Action','Comédie','Drame','Science-fiction','Horreur','Thriller','Romance','Animation','Aventure','Policier'])[1 + g % 10],
          (array['Fantastique','Guerre','Western','Documentaire','Musical','Biopic'])[1 + (g / 3) % 6]],
    'https://static.tvmaze.com/uploads/images/medium_portrait/0/' || g || '.jpg',
    'Résumé fabriqué du film ' || g || '. ' || repeat('Une histoire qui se passe quelque part, avec des personnages qui vivent des choses. ', 6),
    'Original summary of test film ' || g || '. ' || repeat('A story that happens somewhere with characters. ', 6),
    70 + (g * 7) % 90, 'Q' || (900000 + g),
    jsonb_build_array(jsonb_build_object('id', 'Q' || (800000 + g % 70), 'name', 'Réalisateur ' || (g % 70))),
    (select jsonb_agg(jsonb_build_object('id', 'Q' || (810000 + (g * k) % 400), 'name', 'Acteur ' || ((g * k) % 400))) from generate_series(1, 5) k),
    now(), now(), now(), now()
  on conflict do nothing
$f$;
create or replace function pg_temp.serie(uid uuid, g int, seasons int, per int) returns void language sql as $f$
  insert into public.items (user_id, source, source_id, type, title, year, countries, genres, poster_url, summary_fr, summary_original, runtime,
                            wikidata_id, directors, actors, credits_at, meta_at, cast_at, refreshed_at, seasons_meta, numbering)
  select uid, 'tvmaze', (700000 + g)::text, 'serie', 'Série de test n° ' || g, 1990 + (g % 35),
    array[(array['États-Unis','France','Royaume-Uni','Japon','Corée du Sud'])[1 + g % 5]],
    array[(array['Drame','Comédie','Science-fiction','Policier','Thriller','Animation','Fantastique'])[1 + g % 7]],
    'https://static.tvmaze.com/uploads/images/medium_portrait/1/' || g || '.jpg',
    'Résumé fabriqué de la série ' || g || '. ' || repeat('Des saisons, des épisodes, des rebondissements. ', 6),
    'Original summary of test series ' || g || '.',
    20 + (g % 40), null, '[]'::jsonb,
    (select jsonb_agg(jsonb_build_object('id', 'tm' || (300 + (g * k) % 90), 'name', 'Comédien ' || ((g * k) % 90))) from generate_series(1, 5) k),
    now(), now(), now(), now(),
    (select jsonb_object_agg(s::text, (select jsonb_agg(jsonb_build_array(e, 20 + (g + e) % 40)) from generate_series(1, per) e)) from generate_series(1, seasons) s),
    'original'
  on conflict do nothing
$f$;
-- notes d'un utilisateur sur ses films (une note sur deux avec un commentaire)
create or replace function pg_temp.film_notes(uid uuid, firstg int, lastg int, offs int) returns void language sql as $f$
  insert into public.ratings (user_id, item_id, rating, comment, watched_on, runtime)
  select uid, i.id, case when (g + offs) % 11 = 0 then null else 1 + ((g * 7 + offs) % 5) end,
         case when g % 3 = 0 then 'Mon avis sur le film ' || g || ' : ' || repeat('c''était vraiment bien filmé, avec de bons acteurs. ', 3) end,
         (date '2026-12-01' - ((g * 13 + offs * 5) % 1100)), i.runtime
  from generate_series(firstg, lastg) g join public.items i on i.user_id = uid and i.source = 'wikidata' and i.source_id = 'Q' || (900000 + g)
  on conflict do nothing
$f$;
-- notes d'épisodes d'une série (toutes les saisons, chaque épisode noté ou simplement vu)
create or replace function pg_temp.serie_notes(uid uuid, g int, seasons int, per int, offs int) returns void language sql as $f$
  insert into public.ratings (user_id, item_id, season, episode, rating, watched_on, runtime)
  select uid, i.id, s, e, case when (s * 31 + e + offs) % 4 = 0 then null else 1 + ((s * 5 + e * 3 + offs) % 5) end,
         date '2026-12-01' - ((g * 3 + s * 20 + e + offs) % 1000), 20 + (g + e) % 40
  from public.items i, generate_series(1, seasons) s, generate_series(1, per) e
  where i.user_id = uid and i.source = 'tvmaze' and i.source_id = (700000 + g)::text
  on conflict do nothing
$f$;

`;

sql(PRELUDE + `
-- =================== compte « très rempli » ===================
select pg_temp.film('${plein.id}', g) from generate_series(1, 1300) g;
select pg_temp.film_notes('${plein.id}', 1, 1100, 0);
-- 200 films à voir (non notés)
insert into public.watchlist (user_id, item_id, added_at)
  select '${plein.id}', i.id, now() - (g || ' hours')::interval from generate_series(1101, 1300) g
  join public.items i on i.user_id = '${plein.id}' and i.source = 'wikidata' and i.source_id = 'Q' || (900000 + g);
-- séries : une de 1 100 épisodes (21 saisons de ~52), 5 de 150, 254 courtes (8 à 60 épisodes)
select pg_temp.serie('${plein.id}', 1, 21, 52), pg_temp.serie_notes('${plein.id}', 1, 21, 52, 0);
select pg_temp.serie('${plein.id}', g, 5, 30), pg_temp.serie_notes('${plein.id}', g, 5, 30, g) from generate_series(2, 6) g;
select pg_temp.serie('${plein.id}', g, 1 + g % 4, 6 + (g % 14)), pg_temp.serie_notes('${plein.id}', g, 1 + g % 4, 6 + (g % 14), g) from generate_series(7, 260) g;
-- 15 séries « à voir », 40 refus de suggestions de plusieurs sortes
insert into public.dismissed_suggestions (user_id, source, source_id, type, title, facets, kind)
  select '${plein.id}', 'wikidata', 'Q' || (950000 + g), 'film', 'Refus ' || g, '{"genres":["Drame"],"directors":["Q800001"]}'::jsonb, (array['skip','genre','more','seen'])[1 + g % 4] from generate_series(1, 60) g;
-- objectifs, badges, listes
insert into public.goals (user_id, kind, period, target, visible) values
  ('${plein.id}', 'films', 'week', 3, true), ('${plein.id}', 'episodes', 'month', 200, true);
insert into public.goals (user_id, kind, genre, period, target, visible) values ('${plein.id}', 'genre', 'Drame', 'year', 20, false);
insert into public.user_badges (user_id, badge, earned_at)
  select '${plein.id}', b, date '2026-01-01' + (row_number() over ())::int from unnest(array['film-1','film-10','film-50','film-100','film-500','serie-1']) b on conflict do nothing;
insert into public.lists (id, user_id, name, description, emoji, visibility)
  select gen_random_uuid(), '${plein.id}', 'Liste n° ' || g, 'Une liste fabriquée', null, case when g % 2 = 0 then 'link' else 'private' end from generate_series(1, 6) g;
insert into public.list_items (list_id, source, source_id, type, title, year, poster_url, position, added_by)
  select l.id, 'wikidata', 'Q' || (900000 + g), 'film', 'Film de test n° ' || g, 1950 + g % 75, 'https://static.tvmaze.com/uploads/images/medium_portrait/0/' || g || '.jpg', g, '${plein.id}'
  from public.lists l, generate_series(1, 60) g where l.user_id = '${plein.id}';
`);
console.log('compte très rempli créé');

// ---- amis : 300 films en commun (mêmes identifiants), quelques séries, notes variées, activité
for (const [i, a] of amis.entries()) {
  const first = 1 + i * 40; // fenêtres qui se recouvrent entre amis et avec moi
  sql(PRELUDE + `
    select pg_temp.film('${a.id}', g) from generate_series(${first}, ${first + 299}) g;
    select pg_temp.film_notes('${a.id}', ${first}, ${first + 299}, ${i + 3});
    select pg_temp.serie('${a.id}', g, 2, 10), pg_temp.serie_notes('${a.id}', g, 2, 10, ${i}) from generate_series(${10 + i}, ${40 + i}) g;
    -- fil d'activité : 40 notes récentes
    insert into public.activity (user_id, kind, source, source_id, type, title, poster_url, rating)
      select '${a.id}', 'rated', i.source, i.source_id, i.type, i.title, i.poster_url, r.rating
      from public.ratings r join public.items i on i.id = r.item_id
      where r.user_id = '${a.id}' and r.rating is not null and r.episode is null order by r.watched_on desc limit 40;
    update public.activity set created_at = now() - (id % 300 || ' hours')::interval where user_id = '${a.id}';
  `);
}
console.log('amis remplis');
// mon activité, réactions et commentaires des amis, notifications
sql(`
  insert into public.activity (user_id, kind, source, source_id, type, title, poster_url, rating)
    select '${plein.id}', 'rated', i.source, i.source_id, i.type, i.title, i.poster_url, r.rating
    from public.ratings r join public.items i on i.id = r.item_id
    where r.user_id = '${plein.id}' and r.rating is not null and r.episode is null order by r.watched_on desc limit 60;
  insert into public.activity_reactions (activity_id, user_id, emoji)
    select a.id, f.user_id, (array['❤️','🔥','😂','🍿'])[1 + (a.id % 4)::int] from public.activity a
    join public.profiles f on f.pseudo like 'perf_ami%' where a.user_id = '${plein.id}' and a.id % 3 = 0 on conflict do nothing;
  insert into public.activity_comments (activity_id, user_id, body)
    select a.id, f.user_id, 'Pas mal ce film, ' || a.id from public.activity a join public.profiles f on f.pseudo = 'perf_ami1' where a.user_id = '${plein.id}' and a.id % 5 = 0;
  insert into public.notifications (user_id, kind, ref, title, body, url, created_at, read_at)
    select '${plein.id}', (array['series','releases','friends','recaps','goals','system'])[1 + g % 6], 'seed-' || g, 'Notification de test ' || g, 'Texte de la notification ' || g, '#/', now() - (g || ' hours')::interval,
           case when g > 20 then now() else null end from generate_series(1, 150) g;
`);
// compte « plein » = administrateur (pour mesurer la page d'administration) ; statistiques à jour pour que PostgreSQL choisisse comme en vrai
sql(`insert into public.admins (user_id, permanent) values ('${plein.id}', true) on conflict do nothing; analyze;`);
console.log('(les fonctions pg_temp ont disparu avec la session : le script est à rejouer tel quel)');
