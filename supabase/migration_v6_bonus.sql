-- ============================================================================
--  MaCinéthèque · V6, idées bonus : « À mi-chemin entre deux amis » (soirée à deux)
--  À coller une fois dans Supabase (SQL Editor) ; rejouable, sans aucune perte de données.
--  (À coller APRÈS migration_v6_vitesse.sql et migration_v6_tmdb.sql.)
--
--  duo_match(ami, œuvres) : pour chaque œuvre proposée par MON navigateur (au plus 80), un niveau
--  d'accord (0 à 100) avec les goûts de cet ami, calculé ici, dans la base. Ce que le site reçoit :
--  un nombre par œuvre, JAMAIS les notes de l'ami, ni ses titres, ni ses genres préférés.
--    - seulement entre amis (amitié acceptée), ni bloqués ni bannis ;
--    - les goûts de l'ami : ses notes d'œuvres entières, comparées à SA moyenne, par genre et par
--      réalisateur (lissées : une seule œuvre ne fait pas un goût) ;
--    - les œuvres que l'ami a déjà vues sont retirées SEULEMENT s'il me montre ses notes (réglage
--      « Mes notes » de sa confidentialité) : sinon on ne dit rien de ce qu'il a vu ;
--    - il faut que l'ami ait noté au moins 5 œuvres (sinon : erreur « pas_assez_de_notes ») ;
--    - au plus 60 appels par heure (limite anti-abus, comme les autres fonctions).
--  Le site marche sans ce fichier : la section « Soirée à deux » explique alors qu'il manque.
-- ============================================================================
create or replace function public.duo_match(p_friend uuid, p_works jsonb)
returns table (k text, match smallint)
  language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  sees_notes boolean;
  min_genre integer;
  min_dir integer;
  f_mean numeric;
  f_count integer;
begin
  if me is null then return; end if;
  if p_friend is null or p_friend = me then
    raise exception 'pas_ami' using errcode = 'P0001', hint = 'Choisis un de tes amis.';
  end if;
  if p_works is null or jsonb_typeof(p_works) <> 'array' or jsonb_array_length(p_works) > 80 then
    raise exception 'trop_d_oeuvres' using errcode = 'P0001', hint = 'Au plus 80 œuvres à la fois.';
  end if;
  if not public.rate_hit('duo_match', 60, interval '1 hour') then
    raise exception 'limite_atteinte' using errcode = 'P0001', hint = 'Limite atteinte (duo_match) : réessaie plus tard.';
  end if;
  if not public.are_friends(me, p_friend) or public.is_blocked(me, p_friend) or public.is_banned(p_friend) then
    raise exception 'pas_ami' using errcode = 'P0001', hint = 'Cette personne n’est pas (ou plus) ton amie.';
  end if;
  sees_notes := public.can_see(p_friend, me, 'notes');
  -- ami qui ne me montre PAS ses notes : seulement des tendances (un genre compte s'il a noté au moins 3 œuvres
  -- de ce genre, un réalisateur au moins 2), et un accord arrondi à 5 près : impossible de retrouver la note
  -- d'une œuvre précise en proposant des œuvres inventées (un seul genre, un seul réalisateur…)
  min_genre := case when sees_notes then 1 else 3 end;
  min_dir := case when sees_notes then 1 else 2 end;
  select avg(r.rating), count(*) into f_mean, f_count
  from public.ratings r
  where r.user_id = p_friend and r.season is null and r.episode is null and r.rating is not null;
  if coalesce(f_count, 0) < 5 then
    raise exception 'pas_assez_de_notes' using errcode = 'P0001', hint = 'Ton ami n’a pas encore noté assez d’œuvres.';
  end if;

  return query
  with notes as (   -- les notes d'œuvres entières de l'ami, par rapport à sa moyenne
    select i.genres, i.directors, r.rating - f_mean as w
    from public.ratings r join public.items i on i.id = r.item_id
    where r.user_id = p_friend and r.season is null and r.episode is null and r.rating is not null
  ), by_genre as (
    select g as genre, sum(n.w) / (count(*) + 2) as aff
    from notes n cross join lateral unnest(n.genres) g group by g having count(*) >= min_genre
  ), by_director as (
    select x ->> 'id' as did, sum(n.w) / (count(*) + 2) as aff
    from notes n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.directors) = 'array' then n.directors else '[]'::jsonb end) x
    group by 1 having count(*) >= min_dir
  ), seen as (   -- tout ce que l'ami a vu ou noté (utilisé seulement s'il me montre ses notes)
    select distinct i.source || ':' || i.source_id as k, coalesce(i.wikidata_id, case when i.source = 'wikidata' then i.source_id end) as qid
    from public.items i
    where sees_notes and i.user_id = p_friend and exists (select 1 from public.ratings r where r.item_id = i.id)
  ), works as (   -- ce que mon navigateur propose : { k: "source:id", q: "Q…", g: [genres], d: [réalisateurs] }
    select distinct on (left(w ->> 'k', 120)) left(w ->> 'k', 120) as k, nullif(left(coalesce(w ->> 'q', ''), 20), '') as q,
      array(select left(x, 60) from jsonb_array_elements_text(case when jsonb_typeof(w -> 'g') = 'array' then w -> 'g' else '[]'::jsonb end) x limit 6) as genres,
      array(select left(x, 40) from jsonb_array_elements_text(case when jsonb_typeof(w -> 'd') = 'array' then w -> 'd' else '[]'::jsonb end) x limit 4) as dirs
    from jsonb_array_elements(p_works) w
    where jsonb_typeof(w) = 'object' and coalesce(w ->> 'k', '') <> ''
  )
  select s.k, (case when sees_notes then s.m else round(s.m / 5.0) * 5 end)::smallint
  from (
    select w.k,
      greatest(0, least(100, round(50
        + 30 * coalesce((select avg(coalesce(bg.aff, 0)) from unnest(w.genres) gg left join by_genre bg on bg.genre = gg), 0)
        + 20 * coalesce((select max(bd.aff) from by_director bd where bd.did = any (w.dirs)), 0)))) as m
    from works w
    where not exists (select 1 from seen s where s.k = w.k or (w.q is not null and s.qid = w.q))
  ) s;
end $$;
revoke all on function public.duo_match(uuid, jsonb) from public, anon;
grant execute on function public.duo_match(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
