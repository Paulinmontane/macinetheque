-- ============================================================================
--  MaCinéthèque — sécurité, suite (décembre 2026)
--  À coller dans Supabase (SQL Editor) APRÈS migration_v5_securite.sql.
--  Rejouable sans risque, ne supprime aucune donnée.
--
--  Caches partagés (traductions, acteurs) : l'admin voit combien chaque compte
--  y a ajouté et peut effacer ces ajouts sans bannir le compte (utile si
--  quelqu'un y met de fausses traductions).
--  Le captcha et les mots de passe à 8 caractères se règlent dans Supabase
--  (Authentication), pas en SQL : voir le README, partie 5.5.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Admin : liste des comptes, avec le nombre d'ajouts aux caches partagés
-- ----------------------------------------------------------------------------
drop function if exists public.admin_users();
create or replace function public.admin_users() returns table (
  id uuid, email text, pseudo text, inscrit_le date, derniere_visite date, visites_30_jours bigint,
  notes bigint, oeuvres bigint, admin boolean, permanent boolean, banni boolean, confirme boolean,
  motif_ban text, banni_le timestamptz, ajouts_caches bigint)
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
    b.reason, b.banned_at,
    (select count(*) from public.translations_cache t where t.created_by = u.id)
      + (select count(*) from public.people x where x.created_by = u.id)
      + (select count(*) from public.item_cast c where c.created_by = u.id)
  from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.account_bans b on b.user_id = u.id
  where public.is_admin()
  order by 5 desc nulls last, u.created_at desc
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Admin : nouvelle action « purger_caches » (même règles que les autres :
--    jamais sur soi, ni sur le propriétaire ; sur un autre admin : le
--    propriétaire seulement)
-- ----------------------------------------------------------------------------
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
  elsif action = 'purger_caches' then
    -- efface ses ajouts aux caches partagés (traductions, acteurs) sans le bannir
    perform public.purge_shared_from(target);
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

notify pgrst, 'reload schema';
