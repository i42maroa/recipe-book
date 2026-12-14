const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

async function setup({ owner = null, needsUsername = false, requiresEditor = false, editor = false, navigating = false, loadError = null } = {}) {
  await import('@angular/compiler');
  const forms = await import('@angular/forms');
  const state = { owner, profile: null, needsUsername, navigating, loadError, saveError: null, holdSave: null, saves: [], signups: [], completions: 0, closed: 0, remembered: 0, renders: [], cleanup: [] };
  const effects = [];
  const signal = value => { const read = () => value; read.set = next => { value = next; }; return read; };
  const injections = {
    DestroyRef: { destroyed: false, onDestroy: callback => state.cleanup.push(callback) }, FormBuilder: new forms.FormBuilder(),
    DOCUMENT: { activeElement: null, body: { style: { overflow: '' } } },
    LoginDialogService: { request: () => ({ requiresEditor }), navigating: () => state.navigating, complete: async () => { state.completions++; return true; },
      close: () => { state.closed++; }, rememberReturn: () => { state.remembered++; } },
    AuthService: { user: () => state.owner ? { id: state.owner } : null, canEdit: () => editor,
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
  const { LoginDialogComponent } = loadService('src/app/components/login-dialog/login-dialog.component.ts', injections, { URLSearchParams }, {
    '../../utils/dialog-scroll.utils': loadService('src/app/utils/dialog-scroll.utils.ts', {}),
    '@angular/forms': { ...forms, FormBuilder: 'FormBuilder' },
    '@angular/core': { DestroyRef: 'DestroyRef', Component: () => value => value, afterNextRender: callback => state.renders.push(callback), viewChild: () => () => undefined,
      inject: token => injections[token], signal, computed: read => read, untracked: read => read(), effect: run => { effects.push(run); run(); } },
  });
  const page = new LoginDialogComponent();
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
  assert.equal(page.needsUsername(), true); assert.equal(state.completions, 0);
  await page.chooseUsername(); assert.equal(state.saves.length, 0);
  page.username.setValue('google_cocina'); const held = gate(); state.holdSave = held.promise;
  const save = page.chooseUsername(); await page.chooseUsername(); await flush();
  assert.equal(state.saves.length, 1); assert.equal(state.completions, 0); assert.equal(page.busy(), true);
  held.resolve(); await save; await flush();
  assert.equal(page.needsUsername(), false); assert.equal(state.completions, 1);
});

test('a taken Google handle keeps the chosen text and allows retrying', async () => {
  const { page, state, flush } = await setup({ owner: 'google', needsUsername: true }); await flush();
  state.saveError = Error('Ese nombre de usuario ya está en uso. Elige otro.'); page.username.setValue('ocupado');
  await page.chooseUsername(); await flush();
  assert.equal(page.username.value, 'ocupado'); assert.match(page.error(), /ya está en uso/);
  assert.equal(state.completions, 0); assert.equal(page.busy(), false);
  state.saveError = null; page.username.setValue('usuario_libre'); await page.chooseUsername(); await flush();
  assert.equal(state.completions, 1);
});

test('completed accounts close the modal while admin-only access stays open for members', async () => {
  const existing = await setup({ owner: 'existing' }); await existing.flush();
  assert.equal(existing.page.needsUsername(), false); assert.equal(existing.state.completions, 1);
  const member = await setup({ owner: 'existing', requiresEditor: true }); await member.flush();
  assert.equal(member.state.completions, 0);
});

test('profile failures prevent premature completion and the same login can retry', async () => {
  const { page, state, flush } = await setup({ owner: 'existing', loadError: Error('Offline') }); await flush();
  assert.match(page.profileError(), /No se pudo cargar/); assert.equal(state.completions, 0);
  state.loadError = null; await page.loadAccount(); await flush();
  assert.equal(page.profileError(), ''); assert.equal(state.completions, 1);
});

test('dismissal respects pending writes and releases scroll after destroying the dialog', async () => {
  const { page, state } = await setup(); let prevented = 0;
  page.busy.set(true); page.close({ preventDefault() { prevented++; } }); assert.equal(state.closed, 0);
  page.busy.set(false); page.close({ preventDefault() { prevented++; } }); assert.equal(state.closed, 1);
  assert.equal(prevented, 2);
  state.renders.forEach(run => run()); state.cleanup.forEach(run => run());
});

test('callback completion waits for the router so it cannot consume the Google return twice', async () => {
  const { state, flush } = await setup({ owner: 'google', navigating: true }); await flush();
  assert.equal(state.completions, 0);
  state.navigating = false; await flush(); assert.equal(state.completions, 1);
});
