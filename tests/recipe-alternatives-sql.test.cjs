const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const owner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const rid = '33333333-3333-4333-8333-333333333333', milk = 'aaaaaaaa-1111-4111-8111-111111111111';
const oat = 'bbbbbbbb-1111-4111-8111-111111111111', yogurt = 'cccccccc-1111-4111-8111-111111111111', rice = 'dddddddd-1111-4111-8111-111111111111';
const date = '2026-12-01';
const amount = (value, unit) => ({ kind: 'specific', value, unit });
const base = { name: 'Arroz con leche', pending: false, servings: 4, ingredientIds: [milk, rice],
  ingredientRoles: { [milk]: 'secondary', [rice]: 'main' }, ingredientAmounts: { [milk]: amount(200, 'ml'), [rice]: amount(100, 'g') }, steps: ['Cocer'], cuisineTypes: [] };
const alternatives = { [milk]: [{ ingredientId: oat, amount: amount(200, 'ml') }, { ingredientId: yogurt, amount: amount(150, 'g') }] };

test('recipe alternatives persist independently and planning uses only the chosen option for shopping', async t => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated;
      create function public.is_recipe_editor() returns boolean language sql stable as $$ select coalesce(current_setting('test.editor',true),'false')='true' $$;
      insert into auth.users values('${owner}'),('${other}');
      create table public.meal_plans(id uuid,owner_id uuid,start_date date,end_date date,kind text,servings integer,entries jsonb,updated_at timestamptz);`);
    const migrations = ['20261015000100_initial_schema', '20261019000100_recipe_query_optimization', '20261020000100_daily_meals',
      '20261020000200_recipe_ingredient_search', '20261020000400_shopping_lists', '20261021000100_ingredient_categories',
      '20261026000100_freezer_inventories', '20261026000200_freezer_entries', '20261026000300_add_scheduled_recipe',
      '20261027000100_inventory_places', '20261027000200_ingredient_measures', '20261027000300_inventory_empty_amounts',
      '20261027000400_inventory_planning', '20261027000500_inventory_ingredient_search', '20261027000600_shopping_quantities_purchase',
      '20261124000100_mcp_recipe_updates', '20261201000300_recipe_ingredient_roles', '20261201000400_recipe_ingredient_alternatives'];
    for (const migration of migrations) await db.exec(fs.readFileSync(`supabase/migrations/${migration}.sql`, 'utf8').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(`do $$ declare tab text; begin foreach tab in array array['recipes','ingredients','recipe_ingredients','ingredient_components','recipe_steps','cuisine_types','recipe_cuisine_types'] loop
      execute format('drop policy anon_all on public.%I',tab);
      execute format('grant select on public.%I to anon,authenticated',tab);
      execute format('grant insert,update,delete on public.%I to authenticated',tab);
      execute format('create policy public_read on public.%I for select to anon,authenticated using (true)',tab);
      execute format('create policy editor_write on public.%I for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor())',tab);
    end loop; end $$;
    insert into public.ingredients(id,name,category,base_unit) values
      ('${milk}','Leche','Liquidos','ml'),('${oat}','Bebida de avena','Liquidos','ml'),('${yogurt}','Yogur','Lacteo','g'),('${rice}','Arroz','Cereal','g');
    set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
    const save = (recipe = { ...base, ingredientAlternatives: alternatives }) => db.query('select * from public.save_recipe_optimized($1,$2)', [rid, JSON.stringify(recipe)]);
    const readAlternatives = async () => (await db.query('select ingredient_id,alternative_ingredient_id,position,amount_kind,amount_value,amount_unit from public.recipe_ingredient_alternatives where recipe_id=$1 order by position', [rid])).rows;
    const choices = { [milk]: { ingredientId: oat, amount: amount(200, 'ml') } };
    const add = (slot, selected = choices) => db.query('select public.add_scheduled_recipe($1,$2,$3,$4,$5,$6) as result', [date, slot, 2, rid, 'scale', JSON.stringify(selected)]);
    const planning = async () => (await db.query('select slot,servings,recipes from public.scheduled_meals where owner_id=auth.uid() order by slot')).rows;
    const shopping = async () => (await db.query('select source,id,amount,factor from public.shopping_plan_amounts($1,$1) order by source', [date])).rows;
    await save();
    await db.exec('reset role');
    await db.exec(fs.readFileSync('supabase/migrations/20261204000100_recipe_tools.sql', 'utf8'));
    await db.exec('set role authenticated');
    const tools = async () => (await db.query('select tools from public.recipes where id=$1', [rid])).rows[0].tools;
    await t.test('existing recipes have no tools and atomic saves persist or clear multiple tools', async () => {
      assert.deepEqual(await tools(), []);
      const saved = await save({ ...base, tools: ['Horno', 'Batidora'] });
      assert.equal(saved.rows[0].stats_changed, false);
      assert.deepEqual(await tools(), ['Horno', 'Batidora']);
      assert.equal((await readAlternatives()).length, 2);
      await save(base); assert.deepEqual(await tools(), ['Horno', 'Batidora']);
      const version = (await db.query('select updated_at::text as version from public.recipes where id=$1', [rid])).rows[0].version;
      await db.query('select public.update_mcp_recipe($1,$2,$3)', [rid, JSON.stringify({ annotations: 'Keep tools' }), version]);
      assert.deepEqual(await tools(), ['Horno', 'Batidora']);
      await save({ ...base, tools: [] }); assert.deepEqual(await tools(), []);
      await save({ ...base, tools: ['Olla a presión'] }); assert.deepEqual(await tools(), ['Olla a presión']);
    });
    await db.exec('reset role');
    await db.exec(fs.readFileSync('supabase/migrations/20261204000200_recipe_tools_catalog.sql', 'utf8'));
    await db.exec('set role authenticated');
    await t.test('the reduced tools catalog migrates existing pots and accepts exactly the four requested tools', async () => {
      assert.deepEqual(await tools(), ['Olla']);
      await save({ ...base, tools: ['Horno', 'Batidora', 'Sartén', 'Olla'] });
      assert.deepEqual(await tools(), ['Horno', 'Batidora', 'Sartén', 'Olla']);
      for (const removed of ['Microondas', 'Olla a presión', 'Robot de cocina']) {
        await assert.rejects(save({ ...base, tools: [removed] }), error => error.code === '22023');
      }
      await save({ ...base, tools: ['Olla'] });
    });
    await t.test('invalid tools roll back saves and the column rejects invalid direct writes', async () => {
      for (const invalid of [null, 'Horno', [null], [2], ['Desconocida'], ['Horno', 'Horno']]) {
        await assert.rejects(save({ ...base, name: 'Must not save', tools: invalid }), error => error.code === '22023');
        assert.deepEqual(await tools(), ['Olla']);
        assert.equal((await db.query('select name from public.recipes where id=$1', [rid])).rows[0].name, base.name);
      }
      await assert.rejects(db.query('update public.recipes set tools=$1 where id=$2', [['Unknown'], rid]), error => error.code === '23514');
      await db.exec('set test.editor=\'false\'');
      await assert.rejects(save({ ...base, tools: ['Horno'] }), error => error.code === '42501');
      await db.exec('set test.editor=\'true\'');
      assert.deepEqual(await tools(), ['Olla']);
    });
    await t.test('alternative quantities and order persist without changing the original or its importance', async () => {
      assert.deepEqual((await readAlternatives()).map(row => [row.alternative_ingredient_id, Number(row.amount_value), row.amount_unit]), [[oat, 200, 'ml'], [yogurt, 150, 'g']]);
      assert.equal((await db.query('select role from public.recipe_ingredients where recipe_id=$1 and ingredient_id=$2', [rid, milk])).rows[0].role, 'secondary');
      await save(base); assert.equal((await readAlternatives()).length, 2);
      const version = (await db.query('select updated_at::text as version from public.recipes where id=$1', [rid])).rows[0].version;
      await db.query('select public.update_mcp_recipe($1,$2,$3)', [rid, JSON.stringify({ annotations: 'MCP' }), version]);
      assert.equal((await readAlternatives()).length, 2);
    });
    await t.test('alternative ingredients participate in recipe searching', async () => {
      assert.equal((await db.query('select id from public.search_recipes_by_ingredients($1)', [[oat]])).rows[0].id, rid);
      assert.equal((await db.query('select id from public.search_recipes_with_all_ingredients($1)', [[yogurt, rice]])).rows[0].id, rid);
    });
    await t.test('a planned choice has its own quantity and replaces the original in shopping', async () => {
      const result = (await add('lunch')).rows[0].result;
      assert.deepEqual(result.meal.recipes[0].ingredientChoices, choices);
      const rows = await shopping();
      assert.ok(!rows.some(row => row.id === milk));
      assert.deepEqual(rows.find(row => row.id === oat).amount, amount(200, 'ml'));
      assert.equal(Number(rows.find(row => row.id === oat).factor), 0.5);
      assert.equal((await add('lunch', {})).rows[0].result.added, false);
      assert.deepEqual((await planning())[0].recipes[0].ingredientChoices, choices);
      await add('dinner', {});
      assert.ok((await shopping()).some(row => row.id === milk));
    });
    await t.test('unknown alternatives or forged amounts roll back a new meal', async () => {
      const before = await planning();
      for (const selected of [{ [milk]: { ingredientId: rice, amount: amount(100, 'g') } }, { [milk]: { ingredientId: oat, amount: amount(999, 'ml') } }, { [milk]: { ingredientId: milk, amount: null } }]) {
        await assert.rejects(add('breakfast', selected), error => error.code === '22023');
        assert.deepEqual(await planning(), before);
      }
    });
    await t.test('saved selections retain their quantities after a recipe edit removes an alternative', async () => {
      await save({ ...base, ingredientAlternatives: {} });
      assert.equal((await readAlternatives()).length, 0);
      const meals = await planning();
      await db.query('select public.save_scheduled_day($1,$2)', [date, JSON.stringify(meals)]);
      assert.deepEqual((await shopping()).find(row => row.id === oat).amount, amount(200, 'ml'));
      await assert.rejects(add('breakfast'), error => error.code === '22023');
      await save();
    });
    await t.test('invalid alternatives never partially replace recipe ingredients or other alternatives', async () => {
      const before = await readAlternatives();
      for (const invalid of [{ [milk]: [{ ingredientId: milk, amount: null }] }, { [milk]: [alternatives[milk][0], alternatives[milk][0]] },
        { [milk]: [{ ingredientId: oat, amount: amount(1, 'g') }] }, { [yogurt]: alternatives[milk] }, null]) {
        await assert.rejects(save({ ...base, ingredientAlternatives: invalid }), error => error.code === '22023');
        assert.deepEqual(await readAlternatives(), before);
      }
    });
    await t.test('planned choices remain private and anonymous readers cannot edit alternatives', async () => {
      await db.exec(`set request.jwt.claim.sub='${other}'`);
      assert.equal((await shopping()).length, 0);
      await db.exec('reset role; set role anon');
      assert.equal((await readAlternatives()).length, 2);
      await assert.rejects(save(), error => error.code === '42501');
    });
  } finally { await db.close(); }
});
