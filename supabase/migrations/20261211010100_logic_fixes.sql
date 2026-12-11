begin;

-- Validate the final state of an atomic recipe save, after its steps and ingredients.
create or replace function public.guard_recipe_publication() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.pending := new.status<>'published';
  return new;
end $$;

create or replace function private.validate_recipe_publication() returns trigger
language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function private.validate_recipe_publication() from public,anon,authenticated;
drop trigger if exists recipe_publication_validation on public.recipes;
create constraint trigger recipe_publication_validation after insert or update on public.recipes
  deferrable initially deferred for each row execute function private.validate_recipe_publication();

-- Serialize the user's saves without deleting any older duplicate annotations.
create or replace function public.save_recipe_comment(p_recipe_id uuid,p_body text,p_id uuid default null) returns uuid
language plpgsql security invoker set search_path='' as $$
declare owner uuid:=auth.uid(); saved uuid; text_body text:=btrim(p_body);
begin
  if owner is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  if p_recipe_id is null then raise exception 'Indica la receta.' using errcode='22023'; end if;
  if text_body is null or char_length(text_body) not between 1 and 4000 then
    raise exception 'Escribe una aportación de hasta 4000 caracteres.' using errcode='22023'; end if;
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
end $$;
revoke all on function public.save_recipe_comment(uuid,text,uuid) from public,anon;
grant execute on function public.save_recipe_comment(uuid,text,uuid) to authenticated;

create or replace function public.set_recipe_preferences(p_recipe_id uuid,p_changes jsonb) returns void
language plpgsql security invoker set search_path='' as $$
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
end $$;

-- Check the role under the same lock used for granting/revoking it.
create or replace function public.admin_set_role(p_id uuid,p_admin boolean) returns void
language plpgsql security definer set search_path='' as $$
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
end $$;

notify pgrst,'reload schema';
commit;
