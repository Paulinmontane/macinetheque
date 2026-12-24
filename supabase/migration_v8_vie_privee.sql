-- ============================================================================
--  MaCinéthèque V8 : vie privée entre amis (audit complet).
--  Déjà collé en prod le 25/12/2026, APRÈS migration_v8_potes.sql (il lui faut
--  la fonction pseudos()). Rejouable, aucune donnée modifiée ni supprimée.
--  Le site n'y perd rien : il passe déjà par les fonctions.
-- ============================================================================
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

-- Fin. Résultat attendu dans Supabase : « Success. No rows returned ».
