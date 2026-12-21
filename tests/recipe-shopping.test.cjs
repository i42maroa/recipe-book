const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const grouping = loadService('src/app/utils/recipe-ingredients.utils.ts', {});
const projection = loadService('src/app/utils/recipe-alternatives.utils.ts', {}, {}, { './recipe-ingredients.utils': grouping });
const { RecipeDetailPageComponent } = loadService('src/app/pages/recipe-detail/recipe-detail-page.component.ts', {}, {}, {
  '@angular/core': { Component: () => value => value }, '../../utils/recipe-alternatives.utils': projection,
});
const signal = value => { const read = () => value; read.set = next => { value = next; }; return read; };
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const amount = value => ({ kind: 'specific', unit: 'ml', value });
const milk = { id: 'milk', name: 'Leche', category: 'Lacteo' }, oats = { id: 'oats', name: 'Bebida de avena', category: 'Liquidos' };

function fixture() {
  const recipe = { id: 'recipe', status: 'published', ingredientIds: [milk.id, oats.id], ingredientAmounts: { milk: amount(200), oats: amount(50) }, ingredientRoles: { oats: 'optional' }, ingredientAlternatives: { milk: [{ ingredientId: oats.id, amount: amount(150) }] } };
  const state = { recipe, view: { recipe, loading: false, error: false }, owner: 'ana', calls: [], catalog: [milk, oats], notifications: [], requests: [], hold: null, saved: true, ready: true, error: '', saveError: '', addingError: null };
  const page = Object.assign(Object.create(RecipeDetailPageComponent.prototype), {
    view: () => state.view, auth: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => false }, destroy: { destroyed: false },
    router: { url: '/recipes/recipe' }, login: { open: request => state.requests.push(request) },
    addingToShopping: signal(false), shoppingSavePending: signal(false), shoppingRevision: 0, alternativeSelections: signal({ milk: oats.id }),
    shoppingDialogOpen: signal(false), shoppingPreview: signal(null), shoppingSelectedIds: signal([]), shoppingDialogError: signal(''),
    ingredientService: { loading: { isLoading: () => false }, error: () => '', getById: id => state.catalog.find(row => row.id === id) },
    shopping: { loading: signal(false), saving: signal(false), ready: () => state.ready, error: () => state.error, saveError: () => state.saveError,
      async load() { state.calls.push({ type: 'load' }); const hold = state.hold; state.hold = null; if (hold) await hold; },
      async addRecipeIngredients(rows) { if (state.addingError) throw state.addingError; state.calls.push({ type: 'add', rows: plain(rows) }); return state.saved; },
      async save() { state.calls.push({ type: 'save' }); return state.saved; },
    },
    notifications: { success: message => state.notifications.push({ type: 'success', message }), error: message => state.notifications.push({ type: 'error', message }) },
  });
  return { page, state };
}

test('opening the preview changes no shopping data and confirming uses its frozen replacements and quantities', async () => {
  const { page, state } = fixture(); page.openShoppingDialog(state.recipe);
  assert.equal(page.shoppingDialogOpen(), true); assert.deepEqual(state.calls, []);
  assert.deepEqual(plain(page.shoppingSelectedIds()), ['milk', 'oats']);
  assert.deepEqual(plain(page.shoppingPreview().rows.map(row => [row.originalId, row.role])), [['milk', 'main'], ['oats', 'optional']]);
  page.alternativeSelections.set({});
  state.recipe.ingredientRoles.oats = 'secondary';
  assert.equal(page.shoppingPreview().rows[1].role, 'optional');
  await page.addIngredientsToShopping(state.recipe, ['milk', 'oats']);
  assert.deepEqual(state.calls.map(call => call.type), ['load', 'add']);
  assert.deepEqual(state.calls[1].rows.map(row => [row.originalId, row.ingredient.id, row.amount.value]), [['milk', 'oats', 150], ['oats', 'oats', 50]]);
  assert.equal(state.notifications[0].type, 'success'); assert.equal(page.addingToShopping(), false);
  assert.equal(page.shoppingDialogOpen(), false); assert.equal(page.shoppingPreview(), null);
  assert.equal(state.recipe.ingredientAmounts.milk.value, 200);
});

test('guests open access on the same recipe and missing ingredients or failed loads cannot add a partial list', async () => {
  const { page, state } = fixture(); state.owner = null;
  page.openShoppingDialog(state.recipe); assert.deepEqual(plain(state.requests), [{ returnUrl: '/recipes/recipe' }]); assert.deepEqual(state.calls, []);
  state.owner = 'ana'; state.ready = false; state.error = 'Storage denied';
  page.openShoppingDialog(state.recipe); await page.addIngredientsToShopping(state.recipe, ['milk']);
  assert.equal(page.shoppingDialogError(), 'Storage denied'); assert.equal(page.shoppingDialogOpen(), true);
  page.closeShoppingDialog(); state.ready = true; state.catalog = [oats]; page.openShoppingDialog(state.recipe);
  assert.match(state.notifications.at(-1).message, /Faltan ingredientes/); assert.ok(state.calls.every(call => call.type !== 'add'));
});

test('repeated clicks share the busy guard and obsolete recipe, session and destroyed responses cannot add ingredients', async () => {
  const { page, state } = fixture(); const held = gate(); state.hold = held.promise;
  page.openShoppingDialog(state.recipe);
  const pending = page.addIngredientsToShopping(state.recipe, ['milk']); await page.addIngredientsToShopping(state.recipe, ['milk']);
  assert.equal(state.calls.length, 1); held.resolve(); await pending; assert.equal(state.calls.filter(call => call.type === 'add').length, 1);
  for (const change of [({ state }) => { state.owner = 'bea'; }, ({ state }) => { state.view = { recipe: { id: 'other' }, loading: false }; }, ({ page }) => { page.destroy.destroyed = true; }]) {
    const current = fixture(), old = gate(); current.state.hold = old.promise;
    current.page.openShoppingDialog(current.state.recipe);
    const loading = current.page.addIngredientsToShopping(current.state.recipe, ['milk']); change(current); old.resolve(); await loading;
    assert.ok(current.state.calls.every(call => call.type !== 'add')); assert.deepEqual(current.state.notifications, []);
  }
});

test('failed saves retry the existing draft without adding the recipe again and failed additions show an error', async () => {
  const { page, state } = fixture(); state.saved = false; state.saveError = 'Quota exceeded';
  page.openShoppingDialog(state.recipe);
  await page.addIngredientsToShopping(state.recipe, ['milk']); assert.equal(page.shoppingSavePending(), true);
  assert.equal(page.shoppingDialogError(), 'Quota exceeded'); assert.equal(page.shoppingDialogOpen(), true);
  const preview = page.shoppingPreview(); page.closeShoppingDialog();
  page.alternativeSelections.set({}); page.openShoppingDialog(state.recipe);
  assert.equal(page.shoppingPreview(), preview); assert.deepEqual(plain(page.shoppingSelectedIds()), ['milk']);
  state.saved = true; await page.addIngredientsToShopping(state.recipe, ['milk']);
  assert.deepEqual(state.calls.map(call => call.type), ['load', 'add', 'load', 'save']);
  assert.equal(page.shoppingSavePending(), false); assert.equal(state.notifications.at(-1).type, 'success');
  state.addingError = Error('Invalid quantity'); page.openShoppingDialog(state.recipe); await page.addIngredientsToShopping(state.recipe, ['milk']);
  assert.equal(page.shoppingDialogError(), 'Invalid quantity'); assert.equal(page.addingToShopping(), false);
});

test('only checked original rows are added even when replacements share an ingredient', async () => {
  const { page, state } = fixture(); page.openShoppingDialog(state.recipe);
  await page.addIngredientsToShopping(state.recipe, ['milk']);
  assert.equal(state.calls[1].rows.length, 1);
  assert.equal(state.calls[1].rows[0].ingredient.id, 'oats'); assert.equal(state.calls[1].rows[0].amount.value, 150);
});

test('cancel, empty selections and unknown rows never write the shopping list', async () => {
  const { page, state } = fixture();
  await page.addIngredientsToShopping(state.recipe, ['milk']); assert.deepEqual(state.calls, []);
  page.openShoppingDialog(state.recipe);
  await page.addIngredientsToShopping(state.recipe, []); await page.addIngredientsToShopping(state.recipe, ['unknown']);
  assert.deepEqual(state.calls, []);
  page.closeShoppingDialog(); assert.equal(page.shoppingPreview(), null);
  await page.addIngredientsToShopping(state.recipe, ['milk']); assert.deepEqual(state.calls, []);
  page.openShoppingDialog(state.recipe); assert.deepEqual(plain(page.shoppingSelectedIds()), ['milk', 'oats']);
});
