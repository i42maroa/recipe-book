const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { BehaviorSubject } = require('rxjs');
const { loadService } = require('./helpers/load-service.cjs');
const calendar = loadService('src/app/utils/scheduled-meal.utils.ts', {});
const model = loadService('src/app/models/scheduled-meal.model.ts', {});
const today = '2026-12-01';
const target = { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Arroz con tomate', servings: 2,
  ingredientIds: ['rice', 'tomato', 'salt'], mealTypes: ['Plato'], pending: false, minutes: 20, rating: null, photos: [] };
const other = 'bbbbbbbb-1111-4111-8111-111111111111';
const catalog = [{ id: 'rice', name: 'Arroz' }, { id: 'tomato', name: 'Tomate' }, { id: 'salt', name: 'Sal' }];
const settle = () => new Promise(setImmediate);
const plain = value => JSON.parse(JSON.stringify(value));
let angular, forms;
before(async () => { await import('@angular/compiler'); angular = await import('@angular/core'); forms = await import('@angular/forms'); });

function setup(rows = []) {
  const state = { owner: 'editor', allowed: true, rows, reads: [], writes: [], outputs: [], inventoryLoads: 0, catalogLoads: 0, hold: null, fail: false };
  const ingredients = new BehaviorSubject(catalog);
  const inventoryIds = angular.signal(null);
  const injections = {
    AuthService: { user: () => ({ id: state.owner }), canEdit: () => state.allowed },
    IngredientService: { ingredients$: ingredients, ensureLoaded: async () => { state.catalogLoads++; } },
    InventoryService: { ingredientIds: inventoryIds, error: () => '', dirty: () => false, load: async () => { state.inventoryLoads++; } },
    ScheduledMealService: {
      getDay: async (date, signal) => {
        state.reads.push({ date, signal }); const saved = structuredClone(state.rows), hold = state.hold;
        if (hold) await hold;
        if (state.fail) throw Error('Offline');
        return saved;
      },
      recipeSummaries: async () => ({}),
      addRecipe: async (date, slot, servings, recipeId, mode) => {
        state.writes.push({ date, slot, servings, recipeId, mode });
        return { added: true, meal: { date, slot, servings, recipes: [{ recipeId, mode }] } };
      },
    },
    DestroyRef: { destroyed: false, onDestroy: fn => { state.destroy = fn; } },
    DOCUMENT: { activeElement: null, body: { style: { overflow: '' } } },
  };
  const input = value => angular.signal(value);
  input.required = () => input(structuredClone(target));
  const core = { ...angular, Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef',
    input, output: () => ({ emit: value => state.outputs.push(value) }), viewChild: () => () => undefined,
    afterNextRender() {}, effect: fn => fn() };
  const modules = {
    '@angular/core': core, '@angular/common': { DOCUMENT: 'DOCUMENT' }, '@angular/forms': forms,
    '@angular/core/rxjs-interop': { takeUntilDestroyed: () => source => source,
      toSignal: (source, { initialValue }) => { const read = angular.signal(initialValue); source.subscribe(value => read.set(value)); return read; } },
    '../../models/scheduled-meal.model': model, '../../utils/scheduled-meal.utils': { ...calendar, localDate: () => today },
    '../../utils/dialog-scroll.utils': loadService('src/app/utils/dialog-scroll.utils.ts', {}),
  };
  const { RecipePlanningDialogComponent } = loadService('src/app/components/recipe-planning-dialog/recipe-planning-dialog.component.ts', injections, {}, modules);
  return { dialog: new RecipePlanningDialogComponent(), state, ingredients, inventoryIds };
}

test('meal selection previews the current recipe without writing or adding it to saved meals', async () => {
  const rows = [{ date: today, slot: 'lunch', servings: 4, recipes: [{ recipeId: other, mode: 'scale' }] }];
  const { dialog, state, inventoryIds } = setup(rows);
  assert.equal(state.reads.length, 0);
  assert.equal(dialog.selectedSlot(), '');
  assert.equal(state.inventoryLoads, 1);
  assert.equal(state.catalogLoads, 1);
  dialog.date.setValue(today); await settle();
  dialog.chooseMeal('breakfast');
  assert.equal(dialog.selectedSlot(), 'breakfast');
  assert.deepEqual(plain(dialog.previewCard().ingredients), catalog);
  assert.equal(dialog.previewCard().id, target.id);
  assert.equal(inventoryIds(), null);
  inventoryIds.set(['tomato', 'salt']);
  assert.equal(dialog.inventory.ingredientIds().length, 2);
  assert.equal(dialog.previewCard().ingredients.length, 3);
  dialog.chooseMeal('lunch');
  assert.equal(dialog.selectedSlot(), 'lunch');
  assert.equal(dialog.effectiveServings(), 4);
  assert.deepEqual(plain(dialog.meals()), rows);
  assert.equal(state.writes.length, 0);
  await dialog.submit({ preventDefault() {} });
  assert.deepEqual(plain(state.writes), [{ date: today, slot: 'lunch', servings: 4, recipeId: target.id, mode: 'scale' }]);
});

test('changing or clearing the date resets the meal selection and ignores stale day loads', async () => {
  const { dialog, state } = setup();
  dialog.date.setValue(today); await settle(); dialog.chooseMeal('dinner');
  let release; state.hold = new Promise(resolve => { release = resolve; });
  dialog.date.setValue('2026-12-02');
  assert.equal(dialog.selectedSlot(), '');
  const pending = state.reads.at(-1);
  dialog.date.setValue('');
  assert.equal(pending.signal.aborted, true);
  release(); await settle();
  assert.equal(dialog.selectedSlot(), '');
  assert.equal(dialog.validDate(), false);
  assert.equal(dialog.loading(), false);
  assert.equal(state.writes.length, 0);
});

test('full meals and meals already containing the target cannot be selected for a preview or save', async () => {
  const { dialog, state } = setup([
    { date: today, slot: 'breakfast', servings: 2, recipes: [{ recipeId: target.id.toUpperCase(), mode: 'scale' }] },
    { date: today, slot: 'lunch', servings: 2, recipes: Array.from({ length: 5 }, (_, i) => ({ recipeId: `other-${i}`, mode: 'scale' })) },
  ]);
  dialog.date.setValue(today); await settle();
  dialog.chooseMeal('breakfast'); assert.equal(dialog.selectedSlot(), '');
  dialog.chooseMeal('lunch'); assert.equal(dialog.selectedSlot(), '');
  await dialog.submit({ preventDefault() {} });
  assert.equal(state.writes.length, 0);
  dialog.chooseMeal('dinner'); assert.equal(dialog.selectedSlot(), 'dinner');
});

test('the preview follows catalogue updates and stock checks do not permit writes after an account change', async () => {
  const { dialog, state, ingredients } = setup();
  dialog.date.setValue(today); await settle(); dialog.chooseMeal('dinner');
  ingredients.next(catalog.map(item => ({ ...item, name: item.id === 'tomato' ? 'Tomate maduro' : item.name })));
  assert.equal(dialog.previewCard().ingredients[1].name, 'Tomate maduro');
  state.owner = 'other-editor'; dialog.loadInventory();
  assert.equal(state.inventoryLoads, 1);
  assert.equal(state.writes.length, 0);
});
