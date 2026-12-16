-- ============================================================================
--  Migration V7 « demi-étoiles » : les notes peuvent maintenant valoir 0,5 / 1 / 1,5 … / 5.
--  À coller dans le SQL Editor de Supabase. Rejouable, sans perte de données :
--  les anciennes notes (1 à 5) gardent exactement la même valeur.
--
--  Ce que fait ce fichier :
--    1. la colonne « rating » (table ratings) passe d'un entier (smallint) à un nombre à une
--       décimale (numeric(2,1)), avec la règle « entre 0,5 et 5, par pas de 0,5 » ;
--    2. même chose pour la colonne « rating » du fil d'activité (table activity) ;
--    3. la vue admin_user_activity est recréée (Postgres refuse de changer le type
--       d'une colonne utilisée par une vue) ;
--    4. les fonctions qui renvoient ou lisent une note sont recréées avec le nouveau type
--       (friends_ratings, friends_activity, friends_feed, set_series_numbering, notify_activity) ;
--    5. une toute petite fonction « half_stars_ready » que le site interroge pour savoir si ce SQL est collé.
--
--  Ordre conseillé : coller ce SQL AVANT de fusionner le code (l'ancien code continue
--  de marcher avec les nouveaux types). Si le code est fusionné avant, le site reste
--  utilisable : les étoiles restent entières tant que ce SQL n'est pas collé.
-- ============================================================================

begin;

-- 1. La vue admin dépend de ratings.rating : on la retire, puis on la remet (étape 3).
drop view if exists public.admin_user_activity;

-- 2. Colonne ratings.rating
alter table public.ratings drop constraint if exists ratings_rating_check;
alter table public.ratings drop constraint if exists ratings_rating_demi;
alter table public.ratings alter column rating type numeric(2,1) using rating::numeric(2,1);
alter table public.ratings add constraint ratings_rating_demi
  check (rating is null or (rating between 0.5 and 5 and rating * 2 = round(rating * 2)));

-- 2 bis. Colonne activity.rating (note affichée dans le fil des amis)
alter table public.activity drop constraint if exists activity_rating_check;
alter table public.activity drop constraint if exists activity_rating_demi;
alter table public.activity alter column rating type numeric(2,1) using rating::numeric(2,1);
alter table public.activity add constraint activity_rating_demi
  check (rating is null or (rating between 0.5 and 5 and rating * 2 = round(rating * 2)));

-- 3. Vue admin (même définition qu'avant)
create or replace view public.admin_user_activity as
  select
    coalesce(p.pseudo, split_part(u.email, '@', 1)) as pseudo,
    u.email,
    (u.created_at at time zone 'Europe/Paris')::date as inscrit_le,
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0) as visites_30_jours,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id) as derniere_visite,
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null) as notes
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where public.is_admin()
  order by derniere_visite desc nulls last;
comment on view public.admin_user_activity is
  'Une ligne par utilisateur, volontairement peu précise : pseudo, email, date d''inscription, nombre de visites sur 30 jours, dernière visite (au jour près), nombre total de notes. Aucun détail des œuvres vues ni des actions.';
alter view public.admin_user_activity set (security_invoker = true);
revoke all on public.admin_user_activity from anon, authenticated;

-- 4. Fonctions dont le type de retour change : il faut les supprimer avant de les recréer.
drop function if exists public.friends_feed(timestamptz);
drop function if exists public.friends_ratings(text, text);
drop function if exists public.friends_activity();

create or replace function public.friends_ratings(work_source text, work_id text) returns table (pseudo text, rating numeric(2,1), comment text, watched_on date)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, r.rating, case when public.can_see(i.user_id, auth.uid(), 'comments') then r.comment end, r.watched_on
  from public.items i
  join public.ratings r on r.item_id = i.id and r.season is null and r.episode is null and r.rating is not null
  join public.profiles p on p.user_id = i.user_id
  where i.source = work_source and i.source_id = work_id
    and i.user_id <> auth.uid() and public.are_friends(auth.uid(), i.user_id)
    and public.can_see(i.user_id, auth.uid(), 'notes')
$$;
revoke all on function public.friends_ratings(text, text) from public, anon;
grant execute on function public.friends_ratings(text, text) to authenticated;

create or replace function public.friends_activity() returns table (pseudo text, title text, type text, source text, source_id text, poster_url text, rating numeric(2,1), season integer, updated_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, i.title, i.type, i.source, i.source_id, i.poster_url, r.rating, r.season, r.updated_at
  from public.ratings r
  join public.items i on i.id = r.item_id
  join public.profiles p on p.user_id = r.user_id
  where r.user_id <> auth.uid() and public.are_friends(auth.uid(), r.user_id)
    and public.can_see(r.user_id, auth.uid(), 'notes')
    and r.rating is not null and r.episode is null and r.updated_at > now() - interval '30 days'
  order by r.updated_at desc limit 40
$$;
revoke all on function public.friends_activity() from public, anon;
grant execute on function public.friends_activity() to authenticated;

/**
 * Fil des amis (et des personnes suivies) : 30 derniers jours, 60 au plus,
 * avec réactions et nombre de commentaires.
 */
create or replace function public.friends_feed(before timestamptz default null)
returns table (id bigint, user_id uuid, pseudo text, kind text, source text, source_id text, type text, title text,
               poster_url text, season integer, rating numeric(2,1), detail text, created_at timestamptz,
               reactions jsonb, my_reaction text, comments integer)
  language sql stable security definer set search_path = '' as $$
  with people as (
    select distinct x.id from (
      select case when f.requester = auth.uid() then f.addressee else f.requester end as id
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
      union select fo.followee from public.follows fo where fo.follower = auth.uid()) x
    where public.can_see(x.id, auth.uid(), 'activity')
  )
  select a.id, a.user_id, p.pseudo, a.kind, a.source, a.source_id, a.type, a.title, a.poster_url, a.season,
    case when public.can_see(a.user_id, auth.uid(), 'notes') then a.rating end, a.detail, a.created_at,
    coalesce((select jsonb_object_agg(r.emoji, r.n) from (select emoji, count(*) n from public.activity_reactions where activity_id = a.id group by emoji) r), '{}'::jsonb),
    (select r.emoji from public.activity_reactions r where r.activity_id = a.id and r.user_id = auth.uid()),
    (select count(*)::integer from public.activity_comments c where c.activity_id = a.id)
  from public.activity a
  join people on people.id = a.user_id
  left join public.profiles p on p.user_id = a.user_id
  where a.created_at > now() - interval '30 days' and (before is null or a.created_at < before)
  order by a.created_at desc
  limit 60
$$;
revoke all on function public.friends_feed(timestamptz) from public, anon;
grant execute on function public.friends_feed(timestamptz) to authenticated;

-- 4 bis. Enregistrement d'une renumérotation de série : les notes de saison peuvent être des demi-étoiles.
create or replace function public.set_series_numbering(p_item bigint, p_numbering text, p_meta jsonb, p_rows jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  if p_numbering !~ '^(original|alt:[0-9]{1,9})$' then raise exception 'Numérotation invalide'; end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 10000 then
    raise exception 'Trop de lignes';
  end if;
  if not exists (select 1 from public.items where id = p_item and user_id = (select auth.uid()) and type = 'serie') then
    raise exception 'Série introuvable';
  end if;

  delete from public.ratings
   where item_id = p_item and user_id = (select auth.uid()) and season is not null;

  insert into public.ratings (user_id, item_id, season, episode, rating, comment, watched_on, runtime)
  select (select auth.uid()), p_item, r.season, r.episode, r.rating, r.comment, r.watched_on, r.runtime
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
         as r(season integer, episode integer, rating numeric(2,1), comment text, watched_on date, runtime integer)
   where r.season is not null;

  update public.items
     set numbering = p_numbering, seasons_meta = p_meta, meta_at = now()
   where id = p_item and user_id = (select auth.uid());
end $$;
revoke all on function public.set_series_numbering(bigint, text, jsonb, jsonb) from public, anon;
grant execute on function public.set_series_numbering(bigint, text, jsonb, jsonb) to authenticated;

-- 4 ter. Notification « X a noté … » : « 3,5★ » au lieu de « 3.5★ » (et « 4★ » sans « ,0 »).
create or replace function public.notify_activity() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare f record; who text;
begin
  if new.kind not in ('finished', 'rated') or new.source is null then return new; end if;
  who := public.pseudo_of(new.user_id);
  for f in
    select distinct i.user_id as id, exists (select 1 from public.watchlist w where w.item_id = i.id) as wanted
    from public.items i
    where i.source = new.source and i.source_id = new.source_id and i.user_id <> new.user_id
      and public.can_see(new.user_id, i.user_id, 'activity')
      and (exists (select 1 from public.watchlist w where w.item_id = i.id) or exists (select 1 from public.ratings r where r.item_id = i.id))
  loop
    perform public.notify(f.id, 'friends', 'activite:' || new.id,
      case when new.kind = 'finished' then who || ' a terminé ' || new.title
           else who || ' a noté ' || new.title || case when new.rating is not null and public.can_see(new.user_id, f.id, 'notes') then ' ' || replace(trim_scale(new.rating)::text, '.', ',') || '★' else '' end end,
      case when f.wanted then 'C’est dans ta liste à voir.' else 'Tu l’as aussi dans ta collection.' end,
      '#/profil/' || new.user_id || '/oeuvre/' || new.source || '/' || new.source_id);
  end loop;
  return new;
end $$;

-- 5. Petit test lu par le site : « les demi-étoiles sont-elles installées ? » (sans lui, le site garde les étoiles entières).
create or replace function public.half_stars_ready() returns boolean
  language sql immutable security invoker set search_path = '' as $$ select true $$;
revoke all on function public.half_stars_ready() from public, anon;
grant execute on function public.half_stars_ready() to authenticated;

notify pgrst, 'reload schema';
commit;
