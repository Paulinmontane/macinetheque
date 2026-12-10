-- ============================================================================
--  MaCinéthèque — V6, mission 3 : TMDB (thèmes des œuvres, note du public)
--  À coller dans Supabase (SQL Editor) APRÈS migration_v6_vitesse.sql.
--  Rejouable sans risque, ne supprime ni ne modifie aucune donnée existante.
--
--  Nouvelle table `item_tmdb` : UNE ligne par œuvre enregistrée, avec ce que TMDB
--  sait d'elle (identifiant TMDB, mots-clés = « thèmes », note et nombre de votes du public).
--  Pourquoi une table à part plutôt que des colonnes dans `items` ? Le site charge
--  toutes les lignes de `items` à chaque ouverture : quelques centaines de mots-clés
--  en plus alourdiraient ce chargement. `item_tmdb` n'est lue que par « Pour toi ».
--  Chacun ne voit et ne modifie que SES lignes (RLS) ; aucune table partagée de plus.
-- ============================================================================

create table if not exists public.item_tmdb (
  item_id        bigint      primary key references public.items (id) on delete cascade,
  user_id        uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  tmdb_id        integer,                                -- null = TMDB ne connaît pas cette œuvre (on n'insiste pas)
  keywords       text[]      not null default '{}',      -- thèmes en anglais (« time travel »…), 40 au plus
  rating_public  numeric(3,1),                           -- note moyenne du public TMDB (sur 10)
  votes_public   integer,                                -- nombre de votes derrière cette note
  checked_at     timestamptz not null default now(),     -- dernière vérification chez TMDB
  constraint item_tmdb_keywords_ok check (cardinality(keywords) <= 40 and pg_column_size(keywords) <= 3000),
  constraint item_tmdb_rating_ok check (rating_public is null or rating_public between 0 and 10),
  constraint item_tmdb_votes_ok check (votes_public is null or votes_public >= 0)
);

comment on table public.item_tmdb is
  'Thèmes (mots-clés) et note publique TMDB de chaque œuvre enregistrée : sert aux suggestions « Pour toi ».';

create index if not exists item_tmdb_user_idx on public.item_tmdb (user_id);

revoke all on public.item_tmdb from anon;
revoke all on public.item_tmdb from authenticated;
grant select, insert, update, delete on public.item_tmdb to authenticated;

alter table public.item_tmdb enable row level security;

drop policy if exists "tmdb : lire les siennes"      on public.item_tmdb;
drop policy if exists "tmdb : ajouter les siennes"   on public.item_tmdb;
drop policy if exists "tmdb : modifier les siennes"  on public.item_tmdb;
drop policy if exists "tmdb : supprimer les siennes" on public.item_tmdb;

create policy "tmdb : lire les siennes" on public.item_tmdb
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- ajouter / modifier : seulement pour SES propres œuvres
create policy "tmdb : ajouter les siennes" on public.item_tmdb
  for insert to authenticated
  with check ((select auth.uid()) = user_id
    and exists (select 1 from public.items i where i.id = item_id and i.user_id = (select auth.uid())));

create policy "tmdb : modifier les siennes" on public.item_tmdb
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
    and exists (select 1 from public.items i where i.id = item_id and i.user_id = (select auth.uid())));

create policy "tmdb : supprimer les siennes" on public.item_tmdb
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- limite anti-abus (comme les autres tables de l'utilisateur, voir migration_v5_securite.sql)
drop trigger if exists quota_lignes on public.item_tmdb;
create trigger quota_lignes after insert on public.item_tmdb
  referencing new table as new_rows for each statement execute function public.enforce_quota('user_id', '20000', '', 'created_at');

notify pgrst, 'reload schema';
