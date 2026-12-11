const assert=require('node:assert/strict');
const {test,before,beforeEach,after}=require('node:test');
const fs=require('node:fs');const path=require('node:path');
const {PGlite}=require(path.resolve('.angular/sql-validation/node_modules/@electric-sql/pglite'));
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const ingredient='aaaaaaaa-1111-4111-8111-111111111111',recipe='bbbbbbbb-1111-4111-8111-111111111111';
let db;
const execMigration=async name=>db.exec(fs.readFileSync('supabase/history/'+name+'.sql','utf8').replace('create extension if not exists pgcrypto;',''));
const quantities=async()=> (await db.query('select source,id,name,amount,factor,missing_servings from public.shopping_plan_amounts($1::date,$2::date) order by source',['2026-10-27','2026-10-29'])).rows;
before(async()=>{
  db=new PGlite();await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated;
    create function public.is_recipe_editor() returns boolean language sql stable as $$select current_setting('test.editor',true)='true'$$;
    insert into auth.users values('${owner}'),('${other}');
    create table public.meal_plans(id uuid,owner_id uuid,start_date date,end_date date,kind text,servings integer,entries jsonb,updated_at timestamptz);`);
  for(const migration of ['20261015000100_initial_schema','20261020000100_daily_meals','20261020000400_shopping_lists','20261021000100_ingredient_categories','20261026000100_freezer_inventories','20261026000200_freezer_entries','20261027000100_inventory_places','20261027000200_ingredient_measures','20261027000300_inventory_empty_amounts','20261027000600_shopping_quantities_purchase'])await execMigration(migration);
  await db.exec(`grant select,insert,update,delete on public.recipes,public.ingredients,public.recipe_ingredients to authenticated;
    create policy editor_access on public.recipes for all to authenticated using(true) with check(true);
    create policy editor_access on public.ingredients for all to authenticated using(true) with check(true);
    create policy editor_access on public.recipe_ingredients for all to authenticated using(true) with check(true);`);
});
beforeEach(async()=>{
  await db.exec(`reset role;truncate public.shopping_lists,public.scheduled_meals;truncate public.recipes cascade;truncate public.ingredients cascade;
    set test.editor='true';set request.jwt.claim.sub='${owner}';
    insert into public.ingredients(id,name,category,base_unit,unit_quantity) values('${ingredient}','Tomate','Verdura','g',150);
    insert into public.recipes(id,name,pending,servings) values('${recipe}','Arroz',false,4);
    insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind,amount_value,amount_unit) values('${recipe}','${ingredient}','specific',200,'g');set role authenticated;`);
});
after(async()=>{await db?.close();});
const meal=async(date,slot,servings,mode='scale')=>db.query('insert into public.scheduled_meals(owner_id,meal_date,slot,servings,recipes) values(auth.uid(),$1::date,$2,$3,$4::jsonb)',[date,slot,servings,JSON.stringify([{recipeId:recipe,mode}])]);

test('planning returns real quantities with scaling and complete-batch leftovers, within the owned date interval',async()=>{
  await meal('2026-10-27','lunch',2);await meal('2026-10-28','dinner',5,'leftovers');await meal('2026-10-26','lunch',2);
  const rows=await quantities();assert.deepEqual(rows.map(row=>Number(row.factor)),[0.5,2]);assert.equal(rows[0].amount.value,200);
});
test('missing recipe servings are flagged, without inventing a multiplier or losing ingredient quantities',async()=>{
  await db.query('update public.recipes set servings=null where id=$1',[recipe]);await meal('2026-10-27','lunch',6);
  const row=(await quantities())[0];assert.equal(Number(row.factor),1);assert.equal(row.missing_servings,true);
});
