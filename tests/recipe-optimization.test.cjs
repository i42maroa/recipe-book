const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService: load, memoryStorage } = require('./helpers/load-service.cjs');
const loadService = (file, injections, ...args) => load(file, { AuthService: { user: () => ({ id: 'admin' }), canEdit: () => true }, ...injections }, ...args);

const id = '67c2c188-5725-471f-8bac-74d81adfad96';
const base = { name: 'Arroz', minutes: 20, servings: 2, pending: true, mealTypes: ['Plato'], rating: null, sourceUrl: '', annotations: '', fitness: false, steps: ['Cocinar'], ingredientIds: ['ingredient'], ingredientAmounts: {}, cuisineTypes: [], photos: [] };
const photo = { id: 'photo-1', storagePath: `${id}/one.jpg`, url: 'https://storage/one.jpg', position: 1, altText: 'Foto de arroz' };
const filters = { search: '', pending: 'all', sort: 'recent', mealType: '', difficulty: '' };
const ingredientRoles = loadService('src/app/utils/recipe-ingredients.utils.ts', {});
const alternativeAmounts = loadService('src/app/utils/ingredient-amount.utils.ts', {});
const alternativeUtils = loadService('src/app/utils/recipe-alternatives.utils.ts', {}, {}, { './ingredient-amount.utils': alternativeAmounts });

function ingredientUsageSetup() {
  const state={rows:[],calls:[],cap:2,count:true,errorAt:null,emptyAt:null};
  const amounts=loadService('src/app/utils/ingredient-amount.utils.ts',{});
  const client={from(table){assert.equal(table,'recipes');const call={};state.calls.push(call);return {
    select(columns,options){call.columns=columns;call.options=options;return this;},
    eq(field,value){assert.equal(field,'recipe_ingredients.ingredient_id');call.ingredientId=value;return this;},
    order(field){(call.order??=[]).push(field);return this;},range(from,to){call.range=[from,to];return this;},returns(){return this;},
    then(resolve){const offset=call.range[0];resolve({data:state.emptyAt===offset?[]:state.rows.slice(offset,offset+state.cap),count:state.count&&call.options?.count==='exact'?state.rows.length:null,error:state.errorAt===offset?Error('Related recipes failed'):null});},
  };}};
  const {RecipeService}=loadService('src/app/services/recipe.service.ts',{}, {},{'../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}), '../../environments/environment':{environment:{supabaseUrl:'test'}},'../utils/ingredient-amount.utils':amounts});
  return {state,service:new RecipeService({configured:true,requireClient:()=>client},{},{})};
}

test('ingredient detail reads recipe names, meal types and exact ingredient amounts, preserving equivalents and missing quantities',async()=>{
  const {state,service}=ingredientUsageSetup();const ingredientId=id;
  state.rows=[{id:'grams',name:'Arroz',meal_types:['Plato'],recipe_ingredients:[{ingredient_id:'other',amount_kind:'specific',amount_value:999,amount_unit:'ml'},{ingredient_id:ingredientId,amount_kind:'specific',amount_value:'250',amount_unit:'g'}]},
    {id:'units',name:'Ensalada',meal_types:['Entrante','Plato'],recipe_ingredients:[{ingredient_id:ingredientId,amount_kind:'specific',amount_value:'2',amount_unit:'pieza',amount_base_unit:'g',amount_unit_quantity:'150'}]},
    {id:'spice',name:'Salsa',meal_types:[],recipe_ingredients:[{ingredient_id:ingredientId,amount_kind:'spoon',amount_value:'1.5'}]},
    {id:'none',name:'Sin cantidad',meal_types:null,recipe_ingredients:[{ingredient_id:ingredientId,amount_kind:'none',amount_value:null,amount_unit:null}]}];
  const result=await service.getForIngredient(ingredientId.toUpperCase());
  assert.deepEqual(JSON.parse(JSON.stringify(result)),[
    {id:'grams',name:'Arroz',mealTypes:['Plato'],ingredientAmount:{kind:'specific',value:250,unit:'g'}},
    {id:'units',name:'Ensalada',mealTypes:['Entrante','Plato'],ingredientAmount:{kind:'specific',value:2,unit:'pieza',baseUnit:'g',unitQuantity:150}},
    {id:'spice',name:'Salsa',mealTypes:[],ingredientAmount:{kind:'spoon',value:1.5}},
    {id:'none',name:'Sin cantidad',mealTypes:[],ingredientAmount:null},
  ]);
  assert.ok(state.calls.every(call=>call.ingredientId===ingredientId&&call.columns.includes('meal_types')&&call.columns.includes('amount_base_unit,amount_unit_quantity')&&!call.columns.includes('minutes')&&!call.columns.includes('*')));
  assert.deepEqual(state.calls.map(call=>call.range),[[0,199],[2,201]]);assert.deepEqual(state.calls[0].order,['name','id']);
});

test('ingredient recipe usage traverses API caps without a count and does not return partial quantities on a later failure',async()=>{
  const {state,service}=ingredientUsageSetup();state.count=false;
  state.rows=Array.from({length:5},(_,index)=>({id:String(index),name:'Receta '+index,recipe_ingredients:[{ingredient_id:id,amount_kind:'specific',amount_value:100+index,amount_unit:'ml'}]}));
  const result=await service.getForIngredient(id);assert.equal(result.length,5);assert.equal(result[4].ingredientAmount.value,104);assert.deepEqual(state.calls.map(call=>call.range[0]),[0,2,4,5]);
  state.calls=[];state.errorAt=2;await assert.rejects(service.getForIngredient(id),/Related recipes failed/);
  state.errorAt=null;state.count=true;state.emptyAt=2;await assert.rejects(service.getForIngredient(id),/han cambiado/);
});

test('an ingredient unused by any recipe returns an empty related list',async()=>{
  const {state,service}=ingredientUsageSetup();assert.deepEqual(Array.from(await service.getForIngredient(id)),[]);assert.equal(state.calls.length,1);
});

test('unfiltered catalogue pages load counts without downloading ingredient or alternative names', async () => {
  let requests = 0;
  const builder = {
    select(columns) {
      assert.ok(columns.includes('recipe_ingredients!recipe_ingredients_recipe_id_fkey(count)'));
      assert.ok(columns.includes('alternative_count:recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(count)'));
      assert.ok(!columns.includes('matched_ingredients'));
      assert.ok(!columns.includes('alternative_ingredient_id'));
      assert.ok(!/\bingredients!/.test(columns));
      assert.ok(!columns.includes('recipe_steps'));
      return this;
    },
    order() { return this; }, range() { return this; }, returns() { return this; },
    then(resolve) { resolve({ data: [{ id: 'recipe', recipe_ingredients: [{ count: 2 }], alternative_count: [{ count: 3 }] }], count: 1, error: null }); },
  };
  const client = { from() { requests++; return builder; }, rpc() { assert.fail('No ingredient filter was requested'); } };
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}), '../../environments/environment': { environment: { supabaseUrl: 'test' } },
    '../utils/search.utils': { MIN_SEARCH_LENGTH: 2 },
  });
  const service = new RecipeService({ configured: true, requireClient: () => client }, {}, {});
  const page = await service.getBatch(filters);
  assert.equal(requests, 1);
  assert.equal(page.items[0].ingredientCount, 2);
  assert.equal(page.items[0].hasAlternatives, true);
  assert.equal(page.items[0].matchedIngredients.length, 0);
});

test('profile cards retain photos and alternative availability using aggregate queries', async () => {
  const selections = [];
  const query = { select(value) { selections.push(value); return this; }, in() { return this; }, returns() { return this; },
    then(resolve) { resolve({ data: [{ id, created_at: '2026-12-01T10:00:00Z', recipe_ingredients: [{ count: 2 }], alternative_count: [{ count: 0 }], recipe_photos: [] },
      { id: 'other', recipe_ingredients: [{ count: 5 }], alternative_count: [{ count: 2 }], recipe_photos: [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }] }], error: null }); } };
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}),
    '../../environments/environment': { environment: { supabaseUrl: 'test' } },
  });
  const client = { from: () => query };
  const service = new RecipeService({ configured: true, requireClient: () => client }, {}, { signedUrls: async paths => new Map(paths.map(path => [path, 'https://storage/' + path])) });
  const cards = await service.getCardsByIds([id, 'other']);
  assert.deepEqual(Array.from(cards, card => card.hasAlternatives), [false, true]);
  assert.equal(cards[1].photos[0].url, 'https://storage/' + photo.storagePath);
  assert.equal(cards[0].createdAt, '2026-12-01T10:00:00Z');
  assert.equal(selections.length, 1);
  assert.ok(selections[0].includes('alternative_count:'));
  assert.ok(selections[0].includes('created_at'));
  for (const field of ['matched_ingredients', 'alternative_ingredient_id', 'amount_value']) assert.ok(!selections[0].includes(field));
  assert.ok(!/\bingredients!/.test(selections[0]));
});

test('ingredient searches still display matches against recipe alternatives', async () => {
  const queries = [];
  const query = { select(value) { queries.push(value); return this; }, returns() { return this; }, range() { return this; },
    then(resolve) { resolve({ data: [{ id, recipe_ingredients: [{ count: 2 }], matched_ingredients: [{ ingredient_id: 'milk', ingredients: { name: 'Leche' } }],
      recipe_ingredient_alternatives: [{ alternative_ingredient_id: 'oat', ingredients: { name: 'Avena' } }] }], count: 1, error: null }); } };
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}),
    '../../environments/environment': { environment: { supabaseUrl: 'test' } },
  });
  const service = new RecipeService({ configured: true, requireClient: () => ({ rpc: () => query }) }, {}, {});
  const page = await service.getBatch({ ...filters, ingredientIds: ['oat'] });
  assert.deepEqual(JSON.parse(JSON.stringify(page.items[0].matchedIngredients)), [{ id: 'oat', name: 'Avena' }]);
  assert.equal(page.items[0].hasAlternatives, true);
  assert.ok(queries[0].includes('ingredients!recipe_ingredients_ingredient_id_fkey(name)'));
  assert.ok(queries[0].includes('ingredients!recipe_ingredient_alternatives_alternative_ingredient_id_fkey(name)'));
  assert.ok(!queries[0].includes('alternative_count:'));
});

test('ingredient search preserves server ranking, pagination, other filters and cancellation', async () => {
  const calls = [];
  const signal = new AbortController().signal;
  const builder = {
    select(value) {
      assert.ok(value.includes('recipe_ingredients!recipe_ingredients_recipe_id_fkey(count)'));
      assert.ok(value.includes('matched_ingredients:recipe_ingredients!recipe_ingredients_recipe_id_fkey(ingredient_id,ingredients!recipe_ingredients_ingredient_id_fkey(name))'));
      return this;
    },
    returns() { return this; },
    in() { assert.fail('Embedded filters on this RPC produce PostgreSQL error 42703; match tags locally'); },
    ilike(...args) { calls.push(['ilike', ...args]); return this; },
    eq(...args) { calls.push(['eq', ...args]); return this; },
    contains(...args) { calls.push(['contains', ...args]); return this; },
    abortSignal(value) { assert.equal(value, signal); return this; },
    range(...args) { calls.push(['range', ...args]); return this; },
    order() { assert.fail('The client must preserve the ranking returned by SQL'); },
    then(resolve) { resolve({ data: [
      { id: 'first', recipe_ingredients: [{ count: 7 }], matched_ingredients: [
        { ingredient_id: 'tomato', ingredients: { name: 'Tomate' } },
        { ingredient_id: 'rice', ingredients: { name: 'Arroz' } },
      ] },
      { id: 'second', recipe_ingredients: [{ count: 5 }], matched_ingredients: [
        { ingredient_id: 'tomato', ingredients: { name: 'Tomate' } },
        { ingredient_id: 'lettuce', ingredients: { name: 'Lechuga' } },
        { ingredient_id: 'salt', ingredients: { name: 'Sal' } },
        { ingredient_id: 'missing', ingredients: null },
      ] },
    ], count: 25, error: null }); },
  };
  const client = {
    rpc(name, args, options) { calls.push(['rpc', name, args, options]); return builder; },
    from() { assert.fail('Ingredient filtering must happen on the server before pagination'); },
  };
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}), '../../environments/environment': { environment: { supabaseUrl: 'test' } },
    '../utils/search.utils': { MIN_SEARCH_LENGTH: 2 },
  });
  const service = new RecipeService({ configured: true, requireClient: () => client }, {}, {});
  const batch = await service.getBatch({ ...filters, ingredientIds: ['tomato', 'lettuce', 'tomato'], sort: 'rating', search: '100%', pending: 'pending', mealType: 'Plato', difficulty: 'Fácil' }, 20, 10, signal);
  assert.equal(batch.total, 25);
  assert.equal(batch.offset, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(batch.items.map(card => ({ count: card.ingredientCount, matches: card.matchedIngredients })))), [
    { count: 7, matches: [{ id: 'tomato', name: 'Tomate' }] },
    { count: 5, matches: [{ id: 'tomato', name: 'Tomate' }, { id: 'lettuce', name: 'Lechuga' }] },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['rpc', 'search_recipes_filtered', { p_ingredient_ids: ['tomato', 'lettuce'], p_sort: 'rating', p_search: '100%', p_status: 'testing', p_meal_type: 'Plato', p_difficulty: 'Fácil', p_time: '' }, { count: 'exact' }],
    ['ilike', 'name', '%100\\%%'], ['eq', 'status', 'testing'], ['contains', 'meal_types', ['Plato']], ['eq', 'difficulty', 'Fácil'], ['range', 20, 29],
  ]);
});

test('multiple categories match any selection before counting and pagination, including ingredient searches', async () => {
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}),
    '../../environments/environment': { environment: { supabaseUrl: 'test' } },
  });
  const rows = [
    { id: 'both', name: 'Ambas', meal_types: ['Plato', 'Postre'] },
    { id: 'dessert', name: 'Postre', meal_types: ['Postre'] },
    { id: 'main', name: 'Plato', meal_types: ['Plato'] },
    { id: 'breakfast', name: 'Desayuno', meal_types: ['Desayuno'] },
  ];
  for (const ingredientIds of [[], ['tomato']]) {
    const calls = [];
    const build = () => {
      let matches = rows, offset = 0, end = 1;
      return {
        select() { return this; }, returns() { return this; }, eq() { return this; }, order() { return this; },
        overlaps(field, values) {
          assert.equal(field, 'meal_types'); calls.push('filter');
          matches = matches.filter(row => row.meal_types.some(type => values.includes(type))); return this;
        },
        contains() { assert.fail('Multiple categories must match any selected category'); },
        range(start, last) { calls.push('range'); offset = start; end = last; return this; },
        then(resolve) { resolve({ data: matches.slice(offset, end + 1), count: matches.length, error: null }); },
      };
    };
    const client = { from: build, rpc(name, args) {
      assert.equal(name, 'search_recipes_filtered'); assert.equal(args.p_meal_type, null); return build();
    } };
    const service = new RecipeService({ configured: true, requireClient: () => client }, {}, {});
    const selected = { ...filters, mealType: ['Plato', 'Postre', 'Plato'], ingredientIds };
    const first = await service.getBatch(selected, 0, 2);
    assert.equal(first.total, 3); assert.deepEqual(Array.from(first.items, row => row.id), ['both', 'dessert']);
    const second = await service.getBatch(selected, 2, 2);
    assert.equal(second.total, 3); assert.deepEqual(Array.from(second.items, row => row.id), ['main']);
    assert.deepEqual(calls, ['filter', 'range', 'filter', 'range']);
  }
});

test('clock filters include the selected maximum, exclude unknown durations and filter counts before pagination with or without ingredients', async () => {
  const { RecipeService } = loadService('src/app/services/recipe.service.ts', {}, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}),
    '../utils/recipe-filters.utils': loadService('src/app/utils/recipe-filters.utils.ts', {}),
    '../../environments/environment': { environment: { supabaseUrl: 'test' } },
  });
  const durations = [null, 14, 15, 29, 30, 44, 45, 46, 60, 61, 120, 121];
  for (const ingredientIds of [[], ['tomato']]) {
    for (const [time, expected] of [['', durations], ['under-15', [14, 15]], ['under-30', [14, 15, 29, 30]], ['under-45', [14, 15, 29, 30, 44, 45]], ['over-60', [14, 15, 29, 30, 44, 45, 46, 60]], ['under-120', [14, 15, 29, 30, 44, 45, 46, 60, 61, 120]]]) {
      const calls = [];
      let matches = durations, offset = 0, end = 1;
      const builder = {
        select() { return this; }, returns() { return this; }, order() { return this; },
        lte(field, value) { assert.equal(field, 'minutes'); calls.push('filter'); matches = matches.filter(minutes => minutes !== null && minutes <= value); return this; },
        range(from, to) { calls.push('range'); offset = from; end = to; return this; },
        then(resolve) { resolve({ data: matches.slice(offset, end + 1).map(minutes => ({ id: String(minutes), minutes })), count: matches.length, error: null }); },
      };
      const client = { from: () => { assert.equal(ingredientIds.length, 0); return builder; }, rpc: (_name, args) => { assert.equal(ingredientIds.length, 1); assert.equal(args.p_time, ''); return builder; } };
      const service = new RecipeService({ configured: true, requireClient: () => client }, {}, {});
      const batch = await service.getBatch({ ...filters, time, ingredientIds }, 0, 2);
      assert.deepEqual(Array.from(batch.items, card => card.minutes), expected.slice(0, 2));
      assert.equal(batch.total, expected.length);
      assert.deepEqual(calls, time ? ['filter', 'range'] : ['range']);
    }
  }
});
const clone = (value) => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

const { LoadingService } = loadService('src/app/services/loading.service.ts', {});
const photoUtils = loadService('src/app/utils/photo-upload.utils.ts', {});

function setup() {
  let now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const { CacheService } = loadService('src/app/services/cache.service.ts', { DOCUMENT: { defaultView: { localStorage: memoryStorage() } } }, { Date: Clock });
  const cache = new CacheService();
  const state = { calls: [], lastPattern: null, lastRatingArgs: null, allowEdit: true, failRate: false, rows: new Map([[id, clone(base)]]), photos: new Map([[id, []]]), nextRead: null, nextBatch: null, nextStats: null, failUpload: false, failStats: false, failSave: false };
  Object.assign(state, { cleanup: new Set(), removedPaths: [], failDelete: false, failPhotoSync: false, lostPhotoReply: false, failCleanup: false });
  const notifications = { errors: [], successes: [], success(message) { this.successes.push(message); }, error(message) { this.errors.push(message); } };
  const auth = { user: () => ({ id: 'admin' }), canEdit: () => true, requireEditor: async () => { state.calls.push('permission'); if (!state.allowEdit) throw Error('Not allowed'); } };
  function row(recipeId) {
    const recipe = state.rows.get(recipeId);
    return recipe ? { id: recipeId, name: recipe.name, minutes: recipe.minutes, servings: recipe.servings, pending: recipe.pending,
      status: recipe.status, updated_at: recipe.version ?? '2026-12-11T12:00:00.123456Z', rating_count: recipe.ratingCount, meal_types: recipe.mealTypes, rating: recipe.rating, source_url: recipe.sourceUrl, annotations: recipe.annotations,
      fitness: recipe.fitness, difficulty: null, tools: recipe.tools ?? [], recipe_ingredients: recipe.ingredientIds.map((ingredient_id) => ({ ingredient_id, role: recipe.ingredientRoles?.[ingredient_id] ?? 'main', amount_kind: 'none', amount_value: null, amount_unit: null })),
      recipe_steps: recipe.steps.map((description, index) => ({ description, position: index + 1, ...recipe.stepDetails?.[index] })), recipe_cuisine_types: [], recipe_photos: clone(state.photos.get(recipeId) ?? []),
    } : null;
  }
  const client = {
    rpc: async (name, args) => {
      state.calls.push(name);
      if (name === 'set_recipe_publication') {
        state.publicationArgs = clone(args);
        if (state.failPublish) return { error: Error('Publication rejected') };
        if (args.p_status === 'published') assert.ok((state.photos.get(args.p_id) ?? []).length, 'Photos must be committed before publication');
        state.rows.get(args.p_id).status = args.p_status;
        state.rows.get(args.p_id).pending = args.p_status !== 'published';
        return { error: null };
      }
      if (name === 'delete_recipe_with_photos') {
        if (state.failDelete) return { error: Error('Delete rejected') };
        for (const photo of state.photos.get(args.p_id) ?? []) state.cleanup.add(photo.storage_path);
        state.rows.delete(args.p_id); state.photos.delete(args.p_id);
        return { data: args.p_id, error: null };
      }
      if (name === 'sync_recipe_photos') {
        if (state.missingPhotoRpc) return { error: { code: 'PGRST202', message: 'Could not find the function public.sync_recipe_photos in the schema cache' } };
        if (state.failPhotoSync) return { error: Error('Photo transaction rejected') };
        const previous = state.photos.get(args.p_recipe_id) ?? [];
        const retained = new Set(args.p_photos.map(photo => photo.storage_path));
        for (const photo of previous) if (!retained.has(photo.storage_path)) state.cleanup.add(photo.storage_path);
        state.photos.set(args.p_recipe_id, clone(args.p_photos).map((photo, index) => ({ ...photo, id: photo.id ?? `added-photo-${index}` })));
        return state.lostPhotoReply ? { error: Error('Response lost after commit') } : { data: null, error: null };
      }
      if (name === 'get_recipe_stats' && state.nextStats) { const next = state.nextStats; state.nextStats = null; return next(); }
      if (name === 'get_recipe_stats') {
        const rows = [...state.rows.values()];
        const status = recipe => recipe.status ?? (recipe.pending ? 'testing' : 'published');
        return state.failStats ? { error: Error('Counters unavailable') } : { data: [{
          total: rows.length, pending: rows.filter(recipe => status(recipe) === 'testing').length,
          draft: rows.filter(recipe => status(recipe) === 'draft').length, done: rows.filter(recipe => status(recipe) === 'published').length,
        }], error: null };
      }
      assert.ok(['save_recipe_optimized', 'save_recipe_with_steps'].includes(name));
      if (state.failSave) return { error: state.failSave === true ? Error('Save rejected') : state.failSave };
      const savedId = args.p_id ?? 'new-recipe';
      const old = state.rows.get(savedId);
      const changed = !old || old.pending !== args.p_recipe.pending;
      state.rows.set(savedId, clone(args.p_recipe));
      return { data: [{ id: savedId, stats_changed: changed, version: '2026-12-11T12:00:00.123456Z' }], error: null };
    },
    from: (table) => {
      let recordId, deletion = false, inserts, selection, selectedIds, selectedPaths, pathField;
      const builder = {
        select(value) { selection = value; return this; }, eq(_field, value) { recordId = value; return this; }, returns() { return this; },
        in(field, values) { if (field === 'storage_path' || field === 'thumbnail_storage_path') { selectedPaths = values; pathField = field; return this; } assert.equal(field, 'id'); selectedIds = values; state.lastCardIds = values; return this; },
        order() { return this; }, range() { return this; }, limit() { return this; },
        ilike(field, pattern) { assert.equal(field, 'name'); state.lastPattern = pattern; return this; },
        delete() { deletion = true; return this; }, insert(values) { inserts = values; return this; },
        maybeSingle() { return run(true); }, then(resolve, reject) { return run(false).then(resolve, reject); },
      };
      async function run(single) {
        state.calls.push(`${table}:${deletion ? 'delete' : inserts ? 'insert' : single ? 'detail' : recordId ? 'read' : 'batch'}`);
        if (table === 'recipe_photo_cleanup') {
          if (deletion) for (const path of selectedPaths ?? []) state.cleanup.delete(path);
          return { data: [...state.cleanup].slice(0, 100).map(storage_path => ({ storage_path })), error: null };
        }
        if (table === 'recipes') {
          if (deletion) {
            const existed = state.rows.delete(recordId);
            return { data: existed ? [{ id: recordId }] : [], error: null };
          }
          if (single && state.nextRead) { const next = state.nextRead; state.nextRead = null; return next(); }
          if (!single && state.nextBatch) { const next = state.nextBatch; state.nextBatch = null; return next(); }
          if (!single) {
            assert.ok(selection.includes('recipe_ingredients!recipe_ingredients_recipe_id_fkey(count)'));
            for (const field of ['recipe_steps', 'amount_value', 'annotations', 'source_url']) assert.ok(!selection.includes(field));
          }
          return { data: single ? row(recordId) : [...state.rows.keys()].filter(id => !selectedIds || selectedIds.includes(id)).map((id) => ({ ...row(id), recipe_ingredients: [{ count: state.rows.get(id).ingredientIds.length }] })), count: state.rows.size, error: null };
        }
        assert.equal(table, 'recipe_photos');
        if (selectedPaths) return { data: [...state.photos.values()].flat().filter(photo => selectedPaths.includes(photo[pathField])), error: null };
        if (deletion) state.photos.set(recordId, []);
        else if (inserts) for (const value of inserts) {
          const previous = state.photos.get(value.recipe_id) ?? [];
          state.photos.set(value.recipe_id, [...previous, { ...value, id: value.id ?? `photo-${previous.length + 1}` }]);
        }
        return { data: clone(state.photos.get(recordId) ?? []), error: null };
      }
      return builder;
    },
    storage: { from: () => ({
      createSignedUrls: async paths => ({ data: paths.map(path => ({ path, signedUrl: 'https://storage/' + path })), error: null }),
      upload: async () => { state.calls.push('storage:upload'); return { error: state.failUpload ? Error('Upload failed') : null }; },
      remove: async (paths) => { state.calls.push('storage:remove'); if (state.failCleanup) return { error: Error('Storage unavailable') }; state.removedPaths.push(...paths); return { error: null }; },
    }) },
  };
  const supabase = { configured: true, requireClient: () => client };
  const { RecipePhotoService } = loadService('src/app/services/recipe-photo.service.ts', { AuthService: auth, NotificationService: notifications }, { crypto: require('node:crypto').webcrypto }, { '../utils/photo-upload.utils': photoUtils });
  const photoService = new RecipePhotoService(supabase);
  const { RecipeService, RecipeSaveError } = loadService('src/app/services/recipe.service.ts', { AuthService: auth, CacheService: cache, LoadingService: new LoadingService() }, {}, {
    '../utils/recipe-schema.utils': loadService('src/app/utils/recipe-schema.utils.ts', {}), '../../environments/environment': { environment: { supabaseUrl: 'https://test.supabase.co', recipeDetailCacheTtlMs: 60000, recipeStatsCacheTtlMs: 60000 } },
    '../utils/search.utils': { MIN_SEARCH_LENGTH: 2 },
    '../utils/ingredient-amount.utils': { mapIngredientAmounts: () => ({}) },
    '../utils/recipe-ingredients.utils': ingredientRoles,
    '../utils/recipe-alternatives.utils': alternativeUtils,
  });
  const service = new RecipeService(supabase, notifications, photoService);
  const { FormService } = loadService('src/app/services/form.service.ts', { AuthService: auth, Router: { navigate: async commands => { state.navigation = commands; return true; } } }, {}, { './recipe.service': { RecipeService, RecipeSaveError } });
  const forms = new FormService(service, notifications);
  return { service, photoService, forms, cache, state, row, notifications, advance: (ms) => { now += ms; }, clear: () => { state.calls.length = 0; } };
}

test('preparation titles and durations persist through the dedicated save and later unrelated section edits', async () => {
  const { service, forms, state } = setup();
  const recipe = await service.loadRecipe(id);
  forms.openForm('recipe', recipe, 'preparation');
  const details = [{ title: 'Cocinar arroz', minutes: 15 }];
  await forms.saveRecipe({ ...base, stepDetails: details, photoFiles: [] });
  assert.ok(state.calls.includes('save_recipe_with_steps'));
  assert.deepEqual(clone(service.getById(id).stepDetails), details);
  await service.updateSection(service.getById(id), { name: 'Arroz nuevo' });
  assert.deepEqual(clone(service.getById(id).stepDetails), details);
  state.failSave = { code: 'PGRST202' };
  await assert.rejects(service.updateSection(service.getById(id), { name: 'No guardar' }), /20261222000100_recipe_step_details/);
});

test('editing recipe details refreshes the snapshot and preserves the other sections', async () => {
  const { service, forms, state, clear } = setup();
  const recipe = await service.loadRecipe(id);
  forms.openForm('recipe', recipe);
  let changes = 0; service.changes$.subscribe(() => { changes++; });
  clear();
  await forms.saveRecipe({ ...base, name: 'Arroz actualizado', pending: 'draft', photoFiles: [] });
  assert.deepEqual(state.calls, ['permission', 'recipes:detail', 'permission', 'save_recipe_optimized', 'recipes:detail']);
  assert.equal(service.getById(id).name, 'Arroz actualizado');
  assert.equal(changes, 2); // Initial BehaviorSubject value + one completed save.
});

test('recipe ingredient importance survives saving, detail reload and cache reuse', async () => {
  const { service, state, clear, advance } = setup();
  assert.equal((await service.loadRecipe(id)).ingredientRoles.ingredient, 'main');
  await service.update(id, { ...base, ingredientRoles: { ingredient: 'optional' } });
  assert.equal(state.rows.get(id).ingredientRoles.ingredient, 'optional');
  clear();
  assert.equal((await service.loadRecipe(id)).ingredientRoles.ingredient, 'optional');
  assert.equal(state.calls.length, 0);
  advance(60001);
  assert.equal((await service.loadRecipe(id)).ingredientRoles.ingredient, 'optional');
});

test('creating without photos makes 4 calls, including a single aggregate stats request', async () => {
  const { forms, state } = setup();
  forms.openForm('recipe');
  await forms.saveRecipe({ ...base, pending: 'published', photoFiles: [] });
  assert.deepEqual(state.calls, ['permission', 'save_recipe_optimized', 'recipes:detail', 'get_recipe_stats']);
  assert.equal(state.rows.size, 2);
  assert.equal(state.rows.get('new-recipe').status, 'draft');
  assert.deepEqual(state.rows.get('new-recipe').ingredientIds, []);
  assert.deepEqual(state.rows.get('new-recipe').steps, []);
  assert.deepEqual(Array.from(state.navigation), ['/recipes', 'new-recipe']);
});

test('ingredient, preparation, details and photo dialogs only change their own section', async () => {
  const { forms, service, state, clear } = setup();
  state.rows.get(id).status = 'draft';
  const edit = async (section, changes) => {
    forms.openForm('recipe', await service.loadRecipe(id), section);
    await forms.saveRecipe({ ...base, name: 'No cambiar', pending: 'published', ingredientIds: [], steps: [], tools: [], photos: [], photoFiles: [], ...changes });
  };
  await edit('ingredients', { ingredientIds: ['another'], ingredientRoles: { another: 'optional' }, ingredientAmounts: {}, ingredientAlternatives: {} });
  assert.equal(state.rows.get(id).name, 'Arroz');
  assert.deepEqual(state.rows.get(id).steps, ['Cocinar']);
  assert.deepEqual(state.rows.get(id).ingredientIds, ['another']);
  assert.equal(state.rows.get(id).status, 'draft');
  await edit('preparation', { steps: ['Mezclar'], tools: ['Horno'] });
  assert.deepEqual(state.rows.get(id).steps, ['Mezclar']);
  assert.deepEqual(state.rows.get(id).ingredientIds, ['another']);
  await edit('details', { name: 'Arroz actualizado' });
  assert.equal(state.rows.get(id).name, 'Arroz actualizado');
  assert.deepEqual(state.rows.get(id).steps, ['Mezclar']);
  assert.deepEqual(state.rows.get(id).tools, ['Horno']);
  const before = clone(state.rows.get(id)); clear();
  await edit('photos', { photoFiles: [new File(['image'], 'recipe.webp', { type: 'image/webp' })] });
  assert.deepEqual(state.rows.get(id), before);
  assert.equal(state.photos.get(id).length, 1);
  assert.ok(!state.calls.includes('save_recipe_optimized'));
  assert.equal(state.rows.get(id).status, 'draft');
});

test('section edits reject an outdated snapshot without overwriting newer changes', async () => {
  const { service, state, clear } = setup();
  const original = await service.loadRecipe(id);
  state.rows.get(id).name = 'Nombre nuevo'; state.rows.get(id).version = '2026-12-21T12:00:00Z';
  clear();
  await assert.rejects(service.updateSection(original, { name: 'Nombre antiguo' }), /ha cambiado/);
  assert.equal(state.rows.get(id).name, 'Nombre nuevo');
  assert.ok(!state.calls.includes('save_recipe_optimized'));
});

test('editing incomplete legacy testing recipes recovers a draft and preserves their other content', async () => {
  const { service, forms, state, notifications } = setup();
  state.rows.set(id, { ...clone(base), name: 'Bizcocho de chocolate', status: 'testing', steps: [], annotations: 'Notas originales' });
  state.photos.set(id, [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }]);
  const original = await service.loadRecipe(id);
  forms.openForm('recipe', original, 'ingredients');
  await forms.saveRecipe({ ...base, ingredientIds: ['ingredient', 'otra'], ingredientAmounts: {},
    ingredientRoles: { ingredient: 'main', otra: 'secondary' }, ingredientAlternatives: {}, photos: [], photoFiles: [] });
  const saved = state.rows.get(id);
  assert.equal(saved.status, 'draft'); assert.equal(saved.pending, true);
  assert.equal(saved.name, original.name); assert.equal(saved.annotations, original.annotations);
  assert.deepEqual(saved.steps, []); assert.deepEqual(saved.ingredientIds, ['ingredient', 'otra']);
  assert.equal(state.photos.get(id).length, 1);
  assert.equal(service.getById(id).status, 'draft');
  assert.ok(notifications.successes.some(message => /borrador/.test(message)));
  assert.deepEqual(notifications.errors, []);
});

test('completing an incomplete testing recipe retains testing and complete recipes are never silently demoted', async () => {
  const { service, state } = setup();
  state.rows.set(id, { ...clone(base), status: 'testing', steps: [] });
  const original = await service.loadRecipe(id);
  await service.updateSection(original, { steps: ['Preparar el bizcocho'] });
  assert.equal(state.rows.get(id).status, 'testing');
  assert.deepEqual(state.rows.get(id).steps, ['Preparar el bizcocho']);
  await service.updateSection(service.getById(id), { name: 'Receta completa' });
  assert.equal(state.rows.get(id).status, 'testing');
  await service.updateSection(service.getById(id), { steps: [] });
  // The original recipe was complete: retain its status so server validation
  // rejects removing required fields, rather than silently changing that status.
  assert.equal(state.rows.get(id).status, 'testing');
});

test('Supabase validation messages reach the user and failed saves preserve the open form and saved recipe', async () => {
  const { service, forms, state, notifications } = setup();
  const original = await service.loadRecipe(id), saved = clone(state.rows.get(id));
  const dialogs = []; forms.dialog$.subscribe(dialog => dialogs.push(dialog));
  forms.openForm('recipe', original, 'details');
  state.failSave = { code: '22023', message: 'Completa la preparación antes de pasar a Por probar.', details: null, hint: null };
  await forms.saveRecipe({ ...base, name: 'No debe guardarse', photos: [], photoFiles: [] });
  assert.deepEqual(state.rows.get(id), saved);
  assert.equal(notifications.errors.at(-1), state.failSave.message);
  assert.equal(dialogs.at(-1).recipeToEdit.id, original.id);
  assert.equal(forms.saving(), false);
});

test('drafts require ingredients and steps to enter testing, while publication additionally requires a photo', async () => {
  const { service, state, clear } = setup();
  state.rows.set(id, { ...clone(base), status: 'draft', ingredientIds: [], steps: [] });
  const draft = await service.loadRecipe(id); clear();
  await assert.rejects(service.advanceStatus(draft), error => /ingredientes/.test(error.message) && /pasos/.test(error.message));
  assert.equal(state.rows.get(id).status, 'draft'); assert.equal(state.calls.length, 0);
  await service.updateSection(draft, { ingredientIds: ['ingredient'], steps: ['Cocinar'] });
  clear(); await service.advanceStatus(service.getById(id));
  assert.equal(state.rows.get(id).status, 'testing');
  assert.equal(state.rows.get(id).pending, true);
  assert.ok(!state.calls.includes('save_recipe_optimized'));
  clear(); await assert.rejects(service.advanceStatus(service.getById(id)), /fotograf/);
  assert.equal(state.rows.get(id).status, 'testing'); assert.equal(state.calls.length, 0);
  await service.updatePhotos(service.getById(id), { originalPhotos: [], retainedPhotos: [], files: [new File(['image'], 'recipe.webp', { type: 'image/webp' })] });
  await service.advanceStatus(service.getById(id));
  assert.equal(state.rows.get(id).status, 'published');
  assert.equal(state.rows.get(id).pending, false);
});

test('cached details are reused across service calls and expiry triggers one shared request', async () => {
  const { service, state, clear, advance } = setup();
  await service.loadRecipe(id); clear();
  await service.loadRecipe(id); assert.equal(state.calls.length, 0);
  advance(60000);
  await Promise.all([service.loadRecipe(id), service.loadRecipe(id)]);
  assert.deepEqual(state.calls, ['recipes:detail']);
});

test('cards contain summary data and never seed the full detail cache', async () => {
  const { service, state, clear } = setup();
  const batch = await service.getBatch(filters);
  assert.equal(batch.items[0].ingredientCount, 1);
  for (const field of ['steps', 'annotations', 'sourceUrl', 'ingredientIds', 'ingredientAmounts']) assert.equal(field in batch.items[0], false);
  assert.equal(service.getById(id), undefined);
  clear();
  const recipe = await service.loadRecipe(id);
  assert.deepEqual(state.calls, ['recipes:detail']);
  assert.equal(recipe.steps[0], 'Cocinar');
});

test('loading additional batches reuses the total until filters or recipe revision change', async () => {
  const selections=[];
  const client={from(){const query={
    select(columns,options){selections.push(options);return this;},order(){return this;},range(){return this;},
    returns(){return this;},then(resolve){resolve({data:[{id:'one',recipe_ingredients:[{count:1}],recipe_photos:[]}],count:selections.at(-1)?.count==='exact'?50:null,error:null});}
  };return query;}};
  const {RecipeService}=loadService('src/app/services/recipe.service.ts',{}, {},{
    '../utils/recipe-schema.utils':loadService('src/app/utils/recipe-schema.utils.ts',{}),
    '../../environments/environment':{environment:{supabaseUrl:'test'}}
  });
  const service=new RecipeService({configured:true,requireClient:()=>client},{},{});
  assert.equal((await service.getBatch(filters)).total,50);
  assert.equal((await service.getBatch(filters,20,10)).total,50); assert.equal(selections[1],undefined);
  await service.getBatch({...filters,sort:'name'},20,10); assert.equal(selections[2].count,'exact');
  service.changesSubject.next(1); await service.getBatch(filters,30,10); assert.equal(selections[3].count,'exact');
});

test('cards authorize their small thumbnails while detail reads authorize the original photo',async()=>{
  const paths=[],thumbnail=photo.storagePath+'.thumb.webp';
  const row={id,name:'Arroz',recipe_ingredients:[{count:1}],recipe_photos:[{id:'photo',storage_path:photo.storagePath,thumbnail_storage_path:thumbnail,position:1,alt_text:'Arroz'}]};
  const query={select(){return this;},order(){return this;},range(){return this;},eq(){return this;},returns(){return this;},maybeSingle:async()=>({data:row,error:null}),
    then(resolve){resolve({data:[row],count:1,error:null});}};
  const {RecipeService}=loadService('src/app/services/recipe.service.ts',{CacheService:{get:()=>null,set(){},remove(){}},LoadingService:{run:operation=>operation()}}, {},{
    '../utils/recipe-schema.utils':loadService('src/app/utils/recipe-schema.utils.ts',{}),'../../environments/environment':{environment:{supabaseUrl:'thumb'}},
    '../utils/ingredient-amount.utils':alternativeAmounts,'../utils/recipe-ingredients.utils':ingredientRoles,'../utils/recipe-alternatives.utils':alternativeUtils,
  });
  const service=new RecipeService({configured:true,requireClient:()=>({from:()=>query})},{},{signedUrls:async batch=>{paths.push(...batch);return new Map(batch.map(path=>[path,'https://storage/'+path]));}});
  const cards=await service.getBatch(filters); assert.equal(cards.items[0].photos[0].url,'https://storage/'+thumbnail);
  await service.loadRecipe(id); assert.deepEqual(paths,[thumbnail,photo.storagePath]);
});

test('selected recipe IDs load complete listing cards with photos and counts without detail requests', async () => {
  const { service, state, clear } = setup();
  state.rows.set('other-recipe', clone(base));
  state.photos.set(id, [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: 'Foto de arroz' }]);
  clear();
  const cards = await service.getCardsByIds([id, id]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, id);
  assert.equal(cards[0].ingredientCount, 1);
  assert.equal(cards[0].minutes, 20);
  assert.equal(cards[0].servings, 2);
  assert.equal(cards[0].pending, true);
  assert.equal(cards[0].photos[0].url, 'https://storage/' + photo.storagePath);
  assert.equal(state.lastCardIds.length, 1);
  assert.deepEqual(state.calls, ['recipes:batch']);
  assert.equal(service.getById(id), undefined);
  await service.loadRecipe(id);
  assert.equal(state.calls.at(-1), 'recipes:detail');
});

test('empty or deleted card selections do not load unrelated recipes, and failed selections can be retried', async () => {
  const { service, state, clear } = setup();
  clear();
  assert.equal((await service.getCardsByIds([])).length, 0);
  assert.equal(state.calls.length, 0);
  assert.equal((await service.getCardsByIds(['deleted-recipe'])).length, 0);
  state.nextBatch = async () => ({ data: null, error: Error('Offline') });
  await assert.rejects(service.getCardsByIds([id]), /Offline/);
  assert.equal((await service.getCardsByIds([id])).length, 1);
});

test('stats use one aggregate call, cache it and deduplicate concurrent refreshes', async () => {
  const { service, state, clear, advance } = setup();
  await Promise.all([service.loadStats(), service.loadStats()]);
  assert.deepEqual(state.calls, ['get_recipe_stats']); clear();
  await service.loadStats(); assert.equal(state.calls.length, 0);
  advance(60000); await service.loadStats();
  assert.deepEqual(state.calls, ['get_recipe_stats']);
});

test('status counters include drafts, testing and published recipes independently of the visible list', async () => {
  const { service, state } = setup();
  state.rows.set('draft', { ...clone(base), status: 'draft' });
  state.rows.set('done', { ...clone(base), status: 'published', pending: false });
  let stats; const subscription = service.stats$.subscribe(value => { stats = value; });
  await service.loadStats();
  assert.deepEqual(clone(stats), { total: 3, pending: 1, draft: 1, done: 1 });
  assert.deepEqual(state.calls, ['get_recipe_stats']);
  subscription.unsubscribe();
});

test('an older stats function reports the missing migration instead of caching incorrect zero counts', async () => {
  const { service, state } = setup();
  state.nextStats = async () => ({ data: [{ total: 1, pending: 1 }], error: null });
  await assert.rejects(service.loadStats(), /20261211000300_recipe_status_stats.sql/);
  await service.loadStats();
  assert.equal(state.calls.filter(call => call === 'get_recipe_stats').length, 2);
});

test('counter refresh follows the server change flag even when the client snapshot is stale', async () => {
  const { service, state, clear } = setup();
  await service.loadRecipe(id); state.rows.get(id).pending = false; clear();
  await service.update(id, base);
  assert.deepEqual(state.calls, ['permission', 'save_recipe_optimized', 'recipes:detail', 'get_recipe_stats']);
});

test('a response started before a save cannot overwrite the updated recipe cache', async () => {
  const { service, state, row } = setup();
  const outdated = row(id), gate = deferred();
  state.nextRead = () => gate.promise;
  const oldRead = service.loadRecipe(id);
  await service.update(id, { ...base, name: 'Nuevo nombre' });
  gate.resolve({ data: outdated, error: null });
  assert.equal((await oldRead).name, 'Nuevo nombre');
  assert.equal((await service.loadRecipe(id)).name, 'Nuevo nombre');
});

test('a late response cannot resurrect a deleted recipe and deletion does not refetch the detail', async () => {
  const { service, state, row, clear } = setup();
  const outdated = row(id), gate = deferred();
  state.nextRead = () => gate.promise;
  const oldRead = service.loadRecipe(id); clear();
  await service.remove(id);
  gate.resolve({ data: outdated, error: null });
  assert.equal(await oldRead, null);
  assert.equal(service.getById(id), undefined);
  assert.equal(state.calls.filter((call) => call === 'recipes:detail').length, 0);
  assert.equal(state.calls.filter((call) => call === 'get_recipe_stats').length, 1);
});

test('a rejected deletion preserves recipe, photo metadata, files and cache', async () => {
  const { service, state, clear } = setup();
  state.photos.set(id, [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }]);
  await service.loadRecipe(id); clear();
  state.failDelete = true;
  await assert.rejects(service.remove(id), /Delete rejected/);
  assert.equal(state.rows.has(id), true);
  assert.equal(state.photos.get(id).length, 1);
  assert.equal(state.cleanup.size, 0);
  assert.equal(state.removedPaths.length, 0);
  assert.equal(service.getById(id).photos.length, 1);
  assert.deepEqual(state.calls, ['permission', 'delete_recipe_with_photos']);
});

test('deletion commits before file cleanup and cleanup failures remain retryable', async () => {
  const { service, photoService, state, notifications } = setup();
  state.photos.set(id, [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }]);
  state.failCleanup = true;
  await service.remove(id);
  assert.equal(state.rows.has(id), false);
  assert.equal(state.cleanup.has(photo.storagePath), true);
  assert.equal(state.removedPaths.length, 0);
  assert.ok(notifications.errors.some(message => message.includes('receta se ha eliminado')));
  assert.ok(state.calls.indexOf('delete_recipe_with_photos') < state.calls.indexOf('storage:remove'));
  state.failCleanup = false;
  assert.equal(await photoService.cleanupPending(), true);
  assert.deepEqual(state.removedPaths, [photo.storagePath]);
  assert.equal(state.cleanup.size, 0);
});

test('rejected photo transactions leave the original metadata and files intact', async () => {
  const { photoService, state } = setup();
  const original = [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }];
  state.photos.set(id, clone(original)); state.failPhotoSync = true;
  await assert.rejects(photoService.sync(id, [], []), /Photo transaction rejected/);
  assert.deepEqual(state.photos.get(id), original);
  assert.equal(state.removedPaths.length, 0);
  assert.equal(state.calls.includes('recipe_photos:delete'), false);
});

test('losing a photo transaction response never deletes potentially committed uploads', async () => {
  const { photoService, state } = setup();
  state.lostPhotoReply = true;
  const file = new File(['image'], 'image.webp', { type: 'image/webp' });
  await assert.rejects(photoService.sync(id, [], [file]), /Response lost/);
  assert.equal(state.photos.get(id).length, 1);
  assert.equal(state.calls.includes('storage:remove'), false);
});

test('a missing photo migration reports the committed recipe, cleans rejected uploads and retries without duplicates', async () => {
  const { forms, service, state, notifications } = setup();
  let dialog; forms.dialog$.subscribe(value => { dialog = value; });
  const file = new File(['image'], 'image.webp', { type: 'image/webp' });
  const value = { ...base, pending: 'draft', photos: [], photoFiles: [file] };
  forms.openForm('recipe'); await forms.saveRecipe(value);
  forms.openForm('recipe', service.getById('new-recipe'), 'photos'); state.missingPhotoRpc = true;
  await forms.saveRecipe(value);
  assert.equal(state.rows.size, 2);
  assert.equal(dialog.recipeToEdit.id, 'new-recipe');
  assert.equal(state.removedPaths.length, 1);
  assert.ok(notifications.errors.some(message => message.includes('20261020000300_atomic_recipe_photos.sql')), JSON.stringify(notifications.errors));
  state.missingPhotoRpc = false;
  await forms.saveRecipe(value);
  assert.equal(dialog, null);
  assert.equal(state.rows.size, 2);
  assert.equal(state.photos.get('new-recipe').length, 1);
  assert.equal(state.removedPaths.length, 1);
});

test('photo replacement succeeds even if old file cleanup fails, and retries safely', async () => {
  const { photoService, state } = setup();
  state.photos.set(id, [{ id: photo.id, storage_path: photo.storagePath, position: 1, alt_text: photo.altText }]);
  state.failCleanup = true;
  await photoService.sync(id, [], []);
  assert.deepEqual(state.photos.get(id), []);
  assert.equal(state.cleanup.has(photo.storagePath), true);
  state.failCleanup = false;
  assert.equal(await photoService.cleanupPending(), true);
  assert.equal(state.cleanup.size, 0);
});

test('cleanup protects referenced files and shares concurrent cleanup requests', async () => {
  const { photoService, state } = setup();
  state.photos.set(id, [{ storage_path: photo.storagePath }]);
  state.cleanup.add(photo.storagePath);
  const first = photoService.cleanupPending(), second = photoService.cleanupPending();
  assert.equal(first, second);
  assert.equal(await first, false);
  assert.equal(state.removedPaths.length, 0);
  assert.equal(state.cleanup.has(photo.storagePath), true);
});

test('a stale list response cannot overwrite the detail cached by a completed save', async () => {
  const { service, state, row } = setup();
  const outdated = row(id), gate = deferred();
  state.nextBatch = () => gate.promise;
  const listing = service.getBatch(filters);
  await service.update(id, { ...base, name: 'Actualizado' });
  gate.resolve({ data: [outdated], count: 1, error: null });
  await listing;
  assert.equal((await service.loadRecipe(id)).name, 'Actualizado');
});

test('old in-flight counters cannot replace counters refreshed after a creation', async () => {
  const { service, state } = setup();
  const gate = deferred();
  state.nextStats = () => gate.promise;
  let stats; service.stats$.subscribe((value) => { stats = value; });
  const oldStats = service.loadStats();
  await service.create(base);
  assert.equal(stats.total, 2);
  gate.resolve({ data: [{ total: 1, pending: 1 }], error: null });
  await oldStats;
  assert.equal(stats.total, 2);
  assert.equal(state.calls.filter((call) => call === 'get_recipe_stats').length, 2);
});

test('a rejected save leaves the previously loaded detail intact and does not refresh counters', async () => {
  const { service, state, clear } = setup();
  await service.loadRecipe(id); clear();
  state.failSave = true;
  await assert.rejects(service.update(id, { ...base, name: 'Rejected' }));
  assert.equal((await service.loadRecipe(id)).name, base.name);
  assert.deepEqual(state.calls, ['permission', 'save_recipe_optimized']);
});

test('unchanged existing photos skip both permission and photo requests', async () => {
  const { photoService, state } = setup();
  await photoService.sync(id, [photo], [], base.name, [photo]);
  assert.equal(state.calls.length, 0);
});

test('changing photo order still updates metadata and performs just one final detail read', async () => {
  const { service, state, clear } = setup();
  const second = { ...photo, id: 'photo-2', storagePath: `${id}/two.jpg`, position: 2 };
  state.photos.set(id, [photo, second].map((item) => ({ id: item.id, storage_path: item.storagePath, position: item.position, alt_text: item.altText })));
  await service.loadRecipe(id); clear();
  await service.update(id, base, { originalPhotos: [photo, second], retainedPhotos: [second, photo], files: [] });
  assert.equal(state.calls.filter((call) => call === 'recipes:detail').length, 1);
  assert.equal(state.calls.filter((call) => call === 'sync_recipe_photos').length, 1);
  assert.equal(service.getById(id).photos[0].id, 'photo-2');
});

test('failed photo upload preserves a newly saved ID and retries as an edit without duplicating recipes', async () => {
  const { forms, service, state } = setup();
  let dialog; forms.dialog$.subscribe((value) => { dialog = value; });
  forms.openForm('recipe');
  const value = { ...base, pending: 'draft', photoFiles: [{ name: 'one.jpg', type: 'image/jpeg' }] };
  await forms.saveRecipe(value);
  forms.openForm('recipe', service.getById('new-recipe'), 'photos');
  state.failUpload = true;
  await forms.saveRecipe(value);
  assert.equal(dialog.recipeToEdit.id, 'new-recipe');
  assert.equal(state.rows.size, 2);
  state.failUpload = false;
  await forms.saveRecipe(value);
  assert.equal(dialog, null);
  assert.equal(state.rows.size, 2);
});

test('adding a photo repairs gaps in the positions instead of colliding with an existing position', async () => {
  const { service, state } = setup();
  const second = { ...photo, id: 'photo-2', storagePath: `${id}/two.jpg`, position: 3 };
  state.photos.set(id, [photo, second].map((item) => ({ id: item.id, storage_path: item.storagePath, position: item.position, alt_text: item.altText })));
  await service.update(id, base, { originalPhotos: [photo, second], retainedPhotos: [photo, second], files: [{ name: 'new.jpg', type: 'image/jpeg' }] });
  assert.deepEqual(state.photos.get(id).map((item) => item.position), [1, 2, 3]);
});

test('failed counter refresh does not report the committed recipe as a failed save', async () => {
  const { service, state, notifications } = setup();
  state.failStats = true;
  assert.equal(await service.create(base), 'new-recipe');
  assert.equal(state.rows.size, 2);
  assert.equal(notifications.errors.length, 1);
  state.failStats = false;
  await service.loadStats();
});

test('repeated saves while a request is pending submit just one write and cannot close the form', async () => {
  const { forms, service, state, row, clear } = setup();
  forms.openForm('recipe', await service.loadRecipe(id));
  clear();
  let dialog; forms.dialog$.subscribe((value) => { dialog = value; });
  const gate = deferred(); state.nextRead = () => gate.promise;
  const value = { ...base, pending: 'draft', photoFiles: [] };
  const first = forms.saveRecipe(value);
  await forms.saveRecipe(value);
  forms.close();
  assert.equal(forms.saving(), true);
  assert.ok(dialog);
  while (!state.calls.includes('recipes:detail')) await Promise.resolve();
  gate.resolve({ data: row(id), error: null });
  await first;
  assert.equal(forms.saving(), false);
  assert.equal(dialog, null);
  assert.equal(state.calls.filter((call) => call === 'save_recipe_optimized').length, 1);
});

test('the in-memory full-detail cache is bounded independently of list results', async () => {
  const { service, state } = setup();
  for (let i = 0; i < 45; i++) {
    const key = 'recipe-' + i;
    state.rows.set(key, clone(base));
    await service.loadRecipe(key);
  }
  let recipes; service.recipes$.subscribe((value) => { recipes = value; }).unsubscribe();
  assert.equal(recipes.length, 40);
  assert.equal(service.getById('recipe-0'), undefined);
  assert.ok(service.getById('recipe-44'));
});

test('name search uses one recipe request and escapes LIKE metacharacters', async () => {
  const { service, state } = setup();
  await service.getBatch({ ...filters, search: '  arroz_%\\  ' });
  assert.deepEqual(state.calls, ['recipes:batch']);
  assert.equal(state.lastPattern, '%arroz\\_\\%\\\\%');
});

test('new publication saves a private testing recipe, commits photos and then publishes using the exact version', async () => {
  const { service, state } = setup();
  const saved = await service.create({ ...base, status: 'published', pending: false }, { originalPhotos: [], retainedPhotos: [], files: [new File(['photo'], 'final.jpg', { type: 'image/jpeg' })] });
  assert.equal(saved, 'new-recipe');
  assert.ok(state.calls.indexOf('save_recipe_optimized') < state.calls.indexOf('sync_recipe_photos'));
  assert.ok(state.calls.indexOf('sync_recipe_photos') < state.calls.indexOf('set_recipe_publication'));
  assert.equal(state.publicationArgs.p_expected_version, '2026-12-11T12:00:00.123456Z');
  assert.equal(service.getById(saved).status, 'published');
});

test('failed photo uploads cannot publish and preserve the saved recipe ID for a retry', async () => {
  const { service, state } = setup(); state.failUpload = true;
  await assert.rejects(service.create({ ...base, status: 'published', pending: false }, { originalPhotos: [], retainedPhotos: [], files: [new File(['photo'], 'final.jpg', { type: 'image/jpeg' })] }), error => error.recipeId === 'new-recipe');
  assert.equal(state.calls.includes('set_recipe_publication'), false);
  assert.equal(state.rows.get('new-recipe').status, 'testing');
  assert.equal(service.getById('new-recipe').status, 'testing');
});

test('publication conflicts leave a private recipe with its photos available for review', async () => {
  const { service, state } = setup(); state.failPublish = true;
  await assert.rejects(service.create({ ...base, status: 'published', pending: false }, { originalPhotos: [], retainedPhotos: [], files: [new File(['photo'], 'final.jpg', { type: 'image/jpeg' })] }), error => error.recipeId === 'new-recipe');
  assert.equal(state.rows.get('new-recipe').status, 'testing');
  assert.equal(state.photos.get('new-recipe').length, 1);
});
