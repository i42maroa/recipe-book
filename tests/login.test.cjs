const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

async function setup({ owner = null, needsUsername = false, route = 'login', loadError = null } = {}) {
  await import('@angular/compiler');
  const forms = await import('@angular/forms');
  const state = { owner, profile: null, needsUsername, loadError, saveError: null, holdSave: null, saves: [], signups: [], navigations: [] };
  const effects = [];
  const signal = value => { const read = () => value; read.set = next => { value = next; }; return read; };
  const injections = {
    DestroyRef: { destroyed: false }, FormBuilder: new forms.FormBuilder(),
    ActivatedRoute: { snapshot: { fragment: null, queryParamMap: new Map(), routeConfig: { path: route } } },
    Router: { navigate: async (...args) => { state.navigations.push(args); } },
    AuthService: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => false,
      signUp: async (...args) => { state.signups.push(args); } },
    CommunityService: {
      profile: () => state.profile,
      loadProfile: async () => { if (state.loadError) throw state.loadError; state.profile = { id: state.owner, displayName: 'Ana', username: 'usuario_inicial', needsUsername: state.needsUsername }; },
      saveProfile: async (name, username) => {
        state.saves.push([name, username]); if (state.holdSave) await state.holdSave;
        if (state.saveError) throw state.saveError;
        state.profile = { ...state.profile, username, needsUsername: false };
      },
    },
  };
  const { LoginPageComponent } = loadService('src/app/pages/login/login-page.component.ts', injections, { URLSearchParams }, {
    '@angular/forms': { ...forms, FormBuilder: 'FormBuilder' },
    '@angular/core': { DestroyRef: 'DestroyRef', Component: () => value => value, Input: () => () => {},
      inject: token => injections[token], signal, computed: read => read, untracked: read => read(), effect: run => { effects.push(run); run(); } },
  });
  const page = new LoginPageComponent();
  const flush = async () => { await new Promise(setImmediate); effects.forEach(run => run()); };
  return { page, state, flush };
}

test('email registration requires the chosen handle and passes it along with the public name', async () => {
  const { page, state } = await setup(); page.registering.set(true);
  page.form.setValue({ email: 'ana@example.com', password: 'password123' }); page.displayName.setValue('Ana');
  await page.signIn(); assert.equal(state.signups.length, 0); assert.equal(page.username.touched, true);
  page.username.setValue('con espacios'); await page.signIn(); assert.equal(state.signups.length, 0);
  page.username.setValue('ana_cocina'); await page.signIn();
  assert.deepEqual(state.signups[0], ['ana@example.com', 'password123', 'Ana', 'ana_cocina']);
});

test('new Google accounts stay on username selection until the unique handle is saved', async () => {
  const { page, state, flush } = await setup({ owner: 'google', needsUsername: true }); await flush();
  assert.equal(page.needsUsername(), true); assert.equal(state.navigations.length, 0);
  await page.chooseUsername(); assert.equal(state.saves.length, 0);
  page.username.setValue('google_cocina'); const held = gate(); state.holdSave = held.promise;
  const save = page.chooseUsername(); await page.chooseUsername(); await flush();
  assert.equal(state.saves.length, 1); assert.equal(state.navigations.length, 0); assert.equal(page.busy(), true);
  held.resolve(); await save; await flush();
  assert.equal(page.needsUsername(), false); assert.equal(state.navigations[0][0][0], '/recipes');
});

test('a taken Google handle keeps the chosen text and allows retrying', async () => {
  const { page, state, flush } = await setup({ owner: 'google', needsUsername: true }); await flush();
  state.saveError = Error('Ese nombre de usuario ya está en uso. Elige otro.'); page.username.setValue('ocupado');
  await page.chooseUsername(); await flush();
  assert.equal(page.username.value, 'ocupado'); assert.match(page.error(), /ya está en uso/);
  assert.equal(state.navigations.length, 0); assert.equal(page.busy(), false);
  state.saveError = null; page.username.setValue('usuario_libre'); await page.chooseUsername(); await flush();
  assert.equal(state.navigations[0][0][0], '/recipes');
});

test('existing accounts redirect normally while embedded OAuth consent keeps its current page', async () => {
  const existing = await setup({ owner: 'existing' }); await existing.flush();
  assert.equal(existing.page.needsUsername(), false); assert.equal(existing.state.navigations[0][0][0], '/recipes');
  const consent = await setup({ owner: 'existing', route: 'oauth/consent' }); await consent.flush();
  assert.equal(consent.state.navigations.length, 0);
});

test('profile failures prevent premature navigation and the same login can retry', async () => {
  const { page, state, flush } = await setup({ owner: 'existing', loadError: Error('Offline') }); await flush();
  assert.match(page.profileError(), /No se pudo cargar/); assert.equal(state.navigations.length, 0);
  state.loadError = null; await page.loadAccount(); await flush();
  assert.equal(page.profileError(), ''); assert.equal(state.navigations[0][0][0], '/recipes');
});
