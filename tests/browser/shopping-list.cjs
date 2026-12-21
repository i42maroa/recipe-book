const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve('dist/recetario/browser');
const environment = fs.readFileSync('src/environments/environment.production.ts', 'utf8');
const host = new URL(environment.match(/supabaseUrl:\s*'([^']+)'/)[1]).host;
const profile = fs.mkdtempSync(path.resolve('.angular/browser-shopping-'));
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(file => file && fs.existsSync(file));
if (!chromePath) throw Error('Set CHROME_PATH to run the recipe editor browser test.');
const uid = '11111111-1111-4111-8111-111111111111';
const iid = 'aaaaaaaa-1111-4111-8111-111111111111';
const rid = 'bbbbbbbb-1111-4111-8111-111111111111';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=';
let recipe, version = 0, editor = false, toCook = false, chrome, ws, send, evaluate;
const calls = [], exceptions = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = () => new Date(Date.UTC(2026, 11, 21, 12, 0, ++version)).toISOString();
const row = () => ({ id: rid, name: recipe.name, minutes: recipe.minutes, servings: recipe.servings,
  status: recipe.status, pending: recipe.status !== 'published', updated_at: recipe.version, created_at: recipe.version,
  meal_types: recipe.mealTypes, difficulty: recipe.difficulty, fitness: recipe.fitness, tools: recipe.tools ?? [],
  source_url: recipe.sourceUrl, annotations: recipe.annotations ?? '', rating: null, rating_count: 0,
  recipe_ingredients: recipe.ingredientIds.map(ingredient_id => ({ ingredient_id, role: 'main', amount_kind: 'none' })),
  recipe_steps: recipe.steps.map((description, position) => ({ description, position: position + 1 })),
  recipe_cuisine_types: [], recipe_photos: recipe.photos ?? [], recipe_ingredient_alternatives: [],
});
const server = http.createServer((request, response) => {
  const requested = path.resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://local').pathname));
  const file = requested.startsWith(root + path.sep) && fs.existsSync(requested) && fs.statSync(requested).isFile() ? requested : path.join(root, 'index.html');
  response.setHeader('content-type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[path.extname(file)] ?? 'application/octet-stream');
  response.end(fs.readFileSync(file));
});
async function mock({ request, requestId }) {
  const url = new URL(request.url);
  if (url.host !== host) { await send('Fetch.fulfillRequest', { requestId, responseCode: 204 }); return; }
  const rpc = url.pathname.startsWith('/rest/v1/rpc/');
  const body = rpc && request.postData ? JSON.parse(request.postData) : {};
  calls.push(url.pathname);
  let data = [], status = 200, total = 0, image = false;
  if (request.method === 'OPTIONS') status = 204;
  else if (url.pathname.endsWith('/is_recipe_editor')) data = editor;
  else if (url.pathname.endsWith('/ensure_profile')) data = { id: uid, displayName: 'QA', username: 'qa_editor', role: editor ? 'admin' : 'member' };
  else if (url.pathname.endsWith('/get_recipe_stats')) data = [{ total: recipe ? 1 : 0, draft: recipe?.status === 'draft' ? 1 : 0, pending: recipe?.status === 'testing' ? 1 : 0, done: recipe?.status === 'published' ? 1 : 0 }];
  else if (url.pathname.endsWith('/save_recipe_optimized')) {
    recipe = { ...body.p_recipe, version: stamp(), photos: recipe?.photos ?? [] };
    data = [{ id: rid, stats_changed: !body.p_id, version: recipe.version }];
  } else if (url.pathname.endsWith('/set_recipe_publication')) {
    assert.equal(body.p_expected_version, recipe.version);
    assert.ok(recipe.ingredientIds.length && recipe.steps.length);
    if (body.p_status === 'published') assert.ok(recipe.photos?.length);
    recipe.status = body.p_status; recipe.version = stamp(); data = null;
  } else if (url.pathname.endsWith('/sync_recipe_photos')) {
    recipe.photos = body.p_photos.map((photo, index) => ({ ...photo, id: photo.id ?? 'cccccccc-1111-4111-8111-' + String(index + 1).padStart(12, '0') })); data = null;
  } else if (url.pathname.endsWith('/set_recipe_preferences')) { toCook = body.p_changes.to_cook ?? toCook; data = null;
  } else if (url.pathname === '/rest/v1/recipes') { data = recipe ? [row()] : []; total = data.length; }
  else if (url.pathname === '/rest/v1/recipe_preferences') data = recipe ? [{ recipe_id: rid, favorite: false, to_cook: toCook, rating: null }] : [];
  else if (url.pathname === '/rest/v1/ingredients') { data = [{ id: iid, name: 'Tomate', category: 'Verdura', base_unit: 'g', unit_quantity: null }]; total = 1; }
  else if (url.pathname === '/rest/v1/profiles') data = [{ id: uid, display_name: 'QA', username: 'qa_editor' }];
  else if (url.pathname === '/auth/v1/user') data = { id: uid, email: 'qa@example.invalid', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} };
  else if (url.pathname === '/storage/v1/object/sign/recipe-photos' && request.method === 'POST') {
    const payload = JSON.parse(request.postData);
    data = payload.paths.map(file => ({ path: file, signedURL: '/object/sign/recipe-photos/' + file + '?token=fixture' }));
  } else if (url.pathname.startsWith('/storage/v1/object/sign/')) image = true;
  else if (url.pathname.startsWith('/storage/v1/object/')) data = { Key: url.pathname, Id: 'cccccccc-1111-4111-8111-111111111111' };
  const headers = [
    { name: 'content-type', value: image ? 'image/png' : 'application/json' },
    { name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' },
    { name: 'access-control-allow-methods', value: 'GET,POST,PATCH,DELETE,OPTIONS,HEAD' },
    { name: 'access-control-expose-headers', value: 'Content-Range' }, { name: 'content-range', value: total ? '0-' + (total - 1) + '/' + total : '*/0' },
  ];
  await send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: headers, body: image ? png : Buffer.from(JSON.stringify(data)).toString('base64') });
}
async function waitFor(expression) {
  const until = Date.now() + 12000;
  while (Date.now() < until) { if (await evaluate(expression)) return; await pause(60); }
  throw Error('Timed out: ' + expression + '\n' + await evaluate('document.body.innerText'));
}
const click = text => evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
const input = (selector, value) => evaluate(`{ const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); }`);
const save = async () => { await evaluate("document.querySelector('app-base-form button[type=submit]').click()"); await waitFor("!document.querySelector('app-base-form')"); };
async function screenshot(name) { const result = await send('Page.captureScreenshot'); fs.writeFileSync('.angular/shopping-' + name + '.png', Buffer.from(result.data, 'base64')); }

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
    const until = Date.now() + 12000;
    while (!fs.existsSync(path.join(profile, 'DevToolsActivePort'))) { if (Date.now() > until) throw Error('Chrome did not start'); await pause(80); }
    const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    ws = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
    let counter = 0; const pending = new Map();
    send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++counter; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
    ws.addEventListener('message', async event => {
      const message = JSON.parse(event.data);
      if (message.id) { const callback = pending.get(message.id); if (callback) { pending.delete(message.id); message.error ? callback.reject(Error(JSON.stringify(message.error))) : callback.resolve(message.result); } return; }
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      if (message.method === 'Fetch.requestPaused') { try { await mock(message.params); } catch (error) { exceptions.push(error.message); await send('Fetch.failRequest', { requestId: message.params.requestId, errorReason: 'Failed' }); } }
    });
    evaluate = async expression => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; };
    await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' + host + '/*' }, { urlPattern: '*fonts.googleapis.com/*' }, { urlPattern: '*fonts.gstatic.com/*' }] });
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const user = { id: uid, aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', user_metadata: {}, app_metadata: { provider: 'email' } };
    const token = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, aud: 'authenticated' })).toString('base64url'), 'fixture'].join('.');
    const session = { access_token: token, refresh_token: 'fixture-only', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    const entry = JSON.stringify({ version: 1, kind: 'session', value: JSON.stringify(session), expiresAt: Date.now() + 86400000 });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if(location.origin===' + JSON.stringify(origin) + ')localStorage.setItem(' + JSON.stringify('laurel:cache:sb-' + host.split('.')[0] + '-auth-token') + ',' + JSON.stringify(entry) + ');' });

    const stored = () => evaluate("JSON.parse(localStorage.getItem([...Array(localStorage.length)].map((_, index) => localStorage.key(index)).find(key => key.startsWith('laurel:shopping:v1:'))) || '[]')");
    const rows = count => waitFor('document.querySelectorAll(".shopping-row").length === ' + count);
    const open = async () => { await evaluate('document.querySelector(".floating-add-button").click()'); await waitFor('document.querySelector(".add-dialog")?.open && !!document.querySelector("app-search-filter input")'); };
    const chooseTomato = async () => { await input('.add-dialog app-search-filter input', 'tomate'); await waitFor('!!document.querySelector(".ingredient-option")'); await evaluate('document.querySelector(".ingredient-option").click()'); };
    const custom = async (name, category) => { await evaluate('document.querySelector(".custom-product").open = true'); await input('.custom-product-form input', name); await evaluate('document.querySelector(".custom-product-form select").value = '+JSON.stringify(category)+'; document.querySelector(".custom-product-form select").dispatchEvent(new Event("change", {bubbles:true}))'); await evaluate('document.querySelector(".custom-product-form button").click()'); };
    const rowAction = (name, selector) => evaluate('[...document.querySelectorAll(".shopping-row")].find(row => row.querySelector("strong").textContent === '+JSON.stringify(name)+').querySelector('+JSON.stringify(selector)+').click()');
    await send('Page.navigate', { url: origin + '/shopping' });
    await waitFor('!!document.querySelector(".empty-list")'); await screenshot('empty-mobile');
    await open(); await chooseTomato();
    assert.equal((await stored()).length, 0);
    await evaluate('document.querySelector(".add-dialog-footer button").click()');
    assert.equal((await stored()).length, 0);
    console.log('PASS selecting and cancelling leaves the saved list unchanged');
    await open(); await chooseTomato();
    assert.ok(await evaluate('document.activeElement === document.querySelector(".add-dialog app-search-filter input")'));
    await custom('TÓMATE', 'Otro'); await waitFor('!!document.querySelector(".custom-product-form [role=alert]")');
    await custom('Arroz', 'Cereal'); await custom('Papel de cocina', 'Otro');
    assert.equal(await evaluate('document.querySelectorAll(".selected-chip").length'), 3);
    await screenshot('add-mobile');
    await evaluate('document.querySelector(".confirm-add").click()'); await rows(3);
    await waitFor('!document.querySelector(".increment-unit")?.disabled');
    assert.equal((await stored()).length, 3);
    console.log('PASS member adds multiple catalogue and custom products together without duplicates');
    await rowAction('Tomate', '.increment-unit'); await waitFor('[...document.querySelectorAll(".unit-quantity")].some(button => button.textContent.includes("2 uds."))');
    await rowAction('Tomate', '.decrement-unit'); await waitFor('!document.querySelector(".increment-unit")?.disabled');
    await rowAction('Tomate', '.unit-quantity'); await waitFor('!!document.querySelector("app-shopping-amount-dialog input[type=number]")');
    assert.equal(await evaluate('document.querySelector("app-shopping-amount-dialog input[type=number]").value'), '1');
    await input('app-shopping-amount-dialog input[type=number]', '3'); await click('Aplicar cantidad'); await waitFor('!document.querySelector("app-shopping-amount-dialog")');
    await waitFor('!document.querySelector(".increment-unit")?.disabled');
    assert.equal(await evaluate('document.querySelectorAll(".remove-ingredient, .quantity-button app-icon").length'), 0);
    for (let count = 2; count >= 0; count--) {
      await rowAction('Tomate', '.decrement-unit');
      if (count) await waitFor('!document.querySelector(".increment-unit")?.disabled');
    }
    await rows(2); await waitFor('!!document.querySelector(".undo-button:not([disabled])")');
    await click('Deshacer'); await rows(3); await waitFor('!document.querySelector(".increment-unit")?.disabled');
    assert.equal((await stored()).find(item => item.name === 'Tomate').amounts[0].value, 1);
    for (let count = 0; count < 2; count++) { await rowAction('Tomate', '.increment-unit'); await waitFor('!document.querySelector(".increment-unit")?.disabled'); }
    assert.equal((await stored()).find(item => item.name === 'Tomate').amounts[0].value, 3);
    await rowAction('Arroz', '.unit-quantity'); await waitFor('!!document.querySelector("app-shopping-amount-dialog .delete-product")');
    await click('Eliminar ingrediente'); await rows(2);
    assert.equal(await evaluate('document.querySelectorAll("app-shopping-amount-dialog").length'), 0);
    await waitFor('!!document.querySelector(".undo-button:not([disabled])")'); await click('Deshacer'); await rows(3);
    console.log('PASS plus, minus, quantity editing, deletion and undo preserve real quantities');
    await input('.list-search input', 'papel'); await rows(1); await input('.list-search input', ''); await rows(3);
    await click('Vaciar lista'); await waitFor('document.querySelector(".clear-dialog").open');
    assert.equal((await stored()).length, 3);
    await evaluate('document.querySelector(".clear-dialog footer button").click()');
    await click('Vaciar lista'); await click('Sí, vaciar lista'); await rows(0);
    await waitFor('!!document.querySelector(".undo-button:not([disabled])")'); await click('Deshacer'); await rows(3);
    await send('Page.navigate', { url: origin + '/shopping' }); await rows(3);
    assert.equal((await stored()).find(item => item.name === 'Tomate').amounts[0].value, 3);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await screenshot('list-mobile');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await screenshot('list-desktop');
    assert.deepEqual(exceptions, []);
    console.log('PASS search, clear confirmation, restoring all products and persistence after reload');
    fs.writeFileSync('.angular/shopping-browser.json', JSON.stringify({ passed: true, calls, exceptions }, null, 2));
  } finally { ws?.close(); chrome?.kill(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
