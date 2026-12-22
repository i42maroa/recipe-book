const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');

const { RecipeDetailPageComponent } = loadService('src/app/pages/recipe-detail/recipe-detail-page.component.ts', {}, {}, {
  '@angular/core': { Component: () => value => value, untracked: read => read(), afterNextRender: read => read() },
});

function signal(value) {
  const read = () => value;
  read.set = next => { value = next; };
  return read;
}

function setup() {
  const recipe = { id: 'recipe', status: 'published' };
  const state = {
    owner: 'owner', view: { recipe, loading: false, error: false }, destroyed: false,
    ratingDialog: {}, ownReady: true, annotationBusy: false, annotationOpen: false,
    opens: 0, writes: 0, refreshes: 0, writeError: null, refreshError: null, holdWrite: null,
    errors: [], successes: [],
  };
  const annotations = {
    ownReady: () => state.ownReady, busy: () => state.annotationBusy, dialogOpen: () => state.annotationOpen,
    open: () => { state.opens++; state.annotationOpen = true; },
  };
  const page = Object.assign(Object.create(RecipeDetailPageComponent.prototype), {
    auth: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => false },
    destroy: { get destroyed() { return state.destroyed; } }, view: () => state.view,
    detailTab: signal('ingredients'), mobileLayout: () => false,
    preferenceScope: 'owner:recipe', preferenceRevision: 1,
    preferencesReady: signal(true), isRating: signal(true), savingRating: signal(false), ratingError: signal(''),
    pendingAnnotation: signal(null), ratingDialog: () => state.ratingDialog, annotations: () => annotations,
    ratingControl: { value: 8, setValue(value) { this.value = value; } },
    forms: { saving: () => false }, savingStatus: () => false, shoppingDialogOpen: () => false, alternativesOpen: () => false,
    community: {
      busy: () => false,
      preference: () => ({ rating: 8 }),
      async setPreference() { state.writes++; if (state.holdWrite) await state.holdWrite; if (state.writeError) throw state.writeError; },
    },
    recipeService: { async refresh() { state.refreshes++; if (state.refreshError) throw state.refreshError; } },
    notifications: { success: text => state.successes.push(text), error: text => state.errors.push(text) },
  });
  return { page, state, recipe };
}

test('a saved rating opens annotations once, after the rating dialog is destroyed and the own annotation is ready', async () => {
  const { page, state, recipe } = setup();
  await page.saveRating(recipe);
  assert.equal(state.writes, 1);
  assert.equal(page.isRating(), false);
  assert.equal(page.savingRating(), false);
  assert.equal(state.successes.length, 1);
  page.openPendingAnnotation();
  assert.equal(state.opens, 0);
  state.ratingDialog = undefined; state.ownReady = false;
  page.openPendingAnnotation();
  assert.equal(state.opens, 0);
  state.ownReady = true;
  page.openPendingAnnotation(); page.openPendingAnnotation();
  assert.equal(state.opens, 1);
  assert.equal(page.pendingAnnotation(), null);
});

test('failed or invalid ratings keep the rating form and never open annotations', async () => {
  for (const invalid of [false, true]) {
    const { page, state, recipe } = setup();
    if (invalid) page.ratingControl.value = 0;
    else state.writeError = Error('Rating rejected');
    await page.saveRating(recipe);
    state.ratingDialog = undefined;
    page.openPendingAnnotation();
    assert.equal(state.writes, invalid ? 0 : 1);
    assert.equal(state.opens, 0);
    assert.equal(state.refreshes, 0);
    assert.equal(page.pendingAnnotation(), null);
    assert.equal(page.isRating(), true);
    assert.ok(page.ratingError());
  }
});

test('an outdated account, recipe or component cannot open annotations after a rating save', async () => {
  for (const change of [
    ({ state }) => { state.owner = 'other-owner'; },
    ({ state }) => { state.owner = null; },
    ({ state }) => { state.view = { recipe: { id: 'other', status: 'published' } }; },
    ({ state }) => { state.view.loading = true; },
    ({ state }) => { state.destroyed = true; },
    ({ page }) => { page.preferenceRevision++; },
  ]) {
    const context = setup();
    await context.page.saveRating(context.recipe);
    change(context); context.state.ratingDialog = undefined;
    context.page.openPendingAnnotation();
    assert.equal(context.state.opens, 0);
    assert.equal(context.page.pendingAnnotation(), null);
  }
});

test('a response for an account that changed during the save cannot queue annotations', async () => {
  const { page, state, recipe } = setup();
  let release; state.holdWrite = new Promise(resolve => { release = resolve; });
  const saving = page.saveRating(recipe);
  state.owner = 'other-owner'; release(); await saving;
  assert.equal(page.pendingAnnotation(), null);
  assert.equal(state.opens, 0);
  assert.equal(state.refreshes, 0);
});

test('annotations can still open when refreshing the aggregate rating fails', async () => {
  const { page, state, recipe } = setup();
  state.refreshError = Error('Refresh failed');
  await page.saveRating(recipe);
  state.ratingDialog = undefined; page.openPendingAnnotation();
  assert.equal(state.opens, 1);
  assert.equal(state.successes.length, 1);
  assert.equal(state.errors.length, 1);
  assert.equal(page.ratingError(), '');
});

test('an existing open annotation is preserved and opening another rating cancels a pending handoff', async () => {
  const { page, state, recipe } = setup();
  await page.saveRating(recipe);
  state.ratingDialog = undefined; state.annotationOpen = true;
  page.openPendingAnnotation();
  assert.equal(state.opens, 0);
  assert.equal(page.pendingAnnotation(), null);
  state.annotationOpen = false;
  await page.saveRating(recipe);
  page.openRating(recipe);
  assert.equal(page.pendingAnnotation(), null);
  assert.equal(page.isRating(), true);
});
