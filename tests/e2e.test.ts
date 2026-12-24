// End to end against local Supabase: `npx supabase start`, then `npm run test:e2e`.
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
    const status = execSync('npx supabase status -o env', { encoding: 'utf8' })
    const value = (name: string) => status.match(new RegExp(`^${name}="?([^"\\r\\n]+)`, 'm'))![1]
    url = value('API_URL')
    anonKey = value('ANON_KEY')
    // This test writes data, so it must never reach a real project.
    expect(new URL(url).hostname).toBe('127.0.0.1')

    const options = { auth: { persistSession: false, autoRefreshToken: false } }
    const admin = createClient(url, value('SERVICE_ROLE_KEY'), options)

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
    expect((await accountant.from('profiles').update({ role: 'owner' }).neq('full_name', '')).error).not.toBeNull()
    expect((await owner.from('accounts').update({ type: 'income' }).eq('code', '1000')).error).not.toBeNull()
  })

  it('gives nothing to outsiders', async () => {
    const visitor = createClient(url, anonKey)
    for (const client of [stranger, visitor, staffUser]) {
      for (const table of ['profiles', 'sections', 'people', 'accounts', 'journal_entries', 'ledger', 'account_balances', 'person_balances', 'audit_log', 'bills', 'bill_items', 'bill_payments', 'bill_list', 'office_expense_days', 'loan_instalments', 'loan_schedule', 'salary_slips', 'salary_list', 'meal_days', 'meal_settlements', 'meal_months', 'meal_month_people', 'product_costings', 'person_statement', 'book_closings']) {
        // Staff may read their own profile row, checked below.
        if (client === staffUser && table === 'profiles') continue
        const { data } = await client.from(table).select('*').limit(1)
        expect(data ?? [], table).toEqual([])
      }
      const post = await client.rpc('post_entry', entry('investment', '3000', '1000', 100, partner.id))
      expect(post.error).not.toBeNull()
    }
    expect((await visitor.auth.signUp({ email: `new-${run}@example.test`, password })).error).not.toBeNull()
  })
})
