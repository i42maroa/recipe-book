const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');
const owner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const id = n => `aaaaaaaa-1111-4111-8111-${String(n).padStart(12, '0')}`;

test('legacy recipe notes become marinerito contributions without losing text or overwriting existing authors', async t => {
  const db = new PGlite();
  const migration = '20261211010200_legacy_recipe_annotations';
  const notes = ['Primera línea\n\nOtra recomendación.', 'Nota de Por probar.', 'x'.repeat(6500), 'Ya estaba añadida.', '   ', 'Última nota.'];
  const asUser = async (user, role = 'authenticated') => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]); await db.exec('set role ' + role); };
  try {
    await createPlatform(db); await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    await db.exec(read('20261211000000_baseline')); await db.exec(read('20261211000100_remove_inventory'));
    await db.query('insert into auth.users(id) values($1),($2)', [owner, other]);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [owner]);
    for (const [index, body] of notes.entries()) await db.query('insert into public.recipes(id,name,pending,annotations) values($1,$2,$3,$4)', [id(index), 'Receta ' + index, [1, 2].includes(index), body]);
    for (const file of ['20261211000200_profiles_publication', '20261211000300_recipe_status_stats', '20261211000400_profile_usernames_users', '20261211000500_signup_usernames', '20261211010100_logic_fixes']) await db.exec(read(file));
    await db.query("update public.recipes set status='draft' where id=$1", [id(2)]);
    await db.query("update public.profiles set username='otro_nombre' where id=$1", [owner]);
    await db.query('insert into public.recipe_comments(owner_id,recipe_id,body) values($1,$2,$3),($4,$2,$5),($1,$6,$7)', [owner, id(0), 'Mi aportación reciente.', other, 'De otra persona.', id(3), notes[3]]);
    const recipesBefore = (await db.query('select id,status,annotations,updated_at from public.recipes order by id')).rows;
    await t.test('missing target profile cancels the entire import instead of guessing an administrator', async () => {
      await assert.rejects(db.exec(read(migration)), /No existe el perfil @marinerito/); await db.exec('rollback');
      assert.equal((await db.query('select count(*) as total from public.recipe_comments')).rows[0].total, 3);
      assert.equal((await db.query("select to_regclass('private.legacy_recipe_annotations') as name")).rows[0].name, null);
    });
    await db.query("update public.profiles set username='marinerito' where id=$1", [owner]); await db.exec(read(migration));
    await t.test('all nonempty recipe notes are imported in full with the exact chosen author', async () => {
      const imported = (await db.query('select m.recipe_id,c.owner_id,c.body,p.username from private.legacy_recipe_annotations m join public.recipe_comments c on c.id=m.comment_id join public.profiles p on p.id=c.owner_id order by m.recipe_id')).rows;
      assert.equal(imported.length, 5);
      for (const row of imported) { assert.equal(row.owner_id, owner); assert.equal(row.username, 'marinerito'); assert.equal(row.body, notes[Number(row.recipe_id.slice(-12))]); }
      assert.deepEqual((await db.query('select id,status,annotations,updated_at from public.recipes order by id')).rows, recipesBefore);
      assert.equal((await db.query('select count(*) as total from public.recipe_comments')).rows[0].total, 7);
      assert.equal((await db.query('select body from public.recipe_comments where owner_id=$1', [other])).rows[0].body, 'De otra persona.');
    });
    await t.test('reapplying the import does not duplicate existing or already imported annotations', async () => {
      const before = (await db.query('select * from public.recipe_comments order by id')).rows;
      await db.exec(read(migration)); assert.deepEqual((await db.query('select * from public.recipe_comments order by id')).rows, before);
    });
    await t.test('draft and testing annotations remain private to administrators', async () => {
      await asUser(owner); assert.equal((await db.query('select count(*) as total from public.recipe_comments where recipe_id in ($1,$2)', [id(1), id(2)])).rows[0].total, 2);
      await asUser(other); assert.equal((await db.query('select count(*) as total from public.recipe_comments where recipe_id in ($1,$2)', [id(1), id(2)])).rows[0].total, 0);
      await assert.rejects(db.query('select public.save_recipe_comment($1,$2)', [id(2), 'No autorizado']), e => e.code === '42501');
    });
    await t.test('the owner can edit long migrated notes and deletion never resurrects them on a rerun', async () => {
      await asUser(owner);
      const comment = (await db.query('select id from public.recipe_comments where owner_id=$1 and recipe_id=$2', [owner, id(2)])).rows[0].id;
      const body = 'Consejo actualizado\n' + 'y'.repeat(6500);
      await db.query('select public.save_recipe_comment($1,$2,$3)', [id(2), body, comment]);
      await db.exec('reset role'); await db.exec(read(migration));
      assert.equal((await db.query('select body from public.recipe_comments where id=$1', [comment])).rows[0].body, body);
      await asUser(owner); await db.query('delete from public.recipe_comments where id=$1', [comment]);
      await db.exec('reset role'); await db.exec(read(migration));
      assert.equal((await db.query('select count(*) as total from public.recipe_comments where id=$1', [comment])).rows[0].total, 0);
      assert.equal((await db.query('select comment_id from private.legacy_recipe_annotations where recipe_id=$1', [id(2)])).rows[0].comment_id, null);
    });
  } finally { await db.close(); }
});
