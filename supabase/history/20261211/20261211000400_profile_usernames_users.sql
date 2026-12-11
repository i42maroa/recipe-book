begin;

alter table public.profiles add column username text;
-- Stable, unique defaults without deriving public handles from private emails.
update public.profiles set username='usuario_'||replace(id::text,'-','');
alter table public.profiles alter column username set not null;
alter table public.profiles add constraint profiles_username_format check(username ~ '^[a-z0-9_]{3,40}$');
alter table public.profiles add constraint profiles_username_unique unique(username);
grant select(username) on public.profiles to anon,authenticated;
grant update(username) on public.profiles to authenticated;

create or replace function public.ensure_profile() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  insert into public.profiles(id,display_name,username)
    select id,left(coalesce(nullif(btrim(raw_user_meta_data->>'full_name'),''),nullif(btrim(raw_user_meta_data->>'name'),''),'Usuario'),80),
      'usuario_'||replace(id::text,'-','') from auth.users where id=auth.uid()
    on conflict(id) do nothing;
  select jsonb_build_object('id',id,'displayName',display_name,'username',username,
    'role',case when public.is_recipe_editor() then 'admin' else 'member' end)
    into result from public.profiles where id=auth.uid();
  return result;
end $$;

-- Include accounts that have registered but have never opened their profile.
create function private.create_user_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id,display_name,username) values(new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'),''),nullif(btrim(new.raw_user_meta_data->>'name'),''),'Usuario'),80),
    'usuario_'||replace(new.id::text,'-','')) on conflict(id) do nothing;
  return new;
end $$;
revoke all on function private.create_user_profile() from public,anon,authenticated;
create trigger user_profile_created after insert on auth.users for each row execute function private.create_user_profile();

create function public.admin_users(p_search text default '',p_offset integer default 0,p_limit integer default 50)
returns table(id uuid,display_name text,username text,email text,role text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset<0
    or p_search is null or char_length(p_search)>200 then
    raise exception 'Parámetros de consulta no válidos.' using errcode='22023'; end if;
  return query select p.id,p.display_name,p.username,u.email::text,
    case when e.user_id is null then 'member' else 'admin' end
    from public.profiles p join auth.users u on u.id=p.id
    left join private.recipe_editors e on e.user_id=p.id
    where btrim(p_search)='' or position(lower(btrim(p_search)) in
      lower(concat_ws(' ',p.display_name,p.username,u.email)))>0
    order by p.username,p.id offset p_offset limit p_limit;
end $$;
revoke all on function public.admin_users(text,integer,integer) from public,anon,authenticated;
grant execute on function public.admin_users(text,integer,integer) to authenticated;

notify pgrst,'reload schema';
commit;
