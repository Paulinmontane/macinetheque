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
--  Ce fichier contient le schéma COMPLET (versions 2, 3 et 4 comprises). Si ta
--  base a été créée avec une version précédente du site, colle plutôt
--  supabase/migration_v2.sql, puis migration_v3.sql, puis migration_v4.sql (le résultat est
--  le même).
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
    insert into public.daily_visits (user_id, day, visits) values (auth.uid(), today, 1)
      on conflict (user_id, day) do update set visits = least(public.daily_visits.visits + 1, 500);
    update public.daily_stats set visits = visits + 1 where day = today;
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

/** Tous les comptes, pour la page Admin (rien si on n'est pas admin). Peu précis : pas d'œuvres. */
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
    bannir / debannir / deconnecter / supprimer (tout admin, jamais sur un admin permanent ni sur soi). */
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
    insert into public.daily_visits (user_id, day, visits) values (auth.uid(), today, 1)
      on conflict (user_id, day) do update set visits = least(public.daily_visits.visits + 1, 500);
    update public.daily_stats set visits = visits + 1 where day = today;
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

/** Tous les comptes, pour la page Admin (rien si on n'est pas admin). Peu précis : pas d'œuvres. */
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
    bannir / debannir / deconnecter / supprimer (tout admin, jamais sur un admin permanent ni sur soi). */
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


-- Fin du script. Résultat attendu dans Supabase : « Success. No rows returned ».
