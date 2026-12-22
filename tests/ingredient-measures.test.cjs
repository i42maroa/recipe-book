const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadService } = require('./helpers/load-service.cjs');
const measures = loadService('src/app/utils/ingredient-measures.utils.ts', {});
const tomato = { id: 'tomato', category: 'Verdura', baseUnit: 'g', unitQuantity: 150 };
const milk = { category: 'Liquidos', baseUnit: 'ml', unitQuantity: 1000 };
const spice = { category: 'Especia', baseUnit: 'g', unitQuantity: null };

test('ingredient configuration requires a base and a positive finite optional unit equivalence', () => {
  for (const value of [{baseUnit:'g',unitQuantity:null},{baseUnit:'ml',unitQuantity:1000}]) assert.equal(measures.validIngredientMeasures(value), true);
  for (const value of [null,{}, {baseUnit:'',unitQuantity:null},{baseUnit:'g'}, ...[0,-1,NaN,Infinity].map(unitQuantity=>({baseUnit:'g',unitQuantity}))]) assert.equal(measures.validIngredientMeasures(value), false);
  assert.equal(measures.ingredientBaseUnit({category:'Liquidos'}), 'ml');
  assert.equal(measures.ingredientBaseUnit({category:'Verdura'}), 'g');
});

test('units capture their equivalence and recipe labels use the stored value after catalogue edits', () => {
  const amount = measures.measuredAmount('pieza',2,tomato);
  assert.deepEqual(JSON.parse(JSON.stringify(amount)), {kind:'specific',unit:'pieza',value:2,baseUnit:'g',unitQuantity:150});
  assert.equal(measures.ingredientAmountLabel(amount,true,{...tomato,unitQuantity:200}), '2 unidades (300 g)');
  const changed = measures.measuredAmount('pieza',1,{...tomato,unitQuantity:200},amount);
  assert.equal(measures.ingredientAmountLabel(changed,true,tomato), '1 unidad (150 g)');
  assert.equal(measures.ingredientAmountLabel(measures.measuredAmount('pieza',2,milk),true,milk), '2 unidades (2000 ml)');
});

test('only spices accept new tablespoons and all tablespoons use five grams including fractions', () => {
  const amount = measures.measuredAmount('spoon',0.5,spice);
  assert.equal(measures.allowedIngredientAmount(amount,spice),true);
  assert.equal(measures.allowedIngredientAmount(amount,tomato),false);
  assert.equal(measures.ingredientAmountLabel(amount,true,spice),'0,5 cucharadas (2,5 g)');
  assert.equal(measures.ingredientAmountLabel({kind:'spoon'},true,spice),'1 cucharada (5 g)');
});

test('new values respect the configured measure and reject unconfigured units and historical glasses', () => {
  assert.equal(measures.allowedIngredientAmount({kind:'specific',value:50,unit:'ml'},tomato),false);
  assert.equal(measures.allowedIngredientAmount({kind:'specific',value:50,unit:'g'},tomato),true);
  assert.equal(measures.allowedIngredientAmount({kind:'specific',value:1,unit:'pieza'},spice),false);
  assert.equal(measures.allowedIngredientAmount({kind:'glass'},milk),false);
  for(const value of [null,0,-1,NaN,Infinity]) assert.equal(measures.validIngredientAmount({kind:'spoon',value}),false);
  assert.equal(measures.validIngredientAmount({kind:'specific',value:1,unit:'pieza',baseUnit:'g'}),false);
});

test('historical quantities can remain unchanged or decrease without configuring an invented equivalence', () => {
  const old = {kind:'specific',value:3,unit:'pieza'};
  const unconfigured = {...tomato,unitQuantity:null};
  assert.equal(measures.allowedIngredientAmount(old,unconfigured,old),true);
  assert.equal(measures.allowedIngredientAmount({...old,value:1},unconfigured,old),true);
  assert.equal(measures.allowedIngredientAmount({...old,value:4},unconfigured,old),false);
  assert.equal(measures.allowedIngredientAmount({kind:'glass'},milk,{kind:'glass'}),true);
});

test('measure form requires a base and a positive content only when units are enabled', async () => {
  await import('@angular/compiler');
  const forms=await import('@angular/forms');
  const helpers=loadService('src/app/utils/ingredient-measures-form.utils.ts',{}, {},{'@angular/forms':forms,'./ingredient-measures.utils':measures});
  const form=helpers.ingredientMeasuresForm();
  assert.equal(form.valid,false);
  form.controls.baseUnit.setValue('g'); assert.equal(form.valid,true);
  form.controls.unitsEnabled.setValue(true); assert.equal(form.valid,false);
  form.controls.unitQuantity.setValue(150); assert.equal(form.valid,true);
  form.controls.unitQuantity.setValue(0); assert.equal(form.valid,false);
  form.controls.unitsEnabled.setValue(false); assert.equal(form.valid,true);
  assert.equal(helpers.measuresFormValue(form).unitQuantity,null);
});

test('recipe detail separates measured totals and unit counts using the stored equivalence', () => {
  const display = (amount, ingredient) => JSON.parse(JSON.stringify(measures.recipeIngredientAmountDisplay(amount, ingredient)));
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:6,baseUnit:'g',unitQuantity:20}, {...tomato,unitQuantity:50}), {quantity:'120 g',units:'6 ud.'});
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:2}, milk), {quantity:'2000 ml',units:'2 ud.'});
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:0.5,baseUnit:'g',unitQuantity:25}), {quantity:'12,5 g',units:'0,5 ud.'});
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:1}), {quantity:'1 ud.',units:null});
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:6}, {...tomato,unitQuantity:0}), {quantity:'6 ud.',units:null});
  assert.deepEqual(display({kind:'specific',unit:'pieza',value:6,unitQuantity:Infinity}), {quantity:'6 ud.',units:null});
  assert.deepEqual(display({kind:'specific',unit:'g',value:75}, tomato), {quantity:'75 g',units:null});
  assert.deepEqual(display({kind:'specific',unit:'ml',value:250}, milk), {quantity:'250 ml',units:null});
  assert.equal(display({kind:'specific',unit:'pieza',value:0}, tomato), null);
  assert.equal(display(null,tomato),null);
});
