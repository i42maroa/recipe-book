begin;

alter table public.ingredients add column if not exists annotations text;

-- Keep the measured six-argument RPC for older clients and MCP edits. Those
-- calls preserve annotations; only an explicit seventh argument replaces them.
create or replace function public.save_ingredient(
  p_id uuid, p_name text, p_category text, p_components jsonb,
  p_base_unit text, p_unit_quantity numeric, p_annotations text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare iid uuid;
begin
  iid := public.save_ingredient(p_id,p_name,p_category,p_components,p_base_unit,p_unit_quantity);
  update public.ingredients set annotations=nullif(trim(p_annotations),'') where id=iid;
  return iid;
end;
$$;

revoke all on function public.save_ingredient(uuid,text,text,jsonb,text,numeric,text) from public,anon,authenticated;
grant execute on function public.save_ingredient(uuid,text,text,jsonb,text,numeric,text) to authenticated;

notify pgrst, 'reload schema';
commit;
