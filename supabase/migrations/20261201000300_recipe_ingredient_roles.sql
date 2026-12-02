begin;

-- The default backfills every existing recipe/ingredient link as main.
-- Importance belongs to a recipe, not to the shared ingredient catalogue.
alter table public.recipe_ingredients add column if not exists role text not null default 'main'
  check (role in ('main','secondary','optional'));

create or replace function public.save_recipe(p_id uuid,p_recipe jsonb) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  rid uuid := coalesce(p_id,gen_random_uuid());
  item jsonb; amount jsonb; previous jsonb; cuisine text; entry record;
  amounts jsonb := '{}'; roles jsonb := '{}'; role_changes jsonb;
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

notify pgrst, 'reload schema';
commit;
