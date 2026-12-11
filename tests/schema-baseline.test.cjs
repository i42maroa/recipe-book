const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform, applyHistory, snapshot } = require('./helpers/database-schema.cjs');
const baselinePath = 'supabase/migrations/20261211000000_baseline.sql';

test('the consolidated installation reproduces all tables, functions, constraints, security and Storage settings', async t => {
  const history = new PGlite(); const clean = new PGlite();
  try {
    await createPlatform(history); await applyHistory(history);
    await createPlatform(clean);
    await clean.exec(fs.readFileSync(baselinePath,'utf8').replace('create extension if not exists pgcrypto;', ''));
    const expected = await snapshot(history);
    for (const [section, actual] of Object.entries(await snapshot(clean))) {
      await t.test(section, () => assert.deepEqual(actual, expected[section]));
    }
    await t.test('fresh installs also accept the incremental cleanup without changing their schema', async () => {
      await clean.exec(fs.readFileSync('supabase/migrations/20261211000100_remove_inventory.sql', 'utf8'));
      assert.deepEqual(await snapshot(clean), expected);
    });
  } finally { await history.close(); await clean.close(); }
});

test('a fresh installation supports recipe creation, private plans and shopping without any inventory', async () => {
  const db = new PGlite();
  const owner='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
  const ingredient='aaaaaaaa-1111-4111-8111-111111111111', recipe='bbbbbbbb-1111-4111-8111-111111111111';
  try {
    await createPlatform(db);
    await db.exec(fs.readFileSync(baselinePath,'utf8').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(`insert into auth.users values('${owner}'),('${other}'); insert into private.recipe_editors(user_id) values('${owner}'),('${other}');
      set request.jwt.claim.sub='${owner}'; set role authenticated;`);
    await db.query('select public.save_ingredient($1,$2,$3,$4,$5,$6)', [ingredient,'Arroz','Cereal','[]','g',null]);
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipe,JSON.stringify({name:'Arroz',pending:false,servings:2,
      ingredientIds:[ingredient],ingredientAmounts:{[ingredient]:{kind:'specific',unit:'g',value:100}},steps:['Cocer'],tools:['Olla']})]);
    const meals=[{slot:'lunch',servings:4,recipes:[{recipeId:recipe,mode:'scale'}]}];
    await db.query('select public.save_scheduled_day($1,$2)', ['2026-12-11',JSON.stringify(meals)]);
    const amounts=(await db.query('select * from public.shopping_plan_amounts($1,$1)',['2026-12-11'])).rows;
    assert.equal(amounts.length,1); assert.equal(Number(amounts[0].factor),2); assert.equal(amounts[0].amount.value,100);
    await db.exec(`set request.jwt.claim.sub='${other}'`);
    assert.deepEqual((await db.query('select * from public.scheduled_meals')).rows,[]);
    await db.exec('set role anon');
    assert.equal((await db.query('select name from public.recipes')).rows[0].name,'Arroz');
    await assert.rejects(db.query('select public.save_scheduled_day($1,$2)',['2026-12-11','[]']), error=>error.code==='42501');
    await db.exec('reset role');
    assert.deepEqual((await db.query("select tablename from pg_tables where schemaname='public' and (tablename like '%inventor%' or tablename like '%freezer%' or tablename='shopping_purchases')")).rows,[]);
  } finally { await db.close(); }
});
