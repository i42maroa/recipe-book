const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { pg_trgm } = require('@electric-sql/pglite/contrib/pg_trgm');
const { createPlatform } = require('./helpers/database-schema.cjs');
const { readMigration } = require('./helpers/read-migration.cjs');
const admin='11111111-1111-4111-8111-111111111111', member='22222222-2222-4222-8222-222222222222';
const rice='aaaaaaaa-1111-4111-8111-111111111111', oat='aaaaaaaa-2222-4222-8222-222222222222';
const recipe='bbbbbbbb-1111-4111-8111-111111111111', other='bbbbbbbb-2222-4222-8222-222222222222';

test('performance migration preserves transactional saves, ranking, private collections and photo lifetimes', async t => {
  const db=new PGlite({extensions:{pg_trgm}});
  const query=async(sql,args)=>(await db.query(sql,args)).rows;
  const asUser=async(id,role='authenticated')=>{
    await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]); await db.exec('set role '+role);
  };
  const payload={name:'Arroz',status:'testing',servings:2,minutes:20,ingredientIds:[rice],steps:['Cocer'],
    ingredientAlternatives:{[rice]:[{ingredientId:oat,amount:null}]},cuisineTypes:['Española'],mealTypes:['Plato'],tools:['Olla']};
  const save=async(value=payload)=>query('select * from public.save_recipe_optimized($1,$2)',[recipe,JSON.stringify(value)]);
  const performance=readMigration('20261216000100_performance');
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb,add column email text;");
    await db.exec(readMigration('20261211010000_baseline').replace('create extension if not exists pgcrypto;',''));
    await db.exec(performance);
    await db.query('insert into auth.users(id) values($1),($2)',[admin,member]);
    await db.query('insert into private.recipe_editors values($1)',[admin]);
    await asUser(admin);
    for(const [id,name] of [[rice,'Arroz'],[oat,'Avena']]) await db.query("select public.save_ingredient($1,$2,'Cereal','[]','g',null)",[id,name]);
    await t.test('new recipes change stats; renaming does not; draft to testing does',async()=>{
      assert.equal((await save())[0].stats_changed,true);
      assert.equal((await save({...payload,name:'Arroz renombrado'}))[0].stats_changed,false);
      assert.equal((await save({...payload,status:'draft'}))[0].stats_changed,true);
      assert.equal((await save())[0].stats_changed,true);
    });
    await t.test('unchanged ingredients, alternatives, steps and cuisines retain their physical rows',async()=>{
      const tables=['recipe_ingredients','recipe_ingredient_alternatives','recipe_steps','recipe_cuisine_types'];
      const before=await Promise.all(tables.map(table=>query('select ctid::text as row from public.'+table+' where recipe_id=$1',[recipe])));
      await save({...payload,name:'Solo cambia el nombre'});
      const after=await Promise.all(tables.map(table=>query('select ctid::text as row from public.'+table+' where recipe_id=$1',[recipe])));
      assert.deepEqual(after,before);
      await save({...payload,steps:['Otro paso']});
      assert.equal((await query('select description from public.recipe_steps where recipe_id=$1',[recipe]))[0].description,'Otro paso');
      await save();
    });
    await t.test('ingredient writes also preserve unchanged component rows',async()=>{
      const id='aaaaaaaa-3333-4333-8333-333333333333', components=JSON.stringify([{ingredient_id:rice,kind:'specific',value:100,unit:'g'}]);
      await db.query("select public.save_ingredient($1,'Preparado','Elaboracion',$2,'g',null)",[id,components]);
      const before=await query('select ctid::text as row from public.ingredient_components where parent_ingredient_id=$1',[id]);
      await db.query("select public.save_ingredient($1,'Preparado nuevo','Elaboracion',$2,'g',null)",[id,components]);
      assert.deepEqual(await query('select ctid::text as row from public.ingredient_components where parent_ingredient_id=$1',[id]),before);
    });
    await t.test('draft renames preserve steps and cuisines even without ingredients',async()=>{
      const id='bbbbbbbb-3333-4333-8333-333333333333',draft={name:'Idea',status:'draft',ingredientIds:[],steps:['Primer paso'],cuisineTypes:['Española']};
      await db.query('select * from public.save_recipe_optimized($1,$2)',[id,JSON.stringify(draft)]);
      const before=await query('select ctid::text as row from public.recipe_steps where recipe_id=$1',[id]);
      assert.equal((await query('select * from public.save_recipe_optimized($1,$2)',[id,JSON.stringify({...draft,name:'Otra idea'})]))[0].stats_changed,false);
      assert.deepEqual(await query('select ctid::text as row from public.recipe_steps where recipe_id=$1',[id]),before);
    });
    await t.test('partial ingredient changes retain alternatives and invalid final states roll back all writes',async()=>{
      const before=await query('select ctid::text as row from public.recipe_ingredient_alternatives where recipe_id=$1',[recipe]);
      await save({...payload,ingredientAmounts:{[rice]:{kind:'specific',value:100,unit:'g'}},ingredientRoles:{[rice]:'optional'}});
      assert.deepEqual(await query('select ctid::text as row from public.recipe_ingredient_alternatives where recipe_id=$1',[recipe]),before);
      await assert.rejects(save({...payload,steps:[]}),error=>error.code==='22023');
      assert.equal((await query('select amount_value from public.recipe_ingredients where recipe_id=$1',[recipe]))[0].amount_value,'100');
      await save({...payload,ingredientRoles:{[rice]:'main'}});
    });
    await t.test('search filters and literal wildcards work and original plus alternative count once',async()=>{
      const secondary={...payload,name:'Otra receta',ingredientIds:[rice,oat],ingredientAlternatives:{},steps:['Cocer']};
      await db.query('select * from public.save_recipe_optimized($1,$2)',[other,JSON.stringify(secondary)]);
      const matches=await query("select id from public.search_recipes_filtered($1,'name')",[[rice,oat]]);
      assert.deepEqual(matches.map(row=>row.id),[other,recipe]);
      assert.equal((await query("select id from public.search_recipes_filtered($1,'name','','testing','Plato',null,'under-15')",[[rice]])).length,0);
      assert.equal((await query("select id from public.search_recipes_filtered($1,'name','','testing','Postre')",[[rice]])).length,0);
      await save({...payload,name:'100% arroz'});
      assert.deepEqual((await query("select id from public.search_recipes_filtered($1,'name','%')",[[rice]])).map(row=>row.id),[recipe]);
    });
    const photo=recipe+'/final.webp', thumb=photo+'.thumb.webp';
    await t.test('photos store private thumbnails and publication grants public reads of both files',async()=>{
      await db.query("select public.sync_recipe_photos($1,'[]',$2)",[recipe,JSON.stringify([{storage_path:photo,thumbnail_storage_path:thumb,position:1,alt_text:'Arroz'}])]);
      await db.query("update public.recipes set status='published' where id=$1",[recipe]);
      await db.exec('reset role');
      await db.query("insert into storage.objects(bucket_id,name) values('recipe-photos',$1),('recipe-photos',$2)",[photo,thumb]);
      await asUser('','anon');
      assert.equal((await query('select name from storage.objects')).length,2);
      assert.equal((await query("select id from public.search_recipes_filtered($1)",[[rice]])).length,1);
      await assert.rejects(query('select * from public.get_collection_counts()'),error=>error.code==='42501');
    });
    await t.test('stale photo snapshots and mismatched thumbnail paths cannot modify saved metadata',async()=>{
      await asUser(admin);
      const expected=await query('select id,storage_path,thumbnail_storage_path,position,alt_text from public.recipe_photos where recipe_id=$1',[recipe]);
      await assert.rejects(db.query("select public.sync_recipe_photos($1,'[]',$2)",[recipe,JSON.stringify(expected)]),error=>error.code==='40001');
      await assert.rejects(db.query('select public.sync_recipe_photos($1,$2,$3)',[recipe,JSON.stringify(expected),JSON.stringify([{...expected[0],thumbnail_storage_path:other+'/bad.webp'}])]),error=>error.code==='22023');
      assert.deepEqual(await query('select id,storage_path,thumbnail_storage_path,position,alt_text from public.recipe_photos where recipe_id=$1',[recipe]),expected);
      assert.deepEqual(await query('select * from public.recipe_photo_cleanup'),[]);
    });
    await t.test('collection counts and recipes see only their owner and visible recipes',async()=>{
      await asUser(member);
      await db.query('select public.set_recipe_preferences($1,$2)',[recipe,'{"favorite":true,"to_cook":true,"rating":8}']);
      assert.deepEqual(await query('select * from public.get_collection_counts()'),[{favorites:1,pending:1}]);
      assert.deepEqual((await query("select id from public.get_collection_recipes('favorites','name')")).map(row=>row.id),[recipe]);
      await asUser(admin);
      assert.deepEqual(await query('select * from public.get_collection_counts()'),[{favorites:0,pending:0}]);
      assert.deepEqual(await query("select id from public.get_collection_recipes('favorites')"),[]);
    });
    await t.test('unpublishing revokes access to both sizes and deletion queues both files',async()=>{
      await asUser(admin); await db.query("update public.recipes set status='testing' where id=$1",[recipe]);
      await asUser('','anon'); assert.deepEqual(await query('select name from storage.objects'),[]);
      await asUser(admin); await db.query('select public.delete_recipe_with_photos($1)',[recipe]);
      assert.deepEqual((await query('select storage_path from public.recipe_photo_cleanup order by storage_path')).map(row=>row.storage_path),[photo,thumb]);
    });
    await t.test('migration is repeatable and installs search and reverse-FK indexes',async()=>{
      await db.exec('reset role'); await db.exec(performance);
      const indexes=await query("select indexname from pg_indexes where indexname in ('recipes_name_search','ingredients_name_search','ingredient_components_by_component','recipe_cuisines_by_cuisine')");
      assert.equal(indexes.length,4);
    });
  } finally { await db.close(); }
});
