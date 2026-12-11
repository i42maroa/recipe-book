begin;

create function public.valid_recipe_tools(p_tools text[]) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if p_tools is null or coalesce(array_ndims(p_tools),1)<>1 then return false; end if;
  return cardinality(p_tools)<=12
    and not exists(select 1 from unnest(p_tools) tool where tool is null or tool not in
      ('Horno','Batidora','Batidora de varillas','Robot de cocina','Procesador de alimentos','Freidora de aire',
       'Microondas','Olla a presión','Vaporera','Parrilla','Mandolina','Manga pastelera'))
    and cardinality(p_tools)=(select count(distinct tool) from unnest(p_tools) tool);
end;
$$;

-- Existing recipes start without invented equipment requirements.
alter table public.recipes add column tools text[] not null default '{}';
alter table public.recipes add constraint recipe_tools_valid check (public.valid_recipe_tools(tools));

-- Keep tools in the existing atomic save. Older clients and MCP edits omit
-- the field, so the existing requirements are preserved on those updates.
create or replace function public.save_recipe_optimized(p_id uuid,p_recipe jsonb)
returns table(id uuid,stats_changed boolean)
language plpgsql security invoker set search_path = '' as $$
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
$$;

revoke all on function public.valid_recipe_tools(text[]) from public,anon,authenticated;
grant execute on function public.valid_recipe_tools(text[]) to anon,authenticated;
revoke all on function public.save_recipe_optimized(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_recipe_optimized(uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
