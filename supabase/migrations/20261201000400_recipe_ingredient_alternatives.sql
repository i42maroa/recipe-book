begin;
create table public.recipe_ingredient_alternatives (
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  ingredient_id uuid not null,
  alternative_ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  position integer not null check (position between 0 and 9),
  amount_kind text not null check (amount_kind in ('none','specific','spoon','glass')),
  amount_value numeric check (amount_value is null or (amount_value>0 and amount_value::double precision<'Infinity'::double precision)),
  amount_unit text check (amount_unit in ('g','ml','pieza')),
  amount_base_unit text check (amount_base_unit in ('g','ml')),
  amount_unit_quantity numeric check (amount_unit_quantity is null or (amount_unit_quantity>0 and amount_unit_quantity::double precision<'Infinity'::double precision)),
  primary key(recipe_id,ingredient_id,alternative_ingredient_id),
  foreign key(recipe_id,ingredient_id) references public.recipe_ingredients(recipe_id,ingredient_id) on delete cascade,
  check (ingredient_id <> alternative_ingredient_id),
  check ((amount_kind in ('none','glass') and amount_value is null and amount_unit is null)
    or (amount_kind='spoon' and amount_unit is null)
    or (amount_kind='specific' and amount_value is not null and amount_unit is not null)),
  check ((amount_base_unit is null and amount_unit_quantity is null)
    or (amount_kind='specific' and amount_unit='pieza' and amount_base_unit is not null and amount_unit_quantity is not null)),
  unique(recipe_id,ingredient_id,position)
);
create index recipe_alternatives_by_ingredient on public.recipe_ingredient_alternatives(alternative_ingredient_id,recipe_id);
alter table public.recipe_ingredient_alternatives enable row level security;
create policy public_read on public.recipe_ingredient_alternatives for select to anon,authenticated using (true);
create policy editor_write on public.recipe_ingredient_alternatives for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor());
grant select on public.recipe_ingredient_alternatives to anon,authenticated;
grant insert,update,delete on public.recipe_ingredient_alternatives to authenticated;

create or replace function public.save_recipe(p_id uuid,p_recipe jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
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
$$;

revoke all on function public.save_recipe(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_recipe(uuid,jsonb) to authenticated;


create function public.valid_recipe_choices(choices jsonb) returns boolean language plpgsql immutable set search_path='' as $$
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
$$;
create function public.check_recipe_choices(recipe_id uuid, choices jsonb, previous_choices jsonb default null) returns void
language plpgsql security invoker set search_path='' as $$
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
$$;
create or replace function public.valid_scheduled_recipes(p_recipes jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare item jsonb;
begin
  if jsonb_typeof(p_recipes) is distinct from 'array' or jsonb_array_length(p_recipes)>5 then return false; end if;
  for item in select value from jsonb_array_elements(p_recipes) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'recipeId') is distinct from 'string'
      or (item->>'recipeId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'mode') is distinct from 'string'
      or (item->>'mode') not in ('scale','leftovers')
      or (item ? 'inventory' and not public.valid_scheduled_inventory_source(item->'inventory'))
      or (item ? 'ingredientChoices' and (item ? 'inventory' or not public.valid_recipe_choices(item->'ingredientChoices'))) then return false; end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_recipes) e group by lower(e->>'recipeId') having count(*)>1);
exception when others then return false;
end;
$$;

create or replace function public.save_scheduled_day(p_date date,p_meals jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare item jsonb; recipe jsonb; source jsonb; previous_choices jsonb;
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
      source:=recipe->'inventory';
      if source is not null and not exists (
        select 1 from public.inventory_entries stock where stock.owner_id=auth.uid()
          and stock.place_id=(source->>'placeId')::uuid and stock.id=(source->>'itemId')::uuid
          and lower(stock.entry->>'recipeId')=lower(recipe->>'recipeId')
      ) and not exists (
        -- Keep historical sources unchanged after an owned lot is withdrawn.
        select 1 from public.scheduled_meals saved cross join lateral jsonb_array_elements(saved.recipes) old
        where saved.owner_id=auth.uid() and saved.meal_date=p_date and saved.slot=item->>'slot'
          and lower(old->>'recipeId')=lower(recipe->>'recipeId') and old->'inventory'=source
      ) then raise exception 'La receta preparada ya no está disponible en ese lugar. Actualiza el inventario.' using errcode='22023'; end if;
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
$$;


create function public.add_scheduled_recipe(p_date date,p_slot text,p_servings integer,p_recipe_id uuid,p_mode text,p_ingredient_choices jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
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
$$;
revoke all on function public.add_scheduled_recipe(date,text,integer,uuid,text,jsonb),public.check_recipe_choices(uuid,jsonb,jsonb),public.valid_recipe_choices(jsonb) from public,anon,authenticated;
grant execute on function public.add_scheduled_recipe(date,text,integer,uuid,text,jsonb),public.check_recipe_choices(uuid,jsonb,jsonb),public.valid_recipe_choices(jsonb) to authenticated;
create or replace function public.shopping_plan_amounts(p_from date,p_to date)
returns table(source text,id uuid,name text,category text,base_unit text,unit_quantity numeric,amount jsonb,factor numeric,missing_servings boolean)
language plpgsql stable security invoker set search_path = '' as $$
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
  where m.owner_id=auth.uid() and m.meal_date between p_from and p_to and not (entry ? 'inventory');
end;
$$;

create or replace function public.search_recipes_by_ingredients(p_ingredient_ids uuid[], p_sort text default 'recent')
returns setof public.recipes
language sql stable security invoker set search_path = '' as $$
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
$$;

revoke all on function public.search_recipes_by_ingredients(uuid[], text) from public, anon, authenticated;
grant execute on function public.search_recipes_by_ingredients(uuid[], text) to anon, authenticated;

create or replace function public.search_recipes_with_all_ingredients(p_ingredient_ids uuid[], p_sort text default 'recent')
returns setof public.recipes
language sql stable security invoker set search_path = '' as $$
  select r.* from public.recipes r
  where cardinality(p_ingredient_ids)>0
    and not exists (
      select 1 from unnest(p_ingredient_ids) ingredient(id)
      where ingredient.id is null or not exists (
        select 1 from public.recipe_ingredients ri left join public.recipe_ingredient_alternatives a on a.recipe_id=ri.recipe_id and a.ingredient_id=ri.ingredient_id where ri.recipe_id=r.id and (ri.ingredient_id=ingredient.id or a.alternative_ingredient_id=ingredient.id)
      )
    )
  order by case when p_sort='name' then r.name end asc,
    case when p_sort='rating' then r.rating end desc nulls last,
    case when p_sort='time' then r.minutes end asc nulls last,
    case when p_sort not in ('name','rating','time') then r.created_at end desc,
    r.id;
$$;

revoke all on function public.search_recipes_with_all_ingredients(uuid[],text) from public,anon,authenticated;
grant execute on function public.search_recipes_with_all_ingredients(uuid[],text) to anon,authenticated;

notify pgrst, 'reload schema';
commit;
