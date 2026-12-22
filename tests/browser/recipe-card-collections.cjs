const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve('dist/recetario/browser');
const environment = fs.readFileSync('src/environments/environment.production.ts', 'utf8');
const host = new URL(environment.match(/supabaseUrl:\s*'([^']+)'/)[1]).host;
const profile = fs.mkdtempSync(path.resolve('.angular/browser-card-collections-'));
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(file => file && fs.existsSync(file));
if (!chromePath) throw Error('Set CHROME_PATH to run the recipe editor browser test.');
const uid = '11111111-1111-4111-8111-111111111111';
const iid = 'aaaaaaaa-1111-4111-8111-111111111111';
const riceId = 'aaaaaaaa-1111-4111-8111-111111111112';
const parsleyId = 'aaaaaaaa-1111-4111-8111-111111111113';
const rid = 'bbbbbbbb-1111-4111-8111-111111111111';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=';
let recipe, version = 0, editor = true, toCook = false, chrome, ws, send, evaluate;
let personalRating = null, ratingSaves = 0, failRating = false, holdRating = null;
const calls = [], exceptions = [];
const cardIds = [rid, 'bbbbbbbb-1111-4111-8111-111111111112', 'bbbbbbbb-1111-4111-8111-111111111113'];
const preferences = new Map(cardIds.map((id,index)=>[id,{recipe_id:id,favorite:index===1,to_cook:index===2,rating:8}]));
let preferenceSaves=0, failPreference=false;
const cardRows=()=>cardIds.map((id,index)=>({...row(),id,name:['Receta libre','Receta favorita','Receta pendiente'][index],tools:['Horno'],servings:4,recipe_cuisine_types:[{cuisine_types:{name:'Italiana'}}]}));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stamp = () => new Date(Date.UTC(2026, 11, 21, 12, 0, ++version)).toISOString();
const row = () => ({ id: rid, name: recipe.name, minutes: recipe.minutes, servings: recipe.servings,
  status: recipe.status, pending: recipe.status !== 'published', updated_at: recipe.version, created_at: recipe.version,
  meal_types: recipe.mealTypes, difficulty: recipe.difficulty, fitness: recipe.fitness, tools: recipe.tools ?? [],
  source_url: recipe.sourceUrl, annotations: recipe.annotations ?? '', rating: 7.5, rating_count: 2,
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
    preferenceSaves++;
    if(failPreference){status=500;data={message:'No se pudo guardar la coleccion de prueba.'};failPreference=false;}
    else{Object.assign(preferences.get(body.p_recipe_id),body.p_changes);data=null;}
  } else if(url.pathname.endsWith('/get_collection_recipes')) {
    data=cardRows().filter(card=>preferences.get(card.id)[body.p_list==='favorites'?'favorite':'to_cook']);total=data.length;
  } else if (url.pathname === '/rest/v1/recipes') { data=cardRows().filter(card=>!url.searchParams.has('id')||url.searchParams.get('id').includes(card.id));total=data.length; }
  else if(url.pathname === '/rest/v1/recipe_preferences') data=[...preferences.values()];
  else if (url.pathname === '/rest/v1/ingredients') {
    data = [
      { id: iid, name: 'Tomate', category: 'Verdura', base_unit: 'g', unit_quantity: null },
      { id: riceId, name: 'Arroz', category: 'Cereal', base_unit: 'g', unit_quantity: null },
      { id: parsleyId, name: 'Perejil', category: 'Verdura', base_unit: 'g', unit_quantity: null },
    ]; total = data.length;
  }
  else if (url.pathname === '/rest/v1/recipe_comments') {
    data = url.searchParams.has('owner_id') ? [] : [{ id:'dddddddd-1111-4111-8111-111111111111', recipe_id:rid, owner_id:'22222222-2222-4222-8222-222222222222', body:'Un consejo de cocina para servir la receta.', created_at:'2026-12-01T10:00:00Z', updated_at:'2026-12-01T10:00:00Z', profiles:{display_name:'Marinero',username:'marinerito'} }]; total=data.length;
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
  throw Error('Timed out: ' + expression + '\n' + await evaluate('document.body.innerText') + '\n' + JSON.stringify(await evaluate("[...document.querySelectorAll('[popover]')].map(menu=>({open:menu.matches(':popover-open'),checks:[...menu.querySelectorAll('.collection-option')].map(b=>b.getAttribute('aria-checked')),focus:document.activeElement?.outerHTML}))")) + '\nSaves: ' + preferenceSaves);
}
const click = text => evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
const input = (selector, value) => evaluate(`{ const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); }`);
const save = async () => { await evaluate("document.querySelector('app-base-form button[type=submit]').click()"); await waitFor("!document.querySelector('app-base-form')"); };
async function screenshot(name) { const result = await send('Page.captureScreenshot'); fs.writeFileSync('.angular/recipe-card-collections-' + name + '.png', Buffer.from(result.data, 'base64')); }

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
      if (message.method === 'Fetch.requestPaused') { try { await mock(message.params); } catch (error) { if(error.message.includes('Invalid InterceptionId')) return; exceptions.push(error.message); try { await send('Fetch.failRequest', { requestId: message.params.requestId, errorReason:'Failed' }); } catch(cancelled) { if(!cancelled.message.includes('Invalid InterceptionId')) throw cancelled; } } }
    });
    evaluate = async expression => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; };
    await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' + host + '/*' }, { urlPattern: '*fonts.googleapis.com/*' }, { urlPattern: '*fonts.gstatic.com/*' }] });
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const user = { id: uid, aud: 'authenticated', role: 'authenticated', email: 'qa@example.invalid', user_metadata: {}, app_metadata: { provider: 'email' } };
    const token = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, aud: 'authenticated' })).toString('base64url'), 'fixture'].join('.');
    const session = { access_token: token, refresh_token: 'fixture-only', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    const entry = JSON.stringify({ version: 1, kind: 'session', value: JSON.stringify(session), expiresAt: Date.now() + 86400000 });
    const sessionScript = await send('Page.addScriptToEvaluateOnNewDocument', { source: 'if(location.origin===' + JSON.stringify(origin) + ')localStorage.setItem(' + JSON.stringify('laurel:cache:sb-' + host.split('.')[0] + '-auth-token') + ',' + JSON.stringify(entry) + ');' });

    recipe={name:'Receta',version:stamp(),status:'published',minutes:30,servings:4,mealTypes:['Plato'],tools:['Horno'],difficulty:'Media',fitness:false,sourceUrl:'',photos:[],ingredientIds:[iid],steps:['Cocinar.']};
    editor=false;
    await send('Page.navigate',{url:origin+'/recipes?q=Receta'});
    await waitFor("document.querySelectorAll('app-recipe-card').length===3 && !document.querySelector('app-recipe-card .collection-option[aria-disabled=true]')");
    const listedUrl=await evaluate('location.href');
    const markerStates=()=>evaluate("[...document.querySelectorAll('app-recipe-card .collection-trigger img')].map(img=>img.src.endsWith('/bookmark-filled.svg'))");
    assert.deepEqual(await markerStates(),[false,true,true]);
    assert.equal(await evaluate("document.querySelectorAll('app-recipe-card .cuisine-tag,app-recipe-card .tool-icon,app-recipe-card .recipe-card-servings,app-recipe-card .favorite-mark,app-recipe-card .favorite-toggle,app-recipe-card .pending-toggle').length"),0);
    assert.ok(await evaluate("[...document.querySelectorAll('app-recipe-card .difficulty-badge')].every(badge=>badge.getBoundingClientRect().height===24 && getComputedStyle(badge).fontSize==='11px')"));
    assert.equal(await evaluate("document.querySelectorAll('app-recipe-card .photo-action').length"),3);
    assert.equal(await evaluate("new Set([...document.querySelectorAll('app-recipe-card [popover]')].map(menu=>menu.id)).size"),3);
    const open=async index=>{
      await evaluate("document.querySelectorAll('app-recipe-card .collection-trigger')["+index+"].click()");
      await waitFor("document.querySelectorAll('app-recipe-card [popover]')["+index+"].matches(':popover-open')");
    };
    const checks=()=>evaluate("[...document.querySelectorAll('app-recipe-card [popover]:popover-open .collection-option')].map(button=>button.getAttribute('aria-checked'))");
    for(const [width,height,mobile,label] of [[1440,1000,false,'desktop'],[390,844,true,'mobile'],[320,700,true,'small-mobile']]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
      await evaluate("document.querySelector('app-recipe-card').scrollIntoView({block:'center'})");
      await open(0);
      assert.deepEqual(await checks(),['false','false']);
      assert.ok(await evaluate("{ const menu=document.querySelector('[popover]:popover-open').getBoundingClientRect();menu.left>=12&&menu.right<=innerWidth-12&&menu.top>=12&&menu.bottom<=innerHeight-12; }"));
      assert.equal(await evaluate("document.querySelector('[popover]:popover-open .collection-icon img').src.endsWith('/star.svg')"),true);
      assert.equal(await evaluate("document.querySelectorAll('[popover]:popover-open .collection-icon img')[1].src.endsWith('/pending.svg')"),true);
      await screenshot('menu-'+label);
      await evaluate("document.querySelector('[popover]:popover-open').hidePopover()");
      assert.equal(await evaluate('location.href'),listedUrl);
      assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));
    }
    await open(1); assert.deepEqual(await checks(),['true','false']);
    await open(2); assert.deepEqual(await checks(),['false','true']);
    assert.equal(await evaluate("document.querySelectorAll('app-recipe-card [popover]:popover-open').length"),1);
    await open(0);
    failPreference=true;
    await evaluate("document.querySelector('[popover]:popover-open .collection-option').click()");
    await waitFor("document.querySelector('[popover]:popover-open .collections-error')?.textContent.includes('prueba') && !document.querySelector('[popover]:popover-open .collection-option[aria-disabled=true]')");
    assert.deepEqual(await checks(),['false','false']);
    await evaluate("document.querySelector('[popover]:popover-open .collection-option').click()");
    await waitFor("document.querySelector('[popover]:popover-open .collection-option').getAttribute('aria-checked')==='true'");
    await evaluate("document.querySelectorAll('[popover]:popover-open .collection-option')[1].click()");
    await waitFor("document.querySelectorAll('[popover]:popover-open .collection-option')[1].getAttribute('aria-checked')==='true'");
    assert.deepEqual(await checks(),['true','true']);assert.deepEqual(await markerStates(),[true,true,true]);
    assert.equal(preferences.get(rid).rating,8); assert.equal(preferenceSaves,3);
    assert.equal(await evaluate('location.href'),listedUrl);
    await evaluate("document.querySelector('[popover]:popover-open .collection-option').focus()");
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await waitFor("document.querySelector('[popover]:popover-open .collection-option')?.getAttribute('aria-checked')==='false'");
    assert.equal(await evaluate('location.href'),listedUrl); assert.equal(preferences.get(rid).to_cook,true);
    await evaluate("document.querySelector('[popover]:popover-open').hidePopover(); document.querySelectorAll('app-recipe-card .recipe-title')[1].click()");
    await waitFor("location.pathname.endsWith('/'+"+JSON.stringify(cardIds[1])+") && !!document.querySelector('.has-recipe h1')");
    console.log('PASS compact card metadata, distinct collection menus, saved flags, failed save/retry, keyboard and card navigation');
    await send('Page.navigate',{url:origin+'/collection/favorites'});
    await waitFor("document.querySelectorAll('app-recipe-card').length===1 && !document.querySelector('app-recipe-card .collection-option[aria-disabled=true]')");
    await open(0); assert.deepEqual(await checks(),['true','false']);
    await evaluate("document.querySelectorAll('[popover]:popover-open .collection-option')[1].click()");
    await waitFor("document.querySelectorAll('[popover]:popover-open .collection-option')[1].getAttribute('aria-checked')==='true' && !document.querySelector('[popover]:popover-open .collection-option[aria-disabled=true]')");
    assert.equal(await evaluate("document.querySelectorAll('app-recipe-card').length"),1);
    await evaluate("document.querySelector('[popover]:popover-open .collection-option').click()");
    await waitFor("document.querySelectorAll('app-recipe-card').length===0 && !!document.querySelector('.empty-collection')");
    assert.equal(preferences.get(cardIds[1]).to_cook,true);assert.equal(preferences.get(cardIds[1]).rating,8);
    console.log('PASS collection menus preserve the current list when changing the other collection and remove only its own mark');
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:sessionScript.identifier});
    await evaluate('localStorage.clear()');
    await send('Page.navigate',{url:origin+'/recipes?q=Receta'});
    await waitFor("!!document.querySelector('.header-login') && document.querySelectorAll('app-recipe-card').length===3");
    assert.deepEqual(await markerStates(),[false,false,false]);
    const beforeGuest=preferenceSaves;
    await open(0);
    await evaluate("document.querySelector('[popover]:popover-open .collection-option').click()");
    await waitFor("!!document.querySelector('app-login-dialog dialog[open]')");
    assert.equal(preferenceSaves,beforeGuest);assert.equal(await evaluate("document.querySelectorAll('[popover]:popover-open').length"),0);
    assert.deepEqual(exceptions,[]);
    console.log('PASS guests see an unmarked collection button and sign in before saving');
  } finally { ws?.close(); chrome?.kill(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
