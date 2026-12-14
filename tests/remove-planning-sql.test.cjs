const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform, snapshot } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');

test('removing populated planning deletes its tables and RPCs while preserving all other data', async () => {
  const db = new PGlite();
  const owner = '11111111-1111-4111-8111-111111111111';
  const ingredient = 'aaaaaaaa-1111-4111-8111-111111111111', recipe = 'bbbbbbbb-1111-4111-8111-111111111111';
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    for (const migration of ['20261211000000_baseline', '20261211000100_remove_inventory', '20261211000200_profiles_publication',
      '20261211000300_recipe_status_stats', '20261211000400_profile_usernames_users', '20261211000500_signup_usernames',
      '20261211010100_logic_fixes', '20261211010200_legacy_recipe_annotations']) await db.exec(read(migration));
    await db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)', [owner, '{"username":"admin_cocina","full_name":"Admin"}']);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [owner]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
    await db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6)', [ingredient, 'Arroz', 'Cereal', '[]', 'g', null]);
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify({ name: 'Arroz', status: 'testing', servings: 2,
      ingredientIds: [ingredient], steps: ['Cocer'], tools: ['Olla'], mealTypes: ['Plato'] })]);
    await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)', [recipe, recipe + '/final.webp']);
    await db.query('update public.recipes set status=$1 where id=$2', ['published', recipe]);
    await db.query('select public.set_recipe_preferences($1,$2)', [recipe, '{"favorite":true,"to_cook":true,"rating":8}']);
    await db.query('select public.save_recipe_comment($1,$2)', [recipe, 'Usar caldo.']);
    await db.query('select public.save_scheduled_day($1,$2)', ['2026-12-14', JSON.stringify([{ slot: 'lunch', servings: 2, recipes: [{ recipeId: recipe, mode: 'scale' }] }])]);
    await db.query('insert into public.meal_plans(owner_id,name,kind,start_date,end_date,servings,entries) values($1,$2,$3,$4,$4,2,$5)',
      [owner, 'Plan antiguo', 'plan', '2026-12-14', '[]']);
    const tables = (await snapshot(db)).rls.filter(row => !['meal_plans', 'scheduled_meals'].includes(row.relname));
    const data = async () => {
      const result = {};
      for (const row of tables) result[row.schema + '.' + row.relname] = (await db.query(`select * from "${row.schema}"."${row.relname}"`)).rows;
      return result;
    };
    const before = await data();
    await db.exec(read('20261214000100_remove_planning'));
    assert.deepEqual(await data(), before);
    assert.deepEqual((await db.query("select tablename from pg_tables where schemaname='public' and tablename in ('meal_plans','scheduled_meals')")).rows, []);
    assert.deepEqual((await db.query(`select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and (proname like '%scheduled%' or proname like '%meal_plan%' or proname like '%shopping%plan%'
        or proname in ('check_recipe_choices','valid_recipe_choices'))`)).rows, []);
    const after = await snapshot(db);
    await db.exec(read('20261214000100_remove_planning'));
    assert.deepEqual(await snapshot(db), after);
    assert.deepEqual(await data(), before);
  } finally { await db.close(); }
});
