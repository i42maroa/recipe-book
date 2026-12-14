const assert=require('node:assert/strict');
const {test}=require('node:test');
const {loadService}=require('./helpers/load-service.cjs');
const measures=loadService('src/app/utils/ingredient-measures.utils.ts',{});
const q=loadService('src/app/utils/shopping-quantities.utils.ts',{}, {},{'./ingredient-measures.utils':measures});
const id='aaaaaaaa-1111-4111-8111-111111111111';
const amount=(value,unit='g')=>({kind:'specific',unit,value});
const plain=value=>JSON.parse(JSON.stringify(value));

test('default quantities are idempotent and preserve known amounts and source data when displayed or shared',()=>{
  const original={id,name:'Tomate',category:'Verdura',occurrences:9,amounts:[amount(250)],unquantified:2};const before=structuredClone(original);
  const result=q.shoppingDefaultQuantity(original);assert.deepEqual(plain(result.amounts),[amount(250),amount(1,'pieza')]);assert.equal(result.unquantified,0);
  assert.deepEqual(plain(q.shoppingDefaultQuantity(result)),plain(result));assert.deepEqual(original,before);assert.equal(q.shoppingQuantityLabel(original),'250 g + 1 unidad');
});

test('combining manual quantities sums compatible measures and rejects overflow',()=>{
  assert.deepEqual(plain(q.combineShoppingAmounts([amount(200),amount(300),amount(2,'ml')])),[amount(500),amount(2,'ml')]);
  assert.throws(()=>q.combineShoppingAmounts([amount(Number.MAX_VALUE),amount(Number.MAX_VALUE)]),/cantidades|rango/);
});
