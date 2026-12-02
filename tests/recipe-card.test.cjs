const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');

function cardComponent() {
  const input = value => {
    const read = () => value;
    read.set = next => { value = next; };
    return read;
  };
  input.required = () => input(undefined);
  const { RecipeCardComponent } = loadService('src/app/components/recipe-card/recipe-card.component.ts', {}, { KeyboardEvent: class {} }, {
    '@angular/core': { Component: () => value => value, input, output: () => ({}), computed: read => read },
  });
  return new RecipeCardComponent();
}

test('preview cards remain fully visible without selecting or navigating when clicked', () => {
  const card = cardComponent(); const recipe = { id: 'recipe', ingredients: [{ id: 'rice', name: 'Arroz' }] };
  const selected = []; card.selected.emit = value => selected.push(value);
  card.recipe.set(recipe); card.inventoryIngredientIds.set([]); card.interactive.set(false);
  card.selectCard({});
  assert.equal(selected.length, 0);
  assert.equal(card.disabled(), false);
  assert.equal(card.missingIngredients().length, 1);
  card.interactive.set(true); card.selectCard({});
  assert.deepEqual(selected, [recipe]);
});

test('inventory availability accepts an alternative but planned cards check only the explicitly chosen option', () => {
  const card = cardComponent(); card.recipe.set({ ingredients: [{ id: 'milk', name: 'Leche', alternatives: [{ id: 'oat', name: 'Avena' }] }] });
  card.inventoryIngredientIds.set(['oat']);
  assert.equal(card.matchedIngredients()[0].id, 'oat'); assert.equal(card.missingIngredients().length, 0);
  card.ingredientChoices.set({}); assert.equal(card.missingIngredients()[0].id, 'milk');
  card.ingredientChoices.set({ milk: { ingredientId: 'oat', amount: null } }); assert.equal(card.missingIngredients().length, 0);
  card.inventoryIngredientIds.set(['milk']); assert.equal(card.missingIngredients()[0].id, 'oat');
});

test('cards show only selected matching ingredients, in filter order, without duplicate tags', () => {
  const card = cardComponent();
  card.recipe.set({ matchedIngredients: [
    { id: 'tomato', name: 'Tomate' }, { id: 'lettuce', name: 'Lechuga' },
  ] });
  card.ingredientFilterIds.set(['lettuce', 'TOMATO', 'lettuce', 'rice']);
  assert.deepEqual(JSON.parse(JSON.stringify(card.matchedIngredients())), [
    { id: 'lettuce', name: 'Lechuga' }, { id: 'tomato', name: 'Tomate' },
  ]);
  card.ingredientFilterIds.set(['rice']);
  assert.equal(card.matchedIngredients().length, 0);
});

test('clearing filters or displaying cached cards outside ingredient search hides all match tags', () => {
  const card = cardComponent();
  card.recipe.set({ matchedIngredients: [{ id: 'tomato', name: 'Tomate' }] });
  assert.equal(card.matchedIngredients().length, 0);
  card.ingredientFilterIds.set(['tomato']);
  assert.equal(card.matchedIngredients().length, 1);
  card.ingredientFilterIds.set([]);
  assert.equal(card.matchedIngredients().length, 0);
  card.ingredientFilterIds.set(['tomato']);
  card.recipe.set({});
  assert.equal(card.matchedIngredients().length, 0);
});

test('inventory cards distinguish all owned ingredients from missing ones independently of search filters', () => {
  const card = cardComponent();
  card.recipe.set({ ingredients: [
    { id: 'tomato', name: 'Tomate' }, { id: 'salt', name: 'Sal' },
    { id: 'rice', name: 'Arroz' }, { id: 'lemon', name: 'Limón' }, { id: 'LEMON', name: 'Limón' },
  ], matchedIngredients: [{ id: 'tomato', name: 'Tomate' }] });
  card.ingredientFilterIds.set(['tomato']);
  // Spices and planned ingredients still exist in stock even when excluded from searching.
  card.inventoryIngredientIds.set(['TOMATO', 'salt', 'rice', 'salt', 'other']);
  assert.deepEqual(JSON.parse(JSON.stringify(card.matchedIngredients())), [
    { id: 'tomato', name: 'Tomate' }, { id: 'salt', name: 'Sal' }, { id: 'rice', name: 'Arroz' },
  ]);
  assert.deepEqual(Array.from(card.missingIngredients(), ingredient => ingredient.id.toLowerCase()), ['lemon']);
  card.inventoryIngredientIds.set(['tomato', 'salt', 'rice', 'lemon']);
  assert.equal(card.missingIngredients().length, 0);
  card.inventoryIngredientIds.set([]);
  assert.equal(card.matchedIngredients().length, 0);
  assert.equal(card.missingIngredients().length, 4);
});

test('missing ingredient tags only appear when inventory comparison is enabled', () => {
  const card = cardComponent();
  card.recipe.set({ ingredients: [{ id: 'rice', name: 'Arroz' }], matchedIngredients: [{ id: 'rice', name: 'Arroz' }] });
  card.ingredientFilterIds.set(['rice']);
  assert.equal(card.missingIngredients().length, 0);
  assert.equal(card.matchedIngredients().length, 1);
  card.inventoryIngredientIds.set([]);
  assert.equal(card.missingIngredients().length, 1);
  card.inventoryIngredientIds.set(null);
  assert.equal(card.missingIngredients().length, 0);
  assert.equal(card.matchedIngredients().length, 1);
  card.inventoryIngredientIds.set([]);
  card.recipe.set({});
  assert.equal(card.missingIngredients().length, 0);
});
