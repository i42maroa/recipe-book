const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform, snapshot } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');
const platform = async db => { await createPlatform(db); await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;"); };

test('the current baseline matches the complete upgrade chain, including column grants and Auth triggers', async t => {
  const upgraded = new PGlite(), clean = new PGlite();
  try {
    await platform(upgraded); await platform(clean);
    for (const migration of ['20261211000000_baseline', '20261211000100_remove_inventory', '20261211000200_profiles_publication',
      '20261211000300_recipe_status_stats', '20261211000400_profile_usernames_users', '20261211000500_signup_usernames', '20261211010100_logic_fixes', '20261211010200_legacy_recipe_annotations', '20261214000100_remove_planning']) await upgraded.exec(read(migration));
    await clean.exec(read('20261211010000_baseline'));
    const expected = await snapshot(upgraded);
    for (const [section, actual] of Object.entries(await snapshot(clean))) await t.test(section, () => assert.deepEqual(actual, expected[section]));
    await t.test('fresh installs accept the incremental review fixes without changing their schema', async () => {
      await clean.exec(read('20261211010100_logic_fixes'));
      await clean.exec(read('20261211010200_legacy_recipe_annotations'));
      await clean.exec(read('20261214000100_remove_planning'));
      assert.deepEqual(await snapshot(clean), expected);
    });
  } finally { await upgraded.close(); await clean.close(); }
});

test('a fresh current installation supports registration, publication and personal interactions without inventory or server shopping lists', async () => {
  const db = new PGlite();
  const admin = '11111111-1111-4111-8111-111111111111', member = '22222222-2222-4222-8222-222222222222';
  const ingredient = 'aaaaaaaa-1111-4111-8111-111111111111', recipe = 'bbbbbbbb-1111-4111-8111-111111111111';
  const asUser = async (id, role = 'authenticated') => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); await db.exec('set role ' + role); };
  try {
    await platform(db); await db.exec(read('20261211010000_baseline'));
    await db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2),($3,$4)', [admin, '{"username":"admin_cocina","full_name":"Admin"}', member, '{"username":"ana_cocina","full_name":"Ana"}']);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [admin]); await asUser(admin);
    await db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6)', [ingredient, 'Arroz', 'Cereal', '[]', 'g', null]);
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify({ name: 'Arroz', status: 'testing', servings: 2, ingredientIds: [ingredient], steps: ['Cocer'], tools: ['Olla'], mealTypes: ['Plato'] })]);
    await asUser('', 'anon'); assert.equal((await db.query('select * from public.recipes')).rows.length, 0);
    await asUser(admin); await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)', [recipe, recipe + '/final.webp']);
    await db.query('update public.recipes set status=$1 where id=$2', ['published', recipe]);
    await asUser(member); await db.query('select public.set_recipe_preferences($1,$2)', [recipe, '{"favorite":true,"to_cook":true,"rating":8}']);
    await db.query('select public.save_recipe_comment($1,$2)', [recipe, 'Usar caldo.']);
    await db.query('select public.save_recipe_comment($1,$2)', [recipe, 'Caldo caliente.']);
    assert.equal((await db.query('select count(*) as total from public.recipe_comments')).rows[0].total, 1);
    await asUser('', 'anon'); assert.equal((await db.query('select rating from public.recipes')).rows[0].rating, '8.00');
    await assert.rejects(db.query('select * from public.recipe_preferences'), e => e.code === '42501');
    await db.exec('reset role');
    assert.equal((await db.query("select to_regclass('public.shopping_lists') as name")).rows[0].name, null);
    assert.deepEqual((await db.query("select tablename from pg_tables where schemaname='public' and (tablename like '%inventor%' or tablename like '%freezer%')")).rows, []);
  } finally { await db.close(); }
});
