const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const read = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const rid = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const tomato = 'aaaaaaaa-1111-4111-8111-111111111111';
const spice = 'bbbbbbbb-1111-4111-8111-111111111111';
const sauce = 'cccccccc-1111-4111-8111-111111111111';
const extra = 'dddddddd-1111-4111-8111-111111111111';
const base = { name: 'Receta', pending: false, servings: 2, rating: 8, ingredientIds: [tomato, spice, sauce],
  ingredientAmounts: { [tomato]: { kind: 'specific', value: 1, unit: 'pieza' }, [spice]: { kind: 'spoon', value: 0.5 } },
  steps: ['Cocinar', 'Servir'], cuisineTypes: ['Española'], annotations: 'Notas' };

test('recipe importance migration backfills principals and preserves roles, measures, atomicity and permissions', async t => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated;
      create function public.is_recipe_editor() returns boolean language sql stable as $$ select coalesce(current_setting('test.editor',true),'false')='true' $$;`);
    await db.exec(read('20261015000100_initial_schema').replace('create extension if not exists pgcrypto;', ''));
    const measures = read('20261027000200_ingredient_measures');
    await db.exec(measures.slice(0, measures.indexOf('create function public.save_ingredient')));
    const start = measures.indexOf('create or replace function public.save_recipe(');
    await db.exec(measures.slice(start, measures.indexOf('$$;', start) + 3));
    await db.exec('commit');
    await db.exec(read('20261019000100_recipe_query_optimization'));
    await db.exec(read('20261124000100_mcp_recipe_updates'));
    await db.exec(`do $$ declare tab text; begin foreach tab in array array['recipes','ingredients','recipe_ingredients','ingredient_components','recipe_steps','cuisine_types','recipe_cuisine_types'] loop
      execute format('drop policy anon_all on public.%I',tab);
      execute format('grant select on public.%I to anon,authenticated',tab);
      execute format('grant insert,update,delete on public.%I to authenticated',tab);
      execute format('create policy public_read on public.%I for select to anon,authenticated using (true)',tab);
      execute format('create policy editor_write on public.%I for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor())',tab);
    end loop; end $$;
    insert into public.ingredients(id,name,category,base_unit,unit_quantity) values
      ('${tomato}','Tomate','Verdura','g',150),('${spice}','Sal','Especia','g',null),
      ('${sauce}','Salsa','Elaboracion','g',null),('${extra}','Arroz','Cereal','g',null);
    set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
    const save = (recipe, id = rid) => db.query('select * from public.save_recipe_optimized($1,$2)', [id, JSON.stringify(recipe)]);
    const links = async (id = rid) => (await db.query('select ingredient_id,role,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity from public.recipe_ingredients where recipe_id=$1 order by ingredient_id', [id])).rows;
    const snapshot = async () => ({
      recipe: (await db.query('select to_jsonb(r) as row from public.recipes r where id=$1', [rid])).rows,
      links: await links(),
      steps: (await db.query('select position,description from public.recipe_steps where recipe_id=$1 order by position', [rid])).rows,
      cuisines: (await db.query('select cuisine_type_id from public.recipe_cuisine_types where recipe_id=$1', [rid])).rows,
    });
    await save(base); await save({ ...base, name: 'Otra receta' }, other);
    const before = (await db.query('select recipe_id,ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity from public.recipe_ingredients order by recipe_id,ingredient_id')).rows;
    await db.exec('reset role');
    await db.exec(read('20261201000300_recipe_ingredient_roles'));
    await db.exec('set role authenticated');

    await t.test('all existing recipe ingredients become principal without altering amounts or identities', async () => {
      const after = (await db.query('select recipe_id,ingredient_id,role,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity from public.recipe_ingredients order by recipe_id,ingredient_id')).rows;
      assert.equal(after.length, 6);
      assert.ok(after.every(row => row.role === 'main'));
      assert.deepEqual(after.map(({ role, ...row }) => row), before);
    });
    await t.test('importance is independent for each recipe and saves without changing quantities', async () => {
      const amounts = (await links()).map(({ role, ...row }) => row);
      await save({ ...base, ingredientRoles: { [tomato]: 'main', [spice]: 'secondary', [sauce]: 'optional' } });
      assert.deepEqual((await links()).map(row => row.role), ['main', 'secondary', 'optional']);
      assert.deepEqual((await links()).map(({ role, ...row }) => row), amounts);
      assert.ok((await links(other)).every(row => row.role === 'main'));
    });
    await t.test('old saves and MCP partial updates preserve importance', async () => {
      await save({ ...base, name: 'Edición antigua' });
      const version = (await db.query('select updated_at::text as version from public.recipes where id=$1', [rid])).rows[0].version;
      await db.query('select public.update_mcp_recipe($1,$2,$3)', [rid, JSON.stringify({ annotations: 'Editada desde MCP' }), version]);
      assert.deepEqual((await links()).map(row => row.role), ['main', 'secondary', 'optional']);
    });
    await t.test('new ingredients default to principal and removing then readding clears the old importance', async () => {
      await save({ ...base, ingredientIds: [tomato, spice, extra] });
      assert.equal((await links()).find(row => row.ingredient_id === extra).role, 'main');
      await save(base);
      assert.equal((await links()).find(row => row.ingredient_id === sauce).role, 'main');
      await save({ ...base, ingredientRoles: { [tomato.toUpperCase()]: 'optional' } });
      assert.equal((await links()).find(row => row.ingredient_id === tomato).role, 'optional');
    });
    await t.test('invalid roles or unselected IDs and invalid amounts never partially save a recipe', async () => {
      const original = await snapshot();
      for (const ingredientRoles of [null, [], 'main', { [tomato]: 'unknown' }, { [tomato]: null }, { [extra]: 'main' }]) {
        await assert.rejects(save({ ...base, name: 'No guardar', ingredientRoles }), error => error.code === '22023');
        assert.deepEqual(await snapshot(), original);
      }
      await assert.rejects(save({ ...base, name: 'No guardar', ingredientRoles: { [tomato]: 'secondary' },
        ingredientAmounts: { [tomato]: { kind: 'specific', value: 10, unit: 'ml' } } }), error => error.code === '22023');
      assert.deepEqual(await snapshot(), original);
      await assert.rejects(db.query('update public.recipe_ingredients set role=$1 where recipe_id=$2', ['bad', rid]), error => error.code === '23514');
      await assert.rejects(db.query('update public.recipe_ingredients set role=null where recipe_id=$1', [rid]), error => error.code === '23502');
    });
    await t.test('non-editors and anonymous callers cannot change importance', async () => {
      const original = await snapshot();
      await db.exec("set test.editor='false'");
      await assert.rejects(save({ ...base, ingredientRoles: { [tomato]: 'main' } }), error => error.code === '42501');
      assert.deepEqual(await snapshot(), original);
      await db.exec('reset role; set role anon');
      await assert.rejects(save(base), error => error.code === '42501');
    });
  } finally { await db.close(); }
});
