const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform } = require('./helpers/database-schema.cjs');
const admin = '11111111-1111-4111-8111-111111111111', member = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333', newcomer = '44444444-4444-4444-8444-444444444444';
const recipe = 'aaaaaaaa-1111-4111-8111-111111111111';
const { readMigration } = require('./helpers/read-migration.cjs');
const read = name => readMigration(name).replace('create extension if not exists pgcrypto;', '');

test('profile handles and the administrator directory preserve names and protect all email addresses', async t => {
  const db = new PGlite();
  const asUser = async (id, role = 'authenticated') => {
    await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); await db.exec('set role ' + role);
  };
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    await db.exec(read('20261211000000_baseline.sql')); await db.exec(read('20261211000100_remove_inventory.sql'));
    await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3),($4,$5,$6),($7,$8,$9)', [
      admin, 'admin@example.com', '{"full_name":"Nombre de Google"}', member, 'miembro@example.com', '{"full_name":"Bea"}', other, 'otro@example.com', '{}',
    ]);
    await db.query('insert into private.recipe_editors(user_id) values($1)', [admin]);
    await db.query('insert into public.recipes(id,name,pending) values($1,$2,false)', [recipe, 'Receta publicada']);
    await db.exec(read('20261211000200_profiles_publication.sql')); await db.exec(read('20261211000300_recipe_status_stats.sql'));
    await db.query('update public.profiles set display_name=$1 where id=$2', ['Antonio guardado', admin]);
    await db.query('insert into public.recipe_preferences(owner_id,recipe_id,favorite,to_cook) values($1,$2,true,true)', [member, recipe]);
    await db.exec(read('20261211000400_profile_usernames_users.sql'));
    await db.exec(read('20261211000500_signup_usernames.sql'));

    await t.test('migration retains the saved name and all preferences while assigning unique public handles', async () => {
      await asUser(admin);
      const profile = (await db.query('select public.ensure_profile() as profile')).rows[0].profile;
      assert.equal(profile.displayName, 'Antonio guardado'); assert.match(profile.username, /^[a-z0-9_]{3,40}$/);
      assert.equal(profile.needsUsername, false);
      assert.equal(profile.role, 'admin');
      await asUser(member);
      assert.equal((await db.query('select favorite,to_cook from public.recipe_preferences')).rows[0].favorite, true);
      assert.equal((await db.query('select count(distinct username) as total from public.profiles')).rows[0].total, 3);
    });
    await t.test('members edit their own name and handle atomically and cannot reuse or alter another handle', async () => {
      await db.query('update public.profiles set display_name=$1,username=$2 where id=$3', ['Bea cocina', 'bea_cocina', member]);
      await asUser(other); await db.query('update public.profiles set username=$1 where id=$2', ['otro_usuario', other]);
      await assert.rejects(db.query('update public.profiles set display_name=$1,username=$2 where id=$3', ['No debe guardarse', 'bea_cocina', other]), e => e.code === '23505');
      assert.equal((await db.query('select display_name from public.profiles where id=$1', [other])).rows[0].display_name, 'Usuario');
      for (const handle of ['ab', '@nombre', 'ConMayusculas', 'con espacios', 'x'.repeat(41)]) {
        await assert.rejects(db.query('update public.profiles set username=$1 where id=$2', [handle, other]), e => e.code === '23514');
      }
      await db.query('update public.profiles set display_name=$1 where id=$2', ['Ajeno', member]);
      assert.equal((await db.query('select display_name from public.profiles where id=$1', [member])).rows[0].display_name, 'Bea cocina');
    });
    await t.test('visitors and members can see public handles but cannot enumerate emails or call the directory', async () => {
      for (const [id, role] of [[other, 'authenticated'], ['', 'anon']]) {
        await asUser(id, role);
        const row = (await db.query('select id,display_name,username from public.profiles where id=$1', [member])).rows[0];
        assert.equal(row.username, 'bea_cocina');
        await assert.rejects(db.query('select * from public.admin_users()'), e => e.code === '42501');
        await assert.rejects(db.query('select email from auth.users'), e => e.code === '42501');
        await assert.rejects(db.query('select private.create_user_profile()'), e => e.code === '42501');
      }
      assert.equal((await db.query("select count(*) as total from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='email'")).rows[0].total, 0);
    });
    await t.test('the administrator directory returns usernames and emails with search, stable pagination and validation', async () => {
      await asUser(admin);
      const all = (await db.query('select * from public.admin_users()')).rows;
      assert.equal(all.length, 3); assert.ok(all.some(row => row.email === 'miembro@example.com' && row.username === 'bea_cocina'));
      const pages = [];
      for (let offset = 0; offset < 3; offset++) pages.push(...(await db.query('select * from public.admin_users($1,$2,$3)', ['', offset, 1])).rows);
      assert.deepEqual(pages, all);
      assert.equal((await db.query('select * from public.admin_users($1)', ['BEA'])).rows[0].id, member);
      assert.equal((await db.query('select * from public.admin_users($1)', ['otro@example.com'])).rows[0].id, other);
      assert.equal((await db.query('select * from public.admin_users($1)', ['%'])).rows.length, 0);
      for (const args of [['', -1, 50], ['', 0, 0], ['', 0, 101], [null, 0, 50]]) {
        await assert.rejects(db.query('select * from public.admin_users($1,$2,$3)', args), e => e.code === '22023');
      }
    });
    await t.test('new accounts appear before their first login and preserve their registration name', async () => {
      await db.exec('reset role');
      await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [newcomer, 'nueva@example.com', '{"full_name":"Cuenta nueva","role":"admin"}']);
      await asUser(admin);
      const row = (await db.query('select * from public.admin_users($1)', ['nueva@example.com'])).rows[0];
      assert.equal(row.display_name, 'Cuenta nueva'); assert.equal(row.role, 'member'); assert.ok(row.username);
      await asUser(newcomer); assert.equal((await db.query('select public.ensure_profile() as profile')).rows[0].profile.displayName, 'Cuenta nueva');
    });
    await t.test('directory access follows current administrator membership after granting and revoking a role', async () => {
      await asUser(admin); await db.query('select public.admin_set_role($1,true)', [member]);
      await asUser(member); assert.equal((await db.query('select * from public.admin_users()')).rows.length, 4);
      await asUser(admin); await db.query('select public.admin_set_role($1,false)', [member]);
      await asUser(member); await assert.rejects(db.query('select * from public.admin_users()'), e => e.code === '42501');
    });
    await t.test('registration creates the chosen normalized username atomically and never trusts a metadata role', async () => {
      await db.exec('reset role');
      const id = '55555555-5555-4555-8555-555555555555';
      await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, 'elegida@example.com', '{"full_name":"Ana","username":" @ANA_COCINA ","role":"admin"}']);
      await asUser(id);
      const profile = (await db.query('select public.ensure_profile() as profile')).rows[0].profile;
      assert.equal(profile.username, 'ana_cocina'); assert.equal(profile.displayName, 'Ana'); assert.equal(profile.role, 'member'); assert.equal(profile.needsUsername, false);
    });
    await t.test('availability works before login and a racing duplicate rolls back the entire Auth signup', async () => {
      await asUser('', 'anon');
      for (const handle of ['ana_cocina', '@ANA_COCINA', 'ab', 'con espacios', null]) {
        assert.equal((await db.query('select public.username_available($1) as available', [handle])).rows[0].available, false);
      }
      assert.equal((await db.query('select public.username_available($1) as available', ['libre_cocina'])).rows[0].available, true);
      await db.exec('reset role');
      const first = '66666666-6666-4666-8666-666666666666', second = '77777777-7777-4777-8777-777777777777';
      await db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)', [first, '{"username":"libre_cocina"}']);
      await assert.rejects(db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)', [second, '{"username":"LIBRE_COCINA"}']), e => e.code === '23505');
      assert.equal((await db.query('select count(*) as total from auth.users where id=$1', [second])).rows[0].total, 0);
      assert.equal((await db.query('select count(*) as total from public.profiles where username=$1', ['libre_cocina'])).rows[0].total, 1);
    });
    await t.test('invalid registration handles cannot create an Auth account', async () => {
      const id = '88888888-8888-4888-8888-888888888888';
      for (const handle of ['', 'ab', 'with spaces', 'x'.repeat(41), null]) {
        await assert.rejects(db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)', [id, JSON.stringify({ username: handle })]), e => e.code === '22023');
        assert.equal((await db.query('select count(*) as total from auth.users where id=$1', [id])).rows[0].total, 0);
      }
    });
    await t.test('new OAuth accounts choose a unique username on first login and can retry a collision', async () => {
      const id = '99999999-9999-4999-8999-999999999999';
      await db.query('insert into auth.users(id,raw_user_meta_data) values($1,$2)', [id, '{"full_name":"Google user"}']);
      await asUser(id);
      assert.equal((await db.query('select public.ensure_profile() as profile')).rows[0].profile.needsUsername, true);
      await assert.rejects(db.query('update public.profiles set username=$1 where id=$2', ['ana_cocina', id]), e => e.code === '23505');
      assert.equal((await db.query('select public.ensure_profile() as profile')).rows[0].profile.needsUsername, true);
      await db.query('update public.profiles set username=$1 where id=$2', ['google_cocina', id]);
      const profile = (await db.query('select public.ensure_profile() as profile')).rows[0].profile;
      assert.equal(profile.username, 'google_cocina'); assert.equal(profile.needsUsername, false);
      await assert.rejects(db.query('update public.profiles set needs_username=true where id=$1', [id]), e => e.code === '42501');
    });
    await t.test('later Auth metadata changes cannot overwrite or break the existing chosen profile', async () => {
      await db.exec('reset role');
      await db.query('update auth.users set raw_user_meta_data=$1 where id=$2', ['{"username":"invalid handle","full_name":"Changed metadata"}', admin]);
      await asUser(admin);
      const profile = (await db.query('select public.ensure_profile() as profile')).rows[0].profile;
      assert.equal(profile.displayName, 'Antonio guardado'); assert.equal(profile.username, 'usuario_' + admin.replaceAll('-', '')); assert.equal(profile.needsUsername, false);
    });
  } finally { await db.close(); }
});
