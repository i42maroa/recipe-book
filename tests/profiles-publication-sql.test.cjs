const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {createPlatform}=require('./helpers/database-schema.cjs');
const admin='11111111-1111-4111-8111-111111111111', member='22222222-2222-4222-8222-222222222222', third='33333333-3333-4333-8333-333333333333';
const done='aaaaaaaa-1111-4111-8111-111111111111', pending='bbbbbbbb-1111-4111-8111-111111111111', draft='cccccccc-1111-4111-8111-111111111111', ingredient='dddddddd-1111-4111-8111-111111111111';
const {readMigration}=require('./helpers/read-migration.cjs');
const read=name=>readMigration(name).replace('create extension if not exists pgcrypto;','');

test('migration preserves incomplete legacy testing recipes without applying publication validation to rating backfill',async()=>{
  const db=new PGlite();
  const cases=[
    {id:'eeeeeeee-1111-4111-8111-111111111111',name:'Sin ingredientes',servings:2,steps:['Preparar'],ingredients:false},
    {id:'eeeeeeee-2222-4222-8222-222222222222',name:'Sin pasos',servings:2,steps:[],ingredients:true},
    {id:'eeeeeeee-3333-4333-8333-333333333333',name:'Sin comensales',servings:null,steps:['Preparar'],ingredients:true},
    {id:'eeeeeeee-4444-4444-8444-444444444444',name:'Pasos vacíos',servings:2,steps:['   '],ingredients:true},
    {id:'eeeeeeee-5555-4555-8555-555555555555',name:'Solo nombre',servings:null,steps:[],ingredients:false},
  ];
  try{
    await createPlatform(db);await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb;");
    await db.exec(read('20261211000000_baseline.sql'));await db.exec(read('20261211000100_remove_inventory.sql'));
    await db.query('insert into auth.users(id) values($1)',[admin]);
    await db.query('insert into private.recipe_editors(user_id) values($1)',[admin]);
    await db.query('insert into public.ingredients(id,name,category,base_unit) values($1,$2,$3,$4)',[ingredient,'Arroz','Cereal','g']);
    for(const entry of cases){
      await db.query('insert into public.recipes(id,name,pending,servings) values($1,$2,true,$3)',[entry.id,entry.name,entry.servings]);
      if(entry.ingredients)await db.query('insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind) values($1,$2,$3)',[entry.id,ingredient,'none']);
      for(const [index,step] of entry.steps.entries())await db.query('insert into public.recipe_steps(recipe_id,position,description) values($1,$2,$3)',[entry.id,index+1,step]);
    }
    await db.query('insert into public.recipes(id,name,pending,servings,rating) values($1,$2,false,null,7)',[done,'Hecha antigua incompleta']);
    const snapshot=async()=>({
      recipes:(await db.query('select id,name,pending,servings,updated_at from public.recipes order by id')).rows,
      ingredients:(await db.query('select * from public.recipe_ingredients order by recipe_id,ingredient_id')).rows,
      steps:(await db.query('select * from public.recipe_steps order by recipe_id,position')).rows,
    });
    const before=await snapshot();
    await db.exec(read('20261211000200_profiles_publication.sql'));
    assert.deepEqual(await snapshot(),before);
    for(const entry of cases){
      const row=(await db.query('select status,rating,rating_count from public.recipes where id=$1',[entry.id])).rows[0];
      assert.deepEqual(row,{status:'testing',rating:null,rating_count:0});
    }
    const previous=(await db.query('select status,rating,rating_count from public.recipes where id=$1',[done])).rows[0];
    assert.equal(previous.status,'published');assert.equal(Number(previous.rating),7);assert.equal(previous.rating_count,1);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);await db.exec('set role authenticated');
    for(const entry of cases){
      const version=(await db.query('select updated_at from public.recipes where id=$1',[entry.id])).rows[0].updated_at;
      await assert.rejects(db.query('select public.set_recipe_publication($1,$2,$3)',[entry.id,'published',version]),e=>e.code==='22023');
    }
  }finally{await db.close();}
});

test('profiles and publication preserve existing recipes and enforce all three roles in PostgreSQL',async t=>{
  const db=new PGlite();
  const asUser=async(id,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role '+role);};
  const save=(status,id=draft)=>db.query('select * from public.save_recipe_optimized($1,$2)',[id,JSON.stringify({name:'Receta nueva',status,pending:true,ingredientIds:status==='draft'?[]:[ingredient],steps:status==='draft'?[]:['Preparar'],servings:2,mealTypes:['Plato'],cuisineTypes:[],tools:['Olla']})]);
  const recipe=async id=>(await db.query('select id,status,pending,rating,rating_count,updated_at from public.recipes where id=$1',[id])).rows[0];
  try{
    await createPlatform(db);await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb;");
    await db.exec(read('20261211000000_baseline.sql'));await db.exec(read('20261211000100_remove_inventory.sql'));
    await db.exec(`insert into auth.users(id,raw_user_meta_data) values('${admin}','{"full_name":"Ana"}'),('${member}','{"full_name":"Luis","role":"admin"}'),('${third}','{}');
      insert into private.recipe_editors(user_id) values('${admin}');
      insert into public.ingredients(id,name,category,base_unit) values('${ingredient}','Arroz','Cereal','g');
      insert into public.recipes(id,name,pending,servings,rating) values('${done}','Hecha antigua',false,2,7),('${pending}','Pendiente antigua',true,2,null);
      insert into public.recipe_ingredients(recipe_id,ingredient_id,amount_kind) values('${done}','${ingredient}','none'),('${pending}','${ingredient}','none');
      insert into public.recipe_steps(recipe_id,position,description) values('${done}',1,'Cocer'),('${pending}',1,'Cocer');`);
    await db.exec(read('20261211000200_profiles_publication.sql'));

    await t.test('legacy states and personal ratings migrate without requiring photos from old published recipes',async()=>{
      await asUser(admin);
      assert.equal((await recipe(done)).status,'published');assert.equal((await recipe(pending)).status,'testing');
      assert.equal((await db.query('select rating from public.recipe_preferences where recipe_id=$1',[done])).rows[0].rating,7);
      assert.equal((await recipe(done)).rating_count,1);
      const profile=(await db.query('select public.ensure_profile() as profile')).rows[0].profile;
      assert.equal(profile.role,'admin');assert.equal(profile.displayName,'Ana');
      await db.query('update public.recipes set name=$1 where id=$2',['Hecha conservada',done]);
    });
    await t.test('drafts may be incomplete but testing and new publications validate completeness and a final photo',async()=>{
      const created=(await save('draft')).rows[0];assert.ok(created.version);assert.equal((await recipe(draft)).status,'draft');
      await db.query('select public.update_mcp_recipe($1,$2,$3)',[draft,'{"name":"Borrador incompleto editado"}',created.version]);
      const edited=await recipe(draft);assert.equal(edited.status,'draft');
      await assert.rejects(db.query('select public.set_recipe_publication($1,$2,$3)',[draft,'testing',edited.updated_at]),e=>e.code==='22023');
      const ready=(await save('testing')).rows[0];assert.equal((await recipe(draft)).pending,true);
      await assert.rejects(db.query('select public.set_recipe_publication($1,$2,$3)',[draft,'published',ready.version]),/foto final/);
      await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)',[draft,draft+'/final.webp']);
      await db.query('select public.set_recipe_publication($1,$2,$3)',[draft,'published',ready.version]);
      assert.equal((await recipe(draft)).status,'published');assert.equal((await recipe(draft)).pending,false);
      await assert.rejects(db.query('delete from public.recipe_photos where recipe_id=$1',[draft]),/foto final/);
      await assert.rejects(db.query('select public.save_recipe_optimized($1,$2)',[draft,JSON.stringify({name:'Incompleta',status:'published',ingredientIds:[ingredient],steps:[],servings:2})]),e=>e.code==='22023');
      await assert.rejects(db.query('select public.set_recipe_publication($1,$2,$3)',[draft,'draft',created.version]),e=>e.code==='PT409');
    });
    await t.test('status counters count each editorial state and respect visibility after the incremental migration',async()=>{
      await db.exec('reset role');await db.exec(read('20261211000300_recipe_status_stats.sql'));await asUser(admin);
      const newDraft='ffffffff-1111-4111-8111-111111111111';await save('draft',newDraft);
      const stats=async()=>Object.fromEntries(Object.entries((await db.query('select * from public.get_recipe_stats()')).rows[0]).map(([key,value])=>[key,Number(value)]));
      assert.deepEqual(await stats(),{total:4,pending:1,draft:1,done:2});
      await asUser(member);assert.deepEqual(await stats(),{total:2,pending:0,draft:0,done:2});
      await asUser('','anon');assert.deepEqual(await stats(),{total:2,pending:0,draft:0,done:2});
      await asUser(admin);
      await db.query('select public.set_recipe_publication($1,$2,$3)',[pending,'draft',(await recipe(pending)).updated_at]);
      assert.deepEqual(await stats(),{total:4,pending:0,draft:2,done:2});
      await db.query('select public.set_recipe_publication($1,$2,$3)',[pending,'testing',(await recipe(pending)).updated_at]);
      await db.query('delete from public.recipes where id=$1',[newDraft]);
      assert.deepEqual(await stats(),{total:3,pending:1,draft:0,done:2});
    });
    await t.test('members cannot publish, plan, grant roles, or call the internal pre-profile save functions',async()=>{
      await asUser(member);
      const profile=(await db.query('select public.ensure_profile() as profile')).rows[0].profile;assert.equal(profile.role,'member');
      assert.equal((await recipe(pending)),undefined);
      await assert.rejects(save('draft'),e=>e.code==='42501');
      await assert.rejects(db.query('select public.save_recipe_before_profiles($1,$2)',[draft,'{}']),e=>e.code==='42501');
      await assert.rejects(db.query('select public.save_recipe_optimized_before_profiles($1,$2)',[draft,'{}']),e=>e.code==='42501');
      await assert.rejects(db.query('select public.admin_set_role($1,true)',[member]),e=>e.code==='42501');
      await assert.rejects(db.query('select public.save_scheduled_day($1,$2)',['2026-12-11','[]']),e=>e.code==='42501');
      await assert.rejects(db.query("insert into private.recipe_editors(user_id) values($1)",[member]),e=>e.code==='42501');
    });
    await t.test('favorites and pending marks are private, independent and unaffected by ratings from other users',async()=>{
      await db.query('select public.set_recipe_preferences($1,$2)',[draft,'{"favorite":true,"to_cook":true,"rating":8}']);
      await db.query('select public.set_recipe_preferences($1,$2)',[draft,'{"favorite":false}']);
      const preference=(await db.query('select * from public.recipe_preferences where recipe_id=$1',[draft])).rows[0];
      assert.equal(preference.favorite,false);assert.equal(preference.to_cook,true);assert.equal(preference.rating,8);
      await assert.rejects(db.query('update public.recipe_preferences set recipe_id=$1 where recipe_id=$2',[done,draft]),e=>e.code==='42501');
      await assert.rejects(db.query('select public.set_recipe_preferences($1,$2)',[pending,'{"favorite":true}']),e=>e.code==='42501');
      await assert.rejects(db.query('select public.set_recipe_preferences($1,$2)',[draft,'{"owner_id":"'+admin+'"}']),e=>e.code==='22023');
      await asUser(third);await db.query('select public.ensure_profile()');
      assert.deepEqual((await db.query('select * from public.recipe_preferences')).rows,[]);
      await db.query('select public.set_recipe_preferences($1,$2)',[draft,'{"rating":5}']);
      assert.equal(Number((await recipe(draft)).rating),6.5);assert.equal((await recipe(draft)).rating_count,2);
      await asUser(admin);await save('published');
      assert.equal(Number((await recipe(draft)).rating),6.5);assert.equal((await recipe(draft)).rating_count,2);
    });
    let comment;
    await t.test('public contributions use profile names; authors edit their own and administrators moderate',async()=>{
      await asUser(member);await db.query('update public.profiles set display_name=$1 where id=$2',['Luis cocina',member]);
      comment=(await db.query('insert into public.recipe_comments(recipe_id,body) values($1,$2) returning id',[draft,'Añadir el arroz al final.'])).rows[0].id;
      await assert.rejects(db.query('insert into public.recipe_comments(owner_id,recipe_id,body) values($1,$2,$3)',[admin,draft,'Suplantación']),e=>e.code==='42501');
      await asUser(third);await db.query('update public.recipe_comments set body=$1 where id=$2',['Ajeno',comment]);
      assert.equal((await db.query('select body from public.recipe_comments where id=$1',[comment])).rows[0].body,'Añadir el arroz al final.');
      await asUser(member);await db.query('update public.recipe_comments set body=$1 where id=$2',['Usar caldo caliente.',comment]);
      await asUser('','anon');
      const publicComment=(await db.query('select c.body,p.display_name from public.recipe_comments c join public.profiles p on p.id=c.owner_id where c.id=$1',[comment])).rows[0];
      assert.equal(publicComment.display_name,'Luis cocina');assert.equal(publicComment.body,'Usar caldo caliente.');
      await assert.rejects(db.query('select created_at from public.profiles'),e=>e.code==='42501');
      await assert.rejects(db.query('select * from public.recipe_preferences'),e=>e.code==='42501');
      await asUser(admin);await db.query('delete from public.recipe_comments where id=$1',[comment]);assert.equal((await db.query('select * from public.recipe_comments')).rows.length,0);
    });
    await t.test('visitors see only published recipes and no related data or photos from hidden recipes',async()=>{
      await asUser(admin);await db.query('insert into public.recipe_photos(recipe_id,storage_path,position) values($1,$2,1)',[pending,pending+'/private.webp']);
      await db.exec('reset role');await db.query('insert into storage.objects(bucket_id,name) values($1,$2),($1,$3)',['recipe-photos',pending+'/private.webp',draft+'/final.webp']);
      await asUser('','anon');
      assert.deepEqual((await db.query('select id from public.recipes order by id')).rows.map(row=>row.id),[done,draft]);
      for(const table of ['recipe_steps','recipe_ingredients','recipe_photos'])assert.equal((await db.query(`select * from public.${table} where recipe_id=$1`,[pending])).rows.length,0);
      assert.deepEqual((await db.query("select name from storage.objects where bucket_id='recipe-photos'")).rows.map(row=>row.name),[draft+'/final.webp']);
      await db.exec('reset role');assert.equal((await db.query("select public from storage.buckets where id='recipe-photos'")).rows[0].public,false);
      assert.equal((await db.query("select to_regclass('public.shopping_lists') as table_name")).rows[0].table_name,null);
    });
    await t.test('MCP edits use publication states and cannot turn an incomplete draft into a public recipe',async()=>{
      await asUser(admin);const current=await recipe(pending);
      const result=(await db.query('select public.update_mcp_recipe($1,$2,$3) as result',[pending,'{"status":"published"}',current.updated_at])).rows[0].result;
      assert.equal(result.id,pending);assert.equal((await recipe(pending)).status,'published');
      const ready=(await recipe(draft));
      await assert.rejects(db.query('select public.update_mcp_recipe($1,$2,$3)',[draft,'{"rating":10}',ready.updated_at]),e=>e.code==='22023');
    });
    await t.test('administrator management retains at least one administrator',async()=>{
      await assert.rejects(db.query('select public.admin_set_role($1,false)',[admin]),/al menos un administrador/);
      await db.query('select public.admin_set_role($1,true)',[member]);await db.query('select public.admin_set_role($1,false)',[admin]);
      assert.equal((await db.query('select public.is_recipe_editor() as allowed')).rows[0].allowed,false);
      await asUser(member);assert.equal((await db.query('select public.is_recipe_editor() as allowed')).rows[0].allowed,true);
    });
  }finally{await db.close();}
});
