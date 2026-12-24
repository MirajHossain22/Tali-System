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

describe('bills', () => {
  let supplier: string
  type Item = [code: string, description: string, quantity: number, unitPrice: number]
  type BillRow = { id: string; entry_id: string; total: number; paid: number; remaining: number; cancelled: boolean; payments: { entry_id: string }[] }

  async function createBill(
    items: Item[],
    over: { request?: string; ref?: string; due?: string; paid?: number; from?: string; supplier?: string } = {},
  ) {
    const json = items.map(([code, description, quantity, unit_price]) => ({
      account_id: account[code], description, quantity, unit_price,
    }))
    const row = await one<{ id: string }>('select create_bill($1, $2, $3, $4, $5, $6, $7, $8, $9) as id', [
      over.request ?? randomUUID(), '2026-01-10', section, over.supplier ?? supplier, over.ref ?? null, over.due ?? null,
      JSON.stringify(json), over.paid ?? 0, over.from ? account[over.from] : null,
    ])
    return row.id
  }
  const pay = async (bill: string, amount: number, from = '1000', request = randomUUID()) =>
    (await one<{ id: string }>('select pay_bill($1, $2, $3, $4, $5) as id', [request, bill, '2026-01-20', account[from], amount])).id
  const bill = (id: string) => one<BillRow>('select * from bill_list where id = $1', [id])
  const cancel = (entry: string) => db.query('select reverse_entry($1, $2)', [entry, 'mistake'])
  const due = async (person: string) =>
    Number((await one<{ due: number }>(
      'select coalesce(sum(credit - debit), 0) as due from person_balances where person_id = $1 and account_id = $2',
      [person, account['2000']],
    )).due)
  const newSupplier = async (name: string) =>
    (await one<{ id: string }>(`insert into people (name, kinds) values ($1, '{supplier}') returning id`, [name])).id

  beforeAll(async () => {
    await as(ACCOUNTANT)
    supplier = await newSupplier('Supplier A')
  })

  it('totals the items, records what is paid now and leaves the rest due', async () => {
    // 2.5 x 33.33 = 83.325, rounded to 83.33
    const id = await createBill([['5000', 'Rice', 2.5, 3333], ['5000', 'Oil', 2, 10000], ['5100', 'Fan', 1, 50000]], {
      ref: 'INV-1', due: '2026-02-10', paid: 20000, from: '1000',
    })
    expect(await bill(id)).toMatchObject({ total: 78333, paid: 20000, remaining: 58333, cancelled: false })
    expect(await due(supplier)).toBe(58333)
    await pay(id, 58333, '1010')
    expect(await bill(id)).toMatchObject({ paid: 78333, remaining: 0 })
    expect(await due(supplier)).toBe(0)
    await expect(pay(id, 1)).rejects.toThrow(/more than what remains/)
  })

  it.each<[string, Item[], object, RegExp]>([
    ['no items', [], {}, /1 and 100 items/],
    ['a blank name', [['5000', ' ', 1, 100]], {}, /needs a name/],
    ['a zero quantity', [['5000', 'Rice', 0, 100]], {}, /quantity/],
    ['too many decimals', [['5000', 'Rice', 1.0001, 100]], {}, /quantity/],
    ['a fraction of a paisa', [['5000', 'Rice', 1, 1.5]], {}, /price/],
    ['a salary category', [['5400', 'Salary', 1, 100]], {}, /category/],
    ['a cash category', [['1000', 'Cash', 1, 100]], {}, /category/],
    ['a due date before the bill', [['5000', 'Rice', 1, 100]], { due: '2026-01-09' }, /due date/],
    ['paying more than the bill', [['5000', 'Rice', 1, 100]], { paid: 101, from: '1000' }, /more than the bill/],
    ['a negative payment', [['5000', 'Rice', 1, 100]], { paid: -1, from: '1000' }, /more than the bill/],
    ['paying from a non-money account', [['5000', 'Rice', 1, 100]], { paid: 50, from: '5200' }, /cash, bank/],
  ])('refuses %s', async (_name, items, over, message) => {
    await as(ACCOUNTANT)
    const before = await one<{ n: number }>('select count(*)::int as n from journal_entries')
    await expect(createBill(items, over)).rejects.toThrow(message)
    expect(await one('select count(*)::int as n from journal_entries')).toEqual(before) // nothing half saved
  })

  it('refuses someone who is not a supplier', async () => {
    await expect(createBill([['5000', 'Rice', 1, 100]], { supplier: staff })).rejects.toThrow(/right type/)
  })

  it('saves a retried bill and a retried payment once', async () => {
    const request = randomUUID()
    const id = await createBill([['5300', 'Rent', 1, 1000]], { request, paid: 400, from: '1000' })
    expect(await createBill([['5300', 'Rent', 1, 1000]], { request, paid: 400, from: '1000' })).toBe(id)
    await expect(createBill([['5300', 'Rent', 2, 500]], { request, paid: 400, from: '1000' })).rejects.toThrow(/different entry/)

    const payment = randomUUID()
    const first = await pay(id, 600, '1000', payment)
    expect(await pay(id, 600, '1000', payment)).toBe(first) // even though nothing remains now
    await expect(pay(id, 500, '1000', payment)).rejects.toThrow(/different entry/)
    expect(await bill(id)).toMatchObject({ paid: 1000, remaining: 0 })
  })

  it('refuses the same bill number twice, until the first is cancelled', async () => {
    const id = await createBill([['5000', 'Rice', 1, 100]], { ref: 'DUP-9' })
    await expect(createBill([['5000', 'Rice', 1, 100]], { ref: ' dup-9 ' })).rejects.toThrow(/already recorded/)
    await cancel((await bill(id)).entry_id)
    expect(await bill(id)).toMatchObject({ cancelled: true, remaining: 0 })
    await expect(pay(id, 100)).rejects.toThrow(/cancelled/)
    await expect(createBill([['5000', 'Rice', 1, 100]], { ref: 'DUP-9' })).resolves.toBeTruthy()
  })

  it('cancels a payment before its bill', async () => {
    const id = await createBill([['5000', 'Rice', 1, 900]], { paid: 900, from: '1000' })
    const row = await bill(id)
    await expect(cancel(row.entry_id)).rejects.toThrow(/Cancel the payments first/)
    await cancel(row.payments[0].entry_id)
    expect(await bill(id)).toMatchObject({ paid: 0, remaining: 900 })
    await expect(cancel(row.entry_id)).resolves.toBeTruthy()
  })

  it('stops a bill being paid again outside the Bills screen', async () => {
    const other = await newSupplier('Supplier B')
    await post([['3900', 300], ['2000', -300, other]]) // an old due without a bill
    await createBill([['5000', 'Rice', 1, 500]], { supplier: other })
    await expect(post([['2000', 301, other], ['1000', -301]])).rejects.toThrow(/unpaid bills/)
    await post([['2000', 300, other], ['1000', -300]]) // exactly the old due
    await expect(post([['2000', 1, other], ['1000', -1]])).rejects.toThrow(/unpaid bills/)
    expect(await due(other)).toBe(500)
  })

  it('is closed to outsiders and cannot be edited', async () => {
    await as(STRANGER)
    expect((await db.query('select * from bill_list')).rows).toHaveLength(0)
    expect((await db.query('select * from office_expense_days')).rows).toHaveLength(0)
    await expect(createBill([['5000', 'Rice', 1, 100]])).rejects.toThrow(/permission/)
    await as(null)
    await expect(db.query('select * from bill_list')).rejects.toThrow(/permission denied/)
    await expect(createBill([['5000', 'Rice', 1, 100]])).rejects.toThrow(/permission denied/)
    await as(OWNER)
    await expect(db.exec('update bill_items set quantity = 1')).rejects.toThrow(/permission denied/)
    await expect(db.exec('delete from bill_payments')).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    await expect(db.exec('delete from bill_payments')).rejects.toThrow(/cannot be changed/)
  })
})

describe('daily expenses', () => {
  it('totals office expenses per day without cancelled ones', async () => {
    await as(ACCOUNTANT)
    const date = '2026-03-05'
    await post([['5200', 150], ['1000', -150]], { date })
    await post([['5210', 250], ['1000', -250]], { date })
    await post([['5300', 9999], ['1000', -9999]], { date }) // rent is not a daily office expense
    const wrong = await post([['5200', 70], ['1000', -70]], { date })
    await db.query('select reverse_entry($1, $2)', [wrong, 'typed twice'])
    const rows = (await db.query('select total from office_expense_days where entry_date = $1', [date])).rows
    expect(rows).toEqual([{ total: 400 }])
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

const cancelEntry = (entry: string) => db.query('select reverse_entry($1, $2)', [entry, 'mistake'])
const newPerson = async (name: string, ...kinds: string[]) =>
  (await one<{ id: string }>('insert into people (name, kinds) values ($1, $2) returning id', [name, kinds])).id

describe('loan instalments', () => {
  it('follows the real loan balance, earliest instalment first', async () => {
    await as(ACCOUNTANT)
    const lender = await newPerson('Lender', 'lender')
    await post([['1000', 900], ['2100', -900, lender]])
    for (const month of ['02', '03', '04']) {
      await db.query(`insert into loan_instalments (person_id, kind, due_date, amount) values ($1, 'taken', $2, 300)`, [lender, `2026-${month}-01`])
    }
    const unpaid = async () =>
      (await db.query<{ unpaid: number }>('select unpaid from loan_schedule where person_id = $1 order by due_date', [lender])).rows.map((r) => r.unpaid)
    expect(await unpaid()).toEqual([300, 300, 300])
    const paid = await post([['2100', 400, lender], ['1000', -400]])
    expect(await unpaid()).toEqual([0, 200, 300])
    await cancelEntry(paid)
    expect(await unpaid()).toEqual([300, 300, 300])
    await expect(db.exec('delete from loan_instalments')).rejects.toThrow(/permission denied/)
  })
})

describe('profit share', () => {
  it('never pays a partner more than their share', async () => {
    await as(ACCOUNTANT)
    const a = await newPerson('Partner A', 'partner')
    const b = await newPerson('Partner B', 'partner')
    const share = await post([['3200', 1000], ['2200', -600, a], ['2200', -400, b]])
    await expect(post([['2200', 601, a], ['1000', -601]])).rejects.toThrow(/more than what is owed/)
    const paid = await post([['2200', 600, a], ['1000', -600]])
    await expect(cancelEntry(share)).rejects.toThrow(/cancel the payments first/)
    await cancelEntry(paid)
    await expect(cancelEntry(share)).resolves.toBeTruthy()
  })
})

describe('salary', () => {
  type Row = { person_id: string; basic?: number; bonus?: number; incentive?: number; advance?: number }
  const sheet = (month: string, rows: Row[], request = randomUUID()) =>
    one<{ n: number }>('select create_salary_sheet($1, $2, $3, $4, $5) as n', [request, month, section, '2026-05-31', JSON.stringify(rows)])
  const slips = async (person: string) =>
    (await db.query<{ entry_id: string; net: number; unpaid: number }>(
      'select entry_id, net, unpaid from salary_list where person_id = $1 order by month', [person])).rows
  const pay = (person: string, amount: number) => post([['2300', amount, person], ['1000', -amount]], { date: '2026-05-31' })

  it('records salary, bonus and incentive, takes back an advance and pays in parts', async () => {
    await as(ACCOUNTANT)
    const worker = await newPerson('Worker', 'staff')
    const director = await newPerson('Director', 'director')
    await post([['1100', 500, worker], ['1000', -500]])
    const request = randomUUID()
    const rows = [{ person_id: worker, basic: 10000, bonus: 2000, incentive: 300, advance: 500 }, { person_id: director, basic: 50000 }]
    expect((await sheet('2026-04-01', rows, request)).n).toBe(2)
    expect((await sheet('2026-04-01', rows, request)).n).toBe(2) // retry
    expect(await slips(worker)).toMatchObject([{ net: 11800, unpaid: 11800 }])
    const codes = await db.query<{ code: string }>(
      `select a.code from person_statement s join accounts a on a.id = s.account_id where s.person_id = $1 order by 1`, [director])
    expect(codes.rows.map((r) => r.code)).toEqual(['2300', '5410'])

    await sheet('2026-05-01', [{ person_id: worker, basic: 10000 }])
    await pay(worker, 12000) // all of April and part of May
    expect((await slips(worker)).map((s) => s.unpaid)).toEqual([0, 9800])
    await expect(pay(worker, 9801)).rejects.toThrow(/more than what is owed/)
  })

  it('pays each month once, and allows a correction before payment', async () => {
    const worker = await newPerson('Worker 2', 'staff')
    await sheet('2026-04-01', [{ person_id: worker, basic: 100 }])
    await expect(sheet('2026-04-01', [{ person_id: worker, basic: 100 }])).rejects.toThrow(/already has a salary/)
    const [slip] = await slips(worker)
    const paid = await pay(worker, 100)
    await expect(cancelEntry(slip.entry_id)).rejects.toThrow(/cancel the payments first/)
    await cancelEntry(paid)
    await cancelEntry(slip.entry_id)
    await sheet('2026-04-01', [{ person_id: worker, basic: 120 }])
    expect(await slips(worker)).toMatchObject([{ net: 120, unpaid: 120 }])
  })

  it('refuses wrong rows and saves nothing of that sheet', async () => {
    const worker = await newPerson('Worker 3', 'staff')
    const other = await newPerson('Shop', 'supplier')
    const good = { person_id: worker, basic: 100 }
    await expect(sheet('2026-04-01', [good, { person_id: other, basic: 100 }])).rejects.toThrow(/right type/)
    await expect(sheet('2026-04-01', [{ person_id: worker }])).rejects.toThrow(/enter a salary/)
    await expect(sheet('2026-04-01', [{ person_id: worker, basic: 100, bonus: -5 }])).rejects.toThrow(/enter a salary/)
    await expect(sheet('2026-04-01', [{ person_id: worker, basic: 100, advance: 101 }])).rejects.toThrow(/more than the salary/)
    await expect(sheet('2026-04-01', [{ person_id: worker, basic: 100, advance: 50 }])).rejects.toThrow(/still has to return/)
    await expect(sheet('2026-04-02', [good])).rejects.toThrow(/Choose a month/)
    expect(await slips(worker)).toEqual([])
  })
})

describe('meals', () => {
  const saveMeals = (date: string, rows: [string, number][]) =>
    db.query('select save_meals($1, $2, $3)', [date, section, JSON.stringify(rows.map(([person_id, meals]) => ({ person_id, meals })))])
  const settle = async (company: number, request = randomUUID(), month = '2026-06-01') =>
    (await one<{ id: string }>('select settle_meals($1, $2, $3, $4) as id', [request, section, month, company])).id
  const deposit = async (person: string) =>
    Number((await one<{ b: number }>(
      'select coalesce(sum(credit - debit), 0) as b from person_balances where person_id = $1 and account_id = $2', [person, account['2400']])).b)

  it('shares the bazar by meals, to the last paisa', async () => {
    await as(ACCOUNTANT)
    const people = [await newPerson('M1', 'staff'), await newPerson('M2', 'staff'), await newPerson('M3', 'staff')]
    await post([['1000', 5000], ['2400', -5000, people[0]]], { date: '2026-06-01' })
    const bazar = await post([['5500', 1100], ['1000', -1100]], { date: '2026-06-10' })
    await saveMeals('2026-06-10', [[people[0], 2], [people[1], 1], [people[2], 0.5]])
    await saveMeals('2026-06-10', [[people[0], 1], [people[1], 1], [people[2], 1]]) // corrected
    await db.query('update people set active = false where id = $1', [people[2]]) // left the company, still charged

    const request = randomUUID()
    const id = await settle(100, request) // 1000 paisa over 3 meals
    expect(await settle(100, request)).toBe(id)
    const charged = (await db.query<{ charged: number }>(
      `select charged from meal_month_people where month = '2026-06-01' and section_id = $1 order by charged desc`, [section])).rows
    expect(charged.map((r) => r.charged)).toEqual([334, 333, 333])
    expect((await deposit(people[0])) + (await deposit(people[1])) + (await deposit(people[2]))).toBe(4000)
    expect(await one(`select cost, company_paid from meal_months where month = '2026-06-01' and section_id = $1`, [section]))
      .toEqual({ cost: 1100, company_paid: 100 })

    await expect(settle(100)).rejects.toThrow(/already settled/)
    await expect(saveMeals('2026-06-11', [[people[0], 1]])).rejects.toThrow(/are settled/)
    await expect(post([['5500', 50], ['1000', -50]], { date: '2026-06-20' })).rejects.toThrow(/are settled/)
    await expect(cancelEntry(bazar)).rejects.toThrow(/are settled/)
    await cancelEntry(id)
    await expect(saveMeals('2026-06-11', [[people[0], 1]])).resolves.toBeTruthy()

    await as(OWNER)
    const log = await one<{ n: number }>(`select count(*)::int as n from audit_log where table_name = 'meal_days'`)
    expect(log.n).toBe(2)
  })

  it('refuses bad counts and months that cannot be settled', async () => {
    await as(ACCOUNTANT)
    await expect(saveMeals('2026-07-01', [[staff, -1]])).rejects.toThrow(/Meals must be/)
    await expect(saveMeals('2026-07-01', [[staff, 1.25]])).rejects.toThrow(/Meals must be/)
    await expect(saveMeals('2999-01-01', [[staff, 1]])).rejects.toThrow(/future/)
    await expect(settle(0, randomUUID(), '2026-07-01')).rejects.toThrow(/No meals/)
    await expect(settle(0, randomUUID(), '2999-01-01')).rejects.toThrow(/after the month has ended/)
    await expect(settle(99999)).rejects.toThrow(/less than the meal expense/)
  })
})

describe('product costing', () => {
  it('calculates the cost of one unit', async () => {
    await as(ACCOUNTANT)
    const row = await one(
      `insert into product_costings (section_id, costing_date, product, quantity, purchase, transport, labour, packaging, overhead)
       values ($1, '2026-05-01', 'Shirt', 3, 1000, 50, 20, 5, 25) returning total_cost, unit_cost`, [section])
    expect(row).toEqual({ total_cost: 1100, unit_cost: 367 })
  })
})

describe('staff login', () => {
  it('sees only their own summary', async () => {
    await db.exec('reset role')
    const user = '00000000-0000-0000-0000-000000000004'
    const worker = (await one<{ id: string }>(`select id from people where name = 'Worker'`)).id
    await db.query('insert into auth.users values ($1)', [user])
    await expect(db.query(`insert into profiles (user_id, full_name, role) values ($1, 'W', 'staff')`, [user])).rejects.toThrow(/profiles_staff_person/)
    await db.query(`insert into profiles (user_id, full_name, role, person_id) values ($1, 'W', 'staff', $2)`, [user, worker])

    await as(user)
    const { s } = await one<{ s: { name: string; salary: { net: number }[]; advance: number } }>('select my_summary() as s')
    expect(s).toMatchObject({ name: 'Worker', advance: 0 })
    expect(s.salary.map((x) => x.net)).toEqual([10000, 11800])
    for (const table of ['ledger', 'people', 'accounts', 'salary_list', 'salary_slips', 'meal_days', 'meal_months', 'meal_month_people',
      'product_costings', 'loan_schedule', 'person_statement', 'bill_list', 'book_closings', 'audit_log']) {
      expect((await db.query(`select * from ${table}`)).rows, table).toHaveLength(0)
    }
    expect((await db.query(`select * from account_totals('2026-01-01', '2026-12-31', null)`)).rows).toHaveLength(0)
    expect((await db.query('select user_id from profiles')).rows).toEqual([{ user_id: user }])
    await expect(post([['5200', 1], ['1000', -1]])).rejects.toThrow(/permission/)
    await expect(db.query('select save_meals($1, $2, $3)', ['2026-05-01', section, '[]'])).rejects.toThrow(/permission/)
    await expect(db.query('select close_books(null)')).rejects.toThrow(/Only the owner/)

    await as(STRANGER)
    expect(await one('select my_summary() as s')).toEqual({ s: null })
    await as(null)
    await expect(db.query('select my_summary()')).rejects.toThrow(/permission denied/)
  })
})

describe('reports and month closing', () => {
  it('separates what happened before and during the period', async () => {
    await as(OWNER)
    const { id } = await one<{ id: string }>(`insert into sections (name) values ('Reports') returning id`)
    await post([['1000', 1000], ['4000', -1000]], { section: id, date: '2026-01-31' })
    await post([['5200', 300], ['1000', -300]], { section: id, date: '2026-02-01' })
    await post([['1000', 70], ['4000', -70]], { section: id, date: '2026-03-01' })
    const cash = await one(`select before, debit, credit from account_totals('2026-02-01', '2026-02-28', $1) where account_id = $2`, [id, account['1000']])
    expect(cash).toEqual({ before: 1000, debit: 0, credit: 300 })
  })

  it('protects a closed month until the owner reopens it', async () => {
    await as(OWNER)
    const lines: Line[] = [['5200', 100], ['1000', -100]]
    const old = await post(lines, { date: '2026-02-10' })
    await expect(db.query(`select close_books('2026-02-27')`)).rejects.toThrow(/last day/)
    await expect(db.query(`select close_books('2999-01-31')`)).rejects.toThrow(/finished month/)
    await db.query(`select close_books('2026-02-28')`)
    await as(ACCOUNTANT)
    await expect(db.query('select close_books(null)')).rejects.toThrow(/Only the owner/)
    await expect(post(lines, { date: '2026-02-28' })).rejects.toThrow(/closed up to/)
    await expect(cancelEntry(old)).rejects.toThrow(/closed month/)
    await expect(post(lines, { date: '2026-03-01' })).resolves.toBeTruthy()
    await as(OWNER)
    await db.query('select close_books(null)')
    await expect(cancelEntry(old)).resolves.toBeTruthy()
  })
})
