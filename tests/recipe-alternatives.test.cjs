const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { BehaviorSubject } = require('rxjs');
const { loadService } = require('./helpers/load-service.cjs');
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const amounts = loadService('src/app/utils/ingredient-amount.utils.ts', {});
const uuid = loadService('src/app/utils/uuid.utils.ts', {});
const helpers = loadService('src/app/utils/recipe-alternatives.utils.ts', {}, {}, {
  './ingredient-amount.utils': amounts, './ingredient-measures.utils': measures, './uuid.utils': uuid,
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
  const choices = { [milk]: { ingredientId: oat, amount: amount(200, 'ml') } };
  assert.equal(helpers.recipeAlternativeGroups({ ...recipe, ingredientAlternatives: {} }, catalog, choices)[0].options.length, 2);
  assert.equal(helpers.validRecipeChoices(choices), true);
  assert.equal(helpers.validRecipeChoices({ [milk]: { ingredientId: milk, amount: null } }), false);
  assert.equal(helpers.validRecipeChoices({ [milk]: { ingredientId: oat, amount: amount(0, 'ml') } }), false);
});

async function setup(selectable = true, choices = {}) {
  const state = { allowed: true, owner: 'editor', outputs: [], renders: [], stock: null };
  const injections = {
    AuthService: { user: () => ({ id: state.owner }), canEdit: () => state.allowed },
    IngredientService: { ingredients$: new BehaviorSubject(catalog), ensureLoaded: async () => {}, getById: id => catalog.find(item => item.id === id) },
    InventoryService: { ingredientIds: () => state.stock, error: () => '', dirty: () => false, load: async () => {} },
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
  const dialog = new RecipeAlternativesDialogComponent(); dialog.selectable.set(selectable); dialog.choices.set(choices);
  state.renders.forEach(fn => fn()); await settle();
  return { dialog, state };
}

test('the alternatives modal stages one choice, applies its quantity and leaves the recipe unchanged', async () => {
  const original = JSON.stringify(recipe); const { dialog, state } = await setup();
  assert.equal(dialog.selected(milk, milk), true);
  dialog.choose(milk, recipe.ingredientAlternatives[milk][1]);
  assert.equal(state.outputs.length, 0);
  assert.equal(dialog.selected(milk, yogurt), true);
  dialog.apply();
  assert.deepEqual(plain(state.outputs[0]), { [milk]: { ingredientId: yogurt, amount: amount(150, 'g') } });
  assert.equal(JSON.stringify(recipe), original);
  dialog.choose(milk, { ingredientId: milk, amount: amount(200, 'ml') });
  assert.deepEqual(plain(dialog.draft()), {});
});

test('read-only viewing cannot select or apply replacement options', async () => {
  const { dialog, state } = await setup(false);
  dialog.choose(milk, recipe.ingredientAlternatives[milk][0]); dialog.apply();
  assert.equal(state.outputs.length, 0); assert.deepEqual(plain(dialog.draft()), {});
});

test('stored plan choices are isolated from the modal draft and cannot apply after account changes', async () => {
  const choices = { [milk]: { ingredientId: oat, amount: amount(200, 'ml') } };
  const { dialog, state } = await setup(true, choices);
  dialog.choose(milk, recipe.ingredientAlternatives[milk][1]);
  assert.equal(choices[milk].ingredientId, oat);
  state.owner = 'other'; dialog.apply(); assert.equal(state.outputs.length, 0);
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

test('planning fingerprints include chosen alternatives independent of map key order', () => {
  const calendar = loadService('src/app/utils/scheduled-meal.utils.ts', {}, {}, { './recipe-alternatives.utils': helpers });
  const first = [{ slot: 'lunch', servings: 2, recipes: [{ recipeId: rid, mode: 'scale', ingredientChoices: { [milk]: { ingredientId: oat, amount: amount(200, 'ml') } } }] }];
  const second = structuredClone(first); second[0].recipes[0].ingredientChoices[milk].amount = { unit: 'ml', value: 200, kind: 'specific' };
  assert.equal(calendar.dayFingerprint(first), calendar.dayFingerprint(second));
  assert.equal(calendar.validateDay('2026-12-01', first), null);
  second[0].recipes[0].ingredientChoices[milk].ingredientId = yogurt;
  assert.notEqual(calendar.dayFingerprint(first), calendar.dayFingerprint(second));
});
