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
    RecipeService: { getCollectionBatch: async (list, sort, offset, signal, knownTotal) => {
      await Promise.resolve();
      const ids = state.preferences.filter(row => list === 'pending' ? row.to_cook : row.favorite).map(row => row.recipe_id);
      state.calls.push({ type: 'cards', ids, signal, sort, offset, knownTotal });
      const cards = structuredClone(state.cards).filter(card => ids.includes(card.id)).sort((a,b) => {
        const order = sort === 'name' ? a.name.localeCompare(b.name) : sort === 'rating' ? (b.rating ?? -1)-(a.rating ?? -1)
          : sort === 'time' ? (a.minutes ?? Infinity)-(b.minutes ?? Infinity) : (Date.parse(b.createdAt ?? '')||0)-(Date.parse(a.createdAt ?? '')||0);
        return order || a.id.localeCompare(b.id);
      });
      if (state.holdCards) { const held = state.holdCards; state.holdCards = null; await held; }
      if (state.cardError) throw state.cardError; return { items: cards.slice(offset, offset+20), total: cards.length, offset };
    } },
    CommunityService: { preference: id => state.preferences.find(row => row.recipe_id === id) ?? { favorite: false, to_cook: false, rating: null }, preferences: () => state.preferences, busy: () => state.communityBusy,
      collectionCounts: async () => {
        state.calls.push({ type: 'counts', owner: state.owner });
        return { favorites: state.preferences.filter(row => row.favorite).length, pending: state.preferences.filter(row => row.to_cook).length };
      },
      loadPreferences: async (ids, force) => { state.calls.push({ type: 'preferences', owner: state.owner, ids: [...ids], force }); },
      setPreference: async (id, changes, recipeName) => {
        state.calls.push({ type: 'save', id, changes, recipeName });
        if (state.holdSave) await state.holdSave;
        if (state.saveError) throw state.saveError;
        state.preferences = state.preferences.map(row => row.recipe_id === id ? { ...row, ...changes } : row);
      },
    },
  };
  const signal = value => { const read = () => value; read.set = next => { value = next; }; read.update = change => { value = change(value); }; return read; };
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
  assert.equal(page.ready(), true); assert.deepEqual(plain(page.counts()), { favorites: 1, pending: 2 });
  assert.deepEqual(plain(state.calls), [{ type: 'counts', owner: 'owner-a' }]);
});

test('the favorites list loads only its saved recipes and retains their card navigation', async () => {
  const { page, state, flush } = fixture(); await flush();
  assert.equal(page.ready(), true); assert.deepEqual(plain(page.entries()), state.cards);
  assert.deepEqual(state.calls.find(call => call.type === 'cards').ids, ['favorite-a']);
  page.show(state.cards[0]); assert.deepEqual(plain(state.navigations), [['/recipes', 'favorite-a']]);
});

test('favorites and pending collections sort on the server and keep missing ratings and times last', async () => {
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
    let requests = state.calls.length;
    for (const [sort, expected] of [['name', ['b', 'c', 'a']], ['rating', ['b', 'a', 'c']], ['time', ['a', 'b', 'c']], ['recent', ['b', 'c', 'a']]]) {
      page.setSort(sort); await flush();
      assert.deepEqual(Array.from(page.entries(), card => card.id), expected);
      assert.equal(state.calls.length, requests + 2); requests = state.calls.length;
      assert.equal(state.calls.findLast(call => call.type === 'cards').offset, 0);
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
  assert.equal(state.preferences.find(row => row.recipe_id === 'favorite-a').favorite, true);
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

test('large collections fetch only one page and append without recounting or replacing previous cards', async () => {
  const {page,state,flush}=fixture();
  state.cards=Array.from({length:45},(_,n)=>({id:'recipe-'+String(n).padStart(2,'0'),name:'Receta '+n}));
  state.preferences=state.cards.map(card=>({recipe_id:card.id,favorite:true,to_cook:false,rating:null}));
  await flush(); assert.equal(page.entries().length,20); assert.equal(page.total(),45); assert.equal(page.hasMore(),true);
  assert.equal(state.calls.filter(call=>call.type==='preferences')[0].ids.length,20);
  page.loadMore(); await flush(); assert.equal(page.entries().length,40);
  const second=state.calls.findLast(call=>call.type==='cards'); assert.equal(second.offset,20); assert.equal(second.knownTotal,45);
  page.loadMore(); await flush(); assert.equal(page.entries().length,45); assert.equal(page.hasMore(),false);
  assert.equal(new Set(page.entries().map(card=>card.id)).size,45);
});

test('favorites and pending lists can load the remaining recipe after all 20 visible entries are removed',async()=>{
  for(const list of ['favorites','pending']){
    const {page,state,flush}=fixture({list});
    state.cards=Array.from({length:21},(_,n)=>({id:'recipe-'+String(n).padStart(2,'0'),name:'Receta '+n}));
    state.preferences=state.cards.map(card=>({recipe_id:card.id,favorite:true,to_cook:true,rating:7}));
    await flush();
    const displayed=page.entries().map(card=>card.id);
    for(const id of displayed) await (list==='favorites'?page.removeFavorite(id):page.removePending(id));
    assert.equal(page.entries().length,0); assert.equal(page.total(),1); assert.equal(page.hasMore(),true);
    page.loadMore(); await flush();
    assert.deepEqual(Array.from(page.entries(),card=>card.id),['recipe-20']);
    assert.equal(state.calls.findLast(call=>call.type==='cards').offset,0);
    assert.equal(page.hasMore(),false);
    await (list==='favorites'?page.removeFavorite('recipe-20'):page.removePending('recipe-20'));
    assert.equal(page.total(),0);assert.equal(page.hasMore(),false);
  }
});

test('collection menus can add or remove the other collection while keeping the current list and vote', async () => {
  for (const list of ['favorites', 'pending']) {
    const { page, state, flush } = fixture({ list }); await flush();
    const field = list === 'favorites' ? 'to_cook' : 'favorite';
    await page.togglePreference('favorite-a', field);
    assert.equal(state.preferences[0][field], false);
    assert.equal(page.entries().length, 1); assert.equal(page.total(), 1);
    assert.equal(state.preferences[0].rating, 8);
    await page.togglePreference('favorite-a', field);
    assert.equal(state.preferences[0][field], true);
    assert.equal(page.entries().length, 1); assert.equal(page.total(), 1);
    await page.togglePreference('favorite-a', list === 'favorites' ? 'favorite' : 'to_cook');
    assert.equal(page.entries().length, 0); assert.equal(page.total(), 0);
  }
});
