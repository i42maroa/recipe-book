const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture() {
  const state = { owner: 'owner-a', effects: [], cleanup: [], calls: [], rows: [{ id: 'note-a', recipe_id: 'recipe-a', body: 'Mi anotación' }], error: null, hold: null };
  const injections = {
    AuthService: { user: () => state.owner ? { id: state.owner } : null },
    DestroyRef: { destroyed: false, onDestroy: callback => state.cleanup.push(callback) },
    CommunityService: {
      loadProfile: async () => { state.calls.push({ type: 'profile' }); },
      comments: async (recipeId, own, offset = 0) => {
        state.calls.push({ type: 'comments', owner: state.owner, recipeId, own, offset });
        const rows = structuredClone(state.rows), hold = state.hold; state.hold = null;
        if (hold) await hold;
        if (state.error) throw state.error;
        return rows;
      },
      load: () => { throw Error('Annotations must not read preferences'); },
    },
  };
  const signal = value => { const read = () => value; read.set = next => { value = next; }; read.update = change => { value = change(value); }; return read; };
  const { ProfilePageComponent } = loadService('src/app/pages/profile/profile-page.component.ts', injections, {}, {
    '@angular/core': { Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', signal,
      untracked: run => run(), effect: run => { state.effects.push(run); run(); } },
  });
  const page = new ProfilePageComponent();
  const flush = async () => { await new Promise(setImmediate); state.effects.forEach(run => run()); await new Promise(setImmediate); };
  return { page, state, flush };
}

test('profile loads only the current account annotations and profile without preferences or recipe cards', async () => {
  const { page, state, flush } = fixture(); await flush();
  assert.deepEqual(plain(page.contributions()), state.rows);
  assert.deepEqual(plain(state.calls), [{ type: 'profile' }, { type: 'comments', owner: 'owner-a', own: true, offset: 0 }]);
  assert.equal(page.annotationsLoading(), false); assert.equal(page.moreAnnotations(), false);
});

test('profile annotations paginate with duplicate request protection and preserve existing entries after a failed page', async () => {
  const { page, state, flush } = fixture();
  // The initial request captured its rows before the fixture returned; explicitly reload the full page.
  await flush(); state.rows = Array.from({ length: 50 }, (_, index) => ({ id: 'note-' + index, recipe_id: 'recipe-a', body: String(index) }));
  await page.loadAnnotations(); assert.equal(page.moreAnnotations(), true);
  state.error = Error('Offline'); await page.loadMoreAnnotations();
  assert.equal(page.contributions().length, 50); assert.match(page.annotationsError(), /más anotaciones/);
  state.error = null; state.rows = [{ id: 'last-note', recipe_id: 'recipe-b', body: 'Última' }];
  const held = gate(); state.hold = held.promise;
  const next = page.loadMoreAnnotations(), count = state.calls.length; await page.loadMoreAnnotations();
  assert.equal(state.calls.length, count); assert.equal(state.calls.at(-1).offset, 50);
  held.resolve(); await next;
  assert.equal(page.contributions().length, 51); assert.equal(page.moreAnnotations(), false); assert.equal(page.annotationsError(), '');
});

test('account changes and page destruction discard late personal annotation responses', async () => {
  const { page, state, flush } = fixture(); await flush();
  const held = gate(); state.hold = held.promise; const previous = page.loadAnnotations();
  state.owner = 'owner-b'; state.rows = [{ id: 'note-b', recipe_id: 'recipe-b', body: 'De otra cuenta' }]; await flush();
  assert.deepEqual(plain(page.contributions()), state.rows);
  held.resolve(); await previous; assert.deepEqual(plain(page.contributions()), state.rows);
  const destroyed = gate(); state.hold = destroyed.promise; const pending = page.loadAnnotations();
  state.cleanup.forEach(run => run()); destroyed.resolve(); await pending;
  assert.deepEqual(plain(page.contributions()), state.rows);
  state.owner = null; await flush(); assert.deepEqual(plain(page.contributions()), []);
});
