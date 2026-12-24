import { monthStart } from '../lib/dates'
import { nameOf } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { fetchAll, fetchTotals } from '../lib/supabase'
import type { AccountTotal, Bill, ExpenseDay, Instalment, Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'

export type DashboardLink = 'Balances' | 'Bills' | 'Salary' | 'People' | 'Meals' | 'Profit share' | 'Daily expense' | 'Reports'

type Props = { master: Master; open: (screen: DashboardLink) => void }

export default function Dashboard({ master, open }: Props) {
  const date = today()
  const { data, error, load } = useLoad(async () => {
    const [sections, bills, instalments, days] = await Promise.all([
      // One call per section gives this month's movement and, with what came before, today's balances.
      Promise.all(master.sections.map(async (s) => ({ id: s.id, totals: await fetchTotals(monthStart(date), date, s.id) }))),
      fetchAll<Bill>('bill_list', ['due_date', 'entry_no'], (q) => q.gt('remaining', 0).lt('due_date', date)),
      fetchAll<Instalment>('loan_schedule', ['due_date', 'id'], (q) => q.gt('unpaid', 0).lte('due_date', date)),
      fetchAll<ExpenseDay>('office_expense_days', ['entry_date', 'section_id'], (q) => q.eq('entry_date', date)),
    ])
    return { sections, bills, instalments, days }
  }, [master.sections, date])

  if (error) return <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>
  if (!data) return <p>Loading…</p>

  const all: AccountTotal[] = data.sections.flatMap((s) => s.totals)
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

  const tile = (label: string, paisa: number, screen: DashboardLink) => (
    <button key={label} className="tile" onClick={() => open(screen)}>
      <span>{label}</span>
      <strong className={paisa < 0 ? 'error' : undefined}>৳{formatTaka(paisa)}</strong>
    </button>
  )

  return (
    <section>
      <h2>Money now</h2>
      <div className="tiles">
        {master.accounts.filter((a) => a.is_money).map((a) => tile(a.name, balance(a.id), 'Balances'))}
      </div>

      <h2>This month</h2>
      <table>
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
          <tr>
            <th>Total</th>
            <th className="num">{formatTaka(total('income'))}</th>
            <th className="num">{formatTaka(total('expense'))}</th>
            <th className={total('profit') < 0 ? 'num error' : 'num'}>{formatTaka(total('profit'))}</th>
          </tr>
        </tbody>
      </table>
      <p><button className="plain" onClick={() => open('Reports')}>Full report</button></p>

      <h2>Needs attention</h2>
      <div className="tiles">
        {tile(`Overdue bills (${data.bills.length})`, data.bills.reduce((sum, b) => sum + b.remaining, 0), 'Bills')}
        {tile('Loan repayments due', data.instalments.filter((i) => i.kind === 'taken').reduce((sum, i) => sum + i.unpaid, 0), 'People')}
        {tile('Loan collections due', data.instalments.filter((i) => i.kind === 'given').reduce((sum, i) => sum + i.unpaid, 0), 'People')}
        {tile('Office expense today', data.days.reduce((sum, d) => sum + d.total, 0), 'Daily expense')}
      </div>

      <h2>We owe</h2>
      <div className="tiles">
        {tile('Suppliers', -code('2000'), 'Bills')}
        {tile('Salary', -code('2300'), 'Salary')}
        {tile('Loans', -code('2100'), 'People')}
        {tile('Profit share', -code('2200'), 'Profit share')}
        {tile('Meal deposits', -code('2400'), 'Meals')}
      </div>

      <h2>Owed to us</h2>
      <div className="tiles">
        {tile('Loans given', code('1200'), 'People')}
        {tile('Staff advances', code('1100'), 'People')}
      </div>
    </section>
  )
}
