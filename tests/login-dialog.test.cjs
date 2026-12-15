const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService, memoryStorage } = require('./helpers/load-service.cjs');

function fixture(url = '/recipes/recipe-id?source=search#ingredients') {
  const storage = memoryStorage();
  const state = { url, navigations: [], navigated: true, navigationResult: true, navigationError: null };
  const router = { get url() { return state.url; }, get navigated() { return state.navigated; },
    currentNavigation: () => null,
    navigateByUrl: async target => { state.navigations.push(target); if (state.navigationError) throw state.navigationError; return state.navigationResult; },
    parseUrl: value => value, createUrlTree: segments => segments.join(''),
  };
  const { LoginDialogService } = loadService('src/app/services/login-dialog.service.ts', {
    DOCUMENT: { defaultView: { sessionStorage: storage } }, Router: router,
  }, { URL }, { '../../environments/environment': { environment: { supabaseUrl: 'test-db' } } });
  return { login: new LoginDialogService(), storage, state, router };
}

test('opening, dismissing and completing a login stays on the current screen', async () => {
  const { login, state } = fixture();
  login.open(); const first = login.request(); login.open(); assert.equal(login.request(), first);
  login.close(); assert.equal(login.request(), null);
  login.open(); assert.equal(await login.complete(), true);
  assert.equal(login.request(), null); assert.deepEqual(state.navigations, []);
});

test('Google return restores the current screen or protected destination and consumes the stored context once', () => {
  for (const target of ['/ingredients?q=arroz', '/recipes/recipe-id#ingredients', '/recipes/recipe-id?rate=1', '/oauth/consent?authorization_id=AbCdEfGhIjKlMnOpQrStUvWxYz012345']) {
    const { login, storage } = fixture(target); login.open({ requiresEditor: true }); login.rememberReturn();
    assert.equal(storage.length, 1);
    assert.equal(login.resume(), target); assert.equal(login.request().returnUrl, target); assert.equal(login.request().requiresEditor, true);
    assert.equal(storage.length, 0); assert.equal(login.resume(), target);
    login.close(); assert.equal(login.resume(), '/recipes');
  }
  const { login } = fixture(); login.open({ returnUrl: '/shopping' }); login.rememberReturn();
  assert.equal(login.resume(), '/shopping');
});

test('successful login resumes a guarded destination; failed navigation keeps the modal for retry', async () => {
  const { login, state } = fixture(); login.open({ returnUrl: '/profile' }); state.navigationResult = false;
  assert.equal(await login.complete(), false); assert.ok(login.request());
  state.navigationError = Error('Offline'); assert.equal(await login.complete(), false); assert.ok(login.request());
  state.navigationError = null; state.navigationResult = true;
  assert.equal(await login.complete(), true); assert.equal(login.request(), null);
  assert.deepEqual(state.navigations, ['/profile', '/profile', '/profile']);
});

test('unsafe, recursive, stale and corrupted return contexts use the recipe list', () => {
  for (const target of ['https://evil.example', '//evil.example', '/\\evil.example', '/login', '/login?code=secret', '/login/', 'javascript:alert(1)']) {
    const { login } = fixture(); login.open({ returnUrl: target }); login.rememberReturn(); assert.equal(login.resume(), '/recipes');
  }
  for (const raw of ['invalid json', JSON.stringify({ returnUrl: '/profile', createdAt: 0 }), JSON.stringify({ returnUrl: '/profile', createdAt: Date.now() + 60000 })]) {
    const { login, storage } = fixture(); storage.setItem('laurel:login-return:test-db', raw);
    assert.equal(login.resume(), '/recipes'); assert.equal(storage.length, 0);
  }
  const { login, storage } = fixture(); storage.getItem = () => { throw Error('Blocked'); }; storage.setItem = storage.getItem;
  login.open(); assert.doesNotThrow(() => login.rememberReturn()); assert.equal(login.resume(), '/recipes');
});

test('callback waits for session restoration before redirecting and presents OAuth errors without their details', async () => {
  const { login, router } = fixture('/ingredients'); login.open(); login.rememberReturn();
  const calls = [];
  const { loginCallbackGuard } = loadService('src/app/guards/login-callback.guard.ts', {
    AuthService: { refreshPermission: async () => { calls.push('session'); } }, LoginDialogService: login,
    Router: { ...router, parseUrl: value => { calls.push('redirect'); return value; } },
  }, { URLSearchParams });
  assert.equal(await loginCallbackGuard({ fragment: 'error=access_denied&error_description=private', queryParamMap: new Map() }), '/ingredients');
  assert.deepEqual(calls, ['session', 'redirect']); assert.match(login.request().error, /No se completó/);
  assert.doesNotMatch(login.request().error, /private/);
});

test('private routes open the modal and retain the current screen; direct links display recipes as the background', async () => {
  for (const kind of ['member', 'editor']) {
    for (const navigated of [true, false]) {
      const { login, router, state } = fixture('/ingredients'); state.navigated = navigated;
      const guard = loadService(`src/app/guards/${kind}.guard.ts`, {
        AuthService: { refreshPermission: async () => false, user: () => null }, Router: router, LoginDialogService: login,
      })[kind + 'Guard'];
      assert.equal(await guard({}, { url: '/profile/users' }), navigated ? false : '/recipes');
      assert.equal(login.request().returnUrl, '/profile/users'); assert.equal(!!login.request().requiresEditor, kind === 'editor');
      assert.deepEqual(state.navigations, []);
    }
  }
});
