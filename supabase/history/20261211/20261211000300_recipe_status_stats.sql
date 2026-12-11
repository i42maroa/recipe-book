begin;

-- Keep the existing fields for older clients and count every state in one scan.
drop function public.get_recipe_stats();
create function public.get_recipe_stats()
returns table(total bigint,pending bigint,draft bigint,done bigint)
language sql stable security invoker set search_path='' as $$
  select count(*),
    count(*) filter(where status='testing'),
    count(*) filter(where status='draft'),
    count(*) filter(where status='published')
  from public.recipes;
$$;
revoke all on function public.get_recipe_stats() from public,anon,authenticated;
grant execute on function public.get_recipe_stats() to anon,authenticated;

notify pgrst,'reload schema';
commit;
