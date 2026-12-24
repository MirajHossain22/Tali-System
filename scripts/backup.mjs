// Saves all data of the linked (live) project as backups/<time>.sql. Needs Docker Desktop and `npx supabase link`.
// `npm run backup -- --local` saves the database on this PC instead.
import { execSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'

const from = process.argv.includes('--local') ? '--local' : '--linked'
const file = `backups/${from.slice(2)}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.sql`
mkdirSync('backups', { recursive: true })
execSync(`npx supabase db dump ${from} --data-only -f ${file}`, { stdio: 'inherit' })
const size = statSync(file).size
if (size < 1000) throw new Error(`${file} is only ${size} bytes. This is not a usable backup.`)
console.log(`Saved ${file} (${Math.round(size / 1024)} KB). It holds all company data: copy it to a private place away from this PC.`)
