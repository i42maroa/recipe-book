const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const { BehaviorSubject } = require('rxjs');
const plain = value => JSON.parse(JSON.stringify(value));
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function fixture({ target = null, admin = false } = {}) {
  const state = { owner: 'owner-a', admin, effects: [], cleanup: [], calls: [], ratingRows: [], ratingError: null, holdRatings: null, rows: [{ id: 'note-a', owner_id: target ?? 'owner-a', recipe_id: 'recipe-a', body: 'Mi anotación' }], error: null, hold: null, holdProfile: null, profileRow: target ? { id: target, displayName: 'Bea', username: 'bea_cocina', role: 'member' } : null, navigations: [] };
  const params = new BehaviorSubject(new Map(target ? [['id', target]] : []));
  const injections = {
    AuthService: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => state.admin },
    ActivatedRoute: { paramMap: params }, Router: { navigate: async target => { state.navigations.push(target); } },
    DestroyRef: { destroyed: false, onDestroy: callback => state.cleanup.push(callback) },
    CommunityService: {
      ratings: async (offset = 0, sort = 'recent') => {
        state.calls.push({ type: 'ratings', owner: state.owner, offset, sort });
        const rows = structuredClone(state.ratingRows), hold = state.holdRatings; state.holdRatings = null;
        if (hold) await hold;
        if (state.ratingError) throw state.ratingError;
        return rows;
      },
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

test('the admin flag follows the current account permission or the visited account role', async () => {
  const own = fixture({ admin: true }); await own.flush(); assert.equal(own.page.isAdmin(), true);
  own.state.admin = false; assert.equal(own.page.isAdmin(), false);
  own.state.owner = null; assert.equal(own.page.isAdmin(), false);
  const other = fixture({ target: userA, admin: true }); await other.flush();
  assert.equal(other.page.isAdmin(), false);
  other.state.profileRow.role = 'admin'; await other.page.load(); assert.equal(other.page.isAdmin(), true);
  other.state.profileRow = null; await other.page.load(); assert.equal(other.page.isAdmin(), false);
});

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

test('ratings load on opening their tab, paginate without concurrent requests and retry failed pages', async () => {
  const { page, state, flush } = fixture(); await flush();
  assert.ok(page.tabs().some(tab => tab.id === 'ratings'));
  assert.ok(state.calls.every(call => call.type !== 'ratings'));
  state.ratingRows = Array.from({ length: 50 }, (_, i) => ({ recipe_id: 'recipe-' + i, rating: 8, recipes: { name: 'Arroz' } }));
  page.selectTab('ratings'); await flush();
  assert.equal(page.ratings().length, 50); assert.equal(page.moreRatings(), true);
  page.selectTab('annotations'); page.selectTab('ratings');
  assert.equal(state.calls.filter(call => call.type === 'ratings').length, 1);
  state.ratingError = Error('Offline'); await page.loadRatings(true);
  assert.equal(page.ratings().length, 50); assert.ok(page.ratingsError());
  state.ratingError = null; state.ratingRows = [{ recipe_id: 'last-recipe', rating: 10, recipes: { name: 'Sopa' } }];
  const held = gate(); state.holdRatings = held.promise;
  const pending = page.loadRatings(true), count = state.calls.length; await page.loadRatings(true);
  assert.equal(state.calls.length, count); assert.equal(state.calls.at(-1).offset, 50);
  held.resolve(); await pending;
  assert.equal(page.ratings().length, 51); assert.equal(page.moreRatings(), false); assert.equal(page.ratingsError(), '');
});

test('rating initial errors remain retryable and empty accounts show an empty result', async () => {
  const { page, state, flush } = fixture(); await flush();
  state.ratingError = Error('Offline'); page.selectTab('ratings'); await flush();
  assert.ok(page.ratingsError()); assert.equal(page.ratingsLoading(), false);
  state.ratingError = null; await page.loadRatings();
  assert.deepEqual(plain(page.ratings()), []); assert.equal(page.ratingsError(), ''); assert.equal(page.moreRatings(), false);
});

test('rating responses are discarded after account changes, navigation to another profile and destruction', async () => {
  const { page, state, flush, params } = fixture({ admin: true }); await flush();
  state.ratingRows = [{ recipe_id: 'old', rating: 7, recipes: { name: 'Arroz' } }];
  const held = gate(); state.holdRatings = held.promise;
  page.selectTab('ratings');
  state.owner = 'owner-b'; state.ratingRows = [{ recipe_id: 'new', rating: 9, recipes: { name: 'Sopa' } }]; await flush();
  held.resolve(); await flush(); assert.equal(page.ratings()[0].recipe_id, 'new');
  const navigating = gate(); state.holdRatings = navigating.promise; const oldPage = page.loadRatings();
  params.next(new Map([['id', userA]])); await flush();
  navigating.resolve(); await oldPage;
  assert.deepEqual(plain(page.ratings()), []); assert.equal(page.activeTab(), 'annotations');
  assert.ok(page.tabs().every(tab => tab.id !== 'ratings'));
  const count = state.calls.length; page.selectTab('ratings'); await page.loadRatings();
  assert.equal(state.calls.length, count);
  params.next(new Map()); await flush(); page.selectTab('ratings'); await flush();
  state.ratingRows = [{ recipe_id: 'late', rating: 1, recipes: { name: 'Otra' } }];
  const destroyed = gate(); state.holdRatings = destroyed.promise; const pending = page.loadRatings();
  state.cleanup.forEach(run => run()); destroyed.resolve(); await pending;
  assert.equal(page.ratings()[0].recipe_id, 'new');
});

test('keyboard tab navigation includes ratings and loads them when selected', async () => {
  const { page, state, flush } = fixture(); await flush();
  const focused = [], event = key => ({ key, preventDefault() {}, currentTarget: { parentElement: { querySelector: id => ({ focus: () => focused.push(id) }) } } });
  page.onTabKeydown(event('ArrowRight')); await flush();
  assert.equal(page.activeTab(), 'ratings'); assert.equal(state.calls.at(-1).type, 'ratings');
  assert.equal(focused.at(-1), '#profile-tab-ratings');
  page.onTabKeydown(event('ArrowRight')); assert.equal(page.activeTab(), 'profile');
  page.onTabKeydown(event('ArrowLeft')); assert.equal(page.activeTab(), 'ratings');
  page.onTabKeydown(event('Home')); assert.equal(page.activeTab(), 'profile');
  page.onTabKeydown(event('End')); assert.equal(page.activeTab(), 'ratings');
});

test('changing rating order restarts pagination and ignores a late page from the previous order', async () => {
  const { page, state, flush } = fixture(); await flush();
  state.ratingRows = Array.from({ length: 50 }, (_, i) => ({ recipe_id: 'recent-' + i, rating: 5, recipes: { name: 'Arroz' } }));
  page.selectTab('ratings'); await flush();
  assert.equal(state.calls.at(-1).sort, 'recent');
  const held = gate(); state.holdRatings = held.promise;
  const previous = page.loadRatings(true);
  state.ratingRows = Array.from({ length: 50 }, (_, i) => ({ recipe_id: 'best-' + i, rating: 10, recipes: { name: 'Sopa' } }));
  page.setRatingsSort('rating'); await flush();
  assert.deepEqual(plain(state.calls.at(-1)), { type: 'ratings', owner: 'owner-a', offset: 0, sort: 'rating' });
  assert.equal(page.ratings()[0].recipe_id, 'best-0');
  held.resolve(); await previous;
  assert.equal(page.ratings().length, 50); assert.equal(page.ratings()[0].recipe_id, 'best-0');
  state.ratingRows = [{ recipe_id: 'last', rating: 1, recipes: { name: 'Pan' } }]; await page.loadRatings(true);
  assert.equal(state.calls.at(-1).offset, 50); assert.equal(state.calls.at(-1).sort, 'rating');
  const count = state.calls.length; page.setRatingsSort('rating'); page.setRatingsSort('invalid');
  assert.equal(state.calls.length, count);
  page.setRatingsSort('recent'); await flush();
  assert.equal(state.calls.at(-1).offset, 0); assert.equal(state.calls.at(-1).sort, 'recent');
});

test('changing rating order during initial loading discards old errors and retries the selected order', async () => {
  const { page, state, flush } = fixture(); await flush();
  const held = gate(); state.holdRatings = held.promise;
  page.selectTab('ratings'); page.setRatingsSort('rating'); await flush();
  state.ratingError = Error('Old date request failed'); held.resolve(); await flush();
  assert.equal(page.ratingsError(), ''); assert.equal(page.ratingsLoading(), false);
  await page.loadRatings(); assert.ok(page.ratingsError());
  state.ratingError = null; state.ratingRows = [{ recipe_id: 'best', rating: 10, recipes: { name: 'Sopa' } }];
  await page.loadRatings(); assert.equal(page.ratings()[0].recipe_id, 'best');
  assert.equal(state.calls.at(-1).sort, 'rating'); assert.equal(state.calls.at(-1).offset, 0);
  state.owner = 'owner-b'; await flush(); assert.equal(page.ratingsSort(), 'recent');
  assert.equal(state.calls.at(-1).sort, 'recent');
});
