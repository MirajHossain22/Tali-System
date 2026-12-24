import { showMonth } from '../lib/dates'
import { Problem } from '../lib/fields'
import { formatTaka } from '../lib/money'
import { db } from '../lib/supabase'
import type { Summary } from '../lib/types'
import { useLoad } from '../lib/useLoad'

/** The only screen a staff login has. The database returns nothing but their own records. */
export default function MyRecords() {
  const { data, error, load } = useLoad(async () => {
    const { data, error } = await db().rpc('my_summary')
    if (error) throw error
    return data as Summary
  }, [])

  if (error) return <Problem error={error} retry={load} />
  if (!data) return <p>Loading…</p>
  return (
    <section>
      <h2>My salary</h2>
      {data.advance > 0 && <p>Advance still to return: ৳{formatTaka(data.advance)}</p>}
      {data.salary.length === 0 ? <p>No salary recorded yet.</p> : (
        <table>
          <thead><tr><th>Month</th><th className="num">Net (৳)</th><th className="num">Still to get</th></tr></thead>
          <tbody>
            {data.salary.map((s) => (
              <tr key={s.month + s.section}>
                <td>
                  {showMonth(s.month)}<br />
                  <small>
                    {s.section} · salary {formatTaka(s.basic)}
                    {s.bonus > 0 && ` · bonus ${formatTaka(s.bonus)}`}
                    {s.incentive > 0 && ` · incentive ${formatTaka(s.incentive)}`}
                    {s.advance > 0 && ` · advance −${formatTaka(s.advance)}`}
                  </small>
                </td>
                <td className="num">{formatTaka(s.net)}</td>
                <td className="num">{s.unpaid ? formatTaka(s.unpaid) : 'Paid'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>My meals</h2>
      <p>Meal deposit left: <span className={data.meal_deposit < 0 ? 'error' : undefined}>৳{formatTaka(data.meal_deposit)}</span></p>
      {data.meals.length === 0 ? <p>No meals recorded yet.</p> : (
        <table>
          <thead><tr><th>Month</th><th className="num">Meals</th><th className="num">Charged (৳)</th></tr></thead>
          <tbody>
            {data.meals.map((m) => (
              <tr key={m.month + m.section}>
                <td>{showMonth(m.month)}<br /><small>{m.section}</small></td>
                <td className="num">{m.meals}</td>
                <td className="num">{m.charged === null ? 'Not settled' : formatTaka(m.charged)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
