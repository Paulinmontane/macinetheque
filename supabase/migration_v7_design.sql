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
