const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const { RecipeDetailActionsService } = loadService('src/app/services/recipe-detail-actions.service.ts', {});

test('navbar interaction requests only reach the mounted loaded recipe and are blocked during a save or modal', () => {
  const actions = new RecipeDetailActionsService(), received = [];
  for (const kind of ['rating', 'annotation', 'pending']) actions[kind + '$'].subscribe(id => received.push([kind, id]));
  const request = id => { actions.requestRating(id); actions.requestAnnotation(id); actions.requestPending(id); };
  request('recipe-a'); assert.deepEqual(received, []);
  actions.recipeId.set('recipe-a'); actions.preferencesReady.set(true); actions.annotationReady.set(true); request('recipe-a');
  assert.deepEqual(received.map(([kind]) => kind), ['rating', 'annotation', 'pending']);
  actions.busy.set(true); request('recipe-a'); assert.equal(received.length, 3);
  actions.busy.set(false); actions.recipeId.set('recipe-b'); request('recipe-a'); assert.equal(received.length, 3);
  actions.recipeId.set(null); request('recipe-b'); assert.equal(received.length, 3);
});

test('annotations wait for their own lookup independently of personal preferences', () => {
  const actions = new RecipeDetailActionsService(), received = [];
  actions.recipeId.set('recipe');
  actions.rating$.subscribe(() => received.push('rating'));
  actions.pending$.subscribe(() => received.push('pending'));
  actions.annotation$.subscribe(() => received.push('annotation'));
  actions.requestRating('recipe'); actions.requestPending('recipe'); actions.requestAnnotation('recipe');
  assert.deepEqual(received, []);
  actions.annotationReady.set(true); actions.requestAnnotation('recipe');
  assert.deepEqual(received, ['annotation']);
  actions.preferencesReady.set(true); actions.requestRating('recipe'); actions.requestPending('recipe');
  assert.deepEqual(received, ['annotation', 'rating', 'pending']);
});

test('guests can request rating on the loaded published recipe and return to its rating form after login', () => {
  const { RecipeDetailPageComponent } = loadService('src/app/pages/recipe-detail/recipe-detail-page.component.ts', {}, {}, {
    '@angular/core': { Component: () => value => value },
  });
  const recipe = { id: 'recipe', status: 'published' }, requests = [], options = [];
  const state = { recipe, loading: false, error: false };
  const page = {
    auth: { user: () => null }, view: () => state, route: {},
    router: { createUrlTree: (_commands, config) => { options.push(config); return '/recipes/recipe?rate=1'; }, serializeUrl: value => value },
    login: { open: request => requests.push(request) },
  };
  RecipeDetailPageComponent.prototype.openRating.call(page, recipe);
  assert.equal(requests[0].returnUrl, '/recipes/recipe?rate=1');
  assert.equal(options[0].queryParams.rate, '1'); assert.equal(options[0].queryParamsHandling, 'merge');
  state.loading = true; RecipeDetailPageComponent.prototype.openRating.call(page, recipe);
  state.loading = false; state.error = true; RecipeDetailPageComponent.prototype.openRating.call(page, recipe);
  state.error = false; RecipeDetailPageComponent.prototype.openRating.call(page, { id: 'other', status: 'published' });
  RecipeDetailPageComponent.prototype.openRating.call(page, { id: 'recipe', status: 'draft' });
  assert.equal(requests.length, 1);
});
