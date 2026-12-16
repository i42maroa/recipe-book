begin;

-- Existing installations keep their data and API signatures.
create extension if not exists pg_trgm;
do $$
declare extension_schema text;
begin
  select n.nspname into extension_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pg_trgm';
  execute format('create index if not exists recipes_name_search on public.recipes using gin (name %I.gin_trgm_ops)',extension_schema);
  execute format('create index if not exists ingredients_name_search on public.ingredients using gin (name %I.gin_trgm_ops)',extension_schema);
end $$;
create index if not exists recipes_publication_name on public.recipes(status,name,id);
create index if not exists recipes_publication_rating on public.recipes(status,rating desc nulls last,id);
create index if not exists recipes_publication_minutes on public.recipes(status,minutes,id);
create index if not exists recipes_meal_types on public.recipes using gin(meal_types);
create index if not exists ingredient_components_by_component on public.ingredient_components(component_ingredient_id,parent_ingredient_id);
create index if not exists recipe_cuisines_by_cuisine on public.recipe_cuisine_types(cuisine_type_id,recipe_id);
create index if not exists preferences_favorites on public.recipe_preferences(owner_id,recipe_id) where favorite;
create index if not exists preferences_pending on public.recipe_preferences(owner_id,recipe_id) where to_cook;

create or replace function public.save_recipe_optimized(p_id uuid,p_recipe jsonb)
returns table(id uuid,stats_changed boolean,version timestamptz)
language plpgsql security definer set search_path='' as $$
declare saved record; previous_status text; existed boolean;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  select r.status into previous_status from public.recipes r where r.id=p_id for update;
  existed:=found;
  select * into saved from public.save_recipe_optimized_before_profiles(p_id,p_recipe-'rating');
  return query select r.id,not existed or previous_status is distinct from r.status,r.updated_at from public.recipes r where r.id=saved.id;
end $$;

-- Apply differential step/cuisine writes to drafts without ingredients as well.
create or replace function public.save_recipe(p_id uuid,p_recipe jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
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
        array(select jsonb_array_elements_text(coalesce(p_recipe->'mealTypes','[]'))),p_recipe->>'sourceUrl',p_recipe->>'annotations',
        coalesce((p_recipe->>'fitness')::boolean,false),p_recipe->>'difficulty')
      on conflict(id) do update set name=excluded.name,minutes=excluded.minutes,servings=excluded.servings,meal_types=excluded.meal_types,
        source_url=excluded.source_url,annotations=excluded.annotations,fitness=excluded.fitness,difficulty=excluded.difficulty,status='draft',updated_at=now();
    delete from public.recipe_ingredients where recipe_id=rid;
    if coalesce((select jsonb_agg(description order by position) from public.recipe_steps where recipe_id=rid),'[]'::jsonb)
      is distinct from coalesce(p_recipe->'steps','[]'::jsonb) then
      delete from public.recipe_steps where recipe_id=rid;
      insert into public.recipe_steps(recipe_id,position,description)
        select rid,ordinality,value from jsonb_array_elements_text(coalesce(p_recipe->'steps','[]')) with ordinality;
    end if;
    if coalesce((select jsonb_agg(c.name order by c.name) from public.recipe_cuisine_types rc join public.cuisine_types c on c.id=rc.cuisine_type_id where rc.recipe_id=rid),'[]'::jsonb)
      is distinct from coalesce((select jsonb_agg(value order by value) from jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]'::jsonb))),'[]'::jsonb) then
      delete from public.recipe_cuisine_types where recipe_id=rid;
      for cuisine in select jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]')) loop
        insert into public.cuisine_types(name) values(cuisine) on conflict(name) do nothing;
        insert into public.recipe_cuisine_types select rid,id from public.cuisine_types where name=cuisine;
      end loop;
    end if;
  else
    rid:=public.save_recipe_before_profiles(p_id,(p_recipe-'rating'-'status')||jsonb_build_object('pending',true,'rating',null));
  end if;
  update public.recipes r set status=target,rating=t.average,rating_count=t.total
    from public.recipe_rating_totals(rid) t where r.id=rid
      and (r.status,r.rating,r.rating_count) is distinct from (target,t.average,t.total);
  return rid;
end $$;

-- Filter before joining/grouping. UNION deduplicates the original ingredient:
-- matching both it and several alternatives still contributes one match.
create or replace function public.search_recipes_filtered(
  p_ingredient_ids uuid[],p_sort text default 'recent',p_search text default '',
  p_status text default null,p_meal_type text default null,p_difficulty text default null,p_time text default '')
returns setof public.recipes language sql stable set search_path='' as $$
  with eligible as materialized (
    select r.* from public.recipes r
    where (p_status is null or r.status=p_status)
      and (p_meal_type is null or r.meal_types @> array[p_meal_type])
      and (p_difficulty is null or r.difficulty=p_difficulty)
      and (p_search='' or r.name ilike '%'||replace(replace(replace(p_search,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_')||'%')
      and (coalesce(p_time,'')='' or
        (p_time='under-15' and r.minutes<15) or (p_time='under-30' and r.minutes<30) or
        (p_time='under-45' and r.minutes<45) or (p_time='over-60' and r.minutes>60))
  ), matched as (
    select ri.recipe_id,ri.ingredient_id from public.recipe_ingredients ri join eligible e on e.id=ri.recipe_id
      where ri.ingredient_id=any(p_ingredient_ids)
    union
    select a.recipe_id,a.ingredient_id from public.recipe_ingredient_alternatives a join eligible e on e.id=a.recipe_id
      where a.alternative_ingredient_id=any(p_ingredient_ids)
  ), ranked as (select recipe_id,count(*) as matches from matched group by recipe_id)
  select e.* from eligible e join ranked m on m.recipe_id=e.id
  order by m.matches desc,
    case when p_sort='name' then e.name end,
    case when p_sort='rating' then e.rating end desc nulls last,
    case when p_sort='time' then e.minutes end nulls last,
    case when p_sort not in ('name','rating','time') then e.created_at end desc,e.id;
$$;
create or replace function public.search_recipes_by_ingredients(p_ingredient_ids uuid[],p_sort text default 'recent')
returns setof public.recipes language sql stable set search_path='' as $$
  select * from public.search_recipes_filtered(p_ingredient_ids,p_sort);
$$;

create or replace function public.get_collection_counts()
returns table(favorites bigint,pending bigint) language sql stable set search_path='' as $$
  select count(*) filter(where p.favorite),count(*) filter(where p.to_cook)
  from public.recipe_preferences p where p.owner_id=(select auth.uid());
$$;
create or replace function public.get_collection_recipes(p_list text,p_sort text default 'recent')
returns setof public.recipes language sql stable set search_path='' as $$
  select r.* from public.recipes r join public.recipe_preferences p on p.recipe_id=r.id
  where p.owner_id=(select auth.uid()) and
    ((p_list='favorites' and p.favorite) or (p_list='pending' and p.to_cook))
  order by case when p_sort='name' then r.name end,
    case when p_sort='rating' then r.rating end desc nulls last,
    case when p_sort='time' then r.minutes end nulls last,
    case when p_sort not in ('name','rating','time') then r.created_at end desc,r.id;
$$;
revoke all on function public.search_recipes_filtered(uuid[],text,text,text,text,text,text) from public;
grant execute on function public.search_recipes_filtered(uuid[],text,text,text,text,text,text) to anon,authenticated;
revoke all on function public.get_collection_counts() from public,anon;
revoke all on function public.get_collection_recipes(text,text) from public,anon;
grant execute on function public.get_collection_counts(),public.get_collection_recipes(text,text) to authenticated;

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
      'amount',public.measured_amount_json(amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)) order by position) as options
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
  delete from public.recipe_ingredients where recipe_id=rid
    and ingredient_id not in (select value::uuid from jsonb_array_elements_text(p_recipe->'ingredientIds'));
  for item in select value from jsonb_array_elements(p_recipe->'ingredientIds') loop
    amount := amounts->(item#>>'{}');
    insert into public.recipe_ingredients(recipe_id,ingredient_id,role,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
    values(rid,(item#>>'{}')::uuid,coalesce(roles->>((item#>>'{}')::uuid::text),'main'),
      amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric)
    on conflict(recipe_id,ingredient_id) do update set
      role=excluded.role,amount_kind=excluded.amount_kind,amount_value=excluded.amount_value,
      amount_unit=excluded.amount_unit,amount_base_unit=excluded.amount_base_unit,amount_unit_quantity=excluded.amount_unit_quantity
    where (recipe_ingredients.role,recipe_ingredients.amount_kind,recipe_ingredients.amount_value,recipe_ingredients.amount_unit,recipe_ingredients.amount_base_unit,recipe_ingredients.amount_unit_quantity)
      is distinct from (excluded.role,excluded.amount_kind,excluded.amount_value,excluded.amount_unit,excluded.amount_base_unit,excluded.amount_unit_quantity);
  end loop;
  if normalized is distinct from previous_alternatives then
  delete from public.recipe_ingredient_alternatives where recipe_id=rid;
  for entry in select key,value from jsonb_each(normalized) loop
    pos := 0;
    for option in select value from jsonb_array_elements(entry.value) loop
      amount := option->'amount';
      insert into public.recipe_ingredient_alternatives(recipe_id,ingredient_id,alternative_ingredient_id,position,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
      values(rid,entry.key::uuid,(option->>'ingredientId')::uuid,pos,amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric);
      pos := pos+1;
    end loop;
  end loop;
  end if;
  if coalesce((select jsonb_agg(description order by position) from public.recipe_steps where recipe_id=rid),'[]'::jsonb)
    is distinct from coalesce(p_recipe->'steps','[]'::jsonb) then
  delete from public.recipe_steps where recipe_id=rid;
  insert into public.recipe_steps(recipe_id,position,description)
    select rid,ordinality,value from jsonb_array_elements_text(coalesce(p_recipe->'steps','[]'::jsonb)) with ordinality;
  end if;
  if coalesce((select jsonb_agg(c.name order by c.name) from public.recipe_cuisine_types rc join public.cuisine_types c on c.id=rc.cuisine_type_id where rc.recipe_id=rid),'[]'::jsonb)
    is distinct from coalesce((select jsonb_agg(value order by value) from jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]'::jsonb))),'[]'::jsonb) then
  delete from public.recipe_cuisine_types where recipe_id=rid;
  for cuisine in select jsonb_array_elements_text(coalesce(p_recipe->'cuisineTypes','[]'::jsonb)) loop
    insert into public.cuisine_types(name) values(cuisine) on conflict(name) do nothing;
    insert into public.recipe_cuisine_types(recipe_id,cuisine_type_id) select rid,id from public.cuisine_types where name=cuisine;
  end loop;
  end if;
  return rid;
end;
$function$;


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
  if p_recipe ? 'tools' then update public.recipes r set tools=selected_tools where r.id=saved_id and r.tools is distinct from selected_tools; end if;
  return query select saved_id,not existed or previous_pending is distinct from (p_recipe->>'pending')::boolean;
end;
$function$;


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
  if coalesce((select jsonb_object_agg(component_ingredient_id::text,public.measured_amount_json(amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity))
    from public.ingredient_components where parent_ingredient_id=iid),'{}'::jsonb) is distinct from amounts then
  delete from public.ingredient_components where parent_ingredient_id=iid;
  for item in select value from jsonb_array_elements(coalesce(p_components,'[]'::jsonb)) loop
    amount := amounts->(item->>'ingredient_id');
    insert into public.ingredient_components(parent_ingredient_id,component_ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)
    values(iid,(item->>'ingredient_id')::uuid,amount->>'kind',(amount->>'value')::numeric,amount->>'unit',amount->>'baseUnit',(amount->>'unitQuantity')::numeric);
  end loop;
  end if;
  return iid;
end;
$function$;



alter table public.recipe_photos add column if not exists thumbnail_storage_path text;
alter table public.recipe_photos drop constraint if exists recipe_photos_thumbnail_path;
alter table public.recipe_photos add constraint recipe_photos_thumbnail_path
  check(thumbnail_storage_path is null or thumbnail_storage_path=storage_path||'.thumb.webp');
create unique index if not exists recipe_photos_thumbnail_path_unique on public.recipe_photos(thumbnail_storage_path) where thumbnail_storage_path is not null;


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
    'thumbnail_storage_path',thumbnail_storage_path,'position', position, 'alt_text', alt_text) order by position), '[]'::jsonb)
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
    if photo->>'thumbnail_storage_path' is not null and photo->>'thumbnail_storage_path' <> (photo->>'storage_path')||'.thumb.webp' then
      raise exception 'La miniatura no corresponde a la foto.' using errcode='22023';
    end if;
    if exists(select 1 from public.recipe_photo_cleanup where storage_path=photo->>'thumbnail_storage_path') then
      raise exception 'Una miniatura está pendiente de limpieza.' using errcode='40001';
    end if;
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
  insert into public.recipe_photo_cleanup(storage_path)
    select thumbnail_storage_path from public.recipe_photos old where recipe_id=p_recipe_id and thumbnail_storage_path is not null
      and not exists(select 1 from jsonb_array_elements(p_photos) n where n->>'thumbnail_storage_path'=old.thumbnail_storage_path)
    on conflict do nothing;
  delete from public.recipe_photos where recipe_id = p_recipe_id;
  insert into public.recipe_photos(id, recipe_id, storage_path, thumbnail_storage_path, position, alt_text)
    select coalesce((item->>'id')::uuid, gen_random_uuid()), p_recipe_id,
      item->>'storage_path',item->>'thumbnail_storage_path', (item->>'position')::integer, item->>'alt_text'
    from jsonb_array_elements(p_photos) item;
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
  insert into public.recipe_photo_cleanup(storage_path)
    select thumbnail_storage_path from public.recipe_photos where recipe_id=p_id and thumbnail_storage_path is not null on conflict do nothing;
  delete from public.recipes where id = p_id;
  return p_id;
end;
$function$;



drop policy if exists recipe_photos_read on storage.objects;
create policy recipe_photos_read on storage.objects for select to anon,authenticated
using(bucket_id='recipe-photos' and ((select public.is_recipe_editor()) or exists(
  select 1 from public.recipe_photos p join public.recipes r on r.id=p.recipe_id
  where (p.storage_path=storage.objects.name or p.thumbnail_storage_path=storage.objects.name) and r.status='published')));


notify pgrst,'reload schema';
commit;
