// Reproduce the final schema locally and emit only its final definitions, never user data.
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { createPlatform, snapshot } = require('../tests/helpers/database-schema.cjs');
const { readMigration } = require('../tests/helpers/read-migration.cjs');
const versions = ['20261211000000_baseline', '20261211000100_remove_inventory', '20261211000200_profiles_publication',
  '20261211000300_recipe_status_stats', '20261211000400_profile_usernames_users', '20261211000500_signup_usernames', '20261211010100_logic_fixes', '20261211010200_legacy_recipe_annotations', '20261214000100_remove_planning'];
const q = value => '"' + value.replaceAll('"', '""') + '"';
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const role = value => value === 'PUBLIC' ? 'public' : q(value);
const table = row => q(row.schema ?? row.table_schema ?? row.schemaname) + '.' + q(row.relname ?? row.table_name ?? row.tablename);

async function main() {
  const db = new PGlite();
  try {
    await createPlatform(db);
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb not null default '{}'::jsonb, add column email text;");
    for (const version of versions) await db.exec(readMigration(version).replace('create extension if not exists pgcrypto;', ''));
    const schema = await snapshot(db);
    const lines = ['-- Current Laurel schema. EMPTY Supabase projects only; see supabase/README.md.', 'begin;',
      'create extension if not exists pgcrypto;', 'create schema if not exists private;',
      'revoke all on schema private from public,anon,authenticated;', 'grant usage on schema private to supabase_auth_admin;',
      'set local check_function_bodies=false;'];
    const tables = Map.groupBy(schema.columns, row => table(row));
    for (const [name, columns] of tables) {
      if (columns.some(row => row.attidentity || row.attgenerated)) throw Error('Unsupported identity/generated column: ' + name);
      lines.push('create table ' + name + ' (\n' + columns.map(row => '  ' + q(row.attname) + ' ' + row.type
        + (row.default_value === null ? '' : ' default ' + row.default_value) + (row.attnotnull ? ' not null' : '')).join(',\n') + '\n);');
    }
    for (const fn of schema.functions) lines.push(fn.definition.trim() + ';');
    // Primary/unique keys precede referencing foreign keys.
    const constraints = schema.constraints.filter(row => !/^(TRIGGER|NOT NULL)/.test(row.definition))
      .sort((a, b) => Number(a.definition.startsWith('FOREIGN KEY')) - Number(b.definition.startsWith('FOREIGN KEY')));
    for (const row of constraints) lines.push('alter table ' + table(row) + ' add constraint ' + q(row.conname) + ' ' + row.definition + ';');
    const explicitIndexes = (await db.query(`select i.indexdef from pg_indexes i join pg_class c on c.relname=i.indexname
      join pg_namespace n on n.oid=c.relnamespace and n.nspname=i.schemaname
      where i.schemaname in ('public','private') and not exists(select 1 from pg_constraint con where con.conindid=c.oid)
      order by i.schemaname,i.tablename,i.indexname`)).rows;
    for (const row of explicitIndexes) lines.push(row.indexdef + ';');
    for (const row of schema.rls) if (row.relrowsecurity) lines.push('alter table ' + table(row) + ' enable row level security;');
    for (const row of schema.rls) if (row.relforcerowsecurity) lines.push('alter table ' + table(row) + ' force row level security;');
    for (const row of schema.policies) lines.push('create policy ' + q(row.policyname) + ' on ' + table(row) + ' as ' + row.permissive
      + ' for ' + row.cmd + ' to ' + row.roles.map(role).join(',') + (row.qual ? ' using (' + row.qual + ')' : '')
      + (row.with_check ? ' with check (' + row.with_check + ')' : '') + ';');
    for (const row of schema.triggers) lines.push(row.definition + ';');
    for (const [name] of tables) lines.push('revoke all on ' + name + ' from public,anon,authenticated,supabase_auth_admin;');
    for (const row of schema.tableGrants) lines.push('grant ' + row.privilege_type + ' on ' + table(row) + ' to ' + role(row.grantee) + (row.is_grantable === 'YES' ? ' with grant option' : '') + ';');
    for (const row of schema.columnGrants) lines.push('grant ' + row.privilege_type + '(' + q(row.column_name) + ') on ' + table(row) + ' to ' + role(row.grantee) + (row.is_grantable === 'YES' ? ' with grant option' : '') + ';');
    for (const fn of schema.functions) lines.push('revoke all on function ' + q(fn.schema) + '.' + q(fn.proname) + '(' + fn.arguments + ') from public,anon,authenticated,supabase_auth_admin;');
    for (const fn of schema.functionGrants) lines.push('grant ' + fn.privilege_type + ' on function ' + q(fn.schema) + '.' + q(fn.proname) + '(' + fn.arguments + ') to ' + role(fn.grantee) + (fn.is_grantable ? ' with grant option' : '') + ';');
    for (const bucket of schema.buckets) lines.push('insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('
      + [literal(bucket.id), literal(bucket.name), String(bucket.public), String(bucket.file_size_limit), 'array[' + bucket.allowed_mime_types.map(literal).join(',') + ']'].join(',')
      + ') on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;');
    lines.push("notify pgrst,'reload schema';", 'commit;');
    fs.writeFileSync('supabase/migrations/20261211010000_baseline.sql', lines.join('\n\n') + '\n');
    console.log('Generated current baseline from ' + versions.length + ' migrations; no user data included.');
  } finally { await db.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
