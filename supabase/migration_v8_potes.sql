-- ============================================================================
--  MaCinéthèque V8, mission 4 : « entre potes et souvenirs ».
--  À coller dans le SQL Editor de Supabase APRÈS migration_v8_notifications.sql.
--  Rejouable, aucune donnée modifiée ni supprimée.
--
--    1. « Avec qui, où » : deux colonnes facultatives sur mes notes. Visibles
--       par moi seul : aucune des fonctions « amis » ne les renvoie.
--    2. Recommander une œuvre à un ami (table recommendations).
--    3. Soirée ciné : 3 films, un vote par personne (tables movie_nights et
--       movie_night_members), lues et écrites SEULEMENT par les fonctions
--       ci-dessous : personne ne voit le vote d'un autre avant le résultat.
--    4. Deux types de notifications de plus : « recos » et « soiree ».
--    5. Fil d'activité : corriger une note corrige aussi la ligne déjà publiée.
--    6. pseudos() : les pseudos de mes amis et de mes demandes, sans le reste du profil.
--
--  Sans ce fichier, le site marche comme avant : ces options restent cachées
--  (le site demande potes_ready()).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Avec qui, où (facultatif)
-- ----------------------------------------------------------------------------
alter table public.ratings add column if not exists seen_with text[];
alter table public.ratings add column if not exists seen_where text;
alter table public.ratings drop constraint if exists ratings_seen_ok;
alter table public.ratings add constraint ratings_seen_ok check (
  (seen_with is null or (cardinality(seen_with) between 1 and 10 and pg_column_size(seen_with) <= 2000))
  and (seen_where is null or char_length(seen_where) between 1 and 40)) not valid;
comment on column public.ratings.seen_with is 'Avec qui (facultatif, visible par moi seul) : pseudos ou mots libres.';
comment on column public.ratings.seen_where is 'Où (facultatif, visible par moi seul) : maison, cinéma, plateforme…';

-- ----------------------------------------------------------------------------
-- 4. (avant 2 et 3, qui s'en servent) Types de notifications
-- ----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree'));

-- ----------------------------------------------------------------------------
-- 2. Recommander à un ami
-- ----------------------------------------------------------------------------
create table if not exists public.recommendations (
  id          bigint generated always as identity primary key,
  from_user   uuid not null references auth.users (id) on delete cascade,
  to_user     uuid not null references auth.users (id) on delete cascade,
  source      text not null check (source in ('tvmaze', 'itunes', 'wikidata', 'jikan')),
  source_id   text not null check (source_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  type        text not null check (type in ('film', 'serie')),
  title       text not null check (char_length(title) between 1 and 300),
  year        integer,
  poster_url  text check (poster_url is null or (poster_url ~ '^https://' and char_length(poster_url) <= 1000)),
  message     text check (message is null or char_length(message) <= 200),
  created_at  timestamptz not null default now(),
  seen_at     timestamptz, -- vue par l'ami : la ligne disparaît de sa page Amis
  unique (from_user, to_user, source, source_id)
);
create index if not exists recommendations_to on public.recommendations (to_user) where seen_at is null;
alter table public.recommendations enable row level security;
-- Aucun accès direct (RLS sans règle) : seulement par les fonctions ci-dessous. Celui qui recommande ne sait donc pas
-- si son ami a regardé, et une recommandation d'un ancien ami ne s'affiche plus.
revoke all on public.recommendations from anon, authenticated;
drop policy if exists "recommandations : envoyées ou reçues" on public.recommendations;

/**
 * Recommande une œuvre à un ou plusieurs amis (10 au plus), avec un petit mot
 * facultatif. Renvoie { sent, already } : `already` = l'ami l'a déjà reçue de moi.
 */
create or replace function public.recommend_work(p_friends uuid[], p_work jsonb, p_message text default null) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); f uuid; rid bigint; sent integer := 0; already integer := 0;
  msg text := nullif(left(trim(coalesce(p_message, '')), 200), ''); ttl text := left(trim(coalesce(p_work ->> 'title', '')), 300);
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if coalesce(cardinality(p_friends), 0) not between 1 and 10 then raise exception 'Choisis entre 1 et 10 amis.'; end if;
  for f in select distinct x from unnest(p_friends) x loop
    if f = me or not public.are_friends(me, f) or public.is_blocked(me, f) then continue; end if;
    if not public.rate_hit('recommend', 50, interval '1 day') then
      raise exception 'limite_atteinte' using hint = 'Beaucoup de recommandations aujourd’hui : réessaie demain.';
    end if;
    insert into public.recommendations (from_user, to_user, source, source_id, type, title, year, poster_url, message)
    values (me, f, p_work ->> 'source', p_work ->> 'source_id', p_work ->> 'type', ttl,
      case when p_work ->> 'year' ~ '^[0-9]{4}$' then (p_work ->> 'year')::integer end,
      case when p_work ->> 'poster_url' ~ '^https://' then left(p_work ->> 'poster_url', 1000) end, msg)
    on conflict (from_user, to_user, source, source_id) do nothing returning id into rid;
    if rid is null then already := already + 1; continue; end if;
    sent := sent + 1;
    perform public.notify(f, 'recos', 'reco:' || rid, public.pseudo_of(me) || ' te recommande ' || ttl,
      coalesce('« ' || msg || ' »', 'Touche pour voir.'), '#/oeuvre/' || (p_work ->> 'source') || '/' || (p_work ->> 'source_id') || '?reco=' || rid);
  end loop;
  return jsonb_build_object('sent', sent, 'already', already);
end $$;
revoke all on function public.recommend_work(uuid[], jsonb, text) from public, anon;
grant execute on function public.recommend_work(uuid[], jsonb, text) to authenticated;

/** Les recommandations reçues et pas encore vues (seulement de mes amis actuels). */
create or replace function public.my_recos() returns table (id bigint, pseudo text, source text, source_id text, type text, title text, year integer, poster_url text, message text, created_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select r.id, public.pseudo_of(r.from_user), r.source, r.source_id, r.type, r.title, r.year, r.poster_url, r.message, r.created_at
  from public.recommendations r
  where r.to_user = auth.uid() and r.seen_at is null
    and public.are_friends(auth.uid(), r.from_user) and not public.is_blocked(auth.uid(), r.from_user)
  order by r.created_at desc limit 50
$$;
revoke all on function public.my_recos() from public, anon;
grant execute on function public.my_recos() to authenticated;

/** Marque des recommandations reçues comme vues (et leurs notifications comme lues). */
create or replace function public.recos_seen(p_ids bigint[]) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(cardinality(p_ids), 0) not between 1 and 50 then return; end if;
  update public.recommendations set seen_at = now() where to_user = auth.uid() and id = any (p_ids) and seen_at is null;
  update public.notifications set read_at = now()
  where user_id = auth.uid() and kind = 'recos' and read_at is null and ref in (select 'reco:' || x from unnest(p_ids) x);
end $$;
revoke all on function public.recos_seen(bigint[]) from public, anon;
grant execute on function public.recos_seen(bigint[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Soirée ciné
-- ----------------------------------------------------------------------------
create table if not exists public.movie_nights (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references auth.users (id) on delete cascade,
  starts_at   timestamptz not null,
  vote_until  timestamptz not null,
  films       jsonb not null check (jsonb_typeof(films) = 'array' and jsonb_array_length(films) = 3 and pg_column_size(films) <= 8000),
  status      text not null default 'open' check (status in ('open', 'tie', 'done', 'cancelled')), -- tie : égalité, l'organisateur tranche
  winner      smallint check (winner between 0 and 2),
  created_at  timestamptz not null default now()
);
create index if not exists movie_nights_owner on public.movie_nights (owner);
create index if not exists movie_nights_due on public.movie_nights (vote_until) where status = 'open';
create table if not exists public.movie_night_members (
  night_id  uuid not null references public.movie_nights (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade, -- l'organisateur en fait partie
  choice    smallint check (choice between 0 and 2),
  voted_at  timestamptz,
  primary key (night_id, user_id)
);
create index if not exists movie_night_members_user on public.movie_night_members (user_id);
-- Aucun accès direct (RLS sans règle) : seulement par les fonctions ci-dessous.
alter table public.movie_nights enable row level security;
alter table public.movie_night_members enable row level security;
revoke all on public.movie_nights, public.movie_night_members from anon, authenticated;

/** « Samedi 20 h 30 » (heure de Paris), avec la date si c'est dans plus de 6 jours. */
create or replace function public.night_label(at timestamptz) returns text
  language sql stable set search_path = '' as $$
  select (array['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'])[extract(dow from p)::integer + 1]
    || case when p::date - (now() at time zone 'Europe/Paris')::date > 6
         then ' ' || case when extract(day from p) = 1 then '1er' else extract(day from p)::integer::text end || ' ' || (array['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'])[extract(month from p)::integer]
         else '' end
    || ' ' || extract(hour from p)::integer || ' h' || case when extract(minute from p) > 0 then ' ' || to_char(p, 'MI') else '' end
  from (select at at time zone 'Europe/Paris' as p) x
$$;
revoke all on function public.night_label(timestamptz) from public, anon, authenticated;

/** Annonce le gagnant à tous (sauf `skip` : la personne qui le voit déjà à l'écran). */
create or replace function public.night_announce(p_night uuid, p_winner smallint, skip uuid default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n record; m record; others text;
begin
  update public.movie_nights set status = 'done', winner = p_winner where id = p_night and status in ('open', 'tie') returning * into n;
  if n.id is null then return; end if;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref in ('soiree:' || p_night, 'egalite:' || p_night); -- le vote est fini
  for m in select user_id from public.movie_night_members where night_id = p_night loop
    if m.user_id = skip then continue; end if;
    select string_agg(public.pseudo_of(o.user_id), ', ' order by public.pseudo_of(o.user_id)) into others
    from public.movie_night_members o where o.night_id = p_night and o.user_id <> m.user_id;
    perform public.notify(m.user_id, 'soiree', 'gagnant:' || p_night, (n.films -> p_winner::integer ->> 'title') || ' gagne',
      public.night_label(n.starts_at) || coalesce(', avec ' || others, '') || '.', '#/ce-soir?soiree=' || p_night);
  end loop;
end $$;
revoke all on function public.night_announce(uuid, smallint, uuid) from public, anon, authenticated;

/** Dépouille : un film devant les autres gagne ; égalité (ou aucun vote) : l'organisateur tranche. */
create or replace function public.night_tally(p_night uuid, skip uuid default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n record; best smallint[];
begin
  select * into n from public.movie_nights where id = p_night and status = 'open' for update;
  if n.id is null then return; end if;
  select array_agg(c order by c) into best from (
    select f.c, rank() over (order by count(m.user_id) desc) as r
    from generate_series(0, 2) f(c) left join public.movie_night_members m on m.night_id = p_night and m.choice = f.c group by f.c) x where r = 1;
  if cardinality(best) = 1 then perform public.night_announce(p_night, best[1], skip); return; end if;
  update public.movie_nights set status = 'tie' where id = p_night;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref = 'soiree:' || p_night;
  perform public.notify(n.owner, 'soiree', 'egalite:' || p_night, 'Égalité : à toi de trancher',
    'Choisis le film de ta soirée ciné, ' || lower(public.night_label(n.starts_at)) || '.', '#/ce-soir?soiree=' || p_night);
end $$;
revoke all on function public.night_tally(uuid, uuid) from public, anon, authenticated;

/** Propose une soirée : 1 à 10 amis, exactement 3 films, une date (60 jours au plus). Renvoie son identifiant. */
create or replace function public.night_create(p_friends uuid[], p_films jsonb, p_at timestamptz) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); f uuid; nid uuid; clean jsonb; until timestamptz; guests uuid[];
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if jsonb_typeof(p_films) is distinct from 'array' or jsonb_array_length(p_films) <> 3 then raise exception 'Choisis 3 films.'; end if;
  select jsonb_agg(jsonb_build_object('source', x ->> 'source', 'source_id', x ->> 'source_id', 'type', x ->> 'type', 'title', left(trim(x ->> 'title'), 300),
      'year', case when x ->> 'year' ~ '^[0-9]{4}$' then (x ->> 'year')::integer end,
      'poster_url', case when x ->> 'poster_url' ~ '^https://' then left(x ->> 'poster_url', 1000) end) order by o)
    into clean from jsonb_array_elements(p_films) with ordinality as t(x, o)
    where x ->> 'source' in ('tvmaze', 'itunes', 'wikidata', 'jikan') and x ->> 'source_id' ~ '^[A-Za-z0-9_.:-]{1,100}$'
      and x ->> 'type' in ('film', 'serie') and char_length(trim(x ->> 'title')) > 0;
  if coalesce(jsonb_array_length(clean), 0) <> 3
     or (select count(distinct (x ->> 'source') || ':' || (x ->> 'source_id')) from jsonb_array_elements(clean) x) <> 3 then raise exception 'Choisis 3 films différents.'; end if;
  if p_at is null or p_at < now() + interval '25 minutes' then raise exception 'Choisis une heure un peu plus tard.'; end if;
  if p_at > now() + interval '60 days' then raise exception 'Choisis une date dans les 60 jours.'; end if;
  select array_agg(distinct x) into guests from unnest(p_friends) x where x <> me and public.are_friends(me, x) and not public.is_blocked(me, x);
  if coalesce(cardinality(guests), 0) not between 1 and 10 then raise exception 'Choisis entre 1 et 10 amis.'; end if;
  if not public.rate_hit('soiree', 10, interval '1 day') then
    raise exception 'limite_atteinte' using hint = 'Beaucoup de soirées aujourd’hui : réessaie demain.';
  end if;
  -- fin du vote : 2 h 30 avant (20 h 30 → 18 h) ; soirée proche : 15 min avant
  until := p_at - interval '2 hours 30 minutes';
  if until < now() + interval '1 hour' then until := p_at - interval '15 minutes'; end if;
  insert into public.movie_nights (owner, starts_at, vote_until, films) values (me, p_at, until, clean) returning id into nid;
  insert into public.movie_night_members (night_id, user_id) select nid, x from unnest(guests || me) x;
  foreach f in array guests loop
    perform public.notify(f, 'soiree', 'soiree:' || nid, 'Soirée ciné de ' || public.pseudo_of(me),
      public.night_label(p_at) || ' : vote pour un des 3 films.', '#/ce-soir?soiree=' || nid);
  end loop;
  return nid;
end $$;
revoke all on function public.night_create(uuid[], jsonb, timestamptz) from public, anon;
grant execute on function public.night_create(uuid[], jsonb, timestamptz) to authenticated;

/** Mon vote (modifiable tant que le vote est ouvert). Tout le monde a voté : le résultat tombe aussitôt. */
create or replace function public.night_vote(p_night uuid, p_choice integer) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record;
begin
  -- verrou sur la soirée : deux derniers votes en même temps ne se manquent pas
  select * into n from public.movie_nights where id = p_night for update;
  if me is null or n.id is null or not exists (select 1 from public.movie_night_members where night_id = p_night and user_id = me)
     or (n.owner <> me and not public.are_friends(n.owner, me)) then raise exception 'Soirée introuvable.'; end if;
  if p_choice is null or p_choice not between 0 and 2 then raise exception 'Choix invalide.'; end if;
  if n.status <> 'open' or n.vote_until <= now() then raise exception 'Le vote est terminé.'; end if;
  update public.movie_night_members set choice = p_choice, voted_at = now() where night_id = p_night and user_id = me;
  if not exists (select 1 from public.movie_night_members where night_id = p_night and choice is null) then perform public.night_tally(p_night, me); end if;
end $$;
revoke all on function public.night_vote(uuid, integer) from public, anon;
grant execute on function public.night_vote(uuid, integer) to authenticated;

/** Égalité : l'organisateur choisit parmi les films arrivés en tête. */
create or replace function public.night_decide(p_night uuid, p_choice integer) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; top bigint; mine bigint;
begin
  select * into n from public.movie_nights where id = p_night and owner = me for update;
  if me is null or n.id is null then raise exception 'Soirée introuvable.'; end if;
  if n.status <> 'tie' then raise exception 'Il n’y a rien à trancher.'; end if;
  if p_choice is null or p_choice not between 0 and 2 then raise exception 'Choix invalide.'; end if;
  select coalesce(max(c), 0) into top from (select count(*) c from public.movie_night_members where night_id = p_night and choice is not null group by choice) x;
  select count(*) into mine from public.movie_night_members where night_id = p_night and choice = p_choice;
  if mine < top then raise exception 'Choisis un des films à égalité.'; end if;
  perform public.night_announce(p_night, p_choice::smallint, me);
end $$;
revoke all on function public.night_decide(uuid, integer) from public, anon;
grant execute on function public.night_decide(uuid, integer) to authenticated;

/** L'organisateur annule la soirée : les invités sont prévenus. */
create or replace function public.night_cancel(p_night uuid) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; m record;
begin
  update public.movie_nights set status = 'cancelled' where id = p_night and owner = me and status <> 'cancelled' and starts_at > now() returning * into n;
  if n.id is null then return; end if;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref in ('soiree:' || p_night, 'egalite:' || p_night, 'gagnant:' || p_night);
  for m in select user_id from public.movie_night_members where night_id = p_night and user_id <> me loop
    perform public.notify(m.user_id, 'soiree', 'annulee:' || p_night, 'Soirée ciné annulée',
      public.pseudo_of(me) || ' a annulé la soirée (' || lower(public.night_label(n.starts_at)) || ').', '#/ce-soir');
  end loop;
end $$;
revoke all on function public.night_cancel(uuid) from public, anon;
grant execute on function public.night_cancel(uuid) to authenticated;

/**
 * Mes soirées en cours ou récentes (jusqu'à 6 h après le début). Les votes
 * terminés sont dépouillés au passage. Le détail des votes (counts) n'est donné
 * qu'une fois le vote fini ; avant, seulement qui a déjà voté.
 */
create or replace function public.my_nights() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; result jsonb;
begin
  if me is null then return '[]'::jsonb; end if;
  for n in select x.id from public.movie_nights x join public.movie_night_members m on m.night_id = x.id and m.user_id = me
           where x.status = 'open' and x.vote_until <= now() loop
    perform public.night_tally(n.id);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'mine', x.owner = me, 'owner', public.pseudo_of(x.owner), 'starts_at', x.starts_at, 'vote_until', x.vote_until,
      'films', x.films, 'status', x.status, 'winner', x.winner, 'my_choice', self.choice,
      'members', (select jsonb_agg(jsonb_build_object('pseudo', public.pseudo_of(m.user_id), 'me', m.user_id = me, 'voted', m.choice is not null) order by m.user_id = x.owner desc, public.pseudo_of(m.user_id))
                  from public.movie_night_members m where m.night_id = x.id),
      'counts', case when x.status in ('tie', 'done') then (select jsonb_agg((select count(*) from public.movie_night_members m where m.night_id = x.id and m.choice = c) order by c) from generate_series(0, 2) c) end
    ) order by x.starts_at), '[]'::jsonb) into result
  from public.movie_nights x join public.movie_night_members self on self.night_id = x.id and self.user_id = me
  where x.status <> 'cancelled' and x.starts_at > now() - interval '6 hours'
    and (x.owner = me or (public.are_friends(x.owner, me) and not public.is_blocked(x.owner, me)));
  return result;
end $$;
revoke all on function public.my_nights() from public, anon;
grant execute on function public.my_nights() to authenticated;

/** Un ami retiré (ou bloqué) quitte mes soirées à venir, et moi les siennes : plus de notifications, et son vote ne compte plus. */
create or replace function public.after_unfriend_nights() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.movie_night_members m using public.movie_nights n
  where n.id = m.night_id and n.starts_at > now()
    and ((n.owner = old.requester and m.user_id = old.addressee) or (n.owner = old.addressee and m.user_id = old.requester));
  return old;
end $$;
revoke all on function public.after_unfriend_nights() from public, anon, authenticated;
drop trigger if exists friendships_nights on public.friendships;
create trigger friendships_nights after delete on public.friendships for each row execute function public.after_unfriend_nights();

/** Appelée par send-notifications (toutes les 15 min) : dépouille les votes terminés (renvoie leur nombre) et efface les soirées passées depuis 30 jours. */
create or replace function public.nights_finish_due() returns integer
  language plpgsql security definer set search_path = '' as $$
declare n record; total integer := 0;
begin
  for n in select id from public.movie_nights where status = 'open' and vote_until <= now() limit 200 loop
    perform public.night_tally(n.id);
    total := total + 1;
  end loop;
  delete from public.movie_nights where starts_at < now() - interval '30 days'; -- (plus personne ne les voit : rien n'est gardé pour rien)
  return total;
end $$;
revoke all on function public.nights_finish_due() from public, anon, authenticated;
grant execute on function public.nights_finish_due() to service_role;

-- ----------------------------------------------------------------------------
-- 5. Fil d'activité : une note corrigée se corrige aussi dans le fil de mes amis
--    (la même ligne : ses réactions restent, aucune nouvelle notification).
-- ----------------------------------------------------------------------------
revoke update on public.activity from authenticated;
grant update (rating) on public.activity to authenticated; -- (la note, rien d'autre)
drop policy if exists "activité : corriger la sienne" on public.activity;
create policy "activité : corriger la sienne" on public.activity for update to authenticated
  using ((select auth.uid()) = user_id and kind = 'rated') with check ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 6. Les pseudos de mes amis et de mes demandes en cours (rien d'autre de leur profil)
-- ----------------------------------------------------------------------------
create or replace function public.pseudos(ids uuid[]) returns table (user_id uuid, pseudo text)
  language sql stable security definer set search_path = '' as $$
  select p.user_id, p.pseudo from public.profiles p
  where p.user_id = any (ids) and coalesce(cardinality(ids), 0) <= 5000 and not public.is_banned(p.user_id)
    and (p.user_id = auth.uid() or exists (select 1 from public.friendships f
      where (f.requester = auth.uid() and f.addressee = p.user_id) or (f.requester = p.user_id and f.addressee = auth.uid())))
$$;
revoke all on function public.pseudos(uuid[]) from public, anon;
grant execute on function public.pseudos(uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Le site demande : ce fichier est-il collé ? (en dernier : tout le reste est prêt)
-- ----------------------------------------------------------------------------
create or replace function public.potes_ready() returns boolean language sql immutable set search_path = '' as $$ select true $$;
revoke all on function public.potes_ready() from public, anon;
grant execute on function public.potes_ready() to authenticated;

notify pgrst, 'reload schema';
