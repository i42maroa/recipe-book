const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService, memoryStorage } = require('./helpers/load-service.cjs');
const uuid = loadService('src/app/utils/uuid.utils.ts', {});
const display = loadService('src/app/utils/recipe-display.utils.ts', {});
const model = loadService('src/app/models/recipe.model.ts', {});
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const quantities = loadService('src/app/utils/shopping-quantities.utils.ts', {}, {}, { './ingredient-measures.utils': measures });
const utils = loadService('src/app/utils/shopping-list.utils.ts', {}, {}, {
  './uuid.utils': uuid, './recipe-display.utils': display, '../models/recipe.model': model,
  './ingredient-measures.utils': measures, './shopping-quantities.utils': quantities,
});
const tomato = { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Tomate', category: 'Verdura', occurrences: 3 };
const rice = { id: 'bbbbbbbb-1111-4111-8111-111111111111', name: 'Arroz', category: 'Cereal', occurrences: 1 };
const plain = value => JSON.parse(JSON.stringify(value));

function setup() {
  const state = { owner: 'owner-a', editor: true, calls: [], saved: null, saveError: null, readError: null };
  const storage = memoryStorage();
  const nativeGet = storage.getItem, nativeSet = storage.setItem;
  storage.getItem = key => { if (state.readError) throw state.readError; return nativeGet(key); };
  storage.setItem = (key, value) => { if (state.saveError) throw state.saveError; nativeSet(key, value); try { state.saved = { items: JSON.parse(value) }; } catch { state.saved = null; } };
  const listeners=new Set();
  const view={localStorage:storage,addEventListener:(name,run)=>{if(name==='storage')listeners.add(run);},removeEventListener:(name,run)=>listeners.delete(run)};
  const { ShoppingListService } = loadService('src/app/services/shopping-list.service.ts', {
    DOCUMENT: { defaultView: view }, AuthService: { user: () => state.owner ? { id: state.owner } : null },
    DestroyRef: { onDestroy() {} },
  }, {}, { '../utils/shopping-list.utils': utils, '../utils/shopping-quantities.utils': quantities,
    '../../environments/environment': { environment: { supabaseUrl: 'https://test-db' } } });
  return { storage, state, view, service: new ShoppingListService(), createTab:()=>new ShoppingListService(),
    dispatchStorage:event=>listeners.forEach(run=>run(event)) };
}

test('clean tabs receive shopping changes and stale drafts cannot overwrite another tab',async()=>{
  const {service,createTab,storage,dispatchStorage}=setup(), second=createTab();
  await service.load(); await second.load();
  service.add([tomato]);
  const key=storage.key(0);
  dispatchStorage({key,storageArea:storage});
  assert.equal(second.items()[0].id,tomato.id);
  const stale=createTab(); await stale.load();
  service.add([rice]);
  stale.remove(tomato.id);
  assert.equal(stale.conflict(),true); assert.equal(stale.dirty(),true);
  assert.match(stale.saveError(),/otra pestaña/);
  assert.deepEqual(JSON.parse(storage.getItem(key)).map(item=>item.id),[tomato.id,rice.id]);
  assert.equal(await stale.save(),false);
  await stale.load(true); assert.equal(stale.conflict(),false); assert.equal(stale.items().length,2);
});

test('a queued Web Lock save cannot write into an account selected while waiting',async()=>{
  const {service,state,view,storage}=setup(); await service.load();
  let release;
  view.navigator={locks:{request:(_key,write)=>new Promise(resolve=>{release=()=>resolve(write());})}};
  service.add([tomato]); assert.equal(service.saving(),true);
  state.owner='owner-b'; await service.load(); release(); await Promise.resolve();
  assert.equal(storage.length,0); assert.equal(service.items().length,0);
});

test('liquids and nuts validate, display readable labels and persist in shopping lists', async () => {
  const items = [{ ...tomato, name: 'Agua', category: 'Liquidos' }, { ...rice, name: 'Almendras', category: 'FrutosSecos' }];
  assert.equal(utils.validShoppingItems(items), true);
  assert.deepEqual(plain(utils.shoppingGroups(items)).map(group => group.label), ['Frutos secos','Líquidos']);
  const { service, state } = setup(); await service.load(); service.replace(items);
  assert.equal(service.dirty(), false); assert.deepEqual(plain(state.saved.items), items);
});

test('list validation rejects invalid types, duplicate IDs and invalid counts', () => {
  assert.equal(utils.validShoppingItems([]), true);
  assert.equal(utils.validShoppingItems([tomato, rice]), true);
  for (const value of [null, {}, [null], [{ ...tomato, id: 'bad' }], [{ ...tomato, name: ' ' }], [{ ...tomato, category: 'bad' }],
    [{ ...tomato, occurrences: 0 }], [{ ...tomato, occurrences: 1.5 }], [{ ...tomato, occurrences: '3' }],
    [{ ...tomato, occurrences: 2147483648 }], [tomato, { ...tomato, id: tomato.id.toUpperCase() }]]) assert.equal(utils.validShoppingItems(value), false);
});

test('dirty comparison ignores ordering but includes counts and names; sharing groups readable text', () => {
  assert.equal(utils.shoppingFingerprint([tomato, rice]), utils.shoppingFingerprint([rice, tomato]));
  assert.notEqual(utils.shoppingFingerprint([tomato]), utils.shoppingFingerprint([{ ...tomato, occurrences: 2 }]));
  assert.notEqual(utils.shoppingFingerprint([tomato]), utils.shoppingFingerprint([{ ...tomato, name: 'Nuevo' }]));
  const text = utils.shoppingShareText([tomato, rice]);
  assert.match(text, /Lista de la compra · Laurel/); assert.match(text, /Tomate · 1 unidad/); assert.match(text, /• Arroz · 1 unidad/);
  assert.doesNotMatch(text, /×1\b/);
});

test('editing real quantities preserves other ingredients and persists measures instead of appearance counters', async () => {
  const { service, state } = setup(); await service.load(); service.replace([tomato, rice]); await service.save();
  service.setAmounts(rice.id, [{ kind: 'specific', value: 350, unit: 'g' }]);
  assert.deepEqual(plain(service.items()), [tomato, { ...rice, amounts: [{ kind: 'specific', value: 350, unit: 'g' }], unquantified: 0 }]);
  assert.equal(service.dirty(), false); assert.equal(state.saved.items[1].occurrences, 1);
  assert.equal(state.saved.items[1].amounts[0].value, 350);
  assert.equal(service.dirty(), false);
});

test('unit buttons increment real units and persist their equivalents without changing other measures or ingredients',async()=>{
  const {service,state}=setup();await service.load();
  const unit={kind:'specific',unit:'pieza',value:1,baseUnit:'g',unitQuantity:150};
  const measured={...tomato,amounts:[{kind:'specific',unit:'g',value:250},unit],unquantified:1,notes:['Aviso']};
  service.replace([measured,rice]);await service.save();
  service.incrementUnit(tomato.id,1);service.incrementUnit(tomato.id,1);
  const expected={...measured,amounts:[measured.amounts[0],{...unit,value:3},{kind:'specific',unit:'pieza',value:1}],unquantified:0};
  assert.deepEqual(plain(service.items()),[expected,rice]);assert.equal(measured.amounts[1].value,1);assert.equal(service.dirty(),false);
  assert.equal(state.saved.items[0].amounts[1].value,3);await service.load(true);
  assert.equal(service.items()[0].amounts[1].value,3);assert.equal(service.items()[0].amounts[1].unitQuantity,150);
});

test('a missing quantity starts at one unit and its first increment saves two without treating the legacy count as units',async()=>{
  const {service}=setup();await service.load();service.replace([{...tomato,occurrences:9}]);
  assert.equal(quantities.shoppingQuantityLabel(service.items()[0]),'1 unidad');service.incrementUnit(tomato.id,0);
  assert.deepEqual(plain(service.items()[0].amounts),[{kind:'specific',unit:'pieza',value:2}]);assert.equal(service.items()[0].unquantified,0);assert.equal(service.items()[0].occurrences,9);
  await service.save();await service.load(true);assert.equal(service.items()[0].amounts[0].value,2);
});

test('unit increments reject unrelated measures and overflow, and respect load, save and owner locks',async()=>{
  const {service,state}=setup();service.incrementUnit(tomato.id,0);await service.load();
  const unit={kind:'specific',unit:'pieza',value:0.5};service.replace([{...tomato,amounts:[unit],unquantified:0},{...rice,amounts:[{kind:'specific',unit:'g',value:1}],unquantified:0}]);
  service.incrementUnit(tomato.id,0);assert.equal(service.items()[0].amounts[0].value,1.5);
  const before=plain(service.items());service.incrementUnit(rice.id,0);service.incrementUnit(tomato.id,1);service.incrementUnit('missing',0);assert.deepEqual(plain(service.items()),before);
  for(const flag of [service.loading,service.saving]){flag.set(true);service.incrementUnit(tomato.id,0);flag.set(false);assert.deepEqual(plain(service.items()),before);}
  service.replace([{...tomato,amounts:[{...unit,value:Number.MAX_VALUE}],unquantified:0}]);assert.throws(()=>service.incrementUnit(tomato.id,0),/rango/);assert.equal(service.items()[0].amounts[0].value,Number.MAX_VALUE);
  state.owner='owner-b';service.incrementUnit(tomato.id,0);assert.equal(service.items().length,0);
});

test('unit decrements persist the real quantity and preserve equivalents, notes and unrelated ingredients', async () => {
  const { service, state } = setup(); await service.load();
  const unit = { kind: 'specific', unit: 'pieza', value: 3, baseUnit: 'g', unitQuantity: 150 };
  const measured = { ...tomato, amounts: [{ kind: 'specific', unit: 'g', value: 250 }, unit], unquantified: 0, notes: ['Maduro'] };
  service.replace([measured, rice]); service.decrementUnit(tomato.id, 1);
  assert.equal(service.items()[0].amounts[1].value, 2);
  service.decrementUnit(tomato.id, 1);
  assert.deepEqual(plain(service.items()), [{ ...measured, amounts: [measured.amounts[0], { ...unit, value: 1 }] }, rice]);
  assert.equal(unit.value, 3); assert.equal(service.dirty(), false);
  assert.equal(state.saved.items[0].amounts[1].unitQuantity, 150);
  await service.load(true); assert.equal(service.items()[0].amounts[1].value, 1);
  service.decrementUnit(tomato.id, 1);
  assert.deepEqual(plain(service.items()), [{ ...measured, amounts: [measured.amounts[0]] }, rice]);
});

test('unit decrements cannot create zero or negative quantities and respect measure, owner and operation locks', async () => {
  const { service, state } = setup(); service.decrementUnit(tomato.id, 0); await service.load();
  service.add([tomato]); service.decrementUnit(tomato.id, 0); assert.deepEqual(plain(service.items()), []);
  service.replace([{ ...tomato, amounts: [{ kind: 'specific', unit: 'pieza', value: 1.5 }], unquantified: 0 },
    { ...rice, amounts: [{ kind: 'specific', unit: 'g', value: 250 }], unquantified: 0 }]);
  service.decrementUnit(tomato.id, 0); assert.equal(service.items()[0].amounts[0].value, 0.5);
  service.decrementUnit(tomato.id, 0); service.decrementUnit(rice.id, 0); service.decrementUnit(tomato.id, 1); service.decrementUnit('missing', 0);
  assert.deepEqual(plain(service.items()), [{ ...rice, amounts: [{ kind: 'specific', unit: 'g', value: 250 }], unquantified: 0 }]);
  service.add([tomato]);
  service.setAmounts(tomato.id, [{ kind: 'specific', unit: 'pieza', value: 3 }]);
  for (const flag of [service.loading, service.saving]) {
    flag.set(true); service.decrementUnit(tomato.id, 0); flag.set(false); assert.equal(service.items().find(item => item.id === tomato.id).amounts[0].value, 3);
  }
  service.setAmounts(tomato.id, [{ kind: 'specific', unit: 'pieza', value: Number.MAX_VALUE }]);
  assert.throws(() => service.decrementUnit(tomato.id, 0), /rango/);
  state.owner = 'owner-b'; service.decrementUnit(tomato.id, 0); assert.deepEqual(plain(service.items()), []);
});

test('all supported shopping measures delete the final product at zero and persist the removal', async () => {
  const { service, state } = setup(); await service.load();
  for (const amount of [{ kind: 'specific', unit: 'pieza', value: 1 }, { kind: 'specific', unit: 'g', value: 1 },
    { kind: 'specific', unit: 'ml', value: 0.5 }, { kind: 'spoon' }, { kind: 'glass' }]) {
    service.replace([{ ...tomato, amounts: [amount], unquantified: 0 }]);
    service.decrementAmount(tomato.id, 0);
    assert.deepEqual(plain(service.items()), []); assert.deepEqual(state.saved.items, []);
    await service.load(true); assert.deepEqual(plain(service.items()), []);
  }
});

test('failed decrement saves preserve the reduced draft and can be retried without subtracting twice', async () => {
  const { service, state } = setup(); await service.load();
  service.replace([{ ...tomato, amounts: [{ kind: 'specific', unit: 'pieza', value: 3 }], unquantified: 0 }]);
  state.saveError = Error('QuotaExceeded'); service.decrementUnit(tomato.id, 0);
  assert.equal(service.items()[0].amounts[0].value, 2); assert.equal(service.dirty(), true); assert.ok(service.saveError());
  state.saveError = null; assert.equal(await service.save(), true);
  await service.load(true); assert.equal(service.items()[0].amounts[0].value, 2);
});

test('members automatically persist additions, quantities, removals and clearing locally without network traffic', async () => {
 const { service, state } = setup(); state.editor = false; await service.load();
 service.add([tomato, rice]); assert.equal(service.dirty(), false);
 assert.deepEqual(plain(state.saved.items).map(row => row.id), [tomato.id, rice.id]);
 service.setAmounts(tomato.id, [{kind:'specific',unit:'g',value:250}]);
 await service.load(true); assert.equal(service.items()[0].amounts[0].value,250);
 service.remove(rice.id); await service.load(true); assert.equal(service.items().length,1);
 service.clear(); await service.load(true); assert.deepEqual(plain(service.items()),[]);
 assert.deepEqual(state.calls,[]);
});

test('local lists are isolated by account and survive signing out and returning', async () => {
 const { service, state, storage } = setup(); await service.load(); service.add([tomato]);
 state.owner='owner-b'; await service.load(); assert.deepEqual(plain(service.items()),[]); service.add([rice]);
 state.owner=null; await assert.rejects(service.load(),/sesión/); assert.deepEqual(plain(service.items()),[]);
 state.owner='owner-a'; await service.load(); assert.equal(service.items()[0].id,tomato.id);
 assert.equal(storage.length,2); assert.equal(storage.key(0),'laurel:shopping:v1:https://test-db:owner-a');
});

test('quota failures preserve an editable draft and retry writes only to local storage', async () => {
 const { service,state }=setup(); await service.load(); state.saveError=Error('QuotaExceeded'); service.add([tomato]);
 assert.equal(service.dirty(),true); assert.match(service.saveError(),/navegador/); assert.equal(state.saved,null);
 state.saveError=null; assert.equal(await service.save(),true); assert.equal(service.dirty(),false);
 await service.load(true); assert.equal(service.items()[0].id,tomato.id); assert.deepEqual(state.calls,[]);
});

test('blocked or corrupted local storage cannot silently replace an unknown list', async () => {
 const {service,state,storage}=setup(); state.readError=Error('Denied'); await service.load();
 assert.equal(service.ready(),false); service.add([tomato]); assert.deepEqual(plain(service.items()),[]);
 state.readError=null; storage.setItem('laurel:shopping:v1:https://test-db:owner-a','invalid json'); await service.load();
 assert.equal(service.ready(),false); assert.match(service.error(),/leer/);
 storage.setItem('laurel:shopping:v1:https://test-db:owner-a','[]'); await service.load(); assert.equal(service.ready(),true);
});

test('recipe additions merge compatible quantities, keep distinct measures and notes, and survive reloading', async () => {
  const { service, state } = setup(); await service.load();
  const g = value => ({ kind: 'specific', unit: 'g', value });
  const initial = [{ ...tomato, amounts: [g(100)], unquantified: 0, notes: ['Maduro'] }];
  service.replace(initial);
  const rows = [{ ingredient: tomato, amount: g(200) }, { ingredient: tomato, amount: { kind: 'specific', unit: 'ml', value: 50 } }, { ingredient: rice, amount: null }];
  const original = JSON.stringify({ initial, rows });
  assert.equal(await service.addRecipeIngredients(rows), true);
  assert.deepEqual(plain(service.items()[0]), { ...initial[0], occurrences: 5, amounts: [g(300), { kind: 'specific', unit: 'ml', value: 50 }] });
  assert.deepEqual(plain(service.items()[1].amounts), [{ kind: 'specific', unit: 'pieza', value: 1 }]);
  assert.equal(JSON.stringify({ initial, rows }), original);
  assert.equal(service.dirty(), false); assert.deepEqual(plain(state.saved.items), plain(service.items()));
  await service.load(true); assert.equal(service.items()[0].amounts[0].value, 300);
  await service.addRecipeIngredients(rows); assert.equal(service.items().length, 2);
  assert.equal(service.items()[0].amounts[0].value, 500); assert.equal(service.items()[1].amounts[0].value, 2);
});

test('recipe additions preserve the displayed default unit, unit equivalents, spoon quantities and historical glasses', async () => {
  const { service } = setup(); await service.load(); service.add([tomato]);
  await service.addRecipeIngredients([{ ingredient: tomato, amount: { kind: 'specific', unit: 'pieza', value: 2 } }]);
  assert.equal(service.items()[0].amounts[0].value, 3);
  await service.addRecipeIngredients([{ ingredient: rice, amount: { kind: 'spoon', value: 2 } }, { ingredient: rice, amount: { kind: 'glass' } }]);
  assert.deepEqual(plain(service.items()[1].amounts), [{ kind: 'specific', unit: 'g', value: 10 }, { kind: 'glass' }]);
  service.clear();
  await service.addRecipeIngredients([{ ingredient: { ...tomato, baseUnit: 'g', unitQuantity: 150 }, amount: null }]);
  assert.deepEqual(plain(service.items()[0].amounts), [{ kind: 'specific', unit: 'pieza', value: 1, baseUnit: 'g', unitQuantity: 150 }]);
});

test('recipe additions fail atomically on invalid quantities and preserve drafts for retry without adding twice', async () => {
  const { service, state } = setup(); await service.load(); service.add([tomato]);
  const before = plain(service.items());
  assert.throws(() => service.addRecipeIngredients([{ ingredient: rice, amount: { kind: 'specific', unit: 'g', value: -1 } }]), /cantidades/);
  assert.deepEqual(plain(service.items()), before);
  state.saveError = Error('QuotaExceeded');
  assert.equal(await service.addRecipeIngredients([{ ingredient: rice, amount: { kind: 'specific', unit: 'g', value: 250 } }]), false);
  assert.equal(service.dirty(), true); assert.equal(service.items().length, 2);
  assert.throws(() => service.addRecipeIngredients([{ ingredient: rice, amount: null }]), /sin guardar/);
  state.saveError = null; assert.equal(await service.save(), true);
  await service.load(true); assert.equal(service.items().length, 2); assert.equal(service.items()[1].amounts[0].value, 250);
  state.owner = 'owner-b'; assert.throws(() => service.addRecipeIngredients([{ ingredient: rice, amount: null }]), /cargar/);
  assert.equal(service.items().length, 0); await service.load(); assert.equal(service.items().length, 0);
});
