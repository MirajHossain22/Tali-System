// Runs the real migration on an in-process Postgres with a minimal stand-in for Supabase auth.
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'

const OWNER = '00000000-0000-0000-0000-000000000001'
const ACCOUNTANT = '00000000-0000-0000-0000-000000000002'
const STRANGER = '00000000-0000-0000-0000-000000000003'

const db = new PGlite()
const account: Record<string, string> = {}
let section: string
let partner: string
let staff: string

async function as(user: string | null) {
  await db.exec('reset role')
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? ''])
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`)
}

async function one<T>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows[0]
}

type Line = [code: string, amount: number, person?: string]

async function post(lines: Line[], over: { request?: string; date?: string; memo?: string; section?: string } = {}) {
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

beforeAll(async () => {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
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
    insert into auth.users values ('${OWNER}'), ('${ACCOUNTANT}'), ('${STRANGER}');
    insert into profiles (user_id, full_name, role) values
      ('${OWNER}', 'Owner', 'owner'), ('${ACCOUNTANT}', 'Accountant', 'accountant');
  `)
  for (const a of (await db.query<{ code: string; id: string }>('select code, id from accounts')).rows) {
    account[a.code] = a.id
  }
  section = (await one<{ id: string }>(`select id from sections where name = 'Section 1'`)).id
  partner = (await one<{ id: string }>(`insert into people (name, kinds) values ('P', '{partner}') returning id`)).id
  staff = (await one<{ id: string }>(`insert into people (name, kinds) values ('S', '{staff}') returning id`)).id
})

describe('posting', () => {
  it('posts a balanced entry', async () => {
    await as(ACCOUNTANT)
    await expect(post([['1000', 500000], ['3000', -500000, partner]])).resolves.toBeTruthy()
  })

  it.each<[string, () => Line[], RegExp]>([
    ['unbalanced', () => [['5200', 100], ['1000', -99]], /balance/],
    ['single line', () => [['1000', 100]], /two lines/],
    ['zero amount', () => [['5200', 0], ['1000', 0]], /whole paisa/],
    ['fraction of a paisa', () => [['5200', 10.5], ['1000', -10.5]], /whole paisa/],
    ['same account twice', () => [['1000', 100], ['1000', -100]], /used twice/],
    ['missing person', () => [['1000', 100], ['3000', -100]], /person/],
    ['wrong person type', () => [['1000', 100], ['3000', -100, staff]], /person/],
  ])('rejects %s', async (_name, lines, message) => {
    await as(ACCOUNTANT)
    await expect(post(lines())).rejects.toThrow(message)
  })

  it('rejects a future date and a blank description', async () => {
    await as(ACCOUNTANT)
    const lines: Line[] = [['5200', 100], ['1000', -100]]
    await expect(post(lines, { date: '2999-01-01' })).rejects.toThrow(/future/)
    await expect(post(lines, { memo: '   ' })).rejects.toThrow(/required/)
  })

  it('does not post twice when a request is retried', async () => {
    await as(ACCOUNTANT)
    const request = randomUUID()
    const lines: Line[] = [['5200', 2000], ['1000', -2000]]
    const first = await post(lines, { request })
    expect(await post(lines, { request })).toBe(first)
    await expect(post([['5200', 3000], ['1000', -3000]], { request })).rejects.toThrow(/different entry/)
  })
})

describe('access', () => {
  const lines: Line[] = [['5200', 100], ['1000', -100]]

  it('gives a signed-in user without a profile nothing', async () => {
    await as(STRANGER)
    await expect(post(lines)).rejects.toThrow(/permission/)
    for (const table of ['journal_entries', 'ledger', 'account_balances', 'people', 'accounts']) {
      expect((await db.query(`select * from ${table}`)).rows, table).toHaveLength(0)
    }
  })

  it('gives an anonymous visitor nothing', async () => {
    await as(null)
    await expect(db.query('select * from ledger')).rejects.toThrow(/permission denied/)
    await expect(post(lines)).rejects.toThrow(/permission denied/)
  })

  it('cannot write the ledger directly, even as owner', async () => {
    await as(OWNER)
    await expect(db.exec('delete from journal_entries')).rejects.toThrow(/permission denied/)
    await expect(db.exec('update journal_lines set amount = 1')).rejects.toThrow(/permission denied/)
    await expect(db.exec('truncate journal_lines')).rejects.toThrow(/permission denied/)
  })

  it('locks the ledger against the database administrator too', async () => {
    await db.exec('reset role')
    await expect(db.exec('delete from journal_lines')).rejects.toThrow(/cannot be changed/)
    await expect(db.exec('update journal_lines set amount = 1')).rejects.toThrow(/cannot be changed/)
  })

  it('lets only the owner add sections', async () => {
    await as(ACCOUNTANT)
    await expect(db.exec(`insert into sections (name) values ('X')`)).rejects.toThrow(/row-level security/)
    await as(OWNER)
    await db.exec(`insert into sections (name) values ('Section 3')`)
    const audit = await one<{ changed_by: string }>(
      `select changed_by from audit_log where table_name = 'sections' and new_row->>'name' = 'Section 3'`,
    )
    expect(audit.changed_by).toBe(OWNER)
  })

  it('does not let an account change its type', async () => {
    await as(OWNER)
    await expect(db.exec(`update accounts set type = 'income'`)).rejects.toThrow(/permission denied/)
  })
})

describe('opening balances', () => {
  it('accepts each one once per section, account and person', async () => {
    await as(ACCOUNTANT)
    const request = randomUUID()
    const cash = await post([['1000', 700], ['3900', -700]], { request })
    expect(await post([['1000', 700], ['3900', -700]], { request })).toBe(cash) // a retry is not a duplicate
    await expect(post([['1000', 700], ['3900', -700]])).rejects.toThrow(/already entered/)

    await post([['1010', 800], ['3900', -800]]) // another account
    const section2 = (await one<{ id: string }>(`select id from sections where name = 'Section 2'`)).id
    await post([['1000', 700], ['3900', -700]], { section: section2 }) // another section

    const lender = (await one<{ id: string }>(`insert into people (name, kinds) values ('L', '{lender}') returning id`)).id
    await post([['3900', 900], ['2100', -900, lender]])
    await expect(post([['3900', 100], ['2100', -100, lender]])).rejects.toThrow(/already entered/)
    await post([['3900', 100], ['2100', -100, staff]]) // another person
  })

  it('can be corrected by cancelling and entering it again', async () => {
    await as(ACCOUNTANT)
    const wrong = await post([['1020', 100], ['3900', -100]])
    await db.query('select reverse_entry($1, $2)', [wrong, 'wrong amount'])
    await expect(post([['1020', 150], ['3900', -150]])).resolves.toBeTruthy()
  })

  it('does not block normal entries and refuses income or expense', async () => {
    await as(ACCOUNTANT)
    await expect(post([['5200', 10], ['1000', -10]])).resolves.toBeTruthy()
    await expect(post([['5200', 10], ['3900', -10]])).rejects.toThrow(/cannot have an opening balance/)
  })
})

describe('cancelling and totals', () => {
  const loanTotals = () =>
    one<{ debit: number; credit: number }>(
      'select debit, credit from person_balances where person_id = $1 and account_id = $2',
      [partner, account['2100']],
    )

  it('keeps loan taken and repaid separately and drops cancelled entries', async () => {
    await as(ACCOUNTANT)
    await post([['1000', 100000], ['2100', -100000, partner]])
    await post([['2100', 30000, partner], ['1000', -30000]])
    const mistake = await post([['1000', 999], ['2100', -999, partner]])
    await db.query('select reverse_entry($1, $2)', [mistake, 'typed twice'])

    expect(await loanTotals()).toEqual({ debit: 30000, credit: 100000 })
    await expect(db.query('select reverse_entry($1, $2)', [mistake, 'again'])).rejects.toThrow(/already cancelled/)
    await expect(db.query('select reverse_entry($1, $2)', [mistake, ''])).rejects.toThrow(/reason/)

    const reversal = await one<{ id: string }>('select id from journal_entries where reverses_id = $1', [mistake])
    await expect(db.query('select reverse_entry($1, $2)', [reversal.id, 'undo'])).rejects.toThrow(/cannot be cancelled/)
  })

  it('always nets to zero across all accounts', async () => {
    const row = await one<{ diff: number }>('select (sum(debit) - sum(credit))::int as diff from account_balances')
    expect(row.diff).toBe(0)
  })

  it('refuses an unbalanced entry inserted by hand', async () => {
    await db.exec('reset role')
    await expect(
      db.exec(`insert into journal_entries (request_id, entry_date, section_id, memo, created_by)
               values (gen_random_uuid(), '2026-01-01', '${section}', 'by hand', '${OWNER}')`),
    ).rejects.toThrow(/balance/)
  })
})
