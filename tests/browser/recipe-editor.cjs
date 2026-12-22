const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve('dist/recetario/browser');
const environment = fs.readFileSync('src/environments/environment.production.ts', 'utf8');
const host = new URL(environment.match(/supabaseUrl:\s*'([^']+)'/)[1]).host;
const profile = fs.mkdtempSync(path.resolve('.angular/browser-editor-'));
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(file => file && fs.existsSync(file));
if (!chromePath) throw Error('Set CHROME_PATH to run the recipe editor browser test.');
const uid = '11111111-1111-4111-8111-111111111111';
const iid = 'aaaaaaaa-1111-4111-8111-111111111111';
const riceId = 'aaaaaaaa-1111-4111-8111-111111111112';
const parsleyId = 'aaaaaaaa-1111-4111-8111-111111111113';
const rid = 'bbbbbbbb-1111-4111-8111-111111111111';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=';
let recipe, version = 0, editor = true, toCook = false, chrome, ws, send, evaluate;
let favorite = false, preferenceSaves = 0, failPreference = false, holdPreference = null;
let personalRating = null, ratingSaves = 0, failRating = false, holdRating = null;
const calls = [], exceptions = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = () => new Date(Date.UTC(2026, 11, 21, 12, 0, ++version)).toISOString();
const row = () => ({ id: rid, name: recipe.name, minutes: recipe.minutes, servings: recipe.servings,
  status: recipe.status, pending: recipe.status !== 'published', updated_at: recipe.version, created_at: recipe.version,
  meal_types: recipe.mealTypes, difficulty: recipe.difficulty, fitness: recipe.fitness, tools: recipe.tools ?? [],
  source_url: recipe.sourceUrl, annotations: recipe.annotations ?? '', rating: personalRating, rating_count: personalRating === null ? 0 : 1,
  recipe_ingredients: recipe.ingredientIds.map(ingredient_id => {
    const amount = recipe.ingredientAmounts?.[ingredient_id];
    return { ingredient_id, role: recipe.ingredientRoles?.[ingredient_id] ?? 'main', amount_kind: amount?.kind ?? 'none',
      amount_value: amount?.value ?? null, amount_unit: amount?.unit ?? null,
      amount_base_unit: amount?.baseUnit ?? null, amount_unit_quantity: amount?.unitQuantity ?? null };
  }),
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
    if (body.p_recipe.status !== 'draft' && (!body.p_recipe.ingredientIds.length || !body.p_recipe.steps.some(step => step.trim()) || !body.p_recipe.servings)) {
      status = 400; data = { code: '22023', message: 'Completa los ingredientes, la preparación y los comensales antes de pasar a Por probar.' };
    } else {
      const previousStatus = recipe?.status;
      recipe = { ...body.p_recipe, version: stamp(), photos: recipe?.photos ?? [] };
      data = [{ id: rid, stats_changed: !body.p_id || previousStatus !== recipe.status, version: recipe.version }];
    }
  } else if (url.pathname.endsWith('/set_recipe_publication')) {
    assert.equal(body.p_expected_version, recipe.version);
    assert.ok(recipe.ingredientIds.length && recipe.steps.length);
    if (body.p_status === 'published') assert.ok(recipe.photos?.length);
    recipe.status = body.p_status; recipe.version = stamp(); data = null;
  } else if (url.pathname.endsWith('/sync_recipe_photos')) {
    recipe.photos = body.p_photos.map((photo, index) => ({ ...photo, id: photo.id ?? 'cccccccc-1111-4111-8111-' + String(index + 1).padStart(12, '0') })); data = null;
  } else if (url.pathname.endsWith('/set_recipe_preferences')) {
    data = null;
    if (!Object.hasOwn(body.p_changes, 'rating')) {
      preferenceSaves++;
      if (holdPreference) await holdPreference;
      if (failPreference) { status = 500; data = { code: 'XX000', message: 'No se pudo guardar la colección de prueba.' }; failPreference = false; }
      else { favorite = body.p_changes.favorite ?? favorite; toCook = body.p_changes.to_cook ?? toCook; }
    }
    if (Object.hasOwn(body.p_changes, 'rating')) {
      ratingSaves++;
      if (holdRating) await holdRating;
      if (failRating) { status = 500; data = { code: 'XX000', message: 'No se pudo guardar la valoración de prueba.' }; failRating = false; }
      else personalRating = body.p_changes.rating;
    }
  } else if (url.pathname === '/rest/v1/recipes') { data = recipe ? [row()] : []; total = data.length; }
  else if (url.pathname === '/rest/v1/recipe_preferences') data = recipe ? [{ recipe_id: rid, favorite, to_cook: toCook, rating: personalRating }] : [];
  else if (url.pathname === '/rest/v1/ingredients') {
    data = [
      { id: iid, name: 'Tomate', category: 'Verdura', base_unit: 'g', unit_quantity: null },
      { id: riceId, name: 'Arroz', category: 'Cereal', base_unit: 'g', unit_quantity: null },
      { id: parsleyId, name: 'Perejil', category: 'Verdura', base_unit: 'g', unit_quantity: null },
    ]; total = data.length;
  }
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
async function screenshot(name) { const result = await send('Page.captureScreenshot'); fs.writeFileSync('.angular/recipe-editor-' + name + '.png', Buffer.from(result.data, 'base64')); }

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
    await send('Page.navigate', { url: origin + '/recipes' });
    await waitFor("!!document.querySelector('.floating-add-button')");
    await evaluate("document.querySelector('.floating-add-button').click()");
    await waitFor("!!document.querySelector('app-base-form input[formcontrolname=name]')");
    assert.equal(await evaluate("document.querySelectorAll('app-base-form [role=tab], app-base-form input[type=radio], app-base-form textarea, app-base-form input[type=file]').length"), 0);
    await input('app-base-form input[formcontrolname=name]', 'Borrador de tomate');
    await screenshot('create-mobile'); await save();
    await waitFor("document.querySelector('.has-recipe h1')?.textContent === 'Borrador de tomate'");
    assert.equal(recipe.status, 'draft'); assert.equal(recipe.ingredientIds.length, 0); assert.equal(recipe.steps.length, 0);
    assert.ok(await evaluate("!!document.querySelector('.recipe-detail-actions .recipe-status-button')"));
    await click('Pasar a Por probar'); await waitFor("document.querySelector('.recipe-status-error')?.textContent.includes('ingredientes')");
    assert.equal(recipe.status, 'draft');
    console.log('PASS create incomplete draft and reject missing ingredients/preparation');
    await click('Añadir ingredientes'); await waitFor("!!document.querySelector('app-base-form .ingredient-search input')");
    await waitFor("!!document.querySelector('.ingredient-role-options input:not(:disabled)')");
    await evaluate("[...document.querySelectorAll('.ingredient-role-options label')].find(label => label.textContent.trim() === 'Opcionales').querySelector('input').click()");
    await input('app-base-form .ingredient-search input', 'tomate'); await waitFor("!!document.querySelector('.ingredient-search-result')");
    await evaluate("document.querySelector('.ingredient-search-result').click()");
    await waitFor("document.querySelector('.selected-ingredient-role-group h3')?.textContent === 'Opcionales'");
    await save();
    assert.equal(recipe.ingredientRoles[iid], 'optional');
    await waitFor("document.querySelector('.ingredient-role-group h3')?.textContent === 'Opcionales'");
    await click('Editar ingredientes'); await waitFor("!!document.querySelector('app-base-form .ingredient-role select')");
    await evaluate("{ const select = document.querySelector('.ingredient-role select'); select.value = 'secondary'; select.dispatchEvent(new Event('change', { bubbles: true })); }");
    await save();
    assert.equal(recipe.ingredientRoles[iid], 'secondary');
    await waitFor("document.querySelector('.ingredient-role-group h3')?.textContent === 'Secundarios'");
    assert.equal(recipe.ingredientIds.length, 1); assert.equal(recipe.steps.length, 0);
    assert.equal(await evaluate("document.querySelectorAll('.shopping-container').length"), 0);
    assert.ok(await evaluate("document.querySelector('.recipe-ingredients .recipe-section-actions').getBoundingClientRect().top >= document.querySelector('.ingredient-role-groups').getBoundingClientRect().bottom"));
    await evaluate("document.querySelector('#recipe-tab-preparation').click()");
    await click('Añadir preparación'); await waitFor("!!document.querySelector('app-base-form textarea[formcontrolname=steps]')");
    await input('app-base-form textarea[formcontrolname=steps]', 'Picar el tomate.\nMezclar.'); await save();
    assert.equal(recipe.steps.length, 2); assert.equal(recipe.ingredientIds.length, 1);
    assert.ok(await evaluate("document.querySelector('.recipe-preparation .recipe-section-actions').getBoundingClientRect().top >= document.querySelector('.detail-steps').getBoundingClientRect().bottom"));
    await click('Pasar a Por probar'); await waitFor("document.querySelector('.recipe-status-badge')?.textContent === 'Por probar'");
    assert.equal(recipe.photos.length, 0);
    assert.equal(await evaluate("document.querySelectorAll('.shopping-container').length"), 1);
    await click('Publicar receta'); await waitFor("document.querySelector('.recipe-status-error')?.textContent.includes('fotograf')");
    assert.equal(recipe.status, 'testing');
    console.log('PASS independent ingredient/preparation saves, testing without a photo and blocked publication');
    await click('Añadir fotos'); await waitFor("!!document.querySelector('app-base-form input[type=file]')");
    await evaluate(`{ const input = document.querySelector('app-base-form input[type=file]'); const files = new DataTransfer(); files.items.add(new File([Uint8Array.from(atob('${png}'), character => character.charCodeAt(0))], 'tomate.png', { type: 'image/png' })); input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true })); }`);
    await waitFor("document.querySelectorAll('.recipe-photo-preview').length === 1");
    await screenshot('photos-mobile'); await save();
    assert.equal(recipe.photos.length, 1); assert.equal(recipe.ingredientIds.length, 1); assert.equal(recipe.steps.length, 2);
    await click('Publicar receta'); await waitFor("document.querySelector('.recipe-status-badge')?.textContent === 'Publicada'");
    assert.equal(recipe.status, 'published');
    await evaluate("document.querySelector('.collection-trigger').focus(); document.querySelector('.collection-trigger').click()");
    await waitFor("document.querySelector('#recipe-collections')?.matches(':popover-open') && document.querySelector('.collection-option')?.getAttribute('aria-disabled') === 'false'");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.collection-option')].map(button=>button.textContent.trim())"), ['Favoritas', 'Pendiente de hacer']);
    let releasePreference; holdPreference = new Promise(resolve => { releasePreference = resolve; });
    await evaluate("document.querySelector('.collection-option').click()");
    await waitFor("document.querySelector('.collection-option').getAttribute('aria-disabled') === 'true'");
    await evaluate("document.querySelector('.collection-option').click(); document.querySelectorAll('.collection-option')[1].click()");
    assert.equal(preferenceSaves, 1);
    releasePreference(); holdPreference = null;
    await waitFor("document.querySelector('.collection-option').getAttribute('aria-checked') === 'true' && document.querySelector('.collection-option').getAttribute('aria-disabled') === 'false'");
    assert.equal(favorite, true); assert.equal(toCook, false);
    failPreference = true;
    await evaluate("document.querySelectorAll('.collection-option')[1].click()");
    await waitFor("document.querySelector('.collections-error')?.textContent.includes('prueba') && document.querySelector('.collection-option').getAttribute('aria-disabled') === 'false'");
    assert.equal(toCook, false);
    assert.equal(await evaluate("document.querySelectorAll('.collection-option')[1].getAttribute('aria-checked')"), 'false');
    await evaluate("document.querySelectorAll('.collection-option')[1].click()");
    await waitFor("document.querySelectorAll('.collection-option')[1].getAttribute('aria-checked') === 'true'");
    assert.equal(toCook, true); assert.equal(favorite, true); assert.equal(personalRating, null);
    assert.equal(await evaluate("document.querySelector('#recipe-collections').matches(':popover-open')"), true);
    assert.ok(await evaluate("!!document.querySelector('.collection-trigger img[src$=\"/bookmark-filled.svg\"]')"));
    await screenshot('collections-mobile');
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27, nativeVirtualKeyCode:27 });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27, nativeVirtualKeyCode:27 });
    await waitFor("!document.querySelector('#recipe-collections').matches(':popover-open')");
    assert.equal(await evaluate("document.activeElement === document.querySelector('.collection-trigger')"), true);
    console.log('PASS collection selection, independent flags, failed save/retry, repeated-click guards and Escape focus');
    assert.ok(await evaluate("{ const badge = document.querySelector('.recipe-status-badge').getBoundingClientRect(); const difficulty = document.querySelector('.recipe-photo-badges .difficulty-badge').getBoundingClientRect(); const hero = document.querySelector('.recipe-detail-hero').getBoundingClientRect(); badge.left - hero.left === 16 && difficulty.top - hero.top === 16 && badge.top === difficulty.bottom + 8 && difficulty.height === 40; }"));
    assert.equal(await evaluate("document.querySelectorAll('.recipe-photo-badges .difficulty-badge').length"), 1);
    assert.ok(await evaluate("{ const actions = document.querySelector('.photo-actions').getBoundingClientRect(); const hero = document.querySelector('.recipe-detail-hero').getBoundingClientRect(); hero.right - actions.right === 10 && actions.top - hero.top === 10; }"));
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await screenshot('published-mobile');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await screenshot('published-desktop');
    editor = false; await send('Page.navigate', { url: origin + '/recipes/' + rid });
    await waitFor("!!document.querySelector('.has-recipe h1') && !document.querySelector('.recipe-status-badge')");
    assert.equal(await evaluate("document.querySelectorAll('.edit-photos-button, .recipe-status-button, .recipe-section-actions').length"), 0);
    await evaluate("document.querySelector('.collection-trigger').click()");
    await waitFor("document.querySelector('#recipe-collections')?.matches(':popover-open') && document.querySelectorAll('.collection-option[aria-checked=true]').length === 2");
    assert.equal(await evaluate("document.querySelectorAll('.collection-option').length"), 2);
    await evaluate("document.querySelector('.collection-option').click()");
    await waitFor("document.querySelector('.collection-option').getAttribute('aria-checked') === 'false' && document.querySelector('.collection-option').getAttribute('aria-disabled') === 'false'");
    assert.equal(favorite, false); assert.equal(toCook, true);
    await evaluate("document.querySelectorAll('.collection-option')[1].click()");
    await waitFor("!!document.querySelector('app-recipe-rating-prompt dialog[open]')");
    assert.equal(toCook,false); assert.equal(favorite,false);
    await click('Ahora no');
    await waitFor("!document.querySelector('app-recipe-rating-prompt')");
    assert.ok(await evaluate("!!document.querySelector('.collection-trigger img[src$=\"/bookmark.svg\"]')"));
    await evaluate("document.querySelector('#recipe-collections').hidePopover()");
    console.log('PASS independent photo upload, publication, collection removal, badge position and member visibility');
    for (const [width, height, mobile, label] of [[1440, 1000, false, 'desktop'], [390, 844, true, 'mobile'], [320, 700, true, 'small-mobile']]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      if (mobile) await evaluate("document.querySelector('#recipe-tab-opinions').click()");
      await waitFor("!!document.querySelector('.recipe-ratings .rating-action:not(:disabled)')");
      await evaluate("document.querySelector('.recipe-ratings .rating-action').focus(); document.querySelector('.recipe-ratings .rating-action').click()");
      await waitFor("!!document.querySelector('app-recipe-rating-dialog dialog[open]')");
      assert.equal(await evaluate("document.querySelector('app-recipe-rating-dialog dialog').matches(':modal')"), true);
      assert.equal(await evaluate("document.body.style.overflow"), 'hidden');
      assert.equal(await evaluate("document.querySelectorAll('app-recipe-rating-dialog .rating-star').length"), 10);
      assert.equal(await evaluate("document.querySelector('app-recipe-rating-dialog .save-rating').disabled"), true);
      assert.ok(await evaluate("{ const cancel = document.querySelector('app-recipe-rating-dialog .cancel-rating').getBoundingClientRect(); const save = document.querySelector('app-recipe-rating-dialog .save-rating').getBoundingClientRect(); cancel.top === save.top && save.left > cancel.right; }"));
      assert.ok(await evaluate("document.querySelector('app-recipe-rating-dialog dialog').scrollWidth <= document.querySelector('app-recipe-rating-dialog dialog').clientWidth"));
      await evaluate("document.querySelector('app-recipe-rating-dialog [data-score=\"7\"]').click()");
      await waitFor("document.querySelector('app-recipe-rating-dialog .rating-value')?.textContent.trim() === '7 / 10'");
      await screenshot('rating-dialog-' + label);
      await evaluate("document.querySelector('app-recipe-rating-dialog .cancel-rating').click()");
      await waitFor("!document.querySelector('app-recipe-rating-dialog')");
      assert.equal(await evaluate("!!document.querySelector('app-recipe-community dialog[open]')"), false);
      assert.equal(await evaluate("document.body.style.overflow"), '');
      assert.equal(await evaluate("document.activeElement === document.querySelector('.recipe-ratings .rating-action')"), true);
      assert.equal(personalRating, null); assert.equal(ratingSaves, 0);
    }
    await evaluate("document.querySelector('.recipe-ratings .rating-action').click()");
    await waitFor("!!document.querySelector('app-recipe-rating-dialog dialog[open]')");
    assert.equal(await evaluate("document.querySelector('app-recipe-rating-dialog .rating-value').textContent.trim()"), '0 / 10');
    await evaluate("document.querySelector('app-recipe-rating-dialog [data-score=\"9\"]').click()");
    failRating = true;
    await evaluate("document.querySelector('app-recipe-rating-dialog .save-rating').click()");
    await waitFor("!!document.querySelector('app-recipe-rating-dialog [role=alert]') && !document.querySelector('app-recipe-rating-dialog .save-rating').disabled");
    assert.equal(personalRating, null);
    assert.equal(await evaluate("!!document.querySelector('app-recipe-community dialog[open]')"), false);
    assert.equal(await evaluate("document.querySelector('app-recipe-rating-dialog .rating-value').textContent.trim()"), '9 / 10');
    let releaseRating; holdRating = new Promise(resolve => { releaseRating = resolve; });
    await evaluate("document.querySelector('app-recipe-rating-dialog .save-rating').click()");
    await waitFor("document.querySelector('app-recipe-rating-dialog .cancel-rating')?.disabled");
    await evaluate("document.querySelector('app-recipe-rating-dialog dialog').dispatchEvent(new Event('cancel', { cancelable: true }))");
    assert.equal(await evaluate("!!document.querySelector('app-recipe-rating-dialog dialog[open]')"), true);
    releaseRating(); holdRating = null;
    await waitFor("!document.querySelector('app-recipe-rating-dialog') && !document.querySelector('.recipe-ratings .rating-action').disabled");
    assert.equal(personalRating, 9); assert.equal(ratingSaves, 2);
    await waitFor("!!document.querySelector('app-recipe-community dialog[open]')");
    assert.equal(await evaluate("document.querySelectorAll('dialog:modal').length"), 1);
    assert.equal(await evaluate("document.body.style.overflow"), 'hidden');
    assert.equal(await evaluate("document.activeElement === document.querySelector('#annotation-text')"), true);
    assert.equal(await evaluate("document.querySelector('#annotation-text').value"), '');
    await screenshot('annotation-after-rating');
    await evaluate("document.querySelector('app-recipe-community .close-dialog').click()");
    await waitFor("!document.querySelector('app-recipe-community dialog[open]')");
    assert.equal(await evaluate("document.body.style.overflow"), '');
    await evaluate("document.querySelector('.recipe-ratings .rating-action').click()");
    await waitFor("document.querySelector('app-recipe-rating-dialog .rating-value')?.textContent.trim() === '9 / 10'");
    await evaluate("document.querySelector('app-recipe-rating-dialog [data-score=\"4\"]').click(); document.querySelector('app-recipe-rating-dialog .cancel-rating').click()");
    await waitFor("!document.querySelector('app-recipe-rating-dialog')");
    assert.equal(personalRating, 9); assert.equal(ratingSaves, 2);
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await click('Puntuar');
    await waitFor("!!document.querySelector('app-recipe-rating-dialog dialog[open]') && document.querySelector('app-recipe-rating-dialog .rating-value')?.textContent.trim() === '9 / 10'");
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await waitFor("!document.querySelector('app-recipe-rating-dialog')");
    console.log('PASS rating modal layout, cancel, focus, save/retry, busy guards and navbar entry');
    for (const [width, height, mobile, label] of [[1440, 1000, false, 'desktop'], [390, 844, true, 'mobile'], [320, 700, true, 'small-mobile']]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      if (mobile) await evaluate("document.querySelector('#recipe-tab-ingredients').click()");
      await waitFor("!!document.querySelector('.ingredients-heading .shopping-container:not(:disabled)')");
      assert.deepEqual(await evaluate("{ const button = document.querySelector('.ingredients-heading .shopping-container'); const rect = button.getBoundingClientRect(); [document.querySelectorAll('.shopping-container').length, rect.width, rect.height, !!button.querySelector('app-icon[name=shopping]'), button.textContent.trim()]; }"), [1, 36, 36, true, '']);
      assert.ok(await evaluate("{ const button = document.querySelector('.shopping-container').getBoundingClientRect(); const title = document.querySelector('.ingredients-heading h2').getBoundingClientRect(); const servings = document.querySelector('.ingredient-servings').getBoundingClientRect(); button.left > servings.right && Math.abs(button.top + button.height / 2 - title.top - title.height / 2) < 1; }"));
      await evaluate("document.querySelector('.ingredients-heading').scrollIntoView({ block: 'center' })");
      await screenshot('cart-heading-' + label);
      await evaluate("document.querySelector('.shopping-container').click()");
      await waitFor("!!document.querySelector('app-recipe-shopping-dialog dialog[open]')");
      await evaluate("document.querySelector('app-recipe-shopping-dialog .close').click()");
      await waitFor("!document.querySelector('app-recipe-shopping-dialog')");
    }
    console.log('PASS cart icon stays beside servings and opens the shopping ingredient selector at all widths');
    recipe.ingredientIds.push(riceId, parsleyId);
    recipe.ingredientRoles[riceId] = 'main'; recipe.ingredientRoles[parsleyId] = 'optional';
    recipe.ingredientAmounts = {
      [riceId]: { kind: 'specific', unit: 'g', value: 200 },
      [iid]: { kind: 'specific', unit: 'pieza', value: 3 },
    };
    await evaluate("Object.keys(localStorage).filter(key => key.startsWith('laurel:cache:recipe-detail:')).forEach(key => localStorage.removeItem(key))");
    await send('Page.navigate', { url: origin + '/recipes/' + rid });
    await waitFor("document.querySelectorAll('.ingredient-role-group').length === 3 && !!document.querySelector('.shopping-container:not(:disabled)')");
    await evaluate("document.querySelector('.shopping-container').click()");
    await waitFor("document.querySelectorAll('app-recipe-shopping-dialog .ingredient-group').length === 3");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('app-recipe-shopping-dialog h3')].map(heading => heading.firstChild.textContent.trim())"), ['Principales', 'Secundarios', 'Opcionales']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('app-recipe-shopping-dialog .ingredient-name')].map(name => name.textContent.trim())"), ['Arroz', 'Tomate', 'Perejil']);
    await evaluate("document.querySelector('#shopping-group-optional').parentElement.querySelector('input').click()");
    await waitFor("document.querySelector('app-recipe-shopping-dialog .selection-summary')?.textContent.includes('2 de 3')");
    await screenshot('shopping-groups-desktop');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await screenshot('shopping-groups-mobile');
    await evaluate("document.querySelector('app-recipe-shopping-dialog .primary').click()");
    await waitFor("!document.querySelector('app-recipe-shopping-dialog')");
    const stored = await evaluate("JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith('laurel:shopping:v1:'))))");
    assert.deepEqual(stored.map(item => item.name).sort(), ['Arroz', 'Tomate']);
    assert.deepEqual(stored.find(item => item.id === riceId).amounts, [{ kind: 'specific', unit: 'g', value: 200 }]);
    assert.deepEqual(stored.find(item => item.id === iid).amounts, [{ kind: 'specific', unit: 'pieza', value: 3 }]);
    console.log('PASS shopping modal shows all three recipe roles and adds only checked ingredients');
    await send('Page.navigate', { url: origin + '/shopping' });
    await waitFor("document.querySelectorAll('.shopping-row').length === 2");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.shopping-row')].map(row => [row.querySelector('strong').textContent.trim(), row.querySelector('.quantity-button').textContent.trim(), row.querySelectorAll('.stepper-button').length]).sort((a, b) => a[0].localeCompare(b[0]))"), [['Arroz', '200 g', 0], ['Tomate', '3 uds.', 2]]);
    await screenshot('shopping-quantities-mobile');
    await evaluate("[...document.querySelectorAll('.shopping-row')].find(row => row.textContent.includes('Arroz')).querySelector('.quantity-button').click()");
    await waitFor("!!document.querySelector('app-shopping-amount-dialog input[type=number]')");
    assert.equal(await evaluate("document.querySelector('app-shopping-amount-dialog input[type=number]').value"), '200');
    await input('app-shopping-amount-dialog input[type=number]', '250');
    await click('Aplicar cantidad');
    await waitFor("!document.querySelector('app-shopping-amount-dialog') && [...document.querySelectorAll('.quantity-button')].some(button => button.textContent.trim() === '250 g')");
    await send('Page.navigate', { url: origin + '/shopping' });
    await waitFor("[...document.querySelectorAll('.quantity-button')].some(button => button.textContent.trim() === '250 g')");
    console.log('PASS recipe quantities retain grams and units, only units have steppers, and measured amounts remain editable');
    editor = true; recipe.name = 'Bizcocho de chocolate'; recipe.status = 'testing'; recipe.steps = []; recipe.version = stamp();
    const previousIngredients = [...recipe.ingredientIds], previousPhotos = structuredClone(recipe.photos);
    await evaluate("Object.keys(localStorage).filter(key => key.startsWith('laurel:cache:recipe-detail:')).forEach(key => localStorage.removeItem(key))");
    await send('Page.navigate', { url: origin + '/recipes/' + rid });
    await waitFor("document.querySelector('.recipe-status-badge')?.textContent === 'Por probar' && [...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Editar ingredientes' && !button.disabled)");
    await click('Editar ingredientes'); await waitFor("!!document.querySelector('app-base-form .ingredient-search input')");
    await waitFor("!!document.querySelector('.ingredient-role-options input:not(:disabled)')");
    await save();
    await waitFor("document.querySelector('.recipe-status-badge')?.textContent.includes('Borrador')");
    assert.equal(recipe.name, 'Bizcocho de chocolate'); assert.equal(recipe.status, 'draft');
    assert.deepEqual(recipe.ingredientIds, previousIngredients); assert.deepEqual(recipe.photos, previousPhotos); assert.deepEqual(recipe.steps, []);
    assert.ok(await evaluate("[...document.querySelectorAll('.toast')].some(toast => toast.textContent.includes('Cambios guardados como borrador'))"));
    console.log('PASS incomplete legacy testing recipe saves as a draft without losing ingredients or photos');
    assert.deepEqual(exceptions, []);
    fs.writeFileSync('.angular/recipe-editor-browser.json', JSON.stringify({ passed: true, calls, exceptions }, null, 2));
  } finally { ws?.close(); chrome?.kill(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
