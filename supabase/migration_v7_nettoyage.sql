-- ============================================================================
-- MaCinéthèque — V7 : vérification de la base (2026-12-18)
-- À coller dans le SQL Editor de Supabase. Rejouable, ne supprime AUCUNE donnée.
--   1. Deux index manquants sur des clés étrangères (listes, admins).
--   2. Le journal d'erreurs ignore l'avertissement du navigateur « ResizeObserver
--      loop… » : il est sans gravité mais faisait gonfler le compteur d'erreurs
--      de l'admin (41 lignes sur 46).
-- ============================================================================

create index if not exists admins_granted_by_idx on public.admins (granted_by);
create index if not exists list_items_added_by_idx on public.list_items (added_by);

create or replace function public.log_error(page text, message text, agent text) returns void
  language plpgsql security definer set search_path = '' as $$
declare signed boolean := auth.uid() is not null;
begin
  -- bruit du navigateur sans conséquence : on ne le range pas dans le journal
  if coalesce(message, '') ilike 'ResizeObserver loop%' then return; end if;
  if (select count(*) from public.error_log where at > now() - interval '1 day') >= 300 then return; end if;
  if not signed and (select count(*) from public.error_log where at > now() - interval '1 day' and not signed_in) >= 100 then return; end if;
  if signed and not public.rate_hit('log_error', 30, interval '1 day') then return; end if;
  insert into public.error_log (page, message, agent, signed_in)
  values (left(page, 120), left(coalesce(message, '?'), 500), left(agent, 160), signed);
end $$;
revoke all on function public.log_error(text, text, text) from public;
grant execute on function public.log_error(text, text, text) to anon, authenticated;
