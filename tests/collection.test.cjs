const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture({ favorites = true, list = favorites ? 'favorites' : undefined, owner = 'owner-a', communityBusy = false } = {}) {
  const state = { owner, effects: [], cleanup: [], calls: [], opens: [], navigations: [], cardError: null, saveError: null, holdCards: null, holdSave: null,
    preferences: [{ recipe_id: 'favorite-a', favorite: true, to_cook: true, rating: 8 }, { recipe_id: 'pending-a', favorite: false, to_cook: true, rating: null }],
    cards: [{ id: 'favorite-a', name: 'Arroz' }], communityBusy,
  };
  const injections = {
    AuthService: { user: () => state.owner ? { id: state.owner } : null },
    DestroyRef: { destroyed: false, onDestroy: callback => state.cleanup.push(callback) },
    ActivatedRoute: { snapshot: { data: { list } } },
    LoginDialogService: { open: request => state.opens.push(request) },
    Router: { navigate: async target => { state.navigations.push(target); } },
    RecipeService: { getCardsByIds: async (ids, signal) => {
      state.calls.push({ type: 'cards', ids: [...ids], signal }); const cards = structuredClone(state.cards);
      if (state.holdCards) { const held = state.holdCards; state.holdCards = null; await held; }
      if (state.cardError) throw state.cardError; return cards;
    } },
    CommunityService: { preferences: () => state.preferences, busy: () => state.communityBusy,
      load: async force => { state.calls.push({ type: 'preferences', owner: state.owner, force }); },
      setPreference: async (id, changes, recipeName) => {
        state.calls.push({ type: 'save', id, changes, recipeName });
        if (state.holdSave) await state.holdSave;
        if (state.saveError) throw state.saveError;
        state.preferences = state.preferences.map(row => row.recipe_id === id ? { ...row, ...changes } : row);
      },
    },
  };
  const signal = value => { const read = () => value; read.set = next => { value = next; }; return read; };
  const { CollectionPageComponent } = loadService('src/app/pages/collection/collection-page.component.ts', injections, {}, {
    '@angular/core': { Component: () => value => value, inject: token => injections[token], DestroyRef: 'DestroyRef', signal,
      computed: read => read, untracked: run => run(), effect: run => { state.effects.push(run); run(); } },
  });
  const page = new CollectionPageComponent();
  const flush = async () => { await new Promise(setImmediate); state.effects.forEach(run => run()); await new Promise(setImmediate); };
  return { page, state, flush };
}

test('the collection home counts existing personal favorites without downloading recipe cards', async () => {
  const { page, state, flush } = fixture({ favorites: false }); await flush();
  assert.equal(page.ready(), true); assert.deepEqual(plain(page.favoriteIds()), ['favorite-a']);
  assert.deepEqual(plain(page.pendingIds()), ['favorite-a', 'pending-a']);
  assert.deepEqual(plain(state.calls), [{ type: 'preferences', owner: 'owner-a', force: true }]);
});

test('the favorites list loads only its saved recipes and retains their card navigation', async () => {
  const { page, state, flush } = fixture(); await flush();
  assert.equal(page.ready(), true); assert.deepEqual(plain(page.entries()), state.cards);
  assert.deepEqual(state.calls.find(call => call.type === 'cards').ids, ['favorite-a']);
  page.show(state.cards[0]); assert.deepEqual(plain(state.navigations), [['/recipes', 'favorite-a']]);
});

test('favorites and pending collections share every catalogue sort without refetching and keep missing ratings and times last', async () => {
  for (const list of ['favorites', 'pending']) {
    const { page, state, flush } = fixture({ list });
    state.cards = [
      { id: 'a', name: 'Sopa', rating: 7, minutes: 25, createdAt: '2026-12-01T10:00:00Z' },
      { id: 'b', name: 'Arroz', rating: 9, minutes: 40, createdAt: '2026-12-03T10:00:00Z' },
      { id: 'c', name: 'Pasta', rating: null, minutes: null, createdAt: '2026-12-02T10:00:00Z' },
    ];
    state.preferences = state.cards.map(card => ({ recipe_id: card.id, favorite: true, to_cook: true, rating: null }));
    await flush();
    assert.deepEqual(Array.from(page.entries(), card => card.id), ['b', 'c', 'a']);
    const requests = state.calls.length;
    for (const [sort, expected] of [['name', ['b', 'c', 'a']], ['rating', ['b', 'a', 'c']], ['time', ['a', 'b', 'c']], ['recent', ['b', 'c', 'a']]]) {
      page.sort.set(sort); await flush();
      assert.deepEqual(Array.from(page.entries(), card => card.id), expected);
      assert.equal(state.calls.length, requests);
    }
    await (list === 'favorites' ? page.removeFavorite('b') : page.removePending('b'));
    assert.deepEqual(Array.from(page.entries(), card => card.id), ['c', 'a']);
  }
});

test('removing a favorite makes a single partial write and preserves the pending mark and vote', async () => {
  const { page, state, flush } = fixture(); await flush();
  const held = gate(); state.holdSave = held.promise;
  const save = page.removeFavorite('favorite-a'); await page.removeFavorite('favorite-a');
  assert.equal(state.calls.filter(call => call.type === 'save').length, 1);
  held.resolve(); await save;
  assert.deepEqual(plain(state.calls.find(call => call.type === 'save').changes), { favorite: false });
  assert.deepEqual(state.preferences[0], { recipe_id: 'favorite-a', favorite: false, to_cook: true, rating: 8 });
  assert.deepEqual(plain(page.entries()), []);
});

test('failed reads and writes stay visible and allow retrying without dropping the saved favorite', async () => {
  const { page, state, flush } = fixture(); state.cardError = Error('Offline'); await flush();
  assert.equal(page.ready(), false); assert.match(page.error(), /Offline/);
  state.cardError = null; await page.load(); assert.equal(page.ready(), true);
  state.saveError = Error('No se pudo guardar'); await page.removeFavorite('favorite-a');
  assert.equal(page.entries().length, 1); assert.match(page.error(), /No se pudo guardar/); assert.equal(page.busy(), false);
  state.saveError = null; await page.removeFavorite('favorite-a'); assert.equal(page.entries().length, 0);
});

test('account changes abort and discard the previous private list, including late recipe responses', async () => {
  const { page, state, flush } = fixture(); const held = gate(); state.holdCards = held.promise; await flush();
  const first = state.calls.find(call => call.type === 'cards');
  state.owner = 'owner-b'; state.preferences = [{ recipe_id: 'favorite-b', favorite: true, to_cook: false, rating: null }];
  state.cards = [{ id: 'favorite-b', name: 'Sopa' }]; await flush();
  assert.equal(first.signal.aborted, true); assert.deepEqual(plain(page.entries()), state.cards);
  held.resolve(); await flush(); assert.deepEqual(plain(page.entries()), state.cards);
  state.owner = null; await flush(); assert.deepEqual(plain(page.entries()), []);
  assert.equal(state.opens.at(-1).returnUrl, '/collection/favorites'); assert.deepEqual(plain(state.navigations.at(-1)), ['/recipes']);
});

test('a guest opens the global login modal without reading personal data and destroying the page cancels its request', async () => {
  const guest = fixture({ owner: null }); await guest.flush();
  assert.deepEqual(guest.state.calls, []); assert.equal(guest.state.opens[0].returnUrl, '/collection/favorites');
  const active = fixture(); await active.flush(); active.state.cleanup.forEach(run => run());
  assert.equal(active.state.calls.find(call => call.type === 'cards').signal.aborted, true);
});

test('opening the collection during a preference write waits for its commit before loading the list', async () => {
  const { page, state, flush } = fixture({ communityBusy: true }); await flush();
  assert.equal(page.loading(), true); assert.deepEqual(state.calls, []);
  state.communityBusy = false; await flush();
  assert.equal(page.ready(), true); assert.equal(page.entries().length, 1);
});

test('the pending list fetches only personal pending recipes, independently of favorites', async () => {
  const { page, state, flush } = fixture({ list: 'pending' });
  state.cards.push({ id: 'pending-a', name: 'Sopa' });
  state.preferences.push({ recipe_id: 'only-favorite', favorite: true, to_cook: false, rating: 7 });
  await flush();
  assert.equal(page.list.id, 'pending'); assert.equal(page.ready(), true);
  assert.deepEqual(state.calls.find(call => call.type === 'cards').ids, ['favorite-a', 'pending-a']);
  assert.deepEqual(plain(page.entries()), state.cards);
});

test('removing a pending recipe preserves its favorite and rating and passes its name to the rating prompt', async () => {
  const { page, state, flush } = fixture({ list: 'pending' }); await flush();
  const held = gate(); state.holdSave = held.promise;
  const save = page.removePending('favorite-a'); await page.removePending('favorite-a');
  assert.equal(state.calls.filter(call => call.type === 'save').length, 1);
  held.resolve(); await save;
  assert.deepEqual(plain(state.calls.find(call => call.type === 'save')), { type: 'save', id: 'favorite-a', changes: { to_cook: false }, recipeName: 'Arroz' });
  assert.deepEqual(state.preferences[0], { recipe_id: 'favorite-a', favorite: true, to_cook: false, rating: 8 });
  assert.deepEqual(plain(page.entries()), []);
});

test('pending writes can be retried and an empty pending list does not borrow favorites', async () => {
  const { page, state, flush } = fixture({ list: 'pending' }); await flush();
  state.saveError = Error('Offline'); await page.removePending('favorite-a');
  assert.equal(page.entries().length, 1); assert.match(page.error(), /Offline/);
  state.saveError = null; await page.removePending('favorite-a'); assert.equal(page.entries().length, 0);
  assert.deepEqual(plain(page.favoriteIds()), ['favorite-a']);
});

test('pending list account changes discard late responses and guests return to the pending URL after login', async () => {
  const { page, state, flush } = fixture({ list: 'pending' });
  const held = gate(); state.holdCards = held.promise; await flush();
  const first = state.calls.find(call => call.type === 'cards');
  state.owner = 'owner-b'; state.preferences = [{ recipe_id: 'pending-b', favorite: false, to_cook: true, rating: null }];
  state.cards = [{ id: 'pending-b', name: 'Pasta' }]; await flush();
  assert.equal(first.signal.aborted, true); assert.deepEqual(plain(page.entries()), state.cards);
  held.resolve(); await flush(); assert.deepEqual(plain(page.entries()), state.cards);
  state.owner = null; await flush(); assert.deepEqual(plain(page.entries()), []);
  assert.equal(state.opens.at(-1).returnUrl, '/collection/pending');
  const guest = fixture({ list: 'pending', owner: null }); await guest.flush();
  assert.deepEqual(guest.state.calls, []); assert.equal(guest.state.opens[0].returnUrl, '/collection/pending');
});
