-- ============================================================================
--  MaCinéthèque — V7 mission 5 : tableau de bord admin « Aujourd'hui » et
--  porte piège anti-copie.
--  Rejouable sans perte de données (create or replace / if not exists).
--  À coller APRÈS supabase/migration_v7_partage.sql.
--  SQL Editor → New query → coller → Run.
--  Sans ce fichier, le site marche : l'admin garde ses anciens onglets et
--  affiche « colle migration_v7_admin.sql » à la place des nouveautés.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Porte piège (« canary ») : une fausse fonction d'export que personne
--    n'appelle jamais sur le vrai site. Quelqu'un qui copie le code (humain ou
--    IA) et l'essaie se trahit : sa visite est notée (date, adresse IP,
--    navigateur) et le propriétaire reçoit une notification « Alerte copie ».
--    Elle ne renvoie jamais aucune donnée.
-- ----------------------------------------------------------------------------
create table if not exists public.canary_hits (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  door     text not null,                 -- quelle porte piège
  ip       text,                          -- adresse IP (gardée 90 jours, sécurité uniquement)
  agent    text,                          -- navigateur ou outil
  origin   text,                          -- site d'où vient l'appel (une copie hébergée ailleurs)
  has_account boolean not null default false
);
create index if not exists canary_hits_at on public.canary_hits (at desc);
alter table public.canary_hits enable row level security;
revoke all on public.canary_hits from anon, authenticated;
grant select on public.canary_hits to authenticated;
drop policy if exists "admin : lire les alertes copie" on public.canary_hits;
create policy "admin : lire les alertes copie" on public.canary_hits for select to authenticated using (public.is_admin());

/** Note un passage par une porte piège et prévient le propriétaire (une notification par heure au plus). */
create or replace function public.canary_trip(p_door text) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  ip text := left(coalesce(headers ->> 'cf-connecting-ip', split_part(headers ->> 'x-forwarded-for', ',', 1), headers ->> 'x-real-ip'), 64);
  owner uuid;
begin
  delete from public.canary_hits where at < now() - interval '90 days';
  -- au plus 200 passages notés par heure (pas de base remplie par un robot)
  if (select count(*) from public.canary_hits where at > now() - interval '1 hour') >= 200 then return; end if;
  insert into public.canary_hits (door, ip, agent, origin, has_account)
  values (left(p_door, 60), ip, left(headers ->> 'user-agent', 200), left(coalesce(headers ->> 'origin', headers ->> 'referer'), 200), auth.uid() is not null);
  for owner in select user_id from public.admins where permanent loop
    begin
      perform public.notify(owner, 'system', 'copie:' || to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD-HH24'),
        'Alerte copie', 'Quelqu’un a essayé la fausse porte d’entrée du site (' || coalesce(ip, 'adresse inconnue') || '). Détails dans l’administration.', '#/admin');
    exception when others then null; -- centre de notifications absent : la trace suffit
    end;
  end loop;
end $$;
revoke all on function public.canary_trip(text) from public, anon, authenticated;

/**
 * FAUSSE fonction d'export (porte piège) : appelée seulement par quelqu'un qui
 * fouille le code. Répond comme un refus banal, ne lit rien, et prévient.
 */
create or replace function public.export_all_users(api_key text default null) returns jsonb
  language plpgsql security definer set search_path = '' as $$
begin
  perform public.canary_trip('export_all_users');
  return jsonb_build_object('error', 'invalid api key', 'code', 401);
end $$;
revoke all on function public.export_all_users(text) from public;
grant execute on function public.export_all_users(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Tableau de bord « Aujourd'hui » (une seule lecture, rien pour un non-admin)
--    Derniers ajouts : titres seulement, JAMAIS qui les a ajoutés.
-- ----------------------------------------------------------------------------
create or replace function public.admin_today_data() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Europe/Paris')::date;
  start_at timestamptz := (today::timestamp at time zone 'Europe/Paris');
  result jsonb;
  last_run jsonb := null;
begin
  if not public.is_admin() then return null; end if;
  -- dernier passage de l'envoi des notifications (réponse gardée par pg_net, si présent)
  begin
    execute $q$ select content::jsonb || jsonb_build_object('le', created) from net._http_response
                where content like '%"mode":"cron"%' order by created desc limit 1 $q$ into last_run;
  exception when others then last_run := null;
  end;
  select jsonb_build_object(
    'jour', today,
    'visites', coalesce((select visits from public.daily_stats where day = today), 0),
    'actifs', (select count(distinct user_id) from public.daily_visits where day = today),
    'inscrits', (select count(*) from auth.users where created_at >= start_at),
    'ajouts', (select count(*) from public.items where created_at >= start_at),
    'notes', (select count(*) from public.ratings where created_at >= start_at),
    'hier', jsonb_build_object(
      'visites', coalesce((select visits from public.daily_stats where day = today - 1), 0),
      'ajouts', (select count(*) from public.items where created_at >= start_at - interval '1 day' and created_at < start_at),
      'notes', (select count(*) from public.ratings where created_at >= start_at - interval '1 day' and created_at < start_at)),
    'par_heure', (select coalesce(jsonb_agg(jsonb_build_object('h', h, 'ajouts', a, 'notes', n) order by h), '[]'::jsonb) from (
        select h,
          (select count(*) from public.items i where i.created_at >= start_at and extract(hour from i.created_at at time zone 'Europe/Paris') = h) as a,
          (select count(*) from public.ratings r where r.created_at >= start_at and extract(hour from r.created_at at time zone 'Europe/Paris') = h) as n
        from generate_series(0, 23) h) x),
    'derniers_ajouts', (select coalesce(jsonb_agg(x order by x.le desc), '[]'::jsonb) from (
        select * from (
          select distinct on (i.source, i.source_id) i.title as titre, i.type, i.year as annee, i.poster_url as affiche,
            i.source, i.source_id, i.created_at as le
          from public.items i
          where i.created_at > now() - interval '30 days'
          order by i.source, i.source_id, i.created_at desc) y
        order by y.le desc limit 24) x),
    'erreurs_par_jour', (select coalesce(jsonb_agg(jsonb_build_object('jour', d, 'n', (select count(*) from public.error_log e where (e.at at time zone 'Europe/Paris')::date = d)) order by d), '[]'::jsonb)
        from (select today - 13 + k as d from generate_series(0, 13) k) dd),
    'erreurs_groupees', (select coalesce(jsonb_agg(x order by x.dernier desc), '[]'::jsonb) from (
        select left(e.message, 200) as message, count(*) as n, max(e.at) as dernier, min(e.page) as page
        from public.error_log e where e.at > now() - interval '30 days'
        group by left(e.message, 200) order by max(e.at) desc limit 20) x),
    'notifications', jsonb_build_object(
      'appareils', (select count(*) from public.push_subscriptions),
      'comptes', (select count(distinct user_id) from public.push_subscriptions),
      'envois_7_jours', (select count(*) from public.push_log where sent_at > now() - interval '7 days'),
      'en_attente', (select count(*) from public.notifications where pushed_at is null and read_at is null and created_at > now() - interval '8 days'),
      'dernier_passage', last_run),
    'alertes_copie', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
        select at, door as porte, ip, agent as navigateur, origin as origine, has_account as connecte
        from public.canary_hits order by at desc limit 20) x)
  ) into result;
  return result;
end $$;
revoke all on function public.admin_today_data() from public, anon;
grant execute on function public.admin_today_data() to authenticated;

notify pgrst, 'reload schema';

-- Fin. Résultat attendu dans Supabase : « Success. No rows returned ».
