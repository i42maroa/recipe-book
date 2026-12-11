begin;

-- Existing editor membership is the administrator role; it is never writable by members.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  created_at timestamptz not null default now()
);
insert into public.profiles(id,display_name)
select id,left(coalesce(nullif(btrim(raw_user_meta_data->>'full_name'),''),nullif(btrim(raw_user_meta_data->>'name'),''),'Usuario'),80)
from auth.users;
alter table public.profiles enable row level security;
revoke all on public.profiles from public,anon,authenticated;
grant select(id,display_name) on public.profiles to anon,authenticated;
grant update(display_name) on public.profiles to authenticated;
create policy profile_names on public.profiles for select to anon,authenticated using(true);
create policy own_profile on public.profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());

create function public.ensure_profile() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  insert into public.profiles(id,display_name) select id,left(coalesce(nullif(btrim(raw_user_meta_data->>'full_name'),''),nullif(btrim(raw_user_meta_data->>'name'),''),'Usuario'),80)
    from auth.users where id=auth.uid() on conflict(id) do nothing;
  select jsonb_build_object('id',id,'displayName',display_name,'role',case when public.is_recipe_editor() then 'admin' else 'member' end)
    into result from public.profiles where id=auth.uid();
  return result;
end;
$$;
revoke all on function public.ensure_profile() from public,anon;
grant execute on function public.ensure_profile() to authenticated;

alter table public.recipes add column status text not null default 'draft' check(status in ('draft','testing','published'));
update public.recipes set status=case when pending then 'testing' else 'published' end;
alter table public.recipes alter column rating type numeric(4,2);
alter table public.recipes add column rating_count integer not null default 0 check(rating_count>=0);
create index recipes_publication_created on public.recipes(status,created_at desc,id);
create table private.legacy_published_recipes(recipe_id uuid primary key references public.recipes(id) on delete cascade,photo_exempt boolean not null);
insert into private.legacy_published_recipes select r.id,not exists(select 1 from public.recipe_photos p where p.recipe_id=r.id)
  from public.recipes r where status='published';
revoke all on private.legacy_published_recipes from public,anon,authenticated;

create table public.recipe_preferences (
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  favorite boolean not null default false,
  to_cook boolean not null default false,
  rating smallint check(rating between 1 and 10),
  updated_at timestamptz not null default now(),
  primary key(owner_id,recipe_id)
);
alter table public.recipe_preferences enable row level security;
create index recipe_preferences_recipe on public.recipe_preferences(recipe_id);
revoke all on public.recipe_preferences from public,anon,authenticated;
grant select,insert,delete on public.recipe_preferences to authenticated;
grant update(favorite,to_cook,rating,updated_at) on public.recipe_preferences to authenticated;
create policy own_preferences on public.recipe_preferences for all to authenticated
  using(owner_id=auth.uid() and exists(select 1 from public.recipes r where r.id=recipe_id and r.status='published'))
  with check(owner_id=auth.uid() and exists(select 1 from public.recipes r where r.id=recipe_id and r.status='published'));

create function public.recipe_rating_totals(p_id uuid) returns table(average numeric,total integer)
language sql stable security definer set search_path='' as $$
  select round(avg(p.rating),2),count(p.rating)::integer from public.recipe_preferences p
  where p.recipe_id=p_id and exists(select 1 from public.recipes r where r.id=p_id and (r.status='published' or public.is_recipe_editor()));
$$;
revoke all on function public.recipe_rating_totals(uuid) from public;
grant execute on function public.recipe_rating_totals(uuid) to anon,authenticated;

-- Preserve old ratings without attributing them to an arbitrary administrator.
create table private.legacy_recipe_ratings(recipe_id uuid primary key references public.recipes(id) on delete cascade,rating smallint not null);
insert into private.legacy_recipe_ratings select id,rating::smallint from public.recipes where rating is not null;
revoke all on private.legacy_recipe_ratings from public,anon,authenticated;
do $$ declare administrator uuid; begin
  if (select count(*) from private.recipe_editors)=1 then
    select user_id into administrator from private.recipe_editors;
    insert into public.recipe_preferences(owner_id,recipe_id,rating)
      select administrator,recipe_id,rating from private.legacy_recipe_ratings;
    delete from private.legacy_recipe_ratings;
  end if;
end $$;

-- Backfill aggregates before installing publication validation. Legacy testing
-- recipes may be incomplete and must retain their data and mapped status.
update public.recipes r set rating=(select round(avg(rating),2) from public.recipe_preferences p where p.recipe_id=r.id),
  rating_count=(select count(rating) from public.recipe_preferences p where p.recipe_id=r.id);

create table public.recipe_comments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  body text not null check(char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index recipe_comments_recipe_date on public.recipe_comments(recipe_id,created_at,id);
create index recipe_comments_owner_date on public.recipe_comments(owner_id,created_at desc,id);
alter table public.recipe_comments enable row level security;
revoke all on public.recipe_comments from public,anon,authenticated;
grant select on public.recipe_comments to anon,authenticated;
grant insert(recipe_id,body),update(body),delete on public.recipe_comments to authenticated;
create policy read_contributions on public.recipe_comments for select to anon,authenticated
  using(exists(select 1 from public.recipes r where r.id=recipe_id and r.status='published'));
create policy add_contribution on public.recipe_comments for insert to authenticated
  with check(owner_id=auth.uid() and exists(select 1 from public.recipes r where r.id=recipe_id and r.status='published'));
create policy edit_contribution on public.recipe_comments for update to authenticated
  using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create policy delete_contribution on public.recipe_comments for delete to authenticated
  using(owner_id=auth.uid() or public.is_recipe_editor());
create function public.touch_contribution() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=now(); return new; end $$;
create trigger contribution_updated before update on public.recipe_comments for each row execute function public.touch_contribution();

create function public.guard_recipe_publication() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.pending := new.status<>'published';
  if new.status<>'draft' and not (tg_op='UPDATE' and old.status=new.status
    and exists(select 1 from private.legacy_published_recipes where recipe_id=new.id)) then
    if not exists(select 1 from public.recipe_ingredients where recipe_id=new.id)
      or not exists(select 1 from public.recipe_steps where recipe_id=new.id and btrim(description)<>'')
      or new.servings is null then
      raise exception 'Completa los ingredientes, la preparación y los comensales antes de pasar a Por probar.' using errcode='22023';
    end if;
  end if;
  if new.status='published' and not exists(select 1 from public.recipe_photos where recipe_id=new.id)
    and not (tg_op='UPDATE' and old.status='published' and exists(select 1 from private.legacy_published_recipes where recipe_id=new.id and photo_exempt)) then
    raise exception 'Añade al menos una foto final antes de publicar la receta.' using errcode='22023';
  end if;
  return new;
end $$;
create trigger recipe_publication before insert or update on public.recipes for each row execute function public.guard_recipe_publication();
create function public.guard_published_photos() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.recipes where id=old.recipe_id for update;
  if exists(select 1 from public.recipes where id=old.recipe_id and status='published')
    and not exists(select 1 from private.legacy_published_recipes where recipe_id=old.recipe_id and photo_exempt)
    and not exists(select 1 from public.recipe_photos where recipe_id=old.recipe_id) then
    raise exception 'Una receta publicada necesita una foto final. Cambia primero su estado.' using errcode='22023';
  end if;
  return null;
end $$;
create constraint trigger published_photos after delete or update on public.recipe_photos deferrable initially deferred
  for each row execute function public.guard_published_photos();

drop policy public_read on public.recipes;
create policy published_recipes on public.recipes for select to anon,authenticated using(status='published' or public.is_recipe_editor());
do $$ declare tab text; begin
  foreach tab in array array['recipe_ingredients','recipe_steps','recipe_cuisine_types','recipe_photos','recipe_ingredient_alternatives'] loop
    execute format('drop policy if exists public_read on public.%I',tab);
    -- Alternatives originally use a differently named public policy.
    execute format('drop policy if exists alternatives_public_read on public.%I',tab);
    execute format('create policy published_recipe_data on public.%I for select to anon,authenticated using (exists(select 1 from public.recipes r where r.id=recipe_id))',tab);
  end loop;
end $$;
-- Restrictive guards also cover any older permissive SELECT policy.
do $$ declare tab text; begin
  foreach tab in array array['recipe_ingredients','recipe_steps','recipe_cuisine_types','recipe_photos','recipe_ingredient_alternatives'] loop
    execute format('create policy publication_read_guard on public.%I as restrictive for select to anon,authenticated using(exists(select 1 from public.recipes r where r.id=recipe_id))',tab);
  end loop;
end $$;

alter function public.save_recipe(uuid,jsonb) rename to save_recipe_before_profiles;
create function public.save_recipe(p_id uuid,p_recipe jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; target text; cuisine text;
begin
  if not public.is_recipe_editor() then raise exception 'Solo los administradores pueden editar recetas.' using errcode='42501'; end if;
  select status into target from public.recipes where id=p_id;
  target:=coalesce(p_recipe->>'status',target,'draft');
  if target not in ('draft','testing','published') then raise exception 'Estado no válido.' using errcode='22023'; end if;
  if jsonb_array_length(coalesce(p_recipe->'ingredientIds','[]'))=0 and target='draft' then
    if nullif(btrim(p_recipe->>'name'),'') is null then raise exception 'Indica el nombre del borrador.' using errcode='22023'; end if;
    rid:=coalesce(p_id,gen_random_uuid());
    insert into public.recipes(id,name,pending,minutes,servings,meal_types,source_url,annotations,fitness,difficulty)
      values(rid,p_recipe->>'name',true,(p_recipe->>'minutes')::integer,(p_recipe->>'servings')::integer,
        array(select jsonb_array_elements_text(coalesce(p_recipe->'mealTypes','[]'))),p_recipe->>'sourceUrl',p_recipe->>'annotations',coalesce((p_recipe->>'fitness')::boolean,false),p_recipe->>'difficulty')
      on conflict(id) do update set name=excluded.name,minutes=excluded.minutes,servings=excluded.servings,meal_types=excluded.meal_types,
        source_url=excluded.source_url,annotations=excluded.annotations,fitness=excluded.fitness,difficulty=excluded.difficulty,status='draft',updated_at=now();
    delete from public.recipe_ingredients where recipe_id=rid;
    delete from public.recipe_steps where recipe_id=rid;
    insert into public.recipe_steps(recipe_id,position,description) select rid,ordinality,value from jsonb_array_elements_text(coalesce(p_recipe->'steps','[]')) with ordinality;
    delete from public.recipe_cuisine_types where recipe_id=rid;
    for cuisine in select jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]')) loop
      insert into public.cuisine_types(name) values(cuisine) on conflict(name) do nothing;
      insert into public.recipe_cuisine_types select rid,id from public.cuisine_types where name=cuisine;
    end loop;
  else
    rid:=public.save_recipe_before_profiles(p_id,(p_recipe-'rating'-'status')||jsonb_build_object('pending',true,'rating',null));
  end if;
  update public.recipes set status=target,rating=t.average,rating_count=t.total
    from public.recipe_rating_totals(rid) t where id=rid;
  return rid;
end $$;
revoke all on function public.save_recipe(uuid,jsonb) from public,anon;
grant execute on function public.save_recipe(uuid,jsonb) to authenticated;

alter function public.save_recipe_optimized(uuid,jsonb) rename to save_recipe_optimized_before_profiles;
create function public.save_recipe_optimized(p_id uuid,p_recipe jsonb)
returns table(id uuid,stats_changed boolean,version timestamptz) language plpgsql security definer set search_path='' as $$
declare saved record;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  select * into saved from public.save_recipe_optimized_before_profiles(p_id,p_recipe-'rating');
  return query select saved.id,true,r.updated_at from public.recipes r where r.id=saved.id;
end $$;
revoke all on function public.save_recipe_optimized(uuid,jsonb) from public,anon;
grant execute on function public.save_recipe_optimized(uuid,jsonb) to authenticated;
revoke all on function public.save_recipe_before_profiles(uuid,jsonb),public.save_recipe_optimized_before_profiles(uuid,jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.update_mcp_recipe(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_recipe public.recipes%rowtype;
  payload jsonb; ingredient_ids jsonb; amounts jsonb; amount_changes jsonb;
  field text; item jsonb; entry record; saved record; next_version timestamptz;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode='42501';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes='{}'::jsonb then
    raise exception 'Indica los cambios de la receta.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(p_changes) k where k not in
    ('name','ingredientIds','ingredientAmounts','minutes','servings','steps','status','mealTypes',
     'cuisineTypes','sourceUrl','annotations','fitness','difficulty')) then
    raise exception 'Campo de receta no permitido.' using errcode='22023';
  end if;
  select * into current_recipe from public.recipes where id=p_id for update;
  if not found then raise exception 'La receta no existe.' using errcode='P0002'; end if;
  if p_expected_version is null or current_recipe.updated_at is distinct from p_expected_version then
    raise exception 'La receta ha cambiado. Consúltala otra vez.' using errcode='PT409';
  end if;

  foreach field in array array['name','sourceUrl','annotations'] loop
    if p_changes ? field and jsonb_typeof(p_changes->field) is distinct from 'string' then
      raise exception 'Texto de receta no válido.' using errcode='22023';
    end if;
  end loop;
  if p_changes ? 'name' and length(trim(p_changes->>'name')) not between 1 and 200
    or p_changes ? 'annotations' and length(p_changes->>'annotations')>20000
    or p_changes ? 'sourceUrl' and p_changes->>'sourceUrl'<>'' and p_changes->>'sourceUrl' !~ '^https?://' then
    raise exception 'Texto de receta no válido.' using errcode='22023';
  end if;
  foreach field in array array['fitness'] loop
    if p_changes ? field and jsonb_typeof(p_changes->field) is distinct from 'boolean' then
      raise exception 'Estado de receta no válido.' using errcode='22023';
    end if;
  end loop;
  foreach field in array array['minutes','servings'] loop
    if p_changes ? field and p_changes->field <> 'null'::jsonb then
      if jsonb_typeof(p_changes->field) is distinct from 'number' then
        raise exception 'Número de receta no válido.' using errcode='22023';
      end if;
      if (p_changes->>field)::numeric <> trunc((p_changes->>field)::numeric)
        or (p_changes->>field)::numeric < 1
        or (p_changes->>field)::numeric > (case field when 'minutes' then 100000 when 'servings' then 10000 else 10 end) then
        raise exception 'Número de receta fuera de rango.' using errcode='22023';
      end if;
    end if;
  end loop;
  if p_changes ? 'difficulty' and p_changes->'difficulty'<>'null'::jsonb
    and (jsonb_typeof(p_changes->'difficulty')<>'string' or p_changes->>'difficulty' not in ('Fácil','Media','Difícil')) then
    raise exception 'Dificultad no válida.' using errcode='22023';
  end if;
  foreach field in array array['ingredientIds','steps','mealTypes','cuisineTypes'] loop
    if p_changes ? field then
      if jsonb_typeof(p_changes->field) is distinct from 'array' then
        raise exception 'Lista de receta no válida.' using errcode='22023';
      end if;
      if jsonb_array_length(p_changes->field)>(case field when 'mealTypes' then 4 when 'cuisineTypes' then 10 else 100 end) then
        raise exception 'Lista de receta demasiado larga.' using errcode='22023';
      end if;
      for item in select value from jsonb_array_elements(p_changes->field) loop
        if jsonb_typeof(item) is distinct from 'string' then
          raise exception 'Elemento de receta no válido.' using errcode='22023';
        end if;
        if field='steps' and length(trim(item#>>'{}')) not between 1 and 10000
          or field='mealTypes' and item#>>'{}' not in ('Desayuno','Entrante','Plato','Postre')
          or field='cuisineTypes' and item#>>'{}' not in ('Española','Italiana','Mexicana','Japonesa','China','India','Francesa','Peruana','Árabe','Otra') then
          raise exception 'Elemento de receta no válido.' using errcode='22023';
        end if;
      end loop;
    end if;
  end loop;

  select coalesce(jsonb_agg(ingredient_id::text order by ingredient_id),'[]'::jsonb),
    coalesce(jsonb_object_agg(ingredient_id::text,public.measured_amount_json(
      amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)),'{}'::jsonb)
    into ingredient_ids,amounts from public.recipe_ingredients where recipe_id=p_id;
  if p_changes ? 'ingredientIds' then
    select coalesce(jsonb_agg((value#>>'{}')::uuid::text order by ordinality),'[]'::jsonb)
      into ingredient_ids from jsonb_array_elements(p_changes->'ingredientIds') with ordinality;
  end if;
  if (select count(distinct value) from jsonb_array_elements_text(ingredient_ids))<>jsonb_array_length(ingredient_ids) then
    raise exception 'Selecciona ingredientes sin duplicados.' using errcode='22023';
  end if;
  amount_changes := coalesce(p_changes->'ingredientAmounts','{}'::jsonb);
  if jsonb_typeof(amount_changes) is distinct from 'object' then
    raise exception 'Cantidades no válidas.' using errcode='22023';
  end if;
  for entry in select key,value from jsonb_each(amount_changes) loop
    if not (ingredient_ids ? entry.key::uuid::text) then
      raise exception 'Cantidad de un ingrediente no seleccionado.' using errcode='22023';
    end if;
    amounts := amounts || jsonb_build_object(entry.key::uuid::text,entry.value);
  end loop;

  payload := jsonb_build_object(
    'name',current_recipe.name,'minutes',current_recipe.minutes,'servings',current_recipe.servings,
    'status',current_recipe.status,'mealTypes',to_jsonb(current_recipe.meal_types),
    'sourceUrl',current_recipe.source_url,'annotations',current_recipe.annotations,
    'fitness',current_recipe.fitness,'difficulty',current_recipe.difficulty,
    'steps',coalesce((select jsonb_agg(description order by position) from public.recipe_steps where recipe_id=p_id),'[]'::jsonb),
    'cuisineTypes',coalesce((select jsonb_agg(c.name order by c.name) from public.recipe_cuisine_types rc
      join public.cuisine_types c on c.id=rc.cuisine_type_id where rc.recipe_id=p_id),'[]'::jsonb)
  ) || p_changes || jsonb_build_object('ingredientIds',ingredient_ids,'ingredientAmounts',amounts);
  if payload->>'status' not in ('draft','testing','published') then
    raise exception 'Estado no válido.' using errcode='22023';
  end if;
  if p_changes ? 'name' then payload := jsonb_set(payload,'{name}',to_jsonb(trim(p_changes->>'name'))); end if;
  select * into saved from public.save_recipe_optimized(p_id,payload);
  -- Preserve microsecond precision and advance the version even inside a long transaction.
  update public.recipes set updated_at=greatest(clock_timestamp(),current_recipe.updated_at+interval '1 microsecond')
    where id=p_id returning updated_at into next_version;
  return jsonb_build_object('id',saved.id,'version',next_version,'stats_changed',saved.stats_changed);
end;
$function$;
revoke all on function public.update_mcp_recipe(uuid,jsonb,timestamptz) from public,anon;
grant execute on function public.update_mcp_recipe(uuid,jsonb,timestamptz) to authenticated;
create function public.set_recipe_publication(p_id uuid,p_status text,p_expected_version timestamptz) returns void
language plpgsql security invoker set search_path='' as $$
declare current_version timestamptz;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  select updated_at into current_version from public.recipes where id=p_id for update;
  if not found then raise exception 'La receta no existe.' using errcode='P0002'; end if;
  if current_version is distinct from p_expected_version then raise exception 'La receta ha cambiado. Recárgala antes de publicar.' using errcode='PT409'; end if;
  update public.recipes set status=p_status,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=p_id;
end $$;
revoke all on function public.set_recipe_publication(uuid,text,timestamptz) from public,anon;
grant execute on function public.set_recipe_publication(uuid,text,timestamptz) to authenticated;

-- Aggregate ratings bypass preference RLS only inside this narrowly scoped trigger.
create function public.refresh_recipe_rating() returns trigger language plpgsql security definer set search_path='' as $$
declare rid uuid:=coalesce(new.recipe_id,old.recipe_id);
begin
  if tg_op='UPDATE' and new.rating is not distinct from old.rating then return null; end if;
  if tg_op='INSERT' and new.rating is null then return null; end if;
  if tg_op='DELETE' and old.rating is null then return null; end if;
  perform 1 from public.recipes where id=rid for no key update;
  update public.recipes set rating=(select round(avg(rating),2) from public.recipe_preferences where recipe_id=rid),
    rating_count=(select count(rating) from public.recipe_preferences where recipe_id=rid) where id=rid;
  return null;
end $$;
create trigger preference_rating after insert or update of rating or delete on public.recipe_preferences
  for each row execute function public.refresh_recipe_rating();
drop function public.rate_recipe(uuid,integer);
create function public.rate_recipe(p_id uuid,p_rating integer) returns table(id uuid,rating numeric,pending boolean,stats_changed boolean)
language plpgsql security invoker set search_path='' as $$
begin
  perform public.ensure_profile();
  insert into public.recipe_preferences(owner_id,recipe_id,rating) values(auth.uid(),p_id,p_rating)
    on conflict(owner_id,recipe_id) do update set rating=excluded.rating,updated_at=now();
  return query select r.id,r.rating,r.pending,false from public.recipes r where r.id=p_id;
end $$;
revoke all on function public.rate_recipe(uuid,integer) from public,anon;
grant execute on function public.rate_recipe(uuid,integer) to authenticated;
create function public.set_recipe_preferences(p_recipe_id uuid,p_changes jsonb) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform public.ensure_profile();
  if jsonb_typeof(p_changes) is distinct from 'object'
    or exists(select 1 from jsonb_object_keys(p_changes) k where k not in ('favorite','to_cook','rating'))
    or (p_changes ? 'favorite' and jsonb_typeof(p_changes->'favorite')<>'boolean')
    or (p_changes ? 'to_cook' and jsonb_typeof(p_changes->'to_cook')<>'boolean') then
    raise exception 'Preferencias no válidas.' using errcode='22023'; end if;
  insert into public.recipe_preferences(owner_id,recipe_id,favorite,to_cook,rating)
    values(auth.uid(),p_recipe_id,coalesce((p_changes->>'favorite')::boolean,false),coalesce((p_changes->>'to_cook')::boolean,false),(p_changes->>'rating')::smallint)
    on conflict(owner_id,recipe_id) do update set
      favorite=case when p_changes ? 'favorite' then excluded.favorite else recipe_preferences.favorite end,
      to_cook=case when p_changes ? 'to_cook' then excluded.to_cook else recipe_preferences.to_cook end,
      rating=case when p_changes ? 'rating' then excluded.rating else recipe_preferences.rating end,updated_at=now();
end $$;
revoke all on function public.set_recipe_preferences(uuid,jsonb) from public,anon;
grant execute on function public.set_recipe_preferences(uuid,jsonb) to authenticated;
create or replace function public.get_recipe_stats() returns table(total bigint,pending bigint)
language sql stable security invoker set search_path='' as $$
  select count(*),count(*) filter(where status='testing') from public.recipes;
$$;

create function public.admin_profiles() returns table(id uuid,display_name text,role text)
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  return query select p.id,p.display_name,case when e.user_id is null then 'member' else 'admin' end
    from public.profiles p left join private.recipe_editors e on e.user_id=p.id order by p.display_name,p.id;
end $$;
create function public.admin_set_role(p_id uuid,p_admin boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  lock table private.recipe_editors in exclusive mode;
  if p_admin then insert into private.recipe_editors(user_id) values(p_id) on conflict do nothing;
  else
    if exists(select 1 from private.recipe_editors where user_id=p_id) and (select count(*) from private.recipe_editors)<2 then
      raise exception 'Debe quedar al menos un administrador.' using errcode='22023'; end if;
    delete from private.recipe_editors where user_id=p_id;
  end if;
end $$;
revoke all on function public.admin_profiles(),public.admin_set_role(uuid,boolean) from public,anon;
grant execute on function public.admin_profiles(),public.admin_set_role(uuid,boolean) to authenticated;

-- All photos use short-lived authorized links, including while a recipe is a draft.
update storage.buckets set public=false where id='recipe-photos';
drop policy recipe_photos_read on storage.objects;
create policy recipe_photos_read on storage.objects for select to anon,authenticated using(bucket_id='recipe-photos' and
  (public.is_recipe_editor() or exists(select 1 from public.recipe_photos p where p.storage_path=name)));

-- Shopping lists now live exclusively in each signed-in browser.
drop function public.save_shopping_list(jsonb,bigint);
drop table public.shopping_lists;

revoke all on function public.guard_recipe_publication(),public.guard_published_photos(),public.refresh_recipe_rating(),public.touch_contribution()
  from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
