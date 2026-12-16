const fs=require('node:fs');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {pg_trgm}=require('@electric-sql/pglite/contrib/pg_trgm');
const {createPlatform}=require('../tests/helpers/database-schema.cjs');
const db=new PGlite({extensions:{pg_trgm}});
(async()=>{
  try{
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb,add column email text;");
    const baseline=fs.readFileSync('supabase/migrations/20261211010000_baseline.sql','utf8');
    await db.exec(baseline.replace('create extension if not exists pgcrypto;',''));
    const start=baseline.indexOf('CREATE OR REPLACE FUNCTION public.search_recipes_by_ingredients(');
    const legacy=baseline.slice(start,baseline.indexOf('$function$;',baseline.indexOf('AS $function$',start))+11)
      .replace('public.search_recipes_by_ingredients(','public.search_recipes_legacy(');
    await db.exec(legacy);
    await db.exec(fs.readFileSync('supabase/migrations/20261216000100_performance.sql','utf8'));
    await db.exec(`
      insert into public.ingredients(id,name,category,base_unit) select md5('ingredient-'||n)::uuid,'Ingrediente '||n,'Cereal','g' from generate_series(0,99) n;
      insert into public.recipes(id,name,status,meal_types,minutes)
        select md5('recipe-'||n)::uuid,'Receta '||n,'draft',array[case when n%4=0 then 'Postre' else 'Plato' end],20 from generate_series(1,5000) n;
      insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind)
        select md5('recipe-'||n)::uuid,md5('ingredient-'||((n*7+j)%100))::uuid,'none' from generate_series(1,5000) n cross join generate_series(0,5) j;
      insert into public.recipe_ingredient_alternatives(recipe_id,ingredient_id,alternative_ingredient_id,position,amount_kind)
        select md5('recipe-'||n)::uuid,md5('ingredient-'||((n*7+j)%100))::uuid,md5('ingredient-'||((n*7+j+k)%100))::uuid,k-1,'none'
        from generate_series(1,5000) n cross join generate_series(0,5) j cross join generate_series(1,3) k;
      analyze public.recipes; analyze public.recipe_ingredients; analyze public.recipe_ingredient_alternatives;
    `);
    const ids=(await db.query("select id from public.ingredients where name='Ingrediente 1'")).rows.map(row=>row.id);
    const statements={
      before:"select id from public.search_recipes_legacy($1,'recent') where status='draft' and meal_types @> array['Postre'] limit 20",
      after:"select id from public.search_recipes_filtered($1,'recent','','draft','Postre') limit 20",
    };
    const result={fixture:{recipes:5000,ingredients:100,recipeIngredients:30000,alternatives:90000},measurements:{}};
    assert.deepEqual((await db.query(statements.before,[ids])).rows,(await db.query(statements.after,[ids])).rows);
    for(const [name,sql] of Object.entries(statements)){
      const times=[];let plan;
      for(let n=0;n<6;n++){
        plan=(await db.query('explain (analyze,buffers,format json) '+sql,[ids])).rows[0]['QUERY PLAN'][0];
        if(n)times.push(plan['Execution Time']);
      }
      result.measurements[name]={medianMs:times.sort((a,b)=>a-b)[2],plan};
    }
    fs.writeFileSync('.angular/performance-plan.json',JSON.stringify(result,null,2));
    console.log(JSON.stringify({fixture:result.fixture,beforeMs:result.measurements.before.medianMs,afterMs:result.measurements.after.medianMs}));
  }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
