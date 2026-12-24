// Loads a backup into a new, empty database:   npm run restore -- backups/<file>.sql
// `npm run backup` does the same with the test database, so every backup has been restored once.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'

const prepare = (version) => `
do $$
declare v_version text := (select max(version) from supabase_migrations.schema_migrations);
begin
  if exists (select from auth.users) or exists (select from public.journal_entries) then
    raise exception 'This database already holds data. A backup can only be loaded into a new, empty one.';
  end if;
  if v_version is distinct from '${version}' then
    raise exception 'The backup was made with migration ${version}, but this database has %. See "Backup and restore" in the README.', v_version;
  end if;
end $$;
-- The backup is complete, so the app's own checks and history must not run again while it loads.
set session_replication_role = replica;
-- The migrations put starting rows here; the backup brings its own.
delete from public.audit_log; delete from public.accounts; delete from public.sections; delete from public.company;
`

/** All or nothing: after any error the database is as empty as before. */
export function restore(file, address) {
  const sql = readFileSync(file, 'utf8')
  const version = sql.match(/^-- Tali backup, migration (\d+)/)?.[1]
  if (!version) throw new Error(`${file} was not made by npm run backup`)
  const psql = 'psql "$ADDRESS" -q --single-transaction -v ON_ERROR_STOP=1 -o /dev/null -f -'
  execFileSync('docker', ['run', '--rm', '-i', '-e', 'ADDRESS', 'postgres:17-alpine', 'sh', '-c', psql], {
    input: prepare(version) + sql,
    env: { ...process.env, ADDRESS: address },
    stdio: ['pipe', 'inherit', 'inherit'],
  })
}

if (process.argv[1].endsWith('restore.mjs')) {
  const file = process.argv[2]
  if (!file) throw new Error('Say which file: npm run restore -- backups/<file>.sql')
  const ask = createInterface({ input: process.stdin, output: process.stdout })
  const address = await ask.question('Address of the new, empty database (Supabase > Connect > Session pooler, with the password filled in):\n')
  ask.close()
  restore(file, address.trim())
  console.log('Restored. Everyone signs in again with their own password.')
}
