-- ============================================================================
--  MaCinéthèque — planification des Edge Functions (à faire APRÈS les avoir
--  déployées, voir README « Passer à la version 4 »).
-- ============================================================================
--  Remplace avant de coller :
--    TON-PROJET   → l'identifiant de ton projet (dans l'adresse https://TON-PROJET.supabase.co)
--  Puis : SQL Editor → Create a new snippet → coller → Run.
-- ============================================================================

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('macinetheque-sante', 'macinetheque-notifications');

  -- vérifications de santé : toutes les 6 heures
  perform cron.schedule('macinetheque-sante', '7 */6 * * *', $job$
    select net.http_post(
      url := 'https://TON-PROJET.supabase.co/functions/v1/health-check',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'CRON_SECRET')),
      body := '{"source":"cron"}'::jsonb)
  $job$);

  -- notifications : toutes les 15 minutes (recherche des nouveautés une fois par jour vers 7 h,
  -- puis envois selon les réglages de chacun : heures calmes, résumé, 3 par jour au plus)
  perform cron.schedule('macinetheque-notifications', '2,17,32,47 * * * *', $job$
    select net.http_post(
      url := 'https://TON-PROJET.supabase.co/functions/v1/send-notifications',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'CRON_SECRET')),
      body := '{"source":"cron"}'::jsonb)
  $job$);
end $$;

-- Vérifier : select jobname, schedule from cron.job;
