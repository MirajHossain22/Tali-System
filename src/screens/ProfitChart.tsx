import { axisTicks } from '../lib/chart'
import { showMonth } from '../lib/dates'
import { formatTaka, shortTaka } from '../lib/money'

export type Month = { month: string; income: number; expense: number }

export default function ProfitChart({ months }: { months: Month[] }) {
  const ticks = axisTicks(Math.max(...months.flatMap((m) => [m.income, m.expense])))
  const top = ticks[ticks.length - 1]
  if (!top) return <p>The chart appears after the first income or expense.</p>
  const height = (paisa: number) => ({ height: `${(Math.max(paisa, 0) / top) * 100}%` })

  return (
    <figure className="chart">
      <figcaption>
        <strong>Income and expense, last {months.length} months (৳)</strong>
        <span className="legend"><span><i className="income" /> Income</span><span><i className="expense" /> Expense</span></span>
      </figcaption>
      <div className="plot">
        {ticks.map((t) => <div key={t} className="gridline" style={{ bottom: `${(t / top) * 100}%` }}><span>{shortTaka(t)}</span></div>)}
        <div className="months">
          {months.map((m) => (
            <div
              key={m.month} className="month" tabIndex={0} role="img"
              aria-label={`${showMonth(m.month)}: income ${formatTaka(m.income)}, expense ${formatTaka(m.expense)}, profit ${formatTaka(m.income - m.expense)}`}
            >
              <div className="bar income" style={height(m.income)} />
              <div className="bar expense" style={height(m.expense)} />
              <div className="tip">
                <strong>{showMonth(m.month)}</strong>
                <span><i className="income" /> Income <b>{formatTaka(m.income)}</b></span>
                <span><i className="expense" /> Expense <b>{formatTaka(m.expense)}</b></span>
                <span>{m.income < m.expense ? 'Loss' : 'Profit'} <b>{formatTaka(Math.abs(m.income - m.expense))}</b></span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="month-names" aria-hidden>{months.map((m) => <span key={m.month}>{showMonth(m.month).slice(0, 3)}</span>)}</div>
      <details>
        <summary>Show as a table</summary>
        <table className="stack">
          <thead><tr><th>Month</th><th className="num">Income</th><th className="num">Expense</th><th className="num">Profit</th></tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{showMonth(m.month)}</td>
                <td className="num">{formatTaka(m.income)}</td>
                <td className="num">{formatTaka(m.expense)}</td>
                <td className={m.income < m.expense ? 'num error' : 'num'}>{formatTaka(m.income - m.expense)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
