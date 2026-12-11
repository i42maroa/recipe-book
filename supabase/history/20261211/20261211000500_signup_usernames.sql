begin;

-- Existing accounts keep their current handles; new OAuth accounts choose one on return.
alter table public.profiles add column needs_username boolean not null default false;

-- Registration creates the Auth user and its chosen handle in the same transaction.
-- The existing profiles_username_unique constraint also resolves concurrent signups.
create or replace function private.create_user_profile() returns trigger
language plpgsql security definer set search_path='' as $$
declare handle text;
begin
  if new.raw_user_meta_data ? 'username' then
    handle := lower(regexp_replace(btrim(new.raw_user_meta_data->>'username'),'^@',''));
    if handle is null or handle !~ '^[a-z0-9_]{3,40}$' then
      raise exception 'El usuario debe tener entre 3 y 40 letras, números o guiones bajos.' using errcode='22023';
    end if;
  else
    handle := 'usuario_'||replace(new.id::text,'-','');
  end if;
  insert into public.profiles(id,display_name,username,needs_username) values(new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'),''),nullif(btrim(new.raw_user_meta_data->>'name'),''),'Usuario'),80),
    handle,not (new.raw_user_meta_data ? 'username'));
  return new;
end $$;
revoke all on function private.create_user_profile() from public,anon,authenticated;

create function private.complete_profile_username() returns trigger
language plpgsql set search_path='' as $$
begin
  new.needs_username := false;
  return new;
end $$;
revoke all on function private.complete_profile_username() from public,anon,authenticated;
create trigger profile_username_chosen before update of username on public.profiles
  for each row execute function private.complete_profile_username();

create or replace function public.ensure_profile() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  insert into public.profiles(id,display_name,username,needs_username)
    select id,left(coalesce(nullif(btrim(raw_user_meta_data->>'full_name'),''),nullif(btrim(raw_user_meta_data->>'name'),''),'Usuario'),80),
      case when raw_user_meta_data ? 'username' then lower(regexp_replace(btrim(raw_user_meta_data->>'username'),'^@',''))
        else 'usuario_'||replace(id::text,'-','') end,
      not (raw_user_meta_data ? 'username') from auth.users where id=auth.uid()
        and not exists(select 1 from public.profiles p where p.id=auth.uid())
    on conflict(id) do nothing;
  select jsonb_build_object('id',id,'displayName',display_name,'username',username,'needsUsername',needs_username,
    'role',case when public.is_recipe_editor() then 'admin' else 'member' end)
    into result from public.profiles where id=auth.uid();
  return result;
end $$;

create function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(handle ~ '^[a-z0-9_]{3,40}$',false)
    and not exists(select 1 from public.profiles p where p.username=handle)
  from (select lower(regexp_replace(btrim(p_username),'^@','')) as handle) normalized;
$$;
revoke all on function public.username_available(text) from public,anon,authenticated;
grant execute on function public.username_available(text) to anon,authenticated;

notify pgrst,'reload schema';
commit;
