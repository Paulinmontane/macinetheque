-- ============================================================================
--  MaCinéthèque V8 : « Qui a vu la visite de départ ? » (page Admin).
--  À coller dans le SQL Editor de Supabase. Rejouable, aucune donnée modifiée
--  ni supprimée. Sans ce fichier, le site et l'Admin marchent comme avant :
--  le suivi reste simplement caché.
--
--  Une seule fonction, réservée aux admins. Elle ne lit que l'avancement de la
--  visite (user_settings.prefs.guide.visit) : rien sur les notes ni les goûts.
--    etat  : 'finie' | 'en_cours' | 'pas_vue' | 'dispense' (le propriétaire)
--    etape : dernier écran affiché (1 goûts, 2 plateformes, 3 film, 6 série,
--            5 fonctions, 4 amis), ou vide si on ne le sait pas.
-- ============================================================================
create or replace function public.admin_tuto() returns table (id uuid, etat text, etape int)
  language sql stable security definer set search_path = '' as $$
  select u.id,
    case
      when coalesce(v.visit ->> 'obligatoire', '') <> '' and coalesce(v.visit ->> 'film', '') <> '' and coalesce(v.visit ->> 'serie', '') <> '' then 'finie'
      when coalesce((select a.permanent from public.admins a where a.user_id = u.id), false) then 'dispense'
      when coalesce(v.visit ->> 'etape', '') <> '' or coalesce(v.visit ->> 'obligatoire', '') <> '' then 'en_cours'
      else 'pas_vue'
    end,
    case when v.visit ->> 'etape' in ('1', '2', '3', '4', '5', '6') then (v.visit ->> 'etape')::int end
  from auth.users u
    left join lateral (select s.prefs -> 'guide' -> 'visit' as visit from public.user_settings s where s.user_id = u.id) v on true
  where public.is_admin()
$$;
revoke all on function public.admin_tuto() from public, anon;
grant execute on function public.admin_tuto() to authenticated;

notify pgrst, 'reload schema';

-- Fin. Résultat attendu dans Supabase : « Success. No rows returned ».
