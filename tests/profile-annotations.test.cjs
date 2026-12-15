const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const { BehaviorSubject } = require('rxjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture({ target = null, admin = false } = {}) {
  const state = { owner: 'owner-a', admin, effects: [], cleanup: [], calls: [], rows: [{ id: 'note-a', owner_id: target ?? 'owner-a', recipe_id: 'recipe-a', body: 'Mi anotación' }], error: null, hold: null, holdProfile: null, profileRow: target ? { id: target, displayName: 'Bea', username: 'bea_cocina' } : null, navigations: [] };
  const params = new BehaviorSubject(new Map(target ? [['id', target]] : []));
  const injections = {
    AuthService: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => state.admin },
    ActivatedRoute: { paramMap: params }, Router: { navigate: async target => { state.navigations.push(target); } },
    DestroyRef: { destroyed: false, onDestroy: callback => state.cleanup.push(callback) },
    CommunityService: {
      profile: () => ({ id: state.owner, displayName: 'Mi cuenta', username: 'mi_usuario' }),
      adminProfile: async id => {
        state.calls.push({ type: 'admin-profile', id });
        const row = structuredClone(state.profileRow), hold = state.holdProfile; state.holdProfile = null;
        if (hold) await hold;
        return row?.id === id ? row : null;
      },
      adminComments: async (id, offset = 0) => {
        state.calls.push({ type: 'admin-comments', owner: state.owner, id, offset });
        const rows = structuredClone(state.rows), hold = state.hold; state.hold = null;
        if (hold) await hold;
        if (state.error) throw state.error;
        return rows;
      },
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
      computed: read => read, untracked: run => run(), effect: run => { state.effects.push(run); run(); } },
    '@angular/core/rxjs-interop': { toSignal: (source, { initialValue }) => {
      const read = signal(initialValue), subscription = source.subscribe(value => read.set(value));
      state.cleanup.push(() => subscription.unsubscribe()); return read;
    } },
    '../../utils/uuid.utils': loadService('src/app/utils/uuid.utils.ts', {}),
  });
  const page = new ProfilePageComponent();
  const flush = async () => { await new Promise(setImmediate); state.effects.forEach(run => run()); await new Promise(setImmediate); };
  return { page, state, flush, params };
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

const userA = '11111111-1111-4111-8111-111111111111', userB = '22222222-2222-4222-8222-222222222222';

test('administrators view the selected profile and paginate its annotations without replacing their own identity', async () => {
  const { page, state, flush } = fixture({ target: userA, admin: true }); await flush();
  assert.equal(page.visiting(), true); assert.equal(page.profile().id, userA);
  assert.equal(page.community.profile().id, 'owner-a');
  assert.deepEqual(plain(state.calls), [{ type: 'admin-profile', id: userA }, { type: 'admin-comments', owner: 'owner-a', id: userA, offset: 0 }]);
  state.rows = Array.from({ length: 50 }, (_, i) => ({ id: 'note-' + i, owner_id: userA }));
  await page.loadAnnotations(); state.rows = [{ id: 'last', owner_id: userA }]; await page.loadMoreAnnotations();
  assert.equal(state.calls.at(-1).id, userA); assert.equal(state.calls.at(-1).offset, 50);
  assert.equal(page.contributions().length, 51);
});

test('visiting profiles rejects non-admins and invalid IDs without reading another account', async () => {
  const member = fixture({ target: userA }); await member.flush();
  assert.deepEqual(member.state.calls, []); assert.deepEqual(plain(member.state.navigations), [['/profile']]);
  const invalid = fixture({ target: 'invalid', admin: true }); await invalid.flush();
  assert.equal(invalid.page.notFound(), true); assert.deepEqual(invalid.state.calls, []);
  const missing = fixture({ target: userA, admin: true }); await missing.flush();
  missing.state.profileRow = null; await missing.page.load(); assert.equal(missing.page.notFound(), true);
});

test('profile changes and permission loss discard late viewed profiles and annotations', async () => {
  const view = fixture({ target: userA, admin: true }); await view.flush();
  const profile = gate(), comments = gate(); view.state.holdProfile = profile.promise; view.state.hold = comments.promise;
  const oldProfile = view.page.load(), oldComments = view.page.loadAnnotations();
  view.state.profileRow = { id: userB, displayName: 'Luis', username: 'luis_cocina' };
  view.state.rows = [{ id: 'new-note', owner_id: userB }];
  view.params.next(new Map([['id', userB]])); await view.flush();
  profile.resolve(); comments.resolve(); await Promise.all([oldProfile, oldComments]);
  assert.equal(view.page.profile().id, userB); assert.equal(view.page.contributions()[0].id, 'new-note');
  const revoked = gate(); view.state.hold = revoked.promise; const pending = view.page.loadAnnotations();
  view.state.admin = false; await view.flush(); revoked.resolve(); await pending;
  assert.equal(view.page.profile(), null); assert.deepEqual(plain(view.page.contributions()), []);
  assert.deepEqual(plain(view.state.navigations.at(-1)), ['/profile']);
});
