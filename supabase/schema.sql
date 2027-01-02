-- ============================================================================
--  MaCinéthèque — schéma Supabase complet (tables + sécurité RLS)
-- ============================================================================
--  À coller tel quel dans Supabase : menu « SQL Editor » → « New query » →
--  coller → bouton « Run ». Le script peut être relancé sans danger : il ne
--  supprime jamais de données.
--
--  Principe de sécurité : la « Row Level Security » (RLS) est activée sur
--  TOUTES les tables. Chaque ligne porte l'identifiant de son propriétaire
--  (user_id) et les règles n'autorisent un utilisateur connecté à lire ou
--  modifier que les lignes dont il est le propriétaire.
--  Seule exception : translations_cache, un simple cache de traductions
--  partagé (aucune donnée personnelle), en lecture + ajout uniquement.
--
--  Ce fichier contient le schéma COMPLET (versions 2, 3, 4 et 5 comprises). Si ta
--  base a été créée avec une version précédente du site, colle plutôt
--  supabase/migration_v2.sql, puis migration_v3.sql, puis migration_v4.sql, puis
--  migration_v5.sql (le résultat est le même).
--  Exceptions au « chacun ses données » : translations_cache, people et
--  item_cast sont partagées (aucune donnée personnelle), en lecture + ajout.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Table « items » : les films et séries enregistrés par un utilisateur
-- ----------------------------------------------------------------------------
create table if not exists public.items (
  id               bigint generated always as identity primary key,
  user_id          uuid        not null default auth.uid()
                               references auth.users (id) on delete cascade,
  source           text        not null check (source in ('tvmaze', 'itunes', 'wikidata')),
  source_id        text        not null,                 -- identifiant chez la source
  type             text        not null check (type in ('film', 'serie')),
  title            text        not null,
  year             integer,
  countries        text[]      not null default '{}',    -- pays de production
  genres           text[]      not null default '{}',
  poster_url       text,                                 -- affiche (grande taille)
  summary_fr       text,                                 -- résumé en français
  summary_original text,                                 -- résumé d'origine (souvent en anglais)
  runtime          integer,                              -- durée en minutes (film, ou épisode moyen)
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint items_unique_per_user unique (user_id, source, source_id)
);

comment on table public.items is
  'Films et séries enregistrés par chaque utilisateur (une copie par utilisateur).';


-- ----------------------------------------------------------------------------
-- 2. Table « ratings » : notes, commentaires et dates de visionnage
-- ----------------------------------------------------------------------------
--   season = NULL et episode = NULL  → le film, ou la série dans son ensemble
--   season = N    et episode = NULL  → la saison N
--   season = N    et episode = M     → l'épisode M de la saison N
--   rating peut être NULL : « vu mais pas encore noté ».
create table if not exists public.ratings (
  id          bigint generated always as identity primary key,
  user_id     uuid        not null default auth.uid()
                          references auth.users (id) on delete cascade,
  item_id     bigint      not null references public.items (id) on delete cascade,
  season      integer     check (season is null or season >= 0),
  episode     integer     check (episode is null or episode >= 0),
  rating      smallint    check (rating is null or rating between 1 and 5),
  comment     text        check (comment is null or char_length(comment) <= 5000),
  watched_on  date,                                      -- date de visionnage
  runtime     integer,                                   -- durée de l'épisode en minutes (pour les stats)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- un épisode appartient forcément à une saison
  constraint ratings_episode_needs_season check (episode is null or season is not null),
  -- une seule ligne par (utilisateur, œuvre, saison, épisode), NULL compris
  constraint ratings_unique_target unique nulls not distinct (user_id, item_id, season, episode)
);

comment on table public.ratings is
  'Notes (1 à 5), commentaires et dates de visionnage : œuvre, saison ou épisode.';

create index if not exists ratings_item_idx on public.ratings (item_id);


-- ----------------------------------------------------------------------------
-- 3. Table « watchlist » : la liste « à voir »
-- ----------------------------------------------------------------------------
create table if not exists public.watchlist (
  user_id   uuid        not null default auth.uid()
                        references auth.users (id) on delete cascade,
  item_id   bigint      not null references public.items (id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (user_id, item_id)
);

comment on table public.watchlist is 'Œuvres que l''utilisateur veut voir plus tard.';

create index if not exists watchlist_item_idx on public.watchlist (item_id);


-- ----------------------------------------------------------------------------
-- 4. Table « translations_cache » : cache des traductions (partagé)
-- ----------------------------------------------------------------------------
--   hash = empreinte SHA-256 du texte original. Permet de ne jamais traduire
--   deux fois le même résumé. Ne contient aucune donnée personnelle.
create table if not exists public.translations_cache (
  hash        text        primary key check (char_length(hash) = 64),
  translated  text        not null check (char_length(translated) between 1 and 20000),
  created_at  timestamptz not null default now()
);

comment on table public.translations_cache is
  'Cache partagé : empreinte du texte original → traduction française.';


-- ----------------------------------------------------------------------------
-- 5. Mise à jour automatique de la colonne updated_at
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Cette fonction ne sert qu'aux déclencheurs ci-dessous : personne n'a besoin
-- de pouvoir l'appeler directement depuis l'API.
revoke execute on function public.set_updated_at() from public, anon, authenticated;

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

drop trigger if exists ratings_set_updated_at on public.ratings;
create trigger ratings_set_updated_at
  before update on public.ratings
  for each row execute function public.set_updated_at();


-- ----------------------------------------------------------------------------
-- 6. Droits d'accès : uniquement les utilisateurs connectés
-- ----------------------------------------------------------------------------
--   « anon » = visiteur non connecté → aucun droit.
--   « authenticated » = utilisateur connecté → droits filtrés ensuite par la RLS.
revoke all on public.items, public.ratings, public.watchlist, public.translations_cache
  from anon;
revoke all on public.items, public.ratings, public.watchlist, public.translations_cache
  from authenticated;

grant select, insert, update, delete on public.items     to authenticated;
grant select, insert, update, delete on public.ratings   to authenticated;
grant select, insert, delete         on public.watchlist to authenticated;
grant select, insert                 on public.translations_cache to authenticated;


-- ----------------------------------------------------------------------------
-- 7. Row Level Security : chacun ne voit et ne modifie QUE ses données
-- ----------------------------------------------------------------------------
alter table public.items              enable row level security;
alter table public.ratings            enable row level security;
alter table public.watchlist          enable row level security;
alter table public.translations_cache enable row level security;

-- ---- items ----
drop policy if exists "items : lire les siens"      on public.items;
drop policy if exists "items : ajouter les siens"   on public.items;
drop policy if exists "items : modifier les siens"  on public.items;
drop policy if exists "items : supprimer les siens" on public.items;

create policy "items : lire les siens" on public.items
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "items : ajouter les siens" on public.items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "items : modifier les siens" on public.items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "items : supprimer les siens" on public.items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---- ratings ----
drop policy if exists "ratings : lire les siennes"      on public.ratings;
drop policy if exists "ratings : ajouter les siennes"   on public.ratings;
drop policy if exists "ratings : modifier les siennes"  on public.ratings;
drop policy if exists "ratings : supprimer les siennes" on public.ratings;

create policy "ratings : lire les siennes" on public.ratings
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- On ne peut noter qu'une œuvre de SA propre liste d'items.
create policy "ratings : ajouter les siennes" on public.ratings
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

create policy "ratings : modifier les siennes" on public.ratings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

create policy "ratings : supprimer les siennes" on public.ratings
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---- watchlist ----
drop policy if exists "watchlist : lire la sienne"       on public.watchlist;
drop policy if exists "watchlist : ajouter à la sienne"  on public.watchlist;
drop policy if exists "watchlist : retirer de la sienne" on public.watchlist;

create policy "watchlist : lire la sienne" on public.watchlist
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "watchlist : ajouter à la sienne" on public.watchlist
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.items i
      where i.id = item_id and i.user_id = (select auth.uid())
    )
  );

create policy "watchlist : retirer de la sienne" on public.watchlist
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---- translations_cache (cache partagé : lecture + ajout, jamais de
--      modification ni de suppression) ----
drop policy if exists "cache : lecture pour les connectés" on public.translations_cache;
drop policy if exists "cache : ajout pour les connectés"   on public.translations_cache;

create policy "cache : lecture pour les connectés" on public.translations_cache
  for select to authenticated
  using (true);

create policy "cache : ajout pour les connectés" on public.translations_cache
  for insert to authenticated
  with check (true);


-- ============================================================================
--  COMPLÉMENTS DE LA VERSION 2 (suggestions « Pour toi », dates, etc.)
--  Identiques au fichier supabase/migration_v2.sql : si ta base date de la
--  première version, ce fichier-là suffit ; pour une installation neuve, tout
--  est déjà ici.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. items : informations utilisées par les suggestions
-- ----------------------------------------------------------------------------
alter table public.items add column if not exists wikidata_id text;                                -- ex. Q25188
alter table public.items add column if not exists directors   jsonb not null default '[]'::jsonb;  -- [{ "id": "Q25191", "name": "Christopher Nolan" }]
alter table public.items add column if not exists actors      jsonb not null default '[]'::jsonb;  -- acteurs principaux, même format
alter table public.items add column if not exists credits_at  timestamptz;                         -- date de la dernière recherche des infos ci-dessus

comment on column public.items.credits_at is
  'Vide = réalisateurs/acteurs pas encore recherchés (le site les complète tout seul).';


-- ----------------------------------------------------------------------------
-- 2. ratings : tout est facultatif, à chaque niveau
-- ----------------------------------------------------------------------------
--   Rappel du fonctionnement (inchangé) :
--     season vide,  episode vide  → la série (ou le film)
--     season = N,   episode vide  → la saison N
--     season = N,   episode = M   → l'épisode M de la saison N
--   Chaque ligne est indépendante : noter une saison ne crée, ne modifie et
--   n'efface aucune ligne d'épisode, et inversement.
--   Les trois lignes ci-dessous ne changent rien si c'est déjà le cas ; elles
--   garantissent que note, commentaire et date peuvent rester vides.
alter table public.ratings alter column rating     drop not null;
alter table public.ratings alter column comment    drop not null;
alter table public.ratings alter column watched_on drop not null;

-- Une date de visionnage ne peut pas être dans le futur (heure de Paris ;
-- un jour de marge pour les horloges mal réglées). Les lignes déjà
-- enregistrées ne sont pas touchées.
create or replace function public.check_watched_on()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.watched_on is not null
     and new.watched_on > (now() at time zone 'Europe/Paris')::date + 1 then
    raise exception 'La date de visionnage ne peut pas être dans le futur.'
      using errcode = '22008';
  end if;
  return new;
end;
$$;

revoke execute on function public.check_watched_on() from public, anon, authenticated;

drop trigger if exists ratings_check_watched_on on public.ratings;
create trigger ratings_check_watched_on
  before insert or update of watched_on on public.ratings
  for each row execute function public.check_watched_on();


-- ----------------------------------------------------------------------------
-- 3. dismissed_suggestions : les suggestions refusées (« pas intéressé »)
-- ----------------------------------------------------------------------------
create table if not exists public.dismissed_suggestions (
  user_id     uuid        not null default auth.uid()
                          references auth.users (id) on delete cascade,
  source      text        not null check (source in ('tvmaze', 'itunes', 'wikidata')),
  source_id   text        not null,
  type        text        not null check (type in ('film', 'serie')),
  title       text        not null,
  facets      jsonb       not null default '{}'::jsonb,  -- genres, réalisateurs… (léger signal négatif)
  created_at  timestamptz not null default now(),
  primary key (user_id, source, source_id)
);

comment on table public.dismissed_suggestions is
  'Suggestions que l''utilisateur a écartées : elles ne lui sont plus proposées.';


-- ----------------------------------------------------------------------------
-- 4. suggestions_cache : les suggestions calculées, gardées environ 24 h
-- ----------------------------------------------------------------------------
create table if not exists public.suggestions_cache (
  user_id       uuid        primary key default auth.uid()
                            references auth.users (id) on delete cascade,
  seeds_key     text        not null default '',  -- résumé des goûts ayant servi au calcul
  payload       jsonb       not null,             -- les œuvres candidates
  generated_at  timestamptz not null default now()
);

comment on table public.suggestions_cache is
  'Une ligne par utilisateur : ses suggestions du jour (ouverture rapide de la page « Pour toi »).';


-- ----------------------------------------------------------------------------
-- 5. Droits + Row Level Security : chacun ne voit que SES lignes
-- ----------------------------------------------------------------------------
revoke all on public.dismissed_suggestions, public.suggestions_cache from anon;
revoke all on public.dismissed_suggestions, public.suggestions_cache from authenticated;

grant select, insert, delete         on public.dismissed_suggestions to authenticated;
grant select, insert, update, delete on public.suggestions_cache     to authenticated;

alter table public.dismissed_suggestions enable row level security;
alter table public.suggestions_cache     enable row level security;

drop policy if exists "refus : lire les siens"      on public.dismissed_suggestions;
drop policy if exists "refus : ajouter les siens"   on public.dismissed_suggestions;
drop policy if exists "refus : supprimer les siens" on public.dismissed_suggestions;

create policy "refus : lire les siens" on public.dismissed_suggestions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "refus : ajouter les siens" on public.dismissed_suggestions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "refus : supprimer les siens" on public.dismissed_suggestions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "suggestions : lire les siennes"      on public.suggestions_cache;
drop policy if exists "suggestions : ajouter les siennes"   on public.suggestions_cache;
drop policy if exists "suggestions : modifier les siennes"  on public.suggestions_cache;
drop policy if exists "suggestions : supprimer les siennes" on public.suggestions_cache;

create policy "suggestions : lire les siennes" on public.suggestions_cache
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "suggestions : ajouter les siennes" on public.suggestions_cache
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "suggestions : modifier les siennes" on public.suggestions_cache
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "suggestions : supprimer les siennes" on public.suggestions_cache
  for delete to authenticated
  using ((select auth.uid()) = user_id);


-- ============================================================================
--  COMPLÉMENTS DE LA VERSION 3 (temps de visionnage, récaps, acteurs, thème)
--  Identiques au fichier supabase/migration_v3.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. items : durées détaillées
-- ----------------------------------------------------------------------------
--   seasons_meta (séries) : pour chaque saison, la liste des épisodes et leur
--   durée en minutes, ex. {"1": [[1, 58], [2, 48], [3, null]]}.
--   Sert à compter une saison « marquée vue » ou notée sans ses épisodes.
alter table public.items add column if not exists seasons_meta jsonb;
alter table public.items add column if not exists meta_at      timestamptz;  -- durées vérifiées le…
alter table public.items add column if not exists cast_at      timestamptz;  -- acteurs recherchés le…

comment on column public.items.seasons_meta is
  'Séries : {"saison": [[épisode, durée en minutes ou null], …]}. Vide = pas encore recherché.';


-- ----------------------------------------------------------------------------
-- 2. people + item_cast : acteurs principaux (données partagées)
-- ----------------------------------------------------------------------------
--   Une même œuvre a les mêmes acteurs pour tout le monde : on les stocke une
--   seule fois. Identifiants :
--     people.id      : « Q38111 » (Wikidata, acteurs de films)
--                      ou « tm14245 » (TVMaze, acteurs de séries)
--     item_cast.work : « wd:Q25188 » (film, identifiant Wikidata)
--                      ou « tm:169 » (série, identifiant TVMaze)
create table if not exists public.people (
  id          text        primary key check (id ~ '^(Q|tm)[0-9]+$'),
  name        text        not null check (char_length(name) between 1 and 300),
  photo_url   text        check (photo_url is null or photo_url ~ '^https://'),
  created_at  timestamptz not null default now()
);

create table if not exists public.item_cast (
  work        text        not null check (work ~ '^(wd:Q|tm:)[0-9]+$'),
  person_id   text        not null references public.people (id) on delete cascade,
  ord         smallint    not null default 0 check (ord between 0 and 99),  -- 0 = rôle le plus important
  created_at  timestamptz not null default now(),
  primary key (work, person_id)
);

create index if not exists item_cast_person_idx on public.item_cast (person_id);

comment on table public.people    is 'Acteurs (partagés entre tous les comptes).';
comment on table public.item_cast is 'Acteurs principaux de chaque film / série (partagés).';


-- ----------------------------------------------------------------------------
-- 3. recaps : récaps mensuels et annuels déjà calculés
-- ----------------------------------------------------------------------------
create table if not exists public.recaps (
  user_id       uuid        not null default auth.uid()
                            references auth.users (id) on delete cascade,
  kind          text        not null check (kind in ('month', 'year')),
  period        text        not null check (period ~ '^[0-9]{4}(-[0-9]{2})?$'),  -- « 2026-10 » ou « 2026 »
  data          jsonb       not null,
  signature     text        not null default '',  -- empreinte des notes utilisées (recalcul si elles changent)
  generated_at  timestamptz not null default now(),
  seen_at       timestamptz,                      -- vide = récap pas encore ouvert (bannière « prêt »)
  primary key (user_id, kind, period)
);

comment on table public.recaps is 'Récaps mensuels / annuels de chaque utilisateur.';


-- ----------------------------------------------------------------------------
-- 4. user_settings : réglages (thème de couleurs)
-- ----------------------------------------------------------------------------
create table if not exists public.user_settings (
  user_id     uuid        primary key default auth.uid()
                          references auth.users (id) on delete cascade,
  theme       jsonb       not null default '{}'::jsonb,  -- {"preset": "givre", "accent": "#9abae6", "mode": "dark"}
  updated_at  timestamptz not null default now()
);

comment on table public.user_settings is 'Réglages de chaque utilisateur (thème de couleurs).';

drop trigger if exists user_settings_set_updated_at on public.user_settings;
create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();


-- ----------------------------------------------------------------------------
-- 5. Droits + Row Level Security
-- ----------------------------------------------------------------------------
revoke all on public.people, public.item_cast, public.recaps, public.user_settings from anon;
revoke all on public.people, public.item_cast, public.recaps, public.user_settings from authenticated;

grant select, insert                 on public.people        to authenticated;
grant select, insert                 on public.item_cast     to authenticated;
grant select, insert, update, delete on public.recaps        to authenticated;
grant select, insert, update         on public.user_settings to authenticated;

alter table public.people        enable row level security;
alter table public.item_cast     enable row level security;
alter table public.recaps        enable row level security;
alter table public.user_settings enable row level security;

-- ---- people / item_cast : partagés — lecture et ajout pour les comptes
--      connectés ; aucune modification ni suppression possible.
drop policy if exists "acteurs : lecture pour les connectés" on public.people;
drop policy if exists "acteurs : ajout pour les connectés"   on public.people;
create policy "acteurs : lecture pour les connectés" on public.people
  for select to authenticated using (true);
create policy "acteurs : ajout pour les connectés" on public.people
  for insert to authenticated with check (true);

drop policy if exists "distribution : lecture pour les connectés" on public.item_cast;
drop policy if exists "distribution : ajout pour les connectés"   on public.item_cast;
create policy "distribution : lecture pour les connectés" on public.item_cast
  for select to authenticated using (true);
create policy "distribution : ajout pour les connectés" on public.item_cast
  for insert to authenticated with check (true);

-- ---- recaps : chacun ne voit et ne modifie que les siens
drop policy if exists "récaps : lire les siens"      on public.recaps;
drop policy if exists "récaps : ajouter les siens"   on public.recaps;
drop policy if exists "récaps : modifier les siens"  on public.recaps;
drop policy if exists "récaps : supprimer les siens" on public.recaps;
create policy "récaps : lire les siens" on public.recaps
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "récaps : ajouter les siens" on public.recaps
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "récaps : modifier les siens" on public.recaps
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "récaps : supprimer les siens" on public.recaps
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---- user_settings : chacun ne voit et ne modifie que les siens
drop policy if exists "réglages : lire les siens"     on public.user_settings;
drop policy if exists "réglages : ajouter les siens"  on public.user_settings;
drop policy if exists "réglages : modifier les siens" on public.user_settings;
create policy "réglages : lire les siens" on public.user_settings
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "réglages : ajouter les siens" on public.user_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "réglages : modifier les siens" on public.user_settings
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Prévient l'API de Supabase que la structure a changé (prise en compte immédiate).


-- ============================================================================
--  COMPLÉMENTS DE LA VERSION 4 (admin, activité, santé, amis, listes, badges,
--  sauvegardes, notifications). Identiques au fichier supabase/migration_v4.sql.
-- ============================================================================

create extension if not exists pg_cron;
create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;


-- ----------------------------------------------------------------------------
-- 1. Rôle admin
-- ----------------------------------------------------------------------------
--   Les administrateurs sont rangés dans la table « admins », que personne ne
--   peut modifier directement. Pour te déclarer administrateur PERMANENT
--   (une seule fois, après cette migration) :
--     insert into public.admins (user_id, permanent)
--     select id, true from auth.users where email = 'ton.email@exemple.fr'
--     on conflict (user_id) do update set permanent = true;
--   Ensuite, c'est toi qui donnes ou retires l'accès aux autres, depuis la page Admin.
--   La base elle-même (SQL Editor, connecteur Claude, Edge Functions avec la
--   clé de service) est aussi considérée comme admin.
create table if not exists public.admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  permanent   boolean not null default false,   -- le propriétaire : personne ne peut lui retirer l'accès
  granted_by  uuid references auth.users (id) on delete set null,
  granted_at  timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = '' as $$
  select session_user in ('postgres', 'supabase_admin')
      or coalesce(auth.role() = 'service_role', false)
      or coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false)
      or exists (select 1 from public.admins a where a.user_id = auth.uid())
$$;
grant execute on function public.is_admin() to anon, authenticated;


-- ----------------------------------------------------------------------------
-- 2. Activité : uniquement des compteurs, aucun journal détaillé
-- ----------------------------------------------------------------------------
--   daily_visits : pour chaque compte, le NOMBRE de visites par jour (rien d'autre).
--   daily_stats  : totaux du site par jour (visites, connexions, notes ajoutées, imports).
--   error_log    : erreurs techniques ANONYMES (page, message, navigateur, date).
--   Jamais : mot de passe, adresse IP, ni ce que chacun regarde ou note.
create table if not exists public.daily_visits (
  user_id  uuid    not null references auth.users (id) on delete cascade,
  day      date    not null default (now() at time zone 'Europe/Paris')::date,
  visits   integer not null default 1,
  primary key (user_id, day)
);
create table if not exists public.daily_stats (
  day      date    primary key,
  visits   integer not null default 0,
  logins   integer not null default 0,
  notes    integer not null default 0,
  imports  integer not null default 0
);
create table if not exists public.error_log (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  page     text,
  message  text not null,
  agent    text
);
create index if not exists error_log_at on public.error_log (at desc);

alter table public.daily_visits enable row level security;
alter table public.daily_stats  enable row level security;
alter table public.error_log    enable row level security;
revoke all on public.daily_visits, public.daily_stats, public.error_log from anon, authenticated;
grant select on public.daily_visits, public.daily_stats, public.error_log to authenticated;
drop policy if exists "admin : lire les visites" on public.daily_visits;
create policy "admin : lire les visites" on public.daily_visits for select to authenticated using (public.is_admin());
drop policy if exists "admin : lire les totaux" on public.daily_stats;
create policy "admin : lire les totaux" on public.daily_stats for select to authenticated using (public.is_admin());
drop policy if exists "admin : lire les erreurs" on public.error_log;
create policy "admin : lire les erreurs" on public.error_log for select to authenticated using (public.is_admin());

/** Compte un évènement : 'visit' (une fois par session), 'login', 'import'. */
create or replace function public.track_event(kind text) returns void
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Paris')::date;
begin
  if auth.uid() is null then return; end if;
  insert into public.daily_stats (day) values (today) on conflict (day) do nothing;
  if kind = 'visit' then
    -- au plus 500 visites comptées par compte et par jour (le total du site aussi)
    insert into public.daily_visits (user_id, day, visits) values (auth.uid(), today, 1)
      on conflict (user_id, day) do update set visits = public.daily_visits.visits + 1 where public.daily_visits.visits < 500;
    if found then update public.daily_stats set visits = visits + 1 where day = today; end if;
  elsif kind = 'login' then
    update public.daily_stats set logins = logins + 1 where day = today;
  elsif kind = 'import' then
    update public.daily_stats set imports = imports + 1 where day = today;
  end if;
end $$;
revoke all on function public.track_event(text) from public, anon;
grant execute on function public.track_event(text) to authenticated;

/** Erreur technique anonyme (au plus 300 par jour, textes raccourcis). */
create or replace function public.log_error(page text, message text, agent text) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.error_log where at > now() - interval '1 day') >= 300 then return; end if;
  insert into public.error_log (page, message, agent)
  values (left(page, 120), left(coalesce(message, '?'), 500), left(agent, 160));
end $$;
revoke all on function public.log_error(text, text, text) from public;
grant execute on function public.log_error(text, text, text) to anon, authenticated;

/** Notes ajoutées : simple compteur du jour (sans savoir qui ni quoi). */
create or replace function public.count_note() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Paris')::date;
begin
  if new.rating is not null then
    insert into public.daily_stats (day, notes) values (today, 1)
      on conflict (day) do update set notes = public.daily_stats.notes + 1;
  end if;
  return new;
end $$;
drop trigger if exists ratings_count_note on public.ratings;
create trigger ratings_count_note after insert on public.ratings for each row execute function public.count_note();


-- ----------------------------------------------------------------------------
-- 3. Vérifications de santé (remplies par l'Edge Function « health-check »)
-- ----------------------------------------------------------------------------
create table if not exists public.health_checks (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  check_name text not null,
  status    text not null check (status in ('ok', 'warning', 'error')),
  ms        integer,
  message   text
);
create index if not exists health_checks_at on public.health_checks (at desc);
alter table public.health_checks enable row level security;
revoke all on public.health_checks from anon, authenticated;
grant select on public.health_checks to authenticated;
drop policy if exists "admin : lire la santé" on public.health_checks;
create policy "admin : lire la santé" on public.health_checks for select to authenticated using (public.is_admin());

/** Taille de la base (pour la vérification de santé). */
create or replace function public.db_size_mb() returns numeric
  language sql stable security definer set search_path = '' as $$
  select round(pg_database_size(current_database()) / 1048576.0, 1)
$$;
revoke all on function public.db_size_mb() from public, anon;
grant execute on function public.db_size_mb() to authenticated, service_role;


-- ----------------------------------------------------------------------------
-- 4. Vues du tableau de bord admin (aussi pour Claude via le connecteur Supabase)
--    Chaque vue ne renvoie rien à un compte qui n'est pas admin.
-- ----------------------------------------------------------------------------
create or replace view public.admin_overview as
  select
    (select count(*) from auth.users)                                                   as utilisateurs,
    (select count(distinct user_id) from public.daily_visits where day = (now() at time zone 'Europe/Paris')::date) as actifs_aujourdhui,
    (select count(distinct user_id) from public.daily_visits where day > (now() at time zone 'Europe/Paris')::date - 7)  as actifs_7_jours,
    (select count(distinct user_id) from public.daily_visits where day > (now() at time zone 'Europe/Paris')::date - 30) as actifs_30_jours,
    (select count(*) from auth.users where created_at > now() - interval '7 days')      as inscriptions_7_jours,
    (select count(*) from auth.users where created_at > now() - interval '30 days')     as inscriptions_30_jours,
    (select coalesce(sum(notes), 0) from public.daily_stats where day > (now() at time zone 'Europe/Paris')::date - 30)   as notes_30_jours,
    (select coalesce(sum(imports), 0) from public.daily_stats where day > (now() at time zone 'Europe/Paris')::date - 30) as imports_30_jours,
    (select count(*) from public.ratings)                                               as notes_total,
    (select count(*) from public.error_log where at > now() - interval '24 hours')      as erreurs_24h,
    (select max(at) from public.health_checks)                                          as derniere_verification
  where public.is_admin();
comment on view public.admin_overview is
  'Résumé du site MaCinéthèque en une ligne : nombre d''utilisateurs, actifs aujourd''hui / 7 / 30 jours, inscriptions, notes et imports des 30 derniers jours, erreurs des dernières 24 h, date de la dernière vérification de santé. À lire en premier pour connaître l''état général.';

create or replace view public.admin_daily as
  select day as jour, visits as visites, logins as connexions, notes as notes_ajoutees, imports
  from public.daily_stats
  where public.is_admin() and day > (now() at time zone 'Europe/Paris')::date - 90
  order by day desc;
comment on view public.admin_daily is
  'Totaux du site par jour sur les 90 derniers jours (visites, connexions, notes ajoutées, imports). Sert au graphique des visites.';

create or replace view public.admin_latest_health_checks as
  select distinct on (check_name) check_name as test, status as statut, ms as temps_ms, message, at as verifie_le
  from public.health_checks
  where public.is_admin()
  order by check_name, at desc;
comment on view public.admin_latest_health_checks is
  'Dernier résultat de chaque vérification de santé (site en ligne, base, TVMaze, iTunes, Wikidata, MyMemory, recherche test, traduction, taille de la base, erreurs). statut = ok / warning / error.';

create or replace view public.admin_recent_errors as
  select at as le, page, message, agent as navigateur
  from public.error_log
  where public.is_admin() and at > now() - interval '30 days'
  order by at desc
  limit 100;
comment on view public.admin_recent_errors is
  'Les 100 dernières erreurs techniques (30 jours), anonymes : date, page, message, navigateur. Aucune information sur l''utilisateur.';

revoke all on public.admin_overview, public.admin_daily, public.admin_latest_health_checks, public.admin_recent_errors from anon;
grant select on public.admin_overview, public.admin_daily, public.admin_latest_health_checks, public.admin_recent_errors to authenticated;


-- ----------------------------------------------------------------------------
-- 5. Amis
-- ----------------------------------------------------------------------------
--   profiles : pseudo + ce que je partage avec mes amis (rien par défaut).
--   friendships : demandes (en attente / acceptées).
--   Les données d'un ami ne se lisent QUE par les fonctions friend_* ci-dessous,
--   qui vérifient l'amitié et les choix de partage côté base.
create table if not exists public.profiles (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  pseudo           text unique check (pseudo ~ '^[A-Za-z0-9_.-]{3,24}$'),
  share_notes      boolean not null default false,
  share_comments   boolean not null default false,
  share_watchlist  boolean not null default false,
  share_stats      boolean not null default false,
  created_at       timestamptz not null default now()
);
create unique index if not exists profiles_pseudo_lower on public.profiles (lower(pseudo));
create table if not exists public.friendships (
  requester   uuid not null references auth.users (id) on delete cascade,
  addressee   uuid not null references auth.users (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at  timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
alter table public.profiles    enable row level security;
alter table public.friendships enable row level security;
grant select, insert, update on public.profiles to authenticated;
grant select, delete on public.friendships to authenticated;

create or replace function public.are_friends(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships
    where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
$$;
revoke all on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

drop policy if exists "profil : lire le sien et ceux des amis" on public.profiles;
create policy "profil : lire le sien et ceux des amis" on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id or public.are_friends((select auth.uid()), user_id)
         or exists (select 1 from public.friendships f where f.status = 'pending' and ((f.requester = user_id and f.addressee = (select auth.uid())) or (f.addressee = user_id and f.requester = (select auth.uid())))));
drop policy if exists "profil : créer le sien" on public.profiles;
create policy "profil : créer le sien" on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "profil : modifier le sien" on public.profiles;
create policy "profil : modifier le sien" on public.profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "amitiés : voir les siennes" on public.friendships;
create policy "amitiés : voir les siennes" on public.friendships for select to authenticated
  using ((select auth.uid()) in (requester, addressee));
drop policy if exists "amitiés : retirer" on public.friendships;
create policy "amitiés : retirer" on public.friendships for delete to authenticated
  using ((select auth.uid()) in (requester, addressee));

/** Demande d'ami par pseudo (ou par lien d'invitation, qui contient le pseudo). */
create or replace function public.friend_request(target_pseudo text) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  select user_id into target from public.profiles where lower(pseudo) = lower(trim(target_pseudo));
  if target is null then return 'introuvable'; end if;
  if target = me then return 'soi-meme'; end if;
  if public.are_friends(me, target) then return 'deja-amis'; end if;
  -- l'autre m'avait déjà demandé : on accepte directement
  if exists (select 1 from public.friendships where requester = target and addressee = me) then
    update public.friendships set status = 'accepted' where requester = target and addressee = me;
    return 'acceptee';
  end if;
  if (select count(*) from public.friendships where requester = me and status = 'pending') >= 50 then return 'trop'; end if;
  insert into public.friendships (requester, addressee) values (me, target) on conflict do nothing;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;

create or replace function public.friend_accept(other uuid) returns void
  language sql security definer set search_path = '' as $$
  update public.friendships set status = 'accepted' where requester = other and addressee = auth.uid() and status = 'pending'
$$;
revoke all on function public.friend_accept(uuid) from public, anon;
grant execute on function public.friend_accept(uuid) to authenticated;

/**
 * Ce qu'un ami a choisi de me montrer (rien si nous ne sommes pas amis) :
 * { pseudo, notes: [...] si partagées (commentaires seulement si partagés),
 *   watchlist: [...] si partagée, stats: {...} si partagées }
 */
create or replace function public.friend_view(friend uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare p public.profiles; out jsonb;
begin
  if auth.uid() is null or not public.are_friends(auth.uid(), friend) then return null; end if;
  select * into p from public.profiles where user_id = friend;
  out := jsonb_build_object('user_id', friend, 'pseudo', p.pseudo,
    'shares', jsonb_build_object('notes', p.share_notes, 'comments', p.share_comments, 'watchlist', p.share_watchlist, 'stats', p.share_stats));
  if p.share_notes then
    out := out || jsonb_build_object('notes', coalesce((select jsonb_agg(x order by x->>'updated_at' desc) from (
      select jsonb_build_object('source', i.source, 'source_id', i.source_id, 'type', i.type, 'title', i.title, 'year', i.year,
        'poster_url', i.poster_url, 'season', r.season, 'episode', r.episode, 'rating', r.rating,
        'comment', case when p.share_comments then r.comment end, 'watched_on', r.watched_on, 'updated_at', r.updated_at) as x
      from public.ratings r join public.items i on i.id = r.item_id
      where r.user_id = friend and r.rating is not null and r.episode is null
      order by r.updated_at desc limit 500) t), '[]'::jsonb));
  end if;
  if p.share_watchlist then
    out := out || jsonb_build_object('watchlist', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'source_id', i.source_id, 'type', i.type, 'title', i.title, 'year', i.year, 'poster_url', i.poster_url))
      from public.watchlist w join public.items i on i.id = w.item_id where w.user_id = friend), '[]'::jsonb));
  end if;
  if p.share_stats then
    out := out || jsonb_build_object('stats', jsonb_build_object(
      'films', (select count(distinct r.item_id) from public.ratings r join public.items i on i.id = r.item_id where r.user_id = friend and i.type = 'film'),
      'series', (select count(distinct r.item_id) from public.ratings r join public.items i on i.id = r.item_id where r.user_id = friend and i.type = 'serie'),
      'episodes', (select count(*) from public.ratings r where r.user_id = friend and r.episode is not null),
      'average', (select round(avg(r.rating)::numeric, 2) from public.ratings r where r.user_id = friend and r.rating is not null)));
  end if;
  return out;
end $$;
revoke all on function public.friend_view(uuid) from public, anon;
grant execute on function public.friend_view(uuid) to authenticated;

/** « Tes amis l'ont noté » : notes des amis qui partagent leurs notes, pour une œuvre. */
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_ratings(text, text);
create or replace function public.friends_ratings(work_source text, work_id text) returns table (pseudo text, rating smallint, comment text, watched_on date)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, r.rating, case when p.share_comments then r.comment end, r.watched_on
  from public.items i
  join public.ratings r on r.item_id = i.id and r.season is null and r.episode is null and r.rating is not null
  join public.profiles p on p.user_id = i.user_id and p.share_notes
  where i.source = work_source and i.source_id = work_id
    and i.user_id <> auth.uid() and public.are_friends(auth.uid(), i.user_id)
$$;
revoke all on function public.friends_ratings(text, text) from public, anon;
grant execute on function public.friends_ratings(text, text) to authenticated;

/** Fil « Activité de mes amis » : 40 dernières notes partagées (30 jours). */
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_activity();
create or replace function public.friends_activity() returns table (pseudo text, title text, type text, source text, source_id text, poster_url text, rating smallint, season integer, updated_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, i.title, i.type, i.source, i.source_id, i.poster_url, r.rating, r.season, r.updated_at
  from public.ratings r
  join public.items i on i.id = r.item_id
  join public.profiles p on p.user_id = r.user_id and p.share_notes
  where r.user_id <> auth.uid() and public.are_friends(auth.uid(), r.user_id)
    and r.rating is not null and r.episode is null and r.updated_at > now() - interval '30 days'
  order by r.updated_at desc limit 40
$$;
revoke all on function public.friends_activity() from public, anon;
grant execute on function public.friends_activity() to authenticated;


-- (vue admin qui a besoin des pseudos : créée ici, après la table profiles)
create or replace view public.admin_user_activity as
  select
    coalesce(p.pseudo, split_part(u.email, '@', 1)) as pseudo,
    u.email,
    (u.created_at at time zone 'Europe/Paris')::date as inscrit_le,
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0) as visites_30_jours,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id) as derniere_visite,
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null) as notes
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where public.is_admin()
  order by derniere_visite desc nulls last;
comment on view public.admin_user_activity is
  'Une ligne par utilisateur, volontairement peu précise : pseudo, email, date d''inscription, nombre de visites sur 30 jours, dernière visite (au jour près), nombre total de notes. Aucun détail des œuvres vues ni des actions.';

revoke all on public.admin_user_activity from anon;
grant select on public.admin_user_activity to authenticated;

-- ----------------------------------------------------------------------------
-- 6. Listes personnalisées
-- ----------------------------------------------------------------------------
create table if not exists public.lists (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null check (length(name) between 1 and 80),
  description  text check (length(description) <= 500),
  emoji        text check (length(emoji) <= 16),
  visibility   text not null default 'private' check (visibility in ('private', 'link')),
  share_token  uuid not null default gen_random_uuid() unique,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create table if not exists public.list_members (
  list_id  uuid not null references public.lists (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  primary key (list_id, user_id)
);
create table if not exists public.list_items (
  id          bigint generated always as identity primary key,
  list_id     uuid not null references public.lists (id) on delete cascade,
  source      text not null,
  source_id   text not null,
  type        text not null check (type in ('film', 'serie')),
  title       text not null,
  year        integer,
  poster_url  text,
  position    double precision not null default 0,
  added_by    uuid references auth.users (id) on delete set null default auth.uid(),
  added_at    timestamptz not null default now(),
  unique (list_id, source, source_id)
);
create index if not exists list_items_order on public.list_items (list_id, position);
alter table public.lists        enable row level security;
alter table public.list_members enable row level security;
alter table public.list_items   enable row level security;
grant select, insert, update, delete on public.lists, public.list_members, public.list_items to authenticated;
grant usage, select on all sequences in schema public to authenticated;

/** Puis-je modifier cette liste ? (propriétaire, ou ami invité dans une liste collaborative) */
create or replace function public.can_edit_list(list uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists l where l.id = list and l.user_id = auth.uid())
      -- un membre ne garde l'accès que tant qu'il est ami avec le propriétaire
      or exists (select 1 from public.list_members m join public.lists l on l.id = m.list_id
                 where m.list_id = list and m.user_id = auth.uid() and public.are_friends(l.user_id, auth.uid()))
$$;
revoke all on function public.can_edit_list(uuid) from public, anon;
grant execute on function public.can_edit_list(uuid) to authenticated;

drop policy if exists "listes : voir" on public.lists;
create policy "listes : voir" on public.lists for select to authenticated using ((select auth.uid()) = user_id or public.can_edit_list(id));
drop policy if exists "listes : créer" on public.lists;
create policy "listes : créer" on public.lists for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "listes : modifier" on public.lists;
create policy "listes : modifier" on public.lists for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "listes : supprimer" on public.lists;
create policy "listes : supprimer" on public.lists for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "membres : voir" on public.list_members;
create policy "membres : voir" on public.list_members for select to authenticated using (public.can_edit_list(list_id));
drop policy if exists "membres : ajouter un ami" on public.list_members;
create policy "membres : ajouter un ami" on public.list_members for insert to authenticated
  with check (exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid())) and public.are_friends((select auth.uid()), user_id));
drop policy if exists "membres : retirer" on public.list_members;
create policy "membres : retirer" on public.list_members for delete to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid())));

drop policy if exists "éléments : voir" on public.list_items;
create policy "éléments : voir" on public.list_items for select to authenticated using (public.can_edit_list(list_id));
drop policy if exists "éléments : ajouter" on public.list_items;
create policy "éléments : ajouter" on public.list_items for insert to authenticated with check (public.can_edit_list(list_id));
drop policy if exists "éléments : modifier" on public.list_items;
create policy "éléments : modifier" on public.list_items for update to authenticated using (public.can_edit_list(list_id)) with check (public.can_edit_list(list_id));
drop policy if exists "éléments : retirer" on public.list_items;
create policy "éléments : retirer" on public.list_items for delete to authenticated using (public.can_edit_list(list_id));

/** Page publique d'une liste partagée par lien (lecture seule, sans compte). */
create or replace function public.public_list(token uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', l.name, 'description', l.description, 'emoji', l.emoji,
    'owner', coalesce(p.pseudo, 'Un cinéphile'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('type', i.type, 'title', i.title, 'year', i.year, 'poster_url', i.poster_url, 'source', i.source, 'source_id', i.source_id) order by i.position, i.id)
      from public.list_items i where i.list_id = l.id), '[]'::jsonb))
  from public.lists l left join public.profiles p on p.user_id = l.user_id
  where l.share_token = token and l.visibility = 'link'
$$;
revoke all on function public.public_list(uuid) from public;
grant execute on function public.public_list(uuid) to anon, authenticated;


-- ----------------------------------------------------------------------------
-- 7. Badges, objectif de l'année, préférences
-- ----------------------------------------------------------------------------
create table if not exists public.user_badges (
  user_id    uuid not null references auth.users (id) on delete cascade,
  badge      text not null check (badge ~ '^[a-z0-9-]{2,40}$'),
  earned_at  date not null,
  primary key (user_id, badge)
);
alter table public.user_badges enable row level security;
grant select, insert, delete on public.user_badges to authenticated;
drop policy if exists "badges : les siens" on public.user_badges;
create policy "badges : les siens" on public.user_badges for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- préférences : objectif de l'année, notifications (types + heure)
alter table public.user_settings add column if not exists prefs jsonb not null default '{}'::jsonb;


-- ----------------------------------------------------------------------------
-- 8. Notifications push (un abonnement par appareil)
-- ----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  endpoint    text primary key check (endpoint ~ '^https://'),
  user_id     uuid not null references auth.users (id) on delete cascade,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);
create table if not exists public.notifications_sent (
  user_id  uuid not null references auth.users (id) on delete cascade,
  kind     text not null,
  ref      text not null,
  sent_at  timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table public.push_subscriptions enable row level security;
alter table public.notifications_sent enable row level security;
grant select, insert, delete on public.push_subscriptions to authenticated;
grant select on public.notifications_sent to authenticated;
drop policy if exists "push : les siens" on public.push_subscriptions;
create policy "push : les siens" on public.push_subscriptions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "envoyées : les siennes" on public.notifications_sent;
create policy "envoyées : les siennes" on public.notifications_sent for select to authenticated using ((select auth.uid()) = user_id);


-- ----------------------------------------------------------------------------
-- 9. Sauvegardes (8 dernières gardées) et suppression du compte
-- ----------------------------------------------------------------------------
--   Les sauvegardes sont rangées dans une table privée (chacun ne voit que les
--   siennes) plutôt que dans Supabase Storage : même confidentialité, sans
--   réglage de « bucket » à faire, et restaurables d'un clic sur le site.
create table if not exists public.backups (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  kind        text not null default 'auto' check (kind in ('auto', 'manuel')),
  size_kb     integer,
  data        jsonb not null
);
create index if not exists backups_user on public.backups (user_id, created_at desc);
alter table public.backups enable row level security;
grant select, delete on public.backups to authenticated;
drop policy if exists "sauvegardes : les siennes" on public.backups;
create policy "sauvegardes : les siennes" on public.backups for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "sauvegardes : supprimer les siennes" on public.backups;
create policy "sauvegardes : supprimer les siennes" on public.backups for delete to authenticated using ((select auth.uid()) = user_id);

/** Copie complète des données d'un compte (même format que « Exporter tout » en JSON). */
create or replace function public.export_user(uid uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'format', 'macinetheque', 'version', 4, 'exporte_le', now(),
    'oeuvres', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id') from public.items i where i.user_id = uid), '[]'::jsonb), -- statut « abandonnée » compris
    'notes', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id') from public.ratings r where r.user_id = uid), '[]'::jsonb),
    'a_voir', coalesce((select jsonb_agg(jsonb_build_object('item_id', w.item_id, 'added_at', w.added_at)) from public.watchlist w where w.user_id = uid), '[]'::jsonb),
    'listes', coalesce((select jsonb_agg(jsonb_build_object('name', l.name, 'description', l.description, 'emoji', l.emoji, 'visibility', l.visibility,
        'items', coalesce((select jsonb_agg(to_jsonb(li) - 'list_id' - 'id' - 'added_by' order by li.position) from public.list_items li where li.list_id = l.id), '[]'::jsonb)))
      from public.lists l where l.user_id = uid), '[]'::jsonb),
    'reglages', (select jsonb_build_object('theme', s.theme, 'prefs', s.prefs) from public.user_settings s where s.user_id = uid),
    'badges', coalesce((select jsonb_agg(jsonb_build_object('badge', b.badge, 'earned_at', b.earned_at)) from public.user_badges b where b.user_id = uid), '[]'::jsonb))
$$;
revoke all on function public.export_user(uuid) from public, anon, authenticated;

/** Sauvegarde (une par compte), en gardant les 8 plus récentes. */
create or replace function public.make_backup(uid uuid, how text default 'auto') returns void
  language plpgsql security definer set search_path = '' as $$
declare d jsonb := public.export_user(uid);
begin
  insert into public.backups (user_id, kind, size_kb, data) values (uid, how, length(d::text) / 1024, d);
  delete from public.backups where user_id = uid and id not in (select id from public.backups where user_id = uid order by created_at desc, id desc limit 8);
end $$;
revoke all on function public.make_backup(uuid, text) from public, anon, authenticated;

/** « Sauvegarder maintenant » (bouton du site). */
create or replace function public.backup_now() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Connexion nécessaire'; end if;
  if (select count(*) from public.backups where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then raise exception 'Trop de sauvegardes : réessaie dans une heure'; end if;
  perform public.make_backup(auth.uid(), 'manuel');
end $$;
revoke all on function public.backup_now() from public, anon;
grant execute on function public.backup_now() to authenticated;

/** Sauvegarde automatique de tous les comptes qui ont des données (tâche hebdomadaire). */
create or replace function public.make_weekly_backups() returns integer
  language plpgsql security definer set search_path = '' as $$
declare uid uuid; n integer := 0;
begin
  for uid in select distinct user_id from public.items loop
    perform public.make_backup(uid, 'auto'); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.make_weekly_backups() from public, anon, authenticated;

/** « Supprimer mon compte et toutes mes données » (tout part en cascade). */
create or replace function public.delete_my_account() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Connexion nécessaire'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;


-- ----------------------------------------------------------------------------
-- 10. Fiches : statut et actualisation
-- ----------------------------------------------------------------------------
alter table public.items add column if not exists status text check (status in ('abandoned'));   -- série abandonnée
alter table public.items add column if not exists refreshed_at timestamptz;                        -- dernière actualisation


-- ----------------------------------------------------------------------------
-- 12. Actions d'administration (page Admin) + journal des administrateurs
-- ----------------------------------------------------------------------------
create table if not exists public.admin_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  admin   text not null,
  action  text not null,
  target  text
);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
grant select on public.admin_log to authenticated;
drop policy if exists "admin : lire le journal" on public.admin_log;
create policy "admin : lire le journal" on public.admin_log for select to authenticated using (public.is_admin());

create or replace function public.is_permanent_admin() returns boolean
  language sql stable security definer set search_path = '' as $$
  select session_user in ('postgres', 'supabase_admin') or exists (select 1 from public.admins where user_id = auth.uid() and permanent)
$$;
grant execute on function public.is_permanent_admin() to authenticated;

/** Mon statut : { admin, permanent } (sert à afficher ou non la page Admin). */
create or replace function public.my_admin_status() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('admin', public.is_admin(), 'permanent', public.is_permanent_admin())
$$;
revoke all on function public.my_admin_status() from public, anon;
grant execute on function public.my_admin_status() to authenticated;

/** Tous les comptes, pour la page Admin (rien si on n'est pas admin). Peu précis : pas d'œuvres.
    (redéfinie plus bas, version 5 : motif de bannissement) */
drop function if exists public.admin_users();
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.admin_users();
create or replace function public.admin_users() returns table (
  id uuid, email text, pseudo text, inscrit_le date, derniere_visite date, visites_30_jours bigint,
  notes bigint, oeuvres bigint, admin boolean, permanent boolean, banni boolean, confirme boolean)
  language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, p.pseudo, (u.created_at at time zone 'Europe/Paris')::date,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id),
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0),
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null),
    (select count(*) from public.items i where i.user_id = u.id),
    exists (select 1 from public.admins a where a.user_id = u.id),
    coalesce((select a.permanent from public.admins a where a.user_id = u.id), false),
    coalesce(u.banned_until > now(), false),
    u.email_confirmed_at is not null
  from auth.users u left join public.profiles p on p.user_id = u.id
  where public.is_admin()
  order by 5 desc nulls last, u.created_at desc
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

/** Une action sur un compte : donner_admin / retirer_admin (admin permanent seulement),
    bannir / debannir / deconnecter / supprimer (tout admin, jamais sur soi ni sur un admin permanent ;
    sur un autre admin : le propriétaire seulement). */
create or replace function public.admin_action(action text, target uuid) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); who text; whom text; perm boolean;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  if target = me then return 'soi_meme'; end if;
  select coalesce(permanent, false) into perm from public.admins where user_id = target;
  if coalesce(perm, false) then return 'permanent'; end if;
  -- un admin ajouté par le propriétaire ne peut ni bannir, ni déconnecter, ni supprimer un autre admin
  if not public.is_permanent_admin() and (exists (select 1 from public.admins where user_id = target)
      or (select raw_app_meta_data ->> 'role' from auth.users where id = target) = 'admin') then return 'reserve_proprietaire'; end if;
  select coalesce(email, 'base') into who from auth.users where id = me;
  if action = 'donner_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    insert into public.admins (user_id, granted_by) values (target, me) on conflict (user_id) do nothing;
  elsif action = 'retirer_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    delete from public.admins where user_id = target;
  elsif action = 'bannir' then
    update auth.users set banned_until = 'infinity' where id = target;
    delete from auth.sessions where user_id = target;
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'supprimer' then
    delete from auth.users where id = target;
  else
    return 'action';
  end if;
  insert into public.admin_log (admin, action, target) values (coalesce(who, 'base'), action, whom);
  return 'ok';
end $$;
revoke all on function public.admin_action(text, uuid) from public, anon;
grant execute on function public.admin_action(text, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 13. Secrets du serveur (lisibles par les Edge Functions seulement)
-- ----------------------------------------------------------------------------
--   CRON_SECRET (mot de passe des tâches planifiées, créé ici au hasard) et les
--   clés des notifications (créées par la fonction « send-notifications » à son
--   premier lancement). Personne ne peut les lire depuis le site : seule la clé
--   PUBLIQUE des notifications est donnée au site par vapid_public_key().
create table if not exists public.app_secrets (
  name        text primary key,
  value       text not null,
  created_at  timestamptz not null default now()
);
alter table public.app_secrets enable row level security;
revoke all on public.app_secrets from anon, authenticated;
insert into public.app_secrets (name, value)
values ('CRON_SECRET', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;
create or replace function public.vapid_public_key() returns text
  language sql stable security definer set search_path = '' as $$
  select value from public.app_secrets where name = 'VAPID_PUBLIC_KEY'
$$;
revoke all on function public.vapid_public_key() from public;
grant execute on function public.vapid_public_key() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 14. Durcissement : les vues admin ne sont pas exposées à l'API
-- ----------------------------------------------------------------------------
--   Les vues admin_* restent lisibles par la base elle-même (SQL Editor,
--   connecteur Claude). La page Admin passe par les fonctions admin_*_data(),
--   qui vérifient d'abord que le compte est administrateur.
alter view public.admin_overview set (security_invoker = true);
alter view public.admin_daily set (security_invoker = true);
alter view public.admin_user_activity set (security_invoker = true);
alter view public.admin_latest_health_checks set (security_invoker = true);
alter view public.admin_recent_errors set (security_invoker = true);
revoke all on public.admin_overview, public.admin_daily, public.admin_user_activity, public.admin_latest_health_checks, public.admin_recent_errors from anon, authenticated;
create or replace function public.admin_overview_data() returns setof public.admin_overview
  language sql stable security definer set search_path = '' as $$ select * from public.admin_overview where public.is_admin() $$;
create or replace function public.admin_daily_data() returns setof public.admin_daily
  language sql stable security definer set search_path = '' as $$ select * from public.admin_daily where public.is_admin() $$;
create or replace function public.admin_health_data() returns setof public.admin_latest_health_checks
  language sql stable security definer set search_path = '' as $$ select * from public.admin_latest_health_checks where public.is_admin() $$;
create or replace function public.admin_errors_data() returns setof public.admin_recent_errors
  language sql stable security definer set search_path = '' as $$ select * from public.admin_recent_errors where public.is_admin() $$;
revoke all on function public.admin_overview_data(), public.admin_daily_data(), public.admin_health_data(), public.admin_errors_data() from public, anon;
grant execute on function public.admin_overview_data(), public.admin_daily_data(), public.admin_health_data(), public.admin_errors_data() to authenticated;
revoke all on function public.count_note() from public, anon, authenticated;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.is_permanent_admin() from public, anon;
grant execute on function public.is_permanent_admin() to authenticated;

-- ----------------------------------------------------------------------------
-- 11. Tâches planifiées (pg_cron)
-- ----------------------------------------------------------------------------
--   Sauvegardes : chaque lundi à 4 h (UTC). Purge : chaque 1er du mois.
--   (La vérification de santé et les notifications sont planifiées après le
--   déploiement des Edge Functions : voir supabase/cron_setup.sql.)
create or replace function public.purge_old_activity() returns void
  language sql security definer set search_path = '' as $$
  delete from public.daily_visits  where day < (now() - interval '12 months')::date;
  delete from public.daily_stats   where day < (now() - interval '12 months')::date;
  delete from public.error_log     where at  < now() - interval '12 months';
  delete from public.health_checks where at  < now() - interval '12 months';
  delete from public.notifications_sent where sent_at < now() - interval '12 months';
  delete from public.admin_log where at < now() - interval '12 months';
$$;
revoke all on function public.purge_old_activity() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('macinetheque-sauvegardes', 'macinetheque-purge');
  perform cron.schedule('macinetheque-sauvegardes', '0 4 * * 1', 'select public.make_weekly_backups()');
  perform cron.schedule('macinetheque-purge', '30 3 1 * *', 'select public.purge_old_activity()');
end $$;

-- Prévient l'API de Supabase que la structure a changé (prise en compte immédiate).
notify pgrst, 'reload schema';




-- ============================================================================
--  COMPLÉMENTS DE LA VERSION 5 (numérotations des saisons, épisodes ajoutés à
--  la main, animes, empreinte des données, temps réel des amis). Identiques au
--  fichier supabase/migration_v5.sql.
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



-- ============================================================================
--  COMPLÉMENTS DE LA VERSION 5, MISSION 2 (profil, confidentialité par ami,
--  fil d'activité, objectifs et défis, notifications refaites). Identiques au
--  fichier supabase/migration_v5_social.sql.
-- ============================================================================
-- ----------------------------------------------------------------------------
-- 1. Profil : nouvelles catégories, recherche par pseudo, abonnés, favoris
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists share_progress boolean not null default false;
alter table public.profiles add column if not exists share_recent   boolean not null default false;
alter table public.profiles add column if not exists share_goals    boolean not null default false;
alter table public.profiles add column if not exists share_lists    boolean not null default false;
alter table public.profiles add column if not exists share_activity boolean not null default false;
alter table public.profiles add column if not exists discoverable   boolean not null default true;   -- « Me trouver par mon pseudo »
alter table public.profiles add column if not exists allow_follow   boolean not null default false;  -- « On peut me suivre »
-- favoris épinglés : { "source": "…", "source_id": "…", "type": "film", "title": "…", "year": 2010, "poster_url": "…" }
alter table public.profiles add column if not exists fav_film  jsonb;
alter table public.profiles add column if not exists fav_serie jsonb;
alter table public.profiles drop constraint if exists profiles_fav_check;
alter table public.profiles add constraint profiles_fav_check check (
  (fav_film  is null or (jsonb_typeof(fav_film)  = 'object' and pg_column_size(fav_film)  <= 2000)) and
  (fav_serie is null or (jsonb_typeof(fav_serie) = 'object' and pg_column_size(fav_serie) <= 2000)));

-- Choix de partage pour chaque ami (fait à chaque nouvel ami).
create table if not exists public.friend_shares (
  owner      uuid not null references auth.users (id) on delete cascade,
  friend     uuid not null references auth.users (id) on delete cascade,
  shares     jsonb check (shares is null or (jsonb_typeof(shares) = 'object' and pg_column_size(shares) <= 1000)),
  chosen_at  timestamptz not null default now(),
  primary key (owner, friend),
  check (owner <> friend)
);
comment on table public.friend_shares is
  'Ce que chaque utilisateur montre à chacun de ses amis. Pas de ligne = rien de visible (choix pas encore fait). shares vide = réglage commun.';

-- Abonnements (suivre sans être ami) et blocages.
create table if not exists public.follows (
  follower    uuid not null references auth.users (id) on delete cascade,
  followee    uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
create table if not exists public.blocks (
  blocker     uuid not null references auth.users (id) on delete cascade,
  blocked     uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
-- compteur anti-abus (recherche de pseudos) : lu et écrit seulement par les fonctions
create table if not exists public.rate_limits (
  user_id       uuid not null references auth.users (id) on delete cascade,
  bucket        text not null,
  window_start  timestamptz not null default now(),
  hits          integer not null default 0,
  primary key (user_id, bucket)
);

alter table public.friend_shares enable row level security;
alter table public.follows       enable row level security;
alter table public.blocks        enable row level security;
alter table public.rate_limits   enable row level security;   -- aucune règle : personne n'y accède directement
grant select, insert, update, delete on public.friend_shares to authenticated;
grant select, insert, delete on public.follows to authenticated;
grant select, insert, delete on public.blocks to authenticated;

drop policy if exists "partages : les miens" on public.friend_shares;
create policy "partages : les miens" on public.friend_shares for all to authenticated
  using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner and public.are_friends(owner, friend));

drop policy if exists "blocages : les miens" on public.blocks;
create policy "blocages : les miens" on public.blocks for all to authenticated
  using ((select auth.uid()) = blocker) with check ((select auth.uid()) = blocker);

/** Vrai si l'un a bloqué l'autre. */
create or replace function public.is_blocked(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a))
$$;
revoke all on function public.is_blocked(uuid, uuid) from public, anon;
grant execute on function public.is_blocked(uuid, uuid) to authenticated;

/** Compte suspendu (mission 3 : bannissement) : invisible pour les autres. */
create or replace function public.is_banned(uid uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users where id = uid and banned_until is not null and banned_until > now())
$$;
revoke all on function public.is_banned(uuid) from public, anon, authenticated;

/** Cette personne accepte-t-elle des abonnés ? (lu sans passer par les règles de profiles) */
create or replace function public.accepts_followers(uid uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.user_id = uid and p.allow_follow)
$$;
revoke all on function public.accepts_followers(uuid) from public, anon;
grant execute on function public.accepts_followers(uuid) to authenticated;

drop policy if exists "abonnements : voir les miens" on public.follows;
create policy "abonnements : voir les miens" on public.follows for select to authenticated
  using ((select auth.uid()) in (follower, followee));
drop policy if exists "abonnements : suivre" on public.follows;
create policy "abonnements : suivre" on public.follows for insert to authenticated
  with check ((select auth.uid()) = follower
    and public.accepts_followers(followee)
    and not public.is_blocked(follower, followee));
drop policy if exists "abonnements : arrêter" on public.follows;
create policy "abonnements : arrêter" on public.follows for delete to authenticated
  using ((select auth.uid()) in (follower, followee));   -- je peux aussi retirer un abonné

/** Bloquer coupe l'amitié, les demandes et les abonnements dans les deux sens. */
create or replace function public.after_block() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.friendships where (requester = new.blocker and addressee = new.blocked) or (requester = new.blocked and addressee = new.blocker);
  delete from public.follows where (follower = new.blocker and followee = new.blocked) or (follower = new.blocked and followee = new.blocker);
  delete from public.friend_shares where (owner = new.blocker and friend = new.blocked) or (owner = new.blocked and friend = new.blocker);
  return new;
end $$;
drop trigger if exists blocks_cleanup on public.blocks;
create trigger blocks_cleanup after insert on public.blocks for each row execute function public.after_block();

/** Une amitié retirée : les choix de partage liés disparaissent aussi. */
create or replace function public.after_unfriend() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.friend_shares where (owner = old.requester and friend = old.addressee) or (owner = old.addressee and friend = old.requester);
  return old;
end $$;
drop trigger if exists friendships_cleanup on public.friendships;
create trigger friendships_cleanup after delete on public.friendships for each row execute function public.after_unfriend();

-- Les amis déjà là avant cette version gardent ce qu'ils voyaient (réglage commun).
insert into public.friend_shares (owner, friend, shares)
select f.requester, f.addressee, null from public.friendships f where f.status = 'accepted'
on conflict do nothing;
insert into public.friend_shares (owner, friend, shares)
select f.addressee, f.requester, null from public.friendships f where f.status = 'accepted'
on conflict do nothing;


-- ----------------------------------------------------------------------------
-- 2. Qui voit quoi
-- ----------------------------------------------------------------------------
/** Réglage commun d'un utilisateur (9 catégories). */
create or replace function public.default_shares(owner uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object(
    'notes', p.share_notes, 'comments', p.share_comments, 'watchlist', p.share_watchlist, 'stats', p.share_stats,
    'progress', p.share_progress, 'recent', p.share_recent, 'goals', p.share_goals, 'lists', p.share_lists, 'activity', p.share_activity)
    from public.profiles p where p.user_id = owner), '{}'::jsonb)
$$;
revoke all on function public.default_shares(uuid) from public, anon, authenticated;

/** Les 9 catégories à « vrai » ou à « faux ». */
create or replace function public.all_shares(value boolean) returns jsonb
  language sql immutable set search_path = '' as $$
  select jsonb_build_object('notes', value, 'comments', value, 'watchlist', value, 'stats', value,
    'progress', value, 'recent', value, 'goals', value, 'lists', value, 'activity', value)
$$;

/** Ce que `viewer` peut voir de `owner` (9 catégories). */
create or replace function public.effective_shares(owner uuid, viewer uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare fs public.friend_shares; base jsonb;
begin
  if owner is null or viewer is null then return public.all_shares(false); end if;
  if owner = viewer then return public.all_shares(true); end if;
  if public.is_banned(owner) or public.is_blocked(owner, viewer) then return public.all_shares(false); end if;
  if public.are_friends(owner, viewer) then
    select * into fs from public.friend_shares where friend_shares.owner = effective_shares.owner and friend = viewer;
    if not found then return public.all_shares(false); end if;   -- pas encore choisi : rien
    base := public.all_shares(false) || coalesce(fs.shares, public.default_shares(owner));
    return base;
  end if;
  if exists (select 1 from public.follows f join public.profiles p on p.user_id = f.followee
             where f.follower = viewer and f.followee = owner and p.allow_follow) then
    return public.all_shares(false) || public.default_shares(owner);
  end if;
  return public.all_shares(false);
end $$;
revoke all on function public.effective_shares(uuid, uuid) from public, anon, authenticated;

create or replace function public.can_see(owner uuid, viewer uuid, category text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce((public.effective_shares(owner, viewer) ->> category)::boolean, false)
$$;
revoke all on function public.can_see(uuid, uuid, text) from public, anon;
grant execute on function public.can_see(uuid, uuid, text) to authenticated;

/** Amis acceptés pour qui je n'ai pas encore choisi ce qu'ils voient (écran plein écran). */
create or replace function public.my_pending_privacy() returns table (user_id uuid, pseudo text)
  language sql stable security definer set search_path = '' as $$
  select o.other, p.pseudo
  from (select case when f.requester = auth.uid() then f.addressee else f.requester end as other
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)) o
  left join public.profiles p on p.user_id = o.other
  where not exists (select 1 from public.friend_shares s where s.owner = auth.uid() and s.friend = o.other)
$$;
revoke all on function public.my_pending_privacy() from public, anon;
grant execute on function public.my_pending_privacy() to authenticated;


-- ----------------------------------------------------------------------------
-- 3. Recherche de pseudos (ajout d'amis)
-- ----------------------------------------------------------------------------
--   Dès 2 caractères, 10 résultats au plus, 40 recherches par minute au plus.
--   Ne renvoie QUE le pseudo (jamais l'email). Amis d'amis en premier.
create or replace function public.search_pseudos(q text)
returns table (user_id uuid, pseudo text, mutual integer, state text)
  language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare me uuid := auth.uid(); needle text := lower(trim(coalesce(q, ''))); rl public.rate_limits;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if length(needle) < 2 or length(needle) > 24 then return; end if;
  -- limite de fréquence : 40 recherches par minute
  insert into public.rate_limits as r (user_id, bucket, window_start, hits) values (me, 'pseudo', now(), 1)
  on conflict (user_id, bucket) do update
    set hits = case when r.window_start < now() - interval '1 minute' then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - interval '1 minute' then now() else r.window_start end
  returning * into rl;
  if rl.hits > 40 then raise exception 'Trop de recherches : attends une minute.'; end if;
  needle := replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_');

  return query
  with mine as (   -- mes amis
    select case when f.requester = me then f.addressee else f.requester end as id
    from public.friendships f where f.status = 'accepted' and me in (f.requester, f.addressee)
  ), candidates as (
    select p.user_id, p.pseudo from public.profiles p
    where p.user_id <> me and p.pseudo is not null
      and lower(p.pseudo) like '%' || needle || '%'
      and (p.discoverable or exists (select 1 from mine where mine.id = p.user_id))
      and not public.is_blocked(me, p.user_id)
      and not public.is_banned(p.user_id)
  )
  select c.user_id, c.pseudo,
    (select count(*)::integer from public.friendships f2
      where f2.status = 'accepted' and c.user_id in (f2.requester, f2.addressee)
        and (case when f2.requester = c.user_id then f2.addressee else f2.requester end) in (select id from mine)) as mutual,
    case
      when exists (select 1 from mine where mine.id = c.user_id) then 'ami'
      when exists (select 1 from public.friendships f3 where f3.requester = me and f3.addressee = c.user_id) then 'envoyee'
      when exists (select 1 from public.friendships f4 where f4.requester = c.user_id and f4.addressee = me) then 'recue'
      else null end as state
  from candidates c
  order by mutual desc, (lower(c.pseudo) like needle || '%') desc, length(c.pseudo), lower(c.pseudo)
  limit 10;
end $$;
revoke all on function public.search_pseudos(text) from public, anon;
grant execute on function public.search_pseudos(text) to authenticated;

/** Demande d'ami par pseudo : comme avant, mais refusée en silence si blocage ou compte suspendu. */
create or replace function public.friend_request(target_pseudo text) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  select user_id into target from public.profiles where lower(pseudo) = lower(trim(target_pseudo));
  if target is null or public.is_blocked(me, target) or public.is_banned(target) then return 'introuvable'; end if;
  if target = me then return 'soi-meme'; end if;
  if public.are_friends(me, target) then return 'deja-amis'; end if;
  -- l'autre m'avait déjà demandé : on accepte directement
  if exists (select 1 from public.friendships where requester = target and addressee = me) then
    update public.friendships set status = 'accepted' where requester = target and addressee = me;
    return 'acceptee';
  end if;
  if (select count(*) from public.friendships where requester = me and status = 'pending') >= 50 then return 'trop'; end if;
  insert into public.friendships (requester, addressee) values (me, target) on conflict do nothing;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;


-- ----------------------------------------------------------------------------
-- 4. Fil d'activité, réactions, commentaires
-- ----------------------------------------------------------------------------
--   Écrit par le site de chacun pour lui-même (jamais pendant un import) :
--   rated (a noté), started (a commencé), finished (a terminé une série),
--   season (a terminé une saison), goal (a atteint un objectif).
create table if not exists public.activity (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('rated', 'started', 'finished', 'season', 'goal')),
  source      text check (source is null or length(source) <= 20),
  source_id   text check (source_id is null or length(source_id) <= 100),
  type        text check (type is null or type in ('film', 'serie')),
  title       text check (title is null or length(title) <= 300),
  poster_url  text check (poster_url is null or length(poster_url) <= 1000),
  season      integer,
  rating      smallint check (rating is null or rating between 1 and 5),
  detail      text check (detail is null or length(detail) <= 300),
  created_at  timestamptz not null default now()
);
create unique index if not exists activity_once on public.activity
  (user_id, kind, coalesce(source, ''), coalesce(source_id, ''), coalesce(season, -1), coalesce(detail, ''));
create index if not exists activity_recent on public.activity (user_id, created_at desc);

create table if not exists public.activity_reactions (
  activity_id  bigint not null references public.activity (id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  emoji        text not null check (emoji in ('❤️', '🔥', '😂', '😮', '👏', '🍿')),
  created_at   timestamptz not null default now(),
  primary key (activity_id, user_id)
);
create table if not exists public.activity_comments (
  id           bigint generated always as identity primary key,
  activity_id  bigint not null references public.activity (id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body         text not null check (length(trim(body)) between 1 and 500),
  created_at   timestamptz not null default now()
);
create index if not exists activity_comments_by on public.activity_comments (activity_id, created_at);

alter table public.activity           enable row level security;
alter table public.activity_reactions enable row level security;
alter table public.activity_comments  enable row level security;
grant select, insert, delete on public.activity to authenticated;
grant select, insert, update, delete on public.activity_reactions to authenticated;
grant select, insert, delete on public.activity_comments to authenticated;

/** Puis-je voir cette activité ? (la mienne, ou celle d'un ami / d'une personne suivie qui partage son activité) */
create or replace function public.can_see_activity(aid bigint) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.activity a where a.id = aid
    and (a.user_id = auth.uid() or public.can_see(a.user_id, auth.uid(), 'activity')))
$$;
revoke all on function public.can_see_activity(bigint) from public, anon;
grant execute on function public.can_see_activity(bigint) to authenticated;

drop policy if exists "activité : voir" on public.activity;
create policy "activité : voir" on public.activity for select to authenticated
  using ((select auth.uid()) = user_id or public.can_see(user_id, (select auth.uid()), 'activity'));
drop policy if exists "activité : écrire la sienne" on public.activity;
create policy "activité : écrire la sienne" on public.activity for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "activité : effacer la sienne" on public.activity;
create policy "activité : effacer la sienne" on public.activity for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "réactions : voir" on public.activity_reactions;
create policy "réactions : voir" on public.activity_reactions for select to authenticated
  using (public.can_see_activity(activity_id));
drop policy if exists "réactions : la mienne" on public.activity_reactions;
create policy "réactions : la mienne" on public.activity_reactions for insert to authenticated
  with check ((select auth.uid()) = user_id and public.can_see_activity(activity_id));
drop policy if exists "réactions : changer la mienne" on public.activity_reactions;
create policy "réactions : changer la mienne" on public.activity_reactions for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id and public.can_see_activity(activity_id));
drop policy if exists "réactions : retirer la mienne" on public.activity_reactions;
create policy "réactions : retirer la mienne" on public.activity_reactions for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "commentaires : voir" on public.activity_comments;
create policy "commentaires : voir" on public.activity_comments for select to authenticated
  using (public.can_see_activity(activity_id));
drop policy if exists "commentaires : écrire" on public.activity_comments;
create policy "commentaires : écrire" on public.activity_comments for insert to authenticated
  with check ((select auth.uid()) = user_id and public.can_see_activity(activity_id));
drop policy if exists "commentaires : effacer" on public.activity_comments;
create policy "commentaires : effacer" on public.activity_comments for delete to authenticated
  using ((select auth.uid()) = user_id
         or exists (select 1 from public.activity a where a.id = activity_id and a.user_id = (select auth.uid())));

/**
 * Fil des amis (et des personnes suivies) : 30 derniers jours, 60 au plus,
 * avec réactions et nombre de commentaires.
 */
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_feed(timestamptz);
create or replace function public.friends_feed(before timestamptz default null)
returns table (id bigint, user_id uuid, pseudo text, kind text, source text, source_id text, type text, title text,
               poster_url text, season integer, rating smallint, detail text, created_at timestamptz,
               reactions jsonb, my_reaction text, comments integer)
  language sql stable security definer set search_path = '' as $$
  with people as (
    select distinct x.id from (
      select case when f.requester = auth.uid() then f.addressee else f.requester end as id
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
      union select fo.followee from public.follows fo where fo.follower = auth.uid()) x
    where public.can_see(x.id, auth.uid(), 'activity')
  )
  select a.id, a.user_id, p.pseudo, a.kind, a.source, a.source_id, a.type, a.title, a.poster_url, a.season,
    case when public.can_see(a.user_id, auth.uid(), 'notes') then a.rating end, a.detail, a.created_at,
    coalesce((select jsonb_object_agg(r.emoji, r.n) from (select emoji, count(*) n from public.activity_reactions where activity_id = a.id group by emoji) r), '{}'::jsonb),
    (select r.emoji from public.activity_reactions r where r.activity_id = a.id and r.user_id = auth.uid()),
    (select count(*)::integer from public.activity_comments c where c.activity_id = a.id)
  from public.activity a
  join people on people.id = a.user_id
  left join public.profiles p on p.user_id = a.user_id
  where a.created_at > now() - interval '30 days' and (before is null or a.created_at < before)
  order by a.created_at desc
  limit 60
$$;
revoke all on function public.friends_feed(timestamptz) from public, anon;
grant execute on function public.friends_feed(timestamptz) to authenticated;

/** Commentaires d'une activité (avec les pseudos). */
create or replace function public.activity_thread(aid bigint)
returns table (id bigint, user_id uuid, pseudo text, body text, created_at timestamptz, mine boolean)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.user_id, p.pseudo, c.body, c.created_at, c.user_id = auth.uid()
  from public.activity_comments c left join public.profiles p on p.user_id = c.user_id
  where c.activity_id = aid and public.can_see_activity(aid)
  order by c.created_at
  limit 200
$$;
revoke all on function public.activity_thread(bigint) from public, anon;
grant execute on function public.activity_thread(bigint) to authenticated;

-- Anciennes fonctions de la V4 : elles suivent maintenant les choix par ami.
create or replace function public.friends_ratings(work_source text, work_id text) returns table (pseudo text, rating smallint, comment text, watched_on date)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, r.rating, case when public.can_see(i.user_id, auth.uid(), 'comments') then r.comment end, r.watched_on
  from public.items i
  join public.ratings r on r.item_id = i.id and r.season is null and r.episode is null and r.rating is not null
  join public.profiles p on p.user_id = i.user_id
  where i.source = work_source and i.source_id = work_id
    and i.user_id <> auth.uid() and public.are_friends(auth.uid(), i.user_id)
    and public.can_see(i.user_id, auth.uid(), 'notes')
$$;
revoke all on function public.friends_ratings(text, text) from public, anon;
grant execute on function public.friends_ratings(text, text) to authenticated;

create or replace function public.friends_activity() returns table (pseudo text, title text, type text, source text, source_id text, poster_url text, rating smallint, season integer, updated_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, i.title, i.type, i.source, i.source_id, i.poster_url, r.rating, r.season, r.updated_at
  from public.ratings r
  join public.items i on i.id = r.item_id
  join public.profiles p on p.user_id = r.user_id
  where r.user_id <> auth.uid() and public.are_friends(auth.uid(), r.user_id)
    and public.can_see(r.user_id, auth.uid(), 'notes')
    and r.rating is not null and r.episode is null and r.updated_at > now() - interval '30 days'
  order by r.updated_at desc limit 40
$$;
revoke all on function public.friends_activity() from public, anon;
grant execute on function public.friends_activity() to authenticated;


-- ----------------------------------------------------------------------------
-- 5. Objectifs personnalisés et défis entre amis
-- ----------------------------------------------------------------------------
--   kind   : films, series (terminées), episodes, minutes, genre (œuvres d'un genre)
--   period : day, week, month, year
--   progress : dernier état calculé par le site (js/stats/core.js), pour le
--              profil vu par un ami et le rappel « plus que 3 jours » :
--              { "period": "2026-12", "done": 7, "target": 10, "streak": 3, "at": "…" }
create table if not exists public.goals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind         text not null check (kind in ('films', 'series', 'episodes', 'minutes', 'genre')),
  genre        text check (genre is null or length(genre) <= 60),
  period       text not null check (period in ('day', 'week', 'month', 'year')),
  target       integer not null check (target between 1 and 100000),
  title        text check (title is null or length(title) <= 80),
  visible      boolean not null default false,          -- visible par mes amis (si « objectifs » est partagé)
  progress     jsonb check (progress is null or pg_column_size(progress) <= 2000),
  created_at   timestamptz not null default now(),
  archived_at  timestamptz,
  check (kind <> 'genre' or genre is not null)
);
create index if not exists goals_by_user on public.goals (user_id);
alter table public.goals enable row level security;
grant select, insert, update, delete on public.goals to authenticated;
drop policy if exists "objectifs : les miens" on public.goals;
create policy "objectifs : les miens" on public.goals for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table if not exists public.challenges (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (length(title) between 1 and 80),
  kind        text not null check (kind in ('films', 'series', 'episodes', 'minutes', 'genre')),
  genre       text check (genre is null or length(genre) <= 60),
  starts_on   date not null,
  ends_on     date not null,
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 366)
);
create table if not exists public.challenge_members (
  challenge_id  uuid not null references public.challenges (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  status        text not null default 'invited' check (status in ('invited', 'joined')),
  score         integer not null default 0 check (score >= 0),
  score_at      timestamptz,
  primary key (challenge_id, user_id)
);
alter table public.challenges        enable row level security;
alter table public.challenge_members enable row level security;
grant select, insert, update, delete on public.challenges to authenticated;
grant select, insert, update, delete on public.challenge_members to authenticated;

create or replace function public.in_challenge(cid uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.challenge_members m where m.challenge_id = cid and m.user_id = auth.uid())
      or exists (select 1 from public.challenges c where c.id = cid and c.owner = auth.uid())
$$;
revoke all on function public.in_challenge(uuid) from public, anon;
grant execute on function public.in_challenge(uuid) to authenticated;

drop policy if exists "défis : voir" on public.challenges;
create policy "défis : voir" on public.challenges for select to authenticated using ((select auth.uid()) = owner or public.in_challenge(id));
drop policy if exists "défis : créer" on public.challenges;
create policy "défis : créer" on public.challenges for insert to authenticated with check ((select auth.uid()) = owner);
drop policy if exists "défis : modifier" on public.challenges;
create policy "défis : modifier" on public.challenges for update to authenticated using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
drop policy if exists "défis : supprimer" on public.challenges;
create policy "défis : supprimer" on public.challenges for delete to authenticated using ((select auth.uid()) = owner);

drop policy if exists "participants : voir" on public.challenge_members;
create policy "participants : voir" on public.challenge_members for select to authenticated using (public.in_challenge(challenge_id));
-- le créateur s'inscrit lui-même et invite seulement ses amis
drop policy if exists "participants : inviter" on public.challenge_members;
create policy "participants : inviter" on public.challenge_members for insert to authenticated
  with check (exists (select 1 from public.challenges c where c.id = challenge_id and c.owner = (select auth.uid()))
    and (user_id = (select auth.uid()) or public.are_friends((select auth.uid()), user_id)));
-- chacun ne change que SA ligne (accepter, son score)
drop policy if exists "participants : ma ligne" on public.challenge_members;
create policy "participants : ma ligne" on public.challenge_members for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "participants : quitter" on public.challenge_members;
create policy "participants : quitter" on public.challenge_members for delete to authenticated
  using ((select auth.uid()) = user_id
         or exists (select 1 from public.challenges c where c.id = challenge_id and c.owner = (select auth.uid())));

/** Mes défis, avec le classement (pseudos et scores). */
create or replace function public.my_challenges()
returns table (id uuid, owner uuid, title text, kind text, genre text, starts_on date, ends_on date, my_status text, members jsonb)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.owner, c.title, c.kind, c.genre, c.starts_on, c.ends_on,
    (select m.status from public.challenge_members m where m.challenge_id = c.id and m.user_id = auth.uid()),
    coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'pseudo', p.pseudo, 'status', m.status, 'score', m.score, 'score_at', m.score_at)
                               order by m.score desc, p.pseudo)
      from public.challenge_members m left join public.profiles p on p.user_id = m.user_id where m.challenge_id = c.id), '[]'::jsonb)
  from public.challenges c
  where public.in_challenge(c.id) and c.ends_on > current_date - 60
  order by c.ends_on desc
$$;
revoke all on function public.my_challenges() from public, anon;
grant execute on function public.my_challenges() to authenticated;


-- ----------------------------------------------------------------------------
-- 6. Profil complet et vue détaillée d'une œuvre chez un ami
-- ----------------------------------------------------------------------------
/** Séries d'un utilisateur avec leur avancement (saison → [épisodes connus, épisodes vus]). */
create or replace function public.series_progress(uid uuid)
returns table (source text, source_id text, title text, year integer, poster_url text, status text,
               seasons jsonb, last_season integer, last_episode integer, touched date, finished boolean)
  language sql stable security definer set search_path = '' as $$
  with seen as (
    select r.item_id, r.season, count(*) as n, max(r.episode) as last_ep,
           max(coalesce(r.watched_on, r.created_at::date)) as touched
    from public.ratings r
    where r.user_id = uid and r.episode is not null and r.season > 0
    group by r.item_id, r.season
  ), per_item as (
    select s.item_id, max(s.season) as last_season, max(s.touched) as touched,
           jsonb_object_agg(s.season::text, s.n) as seen
    from seen s group by s.item_id
  )
  select i.source, i.source_id, i.title, i.year, i.poster_url, i.status,
    coalesce((select jsonb_object_agg(m.key, jsonb_build_array(jsonb_array_length(m.value), coalesce((pi.seen ->> m.key)::int, 0)))
              from jsonb_each(case when jsonb_typeof(i.seasons_meta) = 'object' then i.seasons_meta else '{}'::jsonb end) m
              where m.key ~ '^[0-9]+$' and m.key::int > 0 and jsonb_typeof(m.value) = 'array'), '{}'::jsonb),
    pi.last_season,
    (select s.last_ep from seen s where s.item_id = i.id and s.season = pi.last_season),
    pi.touched,
    -- terminée : toutes les saisons connues entièrement vues
    coalesce((select bool_and(coalesce((pi.seen ->> m.key)::int, 0) >= jsonb_array_length(m.value))
              from jsonb_each(case when jsonb_typeof(i.seasons_meta) = 'object' then i.seasons_meta else '{}'::jsonb end) m
              where m.key ~ '^[0-9]+$' and m.key::int > 0 and jsonb_typeof(m.value) = 'array'), false)
  from per_item pi join public.items i on i.id = pi.item_id
  where i.user_id = uid and i.type = 'serie'
  order by pi.touched desc nulls last
  limit 80
$$;
revoke all on function public.series_progress(uuid) from public, anon, authenticated;

/**
 * Le profil de `target` tel que je peux le voir.
 *   as_viewer (aperçu, seulement pour MON profil) :
 *     null → ce que je vois moi-même (tout) ;
 *     '00000000-0000-0000-0000-000000000000' → un ami qui suit le réglage commun ;
 *     <id d'un ami> → ce que voit cet ami précis.
 */
create or replace function public.profile_view(target uuid, as_viewer uuid default null) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  me uuid := auth.uid(); p public.profiles; sh jsonb; rel text; out jsonb; preview boolean := as_viewer is not null;
  default_viewer constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if me is null or target is null then return null; end if;
  if preview and target <> me then return null; end if;
  if public.is_banned(target) and target <> me then return null; end if;
  select * into p from public.profiles where user_id = target;

  if not preview then
    sh := public.effective_shares(target, me);
    rel := case when target = me then 'self'
                when public.are_friends(target, me) then 'friend'
                when exists (select 1 from public.follows where follower = me and followee = target) then 'follower'
                else 'none' end;
  elsif as_viewer = default_viewer then
    sh := public.all_shares(false) || public.default_shares(me); rel := 'friend';
  else
    if not public.are_friends(me, as_viewer) then return null; end if;
    sh := public.effective_shares(me, as_viewer); rel := 'friend';
  end if;

  if rel = 'none' then
    -- inconnu : rien, sauf le pseudo si la personne se laisse trouver (et le bouton « Suivre » si permis)
    if p.user_id is null or public.is_blocked(target, me) or not (p.discoverable or exists (
         select 1 from public.friendships f where (f.requester = me and f.addressee = target) or (f.requester = target and f.addressee = me))) then
      return null;
    end if;
    return jsonb_build_object('user_id', target, 'pseudo', p.pseudo, 'relation', rel, 'shares', sh,
      'can_follow', p.allow_follow and not public.is_blocked(target, me),
      'request', (select case when f.requester = me then 'envoyee' else 'recue' end from public.friendships f
                  where f.status = 'pending' and ((f.requester = me and f.addressee = target) or (f.requester = target and f.addressee = me)) limit 1));
  end if;

  out := jsonb_build_object('user_id', target, 'pseudo', p.pseudo, 'relation', rel, 'preview', preview, 'shares', sh,
    'since', (select (u.created_at at time zone 'Europe/Paris')::date from auth.users u where u.id = target),
    'fav_film', p.fav_film, 'fav_serie', p.fav_serie,
    'can_follow', coalesce(p.allow_follow, false),
    'chosen', case when rel = 'friend' and not preview then exists (select 1 from public.friend_shares s where s.owner = me and s.friend = target) end);
  if rel = 'self' and not preview then
    out := out || jsonb_build_object('defaults', public.all_shares(false) || public.default_shares(me),
      'discoverable', coalesce(p.discoverable, true), 'allow_follow', coalesce(p.allow_follow, false),
      'friends', (select count(*) from public.friendships f where f.status = 'accepted' and me in (f.requester, f.addressee)),
      'followers', (select count(*) from public.follows f where f.followee = me));
  end if;

  if (sh ->> 'stats')::boolean then
    out := out || jsonb_build_object('stats', jsonb_build_object(
      'films', (select count(distinct r.item_id) from public.ratings r join public.items i on i.id = r.item_id where r.user_id = target and i.type = 'film'),
      'series', (select count(distinct r.item_id) from public.ratings r join public.items i on i.id = r.item_id where r.user_id = target and i.type = 'serie'),
      'episodes', (select count(*) from public.ratings r where r.user_id = target and r.episode is not null),
      'average', (select round(avg(r.rating)::numeric, 2) from public.ratings r where r.user_id = target and r.rating is not null),
      'badges', coalesce((select jsonb_agg(jsonb_build_object('badge', b.badge, 'earned_at', b.earned_at) order by b.earned_at desc)
                          from (select * from public.user_badges where user_id = target order by earned_at desc limit 6) b), '[]'::jsonb)));
  end if;

  if (sh ->> 'progress')::boolean or (sh ->> 'recent')::boolean then
    out := out || jsonb_build_object('series', coalesce((select jsonb_agg(jsonb_build_object(
        'source', s.source, 'source_id', s.source_id, 'type', 'serie', 'title', s.title, 'year', s.year, 'poster_url', s.poster_url,
        'status', s.status, 'seasons', s.seasons, 'last_season', s.last_season, 'last_episode', s.last_episode,
        'touched', s.touched, 'finished', s.finished,
        'rating', case when (sh ->> 'notes')::boolean then (select r.rating from public.ratings r join public.items i on i.id = r.item_id
                    where r.user_id = target and i.source = s.source and i.source_id = s.source_id and r.season is null and r.episode is null) end))
      from public.series_progress(target) s
      where (s.finished and (sh ->> 'recent')::boolean) or (not s.finished and (sh ->> 'progress')::boolean)), '[]'::jsonb));
  end if;

  if (sh ->> 'recent')::boolean then
    out := out || jsonb_build_object('recent_films', coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('source', i.source, 'source_id', i.source_id, 'type', i.type, 'title', i.title, 'year', i.year,
        'poster_url', i.poster_url, 'watched_on', r.watched_on,
        'rating', case when (sh ->> 'notes')::boolean then r.rating end) as x
      from public.ratings r join public.items i on i.id = r.item_id
      where r.user_id = target and i.type = 'film' and r.season is null and r.episode is null
      order by r.watched_on desc nulls last, r.updated_at desc limit 12) t), '[]'::jsonb));
  end if;

  if (sh ->> 'notes')::boolean then
    out := out || jsonb_build_object('notes', coalesce((select jsonb_agg(x order by x->>'updated_at' desc) from (
      select jsonb_build_object('source', i.source, 'source_id', i.source_id, 'type', i.type, 'title', i.title, 'year', i.year,
        'poster_url', i.poster_url, 'genres', i.genres, 'rating', r.rating,
        'comment', case when (sh ->> 'comments')::boolean then r.comment end, 'watched_on', r.watched_on, 'updated_at', r.updated_at) as x
      from public.ratings r join public.items i on i.id = r.item_id
      where r.user_id = target and r.rating is not null and r.season is null and r.episode is null
      order by r.updated_at desc limit 500) t), '[]'::jsonb));
  end if;

  if (sh ->> 'watchlist')::boolean then
    out := out || jsonb_build_object('watchlist', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'source_id', i.source_id, 'type', i.type,
        'title', i.title, 'year', i.year, 'poster_url', i.poster_url) order by w.added_at desc)
      from public.watchlist w join public.items i on i.id = w.item_id where w.user_id = target), '[]'::jsonb));
  end if;

  if (sh ->> 'goals')::boolean then
    out := out || jsonb_build_object('goals', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'genre', g.genre,
        'period', g.period, 'target', g.target, 'title', g.title, 'progress', g.progress) order by g.created_at)
      from public.goals g where g.user_id = target and g.archived_at is null and (g.visible or target = me and not preview)), '[]'::jsonb));
  end if;

  if (sh ->> 'lists')::boolean then
    out := out || jsonb_build_object('lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'emoji', l.emoji,
        'description', l.description, 'token', l.share_token,
        'count', (select count(*) from public.list_items li where li.list_id = l.id),
        'posters', (select coalesce(jsonb_agg(li.poster_url), '[]'::jsonb) from (select poster_url from public.list_items where list_id = l.id and poster_url is not null order by position, id limit 3) li))
        order by l.updated_at desc)
      from public.lists l where l.user_id = target and l.visibility = 'link'), '[]'::jsonb));
  end if;

  if (sh ->> 'activity')::boolean then
    out := out || jsonb_build_object('activity', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'source', a.source,
        'source_id', a.source_id, 'type', a.type, 'title', a.title, 'poster_url', a.poster_url, 'season', a.season,
        'rating', case when (sh ->> 'notes')::boolean then a.rating end, 'detail', a.detail, 'created_at', a.created_at) order by a.created_at desc)
      from (select * from public.activity where user_id = target order by created_at desc limit 20) a), '[]'::jsonb));
  end if;
  return out;
end $$;
revoke all on function public.profile_view(uuid, uuid) from public, anon;
grant execute on function public.profile_view(uuid, uuid) to authenticated;

/**
 * Ce qu'un ami a fait d'une œuvre (vue détaillée depuis son profil) :
 * la fiche telle qu'il l'a enregistrée + ses notes œuvre / saisons / épisodes,
 * chaque détail seulement s'il le partage avec moi. null = rien de visible.
 */
create or replace function public.friend_work(target uuid, work_source text, work_id text) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); sh jsonb; it public.items; notes boolean; seen boolean;
begin
  if me is null or target is null or target = me then return null; end if;
  sh := public.effective_shares(target, me);
  notes := (sh ->> 'notes')::boolean;
  seen := (sh ->> 'progress')::boolean or (sh ->> 'recent')::boolean;
  if not (notes or seen or (sh ->> 'watchlist')::boolean) then return null; end if;
  select * into it from public.items where user_id = target and source = work_source and source_id = work_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'pseudo', (select pseudo from public.profiles where user_id = target),
    'shares', sh,
    'item', jsonb_build_object('source', it.source, 'source_id', it.source_id, 'type', it.type, 'title', it.title, 'year', it.year,
      'countries', it.countries, 'genres', it.genres, 'poster_url', it.poster_url, 'summary_fr', it.summary_fr,
      'summary_original', it.summary_original, 'runtime', it.runtime, 'seasons_meta', it.seasons_meta),
    'in_watchlist', case when (sh ->> 'watchlist')::boolean then exists (select 1 from public.watchlist w where w.user_id = target and w.item_id = it.id) end,
    'ratings', case when notes or seen then coalesce((select jsonb_agg(jsonb_build_object('season', r.season, 'episode', r.episode,
        'rating', case when notes then r.rating end,
        'comment', case when (sh ->> 'comments')::boolean then r.comment end,
        'watched_on', case when seen or notes then r.watched_on end) order by r.season nulls first, r.episode nulls first)
      from public.ratings r where r.user_id = target and r.item_id = it.id and (seen or (r.rating is not null))), '[]'::jsonb) else '[]'::jsonb end);
end $$;
revoke all on function public.friend_work(uuid, text, text) from public, anon;
grant execute on function public.friend_work(uuid, text, text) to authenticated;

/** L'ancienne page d'un ami (V4) passe par les mêmes règles. */
create or replace function public.friend_view(friend uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if auth.uid() is null or not public.are_friends(auth.uid(), friend) then return null; end if;
  v := public.profile_view(friend);
  return v;
end $$;
revoke all on function public.friend_view(uuid) from public, anon;
grant execute on function public.friend_view(uuid) to authenticated;


-- ----------------------------------------------------------------------------
-- 7. « Tes amis ont adoré »
-- ----------------------------------------------------------------------------
--   Œuvres notées 4 ou 5★ par mes amis (qui partagent leurs notes avec moi),
--   que je n'ai pas vues. Compatibilité = 100 − 25 × écart moyen de nos notes
--   sur les œuvres notées en commun (60 % s'il n'y en a pas).
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_loved();
create or replace function public.friends_loved()
returns table (source text, source_id text, type text, title text, year integer, poster_url text, genres text[], fans jsonb, score numeric)
  language sql stable security definer set search_path = '' as $$
  with friends as (
    select case when f.requester = auth.uid() then f.addressee else f.requester end as id
    from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
  ), sharing as (
    select fr.id from friends fr where public.can_see(fr.id, auth.uid(), 'notes')
  ), work_notes as (   -- notes d'œuvres entières (moi + amis qui partagent)
    select r.user_id, i.source, i.source_id, r.rating, i.type, i.title, i.year, i.poster_url, i.genres
    from public.ratings r join public.items i on i.id = r.item_id
    where r.season is null and r.episode is null and r.rating is not null
      and (r.user_id = auth.uid() or r.user_id in (select id from sharing))
  ), compat as (   -- compatibilité avec chaque ami
    select s.id, greatest(0, least(100, coalesce(round(100 - 25 * avg(abs(f.rating - m.rating))), 60)))::numeric as pct
    from sharing s
    left join (work_notes f join work_notes m on m.user_id = auth.uid() and m.source = f.source and m.source_id = f.source_id)
      on f.user_id = s.id
    group by s.id
  ), seen as (   -- tout ce que j'ai déjà vu ou noté
    select distinct i.source, i.source_id from public.items i join public.ratings r on r.item_id = i.id where i.user_id = auth.uid()
  )
  select w.source, w.source_id, min(w.type), min(w.title), min(w.year), min(w.poster_url), min(w.genres),
    jsonb_agg(jsonb_build_object('pseudo', p.pseudo, 'user_id', w.user_id, 'rating', w.rating, 'compat', c.pct) order by w.rating desc, c.pct desc),
    round(sum((w.rating - 3) * c.pct / 100.0), 2)
  from work_notes w
  join compat c on c.id = w.user_id
  left join public.profiles p on p.user_id = w.user_id
  where w.user_id <> auth.uid() and w.rating >= 4
    and not exists (select 1 from seen s where s.source = w.source and s.source_id = w.source_id)
  group by w.source, w.source_id
  order by 9 desc, count(*) desc
  limit 40
$$;
revoke all on function public.friends_loved() from public, anon;
grant execute on function public.friends_loved() to authenticated;


-- ----------------------------------------------------------------------------
-- 8. Notifications refaites
-- ----------------------------------------------------------------------------
--   notification_prefs : réglages (Tout couper, heures calmes, heure du résumé,
--                        et pour chaque type : activé, fréquence, canal).
--   notifications      : centre de notifications (30 jours) ET file d'attente :
--                        pushed_at vide = pas encore envoyée sur le téléphone.
--                        (user_id, kind, ref) unique = jamais deux fois la même.
--   push_log           : envois sur le téléphone (pour la limite de 3 par jour).
--   Types : series, releases, friends, recaps, goals, system.
create table if not exists public.notification_prefs (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  all_off      boolean not null default false,
  quiet_start  smallint not null default 22 check (quiet_start between 0 and 23),
  quiet_end    smallint not null default 8  check (quiet_end between 0 and 23),
  digest_hour  smallint not null default 18 check (digest_hour between 0 and 23),
  -- { "series": { "on": true, "freq": "immediate", "channel": "push" }, … }
  types        jsonb not null default '{}'::jsonb check (jsonb_typeof(types) = 'object' and pg_column_size(types) <= 4000),
  updated_at   timestamptz not null default now()
);
create table if not exists public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system')),
  ref         text not null check (length(ref) <= 300),
  title       text not null check (length(title) <= 200),
  body        text not null default '' check (length(body) <= 500),
  url         text not null default '#/' check (url ~ '^#/' and length(url) <= 300),
  created_at  timestamptz not null default now(),
  pushed_at   timestamptz,
  read_at     timestamptz,
  unique (user_id, kind, ref)
);
create index if not exists notifications_pending on public.notifications (user_id, created_at) where pushed_at is null and read_at is null;
create table if not exists public.push_log (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users (id) on delete cascade,
  sent_at  timestamptz not null default now(),
  title    text,
  items    integer not null default 1
);
create index if not exists push_log_by_user on public.push_log (user_id, sent_at desc);

alter table public.notification_prefs enable row level security;
alter table public.notifications      enable row level security;
alter table public.push_log           enable row level security;
grant select, insert, update on public.notification_prefs to authenticated;
revoke insert, update on public.notifications from authenticated, anon;   -- (Supabase donne tout par défaut)
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;   -- seulement « lue »
grant select on public.push_log to authenticated;

drop policy if exists "préférences notifs : les miennes" on public.notification_prefs;
create policy "préférences notifs : les miennes" on public.notification_prefs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "notifications : les miennes" on public.notifications;
create policy "notifications : les miennes" on public.notifications for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "notifications : marquer lues" on public.notifications;
create policy "notifications : marquer lues" on public.notifications for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "notifications : effacer" on public.notifications;
create policy "notifications : effacer" on public.notifications for delete to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "envois : les miens" on public.push_log;
create policy "envois : les miens" on public.push_log for select to authenticated using ((select auth.uid()) = user_id);

drop trigger if exists notification_prefs_set_updated_at on public.notification_prefs;
create trigger notification_prefs_set_updated_at before update on public.notification_prefs
  for each row execute function public.set_updated_at();

/** Réglage d'un type pour un utilisateur (valeurs par défaut comprises). */
create or replace function public.notif_pref(uid uuid, kind text) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', true, 'freq', 'immediate', 'channel', 'push')
      || coalesce((select np.types -> kind from public.notification_prefs np where np.user_id = uid and jsonb_typeof(np.types -> kind) = 'object'), '{}'::jsonb)
$$;
revoke all on function public.notif_pref(uuid, text) from public, anon, authenticated;
grant execute on function public.notif_pref(uuid, text) to service_role;

/**
 * Ajoute une notification (si ce type est activé). Une même (kind, ref) n'est
 * jamais créée deux fois. Utilisée par les déclencheurs ci-dessous et par la
 * fonction d'envoi (clé serveur) ; pas appelable depuis le site.
 */
create or replace function public.notify(uid uuid, kind text, ref text, title text, body text, url text) returns boolean
  language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare n integer;
begin
  if uid is null or not coalesce((public.notif_pref(uid, kind) ->> 'on')::boolean, true) then return false; end if;
  insert into public.notifications (user_id, kind, ref, title, body, url)
  values (uid, kind, left(ref, 300), left(title, 200), left(coalesce(body, ''), 500), coalesce(nullif(url, ''), '#/'))
  on conflict on constraint notifications_user_id_kind_ref_key do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.notify(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.notify(uuid, text, text, text, text, text) to service_role;

/**
 * Le site peut s'envoyer UNE sorte de notification à lui-même : « objectif
 * atteint » (calculé par le site). Elle est marquée lue tout de suite si
 * l'animation a déjà été vue sur l'appareil (seen = vrai).
 */
create or replace function public.notify_goal(goal uuid, period text, title text, body text, seen boolean default true) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.goals g where g.id = goal and g.user_id = auth.uid()) then return; end if;
  if public.notify(auth.uid(), 'goals', 'reached:' || goal || ':' || left(period, 20), title, body, '#/objectifs') and seen then
    update public.notifications set read_at = now(), pushed_at = now()
    where user_id = auth.uid() and kind = 'goals' and ref = 'reached:' || goal || ':' || left(period, 20);
  end if;
end $$;
revoke all on function public.notify_goal(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.notify_goal(uuid, text, text, text, boolean) to authenticated;

/** Pseudo d'un utilisateur (pour les textes des notifications). */
create or replace function public.pseudo_of(uid uuid) returns text
  language sql stable security definer set search_path = '' as $$
  select coalesce((select pseudo from public.profiles where user_id = uid), 'Quelqu’un')
$$;
revoke all on function public.pseudo_of(uuid) from public, anon, authenticated;

-- Amis : demande reçue, demande acceptée (jamais pour ma propre action).
create or replace function public.notify_friendship() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    perform public.notify(new.addressee, 'friends', 'demande:' || new.requester || ':' || to_char(new.created_at, 'YYYYMMDDHH24MISS'),
      'Nouvelle demande d’ami', public.pseudo_of(new.requester) || ' veut devenir ton ami.', '#/amis');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    perform public.notify(new.requester, 'friends', 'acceptee:' || new.addressee || ':' || to_char(now(), 'YYYYMMDD'),
      'Demande acceptée', public.pseudo_of(new.addressee) || ' a accepté ta demande d’ami.', '#/profil/' || new.addressee);
    -- la demande reçue est réglée : plus besoin de la signaler
    update public.notifications set read_at = coalesce(read_at, now())
    where user_id = new.addressee and kind = 'friends' and ref like 'demande:' || new.requester || ':%';
  end if;
  return new;
end $$;
drop trigger if exists friendships_notify on public.friendships;
create trigger friendships_notify after insert or update on public.friendships for each row execute function public.notify_friendship();

-- Fil : un ami a terminé une série ou noté une œuvre que j'ai aussi (liste à voir ou collection).
create or replace function public.notify_activity() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare f record; who text;
begin
  if new.kind not in ('finished', 'rated') or new.source is null then return new; end if;
  who := public.pseudo_of(new.user_id);
  for f in
    select distinct i.user_id as id, exists (select 1 from public.watchlist w where w.item_id = i.id) as wanted
    from public.items i
    where i.source = new.source and i.source_id = new.source_id and i.user_id <> new.user_id
      and public.can_see(new.user_id, i.user_id, 'activity')
      and (exists (select 1 from public.watchlist w where w.item_id = i.id) or exists (select 1 from public.ratings r where r.item_id = i.id))
  loop
    perform public.notify(f.id, 'friends', 'activite:' || new.id,
      case when new.kind = 'finished' then who || ' a terminé ' || new.title
           else who || ' a noté ' || new.title || case when new.rating is not null and public.can_see(new.user_id, f.id, 'notes') then ' ' || new.rating || '★' else '' end end,
      case when f.wanted then 'C’est dans ta liste à voir.' else 'Tu l’as aussi dans ta collection.' end,
      '#/profil/' || new.user_id || '/oeuvre/' || new.source || '/' || new.source_id);
  end loop;
  return new;
end $$;
drop trigger if exists activity_notify on public.activity;
create trigger activity_notify after insert on public.activity for each row execute function public.notify_activity();

-- Commentaire sur mon activité.
create or replace function public.notify_comment() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare owner uuid; what text;
begin
  select a.user_id, a.title into owner, what from public.activity a where a.id = new.activity_id;
  if owner is null or owner = new.user_id then return new; end if;
  perform public.notify(owner, 'friends', 'commentaire:' || new.id, public.pseudo_of(new.user_id) || ' a commenté',
    '« ' || left(new.body, 120) || ' »' || case when what is not null then ' (' || what || ')' else '' end, '#/amis?activite=' || new.activity_id);
  return new;
end $$;
drop trigger if exists activity_comments_notify on public.activity_comments;
create trigger activity_comments_notify after insert on public.activity_comments for each row execute function public.notify_comment();

-- Invitation à un défi.
create or replace function public.notify_challenge() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare c public.challenges;
begin
  select * into c from public.challenges where id = new.challenge_id;
  if new.status = 'invited' and new.user_id <> c.owner then
    perform public.notify(new.user_id, 'friends', 'defi:' || new.challenge_id, 'Nouveau défi',
      public.pseudo_of(c.owner) || ' te défie : « ' || c.title || ' ».', '#/objectifs');
  end if;
  return new;
end $$;
drop trigger if exists challenge_members_notify on public.challenge_members;
create trigger challenge_members_notify after insert on public.challenge_members for each row execute function public.notify_challenge();

-- Reprise des anciens réglages (V4) : types cochés et heure choisie.
insert into public.notification_prefs (user_id, digest_hour, types)
select s.user_id,
  least(23, greatest(0, coalesce((s.prefs -> 'notify' ->> 'hour')::int, 18))),
  jsonb_build_object(
    'series',   jsonb_build_object('on', coalesce((s.prefs -> 'notify' ->> 'episodes')::boolean, false)),
    'releases', jsonb_build_object('on', coalesce((s.prefs -> 'notify' ->> 'cinema')::boolean, false)),
    'recaps',   jsonb_build_object('on', coalesce((s.prefs -> 'notify' ->> 'recap')::boolean, false)))
from public.user_settings s
where jsonb_typeof(s.prefs -> 'notify') = 'object'
on conflict (user_id) do nothing;

-- Historique : les notifications déjà envoyées par la V4 apparaissent dans le centre.
insert into public.notifications (user_id, kind, ref, title, body, url, created_at, pushed_at, read_at)
select ns.user_id,
  case ns.kind when 'episode' then 'series' when 'cinema' then 'releases' else 'recaps' end,
  ns.ref, case ns.kind when 'episode' then 'Nouvel épisode' when 'cinema' then 'Sortie au cinéma' else 'Ton récap est prêt' end,
  '', case ns.kind when 'recap' then '#/recaps' else '#/' end, ns.sent_at, ns.sent_at, ns.sent_at
from public.notifications_sent ns
where ns.kind in ('episode', 'cinema', 'recap') and ns.sent_at > now() - interval '30 days'
on conflict (user_id, kind, ref) do nothing;

/** Ménage quotidien : centre de notifications limité à 30 jours. */
create or replace function public.purge_notifications() returns void
  language sql security definer set search_path = '' as $$
  delete from public.notifications where created_at < now() - interval '30 days';
  delete from public.push_log where sent_at < now() - interval '60 days';
  delete from public.rate_limits where window_start < now() - interval '1 day';
$$;
revoke all on function public.purge_notifications() from public, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 9. Temps réel : centre de notifications et fil des amis
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
      alter publication supabase_realtime add table public.notifications;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'activity') then
      alter publication supabase_realtime add table public.activity;
    end if;
  end if;
end $$;


-- ----------------------------------------------------------------------------
-- 10. Tâches planifiées : ménage quotidien, notifications toutes les 15 minutes
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'macinetheque-menage-notifs';
    perform cron.schedule('macinetheque-menage-notifs', '40 3 * * *', 'select public.purge_notifications()');
    -- la tâche d'envoi existe déjà (supabase/cron_setup.sql) : elle passe à 4 fois par heure
    perform cron.alter_job(jobid, schedule := '2,17,32,47 * * * *') from cron.job where jobname = 'macinetheque-notifications';
  end if;
end $$;

-- Prévient l'API de Supabase que la structure a changé (prise en compte immédiate).
notify pgrst, 'reload schema';

-- Fin du script. Résultat attendu dans Supabase : « Success. No rows returned ».


-- ============================================================================
--  MaCinéthèque — V5, mission 3 : bannissement renforcé.
-- ============================================================================
--  À coller APRÈS supabase/migration_v5_social.sql (mission 2).
--  SQL Editor → Create a new snippet → coller tout ce fichier → Run.
--  Rejouable sans risque : rien n'est supprimé, tes notes ne sont pas touchées.
--
--  Contenu :
--   1. Bannissement : motif facultatif, et un compte suspendu ne peut plus
--      RIEN lire ni écrire, même avec une connexion encore ouverte
--      (vérification avant chaque requête + règle sur toutes les tables).
--   2. Un compte suspendu disparaît pour les autres (amis, listes partagées,
--      liens publics).
--   3. Admin : liste des comptes, avec le motif de bannissement.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Bannissement : motif, et blocage total d'un compte suspendu
-- ----------------------------------------------------------------------------
-- Motif facultatif (visible des admins seulement).
create table if not exists public.account_bans (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  reason    text check (char_length(reason) <= 300),
  banned_at timestamptz not null default now(),
  banned_by text
);
alter table public.account_bans enable row level security;
revoke all on public.account_bans from anon, authenticated;
-- (aucune règle : lu et écrit seulement par les fonctions admin)

alter table public.admin_log add column if not exists detail text;

-- Comptes bannis en V4 avec « infinity » : remplacé par une date lointaine
-- (même effet), pour que Supabase affiche bien « compte suspendu ».
update auth.users set banned_until = '2999-12-31' where banned_until = 'infinity';

/** Suis-je suspendu ? (ne dit rien sur les autres comptes) */
create or replace function public.am_banned() returns boolean
  language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and public.is_banned(auth.uid())
$$;
revoke all on function public.am_banned() from public, anon;
grant execute on function public.am_banned() to authenticated;

-- Vérification AVANT CHAQUE requête envoyée à la base par le site (lecture,
-- écriture, fonction) : un compte suspendu est refusé, même s'il lui reste
-- une connexion ouverte (sinon elle resterait valable jusqu'à une heure).
create or replace function public.check_request() returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare motif text;
begin
  if auth.uid() is not null and public.is_banned(auth.uid()) then
    raise exception 'compte_suspendu' using errcode = '42501', hint = 'Ton compte a été suspendu.';
  end if;
  -- V8 mission 6 : la protection anti-copie, si elle est installée (son SQL est privé : voir la note du projet)
  if to_regprocedure('public.bouclier_refuse()') is not null then
    execute 'select public.bouclier_refuse()' into motif;
    if motif is not null then
      raise sqlstate 'PGRST' using message = '{"code":"42501","message":"acces_refuse"}', detail = '{"status":403,"headers":{}}';
    end if;
  end if;
end $$;
revoke all on function public.check_request() from public;
grant execute on function public.check_request() to anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.check_request';
  end if;
end $$;

-- En plus, sur TOUTES les tables protégées : une règle « restrictive » (elle
-- s'ajoute aux autres) qui ferme tout à un compte suspendu. Elle couvre aussi
-- le temps réel, qui ne passe pas par la vérification ci-dessus.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity loop
    execute format('drop policy if exists "compte suspendu" on public.%I', t.relname);
    execute format('create policy "compte suspendu" on public.%I as restrictive for all to authenticated using (not (select public.am_banned())) with check (not (select public.am_banned()))', t.relname);
  end loop;
end $$;

/** Les actions sur un compte (comme en V4), avec un motif facultatif pour « bannir ». */
drop function if exists public.admin_action(text, uuid);
create or replace function public.admin_action(action text, target uuid, note text default null) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); who text; whom text; perm boolean;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  if target = me then return 'soi_meme'; end if;
  select coalesce(permanent, false) into perm from public.admins where user_id = target;
  if coalesce(perm, false) then return 'permanent'; end if;
  -- un admin ajouté par le propriétaire ne peut ni bannir, ni déconnecter, ni supprimer un autre admin
  if not public.is_permanent_admin() and (exists (select 1 from public.admins where user_id = target)
      or (select raw_app_meta_data ->> 'role' from auth.users where id = target) = 'admin') then return 'reserve_proprietaire'; end if;
  select coalesce(email, 'base') into who from auth.users where id = me;
  note := nullif(left(btrim(coalesce(note, '')), 300), '');
  if action = 'donner_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    insert into public.admins (user_id, granted_by) values (target, me) on conflict (user_id) do nothing;
  elsif action = 'retirer_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    delete from public.admins where user_id = target;
  elsif action = 'bannir' then
    -- une date très lointaine, et pas « infinity » : Supabase ne sait pas lire
    -- « infinity » et la connexion du compte plantait au lieu d'être refusée
    update auth.users set banned_until = '2999-12-31' where id = target;
    delete from auth.sessions where user_id = target;          -- déconnecté de partout
    insert into public.account_bans (user_id, reason, banned_by) values (target, note, coalesce(who, 'base'))
      on conflict (user_id) do update set reason = excluded.reason, banned_at = now(), banned_by = excluded.banned_by;
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
    delete from public.account_bans where user_id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'supprimer' then
    delete from auth.users where id = target;
  else
    return 'action';
  end if;
  insert into public.admin_log (admin, action, target, detail) values (coalesce(who, 'base'), action, whom, case when action = 'bannir' then note end);
  return 'ok';
end $$;
revoke all on function public.admin_action(text, uuid, text) from public, anon;
grant execute on function public.admin_action(text, uuid, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 2. Un compte suspendu disparaît pour les autres
-- ----------------------------------------------------------------------------
-- Plus « ami » de personne tant qu'il est suspendu (profil, notes, listes
-- partagées, fil… tout ce qui dépend de l'amitié se ferme d'un coup). Rien
-- n'est supprimé : tout revient s'il est débanni.
create or replace function public.are_friends(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendships
    where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
    and not public.is_banned(a) and not public.is_banned(b)
$$;

/** L'autre personne d'une demande d'ami est-elle suspendue ? */
create or replace function public.other_is_banned(requester uuid, addressee uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select public.is_banned(case when requester = auth.uid() then addressee else requester end)
$$;
revoke all on function public.other_is_banned(uuid, uuid) from public, anon;
grant execute on function public.other_is_banned(uuid, uuid) to authenticated;

-- Ma liste d'amis et de demandes ne montre plus un compte suspendu.
drop policy if exists "amis : cacher les comptes suspendus" on public.friendships;
create policy "amis : cacher les comptes suspendus" on public.friendships as restrictive for select to authenticated
  using (not public.other_is_banned(requester, addressee));

-- Profil d'une personne qui m'a envoyé une demande : caché si elle est suspendue.
drop policy if exists "profil : lire le sien et ceux des amis" on public.profiles;
create policy "profil : lire le sien et ceux des amis" on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id or public.are_friends((select auth.uid()), user_id)
         or (exists (select 1 from public.friendships f where f.status = 'pending' and ((f.requester = user_id and f.addressee = (select auth.uid())) or (f.addressee = user_id and f.requester = (select auth.uid()))))
             and not public.other_is_banned(user_id, (select auth.uid()))));

-- Lien public d'une liste : ne s'ouvre plus si son auteur est suspendu.
create or replace function public.public_list(token uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', l.name, 'description', l.description, 'emoji', l.emoji,
    'owner', coalesce(p.pseudo, 'Un cinéphile'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('type', i.type, 'title', i.title, 'year', i.year, 'poster_url', i.poster_url, 'source', i.source, 'source_id', i.source_id) order by i.position, i.id)
      from public.list_items i where i.list_id = l.id), '[]'::jsonb))
  from public.lists l left join public.profiles p on p.user_id = l.user_id
  where l.share_token = token and l.visibility = 'link' and not public.is_banned(l.user_id)
$$;


-- ----------------------------------------------------------------------------
-- 3. Admin : liste des comptes, avec le motif de bannissement
-- ----------------------------------------------------------------------------
drop function if exists public.admin_users();
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.admin_users();
create or replace function public.admin_users() returns table (
  id uuid, email text, pseudo text, inscrit_le date, derniere_visite date, visites_30_jours bigint,
  notes bigint, oeuvres bigint, admin boolean, permanent boolean, banni boolean, confirme boolean,
  motif_ban text, banni_le timestamptz)
  language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, p.pseudo, (u.created_at at time zone 'Europe/Paris')::date,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id),
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0),
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null),
    (select count(*) from public.items i where i.user_id = u.id),
    exists (select 1 from public.admins a where a.user_id = u.id),
    coalesce((select a.permanent from public.admins a where a.user_id = u.id), false),
    coalesce(u.banned_until > now(), false),
    u.email_confirmed_at is not null,
    b.reason, b.banned_at
  from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.account_bans b on b.user_id = u.id
  where public.is_admin()
  order by 5 desc nulls last, u.created_at desc
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;


-- Prévient l'API de Supabase que la structure et sa configuration ont changé.
notify pgrst, 'reload schema';
notify pgrst, 'reload config';

-- Fin du script. Résultat attendu dans Supabase : « Success. No rows returned ».


-- ============================================================================
--  MaCinéthèque — V5, audit de sécurité (décembre 2026) : durcissement.
-- ============================================================================
--  À coller APRÈS supabase/migration_v5_admin.sql (V5, mission 3).
--  SQL Editor → Create a new snippet → coller tout ce fichier → Run.
--  Rejouable sans risque : rien n'est supprimé, tes notes ne sont pas touchées.
--
--  Contenu :
--   1. Portes fermées par défaut : les visiteurs non connectés n'ont plus aucun
--      droit sur les tables, les fonctions internes ne sont plus appelables
--      depuis l'API, et toute FUTURE table ou fonction naît fermée.
--   2. Vie privée : un compte ne peut plus demander « A et B sont-ils amis ? »,
--      « A a-t-il bloqué B ? » ou « que partage A avec B ? » pour deux autres
--      personnes.
--   3. Anti-abus : tailles maximales sur tous les textes, nombre maximal de
--      lignes par compte, et limites de fréquence (commentaires, demandes
--      d'amis, caches partagés, journal d'erreurs…). But : qu'un robot ne
--      puisse pas remplir la base gratuite (500 Mo) ni inonder les autres.
--   4. Caches partagés (traductions, acteurs) : on garde (en secret) qui a
--      ajouté quoi, et un compte banni voit ses ajouts effacés.
--   5. Adresses d'images : seulement « https:// ».
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Portes fermées par défaut
-- ----------------------------------------------------------------------------
-- 1a. Un visiteur non connecté (clé publique seule) n'a besoin d'AUCUNE table :
--     le lien public d'une liste, le journal d'erreurs et la clé des
--     notifications passent par des fonctions dédiées.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
-- 1b. Droits techniques inutiles (vider une table d'un coup, déclencheurs…)
revoke truncate, references, trigger on all tables in schema public from authenticated;
-- le compteur anti-abus n'est lu et écrit que par les fonctions
revoke all on public.rate_limits from authenticated;

-- 1c. Les fonctions de déclencheurs ne s'appellent pas depuis l'API
--     (les déclencheurs, eux, continuent de fonctionner).
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.prorettype in ('trigger'::regtype, 'event_trigger'::regtype) loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    exception when others then null; -- fonction créée par Supabase lui-même : on la laisse
    end;
  end loop;
end $$;
-- petite fonction utilitaire : pas pour les visiteurs non connectés
revoke all on function public.all_shares(boolean) from public, anon;
grant execute on function public.all_shares(boolean) to authenticated;

-- 1d. Toute FUTURE table ou fonction créée dans « public » naît fermée aux
--     visiteurs non connectés (il faudra un « grant » explicite si besoin).
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from authenticated;


-- ----------------------------------------------------------------------------
-- 2. Vie privée : pas de questions sur les relations entre deux AUTRES comptes
-- ----------------------------------------------------------------------------
-- Ces fonctions servent aux règles de sécurité, où l'une des deux personnes
-- est toujours celle qui est connectée. Appelées directement avec deux autres
-- identifiants, elles répondent désormais « non ». (Sans connexion = tâches
-- du serveur : réponse complète, comme avant.)
create or replace function public.are_friends(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from a and auth.uid() is distinct from b then false
    else exists (select 1 from public.friendships
      where status = 'accepted' and ((requester = a and addressee = b) or (requester = b and addressee = a)))
      and not public.is_banned(a) and not public.is_banned(b) end
$$;
revoke all on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

create or replace function public.is_blocked(a uuid, b uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from a and auth.uid() is distinct from b then false
    else exists (select 1 from public.blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a)) end
$$;
revoke all on function public.is_blocked(uuid, uuid) from public, anon;
grant execute on function public.is_blocked(uuid, uuid) to authenticated;

create or replace function public.can_see(owner uuid, viewer uuid, category text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from owner and auth.uid() is distinct from viewer then false
    else coalesce((public.effective_shares(owner, viewer) ->> category)::boolean, false) end
$$;
revoke all on function public.can_see(uuid, uuid, text) from public, anon;
grant execute on function public.can_see(uuid, uuid, text) to authenticated;

create or replace function public.other_is_banned(requester uuid, addressee uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null and auth.uid() is distinct from requester and auth.uid() is distinct from addressee then false
    else public.is_banned(case when requester = auth.uid() then addressee else requester end) end
$$;
revoke all on function public.other_is_banned(uuid, uuid) from public, anon;
grant execute on function public.other_is_banned(uuid, uuid) to authenticated;


-- ----------------------------------------------------------------------------
-- 3. Anti-abus
-- ----------------------------------------------------------------------------
-- 3a. Outil commun : « encore permis ? » (compteur par compte, par fenêtre de temps).
--     Sans connexion (serveur, tâches planifiées) : toujours permis.
create or replace function public.rate_hit(p_bucket text, p_max integer, p_window interval) returns boolean
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n integer;
begin
  if me is null then return true; end if;
  insert into public.rate_limits as r (user_id, bucket, window_start, hits) values (me, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update
    set hits = case when r.window_start < now() - p_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning hits into n;
  return n <= p_max;
end $$;
revoke all on function public.rate_hit(text, integer, interval) from public, anon, authenticated;

-- 3b. Outil commun : nombre maximal de lignes par compte (vérifié une fois par
--     envoi, même pour un import de 1 000 lignes d'un coup).
--     Arguments : colonne du propriétaire, maximum, [fenêtre de temps, colonne de date].
--     Ne s'applique qu'aux comptes connectés (jamais au serveur ni à l'éditeur SQL).
create or replace function public.enforce_quota() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  col text := tg_argv[0];
  max_rows integer := tg_argv[1]::integer;
  win interval := nullif(coalesce(tg_argv[2], ''), '')::interval;
  tcol text := coalesce(tg_argv[3], 'created_at');
  who text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return null; end if;
  execute format(
    'select t.%1$I::text from %2$I.%3$I t where t.%1$I in (select distinct n.%1$I from new_rows n)%4$s group by t.%1$I having count(*) > $1 limit 1',
    col, tg_table_schema, tg_table_name,
    case when win is null then '' else format(' and t.%I > now() - $2', tcol) end)
  into who using max_rows, win;
  if who is not null then
    raise exception 'limite_atteinte' using errcode = 'P0001',
      hint = format('Limite atteinte (%s) : réessaie plus tard.', tg_table_name);
  end if;
  return null;
end $$;
revoke all on function public.enforce_quota() from public, anon, authenticated;

-- index utiles aux vérifications ci-dessous
create index if not exists lists_by_user on public.lists (user_id);
create index if not exists challenges_by_owner on public.challenges (owner);
create index if not exists comments_by_user on public.activity_comments (user_id, created_at);
create index if not exists reactions_by_user on public.activity_reactions (user_id, created_at);
create index if not exists push_by_user on public.push_subscriptions (user_id);

-- 3c. Nombre maximal de lignes (très au-dessus d'un usage normal : un import
--     Netflix de 5 000 lignes passe largement).
do $$
declare q record;
begin
  for q in select * from (values
      ('items',                 'user_id',   '20000',  '',            ''),
      ('ratings',               'user_id',   '100000', '',            ''),
      ('watchlist',             'user_id',   '5000',   '',            ''),
      ('lists',                 'user_id',   '200',    '',            ''),
      ('list_items',            'list_id',   '2000',   '',            ''),
      ('list_members',          'list_id',   '100',    '',            ''),
      ('goals',                 'user_id',   '200',    '',            ''),
      ('challenges',            'owner',     '100',    '',            ''),
      ('dismissed_suggestions', 'user_id',   '10000',  '',            ''),
      ('recaps',                'user_id',   '500',    '',            ''),
      ('user_badges',           'user_id',   '500',    '',            ''),
      ('push_subscriptions',    'user_id',   '20',     '',            ''),
      ('follows',               'follower',  '5000',   '',            ''),
      ('blocks',                'blocker',   '5000',   '',            ''),
      -- fréquence : fil des amis, commentaires, réactions
      ('activity',              'user_id',   '500',    '1 day',       'created_at'),
      ('activity_comments',     'user_id',   '20',     '10 minutes',  'created_at'),
      ('activity_reactions',    'user_id',   '1000',   '1 day',       'created_at')
    ) as v(tbl, col, maxi, win, tcol) loop
    if to_regclass('public.' || q.tbl) is null then continue; end if;
    execute format('drop trigger if exists quota_lignes on public.%I', q.tbl);
    execute format('create trigger quota_lignes after insert on public.%I referencing new table as new_rows for each statement execute function public.enforce_quota(%L, %L, %L, %L)',
      q.tbl, q.col, q.maxi, q.win, nullif(q.tcol, ''));
  end loop;
end $$;
-- la date d'ajout est toujours posée par la base (sinon un robot pourrait
-- antidater ses lignes pour passer sous les limites ci-dessus)
create or replace function public.force_created_at() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.created_at := now();
  return new;
end $$;
revoke all on function public.force_created_at() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['activity', 'activity_comments', 'activity_reactions'] loop
    execute format('drop trigger if exists force_created_at on public.%I', t);
    execute format('create trigger force_created_at before insert on public.%I for each row execute function public.force_created_at()', t);
  end loop;
end $$;
-- commentaires : aussi au plus 300 par jour
drop trigger if exists quota_lignes_jour on public.activity_comments;
create trigger quota_lignes_jour after insert on public.activity_comments
  referencing new table as new_rows for each statement execute function public.enforce_quota('user_id', '300', '1 day', 'created_at');

-- 3d. Tailles maximales des textes (les données actuelles sont 10 à 1 000 fois
--     plus petites). « not valid » : vérifié pour tout ce qui est ajouté ou
--     modifié, sans relire l'existant.
do $$
declare c record;
begin
  for c in select * from (values
      ('items', 'items_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (poster_url is null or char_length(poster_url) <= 1000)
        and (summary_fr is null or char_length(summary_fr) <= 20000)
        and (summary_original is null or char_length(summary_original) <= 20000)
        and (wikidata_id is null or char_length(wikidata_id) <= 40)
        and (countries is null or cardinality(countries) <= 60) and (genres is null or cardinality(genres) <= 60)
        and pg_column_size(countries) <= 4000 and pg_column_size(genres) <= 4000
        and (directors is null or pg_column_size(directors) <= 20000)
        and (actors is null or pg_column_size(actors) <= 50000)
        and (seasons_meta is null or pg_column_size(seasons_meta) <= 500000)$c$),
      ('list_items', 'list_items_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (poster_url is null or char_length(poster_url) <= 1000)$c$),
      ('dismissed_suggestions', 'dismissed_taille', $c$char_length(title) <= 500 and char_length(source_id) <= 100
        and (facets is null or pg_column_size(facets) <= 4000)$c$),
      ('user_settings', 'user_settings_taille', $c$(prefs is null or pg_column_size(prefs) <= 20000)
        and (theme is null or pg_column_size(theme) <= 4000)$c$),
      ('suggestions_cache', 'suggestions_taille', $c$pg_column_size(payload) <= 500000
        and (seeds_key is null or char_length(seeds_key) <= 4000)$c$),
      ('recaps', 'recaps_taille', $c$pg_column_size(data) <= 200000 and (signature is null or char_length(signature) <= 500)$c$),
      ('item_cast', 'item_cast_taille', $c$char_length(person_id) <= 40$c$),
      ('push_subscriptions', 'push_taille', $c$char_length(endpoint) <= 1000 and char_length(p256dh) <= 200 and char_length(auth) <= 100$c$),
      ('error_log', 'error_log_taille', $c$char_length(message) <= 500 and (page is null or char_length(page) <= 120)
        and (agent is null or char_length(agent) <= 160)$c$)
    ) as v(tbl, name, rule) loop
    if to_regclass('public.' || c.tbl) is null then continue; end if;
    execute format('alter table public.%I drop constraint if exists %I', c.tbl, c.name);
    execute format('alter table public.%I add constraint %I check (%s) not valid', c.tbl, c.name, c.rule);
  end loop;
end $$;

-- 3e. Demandes d'amis : au plus 100 par jour (en plus des 50 en attente).
create or replace function public.friend_request(target_pseudo text) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if not public.rate_hit('friend_request', 100, interval '1 day') then return 'trop'; end if;
  select user_id into target from public.profiles where lower(pseudo) = lower(trim(target_pseudo));
  if target is null or public.is_blocked(me, target) or public.is_banned(target) then return 'introuvable'; end if;
  if target = me then return 'soi-meme'; end if;
  if public.are_friends(me, target) then return 'deja-amis'; end if;
  -- l'autre m'avait déjà demandé : on accepte directement
  if exists (select 1 from public.friendships where requester = target and addressee = me) then
    update public.friendships set status = 'accepted' where requester = target and addressee = me;
    return 'acceptee';
  end if;
  if (select count(*) from public.friendships where requester = me and status = 'pending') >= 50 then return 'trop'; end if;
  insert into public.friendships (requester, addressee) values (me, target) on conflict do nothing;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;

-- 3f. « Objectif atteint » : au plus 50 notifications par jour (la période est
--     un texte libre : sans limite, un compte pourrait créer des milliers de lignes).
create or replace function public.notify_goal(goal uuid, period text, title text, body text, seen boolean default true) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.goals g where g.id = goal and g.user_id = auth.uid()) then return; end if;
  if not public.rate_hit('notify_goal', 50, interval '1 day') then return; end if;
  if public.notify(auth.uid(), 'goals', 'reached:' || goal || ':' || left(period, 20), title, body, '#/objectifs') and seen then
    update public.notifications set read_at = now(), pushed_at = now()
    where user_id = auth.uid() and kind = 'goals' and ref = 'reached:' || goal || ':' || left(period, 20);
  end if;
end $$;
revoke all on function public.notify_goal(uuid, text, text, text, boolean) from public, anon;
grant execute on function public.notify_goal(uuid, text, text, text, boolean) to authenticated;

-- 3g. Notifications « test » (bouton des réglages) : au plus 10 par heure
--     dans le centre de notifications (chaque test crée une ligne).
create or replace function public.limit_test_notifications() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.ref like 'test:%' and (select count(*) from public.notifications n
      where n.user_id = new.user_id and n.ref like 'test:%' and n.created_at > now() - interval '1 hour') >= 10 then
    return null; -- ignorée sans erreur
  end if;
  return new;
end $$;
revoke all on function public.limit_test_notifications() from public, anon, authenticated;
drop trigger if exists notifications_test_limit on public.notifications;
create trigger notifications_test_limit before insert on public.notifications
  for each row execute function public.limit_test_notifications();

-- 3h. Journal d'erreurs : les visiteurs non connectés n'ont droit qu'à 100
--     lignes par jour (sur 300), et un compte à 30 : un robot ne peut plus
--     cacher les vraies erreurs en remplissant le journal.
alter table public.error_log add column if not exists signed_in boolean not null default false;
create or replace function public.log_error(page text, message text, agent text) returns void
  language plpgsql security definer set search_path = '' as $$
declare signed boolean := auth.uid() is not null;
begin
  if (select count(*) from public.error_log where at > now() - interval '1 day') >= 300 then return; end if;
  if not signed and (select count(*) from public.error_log where at > now() - interval '1 day' and not signed_in) >= 100 then return; end if;
  if signed and not public.rate_hit('log_error', 30, interval '1 day') then return; end if;
  insert into public.error_log (page, message, agent, signed_in)
  values (left(page, 120), left(coalesce(message, '?'), 500), left(agent, 160), signed);
end $$;
revoke all on function public.log_error(text, text, text) from public;
grant execute on function public.log_error(text, text, text) to anon, authenticated;

-- 3i. Compteurs de l'admin : « connexion » et « import » au plus 50 fois par
--     jour et par compte (pour qu'un compte ne fausse pas les statistiques).
create or replace function public.track_event(kind text) returns void
  language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Paris')::date;
begin
  if auth.uid() is null then return; end if;
  insert into public.daily_stats (day) values (today) on conflict (day) do nothing;
  if kind = 'visit' then
    -- au plus 500 visites comptées par compte et par jour (le total du site aussi)
    insert into public.daily_visits (user_id, day, visits) values (auth.uid(), today, 1)
      on conflict (user_id, day) do update set visits = public.daily_visits.visits + 1 where public.daily_visits.visits < 500;
    if found then update public.daily_stats set visits = visits + 1 where day = today; end if;
  elsif kind = 'login' then
    if public.rate_hit('track_login', 50, interval '1 day') then update public.daily_stats set logins = logins + 1 where day = today; end if;
  elsif kind = 'import' then
    if public.rate_hit('track_import', 50, interval '1 day') then update public.daily_stats set imports = imports + 1 where day = today; end if;
  end if;
end $$;
revoke all on function public.track_event(text) from public, anon;
grant execute on function public.track_event(text) to authenticated;


-- ----------------------------------------------------------------------------
-- 4. Caches partagés (traductions, acteurs, distributions)
-- ----------------------------------------------------------------------------
-- Qui a ajouté la ligne : rempli par la base (impossible de se faire passer
-- pour un autre), jamais lisible par les autres comptes (ça révélerait quels
-- films ils regardent). Sert à effacer les ajouts d'un compte banni.
alter table public.translations_cache add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.people             add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.item_cast          add column if not exists created_by uuid references auth.users (id) on delete set null;
create index if not exists translations_by_creator on public.translations_cache (created_by, created_at);
create index if not exists people_by_creator on public.people (created_by, created_at);
create index if not exists item_cast_by_creator on public.item_cast (created_by, created_at);

create or replace function public.stamp_creator() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end $$;
revoke all on function public.stamp_creator() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['translations_cache', 'people', 'item_cast'] loop
    execute format('drop trigger if exists stamp_creator on public.%I', t);
    execute format('create trigger stamp_creator before insert on public.%I for each row execute function public.stamp_creator()', t);
  end loop;
end $$;
-- lecture : toutes les colonnes sauf « created_by »
revoke select on public.translations_cache, public.people, public.item_cast from authenticated;
grant select (hash, translated, created_at) on public.translations_cache to authenticated;
grant select (id, name, photo_url, created_at) on public.people to authenticated;
grant select (work, person_id, ord, created_at) on public.item_cast to authenticated;

-- Limites par jour et par compte (un premier passage sur les statistiques
-- d'un gros compte ajoute quelques milliers d'acteurs : on reste très au-dessus).
drop trigger if exists quota_lignes on public.translations_cache;
create trigger quota_lignes after insert on public.translations_cache
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '3000', '1 day', 'created_at');
drop trigger if exists quota_lignes on public.people;
create trigger quota_lignes after insert on public.people
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '20000', '1 day', 'created_at');
drop trigger if exists quota_lignes on public.item_cast;
create trigger quota_lignes after insert on public.item_cast
  referencing new table as new_rows for each statement execute function public.enforce_quota('created_by', '20000', '1 day', 'created_at');

-- Bannir un compte efface aussi ce qu'il a ajouté aux caches partagés
-- (ce ne sont que des caches : ils se reremplissent tout seuls, correctement).
create or replace function public.purge_shared_from(uid uuid) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.translations_cache where created_by = uid;
  delete from public.item_cast where created_by = uid
     or person_id in (select id from public.people where created_by = uid);
  delete from public.people where created_by = uid;
end $$;
revoke all on function public.purge_shared_from(uuid) from public, anon, authenticated;

create or replace function public.admin_action(action text, target uuid, note text default null) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); who text; whom text; perm boolean;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  if target = me then return 'soi_meme'; end if;
  select coalesce(permanent, false) into perm from public.admins where user_id = target;
  if coalesce(perm, false) then return 'permanent'; end if;
  -- un admin ajouté par le propriétaire ne peut ni bannir, ni déconnecter, ni supprimer un autre admin
  if not public.is_permanent_admin() and (exists (select 1 from public.admins where user_id = target)
      or (select raw_app_meta_data ->> 'role' from auth.users where id = target) = 'admin') then return 'reserve_proprietaire'; end if;
  select coalesce(email, 'base') into who from auth.users where id = me;
  note := nullif(left(btrim(coalesce(note, '')), 300), '');
  if action = 'donner_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    insert into public.admins (user_id, granted_by) values (target, me) on conflict (user_id) do nothing;
  elsif action = 'retirer_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    delete from public.admins where user_id = target;
  elsif action = 'bannir' then
    -- une date très lointaine, et pas « infinity » : Supabase ne sait pas lire
    -- « infinity » et la connexion du compte plantait au lieu d'être refusée
    update auth.users set banned_until = '2999-12-31' where id = target;
    delete from auth.sessions where user_id = target;          -- déconnecté de partout
    insert into public.account_bans (user_id, reason, banned_by) values (target, note, coalesce(who, 'base'))
      on conflict (user_id) do update set reason = excluded.reason, banned_at = now(), banned_by = excluded.banned_by;
    perform public.purge_shared_from(target);                  -- ses ajouts aux caches partagés
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
    delete from public.account_bans where user_id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'supprimer' then
    perform public.purge_shared_from(target);
    delete from auth.users where id = target;
  else
    return 'action';
  end if;
  insert into public.admin_log (admin, action, target, detail) values (coalesce(who, 'base'), action, whom, case when action = 'bannir' then note end);
  return 'ok';
end $$;
revoke all on function public.admin_action(text, uuid, text) from public, anon;
grant execute on function public.admin_action(text, uuid, text) to authenticated;


-- ----------------------------------------------------------------------------
-- 5. Adresses d'images : seulement https:// (http:// est converti, le reste
--    — « javascript: », « data: »… — est retiré).
-- ----------------------------------------------------------------------------
create or replace function public.safe_poster() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.poster_url is not null then
    new.poster_url := case
      when new.poster_url ~* '^https://' then new.poster_url
      when new.poster_url ~* '^http://' then 'https://' || substr(new.poster_url, 8)
      else null end;
  end if;
  return new;
end $$;
revoke all on function public.safe_poster() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['items', 'list_items', 'activity'] loop
    execute format('drop trigger if exists safe_poster on public.%I', t);
    execute format('create trigger safe_poster before insert or update of poster_url on public.%I for each row execute function public.safe_poster()', t);
  end loop;
end $$;


-- PostgREST relit le schéma (nouvelles colonnes et droits visibles tout de suite)
notify pgrst, 'reload schema';

-- ============================================================================
--  MaCinéthèque — sécurité, suite (décembre 2026)
--  À coller dans Supabase (SQL Editor) APRÈS migration_v5_securite.sql.
--  Rejouable sans risque, ne supprime aucune donnée.
--
--  Caches partagés (traductions, acteurs) : l'admin voit combien chaque compte
--  y a ajouté et peut effacer ces ajouts sans bannir le compte (utile si
--  quelqu'un y met de fausses traductions).
--  Le captcha et les mots de passe à 8 caractères se règlent dans Supabase
--  (Authentication), pas en SQL : voir le README, partie 5.5.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Admin : liste des comptes, avec le nombre d'ajouts aux caches partagés
-- ----------------------------------------------------------------------------
drop function if exists public.admin_users();
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.admin_users();
create or replace function public.admin_users() returns table (
  id uuid, email text, pseudo text, inscrit_le date, derniere_visite date, visites_30_jours bigint,
  notes bigint, oeuvres bigint, admin boolean, permanent boolean, banni boolean, confirme boolean,
  motif_ban text, banni_le timestamptz, ajouts_caches bigint)
  language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, p.pseudo, (u.created_at at time zone 'Europe/Paris')::date,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id),
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0),
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null),
    (select count(*) from public.items i where i.user_id = u.id),
    exists (select 1 from public.admins a where a.user_id = u.id),
    coalesce((select a.permanent from public.admins a where a.user_id = u.id), false),
    coalesce(u.banned_until > now(), false),
    u.email_confirmed_at is not null,
    b.reason, b.banned_at,
    (select count(*) from public.translations_cache t where t.created_by = u.id)
      + (select count(*) from public.people x where x.created_by = u.id)
      + (select count(*) from public.item_cast c where c.created_by = u.id)
  from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.account_bans b on b.user_id = u.id
  where public.is_admin()
  order by 5 desc nulls last, u.created_at desc
$$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Admin : nouvelle action « purger_caches » (même règles que les autres :
--    jamais sur soi, ni sur le propriétaire ; sur un autre admin : le
--    propriétaire seulement)
-- ----------------------------------------------------------------------------
create or replace function public.admin_action(action text, target uuid, note text default null) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); who text; whom text; perm boolean;
begin
  if not public.is_admin() then return 'pas_admin'; end if;
  select email into whom from auth.users where id = target;
  if whom is null then return 'compte'; end if;
  if target = me then return 'soi_meme'; end if;
  select coalesce(permanent, false) into perm from public.admins where user_id = target;
  if coalesce(perm, false) then return 'permanent'; end if;
  -- un admin ajouté par le propriétaire ne peut ni bannir, ni déconnecter, ni supprimer un autre admin
  if not public.is_permanent_admin() and (exists (select 1 from public.admins where user_id = target)
      or (select raw_app_meta_data ->> 'role' from auth.users where id = target) = 'admin') then return 'reserve_proprietaire'; end if;
  select coalesce(email, 'base') into who from auth.users where id = me;
  note := nullif(left(btrim(coalesce(note, '')), 300), '');
  if action = 'donner_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    insert into public.admins (user_id, granted_by) values (target, me) on conflict (user_id) do nothing;
  elsif action = 'retirer_admin' then
    if not public.is_permanent_admin() then return 'reserve_proprietaire'; end if;
    delete from public.admins where user_id = target;
  elsif action = 'bannir' then
    -- une date très lointaine, et pas « infinity » : Supabase ne sait pas lire
    -- « infinity » et la connexion du compte plantait au lieu d'être refusée
    update auth.users set banned_until = '2999-12-31' where id = target;
    delete from auth.sessions where user_id = target;          -- déconnecté de partout
    insert into public.account_bans (user_id, reason, banned_by) values (target, note, coalesce(who, 'base'))
      on conflict (user_id) do update set reason = excluded.reason, banned_at = now(), banned_by = excluded.banned_by;
    perform public.purge_shared_from(target);                  -- ses ajouts aux caches partagés
  elsif action = 'debannir' then
    update auth.users set banned_until = null where id = target;
    delete from public.account_bans where user_id = target;
  elsif action = 'deconnecter' then
    delete from auth.sessions where user_id = target;
  elsif action = 'purger_caches' then
    -- efface ses ajouts aux caches partagés (traductions, acteurs) sans le bannir
    perform public.purge_shared_from(target);
  elsif action = 'supprimer' then
    perform public.purge_shared_from(target);
    delete from auth.users where id = target;
  else
    return 'action';
  end if;
  insert into public.admin_log (admin, action, target, detail) values (coalesce(who, 'base'), action, whom, case when action = 'bannir' then note end);
  return 'ok';
end $$;
revoke all on function public.admin_action(text, uuid, text) from public, anon;
grant execute on function public.admin_action(text, uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
--  V6, mission 1 (même contenu que supabase/migration_v6_suggestions.sql)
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
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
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

-- ----------------------------------------------------------------------------
-- V6 · mission 2 (vitesse) : « Mes amis ont aimé » (friends_loved v3)
-- ----------------------------------------------------------------------------
--   Même résultat que la v2, mais sans « OU » dans les jointures (comparaisons œuvre par œuvre en
--   boucle : 6 à 9 s avec 1 500 œuvres et 12 amis) : une jointure par critère (source + numéro, puis
--   identifiant Wikidata), paires dédoublonnées, et deux « n'existe pas » séparés pour « déjà vu ».
--   Fichier de migration : supabase/migration_v6_vitesse.sql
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

-- ----------------------------------------------------------------------------
-- V6 mission 3 : TMDB (thèmes des œuvres, note du public) — voir supabase/migration_v6_tmdb.sql
-- ----------------------------------------------------------------------------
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

-- ============================================================================
--  V6, idées bonus (même contenu que supabase/migration_v6_bonus.sql)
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


-- ============================================================================
--  V7 : demi-étoiles (même contenu que migration_v7_demi_etoiles.sql)
-- ============================================================================

-- 1. La vue admin dépend de ratings.rating : on la retire, puis on la remet (étape 3).
drop view if exists public.admin_user_activity;

-- 2. Colonne ratings.rating
alter table public.ratings drop constraint if exists ratings_rating_check;
alter table public.ratings drop constraint if exists ratings_rating_demi;
alter table public.ratings alter column rating type numeric(2,1) using rating::numeric(2,1);
alter table public.ratings add constraint ratings_rating_demi
  check (rating is null or (rating between 0.5 and 5 and rating * 2 = round(rating * 2)));

-- 2 bis. Colonne activity.rating (note affichée dans le fil des amis)
alter table public.activity drop constraint if exists activity_rating_check;
alter table public.activity drop constraint if exists activity_rating_demi;
alter table public.activity alter column rating type numeric(2,1) using rating::numeric(2,1);
alter table public.activity add constraint activity_rating_demi
  check (rating is null or (rating between 0.5 and 5 and rating * 2 = round(rating * 2)));

-- 3. Vue admin (même définition qu'avant)
create or replace view public.admin_user_activity as
  select
    coalesce(p.pseudo, split_part(u.email, '@', 1)) as pseudo,
    u.email,
    (u.created_at at time zone 'Europe/Paris')::date as inscrit_le,
    coalesce((select sum(v.visits) from public.daily_visits v where v.user_id = u.id and v.day > (now() at time zone 'Europe/Paris')::date - 30), 0) as visites_30_jours,
    (select max(v.day) from public.daily_visits v where v.user_id = u.id) as derniere_visite,
    (select count(*) from public.ratings r where r.user_id = u.id and r.rating is not null) as notes
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where public.is_admin()
  order by derniere_visite desc nulls last;
comment on view public.admin_user_activity is
  'Une ligne par utilisateur, volontairement peu précise : pseudo, email, date d''inscription, nombre de visites sur 30 jours, dernière visite (au jour près), nombre total de notes. Aucun détail des œuvres vues ni des actions.';
alter view public.admin_user_activity set (security_invoker = true);
revoke all on public.admin_user_activity from anon, authenticated;

-- 4. Fonctions dont le type de retour change : il faut les supprimer avant de les recréer.
drop function if exists public.friends_feed(timestamptz);
drop function if exists public.friends_ratings(text, text);
drop function if exists public.friends_activity();

-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_ratings(text, text);
create or replace function public.friends_ratings(work_source text, work_id text) returns table (pseudo text, rating numeric(2,1), comment text, watched_on date)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, r.rating, case when public.can_see(i.user_id, auth.uid(), 'comments') then r.comment end, r.watched_on
  from public.items i
  join public.ratings r on r.item_id = i.id and r.season is null and r.episode is null and r.rating is not null
  join public.profiles p on p.user_id = i.user_id
  where i.source = work_source and i.source_id = work_id
    and i.user_id <> auth.uid() and public.are_friends(auth.uid(), i.user_id)
    and public.can_see(i.user_id, auth.uid(), 'notes')
$$;
revoke all on function public.friends_ratings(text, text) from public, anon;
grant execute on function public.friends_ratings(text, text) to authenticated;

-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_activity();
create or replace function public.friends_activity() returns table (pseudo text, title text, type text, source text, source_id text, poster_url text, rating numeric(2,1), season integer, updated_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select p.pseudo, i.title, i.type, i.source, i.source_id, i.poster_url, r.rating, r.season, r.updated_at
  from public.ratings r
  join public.items i on i.id = r.item_id
  join public.profiles p on p.user_id = r.user_id
  where r.user_id <> auth.uid() and public.are_friends(auth.uid(), r.user_id)
    and public.can_see(r.user_id, auth.uid(), 'notes')
    and r.rating is not null and r.episode is null and r.updated_at > now() - interval '30 days'
  order by r.updated_at desc limit 40
$$;
revoke all on function public.friends_activity() from public, anon;
grant execute on function public.friends_activity() to authenticated;

/**
 * Fil des amis (et des personnes suivies) : 30 derniers jours, 60 au plus,
 * avec réactions et nombre de commentaires.
 */
-- rejouable : ce type de retour change ailleurs dans ce fichier, on repart de zéro
drop function if exists public.friends_feed(timestamptz);
create or replace function public.friends_feed(before timestamptz default null)
returns table (id bigint, user_id uuid, pseudo text, kind text, source text, source_id text, type text, title text,
               poster_url text, season integer, rating numeric(2,1), detail text, created_at timestamptz,
               reactions jsonb, my_reaction text, comments integer)
  language sql stable security definer set search_path = '' as $$
  with people as (
    select distinct x.id from (
      select case when f.requester = auth.uid() then f.addressee else f.requester end as id
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
      union select fo.followee from public.follows fo where fo.follower = auth.uid()) x
    where public.can_see(x.id, auth.uid(), 'activity')
  )
  select a.id, a.user_id, p.pseudo, a.kind, a.source, a.source_id, a.type, a.title, a.poster_url, a.season,
    case when public.can_see(a.user_id, auth.uid(), 'notes') then a.rating end, a.detail, a.created_at,
    coalesce((select jsonb_object_agg(r.emoji, r.n) from (select emoji, count(*) n from public.activity_reactions where activity_id = a.id group by emoji) r), '{}'::jsonb),
    (select r.emoji from public.activity_reactions r where r.activity_id = a.id and r.user_id = auth.uid()),
    (select count(*)::integer from public.activity_comments c where c.activity_id = a.id)
  from public.activity a
  join people on people.id = a.user_id
  left join public.profiles p on p.user_id = a.user_id
  where a.created_at > now() - interval '30 days' and (before is null or a.created_at < before)
  order by a.created_at desc
  limit 60
$$;
revoke all on function public.friends_feed(timestamptz) from public, anon;
grant execute on function public.friends_feed(timestamptz) to authenticated;

-- 4 bis. Enregistrement d'une renumérotation de série : les notes de saison peuvent être des demi-étoiles.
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
         as r(season integer, episode integer, rating numeric(2,1), comment text, watched_on date, runtime integer)
   where r.season is not null;

  update public.items
     set numbering = p_numbering, seasons_meta = p_meta, meta_at = now()
   where id = p_item and user_id = (select auth.uid());
end $$;
revoke all on function public.set_series_numbering(bigint, text, jsonb, jsonb) from public, anon;
grant execute on function public.set_series_numbering(bigint, text, jsonb, jsonb) to authenticated;

-- 4 ter. Notification « X a noté … » : « 3,5★ » au lieu de « 3.5★ » (et « 4★ » sans « ,0 »).
create or replace function public.notify_activity() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare f record; who text;
begin
  if new.kind not in ('finished', 'rated') or new.source is null then return new; end if;
  who := public.pseudo_of(new.user_id);
  for f in
    select distinct i.user_id as id, exists (select 1 from public.watchlist w where w.item_id = i.id) as wanted
    from public.items i
    where i.source = new.source and i.source_id = new.source_id and i.user_id <> new.user_id
      and public.can_see(new.user_id, i.user_id, 'activity')
      and (exists (select 1 from public.watchlist w where w.item_id = i.id) or exists (select 1 from public.ratings r where r.item_id = i.id))
  loop
    perform public.notify(f.id, 'friends', 'activite:' || new.id,
      case when new.kind = 'finished' then who || ' a terminé ' || new.title
           else who || ' a noté ' || new.title || case when new.rating is not null and public.can_see(new.user_id, f.id, 'notes') then ' ' || replace(trim_scale(new.rating)::text, '.', ',') || '★' else '' end end,
      case when f.wanted then 'C’est dans ta liste à voir.' else 'Tu l’as aussi dans ta collection.' end,
      '#/profil/' || new.user_id || '/oeuvre/' || new.source || '/' || new.source_id);
  end loop;
  return new;
end $$;

-- 5. Petit test lu par le site : « les demi-étoiles sont-elles installées ? » (sans lui, le site garde les étoiles entières).
create or replace function public.half_stars_ready() returns boolean
  language sql immutable security invoker set search_path = '' as $$ select true $$;
revoke all on function public.half_stars_ready() from public, anon;
grant execute on function public.half_stars_ready() to authenticated;

notify pgrst, 'reload schema';

-- ============================================================================
--  Migration V7 « design » (mission 1) : tri de la page Amis.
--  À coller dans le SQL Editor de Supabase. Rejouable, ne touche à aucune donnée.
--
--  Ce que fait ce fichier :
--    une fonction « friends_sharing » qui dit, pour chacun de MES amis, combien
--    de catégories (sur 9) il me laisse voir. La page Amis s'en sert pour mettre
--    en haut celui qui me partage tout et en bas celui qui ne me partage rien.
--    Elle ne renvoie que des nombres, uniquement pour mes amis acceptés, et
--    respecte les mêmes règles que le reste du site (blocage, compte suspendu,
--    choix par ami) puisqu'elle passe par effective_shares.
--
--  Sans ce SQL, le site marche quand même : il lit le profil de chaque ami (plus lent).
-- ============================================================================

create or replace function public.friends_sharing()
  returns table (friend uuid, shared integer)
  language sql stable security definer set search_path = '' as $$
  select o.other,
         (select count(*)::integer from jsonb_each(public.effective_shares(o.other, auth.uid())) e where e.value = 'true'::jsonb)
  from (
    select case when f.requester = auth.uid() then f.addressee else f.requester end as other
    from public.friendships f
    where f.status = 'accepted' and auth.uid() is not null and auth.uid() in (f.requester, f.addressee)
  ) o
$$;
revoke all on function public.friends_sharing() from public, anon;
grant execute on function public.friends_sharing() to authenticated;

notify pgrst, 'reload schema';


-- ============================================================================
--  Migration V7 « partage et alertes » (mission 4) : listes partagées aux amis,
--  alertes de plateforme.
--  À coller dans le SQL Editor de Supabase. Rejouable, ne supprime aucune donnée.
--
--  Ce que fait ce fichier :
--    1. Listes : une liste se partage SEULEMENT à des amis inscrits, en lecture
--       seule. Le propriétaire est le seul à la modifier ; un ami à qui elle est
--       partagée la lit (et peut la quitter). Plus de lien public : la page
--       « #/l/… » ne montre plus rien (les colonnes visibility et share_token
--       restent en place, rien n'est effacé).
--    2. Quand une liste t'est partagée : notification « Amis » (« Léa te
--       partage une liste »).
--    3. Alertes de plateforme : nouveau type de notification « platforms ». Le
--       site vérifie une fois par jour si une œuvre de « À voir » vient
--       d'arriver sur une de tes plateformes, et range l'alerte avec
--       notify_platform(). L'envoi sur le téléphone reste celui de la fonction
--       « send-notifications » : 3 par jour au plus, rien entre 22 h et 8 h,
--       regroupées au-delà.
--
--  Sans ce SQL, le site marche quand même : les listes s'affichent en lecture
--  seule chez tes amis (mais la base les laisserait encore modifier), et les
--  alertes de plateforme ne sont simplement pas créées.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Listes : lecture pour les amis invités, modification pour le propriétaire
-- ----------------------------------------------------------------------------
/** Puis-je LIRE cette liste ? (propriétaire, ou ami à qui elle est partagée) */
create or replace function public.can_read_list(list uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists l where l.id = list and l.user_id = auth.uid())
      -- un ami garde l'accès seulement tant qu'il est ami avec le propriétaire
      or exists (select 1 from public.list_members m join public.lists l on l.id = m.list_id
                 where m.list_id = list and m.user_id = auth.uid() and public.are_friends(l.user_id, auth.uid()))
$$;
revoke all on function public.can_read_list(uuid) from public, anon;
grant execute on function public.can_read_list(uuid) to authenticated;

/** Puis-je MODIFIER cette liste ? (V7 : seulement son propriétaire) */
create or replace function public.can_edit_list(list uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lists l where l.id = list and l.user_id = auth.uid())
$$;
revoke all on function public.can_edit_list(uuid) from public, anon;
grant execute on function public.can_edit_list(uuid) to authenticated;

drop policy if exists "listes : voir" on public.lists;
create policy "listes : voir" on public.lists for select to authenticated using ((select auth.uid()) = user_id or public.can_read_list(id));
drop policy if exists "membres : voir" on public.list_members;
create policy "membres : voir" on public.list_members for select to authenticated using (public.can_read_list(list_id));
drop policy if exists "éléments : voir" on public.list_items;
create policy "éléments : voir" on public.list_items for select to authenticated using (public.can_read_list(list_id));
-- (ajouter, modifier, retirer des œuvres : can_edit_list, donc le propriétaire seul, sans changer les règles)

-- Plus de lien public : la fonction ne renvoie plus rien (les données ne bougent pas).
create or replace function public.public_list(token uuid) returns jsonb
  language sql stable security definer set search_path = '' as $$
  select null::jsonb
$$;
revoke all on function public.public_list(uuid) from public;
grant execute on function public.public_list(uuid) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2 et 3. Notifications : type « platforms », liste partagée
-- ----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree'));

/** Une liste vient de m'être partagée : notification « Amis ». */
create or replace function public.notify_list_shared() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  select id, name, user_id into l from public.lists where id = new.list_id;
  if l.id is null or l.user_id = new.user_id then return new; end if;
  perform public.notify(new.user_id, 'friends', 'liste:' || l.id,
    public.pseudo_of(l.user_id) || ' te partage une liste', '« ' || left(l.name, 80) || ' »', '#/liste/' || l.id);
  return new;
end $$;
revoke all on function public.notify_list_shared() from public, anon, authenticated;
drop trigger if exists list_members_notify on public.list_members;
create trigger list_members_notify after insert on public.list_members
  for each row execute function public.notify_list_shared();

/**
 * Alerte de plateforme créée par le site pour soi-même (une œuvre de « À voir »
 * arrive sur une de mes plateformes). Référence « platform:<source>:<id>:<plateforme> » :
 * jamais deux fois la même. Garde-fou : 20 alertes créées par jour au plus (les
 * envois sur le téléphone restent limités à 3 par jour par send-notifications).
 */
create or replace function public.notify_platform(p_ref text, p_title text, p_body text) returns boolean
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_ref is null or p_ref !~ '^platform:[a-z0-9]{2,20}:[A-Za-z0-9_.-]{1,60}:[0-9]{1,7}$' then return false; end if;
  if (select count(*) from public.notifications n
      where n.user_id = auth.uid() and n.kind = 'platforms' and n.created_at > now() - interval '1 day') >= 20 then return false; end if;
  return public.notify(auth.uid(), 'platforms', p_ref, left(coalesce(p_title, ''), 200), left(coalesce(p_body, ''), 500), '#/a-voir');
end $$;
revoke all on function public.notify_platform(text, text, text) from public, anon;
grant execute on function public.notify_platform(text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. « À regarder ce soir », entre potes : ce qu'un des amis présents a déjà vu
-- ----------------------------------------------------------------------------
/**
 * Parmi les œuvres proposées (clés « source:id », 120 au plus), celles qu'un de
 * ces amis a déjà vues (notées ou marquées vues). Seulement pour les amis qui me
 * montrent leurs notes (réglage « Mes notes ») : sinon on ne dit rien de lui.
 * Ne renvoie que des clés que j'ai moi-même envoyées.
 */
create or replace function public.tonight_seen(p_friends uuid[], p_keys text[])
returns table (k text)
  language sql stable security definer set search_path = '' as $$
  select distinct i.source || ':' || i.source_id
  from public.items i
  where auth.uid() is not null
    and coalesce(array_length(p_friends, 1), 0) <= 10 and coalesce(array_length(p_keys, 1), 0) <= 120
    and i.user_id = any (p_friends)
    and public.are_friends(auth.uid(), i.user_id)
    and not public.is_blocked(auth.uid(), i.user_id)
    and public.can_see(i.user_id, auth.uid(), 'notes')
    and (i.source || ':' || i.source_id) = any (p_keys)
    and exists (select 1 from public.ratings r where r.item_id = i.id and r.user_id = i.user_id)
$$;
revoke all on function public.tonight_seen(uuid[], text[]) from public, anon;
grant execute on function public.tonight_seen(uuid[], text[]) to authenticated;

notify pgrst, 'reload schema';


-- ============================================================================
--  V7 mission 5 : tableau de bord admin « Aujourd'hui » et porte piège anti-copie.
--  Identique au fichier supabase/migration_v7_admin.sql.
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

-- V7 : vérification de la base (migration_v7_nettoyage.sql)

create index if not exists admins_granted_by_idx on public.admins (granted_by);
create index if not exists list_items_added_by_idx on public.list_items (added_by);

create or replace function public.log_error(page text, message text, agent text) returns void
  language plpgsql security definer set search_path = '' as $$
declare signed boolean := auth.uid() is not null;
begin
  -- bruit du navigateur sans conséquence : on ne le range pas dans le journal
  if coalesce(message, '') ilike 'ResizeObserver loop%' then return; end if;
  if (select count(*) from public.error_log where at > now() - interval '1 day') >= 300 then return; end if;
  if not signed and (select count(*) from public.error_log where at > now() - interval '1 day' and not signed_in) >= 100 then return; end if;
  if signed and not public.rate_hit('log_error', 30, interval '1 day') then return; end if;
  insert into public.error_log (page, message, agent, signed_in)
  values (left(page, 120), left(coalesce(message, '?'), 500), left(agent, 160), signed);
end $$;
revoke all on function public.log_error(text, text, text) from public;
grant execute on function public.log_error(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Fin. Résultat attendu dans Supabase : « Success. No rows returned ».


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


-- ============================================================================
--  MaCinéthèque V8, mission 4 : « entre potes et souvenirs ».
--  À coller dans le SQL Editor de Supabase APRÈS migration_v8_notifications.sql.
--  Rejouable, aucune donnée modifiée ni supprimée.
--
--    1. « Avec qui, où » : deux colonnes facultatives sur mes notes. Visibles
--       par moi seul : aucune des fonctions « amis » ne les renvoie.
--    2. Recommander une œuvre à un ami (table recommendations).
--    3. Soirée ciné : 3 films, un vote par personne (tables movie_nights et
--       movie_night_members), lues et écrites SEULEMENT par les fonctions
--       ci-dessous : personne ne voit le vote d'un autre avant le résultat.
--    4. Deux types de notifications de plus : « recos » et « soiree ».
--    5. Fil d'activité : corriger une note corrige aussi la ligne déjà publiée.
--    6. pseudos() : les pseudos de mes amis et de mes demandes, sans le reste du profil.
--
--  Sans ce fichier, le site marche comme avant : ces options restent cachées
--  (le site demande potes_ready()).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Avec qui, où (facultatif)
-- ----------------------------------------------------------------------------
alter table public.ratings add column if not exists seen_with text[];
alter table public.ratings add column if not exists seen_where text;
alter table public.ratings drop constraint if exists ratings_seen_ok;
alter table public.ratings add constraint ratings_seen_ok check (
  (seen_with is null or (cardinality(seen_with) between 1 and 10 and pg_column_size(seen_with) <= 2000))
  and (seen_where is null or char_length(seen_where) between 1 and 40)) not valid;
comment on column public.ratings.seen_with is 'Avec qui (facultatif, visible par moi seul) : pseudos ou mots libres.';
comment on column public.ratings.seen_where is 'Où (facultatif, visible par moi seul) : maison, cinéma, plateforme…';

-- ----------------------------------------------------------------------------
-- 4. (avant 2 et 3, qui s'en servent) Types de notifications
-- ----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('series', 'releases', 'friends', 'recaps', 'goals', 'system', 'platforms', 'streak', 'comeback', 'recos', 'soiree'));

-- ----------------------------------------------------------------------------
-- 2. Recommander à un ami
-- ----------------------------------------------------------------------------
create table if not exists public.recommendations (
  id          bigint generated always as identity primary key,
  from_user   uuid not null references auth.users (id) on delete cascade,
  to_user     uuid not null references auth.users (id) on delete cascade,
  source      text not null check (source in ('tvmaze', 'itunes', 'wikidata', 'jikan')),
  source_id   text not null check (source_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  type        text not null check (type in ('film', 'serie')),
  title       text not null check (char_length(title) between 1 and 300),
  year        integer,
  poster_url  text check (poster_url is null or (poster_url ~ '^https://' and char_length(poster_url) <= 1000)),
  message     text check (message is null or char_length(message) <= 200),
  created_at  timestamptz not null default now(),
  seen_at     timestamptz, -- vue par l'ami : la ligne disparaît de sa page Amis
  unique (from_user, to_user, source, source_id)
);
create index if not exists recommendations_to on public.recommendations (to_user) where seen_at is null;
alter table public.recommendations enable row level security;
-- Aucun accès direct (RLS sans règle) : seulement par les fonctions ci-dessous. Celui qui recommande ne sait donc pas
-- si son ami a regardé, et une recommandation d'un ancien ami ne s'affiche plus.
revoke all on public.recommendations from anon, authenticated;
drop policy if exists "recommandations : envoyées ou reçues" on public.recommendations;

/**
 * Recommande une œuvre à un ou plusieurs amis (10 au plus), avec un petit mot
 * facultatif. Renvoie { sent, already } : `already` = l'ami l'a déjà reçue de moi.
 */
create or replace function public.recommend_work(p_friends uuid[], p_work jsonb, p_message text default null) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); f uuid; rid bigint; sent integer := 0; already integer := 0;
  msg text := nullif(left(trim(coalesce(p_message, '')), 200), ''); ttl text := left(trim(coalesce(p_work ->> 'title', '')), 300);
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if coalesce(cardinality(p_friends), 0) not between 1 and 10 then raise exception 'Choisis entre 1 et 10 amis.'; end if;
  for f in select distinct x from unnest(p_friends) x loop
    if f = me or not public.are_friends(me, f) or public.is_blocked(me, f) then continue; end if;
    if not public.rate_hit('recommend', 50, interval '1 day') then
      raise exception 'limite_atteinte' using hint = 'Beaucoup de recommandations aujourd’hui : réessaie demain.';
    end if;
    insert into public.recommendations (from_user, to_user, source, source_id, type, title, year, poster_url, message)
    values (me, f, p_work ->> 'source', p_work ->> 'source_id', p_work ->> 'type', ttl,
      case when p_work ->> 'year' ~ '^[0-9]{4}$' then (p_work ->> 'year')::integer end,
      case when p_work ->> 'poster_url' ~ '^https://' then left(p_work ->> 'poster_url', 1000) end, msg)
    on conflict (from_user, to_user, source, source_id) do nothing returning id into rid;
    if rid is null then already := already + 1; continue; end if;
    sent := sent + 1;
    perform public.notify(f, 'recos', 'reco:' || rid, public.pseudo_of(me) || ' te recommande ' || ttl,
      coalesce('« ' || msg || ' »', 'Touche pour voir.'), '#/oeuvre/' || (p_work ->> 'source') || '/' || (p_work ->> 'source_id') || '?reco=' || rid);
  end loop;
  return jsonb_build_object('sent', sent, 'already', already);
end $$;
revoke all on function public.recommend_work(uuid[], jsonb, text) from public, anon;
grant execute on function public.recommend_work(uuid[], jsonb, text) to authenticated;

/** Les recommandations reçues et pas encore vues (seulement de mes amis actuels). */
create or replace function public.my_recos() returns table (id bigint, pseudo text, source text, source_id text, type text, title text, year integer, poster_url text, message text, created_at timestamptz)
  language sql stable security definer set search_path = '' as $$
  select r.id, public.pseudo_of(r.from_user), r.source, r.source_id, r.type, r.title, r.year, r.poster_url, r.message, r.created_at
  from public.recommendations r
  where r.to_user = auth.uid() and r.seen_at is null
    and public.are_friends(auth.uid(), r.from_user) and not public.is_blocked(auth.uid(), r.from_user)
  order by r.created_at desc limit 50
$$;
revoke all on function public.my_recos() from public, anon;
grant execute on function public.my_recos() to authenticated;

/** Marque des recommandations reçues comme vues (et leurs notifications comme lues). */
create or replace function public.recos_seen(p_ids bigint[]) returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(cardinality(p_ids), 0) not between 1 and 50 then return; end if;
  update public.recommendations set seen_at = now() where to_user = auth.uid() and id = any (p_ids) and seen_at is null;
  update public.notifications set read_at = now()
  where user_id = auth.uid() and kind = 'recos' and read_at is null and ref in (select 'reco:' || x from unnest(p_ids) x);
end $$;
revoke all on function public.recos_seen(bigint[]) from public, anon;
grant execute on function public.recos_seen(bigint[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Soirée ciné
-- ----------------------------------------------------------------------------
create table if not exists public.movie_nights (
  id          uuid primary key default gen_random_uuid(),
  owner       uuid not null references auth.users (id) on delete cascade,
  starts_at   timestamptz not null,
  vote_until  timestamptz not null,
  films       jsonb not null check (jsonb_typeof(films) = 'array' and jsonb_array_length(films) = 3 and pg_column_size(films) <= 8000),
  status      text not null default 'open' check (status in ('open', 'tie', 'done', 'cancelled')), -- tie : égalité, l'organisateur tranche
  winner      smallint check (winner between 0 and 2),
  created_at  timestamptz not null default now()
);
create index if not exists movie_nights_owner on public.movie_nights (owner);
create index if not exists movie_nights_due on public.movie_nights (vote_until) where status = 'open';
create table if not exists public.movie_night_members (
  night_id  uuid not null references public.movie_nights (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade, -- l'organisateur en fait partie
  choice    smallint check (choice between 0 and 2),
  voted_at  timestamptz,
  primary key (night_id, user_id)
);
create index if not exists movie_night_members_user on public.movie_night_members (user_id);
-- Aucun accès direct (RLS sans règle) : seulement par les fonctions ci-dessous.
alter table public.movie_nights enable row level security;
alter table public.movie_night_members enable row level security;
revoke all on public.movie_nights, public.movie_night_members from anon, authenticated;

/** « Samedi 20 h 30 » (heure de Paris), avec la date si c'est dans plus de 6 jours. */
create or replace function public.night_label(at timestamptz) returns text
  language sql stable set search_path = '' as $$
  select (array['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'])[extract(dow from p)::integer + 1]
    || case when p::date - (now() at time zone 'Europe/Paris')::date > 6
         then ' ' || case when extract(day from p) = 1 then '1er' else extract(day from p)::integer::text end || ' ' || (array['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'])[extract(month from p)::integer]
         else '' end
    || ' ' || extract(hour from p)::integer || ' h' || case when extract(minute from p) > 0 then ' ' || to_char(p, 'MI') else '' end
  from (select at at time zone 'Europe/Paris' as p) x
$$;
revoke all on function public.night_label(timestamptz) from public, anon, authenticated;

/** Annonce le gagnant à tous (sauf `skip` : la personne qui le voit déjà à l'écran). */
create or replace function public.night_announce(p_night uuid, p_winner smallint, skip uuid default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n record; m record; others text;
begin
  update public.movie_nights set status = 'done', winner = p_winner where id = p_night and status in ('open', 'tie') returning * into n;
  if n.id is null then return; end if;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref in ('soiree:' || p_night, 'egalite:' || p_night); -- le vote est fini
  for m in select user_id from public.movie_night_members where night_id = p_night loop
    if m.user_id = skip then continue; end if;
    select string_agg(public.pseudo_of(o.user_id), ', ' order by public.pseudo_of(o.user_id)) into others
    from public.movie_night_members o where o.night_id = p_night and o.user_id <> m.user_id;
    perform public.notify(m.user_id, 'soiree', 'gagnant:' || p_night, (n.films -> p_winner::integer ->> 'title') || ' gagne',
      public.night_label(n.starts_at) || coalesce(', avec ' || others, '') || '.', '#/ce-soir?soiree=' || p_night);
  end loop;
end $$;
revoke all on function public.night_announce(uuid, smallint, uuid) from public, anon, authenticated;

/** Dépouille : un film devant les autres gagne ; égalité (ou aucun vote) : l'organisateur tranche. */
create or replace function public.night_tally(p_night uuid, skip uuid default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare n record; best smallint[];
begin
  select * into n from public.movie_nights where id = p_night and status = 'open' for update;
  if n.id is null then return; end if;
  select array_agg(c order by c) into best from (
    select f.c, rank() over (order by count(m.user_id) desc) as r
    from generate_series(0, 2) f(c) left join public.movie_night_members m on m.night_id = p_night and m.choice = f.c group by f.c) x where r = 1;
  if cardinality(best) = 1 then perform public.night_announce(p_night, best[1], skip); return; end if;
  update public.movie_nights set status = 'tie' where id = p_night;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref = 'soiree:' || p_night;
  perform public.notify(n.owner, 'soiree', 'egalite:' || p_night, 'Égalité : à toi de trancher',
    'Choisis le film de ta soirée ciné, ' || lower(public.night_label(n.starts_at)) || '.', '#/ce-soir?soiree=' || p_night);
end $$;
revoke all on function public.night_tally(uuid, uuid) from public, anon, authenticated;

/** Propose une soirée : 1 à 10 amis, exactement 3 films, une date (60 jours au plus). Renvoie son identifiant. */
create or replace function public.night_create(p_friends uuid[], p_films jsonb, p_at timestamptz) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); f uuid; nid uuid; clean jsonb; until timestamptz; guests uuid[];
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if jsonb_typeof(p_films) is distinct from 'array' or jsonb_array_length(p_films) <> 3 then raise exception 'Choisis 3 films.'; end if;
  select jsonb_agg(jsonb_build_object('source', x ->> 'source', 'source_id', x ->> 'source_id', 'type', x ->> 'type', 'title', left(trim(x ->> 'title'), 300),
      'year', case when x ->> 'year' ~ '^[0-9]{4}$' then (x ->> 'year')::integer end,
      'poster_url', case when x ->> 'poster_url' ~ '^https://' then left(x ->> 'poster_url', 1000) end) order by o)
    into clean from jsonb_array_elements(p_films) with ordinality as t(x, o)
    where x ->> 'source' in ('tvmaze', 'itunes', 'wikidata', 'jikan') and x ->> 'source_id' ~ '^[A-Za-z0-9_.:-]{1,100}$'
      and x ->> 'type' in ('film', 'serie') and char_length(trim(x ->> 'title')) > 0;
  if coalesce(jsonb_array_length(clean), 0) <> 3
     or (select count(distinct (x ->> 'source') || ':' || (x ->> 'source_id')) from jsonb_array_elements(clean) x) <> 3 then raise exception 'Choisis 3 films différents.'; end if;
  if p_at is null or p_at < now() + interval '25 minutes' then raise exception 'Choisis une heure un peu plus tard.'; end if;
  if p_at > now() + interval '60 days' then raise exception 'Choisis une date dans les 60 jours.'; end if;
  select array_agg(distinct x) into guests from unnest(p_friends) x where x <> me and public.are_friends(me, x) and not public.is_blocked(me, x);
  if coalesce(cardinality(guests), 0) not between 1 and 10 then raise exception 'Choisis entre 1 et 10 amis.'; end if;
  if not public.rate_hit('soiree', 10, interval '1 day') then
    raise exception 'limite_atteinte' using hint = 'Beaucoup de soirées aujourd’hui : réessaie demain.';
  end if;
  -- fin du vote : 2 h 30 avant (20 h 30 → 18 h) ; soirée proche : 15 min avant
  until := p_at - interval '2 hours 30 minutes';
  if until < now() + interval '1 hour' then until := p_at - interval '15 minutes'; end if;
  insert into public.movie_nights (owner, starts_at, vote_until, films) values (me, p_at, until, clean) returning id into nid;
  insert into public.movie_night_members (night_id, user_id) select nid, x from unnest(guests || me) x;
  foreach f in array guests loop
    perform public.notify(f, 'soiree', 'soiree:' || nid, 'Soirée ciné de ' || public.pseudo_of(me),
      public.night_label(p_at) || ' : vote pour un des 3 films.', '#/ce-soir?soiree=' || nid);
  end loop;
  return nid;
end $$;
revoke all on function public.night_create(uuid[], jsonb, timestamptz) from public, anon;
grant execute on function public.night_create(uuid[], jsonb, timestamptz) to authenticated;

/** Mon vote (modifiable tant que le vote est ouvert). Tout le monde a voté : le résultat tombe aussitôt. */
create or replace function public.night_vote(p_night uuid, p_choice integer) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record;
begin
  -- verrou sur la soirée : deux derniers votes en même temps ne se manquent pas
  select * into n from public.movie_nights where id = p_night for update;
  if me is null or n.id is null or not exists (select 1 from public.movie_night_members where night_id = p_night and user_id = me)
     or (n.owner <> me and not public.are_friends(n.owner, me)) then raise exception 'Soirée introuvable.'; end if;
  if p_choice is null or p_choice not between 0 and 2 then raise exception 'Choix invalide.'; end if;
  if n.status <> 'open' or n.vote_until <= now() then raise exception 'Le vote est terminé.'; end if;
  update public.movie_night_members set choice = p_choice, voted_at = now() where night_id = p_night and user_id = me;
  if not exists (select 1 from public.movie_night_members where night_id = p_night and choice is null) then perform public.night_tally(p_night, me); end if;
end $$;
revoke all on function public.night_vote(uuid, integer) from public, anon;
grant execute on function public.night_vote(uuid, integer) to authenticated;

/** Égalité : l'organisateur choisit parmi les films arrivés en tête. */
create or replace function public.night_decide(p_night uuid, p_choice integer) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; top bigint; mine bigint;
begin
  select * into n from public.movie_nights where id = p_night and owner = me for update;
  if me is null or n.id is null then raise exception 'Soirée introuvable.'; end if;
  if n.status <> 'tie' then raise exception 'Il n’y a rien à trancher.'; end if;
  if p_choice is null or p_choice not between 0 and 2 then raise exception 'Choix invalide.'; end if;
  select coalesce(max(c), 0) into top from (select count(*) c from public.movie_night_members where night_id = p_night and choice is not null group by choice) x;
  select count(*) into mine from public.movie_night_members where night_id = p_night and choice = p_choice;
  if mine < top then raise exception 'Choisis un des films à égalité.'; end if;
  perform public.night_announce(p_night, p_choice::smallint, me);
end $$;
revoke all on function public.night_decide(uuid, integer) from public, anon;
grant execute on function public.night_decide(uuid, integer) to authenticated;

/** L'organisateur annule la soirée : les invités sont prévenus. */
create or replace function public.night_cancel(p_night uuid) returns void
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; m record;
begin
  update public.movie_nights set status = 'cancelled' where id = p_night and owner = me and status <> 'cancelled' and starts_at > now() returning * into n;
  if n.id is null then return; end if;
  update public.notifications set read_at = coalesce(read_at, now()) where kind = 'soiree' and ref in ('soiree:' || p_night, 'egalite:' || p_night, 'gagnant:' || p_night);
  for m in select user_id from public.movie_night_members where night_id = p_night and user_id <> me loop
    perform public.notify(m.user_id, 'soiree', 'annulee:' || p_night, 'Soirée ciné annulée',
      public.pseudo_of(me) || ' a annulé la soirée (' || lower(public.night_label(n.starts_at)) || ').', '#/ce-soir');
  end loop;
end $$;
revoke all on function public.night_cancel(uuid) from public, anon;
grant execute on function public.night_cancel(uuid) to authenticated;

/**
 * Mes soirées en cours ou récentes (jusqu'à 6 h après le début). Les votes
 * terminés sont dépouillés au passage. Le détail des votes (counts) n'est donné
 * qu'une fois le vote fini ; avant, seulement qui a déjà voté.
 */
create or replace function public.my_nights() returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid(); n record; result jsonb;
begin
  if me is null then return '[]'::jsonb; end if;
  for n in select x.id from public.movie_nights x join public.movie_night_members m on m.night_id = x.id and m.user_id = me
           where x.status = 'open' and x.vote_until <= now() loop
    perform public.night_tally(n.id);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'mine', x.owner = me, 'owner', public.pseudo_of(x.owner), 'starts_at', x.starts_at, 'vote_until', x.vote_until,
      'films', x.films, 'status', x.status, 'winner', x.winner, 'my_choice', self.choice,
      'members', (select jsonb_agg(jsonb_build_object('pseudo', public.pseudo_of(m.user_id), 'me', m.user_id = me, 'voted', m.choice is not null) order by m.user_id = x.owner desc, public.pseudo_of(m.user_id))
                  from public.movie_night_members m where m.night_id = x.id),
      'counts', case when x.status in ('tie', 'done') then (select jsonb_agg((select count(*) from public.movie_night_members m where m.night_id = x.id and m.choice = c) order by c) from generate_series(0, 2) c) end
    ) order by x.starts_at), '[]'::jsonb) into result
  from public.movie_nights x join public.movie_night_members self on self.night_id = x.id and self.user_id = me
  where x.status <> 'cancelled' and x.starts_at > now() - interval '6 hours'
    and (x.owner = me or (public.are_friends(x.owner, me) and not public.is_blocked(x.owner, me)));
  return result;
end $$;
revoke all on function public.my_nights() from public, anon;
grant execute on function public.my_nights() to authenticated;

/** Un ami retiré (ou bloqué) quitte mes soirées à venir, et moi les siennes : plus de notifications, et son vote ne compte plus. */
create or replace function public.after_unfriend_nights() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.movie_night_members m using public.movie_nights n
  where n.id = m.night_id and n.starts_at > now()
    and ((n.owner = old.requester and m.user_id = old.addressee) or (n.owner = old.addressee and m.user_id = old.requester));
  return old;
end $$;
revoke all on function public.after_unfriend_nights() from public, anon, authenticated;
drop trigger if exists friendships_nights on public.friendships;
create trigger friendships_nights after delete on public.friendships for each row execute function public.after_unfriend_nights();

/** Appelée par send-notifications (toutes les 15 min) : dépouille les votes terminés (renvoie leur nombre) et efface les soirées passées depuis 30 jours. */
create or replace function public.nights_finish_due() returns integer
  language plpgsql security definer set search_path = '' as $$
declare n record; total integer := 0;
begin
  for n in select id from public.movie_nights where status = 'open' and vote_until <= now() limit 200 loop
    perform public.night_tally(n.id);
    total := total + 1;
  end loop;
  delete from public.movie_nights where starts_at < now() - interval '30 days'; -- (plus personne ne les voit : rien n'est gardé pour rien)
  return total;
end $$;
revoke all on function public.nights_finish_due() from public, anon, authenticated;
grant execute on function public.nights_finish_due() to service_role;

-- ----------------------------------------------------------------------------
-- 5. Fil d'activité : une note corrigée se corrige aussi dans le fil de mes amis
--    (la même ligne : ses réactions restent, aucune nouvelle notification).
-- ----------------------------------------------------------------------------
revoke update on public.activity from authenticated;
grant update (rating) on public.activity to authenticated; -- (la note, rien d'autre)
drop policy if exists "activité : corriger la sienne" on public.activity;
create policy "activité : corriger la sienne" on public.activity for update to authenticated
  using ((select auth.uid()) = user_id and kind = 'rated') with check ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 6. Les pseudos de mes amis et de mes demandes en cours (rien d'autre de leur profil)
-- ----------------------------------------------------------------------------
create or replace function public.pseudos(ids uuid[]) returns table (user_id uuid, pseudo text)
  language sql stable security definer set search_path = '' as $$
  select p.user_id, p.pseudo from public.profiles p
  where p.user_id = any (ids) and coalesce(cardinality(ids), 0) <= 5000 and not public.is_banned(p.user_id)
    and (p.user_id = auth.uid() or exists (select 1 from public.friendships f
      where (f.requester = auth.uid() and f.addressee = p.user_id) or (f.requester = p.user_id and f.addressee = auth.uid())))
$$;
revoke all on function public.pseudos(uuid[]) from public, anon;
grant execute on function public.pseudos(uuid[]) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. Le site demande : ce fichier est-il collé ? (en dernier : tout le reste est prêt)
-- ----------------------------------------------------------------------------
create or replace function public.potes_ready() returns boolean language sql immutable set search_path = '' as $$ select true $$;
revoke all on function public.potes_ready() from public, anon;
grant execute on function public.potes_ready() to authenticated;

notify pgrst, 'reload schema';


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

-- V8 : vie privée entre amis (migration_v8_vie_privee.sql)
-- a. Fil d'activité : un ami à qui je montre mon activité mais PAS mes notes pouvait lire la note directement dans
--     la table (la fonction friends_feed, elle, la cachait). La colonne « rating » ne se lit plus : friends_feed et
--     profile_view la donnent à ceux qui y ont droit. Le temps réel ne l'envoie plus non plus.
revoke select on public.activity from anon, authenticated;
grant select (id, user_id, kind, source, source_id, type, title, poster_url, season, detail, created_at) on public.activity to authenticated;

-- b. Profils : un ami (ou quelqu'un qui m'a seulement envoyé une demande) pouvait lire toute ma ligne : favoris,
--     et mes choix de partage par défaut (donc deviner que je lui montre moins qu'aux autres). Chacun ne lit plus que
--     la sienne ; les pseudos passent par pseudos() (migration_v8_potes.sql), le reste par profile_view().
do $$
begin
  if to_regprocedure('public.pseudos(uuid[])') is null then raise exception 'Coller d''abord migration_v8_potes.sql (version à jour de main)'; end if;
end $$;
drop policy if exists "profil : lire le sien et ceux des amis" on public.profiles;
drop policy if exists "profil : lire le sien" on public.profiles;
create policy "profil : lire le sien" on public.profiles for select to authenticated using ((select auth.uid()) = user_id);

-- c. Défis : un ami retiré ou bloqué restait dans mes défis (et voyait mon score), et moi dans les siens.
create or replace function public.after_unfriend_defis() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.challenge_members m using public.challenges c
  where c.id = m.challenge_id
    and ((c.owner = old.requester and m.user_id = old.addressee) or (c.owner = old.addressee and m.user_id = old.requester));
  return old;
end $$;
revoke all on function public.after_unfriend_defis() from public, anon, authenticated;
drop trigger if exists friendships_defis on public.friendships;
create trigger friendships_defis after delete on public.friendships for each row execute function public.after_unfriend_defis();

notify pgrst, 'reload schema';

-- ============================================================================
--  MaCinéthèque : revue complète de janvier 2027 (V8), partie BASE. Collée en prod le 2 janvier 2027.
--  À coller dans Supabase → SQL Editor → Run. Rejouable, sans perte de données.
--  À coller APRÈS migration_v8_vie_privee.sql. Même contenu à la fin de supabase/schema.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Oublier une personne : ses notifications chez les autres
--    p = la personne ; p_other = chez qui (null = partout) ; p_read = aussi celles déjà lues
-- ----------------------------------------------------------------------------
create or replace function public.forget_person(p uuid, p_other uuid default null, p_read boolean default false) returns void
  language sql security definer set search_path = '' as $$
  delete from public.notifications n
  where n.user_id <> p and (p_other is null or n.user_id = p_other) and (p_read or n.read_at is null)
    and n.kind in ('friends', 'recos', 'soiree')
    and (n.ref like 'demande:' || p || ':%' or n.ref like 'acceptee:' || p || ':%' or n.url like '#/profil/' || p || '%'
      or n.ref in (
        select 'activite:' || a.id from public.activity a where a.user_id = p
        union all select 'commentaire:' || c.id from public.activity_comments c where c.user_id = p
        union all select 'liste:' || l.id from public.lists l where l.user_id = p
        union all select 'defi:' || d.id from public.challenges d where d.owner = p
        union all select 'reco:' || r.id from public.recommendations r where r.from_user = p
        union all select x.k || s.id from public.movie_nights s cross join (values ('soiree:'), ('annulee:')) x(k) where s.owner = p
        -- le résultat d'une soirée cite les participants : seulement quand le compte disparaît
        union all select 'gagnant:' || m.night_id from public.movie_night_members m where p_read and m.user_id = p))
$$;
revoke all on function public.forget_person(uuid, uuid, boolean) from public, anon, authenticated;

/** Mon compte effacé : mon pseudo et mes messages quittent aussi les notifications des autres. */
create or replace function public.delete_my_account() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Connexion nécessaire'; end if;
  perform public.forget_person(auth.uid(), null, true);
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Ami retiré, demande annulée, ami bloqué : plus de partage, plus de liste, plus de notification en attente
-- ----------------------------------------------------------------------------
create or replace function public.after_unfriend() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  -- deux demandes croisées : tant que l'autre ligne existe, rien n'est fini entre eux
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  delete from public.friend_shares where (owner = old.requester and friend = old.addressee) or (owner = old.addressee and friend = old.requester);
  delete from public.list_members m using public.lists l where l.id = m.list_id
    and ((l.user_id = old.requester and m.user_id = old.addressee) or (l.user_id = old.addressee and m.user_id = old.requester));
  perform public.forget_person(old.requester, old.addressee);
  perform public.forget_person(old.addressee, old.requester);
  return old;
end $$;
revoke all on function public.after_unfriend() from public, anon, authenticated;

create or replace function public.after_unfriend_defis() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  delete from public.challenge_members m using public.challenges c
  where c.id = m.challenge_id
    and ((c.owner = old.requester and m.user_id = old.addressee) or (c.owner = old.addressee and m.user_id = old.requester));
  return old;
end $$;
revoke all on function public.after_unfriend_defis() from public, anon, authenticated;

/** … et il quitte les soirées à venir ; si tous ceux qui restent ont voté, le résultat tombe tout de suite. */
create or replace function public.after_unfriend_nights() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare touched uuid[]; night uuid;
begin
  if exists (select 1 from public.friendships f where f.requester = old.addressee and f.addressee = old.requester) then return old; end if;
  with gone as (
    delete from public.movie_night_members m using public.movie_nights n
    where n.id = m.night_id and n.starts_at > now()
      and ((n.owner = old.requester and m.user_id = old.addressee) or (n.owner = old.addressee and m.user_id = old.requester))
    returning m.night_id)
  select array_agg(distinct night_id) into touched from gone;
  foreach night in array coalesce(touched, '{}'::uuid[]) loop
    -- (pas pendant la suppression du compte de l'organisateur : il n'existe déjà plus)
    if exists (select 1 from public.movie_nights n join auth.users u on u.id = n.owner where n.id = night)
      and (select count(*) >= 2 and count(*) = count(m.choice) from public.movie_night_members m where m.night_id = night) then perform public.night_tally(night); end if;
  end loop;
  return old;
end $$;
revoke all on function public.after_unfriend_nights() from public, anon, authenticated;

-- une fois : les partages de liste restés après une amitié finie
delete from public.list_members m using public.lists l
where l.id = m.list_id and m.user_id <> l.user_id
  and not exists (select 1 from public.friendships f where f.status = 'accepted'
    and ((f.requester = l.user_id and f.addressee = m.user_id) or (f.requester = m.user_id and f.addressee = l.user_id)));

-- ----------------------------------------------------------------------------
-- 3. Deux personnes qui se demandent en ami en même temps : une seule ligne
-- ----------------------------------------------------------------------------
delete from public.friendships f using public.friendships g
where f.requester = g.addressee and f.addressee = g.requester -- en double : on garde l'acceptée, sinon la plus ancienne
  and ((g.status = 'accepted')::int, f.created_at, f.requester) > ((f.status = 'accepted')::int, g.created_at, g.requester);
create unique index if not exists friendships_paire on public.friendships (least(requester, addressee), greatest(requester, addressee));

create or replace function public.friend_request(target_pseudo text) returns text
  language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); target uuid;
begin
  if me is null then raise exception 'Connexion nécessaire'; end if;
  if not public.rate_hit('friend_request', 100, interval '1 day') then return 'trop'; end if;
  select user_id into target from public.profiles where lower(pseudo) = lower(trim(target_pseudo));
  if target is null or public.is_blocked(me, target) or public.is_banned(target) then return 'introuvable'; end if;
  if target = me then return 'soi-meme'; end if;
  if public.are_friends(me, target) then return 'deja-amis'; end if;
  -- l'autre m'avait déjà demandé : on accepte directement
  if exists (select 1 from public.friendships where requester = target and addressee = me) then
    update public.friendships set status = 'accepted' where requester = target and addressee = me;
    return 'acceptee';
  end if;
  if (select count(*) from public.friendships where requester = me and status = 'pending') >= 50 then return 'trop'; end if;
  insert into public.friendships (requester, addressee) values (me, target) on conflict do nothing;
  if not found then -- sa demande est arrivée au même instant que la mienne
    update public.friendships set status = 'accepted' where requester = target and addressee = me and status = 'pending';
    if found then return 'acceptee'; end if;
  end if;
  return 'envoyee';
end $$;
revoke all on function public.friend_request(text) from public, anon;
grant execute on function public.friend_request(text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Compte suspendu ou bloqué : absent des défis, des commentaires et des soirées
-- ----------------------------------------------------------------------------
/** Cette personne peut-elle apparaître devant moi ? (usage interne des fonctions ci-dessous) */
create or replace function public.shown_to_me(p uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
  select p = auth.uid() or not (public.is_banned(p) or public.is_blocked(auth.uid(), p))
$$;
revoke all on function public.shown_to_me(uuid) from public, anon, authenticated;

create or replace function public.my_challenges()
  returns table(id uuid, owner uuid, title text, kind text, genre text, starts_on date, ends_on date, my_status text, members jsonb)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.owner, c.title, c.kind, c.genre, c.starts_on, c.ends_on,
    (select m.status from public.challenge_members m where m.challenge_id = c.id and m.user_id = auth.uid()),
    coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'pseudo', p.pseudo, 'status', m.status, 'score', m.score, 'score_at', m.score_at)
                               order by m.score desc, p.pseudo)
      from public.challenge_members m left join public.profiles p on p.user_id = m.user_id where m.challenge_id = c.id and public.shown_to_me(m.user_id)), '[]'::jsonb)
  from public.challenges c
  where public.in_challenge(c.id) and c.ends_on > current_date - 60
  order by c.ends_on desc
$$;

create or replace function public.activity_thread(aid bigint)
  returns table(id bigint, user_id uuid, pseudo text, body text, created_at timestamptz, mine boolean)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.user_id, p.pseudo, c.body, c.created_at, c.user_id = auth.uid()
  from public.activity_comments c left join public.profiles p on p.user_id = c.user_id
  where c.activity_id = aid and public.can_see_activity(aid) and public.shown_to_me(c.user_id)
  order by c.created_at
  limit 200
$$;

create or replace function public.friends_feed(before timestamptz default null)
  returns table(id bigint, user_id uuid, pseudo text, kind text, source text, source_id text, type text, title text, poster_url text, season integer, rating numeric, detail text, created_at timestamptz, reactions jsonb, my_reaction text, comments integer)
  language sql stable security definer set search_path = '' as $$
  with people as (
    select distinct x.id from (
      select case when f.requester = auth.uid() then f.addressee else f.requester end as id
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)
      union select fo.followee from public.follows fo where fo.follower = auth.uid()) x
    where public.can_see(x.id, auth.uid(), 'activity')
  )
  select a.id, a.user_id, p.pseudo, a.kind, a.source, a.source_id, a.type, a.title, a.poster_url, a.season,
    case when public.can_see(a.user_id, auth.uid(), 'notes') then a.rating end, a.detail, a.created_at,
    coalesce((select jsonb_object_agg(r.emoji, r.n) from (select emoji, count(*) n from public.activity_reactions where activity_id = a.id group by emoji) r), '{}'::jsonb),
    (select r.emoji from public.activity_reactions r where r.activity_id = a.id and r.user_id = auth.uid()),
    (select count(*)::integer from public.activity_comments c where c.activity_id = a.id and public.shown_to_me(c.user_id))
  from public.activity a
  join people on people.id = a.user_id
  left join public.profiles p on p.user_id = a.user_id
  where a.created_at > now() - interval '30 days' and (before is null or a.created_at < before)
  order by a.created_at desc
  limit 60
$$;

/** Nouveaux amis pour qui je n'ai pas encore choisi ce que je partage (jamais un compte suspendu : le choix serait refusé). */
create or replace function public.my_pending_privacy() returns table(user_id uuid, pseudo text)
  language sql stable security definer set search_path = '' as $$
  select o.other, p.pseudo
  from (select case when f.requester = auth.uid() then f.addressee else f.requester end as other
        from public.friendships f where f.status = 'accepted' and auth.uid() in (f.requester, f.addressee)) o
  left join public.profiles p on p.user_id = o.other
  where public.are_friends(auth.uid(), o.other)
    and not exists (select 1 from public.friend_shares s where s.owner = auth.uid() and s.friend = o.other)
$$;

do $$
declare src text; old_part text; new_part text;
begin
  -- my_nights : même règle pour les participants (le reste de la fonction ne change pas)
  src := pg_get_functiondef('public.my_nights()'::regprocedure);
  old_part := 'from public.movie_night_members m where m.night_id = x.id),';
  new_part := 'from public.movie_night_members m where m.night_id = x.id and public.shown_to_me(m.user_id)),';
  if position(new_part in src) = 0 then
    if position(old_part in src) = 0 then raise exception 'my_nights : texte attendu absent'; end if;
    execute replace(src, old_part, new_part);
  end if;
  -- admin_action : suspendre retire ses notifications en attente, supprimer les retire toutes
  src := pg_get_functiondef('public.admin_action(text, uuid, text)'::regprocedure);
  if position('forget_person' in src) = 0 then
    old_part := E'    delete from auth.users where id = target;\n';
    if position(old_part in src) = 0 or position(E'  elsif action = ''debannir'' then' in src) = 0 then raise exception 'admin_action : texte attendu absent'; end if;
    src := replace(src, old_part, E'    perform public.forget_person(target, null, true);\n' || old_part);
    src := replace(src, E'  elsif action = ''debannir'' then', E'    perform public.forget_person(target);\n  elsif action = ''debannir'' then');
    execute src;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 5. Œuvre d'un ami : commentaires seulement avec les notes ; rien si l'œuvre n'est pas dans ce qu'il partage
-- ----------------------------------------------------------------------------
create or replace function public.friend_work(target uuid, work_source text, work_id text) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); sh jsonb; it public.items; notes boolean; seen boolean; wanted boolean;
begin
  if me is null or target is null or target = me then return null; end if;
  sh := public.effective_shares(target, me);
  notes := (sh ->> 'notes')::boolean;
  seen := (sh ->> 'progress')::boolean or (sh ->> 'recent')::boolean;
  if not (notes or seen or (sh ->> 'watchlist')::boolean) then return null; end if;
  select * into it from public.items where user_id = target and source = work_source and source_id = work_id;
  if not found then return null; end if;
  wanted := case when (sh ->> 'watchlist')::boolean then exists (select 1 from public.watchlist w where w.user_id = target and w.item_id = it.id) end;
  if not (notes or seen or coalesce(wanted, false)) then return null; end if;
  return jsonb_build_object(
    'pseudo', (select pseudo from public.profiles where user_id = target),
    'shares', sh,
    'item', jsonb_build_object('source', it.source, 'source_id', it.source_id, 'type', it.type, 'title', it.title, 'year', it.year,
      'countries', it.countries, 'genres', it.genres, 'poster_url', it.poster_url, 'summary_fr', it.summary_fr,
      'summary_original', it.summary_original, 'runtime', it.runtime, 'seasons_meta', it.seasons_meta),
    'in_watchlist', wanted,
    'ratings', case when notes or seen then coalesce((select jsonb_agg(jsonb_build_object('season', r.season, 'episode', r.episode,
        'rating', case when notes then r.rating end,
        'comment', case when notes and (sh ->> 'comments')::boolean then r.comment end,
        'watched_on', r.watched_on) order by r.season nulls first, r.episode nulls first)
      from public.ratings r where r.user_id = target and r.item_id = it.id and (seen or (r.rating is not null))), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- ----------------------------------------------------------------------------
-- 6. Séries d'un profil : une saison notée ou marquée vue compte tous ses épisodes (même règle que js/stats/core.js)
-- ----------------------------------------------------------------------------
create or replace function public.series_progress(uid uuid)
  returns table(source text, source_id text, title text, year integer, poster_url text, status text, seasons jsonb, last_season integer, last_episode integer, touched date, finished boolean)
  language sql stable security definer set search_path = '' as $$
  with known as (
    select i.id as item_id, m.key::int as season, jsonb_array_length(m.value) as total, m.value -> -1 ->> 0 as last_ep
    from public.items i, jsonb_each(case when jsonb_typeof(i.seasons_meta) = 'object' then i.seasons_meta else '{}'::jsonb end) m
    where i.user_id = uid and i.type = 'serie' and m.key ~ '^[0-9]{1,6}$' and m.key::int > 0 and jsonb_typeof(m.value) = 'array'
  ), seen as (
    select r.item_id, r.season,
           case when bool_or(r.episode is null) then greatest(coalesce(max(k.total), 0), count(r.episode)) else count(r.episode) end as n,
           greatest(max(r.episode), case when bool_or(r.episode is null) then max(case when k.last_ep ~ '^[0-9]{1,6}$' then k.last_ep::int end) end) as last_ep,
           max(coalesce(r.watched_on, r.created_at::date)) as touched
    from public.ratings r left join known k on k.item_id = r.item_id and k.season = r.season
    where r.user_id = uid and r.season > 0
    group by r.item_id, r.season
  ), per_item as (
    select s.item_id, max(s.season) as last_season, max(s.touched) as touched,
           jsonb_object_agg(s.season::text, s.n) as seen
    from seen s group by s.item_id
  )
  select i.source, i.source_id, i.title, i.year, i.poster_url, i.status,
    coalesce((select jsonb_object_agg(k.season::text, jsonb_build_array(k.total, coalesce((pi.seen ->> k.season::text)::int, 0))) from known k where k.item_id = i.id), '{}'::jsonb),
    pi.last_season,
    (select s.last_ep from seen s where s.item_id = i.id and s.season = pi.last_season),
    pi.touched,
    -- terminée : toutes les saisons connues entièrement vues
    coalesce((select bool_and(coalesce((pi.seen ->> k.season::text)::int, 0) >= k.total) from known k where k.item_id = i.id), false)
  from per_item pi join public.items i on i.id = pi.item_id
  where i.user_id = uid and i.type = 'serie'
  order by pi.touched desc nulls last
  limit 80
$$;
revoke all on function public.series_progress(uuid) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. Défis : un ami est INVITÉ, il rejoint lui-même ; un défi lancé ne change plus de règle
-- ----------------------------------------------------------------------------
drop policy if exists "participants : inviter" on public.challenge_members;
create policy "participants : inviter" on public.challenge_members for insert to authenticated
  with check (exists (select 1 from public.challenges c where c.id = challenge_id and c.owner = (select auth.uid()))
    and (user_id = (select auth.uid()) or (status = 'invited' and score = 0 and score_at is null and public.are_friends((select auth.uid()), user_id))));
revoke update on public.challenges from authenticated;
drop policy if exists "défis : modifier" on public.challenges;

-- ----------------------------------------------------------------------------
-- 8. Notifications venues d'un ami : pas plus de 60 par jour de la même personne, et elles partent avec ce qui est effacé
-- ----------------------------------------------------------------------------
create or replace function public.notify(uid uuid, kind text, ref text, title text, body text, url text) returns boolean
  language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare n integer;
begin
  if uid is null or not coalesce((public.notif_pref(uid, kind) ->> 'on')::boolean, true) then return false; end if;
  if auth.uid() is not null and auth.uid() <> uid and kind in ('friends', 'recos', 'soiree')
    and not public.rate_hit('notif:' || uid, 60, interval '1 day') then return false; end if;
  insert into public.notifications (user_id, kind, ref, title, body, url)
  values (uid, kind, left(ref, 300), left(title, 200), left(coalesce(body, ''), 500), coalesce(nullif(url, ''), '#/'))
  on conflict on constraint notifications_user_id_kind_ref_key do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.notify(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.notify(uuid, text, text, text, text, text) to service_role;

/** Commentaire ou défi effacé : sa notification pas encore lue n'a plus de sens. */
create or replace function public.forget_notice() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.notifications n where n.kind = 'friends' and n.ref = tg_argv[0] || old.id and n.read_at is null;
  return old;
end $$;
revoke all on function public.forget_notice() from public, anon, authenticated;
drop trigger if exists forget_notice on public.activity_comments;
create trigger forget_notice after delete on public.activity_comments for each row execute function public.forget_notice('commentaire:');
drop trigger if exists forget_notice on public.challenges;
create trigger forget_notice after delete on public.challenges for each row execute function public.forget_notice('defi:');

notify pgrst, 'reload schema';
