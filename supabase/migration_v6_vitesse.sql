-- ============================================================================
--  MaCinéthèque · V6, mission 2 (vitesse) : « Mes amis ont aimé » beaucoup plus rapide + 6 index
--  À coller une fois dans Supabase (SQL Editor) ; rejouable, sans aucune perte de données.
--
--  Pourquoi : avec 1 500 œuvres notées et 12 amis qui partagent leurs notes (test de charge),
--  friends_loved() prenait 6 à 9 secondes. Cause : la comparaison « même œuvre » (source + numéro
--  OU identifiant Wikidata) était écrite avec un OU dans la jointure, ce qui oblige PostgreSQL à
--  comparer chaque note d'ami à chacune des miennes (4 millions de comparaisons). Même chose pour
--  « œuvres que j'ai déjà vues ». Ici : deux jointures simples (une par critère) dont on regroupe
--  les paires, et deux « n'existe pas » séparés. Résultat identique, calculé en quelques millisecondes.
--  (Mêmes colonnes, mêmes règles, même plafond de 120 appels par heure : rien ne change pour l'utilisateur.)
-- ============================================================================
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
    select r.id as rid, r.user_id, i.source, i.source_id,
      coalesce(i.wikidata_id, case when i.source = 'wikidata' then i.source_id end) as qid,
      r.rating, i.type, i.title, i.year, i.poster_url, i.genres
    from public.ratings r join public.items i on i.id = r.item_id
    where r.season is null and r.episode is null and r.rating is not null
      and (r.user_id = auth.uid() or r.user_id in (select id from sharing))
  ), mine as (
    select * from work_notes where user_id = auth.uid()
  ), theirs as (
    select * from work_notes where user_id <> auth.uid()
  ), pairs as (   -- chaque paire (note d'un ami, ma note de la même œuvre), comptée une seule fois
    select t.user_id as friend, t.rid as theirs_id, m.rid as mine_id, abs(t.rating - m.rating) as gap
    from theirs t join mine m on m.source = t.source and m.source_id = t.source_id
    union
    select t.user_id, t.rid, m.rid, abs(t.rating - m.rating)
    from theirs t join mine m on m.qid is not null and m.qid = t.qid
  ), common as (   -- pour chaque ami : combien d'œuvres en commun, et l'écart moyen de nos notes
    select s.id, count(p.gap) as n, avg(p.gap) as gap
    from sharing s left join pairs p on p.friend = s.id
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
  from theirs w
  join compat c on c.id = w.user_id
  left join public.profiles p on p.user_id = w.user_id
  where not exists (select 1 from seen s where s.source = w.source and s.source_id = w.source_id)
    and not exists (select 1 from seen s where s.qid = w.qid)   -- (qid vide : jamais égal, donc jamais « vu » par ce critère)
  group by w.source, w.source_id
  having count(*) filter (where w.rating >= 4) > 0
  order by 10 desc, count(*) desc
  limit 40;
end $$;
revoke all on function public.friends_loved() from public, anon;
grant execute on function public.friends_loved() to authenticated;

-- Index sur la 2e colonne des clés primaires « en paire » (conseils de performance Supabase, « unindexed foreign keys ») :
-- chercher « toutes les amitiés / blocages / partages où JE suis le destinataire » ne parcourt plus toute la table
-- (invisible avec quelques comptes, utile quand il y en aura des milliers ; supprimer un compte est aussi plus rapide).
create index if not exists friendships_addressee_idx on public.friendships (addressee);
create index if not exists friend_shares_friend_idx on public.friend_shares (friend);
create index if not exists follows_followee_idx on public.follows (followee);
create index if not exists blocks_blocked_idx on public.blocks (blocked);
create index if not exists list_members_user_idx on public.list_members (user_id);
create index if not exists challenge_members_user_idx on public.challenge_members (user_id);

notify pgrst, 'reload schema';
