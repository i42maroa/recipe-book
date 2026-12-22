const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { pg_trgm } = require('@electric-sql/pglite/contrib/pg_trgm');
const { createPlatform } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');

test('step metadata saves atomically, preserves legacy descriptions and rejects invalid durations and unauthorized writes', async () => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const admin = '11111111-1111-4111-8111-111111111111';
  const recipe = 'aaaaaaaa-1111-4111-8111-111111111111';
  const migration = readMigration('20261222000100_recipe_step_details');
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb,add column email text;");
    await db.exec(readMigration('20261211010000_baseline').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(readMigration('20261216000100_performance'));
    await db.query('insert into auth.users(id) values($1)', [admin]);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [admin]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
    const payload = { name: 'Sopa', status: 'draft', ingredientIds: [], steps: ['Cortar\nlas verduras', 'Cocer'] };
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify(payload)]);
    await db.exec(migration);
    const rows = async () => (await db.query('select position,description,title,minutes from public.recipe_steps where recipe_id=$1 order by position', [recipe])).rows;
    assert.deepEqual((await rows()).map(row => [row.description, row.title, row.minutes]), [['Cortar\nlas verduras', '', null], ['Cocer', '', null]]);
    const details = [{ title: ' Preparar verduras ', minutes: null }, { title: 'Cocinar', minutes: 15 }];
    const save = changes => db.query('select * from public.save_recipe_with_steps($1,$2)', [recipe, JSON.stringify({ ...payload, stepDetails: details, ...changes })]);
    await db.exec('set role authenticated');
    await save({});
    assert.deepEqual((await rows()).map(row => [row.title, row.minutes]), [['Preparar verduras', null], ['Cocinar', 15]]);
    const before = await rows();
    for (const minutes of [0, -1, 1.5, '10', 2147483648]) {
      await assert.rejects(save({ name: 'No guardar', stepDetails: [{ title: '', minutes }, details[1]] }), e => e.code === '22023');
      assert.deepEqual(await rows(), before);
    }
    await assert.rejects(save({ stepDetails: [] }), e => e.code === '22023');
    assert.equal((await db.query('select name from public.recipes where id=$1', [recipe])).rows[0].name, 'Sopa');
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify({ ...payload, name: 'Sopa editada' })]);
    assert.deepEqual(await rows(), before);
    await save({ steps: ['Cocer'], stepDetails: [details[1]] });
    assert.deepEqual((await rows()).map(row => [row.position, row.description, row.title, row.minutes]), [[1, 'Cocer', 'Cocinar', 15]]);
    await db.exec('reset role'); await db.exec(migration);
    assert.equal((await rows())[0].minutes, 15);
    await db.query("select set_config('request.jwt.claim.sub','',false)"); await db.exec('set role authenticated');
    await assert.rejects(save({}), e => e.code === '42501');
  } finally { await db.close(); }
});
