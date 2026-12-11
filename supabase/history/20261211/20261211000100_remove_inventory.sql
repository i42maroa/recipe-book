begin;

-- Preserve planned recipes and their order while removing all stored lot metadata.
lock table public.scheduled_meals in access exclusive mode;
update public.scheduled_meals m
set recipes = (select jsonb_agg(recipe - 'inventory' order by position)
  from jsonb_array_elements(m.recipes) with ordinality entries(recipe, position))
where exists (select 1 from jsonb_array_elements(m.recipes) recipe where recipe ? 'inventory');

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
      or (item ? 'ingredientChoices' and not public.valid_recipe_choices(item->'ingredientChoices')) then return false; end if;
    if exists (select 1 from jsonb_object_keys(item) key where key not in ('recipeId','mode','ingredientChoices')) then return false; end if;
  end loop;
  return not exists(select 1 from jsonb_array_elements(p_recipes) e group by lower(e->>'recipeId') having count(*)>1);
exception when others then return false;
end;
$$;

create or replace function public.save_scheduled_day(p_date date,p_meals jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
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
$$;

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
  where m.owner_id=auth.uid() and m.meal_date between p_from and p_to;
end;
$$;

create or replace function public.save_mcp_scheduled_day(p_date date, p_meals jsonb, p_expected_version text) returns void
language plpgsql security invoker set search_path = '' as $$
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
$$;

-- Remove every current and archived inventory entry point before its storage.
drop function if exists public.complete_shopping_purchase(uuid,bigint,jsonb,uuid,date);
drop function if exists public.get_inventory_planning_links(date);
drop function if exists public.inventory_recipe_ids(uuid[]);
drop function if exists public.apply_inventory_changes(jsonb);
drop function if exists public.get_inventory();
drop function if exists public.search_recipes_with_all_ingredients(uuid[],text);
drop function if exists public.apply_freezer_changes(jsonb);
drop function if exists public.get_freezer_inventory();
drop function if exists public.save_freezer_inventory(jsonb,bigint);

drop table if exists public.shopping_purchases;
drop table if exists public.inventory_entries;
drop table if exists public.inventory_places;
drop table if exists public.freezer_entries;
drop table if exists public.freezers;
drop table if exists public.freezer_inventories;

drop function if exists public.valid_inventory_entry(jsonb);
drop function if exists public.valid_freezer_entry(jsonb);
drop function if exists public.valid_freezer_inventory(jsonb);
drop function if exists public.valid_scheduled_inventory_source(jsonb);

revoke all on function public.valid_scheduled_recipes(jsonb), public.save_scheduled_day(date,jsonb),
  public.shopping_plan_amounts(date,date), public.save_mcp_scheduled_day(date,jsonb,text) from public,anon,authenticated;
grant execute on function public.valid_scheduled_recipes(jsonb), public.save_scheduled_day(date,jsonb),
  public.shopping_plan_amounts(date,date), public.save_mcp_scheduled_day(date,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
commit;
