const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const read = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const tomato = 'aaaaaaaa-2222-4222-8222-222222222222';
const sauce = 'bbbbbbbb-3333-4333-8333-333333333333';

test('ingredient annotations persist atomically with measured saves and preserve existing client compatibility', async t => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated;
      create function public.is_recipe_editor() returns boolean language sql stable as $$ select coalesce(current_setting('test.editor',true),'false')='true' $$;`);
    await db.exec(read('20261015000100_initial_schema').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(read('20261021000100_ingredient_categories'));
    const measures = read('20261027000200_ingredient_measures');
    await db.exec(measures.slice(0, measures.indexOf('create or replace function public.save_recipe(')));
    await db.exec('commit');
    await db.exec(read('20261201000100_mcp_ingredient_updates'));
    await db.exec(`insert into public.ingredients(id,name,category,base_unit) values('${tomato}','Tomate','Verdura','g');`);
    await db.exec(read('20261201000200_ingredient_annotations'));
    await db.exec(`do $$ declare tab text; begin foreach tab in array array['ingredients','ingredient_components'] loop
      execute format('drop policy anon_all on public.%I',tab);
      execute format('grant select on public.%I to anon,authenticated',tab);
      execute format('grant insert,update,delete on public.%I to authenticated',tab);
      execute format('create policy public_read on public.%I for select to anon,authenticated using (true)',tab);
      execute format('create policy editor_write on public.%I for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor())',tab);
    end loop; end $$;
    set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
    const components = [{ ingredient_id: tomato, kind: 'specific', value: 100, unit: 'g' }];
    const save = (notes, parts = components) => db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6,$7) as id',
      [sauce, 'Salsa', 'Elaboracion', JSON.stringify(parts), 'g', 200, notes]);
    const snapshot = async () => ({
      ingredient: (await db.query('select name,annotations,unit_quantity from public.ingredients where id=$1', [sauce])).rows[0],
      components: (await db.query('select component_ingredient_id,amount_value,amount_unit from public.ingredient_components where parent_ingredient_id=$1', [sauce])).rows,
    });
    await t.test('existing ingredients start without notes and multiline annotations retain ingredient amounts', async () => {
      assert.equal((await db.query('select annotations from public.ingredients where id=$1', [tomato])).rows[0].annotations, null);
      await save('  Conservar en frío.\nConsumir en tres días.  ');
      const saved = await snapshot();
      assert.equal(saved.ingredient.annotations, 'Conservar en frío.\nConsumir en tres días.');
      assert.equal(saved.ingredient.unit_quantity, '200');
      assert.equal(saved.components[0].amount_value, '100');
      await save('Nuevas notas');
      assert.equal((await snapshot()).ingredient.annotations, 'Nuevas notas');
    });
    await t.test('older clients and partial MCP edits preserve annotations', async () => {
      await db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6)', [sauce, 'Salsa antigua', 'Elaboracion', JSON.stringify(components), 'g', 200]);
      const version = (await db.query('select updated_at::text as version from public.ingredients where id=$1', [sauce])).rows[0].version;
      await db.query('select public.update_mcp_ingredient($1,$2,$3)', [sauce, JSON.stringify({ name: 'Salsa editada desde MCP' }), version]);
      assert.equal((await snapshot()).ingredient.annotations, 'Nuevas notas');
    });
    await t.test('invalid components roll back annotations and all ingredient data', async () => {
      const before = await snapshot();
      await assert.rejects(save('No guardar', [{ ingredient_id: tomato, kind: 'specific', value: 1, unit: 'ml' }]), error => error.code === '22023');
      assert.deepEqual(await snapshot(), before);
    });
    await t.test('empty annotations clear stored notes', async () => {
      await save('   ');
      assert.equal((await snapshot()).ingredient.annotations, null);
    });
    await t.test('anonymous and non-editor callers cannot write annotations', async () => {
      const before = await snapshot();
      await db.exec('set test.editor=\'false\'');
      await assert.rejects(save('No autorizado'), error => error.code === '42501');
      assert.deepEqual(await snapshot(), before);
      await db.exec('reset role; set role anon');
      await assert.rejects(save('Anónimo'), error => error.code === '42501');
    });
  } finally { await db.close(); }
});
