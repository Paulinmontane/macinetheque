-- ============================================================================
--  MaCinéthèque V8 : notifications (fuseau du téléphone, une par une, série de
--  jours, rappels de retour) et vérifications de santé (tâches planifiées).
--  Rejouable, aucune donnée modifiée ni supprimée.
--  Ordre de mise en ligne : 1) redéployer les fonctions « send-notifications »
--  et « health-check » (fichiers dashboard.ts) ; 2) coller ce fichier.
-- ============================================================================

-- Fuseau horaire du téléphone (« rien la nuit » à SON heure). Facultatif : sans lui, heure de Paris.
alter table public.push_subscriptions add column if not exists tz text;
alter table public.push_subscriptions drop constraint if exists push_subscriptions_tz_check;
alter table public.push_subscriptions add constraint push_subscriptions_tz_check check (tz is null or length(tz) <= 60);
grant update (tz) on public.push_subscriptions to authenticated; -- la ligne reste protégée par « push : les siens »

-- Type de chaque envoi (limite par jour et par type).
alter table public.push_log add column if not exists kind text;

-- Deux nouveaux types : série de jours qui s'éteint, rappels de retour.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree'));

/** État des tâches planifiées du site (pour la vérification de santé ; clé serveur seulement). */
create or replace function public.health_cron_status() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'active', j.active, 'status', r.status, 'at', r.start_time, 'message', left(r.return_message, 200))), '[]'::jsonb)
  into result
  from cron.job j
  left join lateral (select d.status, d.start_time, d.return_message from cron.job_run_details d where d.jobid = j.jobid order by d.runid desc limit 1) r on true
  where j.jobname like 'macinetheque-%';
  return result;
end $$;
revoke all on function public.health_cron_status() from public, anon, authenticated;
grant execute on function public.health_cron_status() to service_role;

-- La vérification de santé passe toutes les 15 minutes ; la fonction choisit ce qui est dû
-- (essentiels toutes les 3 h, le reste toutes les 6 h, un test en panne toutes les 15 min).
do $$
begin
  perform cron.alter_job(jobid, schedule := '7,22,37,52 * * * *') from cron.job where jobname = 'macinetheque-sante';
exception when others then raise notice 'Tâche planifiée non modifiée : %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
