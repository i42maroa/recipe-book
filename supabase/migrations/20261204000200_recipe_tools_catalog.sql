begin;

alter table public.recipes drop constraint recipe_tools_valid;

create or replace function public.valid_recipe_tools(p_tools text[]) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if p_tools is null or coalesce(array_ndims(p_tools),1)<>1 then return false; end if;
  return cardinality(p_tools)<=4
    and not exists(select 1 from unnest(p_tools) tool where tool is null or tool not in
      ('Horno','Batidora','Sartén','Olla'))
    and cardinality(p_tools)=(select count(distinct tool) from unnest(p_tools) tool);
end;
$$;

-- Preserve generic equivalents and remove equipment outside the new catalog.
update public.recipes r set tools = array(
  select tool from (
    select case value
      when 'Batidora de varillas' then 'Batidora'
      when 'Olla a presión' then 'Olla'
      else value end as tool, position
    from unnest(r.tools) with ordinality as previous(value,position)
  ) normalized
  where tool in ('Horno','Batidora','Sartén','Olla')
  group by tool order by min(position)
)
where not public.valid_recipe_tools(r.tools);

alter table public.recipes add constraint recipe_tools_valid check (public.valid_recipe_tools(tools));

notify pgrst, 'reload schema';
commit;
