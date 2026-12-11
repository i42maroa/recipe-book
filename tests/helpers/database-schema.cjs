const fs = require('node:fs');
const path = require('node:path');
const { readMigration } = require('./read-migration.cjs');

exports.createPlatform = db => db.exec(`
  create role anon; create role authenticated; create role supabase_auth_admin;
  create schema auth;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
  $$;
  grant usage on schema auth to anon,authenticated;
  grant execute on function auth.uid() to anon,authenticated;
  create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon,authenticated;
  grant select,insert,update,delete on storage.objects to anon,authenticated;
`);

exports.applyHistory = async db => {
  const history = path.resolve('supabase/history');
  for (const file of fs.readdirSync(history).filter(file => file.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(history, file), 'utf8').replace('create extension if not exists pgcrypto;', ''));
  }
  await db.exec(readMigration('20261211000100_remove_inventory.sql'));
};

exports.snapshot = async db => {
  const queries = {
    columns: `select n.nspname as schema,c.relname,a.attname,format_type(a.atttypid,a.atttypmod) as type,
      a.attnotnull,pg_get_expr(d.adbin,d.adrelid) as default_value,a.attidentity,a.attgenerated
      from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
      where n.nspname in ('public','private') and c.relkind='r' and a.attnum>0 and not a.attisdropped
      order by n.nspname,c.relname,a.attnum`,
    constraints: `select n.nspname as schema,c.relname,con.conname,pg_get_constraintdef(con.oid,true) as definition
      from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private') order by n.nspname,c.relname,con.conname`,
    functions: `select n.nspname as schema,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,
      pg_get_functiondef(p.oid) as definition
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') order by n.nspname,p.proname,arguments`,
    indexes: `select schemaname,tablename,indexname,indexdef from pg_indexes where schemaname in ('public','private') order by schemaname,tablename,indexname`,
    policies: `select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
      from pg_policies where schemaname in ('public','private','storage') order by schemaname,tablename,policyname`,
    rls: `select n.nspname as schema,c.relname,c.relrowsecurity,c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and c.relkind='r' order by n.nspname,c.relname`,
    triggers: `select n.nspname as schema,c.relname,t.tgname,pg_get_triggerdef(t.oid,true) as definition from pg_trigger t
      join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private','auth') and not t.tgisinternal order by n.nspname,c.relname,t.tgname`,
    columnGrants: `select table_schema,table_name,column_name,grantee,privilege_type,is_grantable from information_schema.column_privileges c
      where table_schema in ('public','private') and grantee in ('PUBLIC','anon','authenticated','supabase_auth_admin')
        and not exists(select 1 from information_schema.table_privileges t where t.table_schema=c.table_schema
          and t.table_name=c.table_name and t.grantee=c.grantee and t.privilege_type=c.privilege_type)
      order by table_schema,table_name,column_name,grantee,privilege_type`,
    tableGrants: `select table_schema,table_name,grantee,privilege_type,is_grantable from information_schema.table_privileges
      where table_schema in ('public','private') and grantee in ('PUBLIC','anon','authenticated','supabase_auth_admin')
      order by table_schema,table_name,grantee,privilege_type`,
    functionGrants: `select n.nspname as schema,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,
      coalesce(r.rolname,'PUBLIC') as grantee,a.privilege_type,a.is_grantable
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee
      where n.nspname in ('public','private') and a.grantee<>p.proowner order by n.nspname,p.proname,arguments,grantee`,
    privateSchemaGrants: `select coalesce(r.rolname,'PUBLIC') as grantee,a.privilege_type,a.is_grantable
      from pg_namespace n cross join lateral aclexplode(n.nspacl) a left join pg_roles r on r.oid=a.grantee
      where n.nspname='private' and a.grantee<>n.nspowner order by grantee,a.privilege_type`,
    buckets: `select * from storage.buckets order by id`,
  };
  const result = {};
  for (const [key, sql] of Object.entries(queries)) result[key] = (await db.query(sql)).rows;
  return result;
};
