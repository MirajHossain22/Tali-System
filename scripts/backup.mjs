// Saves all company data as backups/<time>.sql and proves that the file can be restored: it is loaded into
// the empty test database and saved again from there, and both files must hold the same.
//   npm run backup              the live project (needs `npx supabase link` once)
//   npm run backup -- --local   the database on this PC
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { restore } from './restore.mjs'

const from = process.argv.includes('--local') ? '--local' : '--remote'
const target = from === '--local' ? '' : from // the tool's own default is the database on this PC
const time = new Date().toLocaleString('sv', { timeZone: 'Asia/Dhaka' }).replace(/[ :]/g, '-')
const file = `backups/${from.slice(2)}-${time}.sql`
const copy = `${file}.check`

// Login sessions stay out. With them, anyone who gets hold of a backup could open the app without a password.
const SESSIONS = 'auth.sessions,auth.refresh_tokens,auth.mfa_amr_claims,auth.flow_state,auth.one_time_tokens'
const run = (command) => execSync(command, { stdio: 'inherit' })
const dump = (options) => run(`npx supabase db dump ${options} --data-only -s public,auth -x ${SESSIONS}`)
/** The data only: remarks and settings differ in every file. */
const data = (path) => readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line && !/^(--|\\|SET )/.test(line)).join('\n')

// This folder can already hold newer migrations than the database, for example just before an update.
const newest = 'select max(version) as version from supabase_migrations.schema_migrations'
const version = execSync(`npx supabase db query ${target} --read-only --output-format json "${newest}"`, { encoding: 'utf8' }).match(/"version":\s*"(\d+)"/)?.[1]
if (!version) throw new Error('The database does not say which migrations it has')

mkdirSync('backups', { recursive: true })
dump(`${target} -f ${file}`)
writeFileSync(file, `-- Tali backup, migration ${version}\n${readFileSync(file, 'utf8')}`)
const saved = data(file)
if (!saved.includes('INSERT INTO "public"."profiles"')) throw new Error(`${file} holds no users. This is not a usable backup.`)

console.log('Saved. Now checking that it can be restored…')
try {
  run(`node tests/stack.mjs ${version}`)
  restore(file, 'postgresql://postgres:postgres@host.docker.internal:56322/postgres')
  dump(`--workdir .test-stack -f ../${copy}`)
  if (data(copy) !== saved) throw new Error(`${file} did not come back complete. Do not rely on it.`)
} finally {
  rmSync(copy, { force: true })
  run('node tests/stack.mjs stop') // it holds company data now
}
console.log(`\n${file} (${Math.ceil(statSync(file).size / 1024)} KB) is complete and can be restored. Copy it to a private place away from this PC.`)
