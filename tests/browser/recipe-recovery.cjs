const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const root=path.resolve('dist/recetario/browser'),env=fs.readFileSync('src/environments/environment.production.ts','utf8');
const setting=name=>env.match(new RegExp(name+":\\s*'([^']+)'"))[1];
const database=setting('supabaseUrl'),host=new URL(database).host;
const profile=fs.mkdtempSync(path.resolve('.angular/browser-recovery-'));
const chromePath=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(candidate=>candidate&&fs.existsSync(candidate));
if(!chromePath) throw Error('Set CHROME_PATH to a Chrome/Chromium executable before running this browser test.');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const uid='11111111-1111-4111-8111-111111111111',iid='aaaaaaaa-1111-4111-8111-111111111111';
const rid=n=>'bbbbbbbb-1111-4111-8111-'+String(n).padStart(12,'0');
const recipes=Array.from({length:45},(_,n)=>({id:rid(n+1),name:'Receta '+String(n+1).padStart(2,'0'),status:'published',pending:false,minutes:20,servings:2,meal_types:['Plato'],rating:null,rating_count:0,fitness:false,difficulty:'Fácil',tools:[],source_url:'',annotations:'',created_at:'2026-12-01T10:00:00Z',updated_at:'2026-12-01T10:00:00Z',recipe_ingredients:[{count:1}],recipe_steps:[{position:1,description:'Cocer arroz'}],recipe_cuisine_types:[],recipe_ingredient_alternatives:[],alternative_count:[{count:0}],recipe_photos:[]}));
let favorites=new Set(recipes.map(row=>row.id)),fixture=false,photoMode=false,expired=false,failCollection=false;
let signatureGeneration=0,expiredThrough=0;
const requests=[],exceptions=[],results=[];
let chrome,ws,send,evaluate,origin;
const server=http.createServer((request,response)=>{
  const requested=path.resolve(root,'.'+decodeURIComponent(new URL(request.url,'http://local').pathname));
  const file=requested.startsWith(root+path.sep)&&fs.existsSync(requested)&&fs.statSync(requested).isFile()?requested:path.join(root,'index.html');
  response.setHeader('content-type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'})[path.extname(file)]??'application/octet-stream');
  response.end(fs.readFileSync(file));
});
async function waitFor(expression,ms=12000){
  const until=Date.now()+ms;while(Date.now()<until){if(await evaluate(expression))return;await pause(60);}
  throw Error('Timed out: '+expression+'\n'+await evaluate('document.body.innerText'));
}
async function navigate(url){await send('Page.navigate',{url});await waitFor('!!document.querySelector("app-navbar")');}
async function screenshot(name){const result=await send('Page.captureScreenshot');fs.writeFileSync('.angular/browser-recovery-'+name+'.png',Buffer.from(result.data,'base64'));}
async function check(name,run){try{const details=await run();results.push({name,passed:true,...details});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.message});console.log('FAIL '+name+': '+error.message.slice(0,200));}}
async function mock(params){
  const {request,requestId}=params,url=new URL(request.url);
  if(url.host!==host){await send('Fetch.fulfillRequest',{requestId,responseCode:204});return;}
  requests.push({path:url.pathname,method:request.method,search:url.search,prefer:request.headers.Prefer??request.headers.prefer??''});
  let data=[],status=200,total=0,type='application/json';
  const body=request.postData?JSON.parse(request.postData):{};
  const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??20);
  if(request.method==='OPTIONS')status=204;
  else if(url.pathname==='/rest/v1/rpc/is_recipe_editor')data=false;
  else if(url.pathname==='/rest/v1/rpc/ensure_profile')data={id:uid,displayName:'QA',username:'qa_user',role:'member'};
  else if(url.pathname==='/rest/v1/rpc/get_collection_counts')data=[{favorites:favorites.size,pending:0}];
  else if(url.pathname==='/rest/v1/rpc/get_collection_recipes'){
    if(failCollection){status=503;data={message:'Simulated network failure'};}
    else {let rows=recipes.filter(row=>favorites.has(row.id));total=rows.length;if(body.p_sort==='name')rows.sort((a,b)=>a.name.localeCompare(b.name));data=rows.slice(offset,offset+limit);}
  }
  else if(url.pathname==='/rest/v1/rpc/set_recipe_preferences'){
    if(body.p_changes.favorite===false)favorites.delete(body.p_recipe_id);else if(body.p_changes.favorite===true)favorites.add(body.p_recipe_id);data=null;
  }
  else if(url.pathname==='/rest/v1/recipe_preferences'){
    const filter=url.searchParams.get('recipe_id')??'';
    const rows=recipes.filter(row=>!filter||filter.includes(row.id)).map(row=>({recipe_id:row.id,favorite:favorites.has(row.id),to_cook:false,rating:null}));
    total=rows.length;data=rows.slice(offset,offset+limit);
  }
  else if(url.pathname==='/rest/v1/ingredients'){data=[{id:iid,name:'Arroz',category:'Cereal',base_unit:'g',unit_quantity:null}];total=1;}
  else if(url.pathname==='/rest/v1/recipes'){
    const row={...recipes[0],recipe_ingredients:[{ingredient_id:iid,role:'main',amount_kind:'specific',amount_value:100,amount_unit:'g'}]};
    if(photoMode)row.recipe_photos=[1,2].map(n=>({id:rid(n+90),storage_path:row.id+'/'+n+'.webp',thumbnail_storage_path:null,position:n,alt_text:'Foto '+n}));
    data=url.searchParams.has('id')?[row]:recipes.slice(offset,offset+limit);total=url.searchParams.has('id')?1:45;
  }
  else if(url.pathname.startsWith('/storage/v1/object/sign/recipe-photos/')&&request.method==='GET'){
    if(expired&&Number(url.searchParams.get('token')?.replace('qa-',''))<=expiredThrough){status=403;data={message:'Token expired'};}
    else {type='image/svg+xml';data='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="green"/></svg>';}
  }
  else if(url.pathname==='/storage/v1/object/sign/recipe-photos'&&request.method==='POST'){
    signatureGeneration++;
    data=body.paths.map(p=>({path:p,signedURL:'/object/sign/recipe-photos/'+p+'?token=qa-'+signatureGeneration}));
  }
  else if(url.pathname==='/auth/v1/user')data={id:uid,aud:'authenticated',role:'authenticated',email:'qa@example.invalid',user_metadata:{},app_metadata:{provider:'email'}};
  const headers=[{name:'content-type',value:type},{name:'access-control-allow-origin',value:'*'},{name:'access-control-allow-headers',value:'*'},{name:'access-control-allow-methods',value:'GET,POST,PATCH,DELETE,OPTIONS,HEAD'},{name:'access-control-expose-headers',value:'Content-Range'},{name:'content-range',value:total?offset+'-'+Math.max(offset,offset+(Array.isArray(data)?data.length:1)-1)+'/'+total:'*/0'}];
  const content=status===204||request.method==='HEAD'?'':typeof data==='string'?data:JSON.stringify(data);
  await send('Fetch.fulfillRequest',{requestId,responseCode:status,responseHeaders:headers,body:Buffer.from(content).toString('base64')});
}
(async()=>{
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
    chrome=spawn(chromePath,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
    const until=Date.now()+12000;while(!fs.existsSync(path.join(profile,'DevToolsActivePort'))){if(Date.now()>until)throw Error('Chrome did not start');await pause(80);}
    const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
    const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ws=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);
    await new Promise(resolve=>ws.addEventListener('open',resolve,{once:true}));
    let counter=0;const pending=new Map();
    send=(method,params={})=>new Promise((resolve,reject)=>{const id=++counter;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
    ws.addEventListener('message',async event=>{
      const message=JSON.parse(event.data);
      if(message.id){const callback=pending.get(message.id);if(callback){pending.delete(message.id);message.error?callback.reject(Error(JSON.stringify(message.error))):callback.resolve(message.result);}return;}
      if(message.method==='Runtime.exceptionThrown')exceptions.push(message.params.exceptionDetails.exception?.description??message.params.exceptionDetails.text);
      if(message.method==='Fetch.requestPaused'){try{if(fixture)await mock(message.params);else await send('Fetch.continueRequest',{requestId:message.params.requestId});}catch(error){exceptions.push(error.message);}}
    });
    evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);return result.result.value;};
    await send('Runtime.enable');await send('Page.enable');await send('Network.enable');
    await send('Fetch.enable',{patterns:[{urlPattern:'*'+host+'/*'},{urlPattern:'*fonts.googleapis.com/*'},{urlPattern:'*fonts.gstatic.com/*'}]});
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    fixture=true;
    const user={id:uid,aud:'authenticated',role:'authenticated',email:'qa@example.invalid',user_metadata:{},app_metadata:{provider:'email'}};
    const token=[Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({sub:uid,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated'})).toString('base64url'),'qa'].join('.');
    const session={access_token:token,refresh_token:'qa-only',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user};
    const entry=JSON.stringify({version:1,kind:'session',value:JSON.stringify(session),expiresAt:Date.now()+86400000});
    const storageKey='laurel:cache:sb-'+host.split('.')[0]+'-auth-token';
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin==='+JSON.stringify(origin)+')localStorage.setItem('+JSON.stringify(storageKey)+','+JSON.stringify(entry)+');'});
    await check('local_collection_pagination_and_scoped_preferences',async()=>{
      await navigate(origin+'/collection/favorites');
      await waitFor('document.querySelectorAll("app-recipe-card").length===20');
      await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cargar más recetas")).click()');
      await waitFor('document.querySelectorAll("app-recipe-card").length===40');
      await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cargar más recetas")).click()');
      await waitFor('document.querySelectorAll("app-recipe-card").length===45');
      assert.ok(requests.filter(row=>row.path==='/rest/v1/recipe_preferences').every(row=>row.search.includes('recipe_id=in.')));
      return {cards:45};
    });
    await check('local_collection_error_and_retry',async()=>{
      failCollection=true;await navigate(origin+'/collection/favorites');await waitFor('!!document.querySelector("[role=alert]")');
      failCollection=false;await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="Reintentar").click()');
      await waitFor('document.querySelectorAll("app-recipe-card").length===20');return {};
    });
    await check('local_remove_visible_page_with_more_favorites',async()=>{
      favorites=new Set(recipes.slice(0,21).map(row=>row.id));await navigate(origin+'/collection/favorites');
      await waitFor('document.querySelectorAll("app-recipe-card").length===20');
      for(let n=0;n<20;n++){
        await waitFor('!!document.querySelector(".favorite-toggle:not([disabled])")');
        await evaluate('document.querySelector(".favorite-toggle:not([disabled])").click()');
        await waitFor('document.querySelectorAll("app-recipe-card").length==='+String(19-n));
      }
      const state=await evaluate('({empty:document.body.innerText.includes("Tu lista de favoritos está vacía"),more:[...document.querySelectorAll("button")].some(button=>button.textContent.includes("Cargar más recetas")),text:document.querySelector(".result-count")?.textContent})');
      await screenshot('collection-last-visible-removed');
      assert.ok(!state.empty&&state.more,'One favorite remains on the server but the UI shows an empty list and has no Load more button: '+JSON.stringify(state));
      await evaluate('[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Cargar más recetas")).click()');
      await waitFor('document.querySelectorAll("app-recipe-card").length===1');
      assert.ok(await evaluate('document.querySelector("app-recipe-card").textContent.includes("Receta 21")'));
      return state;
    });
    await check('local_detail_ingredient_subset',async()=>{
      const start=requests.length;photoMode=false;
      await navigate(origin+'/recipes/'+recipes[0].id);await waitFor('!!document.querySelector(".has-recipe h1")');
      await waitFor('document.querySelector(".recipe-ingredients")?.textContent.includes("Arroz")');
      const queries=requests.slice(start).filter(row=>row.path==='/rest/v1/ingredients');
      assert.ok(queries.length>0&&queries.every(row=>row.search.includes('id=in.')),'Detail downloads unrelated catalog');
      return {ingredientRequests:queries.length};
    });
    await check('local_photo_carousel_after_token_expiry',async()=>{
      photoMode=true;expired=false;
      await evaluate('for(let n=localStorage.length-1;n>=0;n--){const key=localStorage.key(n);if(key.includes("recipe-detail:"))localStorage.removeItem(key);}');
      await navigate(origin+'/recipes/'+recipes[0].id);
      await waitFor('!!document.querySelector(".detail-photo-nav.next")');
      await waitFor('document.querySelector(".recipe-detail-photo")?.naturalWidth>0');
      expired=true;expiredThrough=signatureGeneration;
      const previousGeneration=signatureGeneration;
      await evaluate('document.querySelector(".detail-photo-nav.next").click()');
      await waitFor('document.querySelector(".recipe-detail-photo")?.naturalWidth>0 && document.querySelector(".recipe-detail-photo")?.alt === "Foto 2"');
      const state=await evaluate('({loaded:document.querySelector(".recipe-detail-photo")?.naturalWidth>0,alt:document.querySelector(".recipe-detail-photo")?.alt})');
      await screenshot('expired-photo');
      assert.ok(state.loaded,'A newly selected carousel image stays broken after its signed URL expires: '+JSON.stringify(state));
      assert.equal(signatureGeneration,previousGeneration+1,'Exactly one signing request must recover the image');
      return state;
    });
    const report={checkedAt:new Date().toISOString(),results,exceptions,fixtureRequests:requests};
    fs.writeFileSync('.angular/browser-recovery-browser.json',JSON.stringify(report,null,2));
    console.log(JSON.stringify({checks:results.length,passed:results.filter(row=>row.passed).length,failed:results.filter(row=>!row.passed).map(row=>({name:row.name,error:row.error})),exceptions},null,2));
    assert.ok(results.every(row=>row.passed),'Browser regression checks failed');
    assert.equal(exceptions.length,0,'Unexpected JavaScript exceptions');
  }finally{ws?.close();chrome?.kill();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
