const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const { readMigration: migration } = require('./helpers/read-migration.cjs');
const owner = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
const outsider = '00000000-0000-0000-0000-000000000003';
const recipeId = '00000000-0000-0000-0000-000000000004';

test('MCP OAuth hook preserves direct sessions and scopes registered clients', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role supabase_auth_admin;
      create schema auth;
      create schema private;
      revoke all on schema private from public,anon,authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
      $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
      create table private.recipe_editors(user_id uuid primary key);
      insert into private.recipe_editors values ('${owner}'),('${other}');
      create function public.is_recipe_editor() returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from private.recipe_editors where user_id=auth.uid());
      $$;
      create table public.recipes(id uuid primary key);
      insert into public.recipes values('${recipeId}');
      grant select on public.recipes to authenticated;
    `);
    await db.exec(migration('20261123000200_mcp_oauth.sql'));
    const asUser = async id => {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
      await db.exec('set role authenticated');
    };
    await t.test('OAuth clients receive a resource audience; direct sessions keep their claims', async () => {
      await db.exec('reset role');
      await db.query('insert into private.mcp_oauth_clients values($1,$2)', ['chatgpt-client', 'https://laurel.example.com/mcp']);
      await db.exec('set role supabase_auth_admin');
      const hook = async event => (await db.query('select public.laurel_mcp_access_token_hook($1) as event', [JSON.stringify(event)])).rows[0].event;
      const base = { claims: { aud: 'authenticated', sub: owner, role: 'authenticated' } };
      assert.deepEqual(await hook(base), base);
      assert.deepEqual(await hook({ ...base, client_id: 'unregistered' }), { ...base, client_id: 'unregistered' });
      const oauth = await hook({ ...base, client_id: 'chatgpt-client' });
      assert.deepEqual(oauth.claims.aud, ['authenticated', 'https://laurel.example.com/mcp']);
      assert.equal(oauth.claims.client_id, 'chatgpt-client');
      assert.equal(oauth.claims.scope, 'openid');
      await asUser(owner);
      await assert.rejects(hook(base), /permission denied/);
      await assert.rejects(db.query('select * from private.mcp_oauth_clients'), /permission denied/);
    });
  } finally { await db.close(); }
});
