-- ============================================================================
--  MaCinéthèque — planification des Edge Functions (à faire APRÈS les avoir
--  déployées, voir README « Passer à la version 4 »).
-- ============================================================================
--  Remplace avant de coller :
--    TON-PROJET   → l'identifiant de ton projet (dans l'adresse https://TON-PROJET.supabase.co)
--    TON-SECRET   → le mot de passe inventé et enregistré comme secret CRON_SECRET des fonctions
--  Puis : SQL Editor → Create a new snippet → coller → Run.
-- ============================================================================

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('macinetheque-sante', 'macinetheque-notifications');

  -- vérifications de santé : toutes les 6 heures
  perform cron.schedule('macinetheque-sante', '7 */6 * * *', $job$
    select net.http_post(
      url := 'https://TON-PROJET.supabase.co/functions/v1/health-check',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'TON-SECRET'),
      body := '{"source":"cron"}'::jsonb)
  $job$);

  -- notifications push : chaque heure (chacun les reçoit à l'heure choisie dans Réglages)
  perform cron.schedule('macinetheque-notifications', '2 * * * *', $job$
    select net.http_post(
      url := 'https://TON-PROJET.supabase.co/functions/v1/send-notifications',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'TON-SECRET'),
      body := '{"source":"cron"}'::jsonb)
  $job$);
end $$;

-- Vérifier : select jobname, schedule from cron.job;
