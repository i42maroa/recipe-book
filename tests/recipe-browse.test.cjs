const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BehaviorSubject, Subject, takeUntil } = require('rxjs');
const { loadService } = require('./helpers/load-service.cjs');
const search = loadService('src/app/utils/search.utils.ts', {});
const filters = loadService('src/app/utils/recipe-filters.utils.ts', {}, {}, { './search.utils': search });
const plain = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(setImmediate);
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

async function setup({ type, query, ingredients, difficulty, time, status, editor = false, shared, reducedMotion = false } = {}) {
  await import('@angular/compiler');
  const forms = await import('@angular/forms');
  const state = shared?.state ?? { calls: [], stats: 0, preferences: 0, editor, hold: null, notifications: [], position: [0, 0] };
  const changes = shared?.changes ?? new BehaviorSubject(0);
  const auth = { user: () => state.editor ? { id: 'editor' } : null, canEdit: () => state.editor };
  const api = shared?.api ?? { pageSize: 20, changes$: changes, stats$: new BehaviorSubject({ draft: 0, pending: 0, done: 35 }),
    loadStats: async () => { state.stats++; },
    getBatch: async (filters, offset, limit, signal) => {
      state.calls.push({ filters: structuredClone(filters), offset, limit, signal });
      if (state.hold) { const held = state.hold; state.hold = null; await held; }
      return { items: Array.from({ length: Math.min(limit, 35 - offset) }, (_, index) => ({ id: 'recipe-' + (offset + index), name: 'Arroz' })), total: 35, offset };
    },
  };
  const list = shared?.list ?? new (loadService('src/app/services/recipe-list.service.ts', {
    AuthService: auth, RecipeService: api, NotificationService: { error: message => state.notifications.push(message) },
  }, {}, { '../utils/recipe-filters.utils': filters }).RecipeListService)();
  const params = new BehaviorSubject(new Map([...(type ? [['type', type]] : []), ...(query ? [['q', query]] : []), ...(ingredients ? [['ingredients', ingredients.join(',')]] : []), ...(difficulty ? [['difficulty', difficulty]] : []), ...(time ? [['time', time]] : []), ...(status ? [['status', status]] : [])]));
  const events = new Subject(), destroyed = new Subject(), effects = [], cleanup = [];
  const frames = new Map(), scrolls = [];
  let frameId = 0;
  const heading = { nativeElement: { scrollIntoView: options => scrolls.push(options) } };
  const renderFrame = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(run => run()); };
  class NavigationStart {}
  class Scroll {}
  const injections = {
    RecipeService: api, RecipeListService: list, AuthService: auth,
    IngredientService: { ingredientIndex$: new BehaviorSubject({ byId: new Map([['tomate', { id: 'tomate', name: 'Tomate' }]]) }), ensureLoaded: async () => undefined },
    ViewportScroller: { getScrollPosition: () => state.position, scrollToPosition: value => { state.position = value; } },
    DOCUMENT: { defaultView: {
      requestAnimationFrame: run => { frames.set(++frameId, run); return frameId; },
      cancelAnimationFrame: id => frames.delete(id), matchMedia: () => ({ matches: reducedMotion }),
    } },
    DestroyRef: { destroyed: false, onDestroy: callback => cleanup.push(callback) },
    ActivatedRoute: { get snapshot() { return { queryParamMap: params.value }; }, queryParamMap: params },
    Router: { events, navigate: async (_commands, options) => {
      await Promise.resolve();
      if (options?.queryParams) {
        const next = options.queryParamsHandling === 'merge' ? new Map(params.value) : new Map();
        for (const [key, value] of Object.entries(options.queryParams)) value === null ? next.delete(key) : next.set(key, value);
        params.next(next);
      }
      return true;
    } }, FormBuilder: new forms.FormBuilder(),
    CommunityService: { load: async () => { state.preferences++; } },
    LoginDialogService: { open() {} }, FormService: {}, LoadingService: {},
  };
  const signal = value => { const read = () => value; read.set = next => { value = next; }; return read; };
  const { RecipesPageComponent } = loadService('src/app/pages/recipes/recipes-page.component.ts', injections, {}, {
    '@angular/core': { Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', signal,
      computed: read => read, viewChild: name => () => name === 'recipeResultsHeading' ? heading : undefined, untracked: run => run(), effect: run => effects.push(run) },
    '@angular/forms': { ...forms, FormBuilder: 'FormBuilder' },
    '@angular/router': { ActivatedRoute: 'ActivatedRoute', Router: 'Router', NavigationStart, Scroll },
    '@angular/core/rxjs-interop': { takeUntilDestroyed: () => source => source.pipe(takeUntil(destroyed)) },
    '../../utils/search.utils': search, '../../utils/recipe-filters.utils': filters,
    '../../components/shared/filters/recipe-filter-options': loadService('src/app/components/shared/filters/recipe-filter-options.ts', {}),
  });
  const page = new RecipesPageComponent(); effects.forEach(run => run());
  const pages = [], subscription = page.page$.subscribe(value => pages.push(value));
  const flush = async () => { await settle(); effects.forEach(run => run()); await settle(); };
  const select = value => params.next(new Map(value ? [['type', value]] : []));
  const destroy = () => { subscription.unsubscribe(); destroyed.next(); injections.DestroyRef.destroyed = true; cleanup.forEach(run => run()); };
  await flush();
  // Tests below measure interactions after the first paginated landing-page read.
  const initialCalls = !type && !query && !ingredients && !difficulty && !time && !status && !shared ? state.calls.splice(0) : [];
  return { page, state, list, changes, api, pages, flush, select, destroy, events, NavigationStart, Scroll, params, scrolls, renderFrame, initialCalls };
}

test('active filter removal clears only its URL parameter, syncs the controls and restarts the results', async () => {
  const view = await setup({ editor: true, type: 'Plato', status: 'pending', query: 'Sopa', difficulty: 'Difícil', time: 'under-30', ingredients: ['tomate', 'cebolla'] });
  view.page.loadMore(); await view.flush();
  view.page.search.setValue('Texto sin enviar');
  const cases = [['difficulty', undefined, 'difficulty'], ['ingredient', 'tomate', 'ingredients'], ['search', undefined, 'q'], ['time', undefined, 'time'], ['ingredient', 'cebolla', 'ingredients']];
  for (const [filter, id, key] of cases) {
    const previous = new Map(view.params.value), count = view.state.calls.length;
    view.page.removeAppliedFilter(filter, id); await view.flush();
    assert.equal(view.state.calls.length, count + 1);
    assert.equal(view.state.calls.at(-1).offset, 0);
    for (const [param, value] of previous) if (param !== key) assert.equal(view.params.value.get(param), value);
    if (filter === 'ingredient' && id === 'tomate') assert.equal(view.params.value.get(key), 'cebolla');
    else assert.equal(view.params.value.has(key), false);
    assert.equal(view.page.search.value, view.params.value.get('q') ?? '');
    assert.deepEqual(plain(view.page.entryIngredientIds()), plain(view.list.filters.ingredientIds));
    assert.equal(view.page.draftDifficulty(), view.list.filters.difficulty);
    assert.equal(view.page.draftTime(), view.list.filters.time ?? '');
  }
  assert.equal(view.list.filters.pending, 'pending');
  assert.deepEqual(plain(view.list.filters.mealType), ['Plato']);
  view.destroy();
  const last = await setup({ difficulty: 'Difícil' });
  last.page.removeAppliedFilter('difficulty'); await last.flush();
  assert.equal(last.page.showResults(), true); assert.equal(last.list.filters.difficulty, '');
  last.destroy();
});

test('Todas starts with one bounded page and loads more only on request, preserving admin counters', async () => {
  for (const editor of [false, true]) {
    const view = await setup({ editor }); await view.flush();
    assert.equal(view.page.categories.length, 4); assert.deepEqual(plain(view.page.selectedCategories()), []);
    assert.equal(view.page.showResults(), true); assert.equal(view.initialCalls.length, 1);
    assert.equal(view.initialCalls[0].limit, 20); assert.equal(view.initialCalls[0].offset, 0);
    assert.equal(view.pages.at(-1).items.length, 20); assert.equal(view.state.calls.length, 0);
    view.page.loadMore(); await view.flush();
    assert.equal(view.state.calls.length, 1); assert.equal(view.state.calls[0].offset, 20); assert.equal(view.state.calls[0].limit, 10);
    assert.equal(view.state.stats, editor ? 1 : 0); view.destroy();
  }
});

test('admin status filters work without categories and restore after returning from a recipe', async () => {
  const view = await setup({ editor: true }); await view.flush();
  for (const status of ['draft', 'pending', 'done']) {
    view.page.showRecipes(status); await view.flush();
    assert.equal(view.page.showResults(), true);
    assert.deepEqual(plain(view.page.selectedCategories()), []);
    assert.equal(view.state.calls.at(-1).filters.pending, status);
    assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), []);
    assert.equal(view.state.calls.at(-1).offset, 0);
    assert.equal(view.params.value.get('status'), status);
  }
  view.page.searchRecipes(); await view.flush();
  assert.equal(view.page.entrySearchError(), false);
  const count = view.state.calls.length; view.destroy();
  const back = await setup({ status: 'done', editor: true, shared: view }); await back.flush();
  assert.equal(back.page.showResults(), true); assert.equal(back.state.calls.length, count);
  back.destroy();
});

test('admin status clicks scroll after recipes load, including repeated clicks and reduced motion', async () => {
  for (const reducedMotion of [false, true]) {
    const view = await setup({ editor: true, type: 'Plato', ingredients: ['tomate'], reducedMotion }); await view.flush();
    for (const status of ['draft', 'pending', 'done']) {
      const held = gate(); view.state.hold = held.promise;
      const before = view.scrolls.length;
      view.page.showRecipes(status); await view.flush();
      view.events.next(new view.Scroll()); view.renderFrame();
      assert.equal(view.scrolls.length, before);
      held.resolve(); await view.flush(); view.renderFrame();
      assert.equal(view.scrolls.length, before + 1);
      assert.deepEqual(plain(view.scrolls.at(-1)), { behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
      assert.equal(view.state.calls.at(-1).filters.pending, status);
      assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), ['Plato']);
      assert.deepEqual(plain(view.state.calls.at(-1).filters.ingredientIds), ['tomate']);
      const requests = view.state.calls.length;
      view.page.showRecipes(status); await view.flush();
      view.events.next(new view.Scroll()); view.renderFrame();
      assert.equal(view.scrolls.length, before + 2);
      assert.equal(view.state.calls.length, requests);
    }
    view.destroy();
  }
});

test('status links respect admin permissions while guests browse only published recipes', async () => {
  const view = await setup({ status: 'draft' }); await view.flush();
  assert.equal(view.page.showResults(), true); assert.equal(view.state.calls.at(-1).filters.pending, 'done');
  view.state.editor = true; await view.flush();
  assert.equal(view.page.showResults(), true); assert.equal(view.state.calls.at(-1).filters.pending, 'draft');
  assert.ok(view.state.stats > 0);
  view.state.editor = false; await view.flush();
  assert.equal(view.page.showResults(), true); assert.equal(view.list.filters.pending, 'done');
  view.destroy();
  const invalid = await setup({ status: 'unknown', editor: true }); await invalid.flush();
  assert.equal(invalid.page.showResults(), true); assert.equal(invalid.state.calls.at(-1).limit, 20);
  invalid.destroy();
});

test('specific category, difficulty and ingredient edits wait for Search and apply together in one request', async () => {
  const view = await setup();
  view.page.draftCategories.set(['Entrante']); view.page.draftDifficulty.set('Media'); view.page.entryIngredientIds.set(['tomate']);
  await view.flush(); assert.deepEqual(view.state.calls, []);
  view.page.searchRecipes(); await view.flush();
  assert.equal(view.state.calls.length, 1);
  assert.deepEqual(plain(view.state.calls[0].filters), { search: '', pending: 'done', sort: 'recent', mealType: ['Entrante'], difficulty: 'Media', ingredientIds: ['tomate'] });
  assert.deepEqual(plain(view.page.appliedFilters()), plain(view.state.calls[0].filters));
  view.page.draftCategories.set(['Postre']); view.page.draftDifficulty.set('Difícil'); view.page.entryIngredientIds.set(['azucar']);
  await view.flush(); assert.equal(view.state.calls.length, 1);
  assert.deepEqual(plain(view.list.filters.mealType), ['Entrante']);
  assert.equal(view.page.appliedFilters().difficulty, 'Media');
  view.page.searchRecipes(); await view.flush();
  assert.equal(view.state.calls.length, 2); assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), ['Postre']);
  assert.equal(view.state.calls.at(-1).filters.difficulty, 'Difícil');
  assert.equal(view.page.appliedFilters().difficulty, 'Difícil');
  view.destroy();
});

test('time searches submit independently, reset pagination when changed, and restore the saved list after recipe navigation', async () => {
  const first = await setup();
  first.page.draftTime.set('under-15'); await first.flush();
  assert.deepEqual(first.state.calls, []);
  first.page.searchRecipes(); await first.flush();
  assert.equal(first.page.entrySearchError(), false);
  assert.equal(first.list.filters.time, 'under-15');
  assert.equal(first.params.value.get('time'), 'under-15');
  first.page.loadMore(); await first.flush();
  assert.equal(first.pages.at(-1).items.length, 30);
  first.page.draftTime.set('over-60'); first.page.searchRecipes(); await first.flush();
  assert.equal(first.state.calls.at(-1).filters.time, 'over-60');
  assert.equal(first.state.calls.at(-1).offset, 0);
  assert.equal(first.pages.at(-1).items.length, 20);
  first.page.sortFilter.setValue('time'); await first.flush();
  const count = first.state.calls.length; first.destroy();
  const back = await setup({ time: 'over-60', shared: first }); await back.flush();
  assert.equal(back.state.calls.length, count);
  assert.equal(back.page.draftTime(), 'over-60');
  assert.equal(back.page.sortFilter.value, 'time');
  back.destroy();
});

test('time combines with category, difficulty and ingredients, clears cleanly and rejects unknown URL values', async () => {
  const invalid = await setup({ time: 'unknown' }); await invalid.flush();
  assert.equal(invalid.page.draftTime(), ''); assert.equal(invalid.state.calls.at(-1).filters.time, undefined); invalid.destroy();
  const view = await setup({ type: 'Plato', difficulty: 'Fácil', time: 'under-45', ingredients: ['tomate'] }); await view.flush();
  assert.deepEqual(plain(view.state.calls[0].filters), { search: '', pending: 'done', sort: 'recent', mealType: ['Plato'], difficulty: 'Fácil', ingredientIds: ['tomate'], time: 'under-45' });
  view.page.draftTime.set(''); view.page.searchRecipes(); await view.flush();
  assert.equal(view.params.value.has('time'), false);
  assert.equal(view.list.filters.time, undefined);
  assert.equal(view.list.filters.difficulty, 'Fácil');
  assert.deepEqual(plain(view.list.filters.ingredientIds), ['tomate']);
  view.destroy();
});

test('returning to Todas aborts a pending category request and reuses the bounded cached page until invalidated', async () => {
  const view = await setup(); const held = gate(); view.state.hold = held.promise;
  view.select('Plato'); await settle(); const request = view.state.calls[0];
  view.select(undefined); await view.flush();
  assert.equal(request.signal.aborted, true); assert.equal(view.state.calls.length, 1);
  assert.deepEqual(plain(view.page.selectedCategories()), []); assert.equal(view.pages.at(-1).items.length, 20);
  view.changes.next(1); await view.flush();
  assert.equal(view.state.calls.length, 2); assert.equal(view.state.calls.at(-1).limit, 20);
  held.resolve(); await view.flush(); assert.equal(view.pages.at(-1).items.length, 20);
  assert.deepEqual(view.state.notifications, []); view.destroy();
});

test('deep links select only known categories and changing categories cancels the previous request', async () => {
  const invalid = await setup({ type: 'Unknown' }); await invalid.flush(); assert.equal(invalid.state.calls.length, 1); assert.equal(invalid.state.calls[0].limit, 20); invalid.destroy();
  const view = await setup({ type: 'Postre' }); await view.flush();
  assert.deepEqual(plain(view.state.calls[0].filters.mealType), ['Postre']);
  const held = gate(); view.state.hold = held.promise; view.select('Desayuno'); await settle();
  const breakfast = view.state.calls.at(-1); view.select('Entrante'); await view.flush();
  assert.equal(breakfast.signal.aborted, true); assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), ['Entrante']);
  held.resolve(); await view.flush(); assert.ok(view.state.calls.every(call => call.filters.mealType.length)); view.destroy();
});

test('returning from a detail restores submitted filters, sorting, loaded window and scroll without another read', async () => {
  const first = await setup({ type: 'Plato', difficulty: 'Fácil', ingredients: ['tomate'] }); await first.flush();
  first.page.sortFilter.setValue('name'); await first.flush();
  first.page.loadMore(); await first.flush(); assert.equal(first.pages.at(-1).items.length, 30);
  first.state.position = [0, 1600]; first.events.next(new first.NavigationStart()); first.destroy();
  const count = first.state.calls.length;
  const back = await setup({ type: 'Plato', difficulty: 'Fácil', ingredients: ['tomate'], shared: first }); await back.flush();
  assert.equal(back.state.calls.length, count); assert.equal(back.page.draftDifficulty(), 'Fácil');
  assert.equal(back.page.sortFilter.value, 'name'); assert.deepEqual(plain(back.page.entryIngredientIds()), ['tomate']);
  assert.deepEqual(plain(back.list.scrollPosition), [0, 1600]); assert.equal(back.pages.at(-1).items.length, 30);
  back.destroy();
});

test('name searches wait for submission and combine selected filters and ingredients', async () => {
  const view = await setup();
  view.page.draftCategories.set(['Postre']); view.page.draftDifficulty.set('Difícil'); view.page.entryIngredientIds.set(['azucar']);
  view.page.search.setValue('a'); await view.flush(); assert.deepEqual(view.state.calls, []);
  view.page.search.setValue('ar'); await view.flush(); assert.deepEqual(view.state.calls, []);
  view.page.search.setValue('arroz'); await new Promise(resolve => setTimeout(resolve, 350)); await view.flush();
  assert.deepEqual(view.state.calls, []); assert.equal(view.params.value.has('q'), false);
  view.page.searchRecipes(); await view.flush();
  assert.equal(view.page.showResults(), true); assert.deepEqual(plain(view.page.selectedCategories()), ['Postre']);
  assert.equal(view.state.calls.length, 1); assert.equal(view.state.calls[0].filters.search, 'arroz'); assert.deepEqual(plain(view.state.calls[0].filters.mealType), ['Postre']);
  assert.equal(view.state.calls[0].filters.difficulty, 'Difícil'); assert.deepEqual(plain(view.state.calls[0].filters.ingredientIds), ['azucar']);
  assert.deepEqual(plain(view.page.draftCategories()), ['Postre']);
  view.destroy();
});

test('changing a global search updates its URL once and clearing it preserves the selected admin status', async () => {
  const view = await setup({ query: 'arroz', editor: true }); await view.flush();
  view.page.showRecipes('pending'); await view.flush(); assert.equal(view.state.calls.at(-1).filters.search, 'arroz');
  const count = view.state.calls.length;
  view.page.search.setValue('sopa'); await view.flush();
  assert.equal(view.state.calls.length, count); assert.equal(view.params.value.get('q'), 'arroz');
  view.page.searchRecipes(); await view.flush();
  assert.equal(view.state.calls.length, count + 1); assert.equal(view.state.calls.at(-1).filters.search, 'sopa');
  const held = gate(); view.state.hold = held.promise; view.page.search.setValue('pasta');
  view.page.searchRecipes(); await view.flush();
  const pending = view.state.calls.at(-1); const beforeClear = view.state.calls.length;
  view.page.search.setValue(''); await view.flush();
  assert.equal(pending.signal.aborted, false); assert.equal(view.params.value.get('q'), 'pasta');
  view.page.searchRecipes(); await view.flush();
  assert.equal(pending.signal.aborted, true); assert.equal(view.page.showResults(), true); assert.equal(view.page.search.value, '');
  assert.equal(view.state.calls.length, beforeClear + 1);
  assert.equal(view.state.calls.at(-1).filters.pending, 'pending');
  assert.equal(view.state.calls.at(-1).filters.search, '');
  held.resolve(); await view.flush(); view.destroy();
});

test('submitting waits for matching recipes before scrolling, including repeated searches and reduced motion', async () => {
  for (const reducedMotion of [false, true]) {
    const view = await setup({ reducedMotion }); await view.flush();
    const held = gate(); view.state.hold = held.promise;
    view.page.search.setValue('arroz'); view.page.searchRecipes(); await view.flush();
    view.events.next(new view.Scroll()); view.renderFrame();
    assert.deepEqual(view.scrolls, []);
    held.resolve(); await view.flush(); view.renderFrame();
    assert.deepEqual(plain(view.scrolls), [{ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' }]);
    assert.equal(view.state.calls[0].filters.search, 'arroz');
    view.page.searchRecipes(); await view.flush();
    view.events.next(new view.Scroll()); view.renderFrame();
    assert.equal(view.scrolls.length, 2); assert.equal(view.state.calls.length, 1);
    view.destroy();
  }
});

test('specific searches work independently by category, difficulty or ingredient, including difficulty off', async () => {
  for (const [category, difficulty, ingredients] of [['Postre', '', []], ['', 'Fácil', []], ['', '', ['tomate']]]) {
    const view = await setup();
    view.page.draftCategories.set(category ? [category] : []); view.page.draftDifficulty.set(difficulty); view.page.entryIngredientIds.set(ingredients);
    await view.flush(); assert.deepEqual(view.state.calls, []);
    view.page.searchRecipes(); await view.flush();
    assert.equal(view.page.entrySearchError(), false); assert.equal(view.page.showResults(), true);
    assert.equal(view.state.calls.length, 1);
    assert.deepEqual(plain(view.state.calls[0].filters.ingredientIds), ingredients);
    assert.equal(view.state.calls[0].filters.search, ''); assert.deepEqual(plain(view.state.calls[0].filters.mealType), category ? [category] : []);
    assert.equal(view.state.calls[0].filters.difficulty, difficulty);
    view.destroy();
  }
});

test('global ingredient criteria survive status changes and detail return without another recipe read', async () => {
  const first = await setup({ ingredients: ['tomate'], editor: true }); await first.flush();
  first.page.showRecipes('pending'); await first.flush();
  assert.deepEqual(plain(first.state.calls.at(-1).filters.ingredientIds), ['tomate']);
  assert.equal(first.page.showResults(), true);
  const count = first.state.calls.length; first.destroy();
  const back = await setup({ ingredients: ['tomate'], status: 'pending', editor: true, shared: first }); await back.flush();
  assert.equal(back.state.calls.length, count);
  assert.deepEqual(plain(back.page.ingredientFilter.value), ['tomate']); back.destroy();
});

test('an empty search keeps the cached Todas page and submitting applies name and category once', async () => {
  const view = await setup(); view.page.searchRecipes(); await view.flush();
  assert.equal(view.page.entrySearchError(), false); assert.deepEqual(view.state.calls, []);
  view.page.search.setValue('arroz'); view.page.draftCategories.set(['Plato']); view.page.searchRecipes(); await view.flush();
  await new Promise(resolve => setTimeout(resolve, 350)); await view.flush();
  assert.equal(view.state.calls.length, 1); assert.deepEqual(plain(view.state.calls[0].filters.mealType), ['Plato']);
  assert.equal(view.state.calls[0].filters.search, 'arroz'); view.destroy();
});

test('category clicks scroll to loaded results, replace the selection and restore after returning from a recipe', async () => {
  const view = await setup();
  const held = gate(); view.state.hold = held.promise;
  view.page.selectCategory('Plato'); await view.flush();
  assert.equal(view.state.calls.length, 1);
  assert.deepEqual(plain(view.state.calls[0].filters.mealType), ['Plato']);
  view.events.next(new view.Scroll()); view.renderFrame();
  assert.deepEqual(view.scrolls, []);
  held.resolve(); await view.flush(); view.renderFrame();
  assert.deepEqual(plain(view.scrolls), [{ behavior: 'smooth', block: 'start' }]);
  view.page.selectCategory('Postre'); await view.flush();
  view.events.next(new view.Scroll()); view.renderFrame();
  assert.equal(view.scrolls.length, 2);
  assert.equal(view.state.calls.length, 2);
  assert.deepEqual(plain(view.page.draftCategories()), ['Postre']);
  assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), ['Postre']);
  assert.equal(view.params.value.get('type'), 'Postre');
  view.page.sortFilter.setValue('name'); view.page.loadMore(); await view.flush();
  const count = view.state.calls.length; view.destroy();
  const back = await setup({ type: 'Postre,Plato,Plato,Unknown', shared: view }); await back.flush();
  assert.equal(back.state.calls.length, count);
  assert.deepEqual(plain(back.page.draftCategories()), ['Postre']);
  assert.equal(back.page.sortFilter.value, 'name');
  assert.equal(back.page.categoryLabel(), 'Postres');
  back.page.selectCategory('Plato'); await back.flush();
  back.events.next(new back.Scroll()); back.renderFrame();
  assert.deepEqual(plain(back.scrolls), [{ behavior: 'smooth', block: 'start' }]);
  assert.deepEqual(plain(back.page.draftCategories()), ['Plato']);
  assert.equal(back.state.calls.length, count + 1);
  assert.deepEqual(plain(back.state.calls.at(-1).filters.mealType), ['Plato']);
  assert.equal(back.state.calls.at(-1).offset, 0); back.destroy();
});

test('deselecting the final category leaves other filters active', async () => {
  const view = await setup({ type: 'Postre', difficulty: 'Fácil' }); await view.flush();
  view.page.selectCategory('Postre'); await view.flush();
  assert.equal(view.state.calls.length, 2);
  assert.equal(view.page.showResults(), true);
  assert.equal(view.params.value.has('type'), false);
  assert.deepEqual(plain(view.state.calls.at(-1).filters.mealType), []);
  assert.equal(view.state.calls.at(-1).filters.difficulty, 'Fácil');
  assert.equal(view.page.entrySearchError(), false);
  view.destroy();
});

test('deselecting the final category cancels its request and loads a bounded Todas page', async () => {
  const view = await setup(); const held = gate(); view.state.hold = held.promise;
  view.page.selectCategory('Plato'); await view.flush();
  const request = view.state.calls[0];
  view.page.selectCategory('Plato'); await view.flush();
  assert.equal(request.signal.aborted, true);
  assert.equal(view.state.calls.length, 1);
  assert.equal(view.page.showResults(), true);
  assert.equal(view.page.entrySearchError(), false);
  assert.equal(view.params.value.has('type'), false);
  held.resolve(); await view.flush(); view.destroy();
});

test('the unified search switches modes without a late name request and ingredient changes search automatically', async () => {
  const view = await setup();
  view.page.search.setValue('arroz');
  view.page.setSearchBy('ingredients');
  await new Promise(resolve => setTimeout(resolve, 350)); await view.flush();
  assert.equal(view.page.searchBy(), 'ingredients'); assert.deepEqual(view.state.calls, []);
  view.page.searchIngredients(['tomate']); await view.flush();
  assert.equal(view.state.calls.length, 1);
  assert.equal(view.list.filters.search, 'arroz');
  assert.deepEqual(plain(view.list.filters.ingredientIds), ['tomate']);
  view.page.selectCategory('Plato'); await view.flush();
  view.page.searchRecipes(); await view.flush();
  assert.deepEqual(plain(view.list.filters.mealType), ['Plato']); assert.equal(view.list.filters.search, 'arroz');
  assert.deepEqual(plain(view.list.filters.ingredientIds), ['tomate']);
  view.page.searchIngredients([]); await view.flush();
  assert.deepEqual(plain(view.list.filters.ingredientIds), []); assert.equal(view.list.filters.search, 'arroz');
  const count = view.state.calls.length; view.destroy();
  const back = await setup({ type: 'Plato', query: 'arroz', shared: view }); await back.flush();
  assert.equal(back.state.calls.length, count); assert.equal(back.page.searchBy(), 'name'); back.destroy();
  const ingredients = await setup({ ingredients: ['tomate'] }); await ingredients.flush();
  assert.equal(ingredients.page.searchBy(), 'ingredients');
  ingredients.page.searchIngredients([]); await ingredients.flush();
  assert.equal(ingredients.page.showResults(), true); assert.equal(ingredients.state.calls.length, 2); ingredients.destroy();
});

test('desktop filters apply directly, Todas preserves other filters and the mobile panel applies its pair in one request', async () => {
  const view = await setup();
  view.page.selectTime('under-120'); await view.flush();
  assert.equal(view.state.calls.length, 1); assert.equal(view.list.filters.time, 'under-120');
  view.page.selectDifficulty('Media'); await view.flush(); assert.equal(view.list.filters.difficulty, 'Media');
  view.page.selectCategory('Plato'); await view.flush();
  view.page.selectAllCategories(); await view.flush();
  assert.deepEqual(plain(view.page.selectedCategories()), []); assert.equal(view.list.filters.difficulty, 'Media');
  assert.equal(view.list.filters.time, 'under-120');
  const before = view.state.calls.length;
  view.page.applyBrowseFilters({ time: 'under-30', difficulty: 'Fácil' }); await view.flush();
  assert.equal(view.state.calls.length, before + 1); assert.equal(view.params.value.get('time'), 'under-30');
  assert.equal(view.list.filters.difficulty, 'Fácil'); view.destroy();
});
