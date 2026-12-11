const assert=require('node:assert/strict');
const {test}=require('node:test');
const {loadService}=require('./helpers/load-service.cjs');
const measures=loadService('src/app/utils/ingredient-measures.utils.ts',{});
const q=loadService('src/app/utils/shopping-quantities.utils.ts',{}, {},{'./ingredient-measures.utils':measures});
const id='aaaaaaaa-1111-4111-8111-111111111111';
const amount=(value,unit='g')=>({kind:'specific',unit,value});
const row=(value=200,factor=1,extra={})=>({source:'one',id,name:'Tomate',category:'Verdura',base_unit:'g',unit_quantity:150,amount:amount(value),factor,missing_servings:false,...extra});
const plain=value=>JSON.parse(JSON.stringify(value));

test('requirements sum scaled quantities instead of treating recipe appearances as units',()=>{
  const items=q.shoppingRequirements([row(200,0.5),row(300,2,{source:'two'})]);
  assert.equal(items[0].occurrences,2);assert.deepEqual(plain(items[0].amounts),[amount(700)]);assert.equal(q.shoppingQuantityLabel(items[0]),'700 g');
});
test('units retain saved equivalents and spoons become five grams only for spices',()=>{
  const unit=row(0,0.5,{amount:{...amount(2,'pieza'),baseUnit:'g',unitQuantity:100}});
  const result=q.shoppingRequirements([unit,row(0,2,{id:'spice',category:'Especia',amount:{kind:'spoon',value:1.5}})]);
  assert.deepEqual(plain(result[0].amounts),[{...amount(1,'pieza'),baseUnit:'g',unitQuantity:100}]);
  assert.deepEqual(plain(result[1].amounts),[amount(15)]);
});
test('historical unit amounts use configured equivalents and an unquantified requirement defaults to one additional unit',()=>{
  const item=q.shoppingRequirements([row(0,1,{amount:amount(2,'pieza')}),row(0,1,{amount:null}),row(0,1,{amount:{kind:'glass'},missing_servings:true})])[0];
  assert.equal(item.amounts[0].unitQuantity,150);assert.equal(item.amounts[0].value,3);assert.equal(item.unquantified,1);assert.ok(item.notes.length);
  assert.equal(q.shoppingQuantityLabel(item),'3 unidades (450 g) + 1 unidad');
});

test('missing quantities default to one unit per planned appearance without scaling the fallback',()=>{
  const items=q.shoppingRequirements([row(0,0.5,{amount:null}),row(0,3,{source:'two',amount:null})]);
  assert.deepEqual(plain(items[0].amounts),[{...amount(2,'pieza'),baseUnit:'g',unitQuantity:150}]);
  assert.equal(items[0].unquantified,0);assert.equal(q.shoppingQuantityLabel(items[0]),'2 unidades (300 g)');
});

test('missing quantities work without a unit equivalent and an incomplete specific amount also defaults to one unit',()=>{
  for(const missing of [null,amount(null)]){
    const items=q.shoppingRequirements([row(0,2,{amount:missing,unit_quantity:null})]);
    assert.deepEqual(plain(items[0].amounts),[amount(1,'pieza')]);assert.equal(q.shoppingQuantityLabel(items[0]),'1 unidad');
  }
});

test('default quantities are idempotent and preserve known amounts and source data when displayed or shared',()=>{
  const original={id,name:'Tomate',category:'Verdura',occurrences:9,amounts:[amount(250)],unquantified:2};const before=structuredClone(original);
  const result=q.shoppingDefaultQuantity(original);assert.deepEqual(plain(result.amounts),[amount(250),amount(1,'pieza')]);assert.equal(result.unquantified,0);
  assert.deepEqual(plain(q.shoppingDefaultQuantity(result)),plain(result));assert.deepEqual(original,before);assert.equal(q.shoppingQuantityLabel(original),'250 g + 1 unidad');
});

test('overflow in planned quantities is rejected',()=>{assert.throws(()=>q.shoppingRequirements([row(Number.MAX_VALUE,10)]),/cantidades|rango/);});
