const assert = require('node:assert/strict');
const { test, before, beforeEach, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.resolve('.angular/sql-validation/node_modules/@electric-sql/pglite'));
const owner='11111111-1111-4111-8111-111111111111';
const tomato='aaaaaaaa-1111-4111-8111-111111111111';
const milk='bbbbbbbb-1111-4111-8111-111111111111';
const spice='cccccccc-1111-4111-8111-111111111111';
const rid='dddddddd-1111-4111-8111-111111111111';
const read=name=>fs.readFileSync(`supabase/history/${name}.sql`,'utf8');
let db, migrated;
const ingredient=(id,name,category,base='g',unit=null,components=[])=>db.query('select public.save_ingredient($1::uuid,$2,$3,$4::jsonb,$5,$6::numeric) as id',[id,name,category,JSON.stringify(components),base,unit]);
const recipe=(amounts,id=rid)=>db.query('select public.save_recipe($1::uuid,$2::jsonb)',[id,JSON.stringify({name:'Receta',pending:false,ingredientIds:Object.keys(amounts),ingredientAmounts:amounts,steps:['Preparar'],cuisineTypes:['Casa']})]);

before(async()=>{
  db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create function public.is_recipe_editor() returns boolean language sql stable as $$ select current_setting('test.editor',true)='true' $$;
    insert into auth.users values('${owner}');`);
  await db.exec(read('20261015000100_initial_schema').replace('create extension if not exists pgcrypto;',''));
  await db.exec(read('20261021000100_ingredient_categories'));
  for(const migration of ['20261026000100_freezer_inventories','20261026000200_freezer_entries','20261027000100_inventory_places']) await db.exec(read(migration));
  await db.exec(`do $$ declare tab text; begin foreach tab in array array['ingredients','recipes','recipe_ingredients','ingredient_components','recipe_steps','cuisine_types','recipe_cuisine_types'] loop
    execute format('drop policy anon_all on public.%I',tab);
    execute format('create policy editor_access on public.%I for all to authenticated using (public.is_recipe_editor()) with check (public.is_recipe_editor())',tab);
    execute format('grant select,insert,update,delete on public.%I to authenticated',tab);
  end loop; end $$;
  insert into public.ingredients(id,name,category) values('${tomato}','Tomate','Verdura'),('${milk}','Leche','Liquidos'),('${spice}','Pimienta','Especia');
  insert into public.recipes(id,name,pending) values('${rid}','Anterior',false);
  insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind,amount_value,amount_unit) values
    ('${rid}','${tomato}','specific',2,'pieza'),('${rid}','${milk}','glass',null,null),('${rid}','${spice}','spoon',null,null);`);
  await db.exec(read('20261027000200_ingredient_measures'));
  await db.exec(read('20261027000300_inventory_empty_amounts'));
  migrated={ ingredients:(await db.query('select category,base_unit,unit_quantity from public.ingredients order by category')).rows,
    amounts:(await db.query('select amount_kind,amount_value,amount_unit,amount_unit_quantity from public.recipe_ingredients order by amount_kind')).rows };
});
beforeEach(async()=>{
  await db.exec(`reset role; truncate public.inventory_places cascade; truncate public.ingredients,public.recipes cascade;
    set test.editor='true'; set request.jwt.claim.sub='${owner}'; set role authenticated;`);
  await ingredient(tomato,'Tomate','Verdura','g',150);
  await ingredient(milk,'Leche','Liquidos','ml',1000);
  await ingredient(spice,'Pimienta','Especia','g');
});
after(async()=>{await db?.close();});

test('migration assigns base measures but does not invent equivalences or alter historical amounts',()=>{
  assert.deepEqual(migrated.ingredients,[{category:'Especia',base_unit:'g',unit_quantity:null},{category:'Liquidos',base_unit:'ml',unit_quantity:null},{category:'Verdura',base_unit:'g',unit_quantity:null}]);
  assert.deepEqual(migrated.amounts.map(row=>[row.amount_kind,row.amount_value,row.amount_unit,row.amount_unit_quantity]),[['glass',null,null,null],['specific','2','pieza',null],['spoon',null,null,null]]);
});

test('ingredient saves validate required base, positive equivalents and grams for spices',async()=>{
  for(const [base,unit,category] of [[null,null,'Verdura'],['pieza',null,'Verdura'],['g',0,'Verdura'],['g',-5,'Verdura'],['g','NaN','Verdura'],['ml',null,'Especia']]) {
    await assert.rejects(ingredient(tomato,'Tomate',category,base,unit),e=>e.code==='22023');
  }
  assert.equal((await db.query('select unit_quantity from public.ingredients where id=$1',[tomato])).rows[0].unit_quantity,'150');
});

test('recipes capture unit equivalents, persist fractional tablespoons and reject incompatible new measurements',async()=>{
  await recipe({[tomato]:{kind:'specific',value:2,unit:'pieza'},[spice]:{kind:'spoon',value:0.5}});
  const rows=(await db.query('select ingredient_id,amount_value,amount_base_unit,amount_unit_quantity from public.recipe_ingredients order by ingredient_id')).rows;
  assert.deepEqual(rows,[{ingredient_id:tomato,amount_value:'2',amount_base_unit:'g',amount_unit_quantity:'150'},{ingredient_id:spice,amount_value:'0.5',amount_base_unit:null,amount_unit_quantity:null}]);
  for(const amounts of [{[tomato]:{kind:'specific',value:2,unit:'ml'}},{[tomato]:{kind:'spoon'}},{[milk]:{kind:'glass'}},{[spice]:{kind:'specific',value:1,unit:'pieza'}}]) await assert.rejects(recipe(amounts),e=>e.code==='22023');
  assert.equal((await db.query('select count(*)::int as n from public.recipe_ingredients')).rows[0].n,2);
});

test('stored recipe conversions survive catalogue edits and prevent forged equivalents',async()=>{
  await recipe({[tomato]:{kind:'specific',value:1,unit:'pieza'}});
  await ingredient(tomato,'Tomate nuevo','Verdura','g',200);
  await recipe({[tomato]:{kind:'specific',value:2,unit:'pieza',baseUnit:'g',unitQuantity:150}});
  assert.equal((await db.query('select amount_unit_quantity from public.recipe_ingredients')).rows[0].amount_unit_quantity,'150');
  await assert.rejects(recipe({[tomato]:{kind:'specific',value:3,unit:'pieza',baseUnit:'ml',unitQuantity:99}}),e=>e.code==='22023');
});

test('elaboration components use the same configuration and preserve their conversion snapshots',async()=>{
  const id='99999999-1111-4111-8111-111111111111';
  await ingredient(id,'Salsa','Elaboracion','g',null,[{ingredient_id:tomato,kind:'specific',value:2,unit:'pieza'},{ingredient_id:spice,kind:'spoon',value:0.5}]);
  assert.equal((await db.query('select amount_unit_quantity from public.ingredient_components where component_ingredient_id=$1',[tomato])).rows[0].amount_unit_quantity,'150');
  await assert.rejects(ingredient(id,'Salsa','Elaboracion','g',null,[{ingredient_id:tomato,kind:'spoon',value:1}]),e=>e.code==='22023');
  assert.equal((await db.query('select count(*)::int as n from public.ingredient_components')).rows[0].n,2);
});

test('only authenticated editors can call the new saves and the old ingredient signature is retired',async()=>{
  await db.exec("set test.editor='false'");
  await assert.rejects(ingredient(tomato,'Tomate','Verdura','g',150),e=>e.code==='42501');
  await assert.rejects(recipe({[tomato]:{kind:'specific',value:1,unit:'g'}}),e=>e.code==='42501');
  await db.exec("set test.editor='true'");
  await assert.rejects(db.query("select public.save_ingredient(null,'Viejo','Otro','[]'::jsonb)"),e=>e.code==='42501');
  await db.exec('set role anon');
  await assert.rejects(ingredient(tomato,'Tomate','Verdura','g',150),e=>e.code==='42501');
  await assert.rejects(recipe({[tomato]:{kind:'specific',value:1,unit:'g'}}),e=>e.code==='42501');
});
