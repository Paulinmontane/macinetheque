-- ============================================================================
--  MaCinéthèque — V5, mission 3 : publicités gérées depuis l'admin,
--  bannissement renforcé.
-- ============================================================================
--  À coller APRÈS supabase/migration_v5_social.sql (mission 2).
--  SQL Editor → Create a new snippet → coller tout ce fichier → Run.
--  Rejouable sans risque : rien n'est supprimé, tes notes ne sont pas touchées.
--
--  Contenu :
--   1. Publicités : réglages du site (interrupteur global, groupe « Amis
--      proches ») et statut « sans pub » de chaque compte. Seul un admin peut
--      les changer ; chacun ne lit que son propre statut.
--   2. Bannissement : motif facultatif, et un compte suspendu ne peut plus
--      RIEN lire ni écrire, même avec une connexion encore ouverte
--      (vérification avant chaque requête + règle sur toutes les tables).
--   3. Un compte suspendu disparaît pour les autres (amis, listes partagées,
--      liens publics).
--   4. Admin : liste des comptes avec le statut pub et le motif de bannissement.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Publicités
-- ----------------------------------------------------------------------------
-- Réglages du site : une seule ligne (id = 1).
--   ads_enabled         : pubs activées sur tout le site (coupe tout d'un coup)
--   close_friends_free  : le groupe « Amis proches » n'a pas de pub
create table if not exists public.site_settings (
  id                 smallint primary key default 1 check (id = 1),
  ads_enabled        boolean not null default true,
  close_friends_free boolean not null default true,
  updated_at         timestamptz not null default now()
);
insert into public.site_settings (id) values (1) on conflict (id) do nothing;
alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;
grant select on public.site_settings to authenticated;
drop policy if exists "réglages du site : lire" on public.site_settings;
create policy "réglages du site : lire" on public.site_settings for select to authenticated using (true);
-- (aucune règle d'écriture : seules les fonctions admin ci-dessous peuvent modifier)

-- Statut de chaque compte (pas de ligne = pubs, comme tout le monde).
create table if not exists public.ad_status (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  ad_free      boolean not null default false,   -- « Sans pub »
  close_friend boolean not null default false,   -- dans le groupe « Amis proches »
  updated_at   timestamptz not null default now()
);
alter table public.ad_status enable row level security;
revoke all on public.ad_status from anon, authenticated;
grant select on public.ad_status to authenticated;
drop policy if exists "pubs : lire mon statut" on public.ad_status;
create policy "pubs : lire mon statut" on public.ad_status for select to authenticated
  using ((select auth.uid()) = user_id or public.is_admin());
-- (aucune règle d'écriture : personne ne peut se mettre « sans pub » lui-même)

/** Est-ce que je dois voir des pubs ? Calculé par la base à chaque chargement. */
create or replace function public.my_ads() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('show',
    auth.uid() is not null
    and coalesce((select ads_enabled from public.site_settings where id = 1), true)
    and not public.is_admin()
    and not coalesce((select s.ad_free or (s.close_friend and coalesce((select close_friends_free from public.site_settings where id = 1), true))
                      from public.ad_status s where s.user_id = auth.uid()), false))
$$;
revoke all on function public.my_ads() from public, anon;
grant execute on function public.my_ads() to authenticated;

/** Admin : « Sans pub » et « Amis proches » d'un compte. Renvoie 'ok' ou un motif de refus. */
create or replace function public.admin_set_ads(target uuid, ad_free boolean default null, close_friend boolean default null)
  returns text language plpgsql security definer set search_path = '' as $$
declare whom text; who text;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  insert into public.ad_status as s (user_id, ad_free, close_friend)
    values (target, coalesce(admin_set_ads.ad_free, false), coalesce(admin_set_ads.close_friend, false))
    on conflict (user_id) do update
      set ad_free = coalesce(admin_set_ads.ad_free, s.ad_free),
          close_friend = coalesce(admin_set_ads.close_friend, s.close_friend),
          updated_at = now();
  select coalesce(email, 'base') into who from auth.users where id = auth.uid();
  insert into public.admin_log (admin, action, target) values (coalesce(who, 'base'),
    case when admin_set_ads.ad_free is not null then (case when admin_set_ads.ad_free then 'sans_pub' else 'avec_pub' end)
         else (case when admin_set_ads.close_friend then 'ami_proche' else 'pas_ami_proche' end) end, whom);
  return 'ok';
end $$;
revoke all on function public.admin_set_ads(uuid, boolean, boolean) from public, anon;
grant execute on function public.admin_set_ads(uuid, boolean, boolean) to authenticated;

/** Admin : réglages des pubs pour tout le site. */
create or replace function public.admin_set_site_ads(ads_enabled boolean default null, close_friends_free boolean default null)
  returns text language plpgsql security definer set search_path = '' as $$
declare who text;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  update public.site_settings s set
    ads_enabled = coalesce(admin_set_site_ads.ads_enabled, s.ads_enabled),
    close_friends_free = coalesce(admin_set_site_ads.close_friends_free, s.close_friends_free),
    updated_at = now()
  where s.id = 1;
  select coalesce(email, 'base') into who from auth.users where id = auth.uid();
  insert into public.admin_log (admin, action, target) values (coalesce(who, 'base'),
    case when admin_set_site_ads.ads_enabled is not null then (case when admin_set_site_ads.ads_enabled then 'pubs_on' else 'pubs_off' end)
         else (case when admin_set_site_ads.close_friends_free then 'amis_proches_sans_pub' else 'amis_proches_avec_pub' end) end, 'tout le site');
  return 'ok';
end $$;
revoke all on function public.admin_set_site_ads(boolean, boolean) from public, anon;
grant execute on function public.admin_set_site_ads(boolean, boolean) to authenticated;


-- ----------------------------------------------------------------------------
-- 2. Bannissement : motif, et blocage total d'un compte suspendu
-- ----------------------------------------------------------------------------
-- Motif facultatif (visible des admins seulement).
create table if not exists public.account_bans (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  reason    text check (char_length(reason) <= 300),
  banned_at timestamptz not null default now(),
  banned_by text
);
alter table public.account_bans enable row level security;
revoke all on public.account_bans from anon, authenticated;
-- (aucune règle : lu et écrit seulement par les fonctions admin)

alter table public.admin_log add column if not exists detail text;

-- Comptes bannis en V4 avec « infinity » : remplacé par une date lointaine
-- (même effet), pour que Supabase affiche bien « compte suspendu ».
update auth.users set banned_until = '2999-12-31' where banned_until = 'infinity';

/** Suis-je suspendu ? (ne dit rien sur les autres comptes) */
create or replace function public.am_banned() returns boolean
  language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.is_banned(auth.uid())
$$;
revoke all on function public.am_banned() from public, anon;
grant execute on function public.am_banned() to authenticated;

-- Vérification AVANT CHAQUE requête envoyée à la base par le site (lecture,
-- écriture, fonction) : un compte suspendu est refusé, même s'il lui reste
-- une connexion ouverte (sinon elle resterait valable jusqu'à une heure).
create or replace function public.check_request() returns void
  language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is not null and public.is_banned(auth.uid()) then
    raise exception 'compte_suspendu' using errcode = '42501', hint = 'Ton compte a été suspendu.';
  end if;
end $$;
revoke all on function public.check_request() from public;
grant execute on function public.check_request() to anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.check_request';
  end if;
end $$;

-- En plus, sur TOUTES les tables protégées : une règle « restrictive » (elle
-- s'ajoute aux autres) qui ferme tout à un compte suspendu. Elle couvre aussi
-- le temps réel, qui ne passe pas par la vérification ci-dessus.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity loop
    execute format('drop policy if exists "compte suspendu" on public.%I', t.relname);
    execute format('create policy "compte suspendu" on public.%I as restrictive for all to authenticated using (not (select public.am_banned())) with check (not (select public.am_banned()))', t.relname);
  end loop;
end $$;

/** Les actions sur un compte (comme en V4), avec un motif facultatif pour « bannir ». */
drop function if exists public.admin_action(text, uuid);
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
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
    delete from public.account_bans where user_id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'supprimer' then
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
-- 3. Un compte suspendu disparaît pour les autres
-- ----------------------------------------------------------------------------
-- Plus « ami » de personne tant qu'il est suspendu (profil, notes, listes
-- partagées, fil… tout ce qui dépend de l'amitié se ferme d'un coup). Rien
-- n'est supprimé : tout revient s'il est débanni.
create or replace function public.are_friends(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships
    where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
    and not public.is_banned(a) and not public.is_banned(b)
$$;

/** L'autre personne d'une demande d'ami est-elle suspendue ? */
create or replace function public.other_is_banned(requester uuid, addressee uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select public.is_banned(case when requester = auth.uid() then addressee else requester end)
$$;
revoke all on function public.other_is_banned(uuid, uuid) from public, anon;
grant execute on function public.other_is_banned(uuid, uuid) to authenticated;

-- Ma liste d'amis et de demandes ne montre plus un compte suspendu.
drop policy if exists "amis : cacher les comptes suspendus" on public.friendships;
create policy "amis : cacher les comptes suspendus" on public.friendships as restrictive for select to authenticated
  using (not public.other_is_banned(requester, addressee));

-- Profil d'une personne qui m'a envoyé une demande : caché si elle est suspendue.
drop policy if exists "profil : lire le sien et ceux des amis" on public.profiles;
create policy "profil : lire le sien et ceux des amis" on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id or public.are_friends((select auth.uid()), user_id)
         or (exists (select 1 from public.friendships f where f.status = 'pending' and ((f.requester = user_id and f.addressee = (select auth.uid())) or (f.addressee = user_id and f.requester = (select auth.uid()))))
             and not public.other_is_banned(user_id, (select auth.uid()))));

-- Lien public d'une liste : ne s'ouvre plus si son auteur est suspendu.
create or replace function public.public_list(token uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', l.name, 'description', l.description, 'emoji', l.emoji,
    'owner', coalesce(p.pseudo, 'Un cinéphile'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('type', i.type, 'title', i.title, 'year', i.year, 'poster_url', i.poster_url, 'source', i.source, 'source_id', i.source_id) order by i.position, i.id)
      from public.list_items i where i.list_id = l.id), '[]'::jsonb))
  from public.lists l left join public.profiles p on p.user_id = l.user_id
  where l.share_token = token and l.visibility = 'link' and not public.is_banned(l.user_id)
$$;

-- Ancien fil des amis (V4) : vérifie aussi la suspension (via are_friends).


-- ----------------------------------------------------------------------------
-- 4. Admin : liste des comptes, avec le statut pub et le motif de bannissement
-- ----------------------------------------------------------------------------
drop function if exists public.admin_users();
create or replace function public.admin_users() returns table (
  id uuid, email text, pseudo text, inscrit_le date, derniere_visite date, visites_30_jours bigint,
  notes bigint, oeuvres bigint, admin boolean, permanent boolean, banni boolean, confirme boolean,
  sans_pub boolean, ami_proche boolean, motif_ban text, banni_le timestamptz)
  language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, p.pseudo, (u.created_at at time zone 'Europe/Paris')::date,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id),
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0),
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null),
    (select count(*) from public.items i where i.user_id = u.id),
    exists (select 1 from public.admins a where a.user_id = u.id),
    coalesce((select a.permanent from public.admins a where a.user_id = u.id), false),
    coalesce(u.banned_until > now(), false),
    u.email_confirmed_at is not null,
    coalesce(s.ad_free, false), coalesce(s.close_friend, false), b.reason, b.banned_at
  from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.ad_status s on s.user_id = u.id
    left join public.account_bans b on b.user_id = u.id
  where public.is_admin()
  order by 5 desc nulls last, u.created_at desc
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;


-- Prévient l'API de Supabase que la structure et sa configuration ont changé.
notify pgrst, 'reload schema';
notify pgrst, 'reload config';

-- Fin du script. Résultat attendu dans Supabase : « Success. No rows returned ».
