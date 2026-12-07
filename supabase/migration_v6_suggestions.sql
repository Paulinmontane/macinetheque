-- ============================================================================
--  MaCinéthèque — V6, mission 1 : suggestions plus justes et « Mes amis ont aimé »
--  À coller dans Supabase (SQL Editor) APRÈS migration_v5_securite2.sql.
--  Rejouable sans risque, ne supprime aucune donnée.
--
--  1. dismissed_suggestions : un « type » de refus
--       skip  = « Pas intéressé » (léger)         genre = « Pas mon genre » (signal négatif sur ses genres)
--       more  = « Plus comme ça » (signal positif) seen  = « Vu, je ne note pas » (aucun effet sur mes goûts)
--     Les refus existants deviennent « skip ». Les règles RLS ne changent pas :
--     chacun ne lit, n'ajoute et ne supprime que SES lignes (supprimer = annuler un refus).
--  2. friends_loved() v2 : compatibilité lissée par le nombre d'œuvres en commun
--     (un seul film en commun ne donne plus 100 %), avis négatifs d'amis compatibles
--     (« n'a pas aimé »), amis bloqués ou bannis ignorés, quota de 120 appels par heure.
--  Aucune nouvelle table : les tables partagées restent translations_cache, people, item_cast.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Type de refus
-- ----------------------------------------------------------------------------
alter table public.dismissed_suggestions add column if not exists kind text not null default 'skip';
alter table public.dismissed_suggestions drop constraint if exists dismissed_kind_ok;
alter table public.dismissed_suggestions add constraint dismissed_kind_ok check (kind in ('skip', 'genre', 'more', 'seen'));

-- ----------------------------------------------------------------------------
-- 2. « Mes amis ont aimé » (friends_loved v2)
-- ----------------------------------------------------------------------------
--   Œuvres notées 4 ou 5★ par mes amis (qui partagent leurs notes avec moi) que je n'ai pas vues.
--   Compatibilité = 100 − 25 × écart moyen de nos notes sur les œuvres en commun, LISSÉE :
--       (n × compatibilité observée + 5 × 60) / (n + 5)      n = nombre d'œuvres en commun
--   (0 œuvre en commun → 60 % ; 1 seule → près de 60 % ; plus on a de films en commun, plus on se fie à l'écart observé).
--   « cons » : notes de 1 ou 2★ d'un ami compatible (au moins 50 %) : « Romain n'a pas aimé ».
--   Même œuvre reconnue par source + numéro, ou par identifiant Wikidata (film iTunes / Wikidata).
drop function if exists public.friends_loved();
create or replace function public.friends_loved()
returns table (source text, source_id text, type text, title text, year integer, poster_url text, genres text[], fans jsonb, cons jsonb, score numeric)
  language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  if not public.rate_hit('friends_loved', 120, interval '1 hour') then
    raise exception 'limite_atteinte' using errcode = 'P0001', hint = 'Limite atteinte (friends_loved) : réessaie plus tard.';
  end if;
  return query
  with friends as (
    select case when f.requester = auth.uid() then f.addressee else f.requester end as id
    from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
  ), sharing as (   -- amis qui partagent leurs notes avec moi (hors amis bloqués ou bannis)
    select fr.id from friends fr
    where public.can_see(fr.id, auth.uid(), 'notes') and not public.is_blocked(auth.uid(), fr.id) and not public.is_banned(fr.id)
  ), work_notes as (   -- notes d'œuvres entières (moi + amis qui partagent)
    select r.user_id, i.source, i.source_id,
      coalesce(i.wikidata_id, case when i.source = 'wikidata' then i.source_id end) as qid,
      r.rating, i.type, i.title, i.year, i.poster_url, i.genres
    from public.ratings r join public.items i on i.id = r.item_id
    where r.season is null and r.episode is null and r.rating is not null
      and (r.user_id = auth.uid() or r.user_id in (select id from sharing))
  ), mine as (
    select * from work_notes where user_id = auth.uid()
  ), common as (   -- pour chaque ami : combien d'œuvres en commun, et l'écart moyen de nos notes
    select s.id, count(m.rating) as n, avg(abs(f.rating - m.rating)) as gap
    from sharing s
    left join (work_notes f join mine m on (m.source = f.source and m.source_id = f.source_id) or (m.qid is not null and m.qid = f.qid))
      on f.user_id = s.id
    group by s.id
  ), compat as (
    select c.id, greatest(0, least(100, round((c.n * (100 - 25 * coalesce(c.gap, 0)) + 5 * 60) / (c.n + 5.0))))::numeric as pct
    from common c
  ), seen as (   -- tout ce que j'ai déjà vu ou noté
    select distinct i.source, i.source_id, coalesce(i.wikidata_id, case when i.source = 'wikidata' then i.source_id end) as qid
    from public.items i join public.ratings r on r.item_id = i.id where i.user_id = auth.uid()
  )
  select w.source, w.source_id, min(w.type), min(w.title), min(w.year), min(w.poster_url), min(w.genres),
    coalesce(jsonb_agg(jsonb_build_object('pseudo', p.pseudo, 'user_id', w.user_id, 'rating', w.rating, 'compat', c.pct) order by w.rating desc, c.pct desc)
      filter (where w.rating >= 4), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('pseudo', p.pseudo, 'user_id', w.user_id, 'rating', w.rating, 'compat', c.pct) order by c.pct desc)
      filter (where w.rating <= 2 and c.pct >= 50), '[]'::jsonb),
    round(sum(case when w.rating >= 4 then (w.rating - 3) * c.pct / 100.0
                   when w.rating <= 2 and c.pct >= 50 then (w.rating - 3) * c.pct / 200.0
                   else 0 end), 2)
  from work_notes w
  join compat c on c.id = w.user_id
  left join public.profiles p on p.user_id = w.user_id
  where w.user_id <> auth.uid()
    and not exists (select 1 from seen s where (s.source = w.source and s.source_id = w.source_id) or (s.qid is not null and s.qid = w.qid))
  group by w.source, w.source_id
  having count(*) filter (where w.rating >= 4) > 0
  order by 10 desc, count(*) desc
  limit 40;
end $$;
revoke all on function public.friends_loved() from public, anon;
grant execute on function public.friends_loved() to authenticated;

notify pgrst, 'reload schema';
