const assert=require('node:assert/strict');
const {test,before}=require('node:test');
const {BehaviorSubject}=require('rxjs');
const {loadService}=require('./helpers/load-service.cjs');
const search=loadService('src/app/utils/search.utils.ts',{});
const filters=loadService('src/app/utils/recipe-filters.utils.ts',{}, {},{'./search.utils':search});
const plain=value=>JSON.parse(JSON.stringify(value));
const settle=()=>new Promise(setImmediate);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const card={id:'aaaaaaaa-1111-4111-8111-111111111111',name:'Arroz',pending:false};
let angular,forms;
before(async()=>{await import('@angular/compiler');angular=await import('@angular/core');forms=await import('@angular/forms');});
function setup(){
  const state={calls:[],outputs:[],fail:false,hold:null,rows:[card],cache:new Map()};
  const recipeState={pickerFilters:{search:'',pending:'all',sort:'recent',mealType:'',difficulty:''},
    pickerPage:query=>state.cache.get(JSON.stringify(query)),rememberPicker:(query,page)=>state.cache.set(JSON.stringify(query),plain(page))};
  const destroy={destroyed:false,onDestroy:fn=>{state.destroy=()=>{destroy.destroyed=true;fn();};}};
  const recipes={changes$:new BehaviorSubject(0),getBatch:async(query,offset,limit,signal)=>{
    state.calls.push({query:plain(query),offset,signal});const rows=structuredClone(state.rows),fail=state.fail,hold=state.hold;
    if(hold)await hold;if(fail)throw Error('Offline');return {items:rows,offset,total:rows.length};
  }};
  const injections={RecipeService:recipes,PlannerStateService:recipeState,DestroyRef:destroy,DOCUMENT:{activeElement:null}};
  const input=value=>{const read=()=>value;read.set=next=>{value=next;};return read;};input.required=()=>input('');
  const core={...angular,Component:()=>value=>value,input,output:()=>({emit:value=>state.outputs.push(value)}),
    viewChild:()=>()=>undefined,afterNextRender(){},inject:token=>injections[token],DestroyRef:'DestroyRef'};
  const modules={'@angular/core':core,'@angular/common':{DOCUMENT:'DOCUMENT'},'@angular/forms':forms,
    '@angular/core/rxjs-interop':{takeUntilDestroyed:()=>source=>source},'../../utils/search.utils':search,'../../utils/recipe-filters.utils':filters};
  const component=new (loadService('src/app/components/recipe-picker/recipe-picker.component.ts',injections,{},modules).RecipePickerComponent)();
  return {component,state,recipeState};
}

test('the catalogue loads immediately and selection emits only once while preventing duplicates', async()=>{
  const {component,state}=setup();await settle();assert.equal(state.calls.length,1);
  component.excludedRecipeIds.set([card.id.toUpperCase()]);component.select(card);assert.equal(state.outputs.length,0);
  component.excludedRecipeIds.set([]);component.select(card);component.select(card);assert.deepEqual(state.outputs,[card]);
});
test('catalogue filters survive searches and incomplete searches clear stale results',async()=>{
  const {component}=setup();await settle();component.search.setValue('Arroz');component.status.setValue('pending');await wait(350);
  assert.equal(component.search.value,'Arroz');assert.equal(component.status.value,'pending');
  component.search.setValue('A');assert.equal(component.results().length,0);assert.equal(component.loading(),false);
});
