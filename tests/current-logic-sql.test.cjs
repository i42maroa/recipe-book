const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');
const admin = '11111111-1111-4111-8111-111111111111', member = '22222222-2222-4222-8222-222222222222';
const recipe = 'aaaaaaaa-1111-4111-8111-111111111111', ingredient = 'bbbbbbbb-1111-4111-8111-111111111111';

test('review fixes validate atomic recipe saves, retain annotations and enforce their author', async t => {
  const db = new PGlite();
  const asUser = async (id, role = 'authenticated') => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); await db.exec('set role ' + role); };
  try {
    await createPlatform(db); await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    await db.exec(read('20261211000000_baseline.sql')); await db.exec(read('20261211000100_remove_inventory.sql'));
    await db.query('insert into auth.users(id) values($1),($2)', [admin, member]);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [admin]);
    await db.query('insert into public.ingredients(id,name,category,base_unit) values($1,$2,$3,$4)', [ingredient, 'Arroz', 'Cereal', 'g']);
    await db.query('insert into public.recipes(id,name,pending) values($1,$2,true)', [recipe, 'Antigua incompleta']);
    for (const migration of ['20261211000200_profiles_publication.sql', '20261211000300_recipe_status_stats.sql', '20261211000400_profile_usernames_users.sql', '20261211000500_signup_usernames.sql']) await db.exec(read(migration));
    const payload = { name: 'Arroz completo', status: 'testing', ingredientIds: [ingredient], steps: ['Cocer'], servings: 2, mealTypes: ['Plato'] };
    await asUser(admin);
    await assert.rejects(db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify(payload)]), e => e.code === '22023');
    await db.exec('reset role'); await db.exec(read('20261211010100_logic_fixes.sql')); await asUser(admin);
    await t.test('an incomplete legacy testing recipe can be completed in a single save', async () => {
      await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify(payload)]);
      assert.equal((await db.query('select status from public.recipes where id=$1', [recipe])).rows[0].status, 'testing');
    });
    await t.test('invalid final saves are rolled back and valid photos still gate publication', async () => {
      await assert.rejects(db.query('select * from public.save_recipe_optimized($1,$2)', [recipe, JSON.stringify({ ...payload, steps: [] })]), e => e.code === '22023');
      assert.equal((await db.query('select description from public.recipe_steps where recipe_id=$1', [recipe])).rows[0].description, 'Cocer');
      await assert.rejects(db.query('update public.recipes set status=$1 where id=$2', ['published', recipe]), /foto final/);
      await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)', [recipe, recipe + '/final.webp']);
      await db.query('update public.recipes set status=$1 where id=$2', ['published', recipe]);
    });
    let comment;
    await t.test('two stale add dialogs reuse the same annotation without losing its author', async () => {
      await asUser(member);
      comment = (await db.query('select public.save_recipe_comment($1,$2) as id', [recipe, ' Primer texto '])).rows[0].id;
      const again = (await db.query('select public.save_recipe_comment($1,$2) as id', [recipe, 'Texto actualizado'])).rows[0].id;
      assert.equal(again, comment);
      const rows = (await db.query('select owner_id,body from public.recipe_comments')).rows;
      assert.deepEqual(rows, [{ owner_id: member, body: 'Texto actualizado' }]);
    });
    await t.test('the annotation RPC rejects missing notes, another author and guests', async () => {
      await assert.rejects(db.query('select public.save_recipe_comment($1,$2,$3)', [recipe, 'Texto', ingredient]), e => e.code === 'P0002');
      await asUser(admin); await assert.rejects(db.query('select public.save_recipe_comment($1,$2,$3)', [recipe, 'Ajeno', comment]), e => e.code === 'P0002');
      await asUser('', 'anon'); await assert.rejects(db.query('select public.save_recipe_comment($1,$2)', [recipe, 'Invitado']), e => e.code === '42501');
    });
    await t.test('ratings reject fractional or text values without changing saved flags or the previous vote', async () => {
      await asUser(member); await db.query('select public.set_recipe_preferences($1,$2)', [recipe, '{"favorite":true,"rating":7}']);
      for (const rating of [1.5, '8', true, {}, 0, 11]) await assert.rejects(db.query('select public.set_recipe_preferences($1,$2)', [recipe, JSON.stringify({ rating })]), e => e.code === '22023');
      const saved = (await db.query('select favorite,rating from public.recipe_preferences where recipe_id=$1', [recipe])).rows[0];
      assert.equal(saved.favorite, true); assert.equal(saved.rating, 7);
      await db.query('select public.set_recipe_preferences($1,$2)', [recipe, '{"rating":null}']);
      assert.equal((await db.query('select rating from public.recipe_preferences where recipe_id=$1', [recipe])).rows[0].rating, null);
    });
    await t.test('applying the fixes twice leaves the schema unchanged and preserves all data', async () => {
      await db.exec('reset role'); await db.exec(read('20261211010100_logic_fixes.sql'));
      assert.equal((await db.query('select count(*) as total from public.recipe_comments')).rows[0].total, 1);
      assert.equal((await db.query('select body from public.recipe_comments where id=$1', [comment])).rows[0].body, 'Texto actualizado');
    });
  } finally { await db.close(); }
});
