const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const owner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const recipeId = '33333333-3333-4333-8333-333333333333', ingredientId = 'aaaaaaaa-1111-4111-8111-111111111111';
const placeId = 'bbbbbbbb-1111-4111-8111-111111111111', itemId = 'cccccccc-1111-4111-8111-111111111111';
const alternativeId = 'dddddddd-1111-4111-8111-111111111111';
const date = '2026-12-11';
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');
const amount = { kind: 'specific', unit: 'g', value: 100 };

test('removal migrates populated databases without retaining inventory or breaking plans and shopping', async t => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated;
      create function public.is_recipe_editor() returns boolean language sql stable as $$ select coalesce(current_setting('test.editor',true),'false')='true' $$;
      insert into auth.users values('${owner}'),('${other}');
      create table public.meal_plans(id uuid,owner_id uuid,start_date date,end_date date,kind text,servings integer,entries jsonb,updated_at timestamptz);`);
    for (const migration of ['20261015000100_initial_schema', '20261019000100_recipe_query_optimization', '20261020000100_daily_meals',
      '20261020000200_recipe_ingredient_search', '20261020000400_shopping_lists', '20261021000100_ingredient_categories',
      '20261026000100_freezer_inventories', '20261026000200_freezer_entries', '20261026000300_add_scheduled_recipe',
      '20261027000100_inventory_places', '20261027000200_ingredient_measures', '20261027000300_inventory_empty_amounts',
      '20261027000400_inventory_planning', '20261027000500_inventory_ingredient_search', '20261027000600_shopping_quantities_purchase',
      '20261123000100_mcp_daily_planning', '20261124000100_mcp_recipe_updates', '20261201000300_recipe_ingredient_roles',
      '20261201000400_recipe_ingredient_alternatives', '20261204000100_recipe_tools', '20261204000200_recipe_tools_catalog']) await db.exec(read(migration));
    const planned = [{ recipeId, mode: 'scale', inventory: { placeId, itemId, placeName: 'Casa', space: 'freezer' } }];
    const list = [{ id: ingredientId, name: 'Arroz', category: 'Cereal', occurrences: 1, amounts: [amount], unquantified: 0 }];
    const legacy = { id: itemId, ingredientId, category: 'Cereal', name: 'Arroz', amount, enteredOn: date };
    const choices = { [ingredientId]: { ingredientId: alternativeId, amount } };
    await db.exec(`insert into public.ingredients(id,name,category,base_unit) values('${ingredientId}','Arroz','Cereal','g'),('${alternativeId}','Quinoa','Cereal','g');
      insert into public.recipes(id,name,pending,servings) values('${recipeId}','Arroz cocido',false,2);
      insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind,amount_value,amount_unit) values('${recipeId}','${ingredientId}','specific',100,'g');
      insert into public.recipe_ingredient_alternatives(recipe_id,ingredient_id,alternative_ingredient_id,position,amount_kind,amount_value,amount_unit)
        values('${recipeId}','${ingredientId}','${alternativeId}',0,'specific',100,'g');
      insert into public.inventory_places(owner_id,id,name) values('${owner}','${placeId}','Casa');
      insert into public.freezers(owner_id,id,name) values('${owner}','${placeId}','Casa');`);
    await db.query('insert into public.freezer_inventories(owner_id,freezers) values($1,$2)', [owner, JSON.stringify([{ id: placeId, name: 'Casa', items: [legacy] }])]);
    await db.query('insert into public.freezer_entries(owner_id,freezer_id,id,entry) values($1,$2,$3,$4)', [owner, placeId, itemId, JSON.stringify(legacy)]);
    await db.query('insert into public.inventory_entries(owner_id,place_id,id,entry) values($1,$2,$3,$4)', [owner, placeId, itemId,
      JSON.stringify({ ...legacy, space: 'freezer', arrivedOn: date, recipeId: null, servings: null })]);
    for (const user of [owner, other]) {
      await db.query('insert into public.scheduled_meals(owner_id,meal_date,slot,servings,recipes) values($1,$2,$3,2,$4)', [user, date, 'lunch', JSON.stringify(planned)]);
      await db.query('insert into public.shopping_lists(owner_id,items) values($1,$2)', [user, JSON.stringify(list)]);
    }
    await db.query('insert into public.scheduled_meals(owner_id,meal_date,slot,servings,recipes) values($1,$2,$3,2,$4)',
      [owner, date, 'dinner', JSON.stringify([{ recipeId, mode: 'leftovers', ingredientChoices: choices }])]);
    const savedLists = (await db.query('select * from public.shopping_lists order by owner_id')).rows;
    await db.exec(read('20261211000100_remove_inventory'));

    await t.test('all current and archived storage and RPCs are gone', async () => {
      const tables = (await db.query("select tablename from pg_tables where schemaname='public' and (tablename like '%inventor%' or tablename like '%freezer%' or tablename='shopping_purchases')")).rows;
      const functions = (await db.query("select proname from pg_proc join pg_namespace n on n.oid=pronamespace where n.nspname='public' and (proname like '%inventor%' or proname like '%freezer%' or proname in ('complete_shopping_purchase','search_recipes_with_all_ingredients'))")).rows;
      assert.deepEqual(tables, []); assert.deepEqual(functions, []);
      assert.deepEqual((await db.query('select * from public.shopping_lists order by owner_id')).rows, savedLists);
      assert.equal((await db.query('select count(*)::int as n from public.recipes')).rows[0].n, 1);
      const meals = (await db.query('select recipes from public.scheduled_meals order by owner_id,slot')).rows;
      assert.equal(meals.length, 3);
      assert.ok(meals.every(meal => meal.recipes.every(entry => !Object.hasOwn(entry, 'inventory'))));
      assert.deepEqual(meals[0].recipes[0].ingredientChoices, choices);
    });
    await db.exec(`grant select,update on public.recipes to authenticated;
      grant select on public.ingredients,public.recipe_ingredients to authenticated;
      create policy editor_read on public.recipes for all to authenticated using (true) with check (true);
      create policy editor_read on public.ingredients for select to authenticated using (true);
      create policy editor_read on public.recipe_ingredients for select to authenticated using (true);
      set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
    await t.test('shopping includes every planned recipe, keeps alternatives and isolates owners', async () => {
      const rows = (await db.query('select id,amount,factor from public.shopping_plan_amounts($1,$1) order by id', [date])).rows;
      assert.deepEqual(rows.map(row => row.id), [ingredientId, alternativeId]);
      assert.ok(rows.every(row => row.amount.value === 100 && Number(row.factor) === 1));
    });
    await t.test('web and MCP planning still save, check versions, and reject stock metadata', async () => {
      const day = async () => (await db.query('select public.get_mcp_scheduled_day($1) as day', [date])).rows[0].day;
      const before = await day();
      await db.query('select public.save_scheduled_day($1,$2)', [date, JSON.stringify(before.meals)]);
      const invalid = [{ slot: 'lunch', servings: 2, recipes: planned }];
      await assert.rejects(db.query('select public.save_scheduled_day($1,$2)', [date, JSON.stringify(invalid)]), error => error.code === '22023');
      const valid = [{ slot: 'breakfast', servings: 4, recipes: [{ recipeId, mode: 'scale' }] }];
      await db.query('select public.save_mcp_scheduled_day($1,$2,$3)', [date, JSON.stringify(valid), before.version]);
      await assert.rejects(db.query('select public.save_mcp_scheduled_day($1,$2,$3)', [date, '[]', before.version]), error => error.code === 'PT409');
      assert.deepEqual((await day()).meals, valid);
      await db.query('select public.add_scheduled_recipe($1,$2,$3,$4,$5,$6)', [date, 'dinner', 2, recipeId, 'scale', JSON.stringify(choices)]);
      assert.deepEqual((await day()).meals.find(meal => meal.slot === 'dinner').recipes[0].ingredientChoices, choices);
      await db.exec("set test.editor='false'");
      await assert.rejects(day(), error => error.code === '42501');
      await db.exec('set role anon');
      await assert.rejects(db.query('select * from public.shopping_plan_amounts($1,$1)', [date]), error => error.code === '42501');
    });
  } finally { await db.close(); }
});
