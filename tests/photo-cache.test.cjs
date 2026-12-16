const assert=require('node:assert/strict');
const {test}=require('node:test');
const {loadService}=require('./helpers/load-service.cjs');

function setup(){
  const state={now:Date.now(),owner:'ana',editor:false,calls:[],hold:null,error:null};
  class Clock extends Date {static now(){return state.now;}}
  const {RecipePhotoService}=loadService('src/app/services/recipe-photo.service.ts',{
    AuthService:{user:()=>state.owner?{id:state.owner}:null,canEdit:()=>state.editor},NotificationService:{},
  },{Date:Clock});
  const service=new RecipePhotoService({requireClient:()=>({storage:{from:()=>({
    createSignedUrls:async(paths,seconds)=>{
      state.calls.push({paths:[...paths],seconds}); if(state.hold)await state.hold;
      return state.error?{error:state.error}:{data:paths.map(path=>({path,signedUrl:'signed:'+state.owner+':'+path+(state.uniqueUrls?':'+state.calls.length:'')})),error:null};
    }
  })}})});
  return {state,service};
}

test('signed photo URLs deduplicate paths and simultaneous calls, then renew before a five-minute list can outlive them',async()=>{
  const {state,service}=setup(); let release; state.hold=new Promise(resolve=>{release=resolve;});
  const first=service.signedUrls(['photo','photo','thumbnail']),second=service.signedUrls(['thumbnail','photo']);
  release(); await Promise.all([first,second]); assert.equal(state.calls.length,1); assert.equal(state.calls[0].seconds,900);
  state.hold=null;
  await service.signedUrls(['photo']); assert.equal(state.calls.length,1);
  state.now+=539_999; await service.signedUrls(['photo']); assert.equal(state.calls.length,1);
  state.now++; await service.signedUrls(['photo']); assert.equal(state.calls.length,2);
});

test('photo URL caches are isolated by account and permission changes and failed signing remains retryable',async()=>{
  const {state,service}=setup();
  await service.signedUrls(['photo']); state.editor=true; await service.signedUrls(['photo']);
  assert.equal(state.calls.length,2);
  state.owner='luis'; assert.equal((await service.signedUrls(['photo'])).get('photo'),'signed:luis:photo');
  state.error=Error('Offline'); await assert.rejects(service.signedUrls(['missing']),/Offline/);
  state.error=null; assert.equal((await service.signedUrls(['missing'])).get('missing'),'signed:luis:missing');
});

test('a late photo authorization cannot return a previous account token',async()=>{
  const {state,service}=setup(); let release; state.hold=new Promise(resolve=>{release=resolve;});
  const request=service.signedUrls(['private']); state.owner=null; release();
  await assert.rejects(request,/sesión/);
});

test('rejected URLs bypass even a fresh cache, share their renewal and reuse a token already renewed by another image',async()=>{
  const {state,service}=setup();state.uniqueUrls=true;
  const rejected=(await service.signedUrls(['photo'])).get('photo');
  let release;state.hold=new Promise(resolve=>{release=resolve;});
  const first=service.renewSignedUrl('photo',rejected),second=service.renewSignedUrl('photo',rejected);
  release();const [a,b]=await Promise.all([first,second]);state.hold=null;
  assert.notEqual(a,rejected);assert.equal(a,b);assert.equal(state.calls.length,2);
  assert.equal(await service.renewSignedUrl('photo',rejected),a);assert.equal(state.calls.length,2);
});

test('a failed renewal does not restore the rejected cache entry or leak it across accounts',async()=>{
  const {state,service}=setup();
  const rejected=(await service.signedUrls(['photo'])).get('photo');
  state.error=Error('Offline');await assert.rejects(service.renewSignedUrl('photo',rejected),/Offline/);
  state.error=null;state.owner='luis';
  assert.equal(await service.renewSignedUrl('photo',rejected),'signed:luis:photo');
});
