// Runs the real migration on an in-process Postgres with a minimal stand-in for Supabase auth.
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

export const OWNER = '00000000-0000-0000-0000-000000000001'
export const ACCOUNTANT = '00000000-0000-0000-0000-000000000002'
export const STRANGER = '00000000-0000-0000-0000-000000000003'

export const db = new PGlite()
export const account: Record<string, string> = {}
export let section: string
export let partner: string
export let staff: string

export async function as(user: string | null) {
  await db.exec('reset role')
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? ''])
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`)
}

export async function one<T>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows[0]
}

export type Line = [code: string, amount: number, person?: string]

export async function post(lines: Line[], over: { request?: string; date?: string; memo?: string; section?: string } = {}) {
  const json = lines.map(([code, amount, person]) => ({ account_id: account[code], amount, person_id: person ?? null }))
  const row = await one<{ id: string }>('select post_entry($1, $2, $3, $4, $5) as id', [
    over.request ?? randomUUID(),
    over.date ?? '2026-01-15',
    over.section ?? section,
    over.memo ?? 'test',
    JSON.stringify(json),
  ])
  return row.id
}

/** Call in beforeAll. Every test file gets a database of its own. */
export async function setup() {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    -- Supabase grants everything by default; the migration has to take it back.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `)
  const migrations = new URL('../supabase/migrations/', import.meta.url)
  for (const file of readdirSync(migrations).sort()) await db.exec(readFileSync(new URL(file, migrations), 'utf8'))
  await db.exec(`
    insert into auth.users values ('${OWNER}', 'owner@x.test'), ('${ACCOUNTANT}', 'accountant@x.test'), ('${STRANGER}', 'stranger@x.test');
    insert into profiles (user_id, full_name, role) values
      ('${OWNER}', 'Owner', 'owner'), ('${ACCOUNTANT}', 'Accountant', 'accountant');
  `)
  for (const a of (await db.query<{ code: string; id: string }>('select code, id from accounts')).rows) {
    account[a.code] = a.id
  }
  section = (await one<{ id: string }>(`select id from sections where name = 'Section 1'`)).id
  partner = (await one<{ id: string }>(`insert into people (name, kinds) values ('P', '{partner}') returning id`)).id
  staff = (await one<{ id: string }>(`insert into people (name, kinds) values ('S', '{staff}') returning id`)).id
}

export const cancelEntry = (entry: string) => db.query('select reverse_entry($1, $2)', [entry, 'mistake'])
export const newPerson = async (name: string, ...kinds: string[]) =>
  (await one<{ id: string }>('insert into people (name, kinds) values ($1, $2) returning id', [name, kinds])).id
