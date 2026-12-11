const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function setup() {
  const state = { owner: 'ana', calls: [], rows: [], hold: null, holdComments: null, comments: [], preferenceError: null, holdPreference: null };
  const client = {
    async rpc(name, args) {
      const owner = state.owner; state.calls.push({ name, args, owner });
      if (name === 'ensure_profile') { const hold = state.hold; state.hold = null; if (hold) await hold; return { data: state.profileResult !== undefined ? state.profileResult : { id: owner, displayName: owner, username: owner + '_cocina', role: 'member' }, error: null }; }
      if (name === 'save_recipe_comment') return { data: 'comment', error: null };
      assert.equal(name, 'set_recipe_preferences');
      const hold = state.holdPreference; state.holdPreference = null; if (hold) await hold;
      return { error: state.preferenceError };
    },
    from(table) {
      assert.ok(['profiles', 'recipe_preferences', 'recipe_comments'].includes(table));
      const call = { table, filters: {}, offset: 0 }; state.calls.push(call);
      return {
        select(value) { call.select = value; return this; },
        eq(field, value) { call.filters[field] = value; return this; },
        update(value) { call.update = value; return this; },
        insert(value) { call.insert = value; return this; },
        delete() { call.delete = true; return this; },
        order() { return this; }, range(offset, end) { call.offset = offset; call.end = end; return this; }, returns() { return this; },
        limit(value) { call.limit = value; return this; }, maybeSingle() { call.single = true; return this; },
        async then(resolve, reject) {
          try {
            if (table === 'recipe_comments') { const hold = state.holdComments; state.holdComments = null; if (hold) await hold; }
            let comments = state.comments.filter(row => Object.entries(call.filters).every(([field, value]) => row[field] === value));
            comments = comments.slice(call.offset, call.end === undefined ? call.limit : call.end + 1);
            resolve({ data: table === 'recipe_preferences' ? state.rows.slice(call.offset, call.offset + 2) : call.single ? comments[0] ?? null : comments, error: null });
          } catch (error) { reject(error); }
        },
      };
    },
  };
  const { CommunityService } = loadService('src/app/services/community.service.ts', {
    AuthService: { user: () => state.owner ? { id: state.owner } : null }, SupabaseService: { requireClient: () => client },
  });
  return { state, service: new CommunityService() };
}

test('preferences complete all API pages, scope every read to the owner and share concurrent loads', async () => {
  const { service, state } = setup();
  state.rows = Array.from({ length: 5 }, (_, i) => ({ recipe_id: String(i), favorite: true, to_cook: false, rating: null }));
  await Promise.all([service.load(), service.load()]);
  assert.equal(service.preferences().length, 5);
  assert.equal(state.calls.filter(call => call.name === 'ensure_profile').length, 1);
  assert.deepEqual(state.calls.filter(call => call.table).map(call => [call.filters.owner_id, call.offset]), [['ana', 0], ['ana', 2], ['ana', 4], ['ana', 5]]);
});

test('late profile loads cannot restore a previous account or start its preference query', async () => {
  const { service, state } = setup(); const held = gate(); state.hold = held.promise;
  const old = service.load(); state.owner = 'luis'; await service.load(); held.resolve(); await old;
  assert.equal(service.profile().id, 'luis');
  assert.ok(state.calls.filter(call => call.table).every(call => call.filters.owner_id === 'luis'));
  state.owner = null; await service.load(); assert.equal(service.profile(), null); assert.deepEqual(plain(service.preferences()), []);
});

test('personal flags and ratings use atomic partial preference writes and preserve omitted fields', async () => {
  const { service, state } = setup(); await service.setPreference('recipe', { favorite: true, rating: 8 });
  await service.setPreference('recipe', { to_cook: true }); await service.setPreference('recipe', { rating: null });
  assert.deepEqual(plain(service.preference('recipe')), { recipe_id: 'recipe', favorite: true, to_cook: true, rating: null });
  assert.deepEqual(plain(state.calls.filter(call => call.name === 'set_recipe_preferences').map(call => call.args.p_changes)), [{ favorite: true, rating: 8 }, { to_cook: true }, { rating: null }]);
  assert.ok(state.calls.every(call => call.table !== 'recipes'));
});

test('removing a saved pending mark offers a rating only after it commits and preserves the favorite and vote', async () => {
  const { service, state } = setup();
  await service.setPreference('recipe', { favorite: true, to_cook: true, rating: 7 }, 'Arroz');
  assert.equal(service.ratingPrompt(), null);
  const held = gate(); state.holdPreference = held.promise;
  const removal = service.setPreference('recipe', { to_cook: false }, 'Arroz');
  await new Promise(setImmediate); assert.equal(service.ratingPrompt(), null); assert.equal(service.preference('recipe').to_cook, true);
  held.resolve(); await removal;
  assert.deepEqual(plain(service.preference('recipe')), { recipe_id: 'recipe', favorite: true, to_cook: false, rating: 7 });
  const prompt = service.ratingPrompt();
  assert.deepEqual(plain(prompt), { recipeId: 'recipe', recipeName: 'Arroz', ownerId: 'ana' });
  assert.deepEqual(plain(state.calls.at(-1).args), { p_recipe_id: 'recipe', p_changes: { to_cook: false } });
  service.dismissRatingPrompt(prompt); assert.equal(service.ratingPrompt(), null);
  await service.setPreference('recipe', { to_cook: false }); assert.equal(service.ratingPrompt(), null);
});

test('failed pending removals do not show a rating question or remove the saved mark', async () => {
  const { service, state } = setup(); await service.setPreference('recipe', { to_cook: true });
  state.preferenceError = Error('Offline');
  await assert.rejects(service.setPreference('recipe', { to_cook: false }), /Offline/);
  assert.equal(service.preference('recipe').to_cook, true); assert.equal(service.ratingPrompt(), null);
});

test('marking pending again cancels its question and stale dismissals cannot close a new question', async () => {
  const { service } = setup();
  await service.setPreference('first', { to_cook: true }); await service.setPreference('first', { to_cook: false });
  const old = service.ratingPrompt();
  await service.setPreference('first', { to_cook: true }); assert.equal(service.ratingPrompt(), null);
  await service.setPreference('second', { to_cook: true }); await service.setPreference('second', { to_cook: false });
  const current = service.ratingPrompt(); service.dismissRatingPrompt(old); assert.equal(service.ratingPrompt(), current);
});

test('late writes and account changes cannot display another user’s rating question', async () => {
  const { service, state } = setup(); await service.setPreference('recipe', { to_cook: true });
  const held = gate(); state.holdPreference = held.promise;
  const removal = service.setPreference('recipe', { to_cook: false }); await new Promise(setImmediate);
  state.owner = 'luis'; state.rows = []; await service.load(); held.resolve(); await removal;
  assert.equal(service.ratingPrompt(), null); assert.deepEqual(plain(service.preferences()), []);
  await service.setPreference('second', { to_cook: true }); await service.setPreference('second', { to_cook: false });
  assert.equal(service.ratingPrompt().ownerId, 'luis');
  state.owner = null; await service.load(); assert.equal(service.ratingPrompt(), null);
});

test('navbar and profile editing load only the saved profile and do not suppress a later preferences load', async () => {
  const { service, state } = setup();
  await Promise.all([service.loadProfile(), service.loadProfile()]);
  assert.equal(service.profile().displayName, 'ana'); assert.equal(service.profile().username, 'ana_cocina');
  assert.equal(state.calls.length, 1); assert.equal(state.calls[0].name, 'ensure_profile');
  state.rows = [{ recipe_id: 'favorite', favorite: true, to_cook: false, rating: null }];
  await service.load(); assert.equal(service.preferences().length, 1);
  assert.equal(state.calls.filter(call => call.name === 'ensure_profile').length, 1);
});

test('invalid or wrong-owner profile responses show an error and remain retryable', async () => {
  const { service, state } = setup();
  for (const profile of [null, { id: 'luis', displayName: 'Luis', username: 'luis_cocina', role: 'member' }, { id: 'ana' }]) {
    state.profileResult = profile; await assert.rejects(service.loadProfile(), /No se pudo interpretar/);
    assert.equal(service.profile(), null);
  }
  state.profileResult = undefined; await service.loadProfile(); assert.equal(service.profile().id, 'ana');
});

test('editing the profile saves name and normalized handle together without requesting preferences', async () => {
  const { service, state } = setup(); await service.saveProfile(' Ana guardada ', ' @ANA_COCINA ');
  const write = state.calls.find(call => call.table === 'profiles');
  assert.deepEqual(plain(write.update), { display_name: 'Ana guardada', username: 'ana_cocina' });
  assert.equal(write.filters.id, 'ana'); assert.equal(service.profile().displayName, 'Ana guardada');
  assert.equal(service.profile().username, 'ana_cocina');
  assert.ok(state.calls.every(call => call.table !== 'recipe_preferences'));
  for (const username of ['a', 'con espacios', 'x'.repeat(41)]) await assert.rejects(service.saveProfile('Ana', username));
});

test('renaming during an account change cannot write the previous profile', async () => {
  const { service, state } = setup(); const held = gate(); state.hold = held.promise;
  const old = service.saveProfile('Ana cocina', 'ana_cocina'); state.owner = 'luis'; await service.load(); held.resolve();
  await assert.rejects(old, /sesión ha cambiado/);
  assert.ok(state.calls.every(call => call.table !== 'profiles'));
});

test('contributions use the atomic save RPC with no supplied author', async () => {
  const { service, state } = setup(); await service.saveComment('recipe', ' Usar caldo. ');
  await service.saveComment('recipe', 'Caldo caliente.', 'comment');
  const writes = state.calls.filter(call => call.name === 'save_recipe_comment');
  assert.deepEqual(plain(writes[0].args), { p_recipe_id: 'recipe', p_body: 'Usar caldo.', p_id: null });
  assert.deepEqual(plain(writes[1].args), { p_recipe_id: 'recipe', p_body: 'Caldo caliente.', p_id: 'comment' });
  assert.ok(state.calls.every(call => call.table !== 'recipe_preferences'));
  await assert.rejects(service.saveComment('recipe', ' '));
  await service.saveComment('recipe', 'x'.repeat(6500));
  await assert.rejects(service.saveComment('recipe', 'x'.repeat(20001)));
});

test('public contributions include names while private profile activity discards obsolete responses', async () => {
  const { service, state } = setup(); state.comments = [{ id: 'comment', owner_id: 'ana', recipe_id: 'recipe', profiles: { display_name: 'Ana', username: 'ana_cocina' } }];
  assert.equal((await service.comments('recipe'))[0].profiles.display_name, 'Ana');
  assert.equal(state.calls.at(-1).filters.recipe_id, 'recipe');
  const held = gate(); state.holdComments = held.promise; const old = service.comments(undefined, true);
  await new Promise(setImmediate); state.owner = 'luis'; await service.load(); held.resolve();
  assert.deepEqual(plain(await old), []);
});

test('own annotation lookup finds the current author beyond the public first page and includes the handle', async () => {
  const { service, state } = setup();
  state.comments = Array.from({ length: 50 }, (_, i) => ({ id: 'other-' + i, owner_id: 'luis', recipe_id: 'recipe' }));
  state.comments.push({ id: 'mine', owner_id: 'ana', recipe_id: 'recipe', profiles: { display_name: 'Ana', username: 'ana_cocina' } });
  assert.equal((await service.comments('recipe')).length, 50);
  const comment = await service.ownComment('recipe');
  assert.equal(comment.id, 'mine'); assert.equal(comment.profiles.username, 'ana_cocina');
  const read = state.calls.at(-1);
  assert.deepEqual(read.filters, { owner_id: 'ana', recipe_id: 'recipe' });
  assert.equal(read.limit, 1); assert.equal(read.single, true); assert.match(read.select, /display_name,username/);
});

test('saving without an annotation ID delegates duplicate prevention to the server', async () => {
  const { service, state } = setup();
  state.comments = [{ id: 'mine', owner_id: 'ana', recipe_id: 'recipe', body: 'Old' }];
  await service.saveComment('recipe', ' New ');
  const writes = state.calls.filter(call => call.name === 'save_recipe_comment');
  assert.equal(writes.length, 1); assert.deepEqual(plain(writes[0].args), { p_recipe_id: 'recipe', p_body: 'New', p_id: null });
  assert.ok(state.calls.every(call => call.table !== 'recipe_comments'));
});

test('own annotation lookup skips guests and discards results after an account change', async () => {
  const { service, state } = setup(); state.owner = null;
  assert.equal(await service.ownComment('recipe'), null); assert.equal(state.calls.length, 0);
  state.owner = 'ana'; state.comments = [{ id: 'mine', owner_id: 'ana', recipe_id: 'recipe' }];
  const held = gate(); state.holdComments = held.promise; const old = service.ownComment('recipe');
  await new Promise(setImmediate); state.owner = 'luis'; await service.loadProfile(); held.resolve();
  assert.equal(await old, null);
});
