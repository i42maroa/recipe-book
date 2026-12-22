const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve('dist/recetario/browser');
const environment = fs.readFileSync('src/environments/environment.production.ts', 'utf8');
const host = new URL(environment.match(/supabaseUrl:\s*'([^']+)'/)[1]).host;
const profile = fs.mkdtempSync(path.resolve('.angular/browser-mobile-tabs-'));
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
  recipe_steps: recipe.steps.map((description, position) => ({ description, position: position + 1, ...recipe.stepDetails?.[position] })),
  recipe_cuisine_types: [], recipe_photos: recipe.photos ?? [], recipe_ingredient_alternatives: recipe.alternativeRows ?? [],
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
    toCook = body.p_changes.to_cook ?? toCook; data = null;
    if (Object.hasOwn(body.p_changes, 'rating')) {
      ratingSaves++;
      if (holdRating) await holdRating;
      if (failRating) { status = 500; data = { code: 'XX000', message: 'No se pudo guardar la valoración de prueba.' }; failRating = false; }
      else personalRating = body.p_changes.rating;
    }
  } else if (url.pathname === '/rest/v1/recipes') { data = recipe ? [row()] : []; total = data.length; }
  else if (url.pathname === '/rest/v1/recipe_preferences') data = recipe ? [{ recipe_id: rid, favorite: false, to_cook: toCook, rating: personalRating }] : [];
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
  throw Error('Timed out: ' + expression + '\n' + await evaluate('document.body.innerText'));
}
const click = text => evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
const input = (selector, value) => evaluate(`{ const input = document.querySelector(${JSON.stringify(selector)}); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); }`);
const save = async () => { await evaluate("document.querySelector('app-base-form button[type=submit]').click()"); await waitFor("!document.querySelector('app-base-form')"); };
async function screenshot(name) { const result = await send('Page.captureScreenshot'); fs.writeFileSync('.angular/recipe-mobile-tabs-' + name + '.png', Buffer.from(result.data, 'base64')); }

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
    const sourceUrl='https://www.youtube.com/watch?v=fixture-video';
    const steps=['Preparar los gambones. Pelar y reservar los cuerpos.', 'Elaborar el caldo. Cocer y colar.', 'Preparar el sofrito con las verduras.', 'Cocinar las lentejas hasta que esten tiernas.', 'Marinar los gambones.', 'Terminar el plato y servir.'];
    recipe={name:'Lentejas con gambones',version:stamp(),status:'published',pending:false,minutes:120,servings:2,mealTypes:['Plato'],tools:[],difficulty:'Media',fitness:false,sourceUrl,annotations:'',photos:[{id:'eeeeeeee-1111-4111-8111-111111111111',storage_path:rid+'/photo.webp',position:1,alt_text:'Foto de la receta'}],ingredientIds:[iid,riceId,parsleyId],ingredientRoles:{[iid]:'main',[riceId]:'secondary',[parsleyId]:'optional'},ingredientAmounts:{[iid]:{kind:'specific',unit:'pieza',value:6,baseUnit:'g',unitQuantity:20},[riceId]:{kind:'specific',unit:'g',value:200}},steps};
    recipe.alternativeRows=[{ingredient_id:iid,alternative_ingredient_id:riceId,position:1,amount_kind:'specific',amount_value:75,amount_unit:'g'}];
    recipe.stepDetails=['Preparar los gambones','Elaborar el caldo','Preparar el sofrito','Cocinar las lentejas','Marinar los gambones','Terminar el plato'].map((title,index)=>({title,minutes:index===5?15:null}));
    personalRating=7; editor=false;
    await send('Page.navigate',{url:origin+'/recipes/'+rid});
    await waitFor("!!document.querySelector('#recipe-tab-ingredients') && document.querySelectorAll('.detail-steps li').length===6");
    const visible=selector=>evaluate('{const node=document.querySelector('+JSON.stringify(selector)+');!!node?.getClientRects().length&&!node.closest("[inert]");}');
    const select=async tab=>{
      await evaluate('document.querySelector("#recipe-tab-'+tab+'").click()');
      await waitFor('document.querySelector("#recipe-tab-'+tab+'").getAttribute("aria-selected")==="true"');
      await waitFor('{const panels=document.querySelector(".recipe-tab-panels");Math.abs(panels.scrollLeft-'+['ingredients','preparation','opinions'].indexOf(tab)+'*panels.clientWidth)<1;}');
      for(const value of ['ingredients','preparation','opinions'])assert.equal(await visible('#recipe-panel-'+value),value===tab);
    };
    const checkIngredients=async()=>{
      assert.ok(await evaluate("{ const button=document.querySelector('.shopping-container'); const panel=document.querySelector('.recipe-ingredients'); const rect=button.getBoundingClientRect(); button.textContent.trim()==='Añadir ingredientes a lista de la compra'&&!button.closest('.ingredients-heading')&&button.parentElement===panel.lastElementChild&&rect.top>=document.querySelector('.ingredient-role-groups').getBoundingClientRect().bottom&&rect.height>=44&&rect.right<=innerWidth; }"));
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.detail-ingredients .ingredient-quantity')].map(quantity=>quantity.textContent.trim())"),['120 g','200 g']);
      assert.equal(await evaluate("document.querySelectorAll('.detail-ingredients li > i').length"),0);
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.ingredient-units')].map(units=>units.textContent.trim())"),['6 ud.']);
      assert.ok(await evaluate("{ const units=document.querySelector('.ingredient-units');const quantity=units.previousElementSibling;const u=units.getBoundingClientRect();const q=quantity.getBoundingClientRect();u.top>=q.bottom&&Math.abs(u.right-q.right)<1&&parseFloat(getComputedStyle(units).fontSize)<parseFloat(getComputedStyle(quantity).fontSize); }"));
      assert.ok(await evaluate("[...document.querySelectorAll('.detail-ingredients li')].every(row=>{const link=row.querySelector('a').getBoundingClientRect();const quantity=row.querySelector('.ingredient-quantity');if(!quantity)return true;const bounds=row.getBoundingClientRect();const q=quantity.getBoundingClientRect();return Math.abs(link.left-bounds.left)<1&&link.right<=q.left&&Math.abs(q.right-bounds.right)<1&&getComputedStyle(quantity).fontWeight==='500'&&getComputedStyle(quantity).color===getComputedStyle(document.querySelector('.ingredient-role-heading h3')).color&&parseFloat(getComputedStyle(quantity).fontSize)<parseFloat(getComputedStyle(row.querySelector('a')).fontSize);})"));
      assert.ok(await evaluate("{const button=document.querySelector('.alternatives-container');const bounds=button.getBoundingClientRect();const icon=button.querySelector('.alternatives-symbol').getBoundingClientRect();const label=button.querySelector('.alternatives-label').getBoundingClientRect();const chevron=button.querySelector('app-icon[name=chevron-down]').getBoundingClientRect();button.textContent.trim()==='Ver sustituciones'&&bounds.height<=44&&Math.abs(icon.top+icon.height/2-chevron.top-chevron.height/2)<1&&label.left>icon.right&&chevron.left>=label.right&&getComputedStyle(button).backgroundColor==='rgb(237, 242, 236)';}"));
    };
    for(const [width,height,label] of [[390,844,'mobile'],[320,700,'small-mobile'],[760,1000,'wide-mobile']]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      await waitFor('document.querySelector("#recipe-panel-ingredients").getAttribute("role")==="tabpanel"');
      await select('ingredients');
      await checkIngredients();
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.recipe-mobile-tabs button')].map(button=>button.textContent.trim())"),['Ingredientes','Preparaci\u00f3n','Comunidad']);
      assert.equal(await visible('.mobile-recipe-facts'),true);
      assert.ok(await evaluate("document.querySelector('.mobile-recipe-facts').textContent.includes('2 h') && document.querySelector('.mobile-recipe-facts').textContent.includes('2 personas')"));
      assert.ok(await evaluate("document.querySelector('.mobile-recipe-summary').textContent.includes('7,5/10')"));
      assert.equal(await evaluate("document.querySelectorAll('.original-recipe-link[href*=youtube]').length"),1);
      await waitFor("document.querySelector('.recipe-detail-photo')?.complete && document.querySelector('.recipe-detail-photo').naturalWidth>0");
      const recipeLocation=await evaluate('location.href');
      await evaluate("document.querySelector('.recipe-detail-photo').click()");
      await waitFor("!!document.querySelector('app-photo-lightbox [role=dialog]')");
      assert.equal(await evaluate('location.href'),recipeLocation);
      await evaluate("document.querySelector('app-photo-lightbox .lightbox-close').click()");
      await waitFor("!document.querySelector('app-photo-lightbox')");
      if(width===390){
        await evaluate("document.querySelector('.alternatives-container').focus();document.querySelector('.alternatives-container').click()");
        await waitFor("!!document.querySelector('app-recipe-alternatives-dialog dialog[open] .exchange-row')");
        await evaluate("document.querySelector('app-recipe-alternatives-dialog .exchange-row').click();document.querySelector('app-recipe-alternatives-dialog .primary').click()");
        await waitFor("!document.querySelector('app-recipe-alternatives-dialog')&&!!document.querySelector('.detail-ingredients .is-substituted')");
        assert.equal(await evaluate("document.querySelector('.detail-ingredients .is-substituted .ingredient-quantity').textContent.trim()"),'75 g');
        assert.equal(await evaluate("document.querySelectorAll('.detail-ingredients .is-substituted .ingredient-units').length"),0);
        await evaluate("document.querySelector('.alternatives-container').click()");
        await waitFor("!!document.querySelector('app-recipe-alternatives-dialog dialog[open] .exchange-row')");
        await evaluate("[...document.querySelectorAll('app-recipe-alternatives-dialog button')].find(button=>button.textContent.trim()==='Restablecer ingredientes').click();document.querySelector('app-recipe-alternatives-dialog .primary').click()");
        await waitFor("!document.querySelector('app-recipe-alternatives-dialog')&&!document.querySelector('.detail-ingredients .is-substituted')");
        await checkIngredients();
      }
      assert.equal(await visible('.recipe-photo-badges .difficulty-badge'),true);
      assert.equal(await visible('.mobile-recipe-facts .difficulty-badge'),false);
      assert.ok(await evaluate("{const badge=document.querySelector('.recipe-photo-badges .difficulty-badge');const rect=badge.getBoundingClientRect();const hero=document.querySelector('.recipe-detail-hero').getBoundingClientRect();rect.left-hero.left===16&&rect.top-hero.top===16&&rect.height===document.querySelector('.photo-actions').getBoundingClientRect().height&&getComputedStyle(badge).fontSize==='14px';}"));
      assert.ok(await evaluate("Math.abs(document.querySelector('.recipe-detail-hero').getBoundingClientRect().width/document.querySelector('.recipe-detail-hero').getBoundingClientRect().height-16/9)<0.01"));
      await evaluate('window.scrollTo(0,0)');
      await evaluate("document.querySelector('.collection-trigger').focus(); document.querySelector('.collection-trigger').click()");
      await waitFor("document.querySelector('#recipe-collections').matches(':popover-open') && document.activeElement === document.querySelector('.collection-option')");
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.collection-option')].map(button=>button.getAttribute('aria-checked'))"),['false','false']);
      assert.ok(await evaluate("{ const menu=document.querySelector('#recipe-collections').getBoundingClientRect(); menu.left>=12 && menu.right<=innerWidth-12 && menu.top>=12 && menu.bottom<=innerHeight-12; }"));
      assert.ok(await evaluate("{ const option=document.querySelector('.collection-option').getBoundingClientRect(); const hit=document.elementFromPoint(option.left+10,option.top+10); !!hit?.closest('.collection-option'); }"));
      await screenshot('collections-'+label);
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
      await waitFor("document.activeElement===document.querySelectorAll('.collection-option')[1]");
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27});
      await waitFor("!document.querySelector('#recipe-collections').matches(':popover-open')");
      assert.equal(await evaluate("document.activeElement===document.querySelector('.collection-trigger')"),true);
      await screenshot('ingredients-'+label);
      await select('preparation');
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.detail-steps p')].map(step=>step.textContent.trim())"),steps);
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.preparation-step-content h3')].map(title=>title.textContent.trim())"),recipe.stepDetails.map(step=>step.title));
      assert.equal(await evaluate("document.querySelector('.step-duration').textContent.trim()"),'15 min');
      assert.equal(await visible('.original-recipe-link'),true);
      assert.equal(await evaluate("document.querySelectorAll('.recipe-preparation input[type=checkbox],.recipe-preparation [role=progressbar]').length"),0);
      assert.equal(await evaluate("document.querySelectorAll('.mobile-preparation-source').length"),0);
      await evaluate("document.querySelector('#recipe-panel-preparation').scrollIntoView({block:'start'})"); await screenshot('preparation-'+label);
      await select('opinions');
      await waitFor("document.querySelector('.annotations-header h2')?.textContent==='Consejos de comunidad' && !!document.querySelector('.annotation-card')");
      assert.equal(await visible('.recipe-ratings'),true); assert.equal(await visible('app-recipe-community'),true);
      assert.equal(await visible('.desktop-preparation-source'),false);
      const scores=await evaluate("[...document.querySelectorAll('.recipe-ratings .rating-score strong')].map(score=>score.textContent.trim())");
      assert.deepEqual(scores,['7,5','7']);
      assert.equal(await evaluate("document.querySelectorAll('.rating-action').length"),1);
      await evaluate("document.querySelector('#recipe-panel-opinions').scrollIntoView({block:'start'})"); await screenshot('opinions-'+label);
      await waitFor("!document.querySelector('.rating-action').disabled");
      await evaluate("document.querySelector('.rating-action').click()");
      await waitFor("!!document.querySelector('app-recipe-rating-dialog dialog[open]')");
      await evaluate("document.querySelector('app-recipe-rating-dialog .cancel-rating').click()");
      await waitFor("!document.querySelector('app-recipe-rating-dialog')");
      assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));
      console.log('PASS '+label+': three mobile tabs, compact header, unchanged steps, ratings and community advice');
    }
    const swipe = async (dx, dy=0, selector='.mobile-detail-panel:not([inert])') => {
      await evaluate('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"start",behavior:"instant"})');
      const start = await evaluate('{const bounds=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();({x:innerWidth/2'+(dx<0?'+50':'-50')+',y:Math.min(innerHeight-160,Math.max(150,bounds.top+55))});}');
      await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x,y:start.y,id:1}]});
      for (let step=1;step<=6;step++) {
        await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+dx*step/6,y:start.y+dy*step/6,id:1}]});
        if (step===4 && dx < -60 && dy===0 && await evaluate("document.querySelector('#recipe-tab-ingredients').getAttribute('aria-selected')==='true'")) {
          await pause(40);
          assert.ok(await evaluate("{ const panels=document.querySelector('.recipe-tab-panels');const indicator=new DOMMatrix(getComputedStyle(document.querySelector('.recipe-tab-indicator')).transform);panels.scrollLeft>0&&panels.scrollLeft<panels.clientWidth&&indicator.m41>0; }"),'Content and underline must move before the finger is released');
        }
      }
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await pause(80);
    };
    for (const width of [320,390,760]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
      await select('ingredients');
      await swipe(-120); await waitFor("document.querySelector('#recipe-tab-preparation').getAttribute('aria-selected')==='true'");
      await swipe(-120); await waitFor("document.querySelector('#recipe-tab-opinions').getAttribute('aria-selected')==='true'");
      await swipe(-120); assert.equal(await visible('#recipe-panel-opinions'),true);
      await swipe(120); await waitFor("document.querySelector('#recipe-tab-preparation').getAttribute('aria-selected')==='true'");
      await swipe(15); assert.equal(await visible('#recipe-panel-preparation'),true);
      await swipe(20,120); assert.equal(await visible('#recipe-panel-preparation'),true);
      await swipe(120); await waitFor("document.querySelector('#recipe-tab-ingredients').getAttribute('aria-selected')==='true'");
      await swipe(120); assert.equal(await visible('#recipe-panel-ingredients'),true);
    }
    await evaluate("{ const button=document.querySelector('.shopping-container'); const touch=(x)=>new Touch({identifier:1,target:button,clientX:x,clientY:180});button.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[touch(250)]}));button.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[touch(100)]})); }");
    assert.equal(await visible('#recipe-panel-ingredients'),true);
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await select('preparation');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.recipe-tab-panels')).transitionDuration"),'0s');
    await select('ingredients');
    await send('Emulation.setEmulatedMedia',{features:[]});
    console.log('PASS real touch swipes in both directions at 320, 390 and 760px, boundaries, short/vertical gestures and button isolation');
    await select('ingredients');
    await evaluate("document.querySelector('.mobile-recipe-summary').click()");
    await waitFor("document.querySelector('#recipe-tab-opinions').getAttribute('aria-selected')==='true'");
    await select('ingredients');
    await evaluate("document.querySelector('#recipe-tab-ingredients').focus()");
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
    await waitFor("document.activeElement?.id==='recipe-tab-preparation' && document.querySelector('#recipe-tab-preparation').getAttribute('aria-selected')==='true'");
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35});
    await waitFor("document.activeElement?.id==='recipe-tab-opinions'");
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Home',code:'Home',windowsVirtualKeyCode:36});
    await waitFor("document.activeElement?.id==='recipe-tab-ingredients'");
    await evaluate("document.querySelector('.menu-toggle').click()");
    await waitFor("!!document.querySelector('.sidebar.is-expanded') && [...document.querySelectorAll('app-navbar button')].some(button=>button.textContent.includes('anotaci')&&!button.disabled)");
    await evaluate("[...document.querySelectorAll('app-navbar button')].find(button=>button.textContent.includes('anotaci')).click()");
    await waitFor("!!document.querySelector('app-recipe-community dialog[open]') && document.querySelector('#recipe-tab-opinions').getAttribute('aria-selected')==='true'");
    await evaluate("document.querySelector('app-recipe-community .close-dialog').click()");
    await waitFor("!document.querySelector('app-recipe-community dialog').open");
    console.log('PASS keyboard navigation, summary shortcut and advice dialog from the mobile navbar');
    await select('preparation');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await waitFor("!document.querySelector('#recipe-panel-ingredients').hasAttribute('role')");
    assert.equal(await visible('.recipe-mobile-tabs'),false);
    for(const selector of ['.recipe-ingredients','.recipe-preparation','.recipe-ratings','app-recipe-community'])assert.equal(await visible(selector),true);
    await checkIngredients();
    assert.equal(await visible('.recipe-photo-badges .difficulty-badge'),true); assert.equal(await visible('.mobile-recipe-facts'),false);
    assert.equal(await evaluate("document.querySelectorAll('.original-recipe-link[href*=youtube]').length"),1);
    assert.equal(await visible('.recipe-detail-photo'),true);
    await evaluate('window.scrollTo(0,0)');
    await evaluate("document.querySelector('.collection-trigger').click()");
    await waitFor("document.querySelector('#recipe-collections').matches(':popover-open')");
    assert.ok(await evaluate("{ const menu=document.querySelector('#recipe-collections').getBoundingClientRect(); const trigger=document.querySelector('.collection-trigger').getBoundingClientRect(); Math.abs(menu.right-trigger.right)<1 && menu.top===trigger.bottom+8; }"));
    await screenshot('collections-desktop');
    await evaluate("document.querySelector('.has-recipe h1').click()");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:10,y:100,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:10,y:100,button:'left',clickCount:1});
    await waitFor("!document.querySelector('#recipe-collections').matches(':popover-open')");
    await evaluate("Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.sharedRecipe=data;}}); document.querySelector('.photo-action').click()");
    await waitFor("!!window.sharedRecipe");
    assert.equal(await evaluate('window.sharedRecipe.title'),recipe.name);
    assert.ok((await evaluate('window.sharedRecipe.url')).endsWith('/recipes/'+rid));
    assert.equal(await evaluate("!!document.querySelector('app-photo-lightbox')"),false);
    await screenshot('desktop');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await waitFor("document.querySelector('#recipe-panel-preparation').getAttribute('role')==='tabpanel'");
    assert.equal(await visible('.recipe-preparation'),true); assert.equal(await visible('.recipe-ingredients'),false);
    console.log('PASS resizing preserves the selected tab and desktop keeps all sections visible');
    assert.equal(calls.filter(call=>call.endsWith('/set_recipe_preferences')||call.endsWith('/save_recipe_optimized')).length,0);
    await send('Page.navigate',{url:origin+'/recipes/'+rid+'?rate=1'});
    await waitFor("!!document.querySelector('app-recipe-rating-dialog dialog[open]') && document.querySelector('#recipe-tab-opinions').getAttribute('aria-selected')==='true'");
    await evaluate("document.querySelector('app-recipe-rating-dialog .cancel-rating').click()"); await waitFor("!document.querySelector('app-recipe-rating-dialog')");
    assert.ok(!(await evaluate('location.search')).includes('rate='));
    editor=true;
    for (const status of ['draft','testing','published']) {
      recipe.status=status; recipe.pending=status!=='published';
      await evaluate("Object.keys(localStorage).filter(key=>key.includes('recipe-detail:')).forEach(key=>localStorage.removeItem(key))");
      await send('Page.navigate',{url:origin+'/recipes/'+rid+(status==='published'?'':'?rate=1')});
      await waitFor("!!document.querySelector('#recipe-tab-ingredients')&&document.querySelectorAll('.detail-steps li').length===6");
      await waitFor('document.querySelector(".recipe-status-badge")?.textContent.trim()==='+JSON.stringify(status==='draft'?'Creada · Borrador':status==='testing'?'Por probar':'Publicada'));
      const published=status==='published';
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.recipe-mobile-tabs button')].map(button=>button.textContent.trim())"),published?['Ingredientes','Preparación','Comunidad']:['Ingredientes','Preparación']);
      assert.equal(await evaluate("!!document.querySelector('#recipe-panel-opinions')"),published);
      assert.equal(await evaluate("!!document.querySelector('.mobile-recipe-summary')"),published);
      assert.equal(await evaluate("!!document.querySelector('app-recipe-community')"),published);
      if (!published) {
        assert.equal(await evaluate("!!document.querySelector('app-recipe-rating-dialog')"),false);
        await select('preparation'); await swipe(-120);
        assert.equal(await visible('#recipe-panel-preparation'),true);
        assert.ok(await evaluate("{ const tabs=document.querySelector('.recipe-mobile-tabs');const buttons=tabs.querySelectorAll('button');Math.abs(buttons[0].getBoundingClientRect().width-buttons[1].getBoundingClientRect().width)<1&&Math.abs(document.querySelector('.recipe-tab-indicator').getBoundingClientRect().width-tabs.clientWidth/2)<1; }"));
        await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
        await waitFor("!document.querySelector('#recipe-panel-ingredients').hasAttribute('role')");
        assert.equal(await evaluate("!!document.querySelector('app-recipe-community,.recipe-ratings')"),false);
        await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      }
    }
    console.log('PASS drafts and testing recipes have two tabs, no community panel or rating shortcut, and cannot swipe into Community; published recipes restore it');
    editor=false;
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:sessionScript.identifier});
    await evaluate('localStorage.clear()');
    await send('Page.navigate',{url:origin+'/recipes/'+rid});
    await waitFor("!!document.querySelector('.header-login') && document.querySelector('#recipe-tab-ingredients')?.getAttribute('aria-selected')==='true'");
    await select('opinions'); await waitFor("!!document.querySelector('.annotation-card')");
    assert.equal(await evaluate("document.querySelectorAll('.annotation-action').length"),0);
    assert.equal(await visible('.recipe-ratings'),true);
    await evaluate("window.scrollTo(0,0); document.querySelector('.collection-trigger').click()");
    await waitFor("document.querySelector('#recipe-collections').matches(':popover-open')");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.collection-option')].map(button=>button.getAttribute('aria-checked'))"),['false','false']);
    await evaluate("document.querySelector('.collection-option').click()");
    await waitFor("!!document.querySelector('app-login-dialog dialog[open]')");
    assert.equal(await evaluate("document.querySelector('#recipe-collections').matches(':popover-open')"),false);
    assert.equal(calls.filter(call=>call.endsWith('/set_recipe_preferences')).length,0);
    await evaluate("document.querySelector('app-login-dialog .close-dialog').click()");
    await waitFor("!document.querySelector('app-login-dialog dialog[open]')");
    assert.deepEqual(exceptions,[]);
    console.log('PASS photo collections fit every viewport, keyboard/outside dismissal, sharing and guest sign-in');
    console.log('PASS direct rating links open Community, guests can read community advice and tab changes do not write data');
  } finally { ws?.close(); chrome?.kill(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
