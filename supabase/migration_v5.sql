-- ============================================================================
--  MaCinéthèque — MIGRATION V5 (mission 1 : fondations)
-- ============================================================================
--  À coller dans Supabase : « SQL Editor » → « + » → « Create a new snippet »
--  → coller → « Run ». Résultat attendu : « Success. No rows returned ».
--
--  ✅ Ne supprime et ne modifie AUCUNE note : ajoute seulement des colonnes
--     et des fonctions. Peut être relancé sans danger.
--  ⚠️ Suppose que les migrations V2, V3 et V4 ont déjà été appliquées.
--
--  Contenu :
--   1. Séries : numérotation choisie (origine ou Netflix…), épisodes ajoutés
--      à la main, identifiant MyAnimeList ; nouvelle source « jikan » (animes)
--   2. Changement de numérotation d'une série, d'un seul bloc
--   3. Empreinte des données (actualisation automatique en une petite requête)
--   4. Temps réel : demandes d'amis
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Séries : numérotation, épisodes ajoutés à la main, animes
-- ----------------------------------------------------------------------------
--   numbering       : 'original' (diffusion d'origine) ou 'alt:<n>' (liste
--                     alternative TVMaze, ex. l'ordre Netflix) ; vide = choix
--                     automatique tant que rien n'est noté
--   custom_episodes : [{ "season": 2, "number": 3, "title": "…", "runtime": 45 }]
--                     épisodes que la source ne connaît pas (500 au plus)
--   mal_id          : identifiant MyAnimeList (Jikan) d'un anime
alter table public.items add column if not exists numbering text;
alter table public.items add column if not exists custom_episodes jsonb;
alter table public.items add column if not exists mal_id integer;

alter table public.items drop constraint if exists items_numbering_check;
alter table public.items add constraint items_numbering_check
  check (numbering is null or numbering ~ '^(original|alt:[0-9]{1,9})$');
alter table public.items drop constraint if exists items_custom_episodes_check;
alter table public.items add constraint items_custom_episodes_check
  check (custom_episodes is null or (jsonb_typeof(custom_episodes) = 'array' and jsonb_array_length(custom_episodes) <= 500
         and pg_column_size(custom_episodes) <= 100000));
alter table public.items drop constraint if exists items_mal_id_check;
alter table public.items add constraint items_mal_id_check check (mal_id is null or mal_id > 0);

-- nouvelle source possible : « jikan » (animes trouvés seulement sur MyAnimeList)
alter table public.items drop constraint if exists items_source_check;
alter table public.items add constraint items_source_check
  check (source in ('tvmaze', 'itunes', 'wikidata', 'jikan'));


-- ----------------------------------------------------------------------------
-- 2. Changement de numérotation d'une série
-- ----------------------------------------------------------------------------
--   Remplace d'un seul bloc les notes de saisons et d'épisodes d'UNE série de
--   l'utilisateur connecté par leur conversion (calculée par le site), et
--   retient la numérotation choisie. Soit tout est fait, soit rien ne change.
--   La note de la série elle-même (saison vide) n'est jamais touchée.
--   « security invoker » : les règles RLS s'appliquent comme pour le site.
create or replace function public.set_series_numbering(p_item bigint, p_numbering text, p_meta jsonb, p_rows jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Non connecté'; end if;
  if p_numbering !~ '^(original|alt:[0-9]{1,9})$' then raise exception 'Numérotation invalide'; end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 10000 then
    raise exception 'Trop de lignes';
  end if;
  if not exists (select 1 from public.items where id = p_item and user_id = (select auth.uid()) and type = 'serie') then
    raise exception 'Série introuvable';
  end if;

  delete from public.ratings
   where item_id = p_item and user_id = (select auth.uid()) and season is not null;

  insert into public.ratings (user_id, item_id, season, episode, rating, comment, watched_on, runtime)
  select (select auth.uid()), p_item, r.season, r.episode, r.rating, r.comment, r.watched_on, r.runtime
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
         as r(season integer, episode integer, rating smallint, comment text, watched_on date, runtime integer)
   where r.season is not null;

  update public.items
     set numbering = p_numbering, seasons_meta = p_meta, meta_at = now()
   where id = p_item and user_id = (select auth.uid());
end $$;
revoke all on function public.set_series_numbering(bigint, text, jsonb, jsonb) from public, anon;
grant execute on function public.set_series_numbering(bigint, text, jsonb, jsonb) to authenticated;


-- ----------------------------------------------------------------------------
-- 3. Empreinte des données de l'utilisateur
-- ----------------------------------------------------------------------------
--   Quand on revient sur le site, il demande cette empreinte (quelques
--   octets) : si elle n'a pas changé, rien n'est rechargé. Elle ne lit que
--   les lignes de l'utilisateur connecté.
create or replace function public.my_data_version()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'items',    (select jsonb_build_array(count(*), max(updated_at)) from public.items    where user_id = (select auth.uid())),
    'ratings',  (select jsonb_build_array(count(*), max(updated_at), coalesce(sum(id), 0)) from public.ratings where user_id = (select auth.uid())),
    'watchlist',(select jsonb_build_array(count(*), max(added_at), coalesce(sum(item_id), 0)) from public.watchlist where user_id = (select auth.uid())));
$$;
revoke all on function public.my_data_version() from public, anon;
grant execute on function public.my_data_version() to authenticated;


-- ----------------------------------------------------------------------------
-- 4. Temps réel : demandes d'amis
-- ----------------------------------------------------------------------------
--   Les demandes d'amis arrivent sans recharger la page (Supabase Realtime).
--   Les règles RLS de la table s'appliquent : chacun ne reçoit que les
--   demandes qui le concernent.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships') then
    alter publication supabase_realtime add table public.friendships;
  end if;
end $$;

-- Prévient l'API de Supabase que la structure a changé (prise en compte immédiate).
notify pgrst, 'reload schema';


-- Fin du script. Résultat attendu dans Supabase : « Success. No rows returned ».
