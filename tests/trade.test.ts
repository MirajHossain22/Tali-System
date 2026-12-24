// Users, company details, products, stock and sales.
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { account, ACCOUNTANT, as, cancelEntry, db, newPerson, one, OWNER, post, section, setup, staff, STRANGER } from './pg'

beforeAll(setup)

type Item = { product?: string; name?: string; qty: number; price: number }
type Sale = {
  id: string; entry_id: string; total: number; received: number; remaining: number; cost: number; cancelled: boolean
  due_date: string | null; receipts: { entry_id: string; amount: number }[]
}

const newProduct = async (name: string, unit = 'kg') =>
  (await one<{ id: string }>('insert into products (name, unit) values ($1, $2) returning id', [name, unit])).id

async function stockOf(product: string, where = section) {
  const row = await one<{ quantity: string; value: number }>(
    'select quantity, value from product_stock where product_id = $1 and section_id = $2', [product, where])
  return row ? [Number(row.quantity), row.value] : [0, 0]
}

const balance = async (code: string) =>
  Number((await one<{ net: number }>(
    'select coalesce(sum(debit - credit), 0) as net from account_balances where account_id = $1', [account[code]])).net)

async function buy(items: Item[], over: { supplier: string; date?: string; paid?: number; request?: string; section?: string }) {
  const row = await one<{ id: string }>('select create_bill($1, $2, $3, $4, null, null, $5, $6, $7) as id', [
    over.request ?? randomUUID(), over.date ?? '2026-02-01', over.section ?? section, over.supplier,
    JSON.stringify(items.map((i) => ({
      product_id: i.product ?? null, account_id: i.product ? null : account['5100'], description: i.name, quantity: i.qty, unit_price: i.price,
    }))),
    over.paid ?? 0, over.paid ? account['1000'] : null,
  ])
  return (await one<{ entry_id: string }>('select entry_id from bill_list where id = $1', [row.id])).entry_id
}

async function sell(items: Item[], over: {
  customer?: string; date?: string; due?: string; discount?: number; paid?: [code: string, amount: number][]; request?: string; section?: string
} = {}) {
  const row = await one<{ id: string }>('select create_sale($1, $2, $3, $4, $5, $6, $7, $8) as id', [
    over.request ?? randomUUID(), over.date ?? '2026-02-05', over.section ?? section, over.customer ?? null, over.due ?? null,
    JSON.stringify(items.map((i) => ({ product_id: i.product ?? null, description: i.name, quantity: i.qty, unit_price: i.price }))),
    over.discount ?? 0, JSON.stringify((over.paid ?? []).map(([code, amount]) => ({ account_id: account[code], amount }))),
  ])
  return row.id
}
const sale = (id: string) => one<Sale>('select * from sale_list where id = $1', [id])
const receive = async (id: string, amount: number, request = randomUUID(), into = '1000') =>
  (await one<{ id: string }>('select receive_payment($1, $2, $3, $4, $5) as id', [request, id, '2026-02-20', account[into], amount])).id

async function count(rows: [product: string, quantity: number, cost?: number][], over: {
  opening?: boolean; date?: string; request?: string; note?: string; section?: string
} = {}) {
  const row = await one<{ id: string | null }>('select record_stock_count($1, $2, $3, $4, $5, $6) as id', [
    over.request ?? randomUUID(), over.section ?? section, over.date ?? '2026-02-28', over.opening ?? false, over.note ?? null,
    JSON.stringify(rows.map(([product_id, quantity, unit_cost]) => ({ product_id, quantity, unit_cost: unit_cost ?? null }))),
  ])
  return row.id
}

describe('users and company', () => {
  it('lets only the owner manage profiles', async () => {
    const person = await one<{ id: string }>(`insert into people (name, kinds) values ('New hire', '{staff}') returning id`).catch(() => null)
    expect(person).toBeTruthy() // written as the test administrator
    const add = `insert into profiles (user_id, full_name, role, person_id) values ('${STRANGER}', 'New hire', 'staff', '${person!.id}')`
    await as(ACCOUNTANT)
    await expect(db.exec(add)).rejects.toThrow(/row-level security/)
    expect((await db.query('select * from list_users()')).rows).toHaveLength(0)
    await expect(db.query('select log_password_reset($1)', [OWNER])).rejects.toThrow(/Only the owner/)
    expect((await db.query(`update profiles set role = 'owner' where user_id = '${ACCOUNTANT}'`)).affectedRows).toBe(0)

    await as(OWNER)
    await db.exec(add)
    const users = (await db.query<{ email: string; role: string }>('select * from list_users()')).rows
    expect(users.map((u) => [u.email, u.role])).toEqual([
      ['owner@x.test', 'owner'], ['accountant@x.test', 'accountant'], ['stranger@x.test', 'staff']])
    await db.query('select log_password_reset($1)', [STRANGER])
    const log = await one<{ changed_by: string; new_row: object }>(`select changed_by, new_row from audit_log where action = 'PASSWORD'`)
    expect(log).toMatchObject({ changed_by: OWNER, new_row: { full_name: 'New hire' } })
    await db.exec(`update profiles set active = false where user_id = '${STRANGER}'`)
  })

  it('always keeps an active owner', async () => {
    await as(OWNER)
    await expect(db.exec(`update profiles set active = false where user_id = '${OWNER}'`)).rejects.toThrow(/At least one owner/)
    await expect(db.exec(`update profiles set role = 'accountant' where user_id = '${OWNER}'`)).rejects.toThrow(/At least one owner/)
    await db.exec(`update profiles set role = 'owner' where user_id = '${ACCOUNTANT}'`)
    await db.exec(`update profiles set role = 'accountant' where user_id = '${ACCOUNTANT}'`)
  })

  it('has one set of company details that only the owner changes', async () => {
    await as(ACCOUNTANT)
    expect((await db.query(`update company set name = 'X'`)).affectedRows).toBe(0)
    await expect(db.exec(`insert into company (name) values ('Second')`)).rejects.toThrow(/permission denied/)
    await as(OWNER)
    await db.exec(`update company set address = 'Dhaka'`)
    expect(await one('select name, address from company')).toEqual({ name: 'Rtmart', address: 'Dhaka' })
    await as(STRANGER)
    expect((await db.query('select * from company')).rows).toHaveLength(0)
  })

  it('does not switch off an account the app needs', async () => {
    await as(OWNER)
    await expect(db.exec(`update accounts set active = false where code = '2000'`)).rejects.toThrow(/cannot be switched off/)
    await db.exec(`update accounts set active = false where code = '5600'`)
    await db.exec(`update accounts set active = true where code = '5600'`)
  })
})

it('spreads a very large discount without running out of digits', async () => {
  await as(ACCOUNTANT)
  const id = await sell([{ name: 'Land', qty: 1, price: 10_000_000_000 }], { date: '2025-03-01', discount: 1_000_000_000, paid: [['1000', 9_000_000_000]] })
  const report = async () => (await db.query(`select * from product_sales('2025-03-01', '2025-03-01', null)`)).rows
  expect(await report()).toEqual([{ product_id: null, quantity: '1.000', amount: 9_000_000_000, cost: 0 }])
  await cancelEntry((await sale(id)).entry_id)
  expect(await report()).toEqual([])
})

it('checks the role once per query in every read rule', async () => {
  const { rows } = await db.query(`select policyname from pg_policies
    where schemaname = 'public' and cmd = 'SELECT' and qual = '(my_role() IS NOT NULL)'`)
  expect(rows).toEqual([])
})

describe('products and stock', () => {
  let supplier: string
  beforeAll(async () => {
    await as(ACCOUNTANT)
    supplier = await newPerson('Wholesaler', 'supplier')
  })

  it('buys into stock and sells at the average cost', async () => {
    const rice = await newProduct('Rice')
    await buy([{ product: rice, qty: 10, price: 5000 }], { supplier })
    await buy([{ product: rice, qty: 20, price: 6500 }, { name: 'Broom', qty: 1, price: 9000 }], { supplier })
    expect(await stockOf(rice)).toEqual([30, 180_000])
    expect(await balance('1400')).toBe(180_000)

    const id = await sell([{ product: rice, qty: 7, price: 8000 }], { paid: [['1000', 56_000]] })
    expect(await sale(id)).toMatchObject({ total: 56_000, received: 56_000, remaining: 0, cost: 42_000 })
    expect(await stockOf(rice)).toEqual([23, 138_000])
    expect(await balance('5010')).toBe(42_000)

    // The last goods take the rest of the value, so nothing is left behind by rounding.
    const all = await sell([{ product: rice, qty: 22.999, price: 8000 }], { paid: [['1000', 183_992]] })
    expect((await stockOf(rice))[0]).toBe(0.001)
    await sell([{ product: rice, qty: 0.001, price: 8000 }], { paid: [['1000', 8]] })
    expect(await stockOf(rice)).toEqual([0, 0])
    expect(await balance('1400')).toBe(0)

    await cancelEntry((await sale(all)).entry_id)
    expect((await stockOf(rice))[0]).toBe(22.999)
  })

  it('takes the exact total of an item from the paper bill', async () => {
    const eggs = await newProduct('Eggs', 'pcs')
    const bill = async (items: object[]) => (await one<{ id: string }>('select create_bill($1, $2, $3, $4, null, null, $5, 0, null) as id',
      [randomUUID(), '2026-02-01', section, supplier, JSON.stringify(items)])).id
    const id = await bill([
      { product_id: eggs, quantity: 7, amount: 10_000 },
      { account_id: account['5100'], description: 'Screws', quantity: 1000, amount: 500 },
    ])
    const saved = await one<{ total: number; items: { unit_price: number; amount: number }[] }>('select * from bill_list where id = $1', [id])
    expect(saved.total).toBe(10_500)
    expect(saved.items.map((i) => [i.unit_price, i.amount])).toEqual([[1429, 10_000], [1, 500]])
    expect(await stockOf(eggs)).toEqual([7, 10_000])

    for (const wrong of [{ quantity: 7, amount: 0 }, { quantity: 7, amount: 10.5 }, { quantity: 0, amount: 100 }, { quantity: 7 }, { amount: 100 }]) {
      await expect(bill([{ product_id: eggs, ...wrong }])).rejects.toThrow(/Every item needs/)
    }
  })

  it('names a product item after the product and ignores the account that was sent', async () => {
    const tea = await newProduct('Tea bag', 'box')
    const entry = await buy([{ product: tea, name: 'something else', qty: 2, price: 100 }], { supplier })
    const row = await one<{ items: object[] }>('select items from bill_list where entry_id = $1', [entry])
    expect(row.items).toEqual([{ account_id: account['1400'], product_id: tea, description: 'Tea bag', quantity: 2, unit_price: 100, amount: 200 }])
    await expect(buy([{ product: randomUUID(), qty: 1, price: 100 }], { supplier })).rejects.toThrow(/active product/)
  })

  it('refuses to sell more than there is, in the section that has it', async () => {
    const oil = await newProduct('Oil', 'litre')
    await buy([{ product: oil, qty: 5, price: 100 }], { supplier })
    const cash: [string, number][] = [['1000', 1200]]
    await expect(sell([{ product: oil, qty: 6, price: 200 }], { paid: cash })).rejects.toThrow(/Only 5 litre of "Oil"/)
    await expect(sell([{ product: oil, qty: 3, price: 200 }, { product: oil, qty: 3, price: 200 }], { paid: cash })).rejects.toThrow(/Only 5/)
    const other = (await one<{ id: string }>(`select id from sections where name = 'Section 2'`)).id
    await expect(sell([{ product: oil, qty: 1, price: 200 }], { paid: [['1000', 200]], section: other })).rejects.toThrow(/Only 0/)
    expect(await stockOf(oil)).toEqual([5, 500])
  })

  it('does not cancel a purchase whose goods are already sold', async () => {
    const salt = await newProduct('Salt')
    const wrong = await buy([{ product: salt, qty: 10, price: 100 }], { supplier })
    await sell([{ product: salt, qty: 4, price: 200 }], { paid: [['1000', 800]] })
    await expect(cancelEntry(wrong)).rejects.toThrow(/already sold or used/)
    expect(await stockOf(salt)).toEqual([6, 600])
    // The corrected bill first, then the wrong one can go.
    await buy([{ product: salt, qty: 10, price: 120 }], { supplier })
    await cancelEntry(wrong)
    expect(await stockOf(salt)).toEqual([6, 800])
  })

  it('takes opening stock once per section and product', async () => {
    const soap = await newProduct('Soap', 'pcs')
    const flour = await newProduct('Flour')
    const before = await balance('3900')
    const request = randomUUID()
    const id = await count([[soap, 40, 2500], [flour, 12.5, 4000]], { opening: true, request })
    expect(await count([[soap, 40, 2500], [flour, 12.5, 4000]], { opening: true, request })).toBe(id)
    expect(await stockOf(soap)).toEqual([40, 100_000])
    expect(await stockOf(flour)).toEqual([12.5, 50_000])
    expect(await balance('3900')).toBe(before - 150_000)
    await expect(count([[soap, 1, 2500]], { opening: true })).rejects.toThrow(/already entered/)
    await expect(count([[await newProduct('No cost'), 1]], { opening: true })).rejects.toThrow(/costs/)
    await cancelEntry(id!)
    expect(await stockOf(soap)).toEqual([0, 0])
    await count([[soap, 41, 2500]], { opening: true })
    expect(await stockOf(soap)).toEqual([41, 102_500])
  })

  it('posts only the differences of a count', async () => {
    const [a, b, c] = [await newProduct('Count A'), await newProduct('Count B'), await newProduct('Count C')]
    await buy([{ product: a, qty: 10, price: 100 }, { product: b, qty: 10, price: 100 }, { product: c, qty: 4, price: 300 }], { supplier })
    const [stock, loss] = [await balance('1400'), await balance('5020')]
    // One more of A and one less of B: no money in total, but both changes are recorded.
    const id = await count([[a, 11], [b, 9], [c, 4]], { note: 'mixed up' })
    expect(await one('select memo from journal_entries where id = $1', [id])).toEqual({ memo: 'Stock count (mixed up): Count A +1, Count B -1' })
    expect([await stockOf(a), await stockOf(b), await stockOf(c)]).toEqual([[11, 1100], [9, 900], [4, 1200]])
    await count([[b, 0]], { note: 'damaged' })
    expect(await stockOf(b)).toEqual([0, 0])
    expect([await balance('1400'), await balance('5020')]).toEqual([stock - 900, loss + 900])
    expect(await count([[a, 11]])).toBeNull()
    await expect(count([[b, 3]])).rejects.toThrow(/costs/)
    await count([[b, 3, 150]])
    expect(await stockOf(b)).toEqual([3, 450])
  })

  it('compares a count with the books of that day', async () => {
    const p = await newProduct('Dated')
    await buy([{ product: p, qty: 10, price: 100 }], { supplier, date: '2026-02-01' })
    await sell([{ product: p, qty: 4, price: 200 }], { date: '2026-02-20', paid: [['1000', 800]] })
    await count([[p, 9]], { date: '2026-02-10' }) // one was missing before the sale
    expect(await stockOf(p)).toEqual([5, 500])
    await expect(count([[p, 0]], { date: '2026-02-10' })).rejects.toThrow(/Only 5/)
  })

  it('keeps the stock account equal to the stock', async () => {
    await expect(post([['1400', 100], ['1000', -100]])).rejects.toThrow(/Stock changes only through/)
    await expect(post([['1400', 100], ['3900', -100]])).rejects.toThrow(/Stock changes only through/)
    const total = await one<{ value: number }>('select sum(value)::bigint as value from product_stock')
    expect(await balance('1400')).toBe(total.value)
  })

  it('keeps a product that still has stock', async () => {
    const p = await newProduct('Leftover')
    const entry = await buy([{ product: p, qty: 1, price: 100 }], { supplier })
    await expect(db.query('update products set active = false where id = $1', [p])).rejects.toThrow(/still stock/)
    await cancelEntry(entry)
    await db.query('update products set active = false where id = $1', [p])
    await expect(buy([{ product: p, qty: 1, price: 100 }], { supplier })).rejects.toThrow(/active product/)
    await expect(newProduct(' leftover ')).rejects.toThrow(/products_name_key/)
  })

  it.each<[string, [number, number?], RegExp]>([
    ['a negative count', [-1], /zero or more/],
    ['too many decimals', [1.0001], /zero or more/],
    ['a cost of zero', [1, 0], /whole paisa/],
    ['a fraction of a paisa', [1, 1.5], /whole paisa/],
  ])('refuses %s', async (_name, [quantity, cost], message) => {
    const p = (await one<{ id: string }>(`select id from products where name = 'Rice'`)).id
    await expect(count([[p, quantity, cost]])).rejects.toThrow(message)
    await expect(count([[p, 1], [p, 2]])).rejects.toThrow(/once/)
    await expect(count([[p, 1]], { date: '2999-01-01' })).rejects.toThrow(/future/)
  })
})

describe('sales', () => {
  let customer: string
  let product: string
  beforeAll(async () => {
    await as(ACCOUNTANT)
    customer = await newPerson('Customer A', 'customer')
    product = await newProduct('Biscuit', 'pcs')
    await buy([{ product, qty: 1000, price: 100 }], { supplier: await newPerson('Biscuit maker', 'supplier') })
  })

  it('sells on credit, collects later and keeps the customer due in step', async () => {
    const due = async () => Number((await one<{ due: number }>(
      'select coalesce(sum(debit - credit), 0) as due from person_balances where person_id = $1', [customer])).due)
    const sales = await balance('4000')
    const id = await sell([{ product, qty: 10, price: 150 }, { name: 'Delivery', qty: 1, price: 500 }], {
      customer, discount: 100, due: '2026-03-01', paid: [['1000', 400], ['1020', 500]],
    })
    expect(await sale(id)).toMatchObject({ total: 1900, received: 900, remaining: 1000, cost: 1000 })
    expect(await due()).toBe(1000)
    expect(await balance('4000')).toBe(sales - 1900) // after the discount

    await expect(receive(id, 1001)).rejects.toThrow(/more than what remains/)
    const request = randomUUID()
    const first = await receive(id, 1000, request)
    expect(await receive(id, 1000, request)).toBe(first) // even though nothing remains now
    expect(await sale(id)).toMatchObject({ received: 1900, remaining: 0 })
    expect(await due()).toBe(0)
  })

  it('needs the whole amount from a walk-in customer', async () => {
    await expect(sell([{ product, qty: 1, price: 150 }], { paid: [['1000', 149]] })).rejects.toThrow(/Choose a customer/)
    const cash = await balance('1000')
    const id = await sell([{ product, qty: 2, price: 150 }], { paid: [['1000', 100], ['1010', 200]] })
    expect(await sale(id)).toMatchObject({ received: 300, remaining: 0, cancelled: false })
    expect((await sale(id)).receipts).toHaveLength(2)
    expect(await balance('1000')).toBe(cash + 100)
    // The money is part of the sale, so cancelling the sale returns it too.
    await cancelEntry((await sale(id)).entry_id)
    expect(await balance('1000')).toBe(cash)
    expect(await sale(id)).toMatchObject({ cancelled: true, remaining: 0 })
  })

  it.each<[string, Item[], Parameters<typeof sell>[1], RegExp]>([
    ['no items', [], {}, /1 and 100 items/],
    ['a blank name', [{ name: ' ', qty: 1, price: 100 }], {}, /needs a name/],
    ['a zero quantity', [{ name: 'Repair', qty: 0, price: 100 }], {}, /quantity/],
    ['a discount as large as the total', [{ name: 'Repair', qty: 1, price: 100 }], { discount: 100 }, /discount/],
    ['a negative discount', [{ name: 'Repair', qty: 1, price: 100 }], { discount: -1 }, /discount/],
    ['more money than the total', [{ name: 'Repair', qty: 1, price: 100 }], { paid: [['1000', 101]] }, /more than the total/],
    ['money into an expense', [{ name: 'Repair', qty: 1, price: 100 }], { paid: [['5200', 100]] }, /cash, bank/],
    ['the same account twice', [{ name: 'Repair', qty: 1, price: 100 }], { paid: [['1000', 50], ['1000', 50]] }, /once for each/],
    ['a due date before the sale', [{ name: 'Repair', qty: 1, price: 100 }], { due: '2026-02-04' }, /due date/],
    ['a future date', [{ name: 'Repair', qty: 1, price: 100 }], { date: '2999-01-01', paid: [['1000', 100]] }, /future/],
  ])('refuses %s', async (_name, items, over, message) => {
    const before = await one('select count(*)::int as n from journal_entries')
    const named = _name.includes('due date')
    await expect(sell(items, named ? { ...over, customer } : over)).rejects.toThrow(message)
    expect(await one('select count(*)::int as n from journal_entries')).toEqual(before) // nothing half saved
  })

  it('refuses someone who is not a customer', async () => {
    await expect(sell([{ name: 'Repair', qty: 1, price: 100 }], { customer: staff })).rejects.toThrow(/right type/)
  })

  it('saves a retried sale once, even after the stock has changed', async () => {
    const request = randomUUID()
    const over = { request, customer, paid: [['1000', 100]] as [string, number][] }
    const id = await sell([{ product, qty: 1, price: 150 }], over)
    await sell([{ product, qty: 1, price: 150 }], { paid: [['1000', 150]] })
    expect(await sell([{ product, qty: 1, price: 150 }], over)).toBe(id)
    await expect(sell([{ product, qty: 2, price: 150 }], over)).rejects.toThrow(/different entry/)
  })

  it('cancels the receipts before the sale', async () => {
    const id = await sell([{ product, qty: 5, price: 200 }], { customer, paid: [['1000', 1000]] })
    const row = await sale(id)
    await expect(cancelEntry(row.entry_id)).rejects.toThrow(/Cancel the receipts first/)
    await cancelEntry(row.receipts[0].entry_id)
    expect(await sale(id)).toMatchObject({ received: 0, remaining: 1000 })
    const [quantity] = await stockOf(product)
    await cancelEntry(row.entry_id)
    expect((await stockOf(product))[0]).toBe(quantity + 5)
    await expect(receive(id, 1)).rejects.toThrow(/cancelled/)
  })

  it('stops a sale being collected again outside the Sales screen', async () => {
    const other = await newPerson('Customer B', 'customer')
    await post([['1500', 300, other], ['3900', -300]]) // an old due without a sale
    await sell([{ product, qty: 1, price: 500 }], { customer: other })
    await expect(post([['1000', 301], ['1500', -301, other]])).rejects.toThrow(/unpaid sales/)
    await post([['1000', 300], ['1500', -300, other]]) // exactly the old due
    await expect(post([['1000', 1], ['1500', -1, other]])).rejects.toThrow(/unpaid sales/)
  })

  it('reports what each product brought in, with the discount spread over the items', async () => {
    const [a, b] = [await newProduct('Report A'), await newProduct('Report B')]
    await count([[a, 10, 100], [b, 10, 100]], { opening: true, date: '2026-04-01' })
    const day = { date: '2026-04-10' }
    await sell([{ product: a, qty: 2, price: 300 }, { product: b, qty: 1, price: 400 }], { ...day, discount: 100, paid: [['1000', 900]] })
    const wrong = await sell([{ product: a, qty: 1, price: 300 }], { ...day, paid: [['1000', 300]] })
    await cancelEntry((await sale(wrong)).entry_id)
    await sell([{ name: 'Repair', qty: 1, price: 50 }], { ...day, paid: [['1000', 50]] })
    const rows = (await db.query<{ product_id: string; quantity: string; amount: number; cost: number }>(
      `select * from product_sales('2026-04-01', '2026-04-30', null)`)).rows
    expect(rows.find((r) => r.product_id === a)).toMatchObject({ quantity: '2.000', amount: 540, cost: 200 })
    expect(rows.find((r) => r.product_id === b)).toMatchObject({ quantity: '1.000', amount: 360, cost: 100 })
    expect(rows.find((r) => r.product_id === null)).toMatchObject({ amount: 50, cost: 0 })
    expect((await db.query(`select * from monthly_profit('2026-04-01', '2026-04-30', $1)`, [section])).rows)
      .toEqual([{ month: expect.any(Date), income: 950, expense: 300 }])
  })

  it('is closed to outsiders and cannot be edited', async () => {
    const tables = ['products', 'stock_moves', 'live_stock_moves', 'product_stock', 'sales', 'sale_items', 'sale_receipts', 'sale_list', 'account_statement']
    await as(STRANGER)
    for (const table of tables) expect((await db.query(`select * from ${table}`)).rows, table).toHaveLength(0)
    expect((await db.query(`select * from product_sales('2026-01-01', '2026-12-31', null)`)).rows).toHaveLength(0)
    await expect(sell([{ name: 'Repair', qty: 1, price: 100 }])).rejects.toThrow(/permission/)
    await expect(count([[product, 1]])).rejects.toThrow(/permission/)
    await expect(newProduct('Mine')).rejects.toThrow(/row-level security/)
    await as(null)
    for (const table of tables) await expect(db.query(`select * from ${table}`), table).rejects.toThrow(/permission denied/)
    await expect(sell([{ name: 'Repair', qty: 1, price: 100 }])).rejects.toThrow(/permission denied/)
    await as(OWNER)
    await expect(db.exec('update sale_items set quantity = 1')).rejects.toThrow(/permission denied/)
    await expect(db.exec('insert into stock_moves values (gen_random_uuid(), gen_random_uuid(), 1, 1)')).rejects.toThrow(/permission denied/)
    await expect(db.query('select * from stock_counts')).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    for (const table of ['sale_receipts', 'stock_moves', 'sale_items']) {
      await expect(db.exec(`delete from ${table}`), table).rejects.toThrow(/cannot be changed/)
    }
  })
})
