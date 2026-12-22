const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { pg_trgm } = require('@electric-sql/pglite/contrib/pg_trgm');
const { createPlatform } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const { loadService } = require('./helpers/load-service.cjs');
const { RecipeService } = loadService('src/app/services/recipe.service.ts', {});

const owner = '11111111-1111-4111-8111-111111111111';
const id = 'aaaaaaaa-1111-4111-8111-111111111111';
const ingredient = 'bbbbbbbb-1111-4111-8111-111111111111';

test('legacy incomplete testing recipes can be edited section by section against the real save RPC', async t => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const read = async () => {
    const row = (await db.query('select * from public.recipes where id=$1', [id])).rows[0];
    return { id, name: row.name, status: row.status, pending: row.pending, minutes: row.minutes, servings: row.servings,
      version: row.updated_at.toISOString(), mealTypes: row.meal_types, sourceUrl: row.source_url ?? '', annotations: row.annotations,
      difficulty: row.difficulty, fitness: row.fitness, tools: row.tools, cuisineTypes: [], rating: null,
      ingredientIds: [ingredient], ingredientAmounts: {}, ingredientRoles: { [ingredient]: 'main' }, ingredientAlternatives: {},
      steps: (await db.query('select description from public.recipe_steps where recipe_id=$1 order by position', [id])).rows.map(step => step.description) };
  };
  const save = async (recipeId, value) => {
    await db.query('select * from public.save_recipe_optimized($1,$2)', [recipeId, JSON.stringify(value)]);
    return recipeId;
  };
  const adapter = { auth: { requireEditor: async () => {} }, invalidateDetail() {}, fetchRecipe: read, update: save };
  const edit = async changes => RecipeService.prototype.updateSection.call(adapter, await read(), changes);
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    await db.exec(readMigration('20261211010000_baseline').replace('create extension if not exists pgcrypto;', ''));
    await db.exec(readMigration('20261216000100_performance'));
    await db.query('insert into auth.users(id) values($1)', [owner]);
    await db.query('insert into private.recipe_editors values($1)', [owner]);
    await db.query("insert into public.ingredients(id,name,category,base_unit) values($1,'Chocolate','Otro','g')", [ingredient]);
    // Reproduce an imported recipe that existed before draft completeness checks.
    await db.exec('alter table public.recipes disable trigger recipe_publication_validation');
    await db.query("insert into public.recipes(id,name,status,pending,servings,meal_types,minutes,difficulty,annotations) values($1,'Bizcocho de chocolate','testing',true,2,array['Postre'],45,'Fácil','Notas originales')", [id]);
    await db.query("insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind) values($1,$2,'none')", [id, ingredient]);
    await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)', [id, id + '/original.webp']);
    await db.exec('alter table public.recipes enable trigger recipe_publication_validation');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
    await db.exec('set role authenticated');
    await t.test('the original request reproduces SQLSTATE 22023 and leaves the recipe unchanged', async () => {
      await assert.rejects(save(id, { ...await read(), name: 'No debe guardarse' }), error => error.code === '22023' && /preparación/.test(error.message));
      assert.equal((await read()).name, 'Bizcocho de chocolate');
    });
    await t.test('a section save recovers a draft while preserving ingredients, notes and photos', async () => {
      await edit({ minutes: 50 });
      const saved = await read();
      assert.equal(saved.status, 'draft'); assert.equal(saved.minutes, 50); assert.equal(saved.pending, true);
      assert.equal(saved.annotations, 'Notas originales'); assert.deepEqual(saved.steps, []);
      assert.equal((await db.query('select count(*) as count from public.recipe_ingredients where recipe_id=$1', [id])).rows[0].count, 1);
      assert.equal((await db.query('select storage_path from public.recipe_photos where recipe_id=$1', [id])).rows[0].storage_path, id + '/original.webp');
    });
    await t.test('the recovered draft can be completed and then returned to testing', async () => {
      await edit({ steps: ['Mezclar y hornear.'] });
      assert.equal((await read()).status, 'draft');
      await db.query("update public.recipes set status='testing' where id=$1", [id]);
      await edit({ name: 'Bizcocho completado' });
      assert.equal((await read()).status, 'testing');
    });
    await t.test('complete testing recipes still reject removing required preparation and roll back atomically', async () => {
      await assert.rejects(edit({ steps: [] }), error => error.code === '22023');
      const saved = await read();
      assert.equal(saved.status, 'testing'); assert.deepEqual(saved.steps, ['Mezclar y hornear.']);
    });
  } finally { await db.close(); }
});
