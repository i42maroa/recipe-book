const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const read = name => fs.readFileSync(`supabase/migrations/${name}.sql`, 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const tomato = 'aaaaaaaa-2222-4222-8222-222222222222';
const spice = 'bbbbbbbb-3333-4333-8333-333333333333';
const sauce = 'cccccccc-4444-4444-8444-444444444444';
const missing = 'dddddddd-5555-4555-8555-555555555555';

test('MCP ingredient SQL preserves partial edits, checks versions and enforces measured saves and RLS', async t => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to anon,authenticated;
      create function public.is_recipe_editor() returns boolean language sql stable as $$
        select coalesce(current_setting('test.editor',true),'false')='true' $$;`);
    await db.exec(read('20261015000100_initial_schema').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(read('20261021000100_ingredient_categories'));
    const measures = read('20261027000200_ingredient_measures');
    // Load the production ingredient functions; the rest of this migration needs inventory tables.
    await db.exec(measures.slice(0, measures.indexOf('create or replace function public.save_recipe(')));
    await db.exec('commit');
    await db.exec(read('20261201000100_mcp_ingredient_updates'));
    await db.exec(`do $$ declare tab text; begin
      foreach tab in array array['ingredients','ingredient_components'] loop
        execute format('drop policy anon_all on public.%I',tab);
        execute format('grant select on public.%I to anon,authenticated',tab);
        execute format('grant insert,update,delete on public.%I to authenticated',tab);
        execute format('create policy public_read on public.%I for select to anon,authenticated using (true)',tab);
        execute format('create policy editor_write on public.%I for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor())',tab);
      end loop;
    end $$;`);
    const save = async (id, name, category = 'Verdura', baseUnit = 'g', unitQuantity = null, components = []) =>
      (await db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6) as id',
        [id, name, category, JSON.stringify(components), baseUnit, unitQuantity])).rows[0].id;
    const version = async () => (await db.query('select updated_at::text as version from public.ingredients where id=$1', [sauce])).rows[0].version;
    const patch = async (changes, expected, id = sauce) => (await db.query('select public.update_mcp_ingredient($1,$2,$3) as result',
      [id, JSON.stringify(changes), expected ?? await version()])).rows[0].result;
    const snapshot = async () => ({
      ingredients: (await db.query('select to_jsonb(i) as row from public.ingredients i order by id')).rows,
      components: (await db.query('select to_jsonb(c) as row from public.ingredient_components c order by parent_ingredient_id,component_ingredient_id')).rows,
    });
    const seed = async () => {
      await db.exec(`reset role; truncate public.ingredients cascade;
        set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
      await save(tomato, 'Tomate', 'Verdura', 'g', 150);
      await save(spice, 'Pimienta', 'Especia');
      await save(sauce, 'Salsa', 'Elaboracion', 'g', 200, [
        { ingredient_id: tomato, kind: 'specific', value: 2, unit: 'pieza' },
        { ingredient_id: spice, kind: 'spoon', value: 0.5 },
      ]);
    };
    const scenario = (name, fn) => t.test(name, async () => { await seed(); await fn(); });

    await scenario('new ingredients receive server IDs and failed measured creations roll back', async () => {
      const id = await save(null, '  Leche  ', 'Liquidos', 'ml', 1000);
      const row = (await db.query('select name,base_unit,unit_quantity from public.ingredients where id=$1', [id])).rows[0];
      assert.deepEqual(row, { name: 'Leche', base_unit: 'ml', unit_quantity: '1000' });
      const before = await snapshot();
      await assert.rejects(save(null, 'Tomate'), error => error.code === '23505');
      await assert.rejects(save(null, 'Inválido', 'Elaboracion', 'g', null,
        [{ ingredient_id: tomato, kind: 'spoon', value: 1 }]), error => error.code === '22023');
      assert.deepEqual(await snapshot(), before);
    });

    await scenario('scalar edits preserve components, legacy amounts and stored unit equivalents', async () => {
      await db.exec(`reset role;
        update public.ingredient_components set amount_kind='glass',amount_value=null where component_ingredient_id='${spice}';
        update public.ingredients set unit_quantity=300 where id='${tomato}'; set role authenticated;`);
      const before = await snapshot();
      const oldVersion = await version();
      const result = await patch({ name: '  Salsa casera  ', unitQuantity: null }, oldVersion);
      assert.equal(result.id, sauce);
      assert.notEqual(result.version, oldVersion);
      const after = await snapshot();
      assert.deepEqual(after.components, before.components);
      const row = after.ingredients.find(item => item.row.id === sauce).row;
      assert.equal(row.name, 'Salsa casera');
      assert.equal(row.category, 'Elaboracion');
      assert.equal(row.base_unit, 'g');
      assert.equal(row.unit_quantity, null);
      assert.equal(after.components.find(item => item.row.component_ingredient_id === tomato).row.amount_unit_quantity, 150);
    });

    await scenario('amount patches preserve omitted amounts and support explicit clearing and component replacement', async () => {
      await patch({ derivedFromAmounts: { [spice]: { kind: 'spoon', value: 0.25 } } });
      let rows = (await snapshot()).components.map(item => item.row);
      assert.equal(rows.find(row => row.component_ingredient_id === tomato).amount_value, 2);
      assert.equal(rows.find(row => row.component_ingredient_id === spice).amount_value, 0.25);
      await patch({ derivedFromAmounts: { [tomato.toUpperCase()]: null } });
      rows = (await snapshot()).components.map(item => item.row);
      assert.equal(rows.find(row => row.component_ingredient_id === tomato).amount_kind, 'none');
      assert.equal(rows.find(row => row.component_ingredient_id === spice).amount_value, 0.25);
      await patch({ derivedFromIds: [spice] });
      assert.equal((await snapshot()).components.length, 1);
      await patch({ derivedFromIds: [] });
      assert.equal((await snapshot()).components.length, 0);
    });

    await scenario('stale versions cannot overwrite a web save or recreate a missing ingredient', async () => {
      const oldVersion = await version();
      await save(sauce, 'Editada en la web', 'Elaboracion', 'ml');
      const before = await snapshot();
      await assert.rejects(patch({ name: 'No guardar' }, oldVersion), error => error.code === 'PT409');
      await assert.rejects(patch({ name: 'No crear' }, oldVersion, missing), error => error.code === 'P0002');
      assert.deepEqual(await snapshot(), before);
    });

    await scenario('invalid edits roll back scalars and components atomically', async () => {
      const before = await snapshot();
      for (const changes of [{}, { name: ' ' }, { name: 'a'.repeat(201) }, { name: null }, { owner_id: owner },
        { category: 'Nueva' }, { baseUnit: 'pieza' }, { unitQuantity: 0 }, { unitQuantity: '20' },
        { category: 'Especia', baseUnit: 'ml' }, { derivedFromIds: null }, { derivedFromIds: [null] },
        { derivedFromIds: [tomato, tomato.toUpperCase()] }, { derivedFromIds: [sauce] }, { derivedFromIds: [missing] },
        { derivedFromAmounts: null }, { derivedFromAmounts: { [missing]: null } },
        { derivedFromAmounts: { [tomato]: { kind: 'glass' } } },
        { name: 'No guardar', derivedFromAmounts: { [tomato]: { kind: 'spoon', value: 1 } } },
        { name: 'No guardar', derivedFromAmounts: { [spice]: { kind: 'specific', unit: 'pieza', value: 1 } } }]) {
        await assert.rejects(patch(changes), error => ['22023', '23503'].includes(error.code), JSON.stringify(changes));
        assert.deepEqual(await snapshot(), before, JSON.stringify(changes));
      }
    });

    await scenario('spices use grams even when category and base unit are edited separately', async () => {
      await patch({ baseUnit: 'ml' });
      const before = await snapshot();
      await assert.rejects(patch({ category: 'Especia' }), error => error.code === '22023');
      assert.deepEqual(await snapshot(), before);
      await patch({ category: 'Especia', baseUnit: 'g' });
      const row = (await snapshot()).ingredients.find(item => item.row.id === sauce).row;
      assert.equal(row.category, 'Especia');
      assert.equal(row.base_unit, 'g');
    });

    await scenario('anonymous callers, non-editors and missing sessions cannot write ingredients', async () => {
      const oldVersion = await version();
      const before = await snapshot();
      for (const setting of ["reset role; set role anon;", "reset role; set test.editor='false'; set role authenticated;",
        "reset role; set test.editor='true'; set request.jwt.claim.sub=''; set role authenticated;"]) {
        await db.exec(setting);
        await assert.rejects(patch({ name: 'No guardar' }, oldVersion), error => error.code === '42501');
        await assert.rejects(save(null, 'No crear'), error => error.code === '42501');
      }
      await db.exec('reset role');
      assert.deepEqual(await snapshot(), before);
    });
  } finally { await db.close(); }
});
