// A second local Supabase, only for tests, so they never touch the data you work with.
//   node tests/stack.mjs        start it with an empty database
//   node tests/stack.mjs 0011   the same, but with the migrations up to 0011 only
//   node tests/stack.mjs stop   remove it
import { execSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const DIR = '.test-stack'
const UNUSED = 'studio,imgproxy,storage-api,realtime,logflare,vector,mailpit,supavisor,postgres-meta'
const supabase = (command, stdio = 'inherit') => execSync(`npx supabase ${command} --workdir ${DIR}`, { stdio })

if (process.argv[2] === 'stop') {
  supabase('stop --no-backup')
  rmSync(DIR, { recursive: true, force: true })
} else {
  for (const part of ['migrations', 'functions']) {
    rmSync(`${DIR}/supabase/${part}`, { recursive: true, force: true })
    cpSync(`supabase/${part}`, `${DIR}/supabase/${part}`, { recursive: true })
  }
  const last = process.argv[2]
  for (const file of readdirSync(`${DIR}/supabase/migrations`)) {
    if (last && file.split('_')[0] > last) rmSync(`${DIR}/supabase/migrations/${file}`)
  }
  writeFileSync(
    `${DIR}/supabase/config.jsonc`,
    readFileSync('supabase/config.jsonc', 'utf8')
      .replace('"Tali_System"', '"Tali_Test"')
      .replace(/\b553(\d\d)\b/g, '563$1')
      .replace('"inspector_port": 8083', '"inspector_port": 8084'),
  )
  let running = true
  try {
    supabase('status', 'ignore')
  } catch {
    running = false
  }
  supabase(running ? 'db reset' : `start -x ${UNUSED}`)
}
