begin;

alter table public.recipe_steps add column if not exists title text not null default '';
alter table public.recipe_steps add column if not exists minutes integer;
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.recipe_steps'::regclass and conname='recipe_steps_minutes_positive') then
    alter table public.recipe_steps add constraint recipe_steps_minutes_positive check(minutes is null or minutes > 0);
  end if;
end $$;

-- Keep the existing string-array API available to older clients. The editor
-- supplies matching metadata in stepDetails; both writes commit atomically.
create or replace function public.save_recipe_with_steps(p_id uuid,p_recipe jsonb)
returns table(id uuid,stats_changed boolean,version timestamptz)
language plpgsql security definer set search_path='' as $$
declare saved record; details jsonb; item jsonb;
begin
  if not public.is_recipe_editor() then raise exception 'Solo administradores.' using errcode='42501'; end if;
  details := p_recipe->'stepDetails';
  if jsonb_typeof(details) is distinct from 'array' or jsonb_typeof(p_recipe->'steps') is distinct from 'array' then
    raise exception 'Pasos no válidos.' using errcode='22023';
  end if;
  if jsonb_array_length(details) <> jsonb_array_length(p_recipe->'steps') then
    raise exception 'Cada paso debe tener sus propios datos.' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(details) loop
    if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'title') is distinct from 'string' then
      raise exception 'Título de paso no válido.' using errcode='22023';
    end if;
    if item->'minutes' is not null and item->'minutes' <> 'null'::jsonb then
      if jsonb_typeof(item->'minutes') <> 'number' or (item->>'minutes') !~ '^[0-9]+$' then
        raise exception 'Los minutos deben ser un entero positivo.' using errcode='22023';
      end if;
      if (item->>'minutes')::numeric < 1 or (item->>'minutes')::numeric > 2147483647 then
        raise exception 'Minutos fuera de rango.' using errcode='22023';
      end if;
    end if;
  end loop;
  select * into saved from public.save_recipe_optimized(p_id,p_recipe-'stepDetails');
  update public.recipe_steps s set title=btrim(d.value->>'title'),minutes=(d.value->>'minutes')::integer
    from jsonb_array_elements(details) with ordinality d(value,position)
    where s.recipe_id=saved.id and s.position=d.position
      and (s.title,s.minutes) is distinct from (btrim(d.value->>'title'),(d.value->>'minutes')::integer);
  return query select saved.id,saved.stats_changed,r.updated_at from public.recipes r where r.id=saved.id;
end $$;
revoke all on function public.save_recipe_with_steps(uuid,jsonb) from public,anon;
grant execute on function public.save_recipe_with_steps(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
