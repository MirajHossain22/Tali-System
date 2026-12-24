// End to end against a local Supabase of its own (tests/stack.mjs): `npm run test:e2e`.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execSync } from 'node:child_process'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { buildLines, ENTRY_KINDS, type EntryKind } from '../src/lib/entries'
import { today } from '../src/lib/money'
import type { Account, AccountBalance, Bill, ExpenseDay, Instalment, LedgerRow, Person, PersonBalance, Section } from '../src/lib/types'

describe.skipIf(import.meta.env.MODE !== 'e2e')('real Supabase API', () => {
  const run = Date.now()
  const password = `Test-${crypto.randomUUID()}`
  let url: string
  let anonKey: string
  let owner: SupabaseClient
  let accountant: SupabaseClient
  let stranger: SupabaseClient
  let staffUser: SupabaseClient
  let worker: Person
  let fetchAll: typeof import('../src/lib/supabase').fetchAll
  let section: Section
  let partner: Person
  let accounts: Account[]

  const account = (code: string) => accounts.find((a) => a.code === code)!

  function entry(kind: EntryKind, from: string, to: string, paisa: number, personId = '') {
    expect(ENTRY_KINDS[kind].credit(account(from))).toBe(true)
    expect(ENTRY_KINDS[kind].debit(account(to))).toBe(true)
    return {
      p_request_id: crypto.randomUUID(),
      p_entry_date: today(),
      p_section_id: section.id,
      p_memo: `${kind} ${run}`,
      p_lines: buildLines(account(to), account(from), paisa, personId),
    }
  }

  beforeAll(async () => {
    const status = execSync('npx supabase status -o env --workdir .test-stack', { encoding: 'utf8' })
    const value = (name: string) => status.match(new RegExp(`^${name}="?([^"\\r\\n]+)`, 'm'))![1]
    url = value('API_URL')
    anonKey = value('PUBLISHABLE_KEY')
    // This test writes data, so it must never reach a real project.
    expect(new URL(url).hostname).toBe('127.0.0.1')

    const options = { auth: { persistSession: false, autoRefreshToken: false } }
    const admin = createClient(url, value('SECRET_KEY'), options)

    async function signedIn(name: string, role?: 'owner' | 'accountant' | 'staff', person_id?: string) {
      const email = `${name}-${run}@example.test`
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (created.error) throw created.error
      if (role) {
        const profile = await admin.from('profiles').insert({ user_id: created.data.user.id, full_name: name, role, person_id })
        if (profile.error) throw profile.error
      }
      const client = createClient(url, anonKey, options)
      const login = await client.auth.signInWithPassword({ email, password })
      if (login.error) throw login.error
      return client
    }

    owner = await signedIn('owner', 'owner')
    accountant = await signedIn('accountant', 'accountant')
    stranger = await signedIn('stranger')

    // Use the app's own pagination helper, pointed at the local server.
    vi.stubEnv('VITE_SUPABASE_URL', url)
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', anonKey)
    const app = await import('../src/lib/supabase')
    const login = await app.db().auth.signInWithPassword({ email: `owner-${run}@example.test`, password })
    if (login.error) throw login.error
    fetchAll = app.fetchAll

    const added = await owner.from('sections').insert({ name: `E2E ${run}` }).select().single()
    if (added.error) throw added.error
    section = added.data
    const person = await accountant.from('people').insert({ name: `Partner ${run}`, kinds: ['partner'] }).select().single()
    if (person.error) throw person.error
    partner = person.data
    const hired = await accountant.from('people').insert({ name: `Worker ${run}`, kinds: ['staff'] }).select().single()
    if (hired.error) throw hired.error
    worker = hired.data
    staffUser = await signedIn('staff', 'staff', worker.id)
    accounts = await fetchAll<Account>('accounts', ['code'])
  }, 60_000)

  it('posts, retries safely, totals and cancels', async () => {
    const invest = entry('investment', '3000', '1000', 500_000, partner.id)
    const first = await accountant.rpc('post_entry', invest)
    expect(first.error).toBeNull()
    const retry = await accountant.rpc('post_entry', invest)
    expect(retry.data).toBe(first.data)

    const spend = await accountant.rpc('post_entry', entry('loan_taken', '2100', '1010', 200_000, partner.id))
    expect(spend.error).toBeNull()

    const totals = async () => (await fetchAll<AccountBalance>('account_balances', ['section_id', 'account_id']))
      .filter((b) => b.section_id === section.id)
    const net = async (code: string) => {
      const row = (await totals()).find((b) => b.account_id === account(code).id)
      return row ? row.debit - row.credit : 0
    }
    expect(await net('1000')).toBe(500_000)
    expect(await net('2100')).toBe(-200_000)

    const cancel = await accountant.rpc('reverse_entry', { p_entry_id: spend.data, p_reason: 'wrong amount' })
    expect(cancel.error).toBeNull()
    expect(await net('2100')).toBe(0)
    const again = await accountant.rpc('reverse_entry', { p_entry_id: spend.data, p_reason: 'again' })
    expect(again.error?.message).toContain('already cancelled')

    const ledger = await accountant.from('ledger').select('*').eq('section_id', section.id).order('entry_no', { ascending: false })
    expect(ledger.error).toBeNull()
    const rows = ledger.data as LedgerRow[]
    expect(rows).toHaveLength(3)
    expect(rows[0].reverses_no).toBe(rows[1].entry_no)
    expect(rows[1].reversed_by_no).toBe(rows[0].entry_no)
    expect(rows[2].created_by_name).toBe('accountant')

    const people = await fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id'])
    expect(people.filter((b) => b.person_id === partner.id)).toEqual([
      { person_id: partner.id, account_id: account('3000').id, debit: 0, credit: 500_000 },
    ])
  })

  it('takes each opening balance once', async () => {
    const loan = () => accountant.rpc('post_entry', entry('opening_owe', '2100', '3900', 70_000, partner.id))
    expect((await loan()).error).toBeNull()
    expect((await loan()).error?.message).toContain('already entered')
    expect((await accountant.rpc('post_entry', entry('opening_have', '3900', '1000', 90_000))).error).toBeNull()

    const people = await fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id'])
    expect(people.find((b) => b.person_id === partner.id && b.account_id === account('2100').id)?.credit).toBe(70_000)
  })

  it('records a bill, pays it and keeps the supplier due in step', async () => {
    const added = await accountant.from('people').insert({ name: `Supplier ${run}`, kinds: ['supplier'] }).select().single()
    expect(added.error).toBeNull()
    const supplier = added.data as Person
    const args = {
      p_request_id: crypto.randomUUID(),
      p_bill_date: today(),
      p_section_id: section.id,
      p_supplier_id: supplier.id,
      p_bill_ref: `INV-${run}`,
      p_due_date: null,
      p_items: [
        { account_id: account('5000').id, description: 'Rice', quantity: '2.5', unit_price: 3333 },
        { account_id: account('5100').id, description: 'Fan', quantity: '1', unit_price: 50_000 },
      ],
      p_paid: 8333,
      p_money_account_id: account('1000').id,
    }
    const created = await accountant.rpc('create_bill', args)
    expect(created.error).toBeNull()
    expect((await accountant.rpc('create_bill', args)).data).toBe(created.data)

    const open = async () => (await fetchAll<Bill>('bill_list', ['due_date', 'entry_no'], (q) => q.gt('remaining', 0)))
      .find((b) => b.id === created.data)
    expect(await open()).toMatchObject({ total: 58_333, paid: 8333, remaining: 50_000 })
    expect((await open())!.items[0]).toMatchObject({ description: 'Rice', quantity: 2.5, amount: 8333 })

    // Two people paying the same bill at the same moment: one wins, one is refused.
    const pay = (client: SupabaseClient) => client.rpc('pay_bill', {
      p_request_id: crypto.randomUUID(), p_bill_id: created.data, p_entry_date: today(),
      p_money_account_id: account('1000').id, p_amount: 50_000,
    })
    const results = await Promise.all([pay(owner), pay(accountant)])
    expect(results.filter((r) => r.error === null)).toHaveLength(1)
    expect(results.find((r) => r.error)?.error?.message).toContain('more than what remains')
    expect(await open()).toBeUndefined()

    const due = (await fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id']))
      .find((b) => b.person_id === supplier.id)!
    expect(due.credit - due.debit).toBe(0)
  })

  it('totals daily expenses', async () => {
    const spend = await accountant.rpc('post_entry', entry('expense', '1000', '5200', 12_050))
    expect(spend.error).toBeNull()
    const days = await fetchAll<ExpenseDay>('office_expense_days', ['entry_date', 'section_id'], (q) => q.eq('section_id', section.id))
    expect(days).toEqual([{ entry_date: today(), section_id: section.id, total: 12_050 }])
  })

  it('records a salary that only that person can see', async () => {
    const month = `${today().slice(0, 7)}-01`
    const args = {
      p_request_id: crypto.randomUUID(), p_month: month, p_section_id: section.id, p_entry_date: today(),
      p_rows: [{ person_id: worker.id, basic: 1_000_000, bonus: 0, incentive: 50_000, advance: 0 }],
    }
    expect((await accountant.rpc('create_salary_sheet', args)).error).toBeNull()
    expect((await accountant.rpc('create_salary_sheet', args)).data).toBe(1) // retry

    const mine = await staffUser.rpc('my_summary')
    expect(mine.data).toMatchObject({ name: worker.name, salary: [{ month, net: 1_050_000, unpaid: 1_050_000 }] })
    expect((await staffUser.from('profiles').select('full_name')).data).toEqual([{ full_name: 'staff' }])
    expect((await staffUser.rpc('close_books', { p_through: null })).error).not.toBeNull()
    expect((await staffUser.rpc('account_totals', { p_from: month, p_to: today(), p_section_id: null })).data).toEqual([])
    expect((await stranger.rpc('my_summary')).data).toBeNull()
  })

  it('adds loan instalments once, even when retried', async () => {
    const rows = [1, 2].map((n) => ({
      id: crypto.randomUUID(), person_id: partner.id, kind: 'taken', due_date: `2027-0${n}-01`, amount: 35_000,
    }))
    for (let i = 0; i < 2; i++) {
      const saved = await accountant.from('loan_instalments').upsert(rows, { onConflict: 'id', ignoreDuplicates: true })
      expect(saved.error).toBeNull()
    }
    const plan = await fetchAll<Instalment>('loan_schedule', ['due_date'], (q) => q.eq('person_id', partner.id))
    expect(plan.map((p) => p.unpaid)).toEqual([35_000, 35_000])
  })

  it('refuses a future date with a database error code', async () => {
    const bad = { ...entry('investment', '3000', '1000', 100, partner.id), p_entry_date: '2999-01-01' }
    const result = await accountant.rpc('post_entry', bad)
    expect(result.error?.message).toContain('future')
    expect(result.error?.code).toBeTruthy()
  })

  it('does not let anyone edit or add ledger rows directly', async () => {
    for (const client of [owner, accountant]) {
      expect((await client.from('journal_lines').update({ amount: 1 }).neq('amount', 0)).error).not.toBeNull()
      expect((await client.from('journal_entries').delete().neq('memo', '')).error).not.toBeNull()
      expect((await client.from('journal_entries').insert({ memo: 'x' })).error).not.toBeNull()
    }
  })

  it('limits the accountant', async () => {
    expect((await accountant.from('sections').insert({ name: `No ${run}` })).error).not.toBeNull()
    // Changing a user is silently refused: it matches no rows. So look at what is stored, not at the error.
    const roles = async () => (await owner.from('profiles').select('user_id, full_name, role, active').order('user_id')).data
    const before = await roles()
    for (const client of [accountant, staffUser, stranger]) {
      expect((await client.from('profiles').update({ role: 'owner' }).neq('full_name', '').select()).data ?? []).toEqual([])
      expect((await client.from('profiles').update({ active: false }).neq('full_name', '').select()).data ?? []).toEqual([])
    }
    expect(await roles()).toEqual(before)
    expect((await owner.from('accounts').update({ type: 'income' }).eq('code', '1000')).error).not.toBeNull()
  })

  it('lets only an owner create logins and reset passwords', async () => {
    const email = `new-user-${run}@tali.internal`
    const manage = (client: SupabaseClient, body: object) => client.functions.invoke('manage-users', { body })
    const problem = async (response: { error: { context: Response } | null }) => (await response.error!.context.json()).error as string
    const login = (password: string) =>
      createClient(url, anonKey, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password })
    const create = { action: 'create', email, password: 'first-password', full_name: 'New User', role: 'accountant', person_id: null }

    for (const client of [accountant, staffUser, stranger]) expect(await problem(await manage(client, create))).toContain('Only the owner')
    const visitor = await manage(createClient(url, anonKey), create)
    expect(visitor.error!.context.status).toBe(401)

    expect(await problem(await manage(owner, { ...create, password: 'short' }))).toContain('10 characters')
    // Refused by the database, so no login may stay behind: the same email works afterwards.
    expect(await problem(await manage(owner, { ...create, role: 'staff' }))).toContain('profiles_staff_person')
    const made = await manage(owner, create)
    expect(made.error).toBeNull()
    expect(await problem(await manage(owner, create))).toMatch(/already/)

    const first = await login('first-password')
    expect(first.data.user?.user_metadata.must_change_password).toBe(true)
    const users = (await owner.rpc('list_users')).data as { email: string; role: string; last_sign_in_at: string | null }[]
    expect(users.find((u) => u.email === email)).toMatchObject({ role: 'accountant', last_sign_in_at: expect.any(String) })

    const elsewhere = createClient(url, anonKey, { auth: { persistSession: false } })
    await elsewhere.auth.signInWithPassword({ email, password: 'first-password' })
    const reset = { action: 'reset_password', user_id: made.data.user_id, password: 'second-password' }
    expect(await problem(await manage(accountant, reset))).toContain('Only the owner')
    expect((await manage(owner, reset)).error).toBeNull()
    expect((await login('first-password')).error).not.toBeNull()
    expect((await elsewhere.auth.refreshSession()).error).not.toBeNull() // whoever was signed in is out as well
    expect((await login('second-password')).error).toBeNull()
    const log = await owner.from('audit_log').select('action, changed_by').eq('row_id', made.data.user_id).order('id')
    expect(log.data!.map((l) => l.action)).toEqual(['INSERT', 'PASSWORD'])
    expect(log.data!.every((l) => l.changed_by)).toBe(true)

    // Taking access away works at once, also for someone who is still signed in.
    const session = createClient(url, anonKey, { auth: { persistSession: false } })
    await session.auth.signInWithPassword({ email, password: 'second-password' })
    expect((await session.from('accounts').select('code').limit(1)).data).toHaveLength(1)
    expect((await owner.from('profiles').update({ active: false }).eq('user_id', made.data.user_id)).error).toBeNull()
    expect((await session.from('accounts').select('code').limit(1)).data).toEqual([])
  }, 60_000) // the first call starts the function, which downloads its package

  it('buys, sells and never sells the same goods twice', async () => {
    const product = (await accountant.from('products').insert({ name: `Rice ${run}`, unit: 'kg', sale_price: 8000 }).select().single()).data!
    const supplier = (await accountant.from('people').insert({ name: `Mill ${run}`, kinds: ['supplier'] }).select().single()).data!
    const customer = (await accountant.from('people').insert({ name: `Customer ${run}`, kinds: ['customer'] }).select().single()).data!
    const bill = await accountant.rpc('create_bill', {
      p_request_id: crypto.randomUUID(), p_bill_date: today(), p_section_id: section.id, p_supplier_id: supplier.id, p_bill_ref: null,
      p_due_date: null, p_items: [{ product_id: product.id, quantity: '10', unit_price: 5000 }], p_paid: 0, p_money_account_id: null,
    })
    expect(bill.error).toBeNull()

    const sell = (client: SupabaseClient, quantity: string, received: number) => client.rpc('create_sale', {
      p_request_id: crypto.randomUUID(), p_sale_date: today(), p_section_id: section.id, p_customer_id: customer.id, p_due_date: null,
      p_items: [{ product_id: product.id, quantity, unit_price: 8000 }], p_discount: 0,
      p_payments: received ? [{ account_id: account('1000').id, amount: received }] : [],
    })
    const both = await Promise.all([sell(owner, '7', 56_000), sell(accountant, '7', 56_000)])
    expect(both.filter((r) => r.error === null)).toHaveLength(1)
    expect(both.find((r) => r.error)!.error!.message).toContain('Only 3 kg')

    const credit = await sell(accountant, '3', 0)
    const receive = (client: SupabaseClient) => client.rpc('receive_payment', {
      p_request_id: crypto.randomUUID(), p_sale_id: credit.data, p_entry_date: today(), p_money_account_id: account('1010').id, p_amount: 24_000,
    })
    const collected = await Promise.all([receive(owner), receive(accountant)])
    expect(collected.filter((r) => r.error === null)).toHaveLength(1)

    const row = (await accountant.from('sale_list').select('*').eq('id', credit.data).single()).data!
    expect(row).toMatchObject({ total: 24_000, received: 24_000, remaining: 0, cost: 15_000 })
    expect((await accountant.from('product_stock').select('quantity, value').eq('product_id', product.id).single()).data).toEqual({ quantity: 0, value: 0 })
    const report = await accountant.rpc('product_sales', { p_from: today(), p_to: today(), p_section_id: section.id })
    expect(report.data).toEqual([{ product_id: product.id, quantity: 10, amount: 80_000, cost: 50_000 }])

    // Cancelling the purchase and selling the goods at the same moment: never both.
    const again = await accountant.rpc('create_bill', {
      p_request_id: crypto.randomUUID(), p_bill_date: today(), p_section_id: section.id, p_supplier_id: supplier.id, p_bill_ref: null,
      p_due_date: null, p_items: [{ product_id: product.id, quantity: '5', unit_price: 5000 }], p_paid: 0, p_money_account_id: null,
    })
    const entry = (await accountant.from('bills').select('entry_id').eq('id', again.data).single()).data!.entry_id
    const race = await Promise.all([owner.rpc('reverse_entry', { p_entry_id: entry, p_reason: 'race' }), sell(accountant, '5', 0)])
    expect(race.filter((r) => r.error === null)).toHaveLength(1)
    const left = (await accountant.from('product_stock').select('quantity, value').eq('product_id', product.id).maybeSingle()).data
    expect(left ?? { quantity: 0, value: 0 }).toEqual({ quantity: 0, value: 0 })
  })

  it('gives nothing to outsiders', async () => {
    const visitor = createClient(url, anonKey)
    for (const client of [stranger, visitor, staffUser]) {
      for (const table of ['profiles', 'sections', 'people', 'accounts', 'journal_entries', 'ledger', 'account_balances', 'person_balances', 'audit_log', 'bills', 'bill_items', 'bill_payments', 'bill_list', 'office_expense_days', 'loan_instalments', 'loan_schedule', 'salary_slips', 'salary_list', 'meal_days', 'meal_settlements', 'meal_months', 'meal_month_people', 'product_costings', 'person_statement', 'book_closings', 'company', 'products', 'stock_moves', 'live_stock_moves', 'product_stock', 'sales', 'sale_items', 'sale_receipts', 'sale_list', 'account_statement']) {
        // Staff may read their own profile row, checked below.
        if (client === staffUser && table === 'profiles') continue
        const { data } = await client.from(table).select('*').limit(1)
        expect(data ?? [], table).toEqual([])
      }
      const post = await client.rpc('post_entry', entry('investment', '3000', '1000', 100, partner.id))
      expect(post.error).not.toBeNull()
      expect((await client.rpc('list_users')).data ?? []).toEqual([])
      expect((await client.from('stock_counts').select('*')).error).not.toBeNull()
    }
    expect((await visitor.auth.signUp({ email: `new-${run}@example.test`, password })).error).not.toBeNull()
  })
})
