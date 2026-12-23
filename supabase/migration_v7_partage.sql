-- ============================================================================
--  Migration V7 « partage et alertes » (mission 4) : listes partagées aux amis,
--  alertes de plateforme.
--  À coller dans le SQL Editor de Supabase. Rejouable, ne supprime aucune donnée.
--
--  Ce que fait ce fichier :
--    1. Listes : une liste se partage SEULEMENT à des amis inscrits, en lecture
--       seule. Le propriétaire est le seul à la modifier ; un ami à qui elle est
--       partagée la lit (et peut la quitter). Plus de lien public : la page
--       « #/l/… » ne montre plus rien (les colonnes visibility et share_token
--       restent en place, rien n'est effacé).
--    2. Quand une liste t'est partagée : notification « Amis » (« Léa te
--       partage une liste »).
--    3. Alertes de plateforme : nouveau type de notification « platforms ». Le
--       site vérifie une fois par jour si une œuvre de « À voir » vient
--       d'arriver sur une de tes plateformes, et range l'alerte avec
--       notify_platform(). L'envoi sur le téléphone reste celui de la fonction
--       « send-notifications » : 3 par jour au plus, rien entre 22 h et 8 h,
--       regroupées au-delà.
--
--  Sans ce SQL, le site marche quand même : les listes s'affichent en lecture
--  seule chez tes amis (mais la base les laisserait encore modifier), et les
--  alertes de plateforme ne sont simplement pas créées.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Listes : lecture pour les amis invités, modification pour le propriétaire
-- ----------------------------------------------------------------------------
/** Puis-je LIRE cette liste ? (propriétaire, ou ami à qui elle est partagée) */
create or replace function public.can_read_list(list uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists l where l.id = list and l.user_id = auth.uid())
      -- un ami garde l'accès seulement tant qu'il est ami avec le propriétaire
      or exists (select 1 from public.list_members m join public.lists l on l.id = m.list_id
                 where m.list_id = list and m.user_id = auth.uid() and public.are_friends(l.user_id, auth.uid()))
$$;
revoke all on function public.can_read_list(uuid) from public, anon;
grant execute on function public.can_read_list(uuid) to authenticated;

/** Puis-je MODIFIER cette liste ? (V7 : seulement son propriétaire) */
create or replace function public.can_edit_list(list uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists l where l.id = list and l.user_id = auth.uid())
$$;
revoke all on function public.can_edit_list(uuid) from public, anon;
grant execute on function public.can_edit_list(uuid) to authenticated;

drop policy if exists "listes : voir" on public.lists;
create policy "listes : voir" on public.lists for select to authenticated using ((select auth.uid()) = user_id or public.can_read_list(id));
drop policy if exists "membres : voir" on public.list_members;
create policy "membres : voir" on public.list_members for select to authenticated using (public.can_read_list(list_id));
drop policy if exists "éléments : voir" on public.list_items;
create policy "éléments : voir" on public.list_items for select to authenticated using (public.can_read_list(list_id));
-- (ajouter, modifier, retirer des œuvres : can_edit_list, donc le propriétaire seul, sans changer les règles)

-- Plus de lien public : la fonction ne renvoie plus rien (les données ne bougent pas).
create or replace function public.public_list(token uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select null::jsonb
$$;
revoke all on function public.public_list(uuid) from public;
grant execute on function public.public_list(uuid) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2 et 3. Notifications : type « platforms », liste partagée
-- ----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree'));

/** Une liste vient de m'être partagée : notification « Amis ». */
create or replace function public.notify_list_shared() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  select id, name, user_id into l from public.lists where id = new.list_id;
  if l.id is null or l.user_id = new.user_id then return new; end if;
  perform public.notify(new.user_id, 'friends', 'liste:' || l.id,
    public.pseudo_of(l.user_id) || ' te partage une liste', '« ' || left(l.name, 80) || ' »', '#/liste/' || l.id);
  return new;
end $$;
revoke all on function public.notify_list_shared() from public, anon, authenticated;
drop trigger if exists list_members_notify on public.list_members;
create trigger list_members_notify after insert on public.list_members
  for each row execute function public.notify_list_shared();

/**
 * Alerte de plateforme créée par le site pour soi-même (une œuvre de « À voir »
 * arrive sur une de mes plateformes). Référence « platform:<source>:<id>:<plateforme> » :
 * jamais deux fois la même. Garde-fou : 20 alertes créées par jour au plus (les
 * envois sur le téléphone restent limités à 3 par jour par send-notifications).
 */
create or replace function public.notify_platform(p_ref text, p_title text, p_body text) returns boolean
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_ref is null or p_ref !~ '^platform:[a-z0-9]{2,20}:[A-Za-z0-9_.-]{1,60}:[0-9]{1,7}$' then return false; end if;
  if (select count(*) from public.notifications n
      where n.user_id = auth.uid() and n.kind = 'platforms' and n.created_at > now() - interval '1 day') >= 20 then return false; end if;
  return public.notify(auth.uid(), 'platforms', p_ref, left(coalesce(p_title, ''), 200), left(coalesce(p_body, ''), 500), '#/a-voir');
end $$;
revoke all on function public.notify_platform(text, text, text) from public, anon;
grant execute on function public.notify_platform(text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. « À regarder ce soir », entre potes : ce qu'un des amis présents a déjà vu
-- ----------------------------------------------------------------------------
/**
 * Parmi les œuvres proposées (clés « source:id », 120 au plus), celles qu'un de
 * ces amis a déjà vues (notées ou marquées vues). Seulement pour les amis qui me
 * montrent leurs notes (réglage « Mes notes ») : sinon on ne dit rien de lui.
 * Ne renvoie que des clés que j'ai moi-même envoyées.
 */
create or replace function public.tonight_seen(p_friends uuid[], p_keys text[])
returns table (k text)
  language sql stable security definer set search_path = '' as $$
  select distinct i.source || ':' || i.source_id
  from public.items i
  where auth.uid() is not null
    and coalesce(array_length(p_friends, 1), 0) <= 10 and coalesce(array_length(p_keys, 1), 0) <= 120
    and i.user_id = any (p_friends)
    and public.are_friends(auth.uid(), i.user_id)
    and not public.is_blocked(auth.uid(), i.user_id)
    and public.can_see(i.user_id, auth.uid(), 'notes')
    and (i.source || ':' || i.source_id) = any (p_keys)
    and exists (select 1 from public.ratings r where r.item_id = i.id and r.user_id = i.user_id)
$$;
revoke all on function public.tonight_seen(uuid[], text[]) from public, anon;
grant execute on function public.tonight_seen(uuid[], text[]) to authenticated;

notify pgrst, 'reload schema';
