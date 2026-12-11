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
  card.recipe.set(recipe); card.interactive.set(false);
  card.selectCard({});
  assert.equal(selected.length, 0);
  assert.equal(card.disabled(), false);
  card.interactive.set(true); card.selectCard({});
  assert.deepEqual(selected, [recipe]);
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

test('the favorite star requests a personal toggle without opening the recipe card', () => {
  const card = cardComponent(), recipe = { id: 'recipe', name: 'Arroz' };
  const favorites = [], selected = [], events = [];
  card.recipe.set(recipe); card.showFavorite.set(true);
  card.favoriteToggled.emit = value => favorites.push(value);
  card.selected.emit = value => selected.push(value);
  card.toggleFavorite({ stopPropagation: () => events.push('stop'), preventDefault: () => events.push('prevent') });
  assert.deepEqual(favorites, [recipe]); assert.deepEqual(selected, []);
  assert.deepEqual(events, ['stop', 'prevent']);
  card.favorite.set(true);
  card.toggleFavorite({ stopPropagation() {}, preventDefault() {} });
  assert.deepEqual(favorites, [recipe, recipe]);
});

test('preview cards and unavailable favorite controls cannot submit personal toggles', () => {
  const card = cardComponent(), favorites = [];
  card.recipe.set({ id: 'recipe' }); card.favoriteToggled.emit = value => favorites.push(value);
  const event = { stopPropagation() {}, preventDefault() {} };
  card.toggleFavorite(event);
  card.showFavorite.set(true); card.favoriteDisabled.set(true); card.toggleFavorite(event);
  card.favoriteDisabled.set(false); card.disabled.set(true); card.toggleFavorite(event);
  assert.deepEqual(favorites, []);
});

test('the pending icon toggles independently from favorites and does not open the recipe', () => {
  const card = cardComponent(), recipe = { id: 'recipe', name: 'Arroz' };
  const pending = [], favorites = [], selected = [], events = [];
  card.recipe.set(recipe); card.showPending.set(true); card.favorite.set(true);
  card.pendingToggled.emit = value => pending.push(value);
  card.favoriteToggled.emit = value => favorites.push(value);
  card.selected.emit = value => selected.push(value);
  card.togglePending({ stopPropagation: () => events.push('stop'), preventDefault: () => events.push('prevent') });
  assert.deepEqual(pending, [recipe]); assert.deepEqual(favorites, []); assert.deepEqual(selected, []);
  assert.equal(card.favorite(), true); assert.deepEqual(events, ['stop', 'prevent']);
  card.pending.set(true); card.togglePending({ stopPropagation() {}, preventDefault() {} });
  assert.deepEqual(pending, [recipe, recipe]);
});

test('hidden, disabled and saving pending controls cannot submit changes', () => {
  const card = cardComponent(), pending = [];
  card.recipe.set({ id: 'recipe' }); card.pendingToggled.emit = value => pending.push(value);
  const event = { stopPropagation() {}, preventDefault() {} };
  card.togglePending(event);
  card.showPending.set(true); card.pendingDisabled.set(true); card.togglePending(event);
  card.pendingDisabled.set(false); card.disabled.set(true); card.togglePending(event);
  assert.deepEqual(pending, []);
});
