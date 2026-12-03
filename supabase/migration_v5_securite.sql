-- ============================================================================
--  MaCinéthèque — V5, audit de sécurité (décembre 2026) : durcissement.
-- ============================================================================
--  À coller APRÈS supabase/migration_v5_admin.sql (V5, mission 3).
--  SQL Editor → Create a new snippet → coller tout ce fichier → Run.
--  Rejouable sans risque : rien n'est supprimé, tes notes ne sont pas touchées.
--
--  Contenu :
--   1. Portes fermées par défaut : les visiteurs non connectés n'ont plus aucun
--      droit sur les tables, les fonctions internes ne sont plus appelables
--      depuis l'API, et toute FUTURE table ou fonction naît fermée.
--   2. Vie privée : un compte ne peut plus demander « A et B sont-ils amis ? »,
--      « A a-t-il bloqué B ? » ou « que partage A avec B ? » pour deux autres
--      personnes.
--   3. Anti-abus : tailles maximales sur tous les textes, nombre maximal de
--      lignes par compte, et limites de fréquence (commentaires, demandes
--      d'amis, caches partagés, journal d'erreurs…). But : qu'un robot ne
--      puisse pas remplir la base gratuite (500 Mo) ni inonder les autres.
--   4. Caches partagés (traductions, acteurs) : on garde (en secret) qui a
--      ajouté quoi, et un compte banni voit ses ajouts effacés.
--   5. Adresses d'images : seulement « https:// ».
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Portes fermées par défaut
-- ----------------------------------------------------------------------------
-- 1a. Un visiteur non connecté (clé publique seule) n'a besoin d'AUCUNE table :
--     le lien public d'une liste, le journal d'erreurs et la clé des
--     notifications passent par des fonctions dédiées.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
-- 1b. Droits techniques inutiles (vider une table d'un coup, déclencheurs…)
revoke truncate, references, trigger on all tables in schema public from authenticated;
-- le compteur anti-abus n'est lu et écrit que par les fonctions
revoke all on public.rate_limits from authenticated;

-- 1c. Les fonctions de déclencheurs ne s'appellent pas depuis l'API
--     (les déclencheurs, eux, continuent de fonctionner).
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    exception when others then null; -- fonction créée par Supabase lui-même : on la laisse
    end;
  end loop;
end $$;
-- petite fonction utilitaire : pas pour les visiteurs non connectés
revoke all on function public.all_shares(boolean) from public, anon;
grant execute on function public.all_shares(boolean) to authenticated;

-- 1d. Toute FUTURE table ou fonction créée dans « public » naît fermée aux
--     visiteurs non connectés (il faudra un « grant » explicite si besoin).
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from authenticated;


-- ----------------------------------------------------------------------------
-- 2. Vie privée : pas de questions sur les relations entre deux AUTRES comptes
-- ----------------------------------------------------------------------------
-- Ces fonctions servent aux règles de sécurité, où l'une des deux personnes
-- est toujours celle qui est connectée. Appelées directement avec deux autres
-- identifiants, elles répondent désormais « non ». (Sans connexion = tâches
-- du serveur : réponse complète, comme avant.)
create or replace function public.are_friends(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from a and auth.uid() is distinct from b then false
    else exists (select 1 from public.friendships
      where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
      and not public.is_banned(a) and not public.is_banned(b) end
$$;
revoke all on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

create or replace function public.is_blocked(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from a and auth.uid() is distinct from b then false
    else exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a)) end
$$;
revoke all on function public.is_blocked(uuid, uuid) from public, anon;
grant execute on function public.is_blocked(uuid, uuid) to authenticated;

create or replace function public.can_see(owner uuid, viewer uuid, category text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from owner and auth.uid() is distinct from viewer then false
    else coalesce((public.effective_shares(owner, viewer) ->> category)::boolean, false) end
$$;
revoke all on function public.can_see(uuid, uuid, text) from public, anon;
grant execute on function public.can_see(uuid, uuid, text) to authenticated;

create or replace function public.other_is_banned(requester uuid, addressee uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from requester and auth.uid() is distinct from addressee then false
    else public.is_banned(case when requester = auth.uid() then addressee else requester end) end
$$;
revoke all on function public.other_is_banned(uuid, uuid) from public, anon;
grant execute on function public.other_is_banned(uuid, uuid) to authenticated;


-- ----------------------------------------------------------------------------
-- 3. Anti-abus
-- ----------------------------------------------------------------------------
-- 3a. Outil commun : « encore permis ? » (compteur par compte, par fenêtre de temps).
--     Sans connexion (serveur, tâches planifiées) : toujours permis.
create or replace function public.rate_hit(p_bucket text, p_max integer, p_window interval) returns boolean
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n integer;
begin
  if me is null then return true; end if;
  insert into public.rate_limits as r (user_id, bucket, window_start, hits) values (me, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update
    set hits = case when r.window_start < now() - p_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning hits into n;
  return n <= p_max;
end $$;
revoke all on function public.rate_hit(text, integer, interval) from public, anon, authenticated;

-- 3b. Outil commun : nombre maximal de lignes par compte (vérifié une fois par
--     envoi, même pour un import de 1 000 lignes d'un coup).
--     Arguments : colonne du propriétaire, maximum, [fenêtre de temps, colonne de date].
--     Ne s'applique qu'aux comptes connectés (jamais au serveur ni à l'éditeur SQL).
create or replace function public.enforce_quota() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  col text := tg_argv[0];
  max_rows integer := tg_argv[1]::integer;
  win interval := nullif(coalesce(tg_argv[2], ''), '')::interval;
  tcol text := coalesce(tg_argv[3], 'created_at');
  who text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return null; end if;
  execute format(
    'select t.%1$I::text from %2$I.%3$I t where t.%1$I in (select distinct n.%1$I from new_rows n)%4$s group by t.%1$I having count(*) > $1 limit 1',
    col, tg_table_schema, tg_table_name,
    case when win is null then '' else format(' and t.%I > now() - $2', tcol) end)
  into who using max_rows, win;
  if who is not null then
    raise exception 'limite_atteinte' using errcode = 'P0001',
      hint = format('Limite atteinte (%s) : réessaie plus tard.', tg_table_name);
  end if;
  return null;
end $$;
revoke all on function public.enforce_quota() from public, anon, authenticated;

-- index utiles aux vérifications ci-dessous
create index if not exists lists_by_user on public.lists (user_id);
create index if not exists challenges_by_owner on public.challenges (owner);
create index if not exists comments_by_user on public.activity_comments (user_id, created_at);
create index if not exists reactions_by_user on public.activity_reactions (user_id, created_at);
create index if not exists push_by_user on public.push_subscriptions (user_id);

-- 3c. Nombre maximal de lignes (très au-dessus d'un usage normal : un import
--     Netflix de 5 000 lignes passe largement).
do $$
declare q record;
begin
  for q in select * from (values
      ('items',                 'user_id',   '20000',  '',            ''),
      ('ratings',               'user_id',   '100000', '',            ''),
      ('watchlist',             'user_id',   '5000',   '',            ''),
      ('lists',                 'user_id',   '200',    '',            ''),
      ('list_items',            'list_id',   '2000',   '',            ''),
      ('list_members',          'list_id',   '100',    '',            ''),
      ('goals',                 'user_id',   '200',    '',            ''),
      ('challenges',            'owner',     '100',    '',            ''),
      ('dismissed_suggestions', 'user_id',   '10000',  '',            ''),
      ('recaps',                'user_id',   '500',    '',            ''),
      ('user_badges',           'user_id',   '500',    '',            ''),
      ('push_subscriptions',    'user_id',   '20',     '',            ''),
      ('follows',               'follower',  '5000',   '',            ''),
      ('blocks',                'blocker',   '5000',   '',            ''),
      -- fréquence : fil des amis, commentaires, réactions
      ('activity',              'user_id',   '500',    '1 day',       'created_at'),
      ('activity_comments',     'user_id',   '20',     '10 minutes',  'created_at'),
      ('activity_reactions',    'user_id',   '1000',   '1 day',       'created_at')
    ) as v(tbl, col, maxi, win, tcol) loop
    if to_regclass('public.' || q.tbl) is null then continue; end if;
    execute format('drop trigger if exists quota_lignes on public.%I', q.tbl);
    execute format('create trigger quota_lignes after insert on public.%I referencing new table as new_rows for each statement execute function public.enforce_quota(%L, %L, %L, %L)',
      q.tbl, q.col, q.maxi, q.win, nullif(q.tcol, ''));
  end loop;
end $$;
-- la date d'ajout est toujours posée par la base (sinon un robot pourrait
-- antidater ses lignes pour passer sous les limites ci-dessus)
create or replace function public.force_created_at() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end $$;
revoke all on function public.force_created_at() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['activity', 'activity_comments', 'activity_reactions'] loop
    execute format('drop trigger if exists force_created_at on public.%I', t);
    execute format('create trigger force_created_at before insert on public.%I for each row execute function public.force_created_at()', t);
  end loop;
end $$;
-- commentaires : aussi au plus 300 par jour
drop trigger if exists quota_lignes_jour on public.activity_comments;
create trigger quota_lignes_jour after insert on public.activity_comments
  referencing new table as new_rows for each statement execute function public.enforce_quota('user_id', '300', '1 day', 'created_at');

-- 3d. Tailles maximales des textes (les données actuelles sont 10 à 1 000 fois
--     plus petites). « not valid » : vérifié pour tout ce qui est ajouté ou
--     modifié, sans relire l'existant.
do $$
declare c record;
begin
  for c in select * from (values
      ('items', 'items_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (poster_url is null or char_length(poster_url) <= 1000)
        and (summary_fr is null or char_length(summary_fr) <= 20000)
        and (summary_original is null or char_length(summary_original) <= 20000)
        and (wikidata_id is null or char_length(wikidata_id) <= 40)
        and (countries is null or cardinality(countries) <= 60) and (genres is null or cardinality(genres) <= 60)
        and pg_column_size(countries) <= 4000 and pg_column_size(genres) <= 4000
        and (directors is null or pg_column_size(directors) <= 20000)
        and (actors is null or pg_column_size(actors) <= 50000)
        and (seasons_meta is null or pg_column_size(seasons_meta) <= 500000)$c$),
      ('list_items', 'list_items_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (poster_url is null or char_length(poster_url) <= 1000)$c$),
      ('dismissed_suggestions', 'dismissed_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (facets is null or pg_column_size(facets) <= 4000)$c$),
      ('user_settings', 'user_settings_taille', $c$(prefs is null or pg_column_size(prefs) <= 20000)
        and (theme is null or pg_column_size(theme) <= 4000)$c$),
      ('suggestions_cache', 'suggestions_taille', $c$pg_column_size(payload) <= 500000
        and (seeds_key is null or char_length(seeds_key) <= 4000)$c$),
      ('recaps', 'recaps_taille', $c$pg_column_size(data) <= 200000 and (signature is null or char_length(signature) <= 500)$c$),
      ('item_cast', 'item_cast_taille', $c$char_length(person_id) <= 40$c$),
      ('push_subscriptions', 'push_taille', $c$char_length(endpoint) <= 1000 and char_length(p256dh) <= 200 and char_length(auth) <= 100$c$),
      ('error_log', 'error_log_taille', $c$char_length(message) <= 500 and (page is null or char_length(page) <= 120)
        and (agent is null or char_length(agent) <= 160)$c$)
    ) as v(tbl, name, rule) loop
    if to_regclass('public.' || c.tbl) is null then continue; end if;
    execute format('alter table public.%I drop constraint if exists %I', c.tbl, c.name);
    execute format('alter table public.%I add constraint %I check (%s) not valid', c.tbl, c.name, c.rule);
  end loop;
end $$;

-- 3e. Demandes d'amis : au plus 100 par jour (en plus des 50 en attente).
create or replace function public.friend_request(target_pseudo text) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if not public.rate_hit('friend_request', 100, interval '1 day') then return 'trop'; end if;
  select user_id into target from public.profiles where lower(pseudo) = lower(trim(target_pseudo));
  if target is null or public.is_blocked(me, target) or public.is_banned(target) then return 'introuvable'; end if;
  if target = me then return 'soi-meme'; end if;
  if public.are_friends(me, target) then return 'deja-amis'; end if;
  -- l'autre m'avait déjà demandé : on accepte directement
  if exists (select 1 from public.friendships where requester = target and addressee = me) then
    update public.friendships set status = 'accepted' where requester = target and addressee = me;
    return 'acceptee';
  end if;
  if (select count(*) from public.friendships where requester = me and status = 'pending') >= 50 then return 'trop'; end if;
  insert into public.friendships (requester, addressee) values (me, target) on conflict do nothing;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;

-- 3f. « Objectif atteint » : au plus 50 notifications par jour (la période est
--     un texte libre : sans limite, un compte pourrait créer des milliers de lignes).
create or replace function public.notify_goal(goal uuid, period text, title text, body text, seen boolean default true) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.goals g where g.id = goal and g.user_id = auth.uid()) then return; end if;
  if not public.rate_hit('notify_goal', 50, interval '1 day') then return; end if;
  if public.notify(auth.uid(), 'goals', 'reached:' || goal || ':' || left(period, 20), title, body, '#/objectifs') and seen then
    update public.notifications set read_at = now(), pushed_at = now()
    where user_id = auth.uid() and kind = 'goals' and ref = 'reached:' || goal || ':' || left(period, 20);
  end if;
end $$;
revoke all on function public.notify_goal(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.notify_goal(uuid, text, text, text, boolean) to authenticated;

-- 3g. Notifications « test » (bouton des réglages) : au plus 10 par heure
--     dans le centre de notifications (chaque test crée une ligne).
create or replace function public.limit_test_notifications() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.ref like 'test:%' and (select count(*) from public.notifications n
      where n.user_id = new.user_id and n.ref like 'test:%' and n.created_at > now() - interval '1 hour') >= 10 then
    return null; -- ignorée sans erreur
  end if;
  return new;
end $$;
revoke all on function public.limit_test_notifications() from public, anon, authenticated;
drop trigger if exists notifications_test_limit on public.notifications;
create trigger notifications_test_limit before insert on public.notifications
  for each row execute function public.limit_test_notifications();

-- 3h. Journal d'erreurs : les visiteurs non connectés n'ont droit qu'à 100
--     lignes par jour (sur 300), et un compte à 30 : un robot ne peut plus
--     cacher les vraies erreurs en remplissant le journal.
alter table public.error_log add column if not exists signed_in boolean not null default false;
create or replace function public.log_error(page text, message text, agent text) returns void
  language plpgsql security definer set search_path = '' as $$
declare signed boolean := auth.uid() is not null;
begin
  if (select count(*) from public.error_log where at > now() - interval '1 day') >= 300 then return; end if;
  if not signed and (select count(*) from public.error_log where at > now() - interval '1 day' and not signed_in) >= 100 then return; end if;
  if signed and not public.rate_hit('log_error', 30, interval '1 day') then return; end if;
  insert into public.error_log (page, message, agent, signed_in)
  values (left(page, 120), left(coalesce(message, '?'), 500), left(agent, 160), signed);
end $$;
revoke all on function public.log_error(text, text, text) from public;
grant execute on function public.log_error(text, text, text) to anon, authenticated;

-- 3i. Compteurs de l'admin : « connexion » et « import » au plus 50 fois par
--     jour et par compte (pour qu'un compte ne fausse pas les statistiques).
create or replace function public.track_event(kind text) returns void
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Paris')::date;
begin
  if auth.uid() is null then return; end if;
  insert into public.daily_stats (day) values (today) on conflict (day) do nothing;
  if kind = 'visit' then
    -- au plus 500 visites comptées par compte et par jour (le total du site aussi)
    insert into public.daily_visits (user_id, day, visits) values (auth.uid(), today, 1)
      on conflict (user_id, day) do update set visits = public.daily_visits.visits + 1 where public.daily_visits.visits < 500;
    if found then update public.daily_stats set visits = visits + 1 where day = today; end if;
  elsif kind = 'login' then
    if public.rate_hit('track_login', 50, interval '1 day') then update public.daily_stats set logins = logins + 1 where day = today; end if;
  elsif kind = 'import' then
    if public.rate_hit('track_import', 50, interval '1 day') then update public.daily_stats set imports = imports + 1 where day = today; end if;
  end if;
end $$;
revoke all on function public.track_event(text) from public, anon;
grant execute on function public.track_event(text) to authenticated;


-- ----------------------------------------------------------------------------
-- 4. Caches partagés (traductions, acteurs, distributions)
-- ----------------------------------------------------------------------------
-- Qui a ajouté la ligne : rempli par la base (impossible de se faire passer
-- pour un autre), jamais lisible par les autres comptes (ça révélerait quels
-- films ils regardent). Sert à effacer les ajouts d'un compte banni.
alter table public.translations_cache add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.people             add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.item_cast          add column if not exists created_by uuid references auth.users (id) on delete set null;
create index if not exists translations_by_creator on public.translations_cache (created_by, created_at);
create index if not exists people_by_creator on public.people (created_by, created_at);
create index if not exists item_cast_by_creator on public.item_cast (created_by, created_at);

create or replace function public.stamp_creator() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end $$;
revoke all on function public.stamp_creator() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['translations_cache', 'people', 'item_cast'] loop
    execute format('drop trigger if exists stamp_creator on public.%I', t);
    execute format('create trigger stamp_creator before insert on public.%I for each row execute function public.stamp_creator()', t);
  end loop;
end $$;
-- lecture : toutes les colonnes sauf « created_by »
revoke select on public.translations_cache, public.people, public.item_cast from authenticated;
grant select (hash, translated, created_at) on public.translations_cache to authenticated;
grant select (id, name, photo_url, created_at) on public.people to authenticated;
grant select (work, person_id, ord, created_at) on public.item_cast to authenticated;

-- Limites par jour et par compte (un premier passage sur les statistiques
-- d'un gros compte ajoute quelques milliers d'acteurs : on reste très au-dessus).
drop trigger if exists quota_lignes on public.translations_cache;
create trigger quota_lignes after insert on public.translations_cache
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '3000', '1 day', 'created_at');
drop trigger if exists quota_lignes on public.people;
create trigger quota_lignes after insert on public.people
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '20000', '1 day', 'created_at');
drop trigger if exists quota_lignes on public.item_cast;
create trigger quota_lignes after insert on public.item_cast
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '20000', '1 day', 'created_at');

-- Bannir un compte efface aussi ce qu'il a ajouté aux caches partagés
-- (ce ne sont que des caches : ils se reremplissent tout seuls, correctement).
create or replace function public.purge_shared_from(uid uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.translations_cache where created_by = uid;
  delete from public.item_cast where created_by = uid
     or person_id in (select id from public.people where created_by = uid);
  delete from public.people where created_by = uid;
end $$;
revoke all on function public.purge_shared_from(uuid) from public, anon, authenticated;

create or replace function public.admin_action(action text, target uuid, note text default null) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); who text; whom text; perm boolean;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  if target = me then return 'soi_meme'; end if;
  select coalesce(permanent, false) into perm from public.admins where user_id = target;
  if coalesce(perm, false) then return 'permanent'; end if;
  -- un admin ajouté par le propriétaire ne peut ni bannir, ni déconnecter, ni supprimer un autre admin
  if not public.is_permanent_admin() and (exists (select 1 from public.admins where user_id = target)
      or (select raw_app_meta_data ->> 'role' from auth.users where id = target) = 'admin') then return 'reserve_proprietaire'; end if;
  select coalesce(email, 'base') into who from auth.users where id = me;
  note := nullif(left(btrim(coalesce(note, '')), 300), '');
  if action = 'donner_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    insert into public.admins (user_id, granted_by) values (target, me) on conflict (user_id) do nothing;
  elsif action = 'retirer_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    delete from public.admins where user_id = target;
  elsif action = 'bannir' then
    -- une date très lointaine, et pas « infinity » : Supabase ne sait pas lire
    -- « infinity » et la connexion du compte plantait au lieu d'être refusée
    update auth.users set banned_until = '2999-12-31' where id = target;
    delete from auth.sessions where user_id = target;          -- déconnecté de partout
    insert into public.account_bans (user_id, reason, banned_by) values (target, note, coalesce(who, 'base'))
      on conflict (user_id) do update set reason = excluded.reason, banned_at = now(), banned_by = excluded.banned_by;
    perform public.purge_shared_from(target);                  -- ses ajouts aux caches partagés
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
    delete from public.account_bans where user_id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'supprimer' then
    perform public.purge_shared_from(target);
    delete from auth.users where id = target;
  else
    return 'action';
  end if;
  insert into public.admin_log (admin, action, target, detail) values (coalesce(who, 'base'), action, whom, case when action = 'bannir' then note end);
  return 'ok';
end $$;
revoke all on function public.admin_action(text, uuid, text) from public, anon;
grant execute on function public.admin_action(text, uuid, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 5. Adresses d'images : seulement https:// (http:// est converti, le reste
--    — « javascript: », « data: »… — est retiré).
-- ----------------------------------------------------------------------------
create or replace function public.safe_poster() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.poster_url is not null then
    new.poster_url := case
      when new.poster_url ~* '^https://' then new.poster_url
      when new.poster_url ~* '^http://' then 'https://' || substr(new.poster_url, 8)
      else null end;
  end if;
  return new;
end $$;
revoke all on function public.safe_poster() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['items', 'list_items', 'activity'] loop
    execute format('drop trigger if exists safe_poster on public.%I', t);
    execute format('create trigger safe_poster before insert or update of poster_url on public.%I for each row execute function public.safe_poster()', t);
  end loop;
end $$;


-- PostgREST relit le schéma (nouvelles colonnes et droits visibles tout de suite)
notify pgrst, 'reload schema';
