const assert=require('node:assert/strict');
const {test}=require('node:test');
const {loadService}=require('./helpers/load-service.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function setup(){
  const state={calls:[],src:'https://storage/photo?old',marks:0,writes:0,hold:null,error:null,destroyed:false,url:'https://storage/photo?new'};
  const element={getAttribute:()=>state.src};
  const injections={
    RecipePhotoService:{renewSignedUrl:async(path,url)=>{state.calls.push({path,url});if(state.hold)await state.hold;if(state.error)throw state.error;return state.url;}},
    ElementRef:{nativeElement:element},
    Renderer2:{setProperty:(_element,key,value)=>{assert.equal(key,'src');state.src=value;state.writes++;}},
    ChangeDetectorRef:{markForCheck:()=>state.marks++},
    DestroyRef:{get destroyed(){return state.destroyed;}},
  };
  const decorator=()=>()=>{};
  const core={Directive:()=>value=>value,Input:decorator,HostListener:decorator,inject:key=>injections[key],
    ElementRef:'ElementRef',Renderer2:'Renderer2',ChangeDetectorRef:'ChangeDetectorRef',DestroyRef:'DestroyRef'};
  const {RecipePhotoDirective}=loadService('src/app/directives/recipe-photo.directive.ts',injections,{}, {'@angular/core':core});
  const directive=new RecipePhotoDirective();
  const photo={id:'photo',storagePath:'recipe/photo.webp',url:state.src};
  directive.appRecipePhoto=photo;directive.ngOnChanges();
  return {state,photo,directive};
}

test('an image error renews its URL and updates the model and DOM only once',async()=>{
  const {state,photo,directive}=setup();
  await directive.recover();assert.equal(photo.url,state.url);assert.equal(state.src,state.url);
  assert.equal(state.marks,1);assert.equal(state.writes,1);
  await directive.recover();assert.equal(state.calls.length,1);assert.equal(state.writes,1);
});

test('thumbnails renew their own file while originals and older photos use the original path',async()=>{
  for(const thumbnail of [undefined,'recipe/photo.webp.thumb.webp']){
    const {state,photo,directive}=setup();directive.photoThumbnail=true;photo.thumbnailStoragePath=thumbnail;directive.ngOnChanges();
    await directive.recover();assert.equal(state.calls[0].path,thumbnail??photo.storagePath);
  }
});

test('denied or missing files cannot cause an automatic retry loop',async()=>{
  const {state,photo,directive}=setup();const original=photo.url;state.error=Error('Not found');
  await directive.recover();await directive.recover();
  assert.equal(state.calls.length,1);assert.equal(photo.url,original);assert.equal(state.writes,0);
});

test('an identical signed URL does not restart the failed image request',async()=>{
  const {state,photo,directive}=setup();state.url=photo.url;
  await directive.recover();await directive.recover();assert.equal(state.calls.length,1);assert.equal(state.writes,0);
});

test('changing the displayed photo discards a late renewal and permits recovery of the new photo',async()=>{
  const {state,photo,directive}=setup();const held=gate();state.hold=held.promise;
  const old=directive.recover();const next={id:'next',storagePath:'recipe/next.webp',url:'https://storage/next?old'};
  directive.appRecipePhoto=next;state.src=next.url;directive.ngOnChanges();held.resolve();await old;
  assert.equal(state.writes,0);assert.equal(photo.url,'https://storage/photo?old');
  state.hold=null;await directive.recover();assert.equal(state.calls.length,2);assert.equal(state.calls[1].path,next.storagePath);
});

test('destroyed images and stale error events cannot change another image',async()=>{
  const {state,directive}=setup();const held=gate();state.hold=held.promise;
  const request=directive.recover();state.destroyed=true;held.resolve();await request;
  assert.equal(state.writes,0);
  const fresh=setup();fresh.state.src='https://storage/another';
  await fresh.directive.recover();assert.equal(fresh.state.calls.length,0);
});
