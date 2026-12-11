-- Current Laurel schema. EMPTY Supabase projects only; see supabase/README.md.

begin;

create extension if not exists pgcrypto;

create schema if not exists private;

revoke all on schema private from public,anon,authenticated;

grant usage on schema private to supabase_auth_admin;

set local check_function_bodies=false;

create table "private"."legacy_published_recipes" (
  "recipe_id" uuid not null,
  "photo_exempt" boolean not null
);

create table "private"."legacy_recipe_annotations" (
  "recipe_id" uuid not null,
  "comment_id" uuid
);

create table "private"."legacy_recipe_ratings" (
  "recipe_id" uuid not null,
  "rating" smallint not null
);

create table "private"."mcp_oauth_clients" (
  "client_id" text not null,
  "resource" text not null
);

create table "private"."recipe_editors" (
  "user_id" uuid not null,
  "created_at" timestamp with time zone default now() not null
);

create table "public"."cuisine_types" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null
);

create table "public"."ingredient_components" (
  "parent_ingredient_id" uuid not null,
  "component_ingredient_id" uuid not null,
  "amount_kind" text not null,
  "amount_value" numeric,
  "amount_unit" text,
  "amount_base_unit" text,
  "amount_unit_quantity" numeric
);

create table "public"."ingredients" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "category" text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "base_unit" text not null,
  "unit_quantity" numeric,
  "annotations" text
);

create table "public"."meal_plans" (
  "id" uuid default gen_random_uuid() not null,
  "owner_id" uuid default auth.uid() not null,
  "name" text not null,
  "kind" text not null,
  "start_date" date not null,
  "end_date" date not null,
  "servings" integer not null,
  "entries" jsonb default '[]'::jsonb not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table "public"."profiles" (
  "id" uuid not null,
  "display_name" text not null,
  "created_at" timestamp with time zone default now() not null,
  "username" text not null,
  "needs_username" boolean default false not null
);

create table "public"."recipe_comments" (
  "id" uuid default gen_random_uuid() not null,
  "owner_id" uuid default auth.uid() not null,
  "recipe_id" uuid not null,
  "body" text not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);

create table "public"."recipe_cuisine_types" (
  "recipe_id" uuid not null,
  "cuisine_type_id" uuid not null
);

create table "public"."recipe_ingredient_alternatives" (
  "recipe_id" uuid not null,
  "ingredient_id" uuid not null,
  "alternative_ingredient_id" uuid not null,
  "position" integer not null,
  "amount_kind" text not null,
  "amount_value" numeric,
  "amount_unit" text,
  "amount_base_unit" text,
  "amount_unit_quantity" numeric
);

create table "public"."recipe_ingredients" (
  "recipe_id" uuid not null,
  "ingredient_id" uuid not null,
  "amount_kind" text not null,
  "amount_value" numeric,
  "amount_unit" text,
  "amount_base_unit" text,
  "amount_unit_quantity" numeric,
  "role" text default 'main'::text not null
);

create table "public"."recipe_photo_cleanup" (
  "storage_path" text not null,
  "created_at" timestamp with time zone default now() not null
);

create table "public"."recipe_photos" (
  "id" uuid default gen_random_uuid() not null,
  "recipe_id" uuid not null,
  "storage_path" text not null,
  "position" integer not null,
  "alt_text" text,
  "created_at" timestamp with time zone default now() not null
);

create table "public"."recipe_preferences" (
  "owner_id" uuid default auth.uid() not null,
  "recipe_id" uuid not null,
  "favorite" boolean default false not null,
  "to_cook" boolean default false not null,
  "rating" smallint,
  "updated_at" timestamp with time zone default now() not null
);

create table "public"."recipe_steps" (
  "recipe_id" uuid not null,
  "position" integer not null,
  "description" text not null
);

create table "public"."recipes" (
  "id" uuid default gen_random_uuid() not null,
  "name" text not null,
  "minutes" integer,
  "servings" integer,
  "pending" boolean not null,
  "meal_types" text[] default '{}'::text[] not null,
  "rating" numeric(4,2),
  "source_url" text,
  "annotations" text,
  "fitness" boolean default false not null,
  "difficulty" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "tools" text[] default '{}'::text[] not null,
  "status" text default 'draft'::text not null,
  "rating_count" integer default 0 not null
);

create table "public"."scheduled_meals" (
  "owner_id" uuid default auth.uid() not null,
  "meal_date" date not null,
  "slot" text not null,
  "servings" integer not null,
  "recipes" jsonb not null,
  "updated_at" timestamp with time zone default now() not null
);

CREATE OR REPLACE FUNCTION private.complete_profile_username()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.needs_username := false;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.create_user_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.validate_recipe_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare recipe public.recipes%rowtype;
begin
  -- Aggregate-only changes must not block cleanup of incomplete legacy recipes.
  if tg_op='UPDATE' and (to_jsonb(new)-array['rating','rating_count'])=(to_jsonb(old)-array['rating','rating_count']) then return null; end if;
  select * into recipe from public.recipes where id=new.id;
  if not found or recipe.status='draft' then return null; end if;
  if not (tg_op='UPDATE' and old.status=recipe.status and exists(select 1 from private.legacy_published_recipes where recipe_id=recipe.id)) then
    if not exists(select 1 from public.recipe_ingredients where recipe_id=recipe.id)
      or not exists(select 1 from public.recipe_steps where recipe_id=recipe.id and btrim(description)<>'')
      or recipe.servings is null then
      raise exception 'Completa los ingredientes, la preparación y los comensales antes de pasar a Por probar.' using errcode='22023';
    end if;
  end if;
  if recipe.status='published' and not exists(select 1 from public.recipe_photos where recipe_id=recipe.id)
    and not (tg_op='UPDATE' and old.status='published' and exists(select 1 from private.legacy_published_recipes where recipe_id=recipe.id and photo_exempt)) then
    raise exception 'Añade al menos una foto final antes de publicar la receta.' using errcode='22023';
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.add_scheduled_recipe(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_meal public.scheduled_meals%rowtype;
  was_added boolean := false;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas pertenecer al grupo de editores.' using errcode = '42501';
  end if;
  if p_date is null or p_date < date '0001-01-01' or p_date > date '9999-12-31'
    or p_slot is null or p_slot not in ('breakfast', 'lunch', 'dinner')
    or p_servings is null or p_servings not between 1 and 100
    or p_recipe_id is null or p_mode is null or p_mode not in ('scale', 'leftovers') then
    raise exception 'Revisa la fecha, la comida, los comensales y la preparación.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || ':' || p_date::text, 0));
  perform 1 from public.recipes where id = p_recipe_id for key share;
  if not found then raise exception 'La receta ya no está disponible.' using errcode = '22023'; end if;

  select * into current_meal from public.scheduled_meals
    where owner_id = auth.uid() and meal_date = p_date and slot = p_slot for update;
  if not found then
    insert into public.scheduled_meals(owner_id, meal_date, slot, servings, recipes)
    values (auth.uid(), p_date, p_slot, p_servings, jsonb_build_array(jsonb_build_object('recipeId', p_recipe_id, 'mode', p_mode)))
    returning * into current_meal;
    was_added := true;
  elsif not exists (select 1 from jsonb_array_elements(current_meal.recipes) item where lower(item->>'recipeId') = p_recipe_id::text) then
    if current_meal.servings <> p_servings then
      raise exception 'Los comensales de esta comida han cambiado. Actualiza la comida antes de añadir la receta.' using errcode = '40001';
    end if;
    if jsonb_array_length(current_meal.recipes) >= 5 then
      raise exception 'Esta comida ya contiene el máximo de cinco recetas. Actualiza la comida o elige otra.' using errcode = '22023';
    end if;
    update public.scheduled_meals set recipes = recipes || jsonb_build_array(jsonb_build_object('recipeId', p_recipe_id, 'mode', p_mode)), updated_at = now()
      where owner_id = auth.uid() and meal_date = p_date and slot = p_slot returning * into current_meal;
    was_added := true;
  end if;
  -- Duplicate requests (including retries after a lost response) do not mutate the meal.
  return jsonb_build_object('added', was_added, 'meal', jsonb_build_object('date', current_meal.meal_date,
    'slot', current_meal.slot, 'servings', current_meal.servings, 'recipes', current_meal.recipes));
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_scheduled_recipe(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text, p_ingredient_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result jsonb; entries jsonb;
begin
  result := public.add_scheduled_recipe(p_date,p_slot,p_servings,p_recipe_id,p_mode);
  if (result->>'added')::boolean then
    perform public.check_recipe_choices(p_recipe_id,p_ingredient_choices);
    if p_ingredient_choices<>'{}'::jsonb then
      update public.scheduled_meals m set recipes=(select jsonb_agg(case when lower(item->>'recipeId')=p_recipe_id::text
        then item || jsonb_build_object('ingredientChoices',p_ingredient_choices) else item end order by ordinality)
        from jsonb_array_elements(m.recipes) with ordinality expanded(item,ordinality)),updated_at=now()
        where m.owner_id=auth.uid() and m.meal_date=p_date and m.slot=p_slot returning m.recipes into entries;
      result := jsonb_set(result,'{meal,recipes}',entries);
    end if;
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_profiles()
 RETURNS TABLE(id uuid, display_name text, role text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  return query select p.id,p.display_name,case when e.user_id is null then 'member' else 'admin' end
    from public.profiles p left join private.recipe_editors e on e.user_id=p.id order by p.display_name,p.id;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_role(p_id uuid, p_admin boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  lock table private.recipe_editors in exclusive mode;
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  if p_admin is null or p_id is null then raise exception 'Indica el usuario y el rol.' using errcode='22023'; end if;
  if p_admin then insert into private.recipe_editors(user_id) values(p_id) on conflict do nothing;
  else
    if exists(select 1 from private.recipe_editors where user_id=p_id) and (select count(*) from private.recipe_editors)<2 then
      raise exception 'Debe quedar al menos un administrador.' using errcode='22023'; end if;
    delete from private.recipe_editors where user_id=p_id;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_users(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, display_name text, username text, email text, role text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.check_recipe_choices(recipe_id uuid, choices jsonb, previous_choices jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare entry record; alternative public.recipe_ingredient_alternatives%rowtype; expected jsonb;
begin
  if not public.valid_recipe_choices(choices) then raise exception 'Opciones de ingredientes no v?lidas.' using errcode='22023'; end if;
  for entry in select key,value from jsonb_each(choices) loop
    if previous_choices->entry.key=entry.value then continue; end if;
    select * into alternative from public.recipe_ingredient_alternatives a where a.recipe_id=check_recipe_choices.recipe_id
      and a.ingredient_id=entry.key::uuid and a.alternative_ingredient_id=(entry.value->>'ingredientId')::uuid;
    if not found then raise exception 'La alternativa ya no est? disponible. Revisa las opciones de la receta.' using errcode='22023'; end if;
    expected := case when alternative.amount_kind='none' then 'null'::jsonb else public.measured_amount_json(alternative.amount_kind,alternative.amount_value,alternative.amount_unit,alternative.amount_base_unit,alternative.amount_unit_quantity) end;
    if entry.value->'amount' is distinct from expected then raise exception 'La cantidad de la alternativa ha cambiado. Revisa las opciones de la receta.' using errcode='22023'; end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.checked_ingredient_amount(p_id uuid, p_amount jsonb, p_existing jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare amount jsonb := coalesce(nullif(p_amount,'null'::jsonb),'{}'::jsonb) - 'ingredient_id'; ingredient public.ingredients%rowtype;
begin
  if amount = '{}'::jsonb or amount->>'kind' = 'none' then return '{"kind":"none"}'::jsonb; end if;
  if amount = p_existing then return amount; end if;
  if public.valid_measured_amount(amount) is distinct from true then raise exception 'La cantidad no es válida.' using errcode='22023'; end if;
  if jsonb_typeof(p_existing)='object' and amount-'value'=p_existing-'value'
    and coalesce((amount->>'value')::numeric,1)<=coalesce((p_existing->>'value')::numeric,1) then return amount; end if;
  select * into ingredient from public.ingredients where id=p_id;
  if not found then raise exception 'El ingrediente no existe.' using errcode='22023'; end if;
  if amount->>'kind' = 'glass' then raise exception 'Los vasos anteriores se conservan, pero no se pueden añadir vasos nuevos.' using errcode='22023'; end if;
  if amount->>'kind' = 'spoon' then
    if ingredient.category <> 'Especia' then raise exception 'Las cucharadas solo se permiten para las especias.' using errcode='22023'; end if;
    return jsonb_build_object('kind','spoon','value',coalesce((amount->>'value')::numeric,1));
  end if;
  if amount->>'unit' <> 'pieza' then
    if amount->>'unit' <> ingredient.base_unit then raise exception 'La medida no coincide con la medida base del ingrediente.' using errcode='22023'; end if;
    return amount;
  end if;
  if amount ? 'unitQuantity' then
    if (amount->>'unitQuantity')::numeric = ingredient.unit_quantity and amount->>'baseUnit'=ingredient.base_unit
      or (p_existing->>'unit'='pieza' and amount->'unitQuantity'=p_existing->'unitQuantity' and amount->'baseUnit'=p_existing->'baseUnit') then return amount; end if;
    raise exception 'La equivalencia no coincide con la del ingrediente o con la del registro guardado.' using errcode='22023';
  end if;
  if ingredient.unit_quantity is null then raise exception 'Configura el contenido de una unidad antes de utilizar unidades.' using errcode='22023'; end if;
  return amount || jsonb_build_object('baseUnit',ingredient.base_unit,'unitQuantity',ingredient.unit_quantity);
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_recipe_with_photos(p_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas pertenecer al grupo de editores.' using errcode = '42501';
  end if;
  perform 1 from public.recipes where id = p_id for update;
  -- A lost response may hide a committed deletion. Retrying remains safe and
  -- allows the browser to invalidate its caches and retry the cleanup queue.
  if not found then return p_id; end if;
  insert into public.recipe_photo_cleanup(storage_path)
    select storage_path from public.recipe_photos where recipe_id = p_id on conflict do nothing;
  delete from public.recipes where id = p_id;
  return p_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_profile()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.get_mcp_scheduled_day(p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare meals jsonb;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'Fecha no válida.' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('slot', slot, 'servings', servings, 'recipes', recipes) order by slot), '[]'::jsonb)
    into meals from public.scheduled_meals where owner_id = auth.uid() and meal_date = p_date;
  return jsonb_build_object('date', p_date, 'meals', meals, 'version', md5(meals::text));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_recipe_stats()
 RETURNS TABLE(total bigint, pending bigint, draft bigint, done bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*),
    count(*) filter(where status='testing'),
    count(*) filter(where status='draft'),
    count(*) filter(where status='published')
  from public.recipes;
$function$;

CREATE OR REPLACE FUNCTION public.guard_published_photos()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.recipes where id=old.recipe_id for update;
  if exists(select 1 from public.recipes where id=old.recipe_id and status='published')
    and not exists(select 1 from private.legacy_published_recipes where recipe_id=old.recipe_id and photo_exempt)
    and not exists(select 1 from public.recipe_photos where recipe_id=old.recipe_id) then
    raise exception 'Una receta publicada necesita una foto final. Cambia primero su estado.' using errcode='22023';
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_recipe_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  new.pending := new.status<>'published';
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.is_recipe_editor()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from private.recipe_editors
    where user_id = (select auth.uid())
  );
$function$;

CREATE OR REPLACE FUNCTION public.laurel_mcp_access_token_hook(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare claims jsonb := event->'claims'; resource text; oauth_client_id text;
begin
  oauth_client_id := coalesce(event->>'client_id', claims->>'client_id');
  select c.resource into resource from private.mcp_oauth_clients c where c.client_id = oauth_client_id;
  if resource is not null then
    -- Retain authenticated for the Supabase Data API; add the specific MCP resource.
    claims := jsonb_set(claims, '{aud}', jsonb_build_array('authenticated', resource));
    claims := jsonb_set(claims, '{client_id}', to_jsonb(oauth_client_id));
    claims := jsonb_set(claims, '{scope}', '"openid"'::jsonb);
    event := jsonb_set(event, '{claims}', claims);
  end if;
  return event;
end;
$function$;

CREATE OR REPLACE FUNCTION public.measured_amount_json(kind text, value numeric, unit text, base text, quantity numeric)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object('kind',kind,'value',value,'unit',unit,'baseUnit',base,'unitQuantity',quantity));
$function$;

CREATE OR REPLACE FUNCTION public.rate_recipe(p_id uuid, p_rating integer)
 RETURNS TABLE(id uuid, rating numeric, pending boolean, stats_changed boolean)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform public.ensure_profile();
  insert into public.recipe_preferences(owner_id,recipe_id,rating) values(auth.uid(),p_id,p_rating)
    on conflict(owner_id,recipe_id) do update set rating=excluded.rating,updated_at=now();
  return query select r.id,r.rating,r.pending,false from public.recipes r where r.id=p_id;
end $function$;

CREATE OR REPLACE FUNCTION public.recipe_rating_totals(p_id uuid)
 RETURNS TABLE(average numeric, total integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select round(avg(p.rating),2),count(p.rating)::integer from public.recipe_preferences p
  where p.recipe_id=p_id and exists(select 1 from public.recipes r where r.id=p_id and (r.status='published' or public.is_recipe_editor()));
$function$;

CREATE OR REPLACE FUNCTION public.refresh_recipe_rating()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rid uuid:=coalesce(new.recipe_id,old.recipe_id);
begin
  if tg_op='UPDATE' and new.rating is not distinct from old.rating then return null; end if;
  if tg_op='INSERT' and new.rating is null then return null; end if;
  if tg_op='DELETE' and old.rating is null then return null; end if;
  perform 1 from public.recipes where id=rid for no key update;
  update public.recipes set rating=(select round(avg(rating),2) from public.recipe_preferences where recipe_id=rid),
    rating_count=(select count(rating) from public.recipe_preferences where recipe_id=rid) where id=rid;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.save_ingredient(p_id uuid, p_name text, p_category text, p_components jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare iid uuid := coalesce(p_id,gen_random_uuid()); item jsonb;
begin
  insert into public.ingredients(id,name,category,updated_at) values(iid,trim(p_name),p_category,now())
  on conflict(id) do update set name=trim(p_name),category=p_category,updated_at=now();
  delete from public.ingredient_components where parent_ingredient_id=iid;
  for item in select value from jsonb_array_elements(coalesce(p_components,'[]'::jsonb)) loop
    insert into public.ingredient_components(parent_ingredient_id,component_ingredient_id,amount_kind,amount_value,amount_unit)
    values(iid,(item->>'ingredient_id')::uuid,coalesce(item->>'kind','none'),nullif(item->>'value','')::numeric,item->>'unit');
  end loop;
  return iid;
end $function$;

CREATE OR REPLACE FUNCTION public.save_ingredient(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare iid uuid := coalesce(p_id,gen_random_uuid()); item jsonb; amount jsonb; previous jsonb; amounts jsonb := '{}';
begin
  if auth.uid() is null or not public.is_recipe_editor() then raise exception 'Necesitas una sesión autorizada.' using errcode='42501'; end if;
  if p_base_unit is null or p_base_unit not in ('g','ml') or (p_category='Especia' and p_base_unit<>'g')
    or (p_unit_quantity is not null and (p_unit_quantity<=0 or p_unit_quantity::double precision >= 'Infinity'::double precision)) then
    raise exception 'Revisa la medida base y la equivalencia por unidad.' using errcode='22023'; end if;
  insert into public.ingredients(id,name,category,base_unit,unit_quantity,updated_at) values(iid,trim(p_name),p_category,p_base_unit,p_unit_quantity,now())
  on conflict(id) do update set name=excluded.name,category=excluded.category,base_unit=excluded.base_unit,unit_quantity=excluded.unit_quantity,updated_at=now();
  for item in select value from jsonb_array_elements(coalesce(p_components,'[]'::jsonb)) loop
    select public.measured_amount_json(amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity) into previous
      from public.ingredient_components where parent_ingredient_id=iid and component_ingredient_id=(item->>'ingredient_id')::uuid;
    amount := public.checked_ingredient_amount((item->>'ingredient_id')::uuid,item,previous);
    amounts := amounts || jsonb_build_object(item->>'ingredient_id',amount);
  end loop;
  delete from public.ingredient_components where parent_ingredient_id=iid;
  for item in select value from jsonb_array_elements(coalesce(p_components,'[]'::jsonb)) loop
    amount := amounts->(item->>'ingredient_id');
    insert into public.ingredient_components(parent_ingredient_id,component_ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
    values(iid,(item->>'ingredient_id')::uuid,amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric);
  end loop;
  return iid;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_ingredient(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric, p_annotations text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare iid uuid;
begin
  iid := public.save_ingredient(p_id,p_name,p_category,p_components,p_base_unit,p_unit_quantity);
  update public.ingredients set annotations=nullif(trim(p_annotations),'') where id=iid;
  return iid;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_mcp_scheduled_day(p_date date, p_meals jsonb, p_expected_version text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare current_day jsonb;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode = '42501';
  end if;
  if p_date is null or p_expected_version is null then raise exception 'Fecha o versión no válida.' using errcode = '22023'; end if;
  -- Same lock as the web's save_scheduled_day and add_scheduled_recipe.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || ':' || p_date::text, 0));
  current_day := public.get_mcp_scheduled_day(p_date);
  if current_day->>'version' is distinct from p_expected_version then
    raise exception 'El día ha cambiado.' using errcode = 'PT409';
  end if;
  if exists (select 1 from jsonb_array_elements(p_meals) meal,
      lateral jsonb_array_elements(meal->'recipes') recipe
      where not exists (select 1 from public.recipes r where r.id = (recipe->>'recipeId')::uuid)) then
    raise exception 'Alguna receta ya no existe.' using errcode = '23503';
  end if;
  perform public.save_scheduled_day(p_date, p_meals);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_recipe(p_id uuid, p_recipe jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION public.save_recipe_before_profiles(p_id uuid, p_recipe jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rid uuid := coalesce(p_id,gen_random_uuid());
  item jsonb; amount jsonb; previous jsonb; cuisine text; entry record;
  amounts jsonb := '{}'; roles jsonb := '{}'; role_changes jsonb;
  alternatives jsonb; previous_alternatives jsonb; option jsonb; options jsonb; normalized jsonb := '{}'; base_id uuid; option_id uuid; pos integer;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode='42501';
  end if;
  if jsonb_array_length(coalesce(p_recipe->'ingredientIds','[]'::jsonb))=0 then
    raise exception 'La receta requiere ingredientes.' using errcode='22023';
  end if;
  role_changes := coalesce(p_recipe->'ingredientRoles','{}'::jsonb);
  if jsonb_typeof(role_changes) is distinct from 'object' then
    raise exception 'Importancia de ingredientes no válida.' using errcode='22023';
  end if;
  for entry in select key,value from jsonb_each(role_changes) loop
    if jsonb_typeof(entry.value) is distinct from 'string' or entry.value#>>'{}' not in ('main','secondary','optional') then
      raise exception 'Elige principal, secundario u opcional.' using errcode='22023';
    end if;
    if not exists(select 1 from jsonb_array_elements_text(p_recipe->'ingredientIds') selected(id) where selected.id::uuid=entry.key::uuid) then
      raise exception 'Importancia de un ingrediente no seleccionado.' using errcode='22023';
    end if;
  end loop;

  insert into public.recipes(id,name,minutes,servings,pending,meal_types,rating,source_url,annotations,fitness,difficulty,updated_at)
  values(rid,p_recipe->>'name',nullif(p_recipe->>'minutes','')::integer,nullif(p_recipe->>'servings','')::integer,(p_recipe->>'pending')::boolean,
    array(select jsonb_array_elements_text(coalesce(p_recipe->'mealTypes','[]'::jsonb))),nullif(p_recipe->>'rating','')::smallint,
    nullif(p_recipe->>'sourceUrl',''),nullif(p_recipe->>'annotations',''),coalesce((p_recipe->>'fitness')::boolean,false),p_recipe->>'difficulty',now())
  on conflict(id) do update set name=excluded.name,minutes=excluded.minutes,servings=excluded.servings,pending=excluded.pending,meal_types=excluded.meal_types,
    rating=excluded.rating,source_url=excluded.source_url,annotations=excluded.annotations,fitness=excluded.fitness,difficulty=excluded.difficulty,updated_at=now();

  select coalesce(jsonb_object_agg(groups.ingredient_id,groups.options),'{}'::jsonb) into previous_alternatives
    from (select ingredient_id::text, jsonb_agg(jsonb_build_object('ingredientId',alternative_ingredient_id,
      'amount',case when amount_kind='none' then null else public.measured_amount_json(amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity) end) order by position) as options
      from public.recipe_ingredient_alternatives where recipe_id=rid group by ingredient_id) groups;
  alternatives := case when p_recipe ? 'ingredientAlternatives' then p_recipe->'ingredientAlternatives' else previous_alternatives end;
  if jsonb_typeof(alternatives) is distinct from 'object' then raise exception 'Alternativas no v?lidas.' using errcode='22023'; end if;
  for entry in select key,value from jsonb_each(alternatives) loop
    base_id := entry.key::uuid;
    if not exists(select 1 from jsonb_array_elements_text(p_recipe->'ingredientIds') ids(id) where ids.id::uuid=base_id) then
      if p_recipe ? 'ingredientAlternatives' then raise exception 'Alternativa de un ingrediente no seleccionado.' using errcode='22023'; end if;
      continue;
    end if;
    if jsonb_typeof(entry.value) is distinct from 'array' or jsonb_array_length(entry.value)>10 then raise exception 'Demasiadas alternativas o formato no v?lido.' using errcode='22023'; end if;
    options := '[]'::jsonb;
    for option in select value from jsonb_array_elements(entry.value) loop
      if jsonb_typeof(option) is distinct from 'object' or jsonb_typeof(option->'ingredientId') is distinct from 'string' then raise exception 'Ingrediente alternativo no v?lido.' using errcode='22023'; end if;
      option_id := (option->>'ingredientId')::uuid;
      if option_id=base_id or exists(select 1 from jsonb_array_elements(options) o where o->>'ingredientId'=option_id::text) then raise exception 'Las alternativas deben ser distintas y no repetirse.' using errcode='22023'; end if;
      select old->'amount' into previous from jsonb_array_elements(coalesce(previous_alternatives->base_id::text,'[]'::jsonb)) old where old->>'ingredientId'=option_id::text;
      amount := public.checked_ingredient_amount(option_id,nullif(option->'amount','null'::jsonb),nullif(previous,'null'::jsonb));
      options := options || jsonb_build_array(jsonb_build_object('ingredientId',option_id,'amount',amount));
    end loop;
    normalized := normalized || jsonb_build_object(base_id::text,options);
  end loop;

  -- The upsert above holds the recipe row lock used by optimized/MCP saves.
  -- Preserve omitted importance values for older clients and partial edits.
  select coalesce(jsonb_object_agg(ingredient_id::text,role),'{}'::jsonb)
    into roles from public.recipe_ingredients where recipe_id=rid;
  for entry in select key,value from jsonb_each(role_changes) loop
    roles := roles || jsonb_build_object(entry.key::uuid::text,entry.value);
  end loop;
  for item in select value from jsonb_array_elements(p_recipe->'ingredientIds') loop
    select public.measured_amount_json(amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity) into previous
      from public.recipe_ingredients where recipe_id=rid and ingredient_id=(item#>>'{}')::uuid;
    amount := public.checked_ingredient_amount((item#>>'{}')::uuid,p_recipe->'ingredientAmounts'->(item#>>'{}'),previous);
    amounts := amounts || jsonb_build_object(item#>>'{}',amount);
  end loop;
  delete from public.recipe_ingredients where recipe_id=rid;
  for item in select value from jsonb_array_elements(p_recipe->'ingredientIds') loop
    amount := amounts->(item#>>'{}');
    insert into public.recipe_ingredients(recipe_id,ingredient_id,role,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
    values(rid,(item#>>'{}')::uuid,coalesce(roles->>((item#>>'{}')::uuid::text),'main'),
      amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric);
  end loop;
  for entry in select key,value from jsonb_each(normalized) loop
    pos := 0;
    for option in select value from jsonb_array_elements(entry.value) loop
      amount := option->'amount';
      insert into public.recipe_ingredient_alternatives(recipe_id,ingredient_id,alternative_ingredient_id,position,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
      values(rid,entry.key::uuid,(option->>'ingredientId')::uuid,pos,amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric);
      pos := pos+1;
    end loop;
  end loop;
  delete from public.recipe_steps where recipe_id=rid;
  insert into public.recipe_steps(recipe_id,position,description)
    select rid,ordinality,value from jsonb_array_elements_text(coalesce(p_recipe->'steps','[]'::jsonb)) with ordinality;
  delete from public.recipe_cuisine_types where recipe_id=rid;
  for cuisine in select jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]'::jsonb)) loop
    insert into public.cuisine_types(name) values(cuisine) on conflict(name) do nothing;
    insert into public.recipe_cuisine_types(recipe_id,cuisine_type_id) select rid,id from public.cuisine_types where name=cuisine;
  end loop;
  return rid;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_recipe_comment(p_recipe_id uuid, p_body text, p_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare owner uuid:=auth.uid(); saved uuid; text_body text:=btrim(p_body);
begin
  if owner is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  if p_recipe_id is null then raise exception 'Indica la receta.' using errcode='22023'; end if;
  if text_body is null or char_length(text_body) not between 1 and 20000 then
    raise exception 'Escribe una aportación de hasta 20000 caracteres.' using errcode='22023'; end if;
  perform public.ensure_profile();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner::text||':'||p_recipe_id::text,0));
  if p_id is not null then
    select id into saved from public.recipe_comments where id=p_id and owner_id=owner and recipe_id=p_recipe_id for update;
    if not found then raise exception 'La anotación ya no está disponible. Recarga la receta.' using errcode='P0002'; end if;
  else
    select id into saved from public.recipe_comments where owner_id=owner and recipe_id=p_recipe_id
      order by created_at desc,id limit 1 for update;
  end if;
  if saved is null then
    insert into public.recipe_comments(recipe_id,body) values(p_recipe_id,text_body) returning id into saved;
  else
    update public.recipe_comments set body=text_body where id=saved;
  end if;
  return saved;
end $function$;

CREATE OR REPLACE FUNCTION public.save_recipe_optimized(p_id uuid, p_recipe jsonb)
 RETURNS TABLE(id uuid, stats_changed boolean, version timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare saved record;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  select * into saved from public.save_recipe_optimized_before_profiles(p_id,p_recipe-'rating');
  return query select saved.id,true,r.updated_at from public.recipes r where r.id=saved.id;
end $function$;

CREATE OR REPLACE FUNCTION public.save_recipe_optimized_before_profiles(p_id uuid, p_recipe jsonb)
 RETURNS TABLE(id uuid, stats_changed boolean)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare previous_pending boolean; existed boolean; saved_id uuid; selected_tools text[];
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode='42501';
  end if;
  if p_recipe ? 'tools' then
    if jsonb_typeof(p_recipe->'tools') is distinct from 'array' then
      raise exception 'Las herramientas deben ser una lista.' using errcode='22023';
    end if;
    if exists(select 1 from jsonb_array_elements(p_recipe->'tools') tool where jsonb_typeof(tool) is distinct from 'string') then
      raise exception 'Herramienta no válida.' using errcode='22023';
    end if;
    selected_tools := array(select jsonb_array_elements_text(p_recipe->'tools'));
    if not public.valid_recipe_tools(selected_tools) then
      raise exception 'Selecciona herramientas válidas y sin duplicados.' using errcode='22023';
    end if;
  end if;
  select r.pending into previous_pending from public.recipes r where r.id=p_id for update;
  existed := found;
  saved_id := public.save_recipe(p_id,p_recipe);
  if p_recipe ? 'tools' then update public.recipes r set tools=selected_tools where r.id=saved_id; end if;
  return query select saved_id,not existed or previous_pending is distinct from (p_recipe->>'pending')::boolean;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_scheduled_day(p_date date, p_meals jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item jsonb; recipe jsonb; previous_choices jsonb;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas pertenecer al grupo de editores.' using errcode='42501'; end if;
  if p_date is null or jsonb_typeof(p_meals) is distinct from 'array' then
    raise exception 'Fecha o comidas no válidas.' using errcode='22023'; end if;
  if jsonb_array_length(p_meals)>3 or exists(select 1 from jsonb_array_elements(p_meals) e group by e->>'slot' having count(*)>1) then
    raise exception 'Cada comida debe aparecer una sola vez.' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_meals) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'slot') is distinct from 'string' or item->>'slot' not in ('breakfast','lunch','dinner')
      or jsonb_typeof(item->'servings') is distinct from 'number' or item->>'servings' !~ '^[0-9]+$'
      or (item->>'servings')::numeric not between 1 and 100 or not public.valid_scheduled_recipes(item->'recipes') then
      raise exception 'Comida, comensales o recetas no válidos.' using errcode='22023'; end if;
  end loop;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || ':' || p_date::text,0));
  for item in select value from jsonb_array_elements(p_meals) loop
    for recipe in select value from jsonb_array_elements(item->'recipes') loop
      if recipe ? 'ingredientChoices' then
        select old->'ingredientChoices' into previous_choices from public.scheduled_meals saved cross join lateral jsonb_array_elements(saved.recipes) old
          where saved.owner_id=auth.uid() and saved.meal_date=p_date and saved.slot=item->>'slot' and lower(old->>'recipeId')=lower(recipe->>'recipeId');
        perform public.check_recipe_choices((recipe->>'recipeId')::uuid,recipe->'ingredientChoices',previous_choices);
      end if;
    end loop;
  end loop;
  delete from public.scheduled_meals where owner_id=auth.uid() and meal_date=p_date;
  for item in select value from jsonb_array_elements(p_meals) loop
    if jsonb_array_length(item->'recipes')>0 then
      insert into public.scheduled_meals(owner_id,meal_date,slot,servings,recipes)
      values(auth.uid(),p_date,item->>'slot',(item->>'servings')::integer,item->'recipes');
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_recipes_by_ingredients(p_ingredient_ids uuid[], p_sort text DEFAULT 'recent'::text)
 RETURNS SETOF recipes
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.*
  from public.recipes r
  join (
    select ri.recipe_id, count(distinct ri.ingredient_id) as matches
    from public.recipe_ingredients ri
    left join public.recipe_ingredient_alternatives a on a.recipe_id=ri.recipe_id and a.ingredient_id=ri.ingredient_id
    where ri.ingredient_id = any(p_ingredient_ids) or a.alternative_ingredient_id=any(p_ingredient_ids)
    group by ri.recipe_id
  ) matched on matched.recipe_id = r.id
  order by matched.matches desc,
    case when p_sort = 'name' then r.name end asc,
    case when p_sort = 'rating' then r.rating end desc nulls last,
    case when p_sort = 'time' then r.minutes end asc nulls last,
    case when p_sort not in ('name', 'rating', 'time') then r.created_at end desc,
    r.id;
$function$;

CREATE OR REPLACE FUNCTION public.set_recipe_preferences(p_recipe_id uuid, p_changes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform public.ensure_profile();
  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'Preferencias no válidas.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(p_changes) k where k not in ('favorite','to_cook','rating'))
    or (p_changes ? 'favorite' and jsonb_typeof(p_changes->'favorite')<>'boolean')
    or (p_changes ? 'to_cook' and jsonb_typeof(p_changes->'to_cook')<>'boolean') then
    raise exception 'Preferencias no válidas.' using errcode='22023'; end if;
  if p_changes ? 'rating' and p_changes->'rating'<>'null'::jsonb then
    if jsonb_typeof(p_changes->'rating')<>'number' then
      raise exception 'La puntuación debe ser un entero entre 1 y 10.' using errcode='22023'; end if;
    if (p_changes->>'rating')::numeric not between 1 and 10
      or (p_changes->>'rating')::numeric<>trunc((p_changes->>'rating')::numeric) then
      raise exception 'La puntuación debe ser un entero entre 1 y 10.' using errcode='22023'; end if;
  end if;
  insert into public.recipe_preferences(owner_id,recipe_id,favorite,to_cook,rating)
    values(auth.uid(),p_recipe_id,coalesce((p_changes->>'favorite')::boolean,false),coalesce((p_changes->>'to_cook')::boolean,false),(p_changes->>'rating')::smallint)
    on conflict(owner_id,recipe_id) do update set
      favorite=case when p_changes ? 'favorite' then excluded.favorite else recipe_preferences.favorite end,
      to_cook=case when p_changes ? 'to_cook' then excluded.to_cook else recipe_preferences.to_cook end,
      rating=case when p_changes ? 'rating' then excluded.rating else recipe_preferences.rating end,updated_at=now();
end $function$;

CREATE OR REPLACE FUNCTION public.set_recipe_publication(p_id uuid, p_status text, p_expected_version timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare current_version timestamptz;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  select updated_at into current_version from public.recipes where id=p_id for update;
  if not found then raise exception 'La receta no existe.' using errcode='P0002'; end if;
  if current_version is distinct from p_expected_version then raise exception 'La receta ha cambiado. Recárgala antes de publicar.' using errcode='PT409'; end if;
  update public.recipes set status=p_status,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=p_id;
end $function$;

CREATE OR REPLACE FUNCTION public.shopping_ingredients_from_plan(p_from date, p_to date)
 RETURNS TABLE(id uuid, name text, category text, occurrences bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas pertenecer al grupo de editores.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'El intervalo de fechas no es válido.' using errcode = '22023';
  end if;
  return query
    select i.id, i.name, i.category, count(*)
    from public.scheduled_meals m
    cross join lateral jsonb_array_elements(m.recipes) entry
    join public.recipe_ingredients ri on ri.recipe_id = (entry->>'recipeId')::uuid
    join public.ingredients i on i.id = ri.ingredient_id
    where m.owner_id = auth.uid() and m.meal_date between p_from and p_to
    group by i.id, i.name, i.category;
end;
$function$;

CREATE OR REPLACE FUNCTION public.shopping_plan_amounts(p_from date, p_to date)
 RETURNS TABLE(source text, id uuid, name text, category text, base_unit text, unit_quantity numeric, amount jsonb, factor numeric, missing_servings boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not public.is_recipe_editor() then raise exception 'Necesitas pertenecer al grupo de editores.' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_from>p_to then raise exception 'El intervalo de fechas no es válido.' using errcode='22023'; end if;
  return query select m.meal_date::text || ':' || m.slot || ':' || r.id::text || ':' || ri.ingredient_id::text,
    i.id,i.name,i.category,i.base_unit,i.unit_quantity,
    case when entry->'ingredientChoices' ? ri.ingredient_id::text then nullif(entry->'ingredientChoices'->ri.ingredient_id::text->'amount','null'::jsonb) when ri.amount_kind='none' then null::jsonb else public.measured_amount_json(ri.amount_kind,ri.amount_value,ri.amount_unit,ri.amount_base_unit,ri.amount_unit_quantity) end,
    case when r.servings is null then 1::numeric
      when entry->>'mode'='leftovers' then ceil(m.servings::numeric/r.servings)
      else m.servings::numeric/r.servings end,
    r.servings is null
  from public.scheduled_meals m cross join lateral jsonb_array_elements(m.recipes) entry
  join public.recipes r on r.id=(entry->>'recipeId')::uuid
  join public.recipe_ingredients ri on ri.recipe_id=r.id join public.ingredients i on i.id=coalesce((entry->'ingredientChoices'->ri.ingredient_id::text->>'ingredientId')::uuid,ri.ingredient_id)
  where m.owner_id=auth.uid() and m.meal_date between p_from and p_to;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sync_recipe_photos(p_recipe_id uuid, p_expected jsonb, p_photos jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_photos jsonb;
  photo jsonb;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas pertenecer al grupo de editores.' using errcode = '42501';
  end if;
  perform 1 from public.recipes where id = p_recipe_id for update;
  if not found then raise exception 'La receta ya no existe.' using errcode = 'P0002'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'storage_path', storage_path,
    'position', position, 'alt_text', alt_text) order by position), '[]'::jsonb)
  into current_photos from public.recipe_photos where recipe_id = p_recipe_id;
  if current_photos is distinct from p_expected then
    raise exception 'Las fotos han cambiado. Vuelve a cargar la receta antes de guardarlas.' using errcode = '40001';
  end if;
  if jsonb_typeof(p_photos) is distinct from 'array' then
    raise exception 'Las fotos no son válidas.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_photos) > 3 then
    raise exception 'Puedes guardar como máximo 3 fotos por receta.' using errcode = '22023';
  end if;
  for photo in select value from jsonb_array_elements(p_photos) loop
    if jsonb_typeof(photo) is distinct from 'object'
      or jsonb_typeof(photo->'storage_path') is distinct from 'string'
      or photo->>'storage_path' not like p_recipe_id::text || '/%'
      or (photo->>'storage_path') = p_recipe_id::text || '/'
      or photo->>'storage_path' like '%/../%'
      or (photo->>'position')::integer not between 1 and 3 then
      raise exception 'Los datos de las fotos no son válidos.' using errcode = '22023';
    end if;
    -- Retained IDs must still identify the same file on this recipe.
    if photo->>'id' is not null and not exists (
      select 1 from public.recipe_photos where recipe_id = p_recipe_id
        and id = (photo->>'id')::uuid and storage_path = photo->>'storage_path'
    ) then
      raise exception 'Una foto seleccionada ya no está disponible.' using errcode = '40001';
    end if;
    -- Never allow a file already queued for deletion to become referenced again.
    if exists (select 1 from public.recipe_photo_cleanup where storage_path = photo->>'storage_path') then
      raise exception 'Una foto seleccionada ya no está disponible.' using errcode = '40001';
    end if;
  end loop;

  insert into public.recipe_photo_cleanup(storage_path)
    select storage_path from public.recipe_photos old where recipe_id = p_recipe_id
      and not exists (select 1 from jsonb_array_elements(p_photos) new where new->>'storage_path' = old.storage_path)
    on conflict do nothing;
  delete from public.recipe_photos where recipe_id = p_recipe_id;
  insert into public.recipe_photos(id, recipe_id, storage_path, position, alt_text)
    select coalesce((item->>'id')::uuid, gen_random_uuid()), p_recipe_id,
      item->>'storage_path', (item->>'position')::integer, item->>'alt_text'
    from jsonb_array_elements(p_photos) item;
end;
$function$;

CREATE OR REPLACE FUNCTION public.touch_contribution()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin new.updated_at:=now(); return new; end $function$;

CREATE OR REPLACE FUNCTION public.touch_meal_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.unique_meal_plan_recipes(p_entries jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if jsonb_typeof(p_entries) is distinct from 'array' then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_entries) e
    group by (e->>'day')::numeric, e->>'slot', lower(e->>'recipeId')
    having count(*) > 1
  );
exception when others then return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_mcp_ingredient(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_ingredient public.ingredients%rowtype;
  payload jsonb; component_ids jsonb; amounts jsonb; components jsonb;
  field text; item jsonb; entry record; next_version timestamptz;
begin
  if auth.uid() is null or not public.is_recipe_editor() then
    raise exception 'Necesitas una sesión autorizada.' using errcode='42501';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes='{}'::jsonb then
    raise exception 'Indica los cambios del ingrediente.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(p_changes) k where k not in
    ('name','category','baseUnit','unitQuantity','derivedFromIds','derivedFromAmounts')) then
    raise exception 'Campo de ingrediente no permitido.' using errcode='22023';
  end if;
  select * into current_ingredient from public.ingredients where id=p_id for update;
  if not found then raise exception 'El ingrediente no existe.' using errcode='P0002'; end if;
  if p_expected_version is null or current_ingredient.updated_at is distinct from p_expected_version then
    raise exception 'El ingrediente ha cambiado. Consúltalo otra vez.' using errcode='PT409';
  end if;

  foreach field in array array['name','category','baseUnit'] loop
    if p_changes ? field and jsonb_typeof(p_changes->field) is distinct from 'string' then
      raise exception 'Texto de ingrediente no válido.' using errcode='22023';
    end if;
  end loop;
  if p_changes ? 'name' and length(trim(p_changes->>'name')) not between 1 and 200
    or p_changes ? 'category' and p_changes->>'category' not in
      ('Verdura','Fruta','Legumbre','Pescado','Carne','Lacteo','Cereal','Liquidos','FrutosSecos','Especia','Elaboracion','Otro')
    or p_changes ? 'baseUnit' and p_changes->>'baseUnit' not in ('g','ml') then
    raise exception 'Datos de ingrediente no válidos.' using errcode='22023';
  end if;
  if p_changes ? 'unitQuantity' and p_changes->'unitQuantity'<>'null'::jsonb then
    if jsonb_typeof(p_changes->'unitQuantity') is distinct from 'number' then
      raise exception 'Equivalencia no válida.' using errcode='22023';
    end if;
    if (p_changes->>'unitQuantity')::numeric<=0
      or (p_changes->>'unitQuantity')::double precision >= 'Infinity'::double precision then
      raise exception 'Equivalencia no válida.' using errcode='22023';
    end if;
  end if;

  select coalesce(jsonb_agg(component_ingredient_id::text order by component_ingredient_id),'[]'::jsonb),
    coalesce(jsonb_object_agg(component_ingredient_id::text,public.measured_amount_json(
      amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)),'{}'::jsonb)
    into component_ids,amounts from public.ingredient_components where parent_ingredient_id=p_id;
  if p_changes ? 'derivedFromIds' then
    if jsonb_typeof(p_changes->'derivedFromIds') is distinct from 'array' then
      raise exception 'Componentes no válidos.' using errcode='22023';
    end if;
    if jsonb_array_length(p_changes->'derivedFromIds')>100 then
      raise exception 'Demasiados componentes.' using errcode='22023';
    end if;
    for item in select value from jsonb_array_elements(p_changes->'derivedFromIds') loop
      if jsonb_typeof(item) is distinct from 'string' then
        raise exception 'Componente no válido.' using errcode='22023';
      end if;
    end loop;
    select coalesce(jsonb_agg((value#>>'{}')::uuid::text order by ordinality),'[]'::jsonb)
      into component_ids from jsonb_array_elements(p_changes->'derivedFromIds') with ordinality;
  end if;
  if component_ids ? p_id::text or
    (select count(distinct value) from jsonb_array_elements_text(component_ids))<>jsonb_array_length(component_ids) then
    raise exception 'Selecciona componentes sin duplicados ni el propio ingrediente.' using errcode='22023';
  end if;
  if p_changes ? 'derivedFromAmounts' then
    if jsonb_typeof(p_changes->'derivedFromAmounts') is distinct from 'object' then
      raise exception 'Cantidades no válidas.' using errcode='22023';
    end if;
    for entry in select key,value from jsonb_each(p_changes->'derivedFromAmounts') loop
      if not (component_ids ? entry.key::uuid::text) then
        raise exception 'Cantidad de un componente no seleccionado.' using errcode='22023';
      end if;
      if entry.value<>'null'::jsonb then
        if jsonb_typeof(entry.value) is distinct from 'object' or public.valid_measured_amount(entry.value) is distinct from true
          or entry.value->>'kind' not in ('specific','spoon') then
          raise exception 'Cantidad de componente no válida.' using errcode='22023';
        end if;
        if exists(select 1 from jsonb_object_keys(entry.value) k where k not in ('kind','value','unit')) then
          raise exception 'Campo de cantidad no permitido.' using errcode='22023';
        end if;
      end if;
      amounts := amounts || jsonb_build_object(entry.key::uuid::text,entry.value);
    end loop;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('ingredient_id',value) ||
    coalesce(nullif(amounts->value,'null'::jsonb),'{"kind":"none"}'::jsonb)),'[]'::jsonb)
    into components from jsonb_array_elements_text(component_ids);
  payload := jsonb_build_object('name',current_ingredient.name,'category',current_ingredient.category,
    'baseUnit',current_ingredient.base_unit,'unitQuantity',current_ingredient.unit_quantity) || p_changes;
  perform public.save_ingredient(p_id,trim(payload->>'name'),payload->>'category',components,
    payload->>'baseUnit',(payload->>'unitQuantity')::numeric);
  update public.ingredients set updated_at=greatest(clock_timestamp(),current_ingredient.updated_at+interval '1 microsecond')
    where id=p_id returning updated_at into next_version;
  return jsonb_build_object('id',p_id,'version',next_version);
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_mcp_recipe(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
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

CREATE OR REPLACE FUNCTION public.username_available(p_username text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(handle ~ '^[a-z0-9_]{3,40}$',false)
    and not exists(select 1 from public.profiles p where p.username=handle)
  from (select lower(regexp_replace(btrim(p_username),'^@','')) as handle) normalized;
$function$;

CREATE OR REPLACE FUNCTION public.valid_meal_plan_entries(p_entries jsonb, p_days integer)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  item jsonb;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_entries) > 210 then return false; end if;
  for item in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(item) is distinct from 'object'
      or not (item ?& array['day', 'slot', 'recipeId', 'mode'])
      or jsonb_typeof(item->'day') is distinct from 'number'
      or (item->>'day') !~ '^[0-9]+$'
      or (item->>'day')::numeric < 0 or (item->>'day')::numeric >= p_days
      or jsonb_typeof(item->'slot') is distinct from 'string'
      or (item->>'slot') not in ('breakfast', 'lunch', 'dinner')
      or jsonb_typeof(item->'mode') is distinct from 'string'
      or (item->>'mode') not in ('scale', 'leftovers')
      or jsonb_typeof(item->'recipeId') is distinct from 'string'
      or (item->>'recipeId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then return false; end if;
  end loop;
  return not exists (
    select 1 from jsonb_array_elements(p_entries) e
    group by (e->>'day')::numeric, e->>'slot' having count(*) > 5
  );
exception when others then return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.valid_measured_amount(amount jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if amount = 'null'::jsonb then return true; end if;
  if jsonb_typeof(amount) is distinct from 'object' then return false; end if;
  if amount->>'kind' = 'glass' then return true; end if;
  if amount->>'kind' = 'spoon' then
    return not (amount ? 'value') or (jsonb_typeof(amount->'value')='number' and (amount->>'value')::numeric>0
      and (amount->>'value')::double precision < 'Infinity'::double precision);
  end if;
  if amount->>'kind' is distinct from 'specific' or jsonb_typeof(amount->'value') is distinct from 'number'
    or (amount->>'value')::numeric <= 0 or (amount->>'value')::double precision >= 'Infinity'::double precision
    or amount->>'unit' not in ('g','ml','pieza') or jsonb_typeof(amount->'unit') is distinct from 'string' then return false; end if;
  if not (amount ? 'baseUnit') and not (amount ? 'unitQuantity') then return true; end if;
  return amount->>'unit' = 'pieza' and jsonb_typeof(amount->'baseUnit')='string' and amount->>'baseUnit' in ('g','ml')
    and jsonb_typeof(amount->'unitQuantity')='number' and (amount->>'unitQuantity')::numeric>0
    and (amount->>'unitQuantity')::double precision < 'Infinity'::double precision;
exception when others then return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.valid_recipe_choices(choices jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare entry record;
begin
  if jsonb_typeof(choices) is distinct from 'object' then return false; end if;
  for entry in select key,value from jsonb_each(choices) loop
    if entry.key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(entry.value) is distinct from 'object'
      or jsonb_typeof(entry.value->'ingredientId') is distinct from 'string'
      or entry.value->>'ingredientId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or lower(entry.value->>'ingredientId')=lower(entry.key)
      or not (entry.value ? 'amount') then return false; end if;
    if entry.value->'amount'<>'null'::jsonb and public.valid_measured_amount(entry.value->'amount') is distinct from true then return false; end if;
  end loop;
  return true;
exception when others then return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.valid_recipe_tools(p_tools text[])
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_tools is null or coalesce(array_ndims(p_tools),1)<>1 then return false; end if;
  return cardinality(p_tools)<=4
    and not exists(select 1 from unnest(p_tools) tool where tool is null or tool not in
      ('Horno','Batidora','Sartén','Olla'))
    and cardinality(p_tools)=(select count(distinct tool) from unnest(p_tools) tool);
end;
$function$;

CREATE OR REPLACE FUNCTION public.valid_scheduled_recipes(p_recipes jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare item jsonb;
begin
  if jsonb_typeof(p_recipes) is distinct from 'array' or jsonb_array_length(p_recipes)>5 then return false; end if;
  for item in select value from jsonb_array_elements(p_recipes) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'recipeId') is distinct from 'string'
      or (item->>'recipeId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'mode') is distinct from 'string'
      or (item->>'mode') not in ('scale','leftovers')
      or (item ? 'ingredientChoices' and not public.valid_recipe_choices(item->'ingredientChoices')) then return false; end if;
    if exists (select 1 from jsonb_object_keys(item) key where key not in ('recipeId','mode','ingredientChoices')) then return false; end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_recipes) e group by lower(e->>'recipeId') having count(*)>1);
exception when others then return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.valid_shopping_items(p_items jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare item jsonb; amount jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then return false; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'id') is distinct from 'string' or item->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'name') is distinct from 'string' or item->>'name' !~ '\S'
      or item->>'category' not in ('Verdura','Fruta','Legumbre','Pescado','Carne','Lacteo','Cereal','Liquidos','FrutosSecos','Especia','Elaboracion','Otro')
      or jsonb_typeof(item->'category') is distinct from 'string'
      or jsonb_typeof(item->'occurrences') is distinct from 'number' or item->>'occurrences' !~ '^[0-9]+$'
      or (item->>'occurrences')::numeric not between 1 and 2147483647 then return false; end if;
    if item ? 'amounts' then
      if jsonb_typeof(item->'amounts') is distinct from 'array' or jsonb_array_length(item->'amounts')>32 then return false; end if;
      for amount in select value from jsonb_array_elements(item->'amounts') loop
        if amount='null'::jsonb or not public.valid_measured_amount(amount) then return false; end if;
      end loop;
    end if;
    if item ? 'unquantified' and (jsonb_typeof(item->'unquantified') is distinct from 'number'
      or item->>'unquantified' !~ '^[0-9]+$' or (item->>'unquantified')::numeric>9007199254740991) then return false; end if;
    if item ? 'notes' then
      if jsonb_typeof(item->'notes') is distinct from 'array' then return false; end if;
      if exists(select 1 from jsonb_array_elements(item->'notes') note where jsonb_typeof(note)<>'string' or length(note#>>'{}')>500) then return false; end if;
    end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_items) e group by lower(e->>'id') having count(*)>1);
exception when others then return false;
end;
$function$;

alter table "private"."legacy_published_recipes" add constraint "legacy_published_recipes_pkey" PRIMARY KEY (recipe_id);

alter table "private"."legacy_recipe_annotations" add constraint "legacy_recipe_annotations_pkey" PRIMARY KEY (recipe_id);

alter table "private"."legacy_recipe_ratings" add constraint "legacy_recipe_ratings_pkey" PRIMARY KEY (recipe_id);

alter table "private"."mcp_oauth_clients" add constraint "mcp_oauth_clients_pkey" PRIMARY KEY (client_id);

alter table "private"."mcp_oauth_clients" add constraint "mcp_oauth_clients_resource_check" CHECK (resource ~ '^https://[^?#]+$'::text);

alter table "private"."recipe_editors" add constraint "recipe_editors_pkey" PRIMARY KEY (user_id);

alter table "public"."cuisine_types" add constraint "cuisine_types_name_key" UNIQUE (name);

alter table "public"."cuisine_types" add constraint "cuisine_types_pkey" PRIMARY KEY (id);

alter table "public"."ingredient_components" add constraint "ingredient_components_amount_kind_check" CHECK (amount_kind = ANY (ARRAY['none'::text, 'spoon'::text, 'glass'::text, 'specific'::text]));

alter table "public"."ingredient_components" add constraint "ingredient_components_amount_unit_check" CHECK (amount_unit IS NULL OR (amount_unit = ANY (ARRAY['ml'::text, 'g'::text, 'pieza'::text])));

alter table "public"."ingredient_components" add constraint "ingredient_components_amount_value_check" CHECK (amount_value IS NULL OR amount_value > 0::numeric);

alter table "public"."ingredient_components" add constraint "ingredient_components_check" CHECK (parent_ingredient_id <> component_ingredient_id);

alter table "public"."ingredient_components" add constraint "ingredient_components_pkey" PRIMARY KEY (parent_ingredient_id, component_ingredient_id);

alter table "public"."ingredient_components" add constraint "measured_amount_equivalence" CHECK (amount_base_unit IS NULL AND amount_unit_quantity IS NULL OR amount_kind = 'specific'::text AND amount_unit = 'pieza'::text AND (amount_base_unit = ANY (ARRAY['g'::text, 'ml'::text])) AND amount_base_unit IS NOT NULL AND amount_unit_quantity IS NOT NULL AND amount_unit_quantity > 0::numeric AND amount_unit_quantity::double precision < 'Infinity'::double precision);

alter table "public"."ingredient_components" add constraint "measured_amount_shape" CHECK ((amount_kind = ANY (ARRAY['none'::text, 'glass'::text])) AND amount_value IS NULL AND amount_unit IS NULL OR amount_kind = 'spoon'::text AND amount_unit IS NULL AND (amount_value IS NULL OR amount_value > 0::numeric) OR amount_kind = 'specific'::text AND amount_value > 0::numeric AND amount_value IS NOT NULL AND amount_unit IS NOT NULL);

alter table "public"."ingredients" add constraint "ingredient_base_unit_check" CHECK ((base_unit = ANY (ARRAY['g'::text, 'ml'::text])) AND (category <> 'Especia'::text OR base_unit = 'g'::text));

alter table "public"."ingredients" add constraint "ingredient_unit_quantity_check" CHECK (unit_quantity IS NULL OR unit_quantity > 0::numeric AND unit_quantity::double precision < 'Infinity'::double precision);

alter table "public"."ingredients" add constraint "ingredients_category_check" CHECK (category = ANY (ARRAY['Verdura'::text, 'Fruta'::text, 'Legumbre'::text, 'Pescado'::text, 'Carne'::text, 'Lacteo'::text, 'Cereal'::text, 'Liquidos'::text, 'FrutosSecos'::text, 'Especia'::text, 'Elaboracion'::text, 'Otro'::text]));

alter table "public"."ingredients" add constraint "ingredients_name_key" UNIQUE (name);

alter table "public"."ingredients" add constraint "ingredients_pkey" PRIMARY KEY (id);

alter table "public"."meal_plans" add constraint "meal_plans_check" CHECK ((end_date - start_date) >= 0 AND (end_date - start_date) <= 13);

alter table "public"."meal_plans" add constraint "meal_plans_check1" CHECK (valid_meal_plan_entries(entries, end_date - start_date + 1));

alter table "public"."meal_plans" add constraint "meal_plans_kind_check" CHECK (kind = ANY (ARRAY['plan'::text, 'favorite'::text]));

alter table "public"."meal_plans" add constraint "meal_plans_name_check" CHECK (char_length(btrim(name)) >= 1 AND char_length(btrim(name)) <= 100);

alter table "public"."meal_plans" add constraint "meal_plans_pkey" PRIMARY KEY (id);

alter table "public"."meal_plans" add constraint "meal_plans_servings_check" CHECK (servings >= 1 AND servings <= 100);

alter table "public"."meal_plans" add constraint "meal_plans_unique_recipes" CHECK (unique_meal_plan_recipes(entries)) NOT VALID;

alter table "public"."profiles" add constraint "profiles_display_name_check" CHECK (char_length(btrim(display_name)) >= 1 AND char_length(btrim(display_name)) <= 80);

alter table "public"."profiles" add constraint "profiles_pkey" PRIMARY KEY (id);

alter table "public"."profiles" add constraint "profiles_username_format" CHECK (username ~ '^[a-z0-9_]{3,40}$'::text);

alter table "public"."profiles" add constraint "profiles_username_unique" UNIQUE (username);

alter table "public"."recipe_comments" add constraint "recipe_comments_body_check" CHECK (char_length(btrim(body)) >= 1 AND char_length(btrim(body)) <= 20000);

alter table "public"."recipe_comments" add constraint "recipe_comments_pkey" PRIMARY KEY (id);

alter table "public"."recipe_cuisine_types" add constraint "recipe_cuisine_types_pkey" PRIMARY KEY (recipe_id, cuisine_type_id);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternative_recipe_id_ingredient_id_posit_key" UNIQUE (recipe_id, ingredient_id, "position");

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_amount_base_unit_check" CHECK (amount_base_unit = ANY (ARRAY['g'::text, 'ml'::text]));

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_amount_kind_check" CHECK (amount_kind = ANY (ARRAY['none'::text, 'specific'::text, 'spoon'::text, 'glass'::text]));

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_amount_unit_check" CHECK (amount_unit = ANY (ARRAY['g'::text, 'ml'::text, 'pieza'::text]));

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_amount_unit_quantity_check" CHECK (amount_unit_quantity IS NULL OR amount_unit_quantity > 0::numeric AND amount_unit_quantity::double precision < 'Infinity'::double precision);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_amount_value_check" CHECK (amount_value IS NULL OR amount_value > 0::numeric AND amount_value::double precision < 'Infinity'::double precision);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_check" CHECK (ingredient_id <> alternative_ingredient_id);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_check1" CHECK ((amount_kind = ANY (ARRAY['none'::text, 'glass'::text])) AND amount_value IS NULL AND amount_unit IS NULL OR amount_kind = 'spoon'::text AND amount_unit IS NULL OR amount_kind = 'specific'::text AND amount_value IS NOT NULL AND amount_unit IS NOT NULL);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_check2" CHECK (amount_base_unit IS NULL AND amount_unit_quantity IS NULL OR amount_kind = 'specific'::text AND amount_unit = 'pieza'::text AND amount_base_unit IS NOT NULL AND amount_unit_quantity IS NOT NULL);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_pkey" PRIMARY KEY (recipe_id, ingredient_id, alternative_ingredient_id);

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_position_check" CHECK ("position" >= 0 AND "position" <= 9);

alter table "public"."recipe_ingredients" add constraint "measured_amount_equivalence" CHECK (amount_base_unit IS NULL AND amount_unit_quantity IS NULL OR amount_kind = 'specific'::text AND amount_unit = 'pieza'::text AND (amount_base_unit = ANY (ARRAY['g'::text, 'ml'::text])) AND amount_base_unit IS NOT NULL AND amount_unit_quantity IS NOT NULL AND amount_unit_quantity > 0::numeric AND amount_unit_quantity::double precision < 'Infinity'::double precision);

alter table "public"."recipe_ingredients" add constraint "measured_amount_shape" CHECK ((amount_kind = ANY (ARRAY['none'::text, 'glass'::text])) AND amount_value IS NULL AND amount_unit IS NULL OR amount_kind = 'spoon'::text AND amount_unit IS NULL AND (amount_value IS NULL OR amount_value > 0::numeric) OR amount_kind = 'specific'::text AND amount_value > 0::numeric AND amount_value IS NOT NULL AND amount_unit IS NOT NULL);

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_amount_kind_check" CHECK (amount_kind = ANY (ARRAY['none'::text, 'spoon'::text, 'glass'::text, 'specific'::text]));

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_amount_unit_check" CHECK (amount_unit IS NULL OR (amount_unit = ANY (ARRAY['ml'::text, 'g'::text, 'pieza'::text])));

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_amount_value_check" CHECK (amount_value IS NULL OR amount_value > 0::numeric);

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_pkey" PRIMARY KEY (recipe_id, ingredient_id);

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_role_check" CHECK (role = ANY (ARRAY['main'::text, 'secondary'::text, 'optional'::text]));

alter table "public"."recipe_photo_cleanup" add constraint "recipe_photo_cleanup_pkey" PRIMARY KEY (storage_path);

alter table "public"."recipe_photos" add constraint "recipe_photos_pkey" PRIMARY KEY (id);

alter table "public"."recipe_photos" add constraint "recipe_photos_position_check" CHECK ("position" >= 1 AND "position" <= 3);

alter table "public"."recipe_photos" add constraint "recipe_photos_recipe_id_position_key" UNIQUE (recipe_id, "position");

alter table "public"."recipe_preferences" add constraint "recipe_preferences_pkey" PRIMARY KEY (owner_id, recipe_id);

alter table "public"."recipe_preferences" add constraint "recipe_preferences_rating_check" CHECK (rating >= 1 AND rating <= 10);

alter table "public"."recipe_steps" add constraint "recipe_steps_pkey" PRIMARY KEY (recipe_id, "position");

alter table "public"."recipe_steps" add constraint "recipe_steps_position_check" CHECK ("position" > 0);

alter table "public"."recipes" add constraint "recipe_tools_valid" CHECK (valid_recipe_tools(tools));

alter table "public"."recipes" add constraint "recipes_difficulty_check" CHECK (difficulty IS NULL OR (difficulty = ANY (ARRAY['Fácil'::text, 'Media'::text, 'Difícil'::text])));

alter table "public"."recipes" add constraint "recipes_minutes_check" CHECK (minutes IS NULL OR minutes >= 0);

alter table "public"."recipes" add constraint "recipes_pkey" PRIMARY KEY (id);

alter table "public"."recipes" add constraint "recipes_rating_check" CHECK (rating IS NULL OR rating >= 1::numeric AND rating <= 10::numeric);

alter table "public"."recipes" add constraint "recipes_rating_count_check" CHECK (rating_count >= 0);

alter table "public"."recipes" add constraint "recipes_servings_check" CHECK (servings IS NULL OR servings >= 1);

alter table "public"."recipes" add constraint "recipes_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'testing'::text, 'published'::text]));

alter table "public"."scheduled_meals" add constraint "scheduled_meals_pkey" PRIMARY KEY (owner_id, meal_date, slot);

alter table "public"."scheduled_meals" add constraint "scheduled_meals_recipes_check" CHECK (jsonb_array_length(recipes) >= 1 AND jsonb_array_length(recipes) <= 5 AND valid_scheduled_recipes(recipes));

alter table "public"."scheduled_meals" add constraint "scheduled_meals_servings_check" CHECK (servings >= 1 AND servings <= 100);

alter table "public"."scheduled_meals" add constraint "scheduled_meals_slot_check" CHECK (slot = ANY (ARRAY['breakfast'::text, 'lunch'::text, 'dinner'::text]));

alter table "private"."legacy_published_recipes" add constraint "legacy_published_recipes_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "private"."legacy_recipe_annotations" add constraint "legacy_recipe_annotations_comment_id_fkey" FOREIGN KEY (comment_id) REFERENCES recipe_comments(id) ON DELETE SET NULL;

alter table "private"."legacy_recipe_annotations" add constraint "legacy_recipe_annotations_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "private"."legacy_recipe_ratings" add constraint "legacy_recipe_ratings_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "private"."recipe_editors" add constraint "recipe_editors_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table "public"."ingredient_components" add constraint "ingredient_components_component_ingredient_id_fkey" FOREIGN KEY (component_ingredient_id) REFERENCES ingredients(id) ON DELETE RESTRICT;

alter table "public"."ingredient_components" add constraint "ingredient_components_parent_ingredient_id_fkey" FOREIGN KEY (parent_ingredient_id) REFERENCES ingredients(id) ON DELETE CASCADE;

alter table "public"."meal_plans" add constraint "meal_plans_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table "public"."profiles" add constraint "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table "public"."recipe_comments" add constraint "recipe_comments_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE;

alter table "public"."recipe_comments" add constraint "recipe_comments_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_cuisine_types" add constraint "recipe_cuisine_types_cuisine_type_id_fkey" FOREIGN KEY (cuisine_type_id) REFERENCES cuisine_types(id) ON DELETE RESTRICT;

alter table "public"."recipe_cuisine_types" add constraint "recipe_cuisine_types_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_alternative_ingredient_id_fkey" FOREIGN KEY (alternative_ingredient_id) REFERENCES ingredients(id) ON DELETE RESTRICT;

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_ingredient_alternatives" add constraint "recipe_ingredient_alternatives_recipe_id_ingredient_id_fkey" FOREIGN KEY (recipe_id, ingredient_id) REFERENCES recipe_ingredients(recipe_id, ingredient_id) ON DELETE CASCADE;

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_ingredient_id_fkey" FOREIGN KEY (ingredient_id) REFERENCES ingredients(id) ON DELETE RESTRICT;

alter table "public"."recipe_ingredients" add constraint "recipe_ingredients_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_photos" add constraint "recipe_photos_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_preferences" add constraint "recipe_preferences_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE;

alter table "public"."recipe_preferences" add constraint "recipe_preferences_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."recipe_steps" add constraint "recipe_steps_recipe_id_fkey" FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE;

alter table "public"."scheduled_meals" add constraint "scheduled_meals_owner_id_fkey" FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX meal_plans_owner_updated_idx ON public.meal_plans USING btree (owner_id, updated_at DESC, id);

CREATE INDEX recipe_comments_owner_date ON public.recipe_comments USING btree (owner_id, created_at DESC, id);

CREATE INDEX recipe_comments_recipe_date ON public.recipe_comments USING btree (recipe_id, created_at, id);

CREATE INDEX recipe_alternatives_by_ingredient ON public.recipe_ingredient_alternatives USING btree (alternative_ingredient_id, recipe_id);

CREATE INDEX recipe_ingredients_by_ingredient ON public.recipe_ingredients USING btree (ingredient_id, recipe_id);

CREATE UNIQUE INDEX recipe_photos_storage_path_uidx ON public.recipe_photos USING btree (storage_path);

CREATE INDEX recipe_preferences_recipe ON public.recipe_preferences USING btree (recipe_id);

CREATE INDEX recipes_by_pending ON public.recipes USING btree (pending);

CREATE INDEX recipes_publication_created ON public.recipes USING btree (status, created_at DESC, id);

alter table "private"."mcp_oauth_clients" enable row level security;

alter table "private"."recipe_editors" enable row level security;

alter table "public"."cuisine_types" enable row level security;

alter table "public"."ingredient_components" enable row level security;

alter table "public"."ingredients" enable row level security;

alter table "public"."meal_plans" enable row level security;

alter table "public"."profiles" enable row level security;

alter table "public"."recipe_comments" enable row level security;

alter table "public"."recipe_cuisine_types" enable row level security;

alter table "public"."recipe_ingredient_alternatives" enable row level security;

alter table "public"."recipe_ingredients" enable row level security;

alter table "public"."recipe_photo_cleanup" enable row level security;

alter table "public"."recipe_photos" enable row level security;

alter table "public"."recipe_preferences" enable row level security;

alter table "public"."recipe_steps" enable row level security;

alter table "public"."recipes" enable row level security;

alter table "public"."scheduled_meals" enable row level security;

create policy "mcp_oauth_hook_read" on "private"."mcp_oauth_clients" as PERMISSIVE for SELECT to "supabase_auth_admin" using (true);

create policy "editor_delete" on "public"."cuisine_types" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."cuisine_types" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."cuisine_types" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "public_read" on "public"."cuisine_types" as PERMISSIVE for SELECT to "anon","authenticated" using (true);

create policy "editor_delete" on "public"."ingredient_components" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."ingredient_components" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."ingredient_components" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "public_read" on "public"."ingredient_components" as PERMISSIVE for SELECT to "anon","authenticated" using (true);

create policy "editor_delete" on "public"."ingredients" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."ingredients" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."ingredients" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "public_read" on "public"."ingredients" as PERMISSIVE for SELECT to "anon","authenticated" using (true);

create policy "meal_plans_owner_editor" on "public"."meal_plans" as PERMISSIVE for ALL to "authenticated" using (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_recipe_editor() AS is_recipe_editor))) with check (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "own_profile" on "public"."profiles" as PERMISSIVE for UPDATE to "authenticated" using ((id = auth.uid())) with check ((id = auth.uid()));

create policy "profile_names" on "public"."profiles" as PERMISSIVE for SELECT to "anon","authenticated" using (true);

create policy "add_contribution" on "public"."recipe_comments" as PERMISSIVE for INSERT to "authenticated" with check (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM recipes r
  WHERE ((r.id = recipe_comments.recipe_id) AND ((r.status = 'published'::text) OR is_recipe_editor()))))));

create policy "delete_contribution" on "public"."recipe_comments" as PERMISSIVE for DELETE to "authenticated" using (((owner_id = auth.uid()) OR is_recipe_editor()));

create policy "edit_contribution" on "public"."recipe_comments" as PERMISSIVE for UPDATE to "authenticated" using ((owner_id = auth.uid())) with check ((owner_id = auth.uid()));

create policy "read_contributions" on "public"."recipe_comments" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE ((r.id = recipe_comments.recipe_id) AND ((r.status = 'published'::text) OR is_recipe_editor())))));

create policy "editor_delete" on "public"."recipe_cuisine_types" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."recipe_cuisine_types" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."recipe_cuisine_types" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "publication_read_guard" on "public"."recipe_cuisine_types" as RESTRICTIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_cuisine_types.recipe_id))));

create policy "published_recipe_data" on "public"."recipe_cuisine_types" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_cuisine_types.recipe_id))));

create policy "editor_write" on "public"."recipe_ingredient_alternatives" as PERMISSIVE for ALL to "authenticated" using (is_recipe_editor()) with check (is_recipe_editor());

create policy "publication_read_guard" on "public"."recipe_ingredient_alternatives" as RESTRICTIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_ingredient_alternatives.recipe_id))));

create policy "published_recipe_data" on "public"."recipe_ingredient_alternatives" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_ingredient_alternatives.recipe_id))));

create policy "editor_delete" on "public"."recipe_ingredients" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."recipe_ingredients" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."recipe_ingredients" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "publication_read_guard" on "public"."recipe_ingredients" as RESTRICTIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_ingredients.recipe_id))));

create policy "published_recipe_data" on "public"."recipe_ingredients" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_ingredients.recipe_id))));

create policy "recipe_photo_cleanup_editor" on "public"."recipe_photo_cleanup" as PERMISSIVE for ALL to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_delete" on "public"."recipe_photos" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."recipe_photos" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."recipe_photos" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "publication_read_guard" on "public"."recipe_photos" as RESTRICTIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_photos.recipe_id))));

create policy "published_recipe_data" on "public"."recipe_photos" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_photos.recipe_id))));

create policy "own_preferences" on "public"."recipe_preferences" as PERMISSIVE for ALL to "authenticated" using (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM recipes r
  WHERE ((r.id = recipe_preferences.recipe_id) AND (r.status = 'published'::text)))))) with check (((owner_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM recipes r
  WHERE ((r.id = recipe_preferences.recipe_id) AND (r.status = 'published'::text))))));

create policy "editor_delete" on "public"."recipe_steps" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."recipe_steps" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."recipe_steps" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "publication_read_guard" on "public"."recipe_steps" as RESTRICTIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_steps.recipe_id))));

create policy "published_recipe_data" on "public"."recipe_steps" as PERMISSIVE for SELECT to "anon","authenticated" using ((EXISTS ( SELECT 1
   FROM recipes r
  WHERE (r.id = recipe_steps.recipe_id))));

create policy "editor_delete" on "public"."recipes" as PERMISSIVE for DELETE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_insert" on "public"."recipes" as PERMISSIVE for INSERT to "authenticated" with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "editor_update" on "public"."recipes" as PERMISSIVE for UPDATE to "authenticated" using (( SELECT is_recipe_editor() AS is_recipe_editor)) with check (( SELECT is_recipe_editor() AS is_recipe_editor));

create policy "published_recipes" on "public"."recipes" as PERMISSIVE for SELECT to "anon","authenticated" using (((status = 'published'::text) OR is_recipe_editor()));

create policy "scheduled_meals_owner_editor" on "public"."scheduled_meals" as PERMISSIVE for ALL to "authenticated" using (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_recipe_editor() AS is_recipe_editor))) with check (((owner_id = ( SELECT auth.uid() AS uid)) AND ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_editor_delete" on "storage"."objects" as PERMISSIVE for DELETE to "authenticated" using (((bucket_id = 'recipe-photos'::text) AND ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_editor_insert" on "storage"."objects" as PERMISSIVE for INSERT to "authenticated" with check (((bucket_id = 'recipe-photos'::text) AND ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_editor_update" on "storage"."objects" as PERMISSIVE for UPDATE to "authenticated" using (((bucket_id = 'recipe-photos'::text) AND ( SELECT is_recipe_editor() AS is_recipe_editor))) with check (((bucket_id = 'recipe-photos'::text) AND ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_read" on "storage"."objects" as PERMISSIVE for SELECT to "anon","authenticated" using (((bucket_id = 'recipe-photos'::text) AND (is_recipe_editor() OR (EXISTS ( SELECT 1
   FROM recipe_photos p
  WHERE (p.storage_path = objects.name))))));

create policy "recipe_photos_write_guard_delete" on "storage"."objects" as RESTRICTIVE for DELETE to "anon","authenticated" using (((bucket_id <> 'recipe-photos'::text) OR ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_write_guard_insert" on "storage"."objects" as RESTRICTIVE for INSERT to "anon","authenticated" with check (((bucket_id <> 'recipe-photos'::text) OR ( SELECT is_recipe_editor() AS is_recipe_editor)));

create policy "recipe_photos_write_guard_update" on "storage"."objects" as RESTRICTIVE for UPDATE to "anon","authenticated" using (((bucket_id <> 'recipe-photos'::text) OR ( SELECT is_recipe_editor() AS is_recipe_editor))) with check (((bucket_id <> 'recipe-photos'::text) OR ( SELECT is_recipe_editor() AS is_recipe_editor)));

CREATE TRIGGER user_profile_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.create_user_profile();

CREATE TRIGGER meal_plans_updated BEFORE UPDATE ON meal_plans FOR EACH ROW EXECUTE FUNCTION touch_meal_plan();

CREATE TRIGGER profile_username_chosen BEFORE UPDATE OF username ON profiles FOR EACH ROW EXECUTE FUNCTION private.complete_profile_username();

CREATE TRIGGER contribution_updated BEFORE UPDATE ON recipe_comments FOR EACH ROW EXECUTE FUNCTION touch_contribution();

CREATE CONSTRAINT TRIGGER published_photos AFTER DELETE OR UPDATE ON recipe_photos DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_published_photos();

CREATE TRIGGER preference_rating AFTER INSERT OR DELETE OR UPDATE OF rating ON recipe_preferences FOR EACH ROW EXECUTE FUNCTION refresh_recipe_rating();

CREATE TRIGGER recipe_publication BEFORE INSERT OR UPDATE ON recipes FOR EACH ROW EXECUTE FUNCTION guard_recipe_publication();

CREATE CONSTRAINT TRIGGER recipe_publication_validation AFTER INSERT OR UPDATE ON recipes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION private.validate_recipe_publication();

revoke all on "private"."legacy_published_recipes" from public,anon,authenticated,supabase_auth_admin;

revoke all on "private"."legacy_recipe_annotations" from public,anon,authenticated,supabase_auth_admin;

revoke all on "private"."legacy_recipe_ratings" from public,anon,authenticated,supabase_auth_admin;

revoke all on "private"."mcp_oauth_clients" from public,anon,authenticated,supabase_auth_admin;

revoke all on "private"."recipe_editors" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."cuisine_types" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."ingredient_components" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."ingredients" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."meal_plans" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."profiles" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_comments" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_cuisine_types" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_ingredient_alternatives" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_ingredients" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_photo_cleanup" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_photos" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_preferences" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipe_steps" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."recipes" from public,anon,authenticated,supabase_auth_admin;

revoke all on "public"."scheduled_meals" from public,anon,authenticated,supabase_auth_admin;

grant SELECT on "private"."mcp_oauth_clients" to "supabase_auth_admin";

grant SELECT on "public"."cuisine_types" to "anon";

grant DELETE on "public"."cuisine_types" to "authenticated";

grant INSERT on "public"."cuisine_types" to "authenticated";

grant SELECT on "public"."cuisine_types" to "authenticated";

grant UPDATE on "public"."cuisine_types" to "authenticated";

grant SELECT on "public"."ingredient_components" to "anon";

grant DELETE on "public"."ingredient_components" to "authenticated";

grant INSERT on "public"."ingredient_components" to "authenticated";

grant SELECT on "public"."ingredient_components" to "authenticated";

grant UPDATE on "public"."ingredient_components" to "authenticated";

grant SELECT on "public"."ingredients" to "anon";

grant DELETE on "public"."ingredients" to "authenticated";

grant INSERT on "public"."ingredients" to "authenticated";

grant SELECT on "public"."ingredients" to "authenticated";

grant UPDATE on "public"."ingredients" to "authenticated";

grant SELECT on "public"."recipe_comments" to "anon";

grant DELETE on "public"."recipe_comments" to "authenticated";

grant SELECT on "public"."recipe_comments" to "authenticated";

grant SELECT on "public"."recipe_cuisine_types" to "anon";

grant DELETE on "public"."recipe_cuisine_types" to "authenticated";

grant INSERT on "public"."recipe_cuisine_types" to "authenticated";

grant SELECT on "public"."recipe_cuisine_types" to "authenticated";

grant UPDATE on "public"."recipe_cuisine_types" to "authenticated";

grant SELECT on "public"."recipe_ingredient_alternatives" to "anon";

grant DELETE on "public"."recipe_ingredient_alternatives" to "authenticated";

grant INSERT on "public"."recipe_ingredient_alternatives" to "authenticated";

grant SELECT on "public"."recipe_ingredient_alternatives" to "authenticated";

grant UPDATE on "public"."recipe_ingredient_alternatives" to "authenticated";

grant SELECT on "public"."recipe_ingredients" to "anon";

grant DELETE on "public"."recipe_ingredients" to "authenticated";

grant INSERT on "public"."recipe_ingredients" to "authenticated";

grant SELECT on "public"."recipe_ingredients" to "authenticated";

grant UPDATE on "public"."recipe_ingredients" to "authenticated";

grant DELETE on "public"."recipe_photo_cleanup" to "authenticated";

grant INSERT on "public"."recipe_photo_cleanup" to "authenticated";

grant SELECT on "public"."recipe_photo_cleanup" to "authenticated";

grant SELECT on "public"."recipe_photos" to "anon";

grant DELETE on "public"."recipe_photos" to "authenticated";

grant INSERT on "public"."recipe_photos" to "authenticated";

grant SELECT on "public"."recipe_photos" to "authenticated";

grant UPDATE on "public"."recipe_photos" to "authenticated";

grant DELETE on "public"."recipe_preferences" to "authenticated";

grant INSERT on "public"."recipe_preferences" to "authenticated";

grant SELECT on "public"."recipe_preferences" to "authenticated";

grant SELECT on "public"."recipe_steps" to "anon";

grant DELETE on "public"."recipe_steps" to "authenticated";

grant INSERT on "public"."recipe_steps" to "authenticated";

grant SELECT on "public"."recipe_steps" to "authenticated";

grant UPDATE on "public"."recipe_steps" to "authenticated";

grant SELECT on "public"."recipes" to "anon";

grant DELETE on "public"."recipes" to "authenticated";

grant INSERT on "public"."recipes" to "authenticated";

grant SELECT on "public"."recipes" to "authenticated";

grant UPDATE on "public"."recipes" to "authenticated";

grant DELETE on "public"."scheduled_meals" to "authenticated";

grant INSERT on "public"."scheduled_meals" to "authenticated";

grant SELECT on "public"."scheduled_meals" to "authenticated";

grant UPDATE on "public"."scheduled_meals" to "authenticated";

grant SELECT("display_name") on "public"."profiles" to "anon";

grant SELECT("display_name") on "public"."profiles" to "authenticated";

grant UPDATE("display_name") on "public"."profiles" to "authenticated";

grant SELECT("id") on "public"."profiles" to "anon";

grant SELECT("id") on "public"."profiles" to "authenticated";

grant SELECT("username") on "public"."profiles" to "anon";

grant SELECT("username") on "public"."profiles" to "authenticated";

grant UPDATE("username") on "public"."profiles" to "authenticated";

grant INSERT("body") on "public"."recipe_comments" to "authenticated";

grant UPDATE("body") on "public"."recipe_comments" to "authenticated";

grant INSERT("recipe_id") on "public"."recipe_comments" to "authenticated";

grant UPDATE("favorite") on "public"."recipe_preferences" to "authenticated";

grant UPDATE("rating") on "public"."recipe_preferences" to "authenticated";

grant UPDATE("to_cook") on "public"."recipe_preferences" to "authenticated";

grant UPDATE("updated_at") on "public"."recipe_preferences" to "authenticated";

revoke all on function "private"."complete_profile_username"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "private"."create_user_profile"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "private"."validate_recipe_publication"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."add_scheduled_recipe"(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."add_scheduled_recipe"(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text, p_ingredient_choices jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."admin_profiles"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."admin_set_role"(p_id uuid, p_admin boolean) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."admin_users"(p_search text, p_offset integer, p_limit integer) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."check_recipe_choices"(recipe_id uuid, choices jsonb, previous_choices jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."checked_ingredient_amount"(p_id uuid, p_amount jsonb, p_existing jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."delete_recipe_with_photos"(p_id uuid) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."ensure_profile"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."get_mcp_scheduled_day"(p_date date) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."get_recipe_stats"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."guard_published_photos"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."guard_recipe_publication"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."is_recipe_editor"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."laurel_mcp_access_token_hook"(event jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."measured_amount_json"(kind text, value numeric, unit text, base text, quantity numeric) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."rate_recipe"(p_id uuid, p_rating integer) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."recipe_rating_totals"(p_id uuid) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."refresh_recipe_rating"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_ingredient"(p_id uuid, p_name text, p_category text, p_components jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_ingredient"(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_ingredient"(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric, p_annotations text) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_mcp_scheduled_day"(p_date date, p_meals jsonb, p_expected_version text) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_recipe"(p_id uuid, p_recipe jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_recipe_before_profiles"(p_id uuid, p_recipe jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_recipe_comment"(p_recipe_id uuid, p_body text, p_id uuid) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_recipe_optimized"(p_id uuid, p_recipe jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_recipe_optimized_before_profiles"(p_id uuid, p_recipe jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."save_scheduled_day"(p_date date, p_meals jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."search_recipes_by_ingredients"(p_ingredient_ids uuid[], p_sort text) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."set_recipe_preferences"(p_recipe_id uuid, p_changes jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."set_recipe_publication"(p_id uuid, p_status text, p_expected_version timestamp with time zone) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."shopping_ingredients_from_plan"(p_from date, p_to date) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."shopping_plan_amounts"(p_from date, p_to date) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."sync_recipe_photos"(p_recipe_id uuid, p_expected jsonb, p_photos jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."touch_contribution"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."touch_meal_plan"() from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."unique_meal_plan_recipes"(p_entries jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."update_mcp_ingredient"(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."update_mcp_recipe"(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."username_available"(p_username text) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_meal_plan_entries"(p_entries jsonb, p_days integer) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_measured_amount"(amount jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_recipe_choices"(choices jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_recipe_tools"(p_tools text[]) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_scheduled_recipes"(p_recipes jsonb) from public,anon,authenticated,supabase_auth_admin;

revoke all on function "public"."valid_shopping_items"(p_items jsonb) from public,anon,authenticated,supabase_auth_admin;

grant EXECUTE on function "public"."add_scheduled_recipe"(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text) to "authenticated";

grant EXECUTE on function "public"."add_scheduled_recipe"(p_date date, p_slot text, p_servings integer, p_recipe_id uuid, p_mode text, p_ingredient_choices jsonb) to "authenticated";

grant EXECUTE on function "public"."admin_profiles"() to "authenticated";

grant EXECUTE on function "public"."admin_set_role"(p_id uuid, p_admin boolean) to "authenticated";

grant EXECUTE on function "public"."admin_users"(p_search text, p_offset integer, p_limit integer) to "authenticated";

grant EXECUTE on function "public"."check_recipe_choices"(recipe_id uuid, choices jsonb, previous_choices jsonb) to "authenticated";

grant EXECUTE on function "public"."checked_ingredient_amount"(p_id uuid, p_amount jsonb, p_existing jsonb) to "authenticated";

grant EXECUTE on function "public"."delete_recipe_with_photos"(p_id uuid) to "authenticated";

grant EXECUTE on function "public"."ensure_profile"() to "authenticated";

grant EXECUTE on function "public"."get_mcp_scheduled_day"(p_date date) to "authenticated";

grant EXECUTE on function "public"."get_recipe_stats"() to "anon";

grant EXECUTE on function "public"."get_recipe_stats"() to "authenticated";

grant EXECUTE on function "public"."is_recipe_editor"() to "anon";

grant EXECUTE on function "public"."is_recipe_editor"() to "authenticated";

grant EXECUTE on function "public"."laurel_mcp_access_token_hook"(event jsonb) to "supabase_auth_admin";

grant EXECUTE on function "public"."measured_amount_json"(kind text, value numeric, unit text, base text, quantity numeric) to "authenticated";

grant EXECUTE on function "public"."rate_recipe"(p_id uuid, p_rating integer) to "authenticated";

grant EXECUTE on function "public"."recipe_rating_totals"(p_id uuid) to "anon";

grant EXECUTE on function "public"."recipe_rating_totals"(p_id uuid) to "authenticated";

grant EXECUTE on function "public"."save_ingredient"(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric) to "authenticated";

grant EXECUTE on function "public"."save_ingredient"(p_id uuid, p_name text, p_category text, p_components jsonb, p_base_unit text, p_unit_quantity numeric, p_annotations text) to "authenticated";

grant EXECUTE on function "public"."save_mcp_scheduled_day"(p_date date, p_meals jsonb, p_expected_version text) to "authenticated";

grant EXECUTE on function "public"."save_recipe"(p_id uuid, p_recipe jsonb) to "authenticated";

grant EXECUTE on function "public"."save_recipe_comment"(p_recipe_id uuid, p_body text, p_id uuid) to "authenticated";

grant EXECUTE on function "public"."save_recipe_optimized"(p_id uuid, p_recipe jsonb) to "authenticated";

grant EXECUTE on function "public"."save_scheduled_day"(p_date date, p_meals jsonb) to "authenticated";

grant EXECUTE on function "public"."search_recipes_by_ingredients"(p_ingredient_ids uuid[], p_sort text) to "anon";

grant EXECUTE on function "public"."search_recipes_by_ingredients"(p_ingredient_ids uuid[], p_sort text) to "authenticated";

grant EXECUTE on function "public"."set_recipe_preferences"(p_recipe_id uuid, p_changes jsonb) to "authenticated";

grant EXECUTE on function "public"."set_recipe_publication"(p_id uuid, p_status text, p_expected_version timestamp with time zone) to "authenticated";

grant EXECUTE on function "public"."shopping_ingredients_from_plan"(p_from date, p_to date) to "authenticated";

grant EXECUTE on function "public"."shopping_plan_amounts"(p_from date, p_to date) to "authenticated";

grant EXECUTE on function "public"."sync_recipe_photos"(p_recipe_id uuid, p_expected jsonb, p_photos jsonb) to "authenticated";

grant EXECUTE on function "public"."unique_meal_plan_recipes"(p_entries jsonb) to "authenticated";

grant EXECUTE on function "public"."update_mcp_ingredient"(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone) to "authenticated";

grant EXECUTE on function "public"."update_mcp_recipe"(p_id uuid, p_changes jsonb, p_expected_version timestamp with time zone) to "authenticated";

grant EXECUTE on function "public"."username_available"(p_username text) to "anon";

grant EXECUTE on function "public"."username_available"(p_username text) to "authenticated";

grant EXECUTE on function "public"."valid_meal_plan_entries"(p_entries jsonb, p_days integer) to "authenticated";

grant EXECUTE on function "public"."valid_measured_amount"(amount jsonb) to "authenticated";

grant EXECUTE on function "public"."valid_recipe_choices"(choices jsonb) to "authenticated";

grant EXECUTE on function "public"."valid_recipe_tools"(p_tools text[]) to "anon";

grant EXECUTE on function "public"."valid_recipe_tools"(p_tools text[]) to "authenticated";

grant EXECUTE on function "public"."valid_scheduled_recipes"(p_recipes jsonb) to "authenticated";

grant EXECUTE on function "public"."valid_shopping_items"(p_items jsonb) to "authenticated";

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('recipe-photos','recipe-photos',false,5242880,array['image/jpeg','image/png','image/webp','image/gif','image/avif']) on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

notify pgrst,'reload schema';

commit;
