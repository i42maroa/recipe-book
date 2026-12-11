begin;

-- Preserve the longer notes supported by the former recipe editor.
alter table public.recipe_comments drop constraint if exists recipe_comments_body_check;
alter table public.recipe_comments add constraint recipe_comments_body_check
  check(char_length(btrim(body)) between 1 and 20000);

create table if not exists private.legacy_recipe_annotations (
  recipe_id uuid primary key references public.recipes(id) on delete cascade,
  comment_id uuid references public.recipe_comments(id) on delete set null
);
revoke all on private.legacy_recipe_annotations from public,anon,authenticated;

-- Imported notes on drafts stay visible to administrators, alongside the recipe.
drop policy if exists read_contributions on public.recipe_comments;
create policy read_contributions on public.recipe_comments for select to anon,authenticated
  using(exists(select 1 from public.recipes r where r.id=recipe_id and (r.status='published' or public.is_recipe_editor())));
drop policy if exists add_contribution on public.recipe_comments;
create policy add_contribution on public.recipe_comments for insert to authenticated
  with check(owner_id=auth.uid() and exists(select 1 from public.recipes r where r.id=recipe_id and (r.status='published' or public.is_recipe_editor())));

create or replace function public.save_recipe_comment(p_recipe_id uuid,p_body text,p_id uuid default null) returns uuid
language plpgsql security invoker set search_path='' as $$
declare owner uuid:=auth.uid(); saved uuid; text_body text:=btrim(p_body);
begin
  if owner is null then raise exception 'Inicia sesión.' using errcode='42501'; end if;
  if p_recipe_id is null then raise exception 'Indica la receta.' using errcode='22023'; end if;
  if text_body is null or char_length(text_body) not between 1 and 20000 then
    raise exception 'Escribe una aportación de hasta 20000 caracteres.' using errcode='22023'; end if;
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

-- One-time attribution requested by the owner. Never guess a different author.
-- The original column remains an archive for older clients; it is no longer rendered.
do $$
declare author uuid; recipe record; imported uuid;
begin
  if not exists(select 1 from public.recipes r where nullif(btrim(r.annotations),'') is not null
    and not exists(select 1 from private.legacy_recipe_annotations m where m.recipe_id=r.id)) then return; end if;
  select id into author from public.profiles where username='marinerito';
  if author is null then raise exception 'No existe el perfil @marinerito. No se han migrado anotaciones.' using errcode='22023'; end if;
  for recipe in select r.id,r.annotations,r.created_at from public.recipes r where nullif(btrim(r.annotations),'') is not null
    and not exists(select 1 from private.legacy_recipe_annotations m where m.recipe_id=r.id) order by r.id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(author::text||':'||recipe.id::text,0));
    if exists(select 1 from private.legacy_recipe_annotations m where m.recipe_id=recipe.id) then continue; end if;
    select id into imported from public.recipe_comments where owner_id=author and recipe_id=recipe.id and body=recipe.annotations
      order by created_at desc,id limit 1;
    if imported is null then
      insert into public.recipe_comments(owner_id,recipe_id,body,created_at)
        values(author,recipe.id,recipe.annotations,recipe.created_at) returning id into imported;
    end if;
    insert into private.legacy_recipe_annotations(recipe_id,comment_id) values(recipe.id,imported);
  end loop;
end $$;

notify pgrst,'reload schema';
commit;
