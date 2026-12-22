const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const { BehaviorSubject } = require('rxjs');
const { loadService } = require('./helpers/load-service.cjs');
const roles = loadService('src/app/utils/recipe-ingredients.utils.ts', {});
const model = loadService('src/app/models/recipe.model.ts', {});
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const search = loadService('src/app/utils/search.utils.ts', {});
const ingredientUtils = loadService('src/app/utils/ingredients.utils.ts', {});
const ingredientIndex = loadService('src/app/utils/ingredient-search.utils.ts', {}, {}, { './search.utils': search });
const catalog = [
  { id: 'tomato', name: 'Tomate', category: 'Verdura', baseUnit: 'g' },
  { id: 'salt', name: 'Sal', category: 'Especia', baseUnit: 'g' },
  { id: 'sauce', name: 'Alioli', category: 'Elaboracion', baseUnit: 'g' },
  { id: 'rice', name: 'Arroz', category: 'Cereal', baseUnit: 'g' },
];
const plain = value => JSON.parse(JSON.stringify(value));
let forms, angular;
before(async () => { await import('@angular/compiler'); forms = await import('@angular/forms'); angular = await import('@angular/core'); });

test('ingredients group by recipe importance regardless of category, with alphabetical order inside each group', () => {
  const original = JSON.stringify(catalog);
  const groups = roles.groupRecipeIngredients(catalog, { salt: 'main', tomato: 'optional', sauce: 'secondary' });
  assert.deepEqual(plain(groups.map(group => [group.label, group.ingredients.map(ingredient => ingredient.name)])), [
    ['Principales', ['Arroz', 'Sal']], ['Secundarios', ['Alioli']], ['Opcionales', ['Tomate']],
  ]);
  assert.equal(JSON.stringify(catalog), original);
  assert.equal(roles.groupRecipeIngredients(catalog)[0].ingredients.length, 4);
  assert.equal(roles.groupRecipeIngredients(catalog).length, 1);
  assert.equal(roles.groupRecipeIngredients([]).length, 0);
});

function setup(recipe, section = 'details') {
  const state = { outputs: [], errors: [], loads: 0 };
  const index = new BehaviorSubject(ingredientIndex.indexIngredients(catalog));
  const ingredients = new BehaviorSubject(catalog);
  const injections = {
    RecipeService: { alternativesAvailable: () => true, toolsAvailable: () => true },
    FormBuilder: new forms.FormBuilder(), DestroyRef: { destroyed: false, onDestroy() {} },
    IngredientService: { ingredientIndex$: index, ingredients$: ingredients,
      ensureLoaded: async () => { state.loads++; }, loaded: () => true, error: () => false, getById: id => catalog.find(item => item.id === id) },
    NotificationService: { error: message => state.errors.push(message) },
  };
  const core = { ...angular, Component: () => value => value, Input: () => () => {}, Output: () => () => {},
    inject: token => injections[typeof token === 'string' ? token : token.name], DestroyRef: 'DestroyRef' };
  const measureForms = loadService('src/app/utils/ingredient-measures-form.utils.ts', {}, {}, {
    '@angular/forms': forms, './ingredient-measures.utils': measures,
  });
  const modules = {
    '@angular/core': core, '@angular/forms': forms, '@angular/core/rxjs-interop': { takeUntilDestroyed: () => source => source },
    '../../../models/recipe.model': model, '../../../utils/ingredient-measures-form.utils': measureForms,
    '../../../utils/ingredient-measures.utils': measures, '../../../utils/search.utils': search,
    '../../../utils/ingredient-search.utils': ingredientIndex, '../../../utils/ingredients.utils': ingredientUtils,
    '../../../utils/recipe-ingredients.utils': roles,
    '../../../utils/recipe-display.utils': { ingredientCategoryLabel: category => category },
    '../filters/recipe-filter-options': { RECIPE_DIFFICULTIES: [], RECIPE_MEAL_TYPES: [] },
  };
  const { BaseFormComponent } = loadService('src/app/components/shared/base-form/base-form.component.ts', injections, {}, modules);
  const component = new BaseFormComponent(); component.recipeToEdit = recipe ?? null;
  component.recipeSection = section;
  component.recipeSaved.subscribe(value => state.outputs.push(value)); component.ngOnInit();
  return { component, state, index, ingredients };
}

test('step editing preserves legacy text, keeps metadata with reordered steps and validates new titles and minutes', () => {
  const { component, state } = setup({ id: 'recipe', name: 'Sopa', status: 'draft', ingredientIds: [], steps: ['Cortar\nverduras'] }, 'preparation');
  component.saveRecipe();
  assert.deepEqual(plain(state.outputs[0].steps), ['Cortar\nverduras']);
  assert.deepEqual(plain(state.outputs[0].stepDetails), [{ title: '', minutes: null }]);
  component.addStep();
  const added = component.recipeForm.controls.steps.at(1);
  added.patchValue({ description: 'Cocer', minutes: 1.5 });
  component.saveRecipe(); assert.equal(state.outputs.length, 1);
  added.patchValue({ title: 'Cocinar', minutes: 15 });
  component.moveStep(1, -1); component.saveRecipe();
  assert.deepEqual(plain(state.outputs.at(-1).steps), ['Cocer', 'Cortar\nverduras']);
  assert.deepEqual(plain(state.outputs.at(-1).stepDetails), [{ title: 'Cocinar', minutes: 15 }, { title: '', minutes: null }]);
  component.removeStep(1); component.saveRecipe(); assert.equal(state.outputs.at(-1).steps.length, 1);
});

test('creating a draft only needs its details and does not depend on loading the ingredient catalogue', () => {
  const { component, state } = setup();
  component.ingredientService.loaded = () => false;
  component.ingredientService.error = () => true;
  component.recipeForm.controls.name.setValue('Borrador');
  component.recipeForm.controls.pending.setValue('published');
  component.saveRecipe();
  assert.equal(state.loads, 0); assert.equal(component.activeRecipeTab, 0);
  assert.equal(state.outputs.length, 1); assert.equal(state.outputs[0].pending, 'draft');
  assert.deepEqual(plain(state.outputs[0].ingredientIds), []); assert.deepEqual(plain(state.outputs[0].steps), []);
});

test('each draft section opens directly and saves while the other sections are empty', () => {
  const draft = { id: 'recipe', name: 'Borrador', status: 'draft', pending: true, steps: [], ingredientIds: [], photos: [] };
  for (const [section, tab] of [['ingredients', 1], ['preparation', 2], ['photos', 3]]) {
    const { component, state } = setup(draft, section);
    assert.equal(component.activeRecipeTab, tab);
    assert.equal(state.loads, section === 'ingredients' ? 1 : 0);
    component.saveRecipe();
    assert.equal(state.outputs.length, 1); assert.equal(state.outputs[0].pending, 'draft');
  }
});

test('editing a published photo section cannot remove its last existing photo', () => {
  const { component, state } = setup({ id: 'recipe', name: 'Hecha', status: 'published', pending: false,
    steps: ['Cocinar'], ingredientIds: ['tomato'], photos: [{ id: 'photo', position: 1, url: 'photo', storagePath: 'photo', altText: null }] }, 'photos');
  component.removeRecipePhoto('photo'); component.saveRecipe();
  assert.equal(state.outputs.length, 0); assert.match(state.errors[0], /conservar al menos una foto/);
});

test('new ingredients default to principal, importance changes reorder the editor and save with the recipe', () => {
  const { component, state } = setup(); let groups;
  const subscription = component.selectedIngredientGroups$.subscribe(value => { groups = value; });
  for (const id of ['tomato', 'salt', 'sauce']) component.addRecipeIngredient(id);
  assert.equal(component.ingredientRoleControl('tomato').value, 'main');
  component.ingredientRoleControl('tomato').setValue('optional');
  component.ingredientRoleControl('sauce').setValue('secondary');
  assert.deepEqual(plain(groups.map(group => [group.role, group.ingredients.map(item => item.id)])), [
    ['main', ['salt']], ['secondary', ['sauce']], ['optional', ['tomato']],
  ]);
  component.recipeForm.controls.name.setValue('Receta'); component.saveRecipe();
  assert.equal(state.errors.length, 0);
  assert.deepEqual(plain(state.outputs[0].ingredientRoles), { tomato: 'optional', salt: 'main', sauce: 'secondary' });
  subscription.unsubscribe();
});

test('adding ingredients uses the chosen role while preserving existing roles and quantities', () => {
  const { component, state } = setup({ id: 'recipe', name: 'Receta', status: 'draft', pending: true,
    ingredientIds: ['tomato'], ingredientRoles: { tomato: 'secondary' },
    ingredientAmounts: { tomato: { kind: 'specific', value: 100, unit: 'g' } }, steps: [], photos: [] }, 'ingredients');
  component.newIngredientRole.setValue('optional'); component.addRecipeIngredient('salt');
  component.newIngredientRole.setValue('main'); component.addRecipeIngredient('rice');
  component.newIngredientRole.setValue('secondary'); component.addRecipeIngredient('sauce');
  assert.equal(component.ingredientRoleControl('salt').value, 'optional');
  assert.equal(component.ingredientRoleControl('rice').value, 'main');
  assert.equal(component.ingredientRoleControl('sauce').value, 'secondary');
  assert.equal(component.ingredientRoleControl('tomato').value, 'secondary');
  assert.equal(component.ingredientAmount('tomato').value, 100);
  component.saveRecipe();
  assert.deepEqual(plain(state.outputs[0].ingredientRoles), { tomato: 'secondary', salt: 'optional', rice: 'main', sauce: 'secondary' });
});

test('editing preserves saved importance and quantities, while removing and readding starts as principal', () => {
  const { component } = setup({ id: 'recipe', name: 'Receta', ingredientIds: ['tomato', 'salt'],
    ingredientRoles: { tomato: 'secondary', salt: 'optional' }, ingredientAmounts: { tomato: { kind: 'specific', value: 100, unit: 'g' } },
    pending: true, steps: [], photos: [] });
  const removedControl = component.ingredientRoleControl('salt');
  assert.equal(component.ingredientRoleControl('tomato').value, 'secondary');
  assert.equal(removedControl.value, 'optional');
  component.removeRecipeIngredient('salt');
  removedControl.setValue('secondary');
  assert.equal(component.recipeForm.controls.ingredientRoles.value.salt, undefined);
  component.addRecipeIngredient('salt');
  assert.equal(component.ingredientRoleControl('salt').value, 'main');
  assert.equal(component.ingredientAmount('tomato').value, 100);
  assert.equal(component.ingredientRoleControl('tomato').value, 'secondary');
});

test('old recipes without importance start as principals and removed catalogue entries leave no stale importance', () => {
  const { component, ingredients } = setup({ id: 'recipe', name: 'Receta', ingredientIds: ['tomato', 'salt'], pending: true, steps: [], photos: [] });
  assert.deepEqual(plain(component.recipeForm.controls.ingredientRoles.value), { tomato: 'main', salt: 'main' });
  const removed = component.ingredientRoleControl('salt');
  ingredients.next(catalog.filter(ingredient => ingredient.id !== 'salt'));
  removed.setValue('optional');
  assert.deepEqual(plain(component.recipeForm.controls.ingredientRoles.value), { tomato: 'main' });
});

test('recipe forms save alternatives separately from original ingredients and remove them with their parent', () => {
  const { component, state } = setup(); component.recipeForm.controls.name.setValue('Receta');
  component.activeRecipeTab = 1;
  component.addRecipeIngredient('tomato');
  component.setAlternatives('tomato', [{ ingredientId: 'rice', amount: { kind: 'specific', value: 150, unit: 'g' } }]);
  component.saveRecipe();
  assert.deepEqual(plain(state.outputs[0].ingredientIds), ['tomato']);
  assert.equal(state.outputs[0].ingredientAlternatives.tomato[0].amount.value, 150);
  component.removeRecipeIngredient('tomato'); component.addRecipeIngredient('tomato');
  assert.deepEqual(plain(component.recipeForm.controls.ingredientAlternatives.value), {});
  component.setAlternatives('tomato', [{ ingredientId: 'rice', amount: { kind: 'specific', value: 150, unit: 'ml' } }]);
  component.saveRecipe(); assert.equal(state.outputs.length, 1); assert.equal(state.errors.length, 1);
});

test('recipe forms select multiple tools, restore saved tools and allow clearing them', () => {
  const { component, state } = setup();
  assert.deepEqual(plain(component.tools), ['Horno', 'Batidora', 'Sartén', 'Olla']);
  assert.equal(component.recipeForm.controls.tools.value.length, 0);
  component.recipeForm.controls.name.setValue('Receta'); component.addRecipeIngredient('tomato');
  component.toggleTool('Horno'); component.toggleTool('Batidora');
  assert.equal(component.hasTool('Horno'), true);
  component.saveRecipe();
  assert.deepEqual(plain(state.outputs[0].tools), ['Horno', 'Batidora']);
  const edited = setup({ ...state.outputs[0], id: 'recipe', pending: true }).component;
  assert.deepEqual(plain(edited.recipeForm.controls.tools.value), ['Horno', 'Batidora']);
  edited.toggleTool('Horno'); edited.toggleTool('Batidora');
  assert.equal(edited.hasTool('Horno'), false);
  assert.deepEqual(plain(edited.recipeForm.controls.tools.value), []);
});
