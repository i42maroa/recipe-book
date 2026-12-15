const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { BehaviorSubject } = require('rxjs');
const { loadService } = require('./helpers/load-service.cjs');
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const amounts = loadService('src/app/utils/ingredient-amount.utils.ts', {});
const uuid = loadService('src/app/utils/uuid.utils.ts', {});
const helpers = loadService('src/app/utils/recipe-alternatives.utils.ts', {}, {}, {
  './ingredient-amount.utils': amounts, './ingredient-measures.utils': measures, './uuid.utils': uuid,
  './recipe-ingredients.utils': loadService('src/app/utils/recipe-ingredients.utils.ts', {}),
});
const rid = '11111111-1111-4111-8111-111111111111', milk = 'aaaaaaaa-1111-4111-8111-111111111111';
const oat = 'bbbbbbbb-1111-4111-8111-111111111111', yogurt = 'cccccccc-1111-4111-8111-111111111111';
const amount = (value, unit) => ({ kind: 'specific', value, unit });
const catalog = [{ id: milk, name: 'Leche', baseUnit: 'ml' }, { id: oat, name: 'Bebida de avena', baseUnit: 'ml' }, { id: yogurt, name: 'Yogur', baseUnit: 'g' }];
const recipe = { id: rid, name: 'Receta', ingredientIds: [milk], ingredientRoles: { [milk]: 'secondary' }, ingredientAmounts: { [milk]: amount(200, 'ml') },
  ingredientAlternatives: { [milk]: [{ ingredientId: oat, amount: amount(200, 'ml') }, { ingredientId: yogurt, amount: amount(150, 'g') }] } };
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(setImmediate);
let angular, forms;
before(async () => { await import('@angular/compiler'); angular = await import('@angular/core'); forms = await import('@angular/forms'); });

test('alternative groups keep the original and its own quantities separate from each replacement', () => {
  const groups = helpers.recipeAlternativeGroups(recipe, catalog);
  assert.deepEqual(plain(groups[0].options.map(option => [option.name, option.amount])), [
    ['Leche', amount(200, 'ml')], ['Bebida de avena', amount(200, 'ml')], ['Yogur', amount(150, 'g')],
  ]);
  assert.equal(helpers.recipeAlternativeGroups({ ...recipe, ingredientAlternatives: {} }, catalog).length, 0);

});

test('local alternatives replace displayed names and quantities, preserve roles and reset without changing the source', () => {
  const original = JSON.stringify(recipe);
  const groups = helpers.recipeIngredientDisplayGroups(recipe, catalog, { [milk]: yogurt });
  assert.equal(groups[0].role, 'secondary');
  assert.deepEqual(plain(groups[0].ingredients[0]), { originalId: milk, originalName: 'Leche', ingredient: catalog[2], amount: amount(150, 'g'), substituted: true });
  const restored = helpers.recipeIngredientDisplayGroups(recipe, catalog, {});
  assert.equal(restored[0].ingredients[0].ingredient.id, milk);
  assert.deepEqual(plain(restored[0].ingredients[0].amount), amount(200, 'ml'));
  assert.equal(JSON.stringify(recipe), original);
});

test('unknown or unavailable alternatives fall back to the original and shared replacements keep separate quantities', () => {
  for (const [ingredients, selections] of [[catalog, { [milk]: 'unknown' }], [catalog.slice(0, 1), { [milk]: oat }]]) {
    assert.equal(helpers.recipeIngredientDisplayGroups(recipe, ingredients, selections)[0].ingredients[0].ingredient.id, milk);
  }
  const combined = { ...recipe, ingredientIds: [milk, yogurt], ingredientRoles: { [milk]: 'secondary', [yogurt]: 'secondary' }, ingredientAmounts: { ...recipe.ingredientAmounts, [yogurt]: amount(50, 'g') } };
  const rows = helpers.recipeIngredientDisplayGroups(combined, catalog, { [milk]: yogurt })[0].ingredients;
  assert.equal(rows.length, 2);
  assert.deepEqual(plain(rows.map(row => [row.originalId, row.ingredient.id, row.amount.value])), [[milk, yogurt, 150], [yogurt, yogurt, 50]]);
});

async function setup() {
  const state = { allowed: true, owner: 'editor', outputs: [], renders: [] };
  const injections = {
    AuthService: { user: () => ({ id: state.owner }), canEdit: () => state.allowed },
    IngredientService: { ingredients$: new BehaviorSubject(catalog), ensureLoaded: async () => {}, getById: id => catalog.find(item => item.id === id) },
    RecipeService: { loadRecipe: async () => recipe }, DestroyRef: { destroyed: false, onDestroy() {} },
    DOCUMENT: { activeElement: null, body: { style: { overflow: '' } } },
  };
  const input = value => angular.signal(value); input.required = () => input(rid);
  const core = { ...angular, Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', input,
    output: () => ({ emit: value => state.outputs.push(value) }), viewChild: () => () => undefined, effect: fn => fn(), afterNextRender: fn => state.renders.push(fn) };
  const modules = { '@angular/core': core, '@angular/common': { DOCUMENT: 'DOCUMENT' },
    '@angular/core/rxjs-interop': { toSignal: (source, { initialValue }) => { const read = angular.signal(initialValue); source.subscribe(value => read.set(value)); return read; } },
    '../../utils/recipe-alternatives.utils': helpers, '../../utils/ingredient-measures.utils': measures,
    '../../utils/dialog-scroll.utils': loadService('src/app/utils/dialog-scroll.utils.ts', {}),
  };
  const { RecipeAlternativesDialogComponent } = loadService('src/app/components/recipe-alternatives-dialog/recipe-alternatives-dialog.component.ts', injections, {}, modules);
  const dialog = new RecipeAlternativesDialogComponent();
  state.renders.forEach(fn => fn()); await settle();
  return { dialog, state };
}

test('the alternatives modal displays replacement quantities and leaves the recipe unchanged', async () => {
  const original = JSON.stringify(recipe); const { dialog, state } = await setup();
  assert.deepEqual(plain(dialog.groups()[0].options.map(option => option.amount)), [amount(200, 'ml'), amount(200, 'ml'), amount(150, 'g')]);
  assert.equal(dialog.amountLabel(recipe.ingredientAlternatives[milk][1]), '150 g');
  assert.equal(state.outputs.length, 0);
  assert.equal(JSON.stringify(recipe), original);
});

test('selecting alternatives emits only a local display change and allows restoring the original', async () => {
  const original = JSON.stringify(recipe); const { dialog, state } = await setup();
  dialog.selectAlternative(milk, yogurt);
  assert.deepEqual(plain(state.outputs[0]), { recipeId: rid, originalId: milk, ingredientId: yogurt });
  dialog.selections.set({ [milk]: yogurt }); dialog.selectAlternative(milk, yogurt);
  assert.deepEqual(plain(state.outputs[1]), { recipeId: rid, originalId: milk, ingredientId: milk });
  dialog.selectAlternative(milk, 'unknown'); assert.equal(state.outputs.length, 2);
  assert.equal(JSON.stringify(recipe), original);
});

test('alternative amount editing preserves other options and removing then readding clears the old amount', () => {
  const state = { outputs: [] }; const input = value => angular.signal(value); input.required = () => input(milk);
  const injections = { IngredientService: {}, DestroyRef: {} };
  const core = { ...angular, Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', input,
    output: () => ({ emit: value => { state.outputs.push(value); editor.alternatives.set(value); } }) };
  const { IngredientAlternativesEditorComponent } = loadService('src/app/components/ingredient-alternatives-editor/ingredient-alternatives-editor.component.ts', injections, {}, {
    '@angular/core': core, '@angular/forms': forms, '@angular/core/rxjs-interop': { takeUntilDestroyed: () => source => source },
  });
  const editor = new IngredientAlternativesEditorComponent();
  editor.select([milk, oat, yogurt]); editor.amountControl(oat).setValue(amount(200, 'ml')); editor.amountControl(yogurt).setValue(amount(150, 'g'));
  editor.remove(oat); editor.select([milk, yogurt, oat]);
  assert.equal(editor.amountControl(oat).value, null);
  assert.equal(editor.alternatives().find(option => option.ingredientId === yogurt).amount.value, 150);
  const count = state.outputs.length; editor.disabled.set(true); editor.remove(yogurt); assert.equal(state.outputs.length, count);
});
