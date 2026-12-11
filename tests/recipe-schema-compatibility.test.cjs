const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const schema = loadService('src/app/utils/recipe-schema.utils.ts', {});
const roles = loadService('src/app/utils/recipe-ingredients.utils.ts', {});
const amounts = loadService('src/app/utils/ingredient-amount.utils.ts', {});
const alternatives = loadService('src/app/utils/recipe-alternatives.utils.ts', {}, {}, { './ingredient-amount.utils': amounts });
const calendar = loadService('src/app/utils/scheduled-meal.utils.ts', {});
const id = 'aaaaaaaa-1111-4111-8111-111111111111';
const ingredientId = 'bbbbbbbb-1111-4111-8111-111111111111';
const missing = { code: 'PGRST200', details: "No relationship between 'recipes' and 'recipe_ingredient_alternatives'", message: 'Schema cache' };
const filters = { search: '', pending: 'all', sort: 'recent', mealType: '', difficulty: '' };

function setup() {
  const state = { calls: [], missing: true, missingTools: false, ambiguous: false, error: null, hold: null, payload: null };
  const row = { id, name: 'Arroz', minutes: 20, servings: 2, pending: false, meal_types: ['Plato'], rating: null,
    source_url: '', annotations: '', fitness: false, difficulty: null, tools: ['Horno', 'Batidora'], recipe_steps: [], recipe_photos: [], recipe_cuisine_types: [],
    recipe_ingredients: [{ ingredient_id: ingredientId, role: 'main', amount_kind: 'specific', amount_value: 100, amount_unit: 'g' }],
    matched_ingredients: [{ ingredient_id: ingredientId, ingredients: { name: 'Arroz' } }] };
  const client = { rpc(name, args) {
    if (name === 'save_recipe_optimized') { state.payload = args.p_recipe; return Promise.resolve({ data: [{ id, stats_changed: false }], error: null }); }
    return query();
  }, from() { return query(); } };
  function query() {
    const call = { select: '', signal: null }; state.calls.push(call);
    const builder = {
      select(value) { call.select = value; return this; }, returns() { return this; },
      eq() { return this; }, in() { return this; }, order() { return this; }, range() { return this; },
      limit() { return this; },
      abortSignal(value) { call.signal = value; return this; },
      maybeSingle() { return run(true); }, then(resolve, reject) { return run(false).then(resolve, reject); },
    };
    async function run(single) {
      const needsAlternatives = call.select.includes('recipe_ingredient_alternatives');
      const unavailable = state.missing && needsAlternatives, error = state.error, hold = state.hold;
      if (hold) await hold;
      call.signal?.throwIfAborted();
      if (state.missingTools && /\btools\b/.test(call.select)) {
        return { error: { code: '42703', message: 'column recipes.tools does not exist' }, data: null };
      }
      if (state.ambiguous && /\b(?:recipe_ingredients|ingredients)\(/.test(call.select)) {
        return { error: { code: 'PGRST201', message: 'More than one relationship was found' }, data: null };
      }
      if (error || unavailable) return { error: error ?? missing, data: null };
      const current = structuredClone(row);
      if (state.missingTools) delete current.tools;
      return { data: single ? current : [call.select.startsWith('*') ? current : { ...current, recipe_ingredients: [{ count: 1 }] }], count: 1, error: null };
    }
    return builder;
  }
  const injections = { AuthService: { user: () => ({ id: 'editor' }), canEdit: () => true, requireEditor: async () => {} },
    CacheService: { get: () => null, set() {}, remove() {} }, LoadingService: { run: fn => fn() } };
  const modules = { '../utils/recipe-schema.utils': schema, '../utils/recipe-ingredients.utils': roles,
    '../utils/recipe-alternatives.utils': alternatives, '../utils/ingredient-amount.utils': amounts,
    '../utils/search.utils': { MIN_SEARCH_LENGTH: 2 }, '../../environments/environment': { environment: { supabaseUrl: 'test' } } };
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', injections, {}, modules);
  const service = new RecipeService({ configured: true, requireClient: () => client }, {}, {});
  const { ScheduledMealService } = loadService('src/app/services/scheduled-meal.service.ts', { ...injections, SupabaseService: { requireClient: () => client } }, {}, {
    '../utils/recipe-schema.utils': schema, '../utils/scheduled-meal.utils': calendar,
  });
  return { service, planning: new ScheduledMealService(), state };
}

test('recipe lists recover from a missing alternatives migration and keep ingredient filters and cancellation', async () => {
  const { service, state } = setup(); const signal = new AbortController().signal;
  const page = await service.getBatch({ ...filters, ingredientIds: [ingredientId] }, 0, 20, signal);
  assert.equal(page.items.length, 1); assert.equal(page.items[0].matchedIngredients[0].id, ingredientId);
  assert.equal(state.calls.length, 2); assert.equal(service.alternativesAvailable(), false);
  assert.ok(state.calls.every(call => call.signal === signal));
  assert.ok(!state.calls[1].select.includes('recipe_ingredient_alternatives'));
  await service.getBatch(filters); assert.equal(state.calls.length, 3);
  assert.ok(!state.calls[2].select.includes('recipe_ingredient_alternatives'));
});

test('parallel detail and planning-card requests both retry when the alternatives relation is absent', async () => {
  const { service, state } = setup(); let release; state.hold = new Promise(resolve => { release = resolve; });
  const detail = service.loadRecipe(id), cards = service.getCardsByIds([id]);
  release();
  const [recipe, values] = await Promise.all([detail, cards]);
  assert.equal(recipe.name, 'Arroz'); assert.equal(recipe.ingredientAmounts[ingredientId].value, 100);
  assert.equal(recipe.ingredientRoles[ingredientId], 'main'); assert.equal(values[0].id, id);
  assert.equal(state.calls.length, 4);
});

test('planning summaries remain readable without the optional alternatives relationship', async () => {
  const { planning, state } = setup(); const result = await planning.recipeSummaries([id]);
  assert.equal(result[id].name, 'Arroz'); assert.equal(result[id].hasAlternatives, false);
  assert.equal(state.calls.length, 2);
  await planning.recipeSummaries([id]); assert.equal(state.calls.length, 3);
});

test('list, detail and planning cards use explicit foreign keys after alternatives add another relationship', async () => {
  const { service, state } = setup(); state.missing = false; state.ambiguous = true;
  const page = await service.getBatch(filters);
  const recipe = await service.loadRecipe(id);
  const cards = await service.getCardsByIds([id]);
  const matches = await service.getBatch({ ...filters, ingredientIds: [ingredientId] });
  assert.equal(page.items.length, 1); assert.equal(recipe.name, 'Arroz'); assert.equal(cards.length, 1);
  assert.equal(service.alternativesAvailable(), true);
  assert.ok(state.calls.every(call => call.select.includes('recipe_ingredients!recipe_ingredients_recipe_id_fkey(')));
  assert.equal(matches.items[0].matchedIngredients[0].id, ingredientId);
  assert.ok(state.calls.filter(call => call.select.includes('matched_ingredients:')).every(call => call.select.includes('ingredients!recipe_ingredients_ingredient_id_fkey(name)')));
  assert.ok(state.calls.filter(call => call.select.includes('alternative_count:')).every(call => !/\bingredients!/.test(call.select)));
});

test('compatibility saves omit unseen alternatives and never silently accept configured alternatives', async () => {
  const { service, state } = setup(); const recipe = await service.loadRecipe(id);
  await service.update(id, { ...recipe, name: 'Editada', ingredientAlternatives: {} });
  assert.equal(Object.hasOwn(state.payload, 'ingredientAlternatives'), false);
  await assert.rejects(service.update(id, { ...recipe, ingredientAlternatives: { [ingredientId]: [{ ingredientId: id, amount: null }] } }), /20261201000400/);
});

test('a first save from cached data verifies schema support before accepting alternatives', async () => {
  const { service, state } = setup();
  await assert.rejects(service.update(id, { id, name: 'Receta en caché', ingredientIds: [ingredientId],
    ingredientAlternatives: { [ingredientId]: [{ ingredientId: id, amount: null }] } }), /20261201000400/);
  assert.equal(state.payload, null); assert.equal(service.alternativesAvailable(), false);
  assert.equal(state.calls.length, 1);
});

test('network, permission and unrelated schema errors are still reported instead of hidden', async () => {
  for (const error of [{ code: '42501', message: 'Denied' }, { code: 'PGRST200', details: 'Missing recipe_photos' }, new Error('Offline')]) {
    const { service, state } = setup(); state.error = error;
    await assert.rejects(service.getBatch(filters), caught => caught === error);
    assert.equal(state.calls.length, 1); assert.equal(service.alternativesAvailable(), true);
  }
});

test('tools are read on list cards, planning cards and recipe details and included in saves', async () => {
  const { service, state } = setup(); state.missing = false;
  for (const recipe of [(await service.getBatch(filters)).items[0], (await service.getCardsByIds([id]))[0], await service.loadRecipe(id)]) {
    assert.deepEqual(Array.from(recipe.tools), ['Horno', 'Batidora']);
  }
  const recipe = await service.loadRecipe(id);
  await service.update(id, { ...recipe, tools: ['Olla', 'Sartén'] });
  assert.deepEqual(Array.from(state.payload.tools), ['Olla', 'Sartén']);
  await service.update(id, { ...recipe, tools: [] });
  assert.equal(state.payload.tools.length, 0);
});

test('unmigrated tools and alternatives never block concurrent recipe lists, ingredient filters or cards', async () => {
  const { service, state } = setup(); state.missingTools = true;
  const signal = new AbortController().signal;
  const [page, cards] = await Promise.all([
    service.getBatch({ ...filters, ingredientIds: [ingredientId] }, 0, 20, signal), service.getCardsByIds([id], signal),
  ]);
  assert.equal(page.items.length, 1); assert.equal(cards.length, 1);
  assert.equal(page.items[0].matchedIngredients[0].id, ingredientId);
  assert.equal(page.items[0].tools.length, 0);
  assert.equal(service.toolsAvailable(), false); assert.equal(service.alternativesAvailable(), false);
  assert.ok(state.calls.every(call => call.signal === signal));
  await service.getBatch(filters);
  assert.ok(!state.calls.at(-1).select.includes('tools'));
});

test('details detect old schemas and empty tools are omitted while configured tools require the migration', async () => {
  const { service, state } = setup(); state.missing = false; state.missingTools = true;
  const recipe = await service.loadRecipe(id);
  assert.equal(service.toolsAvailable(), false); assert.equal(recipe.tools.length, 0);
  await service.update(id, { ...recipe, tools: [] });
  assert.equal(Object.hasOwn(state.payload, 'tools'), false);
  await assert.rejects(service.update(id, { ...recipe, tools: ['Horno'] }), /20261204000100/);
});

test('a save from cached data probes tools support before attempting to save selected tools', async () => {
  const { service, state } = setup(); state.missingTools = true;
  await assert.rejects(service.update(id, { name: 'Receta', ingredientIds: [ingredientId], tools: ['Horno'] }), /20261204000100/);
  assert.equal(state.payload, null); assert.equal(service.toolsAvailable(), false);
  assert.equal(state.calls.length, 1);
});

test('only missing tools columns activate the tools compatibility path', () => {
  assert.equal(schema.missingRecipeTools({ code: '42703', message: 'column search_recipes_by_ingredients.tools does not exist' }), true);
  assert.equal(schema.missingRecipeTools({ code: 'PGRST204', message: "Could not find the 'tools' column of 'recipes' in the schema cache" }), true);
  for (const error of [{ code: '42501', message: 'recipes.tools access denied' }, { code: '42703', message: 'column other.tools does not exist' }, { code: '42703', message: 'column recipes.name does not exist' }]) {
    assert.equal(schema.missingRecipeTools(error), false);
  }
});
