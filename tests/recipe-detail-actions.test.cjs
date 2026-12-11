const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const { RecipeDetailActionsService } = loadService('src/app/services/recipe-detail-actions.service.ts', {});

test('navbar interaction requests only reach the mounted loaded recipe and are blocked during a save or modal', () => {
  const actions = new RecipeDetailActionsService(), received = [];
  for (const kind of ['rating', 'annotation', 'pending', 'planning']) actions[kind + '$'].subscribe(id => received.push([kind, id]));
  const request = id => { actions.requestRating(id); actions.requestAnnotation(id); actions.requestPending(id); actions.requestPlanning(id); };
  request('recipe-a'); assert.deepEqual(received, []);
  actions.recipeId.set('recipe-a'); actions.preferencesReady.set(true); actions.annotationReady.set(true); request('recipe-a');
  assert.deepEqual(received.map(([kind]) => kind), ['rating', 'annotation', 'pending', 'planning']);
  actions.busy.set(true); request('recipe-a'); assert.equal(received.length, 4);
  actions.busy.set(false); actions.recipeId.set('recipe-b'); request('recipe-a'); assert.equal(received.length, 4);
  actions.recipeId.set(null); request('recipe-b'); assert.equal(received.length, 4);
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
