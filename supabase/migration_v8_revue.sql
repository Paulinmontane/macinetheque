-- ============================================================================
--  MaCinéthèque : revue complète de janvier 2027 (V8), partie BASE. Collée en prod le 2 janvier 2027.
--  À coller dans Supabase → SQL Editor → Run. Rejouable, sans perte de données.
--  À coller APRÈS migration_v8_vie_privee.sql. Même contenu à la fin de supabase/schema.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Oublier une personne : ses notifications chez les autres
--    p = la personne ; p_other = chez qui (null = partout) ; p_read = aussi celles déjà lues
-- ----------------------------------------------------------------------------
create or replace function public.forget_person(p uuid, p_other uuid default null, p_read boolean default false) returns void
  language sql security definer set search_path = '' as $$
  delete from public.notifications n
  where n.user_id <> p and (p_other is null or n.user_id = p_other) and (p_read or n.read_at is null)
    and n.kind in ('friends', 'recos', 'soiree')
    and (n.ref like 'demande:' || p || ':%' or n.ref like 'acceptee:' || p || ':%' or n.url like '#/profil/' || p || '%'
      or n.ref in (
        select 'activite:' || a.id from public.activity a where a.user_id = p
        union all select 'commentaire:' || c.id from public.activity_comments c where c.user_id = p
        union all select 'liste:' || l.id from public.lists l where l.user_id = p
        union all select 'defi:' || d.id from public.challenges d where d.owner = p
        union all select 'reco:' || r.id from public.recommendations r where r.from_user = p
        union all select x.k || s.id from public.movie_nights s cross join (values ('soiree:'), ('annulee:')) x(k) where s.owner = p
        -- le résultat d'une soirée cite les participants : seulement quand le compte disparaît
        union all select 'gagnant:' || m.night_id from public.movie_night_members m where p_read and m.user_id = p))
$$;
revoke all on function public.forget_person(uuid, uuid, boolean) from public, anon, authenticated;

/** Mon compte effacé : mon pseudo et mes messages quittent aussi les notifications des autres. */
create or replace function public.delete_my_account() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Connexion nécessaire'; end if;
  perform public.forget_person(auth.uid(), null, true);
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Ami retiré, demande annulée, ami bloqué : plus de partage, plus de liste, plus de notification en attente
-- ----------------------------------------------------------------------------
create or replace function public.after_unfriend() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  -- deux demandes croisées : tant que l'autre ligne existe, rien n'est fini entre eux
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  delete from public.friend_shares where (owner = old.requester and friend = old.addressee) or (owner = old.addressee and friend = old.requester);
  delete from public.list_members m using public.lists l where l.id = m.list_id
    and ((l.user_id = old.requester and m.user_id = old.addressee) or (l.user_id = old.addressee and m.user_id = old.requester));
  perform public.forget_person(old.requester, old.addressee);
  perform public.forget_person(old.addressee, old.requester);
  return old;
end $$;
revoke all on function public.after_unfriend() from public, anon, authenticated;

create or replace function public.after_unfriend_defis() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  delete from public.challenge_members m using public.challenges c
  where c.id = m.challenge_id
    and ((c.owner = old.requester and m.user_id = old.addressee) or (c.owner = old.addressee and m.user_id = old.requester));
  return old;
end $$;
revoke all on function public.after_unfriend_defis() from public, anon, authenticated;

/** … et il quitte les soirées à venir ; si tous ceux qui restent ont voté, le résultat tombe tout de suite. */
create or replace function public.after_unfriend_nights() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare touched uuid[]; night uuid;
begin
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  with gone as (
    delete from public.movie_night_members m using public.movie_nights n
    where n.id = m.night_id and n.starts_at > now()
      and ((n.owner = old.requester and m.user_id = old.addressee) or (n.owner = old.addressee and m.user_id = old.requester))
    returning m.night_id)
  select array_agg(distinct night_id) into touched from gone;
  foreach night in array coalesce(touched, '{}'::uuid[]) loop
    -- (pas pendant la suppression du compte de l'organisateur : il n'existe déjà plus)
    if exists (select 1 from public.movie_nights n join auth.users u on u.id = n.owner where n.id = night)
      and (select count(*) >= 2 and count(*) = count(m.choice) from public.movie_night_members m where m.night_id = night) then perform public.night_tally(night); end if;
  end loop;
  return old;
end $$;
revoke all on function public.after_unfriend_nights() from public, anon, authenticated;

-- une fois : les partages de liste restés après une amitié finie
delete from public.list_members m using public.lists l
where l.id = m.list_id and m.user_id <> l.user_id
  and not exists (select 1 from public.friendships f where f.status = 'accepted'
    and ((f.requester = l.user_id and f.addressee = m.user_id) or (f.requester = m.user_id and f.addressee = l.user_id)));

-- ----------------------------------------------------------------------------
-- 3. Deux personnes qui se demandent en ami en même temps : une seule ligne
-- ----------------------------------------------------------------------------
delete from public.friendships f using public.friendships g
where f.requester = g.addressee and f.addressee = g.requester -- en double : on garde l'acceptée, sinon la plus ancienne
  and ((g.status = 'accepted')::int, f.created_at, f.requester) > ((f.status = 'accepted')::int, g.created_at, g.requester);
create unique index if not exists friendships_paire on public.friendships (least(requester, addressee), greatest(requester, addressee));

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
  if not found then -- sa demande est arrivée au même instant que la mienne
    update public.friendships set status = 'accepted' where requester = target and addressee = me and status = 'pending';
    if found then return 'acceptee'; end if;
  end if;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Compte suspendu ou bloqué : absent des défis, des commentaires et des soirées
-- ----------------------------------------------------------------------------
/** Cette personne peut-elle apparaître devant moi ? (usage interne des fonctions ci-dessous) */
create or replace function public.shown_to_me(p uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select p = auth.uid() or not (public.is_banned(p) or public.is_blocked(auth.uid(), p))
$$;
revoke all on function public.shown_to_me(uuid) from public, anon, authenticated;

create or replace function public.my_challenges()
  returns table(id uuid, owner uuid, title text, kind text, genre text, starts_on date, ends_on date, my_status text, members jsonb)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.owner, c.title, c.kind, c.genre, c.starts_on, c.ends_on,
    (select m.status from public.challenge_members m where m.challenge_id = c.id and m.user_id = auth.uid()),
    coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'pseudo', p.pseudo, 'status', m.status, 'score', m.score, 'score_at', m.score_at)
                               order by m.score desc, p.pseudo)
      from public.challenge_members m left join public.profiles p on p.user_id = m.user_id where m.challenge_id = c.id and public.shown_to_me(m.user_id)), '[]'::jsonb)
  from public.challenges c
  where public.in_challenge(c.id) and c.ends_on > current_date - 60
  order by c.ends_on desc
$$;

create or replace function public.activity_thread(aid bigint)
  returns table(id bigint, user_id uuid, pseudo text, body text, created_at timestamptz, mine boolean)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.user_id, p.pseudo, c.body, c.created_at, c.user_id = auth.uid()
  from public.activity_comments c left join public.profiles p on p.user_id = c.user_id
  where c.activity_id = aid and public.can_see_activity(aid) and public.shown_to_me(c.user_id)
  order by c.created_at
  limit 200
$$;

create or replace function public.friends_feed(before timestamptz default null)
  returns table(id bigint, user_id uuid, pseudo text, kind text, source text, source_id text, type text, title text, poster_url text, season integer, rating numeric, detail text, created_at timestamptz, reactions jsonb, my_reaction text, comments integer)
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
    (select count(*)::integer from public.activity_comments c where c.activity_id = a.id and public.shown_to_me(c.user_id))
  from public.activity a
  join people on people.id = a.user_id
  left join public.profiles p on p.user_id = a.user_id
  where a.created_at > now() - interval '30 days' and (before is null or a.created_at < before)
  order by a.created_at desc
  limit 60
$$;

/** Nouveaux amis pour qui je n'ai pas encore choisi ce que je partage (jamais un compte suspendu : le choix serait refusé). */
create or replace function public.my_pending_privacy() returns table(user_id uuid, pseudo text)
  language sql stable security definer set search_path = '' as $$
  select o.other, p.pseudo
  from (select case when f.requester = auth.uid() then f.addressee else f.requester end as other
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)) o
  left join public.profiles p on p.user_id = o.other
  where public.are_friends(auth.uid(), o.other)
    and not exists (select 1 from public.friend_shares s where s.owner = auth.uid() and s.friend = o.other)
$$;

do $$
declare src text; old_part text; new_part text;
begin
  -- my_nights : même règle pour les participants (le reste de la fonction ne change pas)
  src := pg_get_functiondef('public.my_nights()'::regprocedure);
  old_part := 'from public.movie_night_members m where m.night_id = x.id),';
  new_part := 'from public.movie_night_members m where m.night_id = x.id and public.shown_to_me(m.user_id)),';
  if position(new_part in src) = 0 then
    if position(old_part in src) = 0 then raise exception 'my_nights : texte attendu absent'; end if;
    execute replace(src, old_part, new_part);
  end if;
  -- admin_action : suspendre retire ses notifications en attente, supprimer les retire toutes
  src := pg_get_functiondef('public.admin_action(text, uuid, text)'::regprocedure);
  if position('forget_person' in src) = 0 then
    old_part := E'    delete from auth.users where id = target;\n';
    if position(old_part in src) = 0 or position(E'  elsif action = ''debannir'' then' in src) = 0 then raise exception 'admin_action : texte attendu absent'; end if;
    src := replace(src, old_part, E'    perform public.forget_person(target, null, true);\n' || old_part);
    src := replace(src, E'  elsif action = ''debannir'' then', E'    perform public.forget_person(target);\n  elsif action = ''debannir'' then');
    execute src;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Œuvre d'un ami : commentaires seulement avec les notes ; rien si l'œuvre n'est pas dans ce qu'il partage
-- ----------------------------------------------------------------------------
create or replace function public.friend_work(target uuid, work_source text, work_id text) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); sh jsonb; it public.items; notes boolean; seen boolean; wanted boolean;
begin
  if me is null or target is null or target = me then return null; end if;
  sh := public.effective_shares(target, me);
  notes := (sh ->> 'notes')::boolean;
  seen := (sh ->> 'progress')::boolean or (sh ->> 'recent')::boolean;
  if not (notes or seen or (sh ->> 'watchlist')::boolean) then return null; end if;
  select * into it from public.items where user_id = target and source = work_source and source_id = work_id;
  if not found then return null; end if;
  wanted := case when (sh ->> 'watchlist')::boolean then exists (select 1 from public.watchlist w where w.user_id = target and w.item_id = it.id) end;
  if not (notes or seen or coalesce(wanted, false)) then return null; end if;
  return jsonb_build_object(
    'pseudo', (select pseudo from public.profiles where user_id = target),
    'shares', sh,
    'item', jsonb_build_object('source', it.source, 'source_id', it.source_id, 'type', it.type, 'title', it.title, 'year', it.year,
      'countries', it.countries, 'genres', it.genres, 'poster_url', it.poster_url, 'summary_fr', it.summary_fr,
      'summary_original', it.summary_original, 'runtime', it.runtime, 'seasons_meta', it.seasons_meta),
    'in_watchlist', wanted,
    'ratings', case when notes or seen then coalesce((select jsonb_agg(jsonb_build_object('season', r.season, 'episode', r.episode,
        'rating', case when notes then r.rating end,
        'comment', case when notes and (sh ->> 'comments')::boolean then r.comment end,
        'watched_on', r.watched_on) order by r.season nulls first, r.episode nulls first)
      from public.ratings r where r.user_id = target and r.item_id = it.id and (seen or (r.rating is not null))), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- ----------------------------------------------------------------------------
-- 6. Séries d'un profil : une saison notée ou marquée vue compte tous ses épisodes (même règle que js/stats/core.js)
-- ----------------------------------------------------------------------------
create or replace function public.series_progress(uid uuid)
  returns table(source text, source_id text, title text, year integer, poster_url text, status text, seasons jsonb, last_season integer, last_episode integer, touched date, finished boolean)
  language sql stable security definer set search_path = '' as $$
  with known as (
    select i.id as item_id, m.key::int as season, jsonb_array_length(m.value) as total, m.value -> -1 ->> 0 as last_ep
    from public.items i, jsonb_each(case when jsonb_typeof(i.seasons_meta) = 'object' then i.seasons_meta else '{}'::jsonb end) m
    where i.user_id = uid and i.type = 'serie' and m.key ~ '^[0-9]{1,6}$' and m.key::int > 0 and jsonb_typeof(m.value) = 'array'
  ), seen as (
    select r.item_id, r.season,
           case when bool_or(r.episode is null) then greatest(coalesce(max(k.total), 0), count(r.episode)) else count(r.episode) end as n,
           greatest(max(r.episode), case when bool_or(r.episode is null) then max(case when k.last_ep ~ '^[0-9]{1,6}$' then k.last_ep::int end) end) as last_ep,
           max(coalesce(r.watched_on, r.created_at::date)) as touched
    from public.ratings r left join known k on k.item_id = r.item_id and k.season = r.season
    where r.user_id = uid and r.season > 0
    group by r.item_id, r.season
  ), per_item as (
    select s.item_id, max(s.season) as last_season, max(s.touched) as touched,
           jsonb_object_agg(s.season::text, s.n) as seen
    from seen s group by s.item_id
  )
  select i.source, i.source_id, i.title, i.year, i.poster_url, i.status,
    coalesce((select jsonb_object_agg(k.season::text, jsonb_build_array(k.total, coalesce((pi.seen ->> k.season::text)::int, 0))) from known k where k.item_id = i.id), '{}'::jsonb),
    pi.last_season,
    (select s.last_ep from seen s where s.item_id = i.id and s.season = pi.last_season),
    pi.touched,
    -- terminée : toutes les saisons connues entièrement vues
    coalesce((select bool_and(coalesce((pi.seen ->> k.season::text)::int, 0) >= k.total) from known k where k.item_id = i.id), false)
  from per_item pi join public.items i on i.id = pi.item_id
  where i.user_id = uid and i.type = 'serie'
  order by pi.touched desc nulls last
  limit 80
$$;
revoke all on function public.series_progress(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. Défis : un ami est INVITÉ, il rejoint lui-même ; un défi lancé ne change plus de règle
-- ----------------------------------------------------------------------------
drop policy if exists "participants : inviter" on public.challenge_members;
create policy "participants : inviter" on public.challenge_members for insert to authenticated
  with check (exists (select 1 from public.challenges c where c.id = challenge_id and c.owner = (select auth.uid()))
    and (user_id = (select auth.uid()) or (status = 'invited' and score = 0 and score_at is null and public.are_friends((select auth.uid()), user_id))));
revoke update on public.challenges from authenticated;
drop policy if exists "défis : modifier" on public.challenges;

-- ----------------------------------------------------------------------------
-- 8. Notifications venues d'un ami : pas plus de 60 par jour de la même personne, et elles partent avec ce qui est effacé
-- ----------------------------------------------------------------------------
create or replace function public.notify(uid uuid, kind text, ref text, title text, body text, url text) returns boolean
  language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare n integer;
begin
  if uid is null or not coalesce((public.notif_pref(uid, kind) ->> 'on')::boolean, true) then return false; end if;
  if auth.uid() is not null and auth.uid() <> uid and kind in ('friends', 'recos', 'soiree')
    and not public.rate_hit('notif:' || uid, 60, interval '1 day') then return false; end if;
  insert into public.notifications (user_id, kind, ref, title, body, url)
  values (uid, kind, left(ref, 300), left(title, 200), left(coalesce(body, ''), 500), coalesce(nullif(url, ''), '#/'))
  on conflict on constraint notifications_user_id_kind_ref_key do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.notify(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.notify(uuid, text, text, text, text, text) to service_role;

/** Commentaire ou défi effacé : sa notification pas encore lue n'a plus de sens. */
create or replace function public.forget_notice() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.notifications n where n.kind = 'friends' and n.ref = tg_argv[0] || old.id and n.read_at is null;
  return old;
end $$;
revoke all on function public.forget_notice() from public, anon, authenticated;
drop trigger if exists forget_notice on public.activity_comments;
create trigger forget_notice after delete on public.activity_comments for each row execute function public.forget_notice('commentaire:');
drop trigger if exists forget_notice on public.challenges;
create trigger forget_notice after delete on public.challenges for each row execute function public.forget_notice('defi:');

notify pgrst, 'reload schema';
