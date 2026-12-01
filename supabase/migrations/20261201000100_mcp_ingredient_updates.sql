begin;

-- Merge partial catalogue edits under the row lock also acquired by the web's save_ingredient.
create function public.update_mcp_ingredient(p_id uuid, p_changes jsonb, p_expected_version timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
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
$$;
revoke all on function public.update_mcp_ingredient(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.update_mcp_ingredient(uuid,jsonb,timestamptz) to authenticated;

notify pgrst, 'reload schema';
commit;
