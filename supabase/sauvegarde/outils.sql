-- ============================================================================
--  MaCinéthèque — sauvegarde de la base avant une version, et retour arrière.
--  Mode d'emploi : supabase/sauvegarde/RETOUR.md
-- ============================================================================
--  Coller ce fichier dans le SQL Editor de Supabase (rejouable). Il n'efface et
--  ne copie rien tout seul : il installe des outils dans le schéma privé
--  « sauvegarde_outils », que le site et ses utilisateurs ne peuvent pas voir.
--
--    select * from sauvegarde_outils.copier('avant_v8');     -- faire la copie
--    select sauvegarde_outils.exporter('avant_v8') as sauvegarde; -- fichier à télécharger
--    select * from sauvegarde_outils.recuperer('avant_v8');  -- remettre ce qui manque
--    select * from sauvegarde_outils.restaurer('avant_v8');  -- tout remettre comme avant
--    select sauvegarde_outils.recreer_comptes('avant_v8');   -- seulement si la base a été perdue
--    drop schema sauvegarde_avant_v8 cascade;                -- jeter la copie (version stable)
-- ============================================================================

create schema if not exists sauvegarde_outils;
revoke all on schema sauvegarde_outils from public, anon, authenticated;

-- Colonnes communes à deux tables (hors colonnes calculées) : la base a pu
-- gagner des colonnes depuis la copie, elles prennent leur valeur par défaut.
create or replace function sauvegarde_outils.colonnes(source regclass, cible regclass) returns text
language sql stable set search_path = '' as $$
  select string_agg(pg_catalog.quote_ident(c.attname), ', ' order by c.attnum)
  from pg_catalog.pg_attribute c
  join pg_catalog.pg_attribute s on s.attrelid = source and s.attname = c.attname and s.attnum > 0 and not s.attisdropped
  where c.attrelid = cible and c.attnum > 0 and not c.attisdropped and c.attgenerated = ''
$$;

-- ---------------------------------------------------------------------------
--  Copier : toutes les tables du site + les comptes, dans « sauvegarde_<nom> ».
--  Une copie existante n'est jamais écrasée.
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.copier(nom text) returns table (table_copiee text, lignes bigint)
language plpgsql set search_path = '' as $$
declare
  s text := 'sauvegarde_' || nom;
  t record;
  n bigint;
begin
  if pg_catalog.to_regnamespace(pg_catalog.quote_ident(s)) is not null then
    raise exception 'La copie « % » existe déjà : elle n''est pas écrasée. Choisis un autre nom.', nom;
  end if;
  execute pg_catalog.format('create schema %I', s);
  execute pg_catalog.format('revoke all on schema %I from public, anon, authenticated', s);
  -- personne n'écrit pendant la copie : toutes les tables sont du même instant
  for t in select tablename from pg_catalog.pg_tables where schemaname = 'public' order by tablename loop
    execute pg_catalog.format('lock table public.%I in share mode', t.tablename);
  end loop;
  for t in
    select 'public' as sch, tablename as tab, tablename as copie from pg_catalog.pg_tables where schemaname = 'public'
    union all select 'auth', 'users', '_comptes'
    union all select 'auth', 'identities', '_identites'
    order by 3
  loop
    execute pg_catalog.format('create table %I.%I as table %I.%I', s, t.copie, t.sch, t.tab);
    execute pg_catalog.format('alter table %I.%I enable row level security', s, t.copie);
    execute pg_catalog.format('select count(*) from %I.%I', s, t.copie) into n;
    table_copiee := t.copie; lignes := n; return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
--  Après une remise en place : retirer les lignes qui ne tiennent plus à rien
--  (compte supprimé depuis la copie, élément disparu…).
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.nettoyer_orphelins() returns void
language plpgsql set search_path = '' as $$
declare
  f record;
  n bigint;
  total bigint;
begin
  loop
    total := 0;
    for f in
      select c.conrelid::regclass as enfant, c.confrelid::regclass as parent, c.confdeltype,
        (select string_agg(pg_catalog.format('e.%I is not null', a.attname), ' and ')
           from pg_catalog.unnest(c.conkey) k join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = k) as remplies,
        (select string_agg(pg_catalog.format('p.%I = e.%I', pa.attname, ea.attname), ' and ')
           from unnest(c.conkey, c.confkey) k(e, p)
           join pg_catalog.pg_attribute ea on ea.attrelid = c.conrelid and ea.attnum = k.e
           join pg_catalog.pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = k.p) as jointure,
        (select string_agg(pg_catalog.format('%I = null', a.attname), ', ')
           from pg_catalog.unnest(c.conkey) k join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = k) as vider
      from pg_catalog.pg_constraint c
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    loop
      if f.confdeltype = 'n' then
        execute pg_catalog.format('update %s e set %s where %s and not exists (select 1 from %s p where %s)', f.enfant, f.vider, f.remplies, f.parent, f.jointure);
      else
        execute pg_catalog.format('delete from %s e where %s and not exists (select 1 from %s p where %s)', f.enfant, f.remplies, f.parent, f.jointure);
      end if;
      get diagnostics n = row_count;
      total := total + n;
    end loop;
    exit when total = 0;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
--  Les numéros automatiques (id) repartent après le plus grand numéro présent.
--  Sans cela, sur une base neuve, le premier ajout échoue (« duplicate key »).
--  Un compteur n'est jamais reculé.
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.recaler_compteurs() returns void
language plpgsql set search_path = '' as $$
declare r record;
begin
  for r in
    select c.relname as tab, a.attname as col,
      pg_catalog.pg_get_serial_sequence(pg_catalog.format('public.%I', c.relname), a.attname) as seq
    from pg_catalog.pg_class c
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  loop
    continue when r.seq is null;
    execute pg_catalog.format(
      'select pg_catalog.setval(%L, m.n) from (select max(%I) as n from public.%I) m, %s s where m.n > case when s.is_called then s.last_value else s.last_value - 1 end',
      r.seq, r.col, r.tab, r.seq);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
--  Remettre les données. ecraser = false : ajoute seulement les lignes
--  disparues. ecraser = true : chaque table redevient celle de la copie.
--  Les secrets (clés) actuels ne sont jamais remplacés par les anciens.
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.remettre(nom text, ecraser boolean) returns table (table_remise text, lignes bigint)
language plpgsql set search_path = '' as $$
declare
  s text := 'sauvegarde_' || nom;
  t record;
  cols text;
  n bigint;
  connus bigint;
  presents bigint;
begin
  if pg_catalog.to_regnamespace(pg_catalog.quote_ident(s)) is null then
    raise exception 'La copie « % » n''existe pas.', nom;
  end if;
  -- garde-fou : base neuve sans les comptes → tout serait jugé « orphelin »
  execute pg_catalog.format('select count(*), count(u.id) from %I._comptes c left join auth.users u on u.id = c.id', s) into connus, presents;
  if connus > 0 and presents = 0 then
    raise exception 'Aucun compte de la copie n''existe ici. Lance d''abord : select sauvegarde_outils.recreer_comptes(''%'');', nom;
  end if;
  -- ni déclencheurs (compteurs, notifications, dates) ni contrôles de liens pendant la remise
  execute 'set local session_replication_role = replica';
  for t in
    select p.tablename as tab from pg_catalog.pg_tables p
    join pg_catalog.pg_tables c on c.schemaname = s and c.tablename = p.tablename
    where p.schemaname = 'public' and p.tablename <> 'app_secrets' order by 1
  loop
    cols := sauvegarde_outils.colonnes(pg_catalog.format('%I.%I', s, t.tab)::regclass, pg_catalog.format('public.%I', t.tab)::regclass);
    if ecraser then execute pg_catalog.format('delete from public.%I', t.tab); end if;
    execute pg_catalog.format('insert into public.%I (%s) overriding system value select %s from %I.%I on conflict do nothing', t.tab, cols, cols, s, t.tab);
    get diagnostics n = row_count;
    table_remise := t.tab; lignes := n; return next;
  end loop;
  perform sauvegarde_outils.nettoyer_orphelins();
  perform sauvegarde_outils.recaler_compteurs();
  execute 'set local session_replication_role = origin';
end $$;

create or replace function sauvegarde_outils.recuperer(nom text) returns table (table_remise text, lignes_ajoutees bigint)
language sql set search_path = '' as $$ select * from sauvegarde_outils.remettre(nom, false) $$;

-- Retour complet : l'état actuel est d'abord copié, pour pouvoir revenir sur le retour.
create or replace function sauvegarde_outils.restaurer(nom text) returns table (table_remise text, lignes bigint)
language plpgsql set search_path = '' as $$
declare
  avant text := 'avant_retour_' || pg_catalog.to_char(pg_catalog.clock_timestamp(), 'YYYYMMDD_HH24MISS_MS');
begin
  perform sauvegarde_outils.copier(avant);
  raise notice 'État d''avant le retour gardé dans la copie « % ».', avant;
  return query select * from sauvegarde_outils.remettre(nom, true);
end $$;

-- ---------------------------------------------------------------------------
--  Recréer les comptes manquants (base perdue et refaite de zéro). Ne pas
--  utiliser autrement : cela ferait revenir les comptes supprimés.
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.recreer_comptes(nom text) returns bigint
language plpgsql set search_path = '' as $$
declare
  s text := 'sauvegarde_' || nom;
  t record;
  cols text;
  n bigint;
  total bigint := 0;
begin
  for t in select * from (values ('_comptes', 'users'), ('_identites', 'identities')) v(copie, tab) loop
    cols := sauvegarde_outils.colonnes(pg_catalog.format('%I.%I', s, t.copie)::regclass, pg_catalog.format('auth.%I', t.tab)::regclass);
    execute pg_catalog.format('insert into auth.%I (%s) select %s from %I.%I on conflict do nothing', t.tab, cols, cols, s, t.copie);
    get diagnostics n = row_count;
    if t.tab = 'users' then total := n; end if;
  end loop;
  return total;
end $$;

-- ---------------------------------------------------------------------------
--  Exporter la copie en un seul texte, à garder HORS de Supabase et HORS de
--  GitHub (il contient les données de tout le monde). Sans les clés secrètes.
--  Il décrit aussi la structure réelle de la base au moment de l'export.
-- ---------------------------------------------------------------------------
create or replace function sauvegarde_outils.exporter(nom text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  s text := 'sauvegarde_' || nom;
  t record;
  lignes jsonb;
  tables jsonb := '{}';
  taches jsonb;
begin
  for t in select tablename from pg_catalog.pg_tables where schemaname = s and tablename <> 'app_secrets' order by 1 loop
    execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I.%I x', s, t.tablename) into lignes;
    tables := tables || pg_catalog.jsonb_build_object(t.tablename, lignes);
  end loop;
  if pg_catalog.to_regclass('cron.job') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''nom'', jobname, ''horaire'', schedule, ''commande'', command)), ''[]'') from cron.job' into taches;
  end if;
  return pg_catalog.jsonb_build_object(
    'copie', nom,
    'exporte_le', pg_catalog.now(),
    'tables', tables,
    'structure', pg_catalog.jsonb_build_object(
      'colonnes', (select jsonb_agg(jsonb_build_array(table_name, column_name, data_type, is_nullable, column_default) order by table_name, ordinal_position) from information_schema.columns where table_schema = 'public'),
      'contraintes', (select jsonb_agg(jsonb_build_array(conrelid::regclass::text, conname, pg_catalog.pg_get_constraintdef(oid)) order by 1) from pg_catalog.pg_constraint where connamespace = 'public'::regnamespace),
      'index', (select jsonb_agg(indexdef order by indexname) from pg_catalog.pg_indexes where schemaname = 'public'),
      'vues', (select jsonb_agg(jsonb_build_array(viewname, definition) order by viewname) from pg_catalog.pg_views where schemaname = 'public'),
      'fonctions', (select jsonb_agg(pg_catalog.pg_get_functiondef(oid) order by proname) from pg_catalog.pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'),
      'declencheurs', (select jsonb_agg(pg_catalog.pg_get_triggerdef(g.oid) order by g.tgname) from pg_catalog.pg_trigger g join pg_catalog.pg_class c on c.oid = g.tgrelid where not g.tgisinternal and c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace)),
      'regles_rls', (select jsonb_agg(to_jsonb(p) order by p.tablename, p.policyname) from pg_catalog.pg_policies p where p.schemaname = 'public'),
      'taches_planifiees', taches));
end $$;

revoke all on all functions in schema sauvegarde_outils from public, anon, authenticated;
