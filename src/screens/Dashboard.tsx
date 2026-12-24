import { CircleCheck, TriangleAlert } from 'lucide-react'
import { addMonths, monthStart } from '../lib/dates'
import { nameOf, Problem } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { link, type Screen } from '../lib/route'
import { db, fetchAll, fetchTotals } from '../lib/supabase'
import type { AccountTotal, Bill, ExpenseDay, Instalment, Master, Sale, Stock } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import FirstSteps from './FirstSteps'
import ProfitChart, { type Month } from './ProfitChart'
import { isLow } from './Stock'

const MONTHS = 6

export default function Dashboard({ master }: { master: Master }) {
  const date = today()
  const first = addMonths(monthStart(date), 1 - MONTHS)

  const { data, error, load } = useLoad(async () => {
    const [sections, months, sales, lateSales, bills, instalments, days, stock] = await Promise.all([
      // One call per section gives this month's movement and, with what came before, today's balances.
      Promise.all(master.sections.map(async (s) => ({ id: s.id, totals: await fetchTotals(monthStart(date), date, s.id) }))),
      db().rpc('monthly_profit', { p_from: first, p_to: date, p_section_id: null }).then(({ data, error }) => {
        if (error) throw error
        return data as Month[]
      }),
      fetchAll<Sale>('sale_list', ['id'], (q) => q.eq('sale_date', date).eq('cancelled', false)),
      fetchAll<Sale>('sale_list', ['id'], (q) => q.not('customer_id', 'is', null).lt('due_date', date).gt('remaining', 0)),
      fetchAll<Bill>('bill_list', ['id'], (q) => q.gt('remaining', 0).lt('due_date', date)),
      fetchAll<Instalment>('loan_schedule', ['due_date', 'id'], (q) => q.gt('unpaid', 0).lte('due_date', date)),
      fetchAll<ExpenseDay>('office_expense_days', ['entry_date', 'section_id'], (q) => q.eq('entry_date', date)),
      fetchAll<Stock>('product_stock', ['section_id', 'product_id']),
    ])
    return { sections, months, sales, lateSales, bills, instalments, days, stock }
  }, [date], master.sections)

  if (error) return <Problem error={error} retry={load} />
  if (!data) return <p>Loading…</p>

  const all: AccountTotal[] = data.sections.flatMap((s) => s.totals)
  if (!all.length) return <FirstSteps />
  /** Balance today, positive on the debit side (money we have or are owed). */
  const balance = (accountId: string) =>
    all.filter((t) => t.account_id === accountId).reduce((sum, t) => sum + t.before + t.debit - t.credit, 0)
  const code = (value: string) => balance(master.accounts.find((a) => a.code === value)!.id)

  const month = data.sections.map((section) => {
    const movement = (type: 'income' | 'expense') =>
      section.totals
        .filter((t) => master.accounts.some((a) => a.id === t.account_id && a.type === type))
        .reduce((sum, t) => sum + (type === 'income' ? t.credit - t.debit : t.debit - t.credit), 0)
    const income = movement('income')
    const expense = movement('expense')
    return { name: nameOf(master.sections, section.id), income, expense, profit: income - expense }
  })
  const total = (key: 'income' | 'expense' | 'profit') => month.reduce((sum, row) => sum + row[key], 0)
  const months = Array.from({ length: MONTHS }, (_, i) => {
    const start = addMonths(first, i)
    return data.months.find((m) => m.month === start) ?? { month: start, income: 0, expense: 0 }
  })

  const money = master.accounts.filter((a) => a.is_money && (a.active || balance(a.id)))
  const add = (list: { remaining: number }[]) => list.reduce((sum, x) => sum + x.remaining, 0)
  const loans = (kind: Instalment['kind']) => data.instalments.filter((i) => i.kind === kind)
  const unpaid = (list: Instalment[]) => list.reduce((sum, i) => sum + i.unpaid, 0)
  const low = data.stock.filter((s) => isLow(s, master.products))

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  const alerts: [show: boolean, text: string, href: string][] = [
    [data.bills.length > 0, `${plural(data.bills.length, 'bill')} overdue: ৳${formatTaka(add(data.bills))}`, link('bills', { view: 'open' })],
    [data.lateSales.length > 0, `${plural(data.lateSales.length, 'customer payment')} overdue: ৳${formatTaka(add(data.lateSales))}`, link('sales', { view: 'open' })],
    [loans('taken').length > 0, `Loan repayments due: ৳${formatTaka(unpaid(loans('taken')))}`, link('people')],
    [loans('given').length > 0, `Loan money to collect: ৳${formatTaka(unpaid(loans('given')))}`, link('people')],
    [low.length > 0, `${plural(low.length, 'product')} running low`, link('stock', { view: 'stock', low: 'yes' })],
    ...money.filter((a) => balance(a.id) < 0).map((a): [boolean, string, string] =>
      [true, `${a.name} is below zero. An income or opening balance may be missing.`, link('reports', { view: 'book', account: a.id })]),
  ]
  const open = alerts.filter(([show]) => show)

  const tile = (label: string, paisa: number, href: string, bad = paisa < 0) => (
    <a key={label} className="tile" href={href}>
      <span>{label}</span>
      <strong className={bad ? 'error' : undefined}>৳{formatTaka(paisa)}</strong>
    </a>
  )
  /** Smaller figures; those that are zero only take up room. */
  const list = (rows: [string, number, Screen, Record<string, string>?][]) => {
    const filled = rows.filter(([, paisa]) => paisa !== 0)
    return filled.length === 0 ? <p>Nothing.</p> : (
      <table>
        <tbody>
          {filled.map(([label, paisa, screen, params]) => (
            <tr key={label}><td><a href={link(screen, params)}>{label}</a></td><td className={paisa < 0 ? 'num error' : 'num'}>৳{formatTaka(paisa)}</td></tr>
          ))}
          <tr><th>Total</th><th className="num">৳{formatTaka(filled.reduce((sum, [, paisa]) => sum + paisa, 0))}</th></tr>
        </tbody>
      </table>
    )
  }

  return (
    <section>
      <p className="chips">
        <a className="button" href={link('sales', { view: 'new' })}>+ Sale</a>
        <a className="button" href={link('bills', { view: 'new' })}>+ Bill</a>
        <a className="button" href={link('daily')}>+ Daily expense</a>
        <a className="button plain" href={link('entry')}>+ Other entry</a>
      </p>

      {open.length > 0 ? (
        <ul className="alerts" aria-label="Needs attention">
          {open.map(([, text, href]) => <li key={text}><TriangleAlert size={18} aria-hidden /> <a href={href}>{text}</a></li>)}
        </ul>
      ) : <p className="ok calm"><CircleCheck size={18} aria-hidden /> Nothing is overdue or running low.</p>}

      <div className="tiles">
        {tile('Money now, all accounts', money.reduce((sum, a) => sum + balance(a.id), 0), link('balances'))}
        {tile(`Sold today (${data.sales.length})`, data.sales.reduce((sum, s) => sum + s.total, 0), link('sales', { view: 'day' }))}
        {tile('Office expense today', data.days.reduce((sum, d) => sum + d.total, 0), link('daily'))}
        {tile(total('profit') < 0 ? 'Loss this month' : 'Profit this month', Math.abs(total('profit')), link('reports'), total('profit') < 0)}
      </div>

      <div className="columns-2">
        <div>
          <h2>Where the money is</h2>
          {list(money.map((a) => [a.name, balance(a.id), 'reports', { view: 'book', account: a.id }]))}
        </div>
        <div>
          <h2>This month by section</h2>
          <table className="stack">
            <thead><tr><th>Section</th><th className="num">Income</th><th className="num">Expense</th><th className="num">Profit</th></tr></thead>
            <tbody>
              {month.map((row) => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td className="num">{formatTaka(row.income)}</td>
                  <td className="num">{formatTaka(row.expense)}</td>
                  <td className={row.profit < 0 ? 'num error' : 'num'}>{formatTaka(row.profit)}</td>
                </tr>
              ))}
              {month.length > 1 && (
                <tr>
                  <th>Total</th>
                  <th className="num">{formatTaka(total('income'))}</th>
                  <th className="num">{formatTaka(total('expense'))}</th>
                  <th className={total('profit') < 0 ? 'num error' : 'num'}>{formatTaka(total('profit'))}</th>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ProfitChart months={months} />

      <div className="columns-2">
        <div>
          <h2>Owed to us, and stock</h2>
          {list([
            ['Customers', code('1500'), 'sales', { view: 'open' }],
            ['Loans given', code('1200'), 'people'],
            ['Staff advances', code('1100'), 'people'],
            ['Goods in stock, at cost', code('1400'), 'stock'],
          ])}
        </div>
        <div>
          <h2>We owe</h2>
          {list([
            ['Suppliers', -code('2000'), 'bills'],
            ['Salary', -code('2300'), 'salary'],
            ['Loans', -code('2100'), 'people'],
            ['Profit share', -code('2200'), 'people'],
            ['Meal deposits', -code('2400'), 'meals'],
          ])}
        </div>
      </div>
    </section>
  )
}
