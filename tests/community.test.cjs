const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function setup() {
  const state = { owner: 'ana', admin: false, calls: [], rows: [], hold: null, holdComments: null, holdRatings: null, holdRole: null, ratingReadError: null, roleError: null, comments: [], profiles: [], preferenceError: null, holdPreference: null, notifications: [] };
  const client = {
    rpc(name, args) {
      const owner = state.owner, call = { name, args, owner }; state.calls.push(call);
      if (name === 'admin_profiles') return {
        eq(field, value) { call.filters = { [field]: value }; return this; },
        returns() { return this; },
        async maybeSingle() {
          const row = state.profiles.find(row => row.id === call.filters.id);
          const data = row ? { id: row.id, display_name: row.display_name, role: row.role } : null;
          const hold = state.holdRole; state.holdRole = null; if (hold) await hold;
          return { data, error: state.roleError };
        },
      };
      return (async () => {
      if (name === 'ensure_profile') { const hold = state.hold; state.hold = null; if (hold) await hold; return { data: state.profileResult !== undefined ? state.profileResult : { id: owner, displayName: owner, username: owner + '_cocina', role: 'member' }, error: null }; }
      if (name === 'save_recipe_comment') return { data: 'comment', error: null };
      assert.equal(name, 'set_recipe_preferences');
      const hold = state.holdPreference; state.holdPreference = null; if (hold) await hold;
      return { error: state.preferenceError };
      })();
    },
    from(table) {
      assert.ok(['profiles', 'recipe_preferences', 'recipe_comments'].includes(table));
      const call = { table, filters: {}, offset: 0 }; state.calls.push(call);
      return {
        select(value) { call.select = value; return this; },
        eq(field, value) { call.filters[field] = value; return this; },
        in(field, values) { call.ids = values; return this; },
        not(field, operator, value) { call.exclude = { field, operator, value }; return this; },
        update(value) { call.update = value; return this; },
        insert(value) { call.insert = value; return this; },
        delete() { call.delete = true; return this; },
        order(field, options) { (call.orders ??= []).push({ field, options }); return this; }, range(offset, end) { call.offset = offset; call.end = end; return this; }, returns() { return this; },
        limit(value) { call.limit = value; return this; }, maybeSingle() { call.single = true; return this; },
        async then(resolve, reject) {
          try {
            if (table === 'recipe_comments') { const hold = state.holdComments; state.holdComments = null; if (hold) await hold; }
            if (call.exclude) {
              const rows = state.rows.filter(row => row.owner_id === call.filters.owner_id && row.rating !== null).slice(call.offset, call.end + 1);
              const hold = state.holdRatings; state.holdRatings = null; if (hold) await hold;
              resolve({ data: rows, error: state.ratingReadError }); return;
            }
            let comments = state.comments.filter(row => Object.entries(call.filters).every(([field, value]) => row[field] === value));
            comments = comments.slice(call.offset, call.end === undefined ? call.limit : call.end + 1);
            const preferences = state.rows.filter(row => !call.ids || call.ids.includes(row.recipe_id));
            resolve({ data: table === 'profiles' ? state.profiles.find(row => row.id === call.filters.id) ?? null : table === 'recipe_preferences' ? preferences.slice(call.offset, call.offset + 2) : call.single ? comments[0] ?? null : comments, count: preferences.length, error: null });
          } catch (error) { reject(error); }
        },
      };
    },
  };
  const { CommunityService } = loadService('src/app/services/community.service.ts', {
    AuthService: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => state.admin,
      requireEditor: async () => { if (!state.admin) throw Error('Solo administradores.'); } }, SupabaseService: { requireClient: () => client },
    NotificationService: { success: message => state.notifications.push(message) },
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

test('visible preferences load only the requested IDs, cache absent marks and share simultaneous reads', async () => {
  const {service,state}=setup();
  state.rows=Array.from({length:1000},(_,n)=>({recipe_id:String(n),favorite:true,to_cook:false,rating:null}));
  await Promise.all([service.loadPreferences(['1','2','missing']),service.loadPreferences(['missing','2','1'])]);
  assert.deepEqual(plain(service.preferences().map(row=>row.recipe_id)),['1','2','missing']);
  assert.equal(service.preference('missing').favorite,false);
  assert.ok(state.calls.filter(call=>call.table).every(call=>call.filters.owner_id==='ana'&&call.ids.length===3));
  const calls=state.calls.length; await service.loadPreferences(['1','missing']); assert.equal(state.calls.length,calls);
  assert.equal(state.calls.some(call=>call.name==='ensure_profile'),false);
  state.owner='luis'; await service.loadPreferences(['9']);
  assert.deepEqual(plain(service.preferences().map(row=>row.recipe_id)),['9']);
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
  assert.deepEqual(state.notifications, ['Receta añadida a favoritos correctamente.', 'Receta añadida a pendientes correctamente.']);
});

test('favorite and pending success notifications wait for the save and exclude errors and obsolete sessions', async () => {
  for (const field of ['favorite', 'to_cook']) {
    const { service, state } = setup(); await service.load();
    state.preferenceError = Error('Offline');
    await assert.rejects(service.setPreference('failed', { [field]: true }), /Offline/);
    assert.deepEqual(state.notifications, []);
    state.preferenceError = null;
    const held = gate(); state.holdPreference = held.promise;
    const save = service.setPreference('saved', { [field]: true });
    await new Promise(setImmediate); assert.deepEqual(state.notifications, []);
    held.resolve(); await save; assert.equal(state.notifications.length, 1);
    await service.setPreference('saved', { [field]: true }); assert.equal(state.notifications.length, 1);
    await service.setPreference('saved', { [field]: false }); assert.equal(state.notifications.length, 1);
    const stale = gate(); state.holdPreference = stale.promise;
    const previousAccount = service.setPreference('late', { [field]: true });
    await new Promise(setImmediate); state.owner = 'luis'; await service.load();
    stale.resolve(); await previousAccount; assert.equal(state.notifications.length, 1);
  }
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

test('admin profile reads use the selected identity and author with recipe names and never replace the signed-in profile', async () => {
  const { service, state } = setup(); state.admin = true; await service.loadProfile();
  state.profiles = [{ id: 'bea', display_name: 'Bea', username: 'bea_cocina', role: 'admin' }];
  assert.deepEqual(plain(await service.adminProfile('bea')), { id: 'bea', displayName: 'Bea', username: 'bea_cocina', role: 'admin' });
  const profileRead = state.calls.find(call => call.table === 'profiles');
  assert.equal(profileRead.select, 'id,display_name,username');
  assert.deepEqual(plain(profileRead.filters), { id: 'bea' });
  assert.equal(state.calls.at(-1).name, 'admin_profiles');
  assert.deepEqual(plain(state.calls.at(-1).filters), { id: 'bea' });
  assert.equal(service.profile().id, 'ana');
  assert.equal(await service.adminProfile('missing'), null);
  state.comments = [{ id: 'another-owner', owner_id: 'ana' }, ...Array.from({ length: 52 }, (_, i) => ({ id: 'note-' + i, owner_id: 'bea', recipes: { name: 'Arroz' } }))];
  const rows = await service.adminComments('bea', 50);
  assert.equal(rows.length, 2); assert.equal(rows[0].id, 'note-50'); assert.equal(rows[0].recipes.name, 'Arroz');
  const read = state.calls.at(-1);
  assert.deepEqual(plain(read.filters), { owner_id: 'bea' }); assert.equal(read.offset, 50); assert.equal(read.end, 99);
  assert.match(read.select, /recipes!recipe_comments_recipe_id_fkey\(name\)/);
});

test('admin profile methods reject members and guests before reads and discard annotations after permission or account changes', async () => {
  for (const owner of ['ana', null]) {
    const { service, state } = setup(); state.owner = owner;
    await assert.rejects(service.adminProfile('bea'), /administradores/);
    await assert.rejects(service.adminComments('bea'), /administradores/);
    assert.deepEqual(state.calls, []);
  }
  for (const revoke of [state => { state.admin = false; }, state => { state.owner = 'luis'; }]) {
    const { service, state } = setup(); state.admin = true;
    state.comments = [{ id: 'private-note', owner_id: 'bea' }];
    const held = gate(); state.holdComments = held.promise; const rows = service.adminComments('bea');
    await new Promise(setImmediate); revoke(state); held.resolve();
    assert.deepEqual(plain(await rows), []);
  }
});

test('viewed profile roles come from the selected account and discard late reads after permission or session changes', async () => {
  for (const revoke of [state => { state.admin = false; }, state => { state.owner = 'luis'; }]) {
    const { service, state } = setup(); state.admin = true;
    state.profiles = [{ id: 'bea', display_name: 'Bea', username: 'bea_cocina', role: 'member' }];
    assert.equal((await service.adminProfile('bea')).role, 'member');
    state.roleError = Error('Offline'); await assert.rejects(service.adminProfile('bea'), /Offline/);
    state.roleError = null;
    const held = gate(); state.holdRole = held.promise; const pending = service.adminProfile('bea');
    await new Promise(setImmediate); revoke(state); held.resolve();
    assert.equal(await pending, null);
  }
});

test('personal ratings exclude unvoted recipes and other owners, include recipe names and paginate', async () => {
  const { service, state } = setup();
  state.rows = [
    { owner_id: 'bea', recipe_id: 'other', rating: 9 },
    { owner_id: 'ana', recipe_id: 'favorite', rating: null },
    ...Array.from({ length: 51 }, (_, i) => ({ owner_id: 'ana', recipe_id: 'recipe-' + i, rating: 8, recipes: { name: 'Arroz' } })),
  ];
  const first = await service.ratings(); assert.equal(first.length, 50); assert.equal(first[0].recipes.name, 'Arroz');
  const last = await service.ratings(50); assert.equal(last.length, 1); assert.equal(last[0].recipe_id, 'recipe-50');
  const read = state.calls.at(-1);
  assert.deepEqual(read.filters, { owner_id: 'ana' }); assert.equal(read.offset, 50); assert.equal(read.end, 99);
  assert.deepEqual(plain(read.exclude), { field: 'rating', operator: 'is', value: null });
  assert.deepEqual(plain(read.orders), [{ field: 'updated_at', options: { ascending: false } }, { field: 'recipe_id' }]);
  assert.match(read.select, /recipes!recipe_preferences_recipe_id_fkey!inner\(name\)/);
  assert.ok(state.calls.every(call => call.table === 'recipe_preferences'));
  await service.ratings(50, 'rating');
  const best = state.calls.at(-1);
  assert.equal(best.offset, 50); assert.equal(best.end, 99); assert.deepEqual(best.filters, { owner_id: 'ana' });
  assert.deepEqual(plain(best.orders), [
    { field: 'rating', options: { ascending: false } },
    { field: 'updated_at', options: { ascending: false } },
    { field: 'recipe_id' },
  ]);
});

test('ratings skip guests, propagate query errors and discard responses from previous sessions', async () => {
  const { service, state } = setup(); state.owner = null;
  assert.deepEqual(plain(await service.ratings()), []); assert.equal(state.calls.length, 0);
  state.owner = 'ana'; state.ratingReadError = Error('Offline'); await assert.rejects(service.ratings(), /Offline/);
  state.ratingReadError = null; state.rows = [{ owner_id: 'ana', recipe_id: 'recipe', rating: 8 }];
  const held = gate(); state.holdRatings = held.promise; const pending = service.ratings();
  await new Promise(setImmediate); state.owner = 'bea'; await service.loadProfile(); held.resolve();
  assert.deepEqual(plain(await pending), []);
});
