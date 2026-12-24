import { type FormEvent, useState } from 'react'
import { addMonths, monthEnd } from '../lib/dates'
import { Choose, nameOf, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { cancelEntry, useSave } from '../lib/save'
import { errorText, fetchAll } from '../lib/supabase'
import type { Master, PersonBalance, Slip } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import PayForm from './PayForm'

const PARTS = ['basic', 'bonus', 'incentive', 'advance'] as const
type Part = (typeof PARTS)[number]
const LABELS: Record<Part, string> = {
  basic: 'Salary (৳)', bonus: 'Festival bonus (৳)', incentive: 'Incentive (৳)', advance: 'Advance taken back (৳)',
}

export default function Salary({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const [month, setMonth] = useState(today().slice(0, 7))
  const [sectionId, setSectionId] = useState(sections.length === 1 ? sections[0].id : '')
  const first = `${month}-01`
  const account = (code: string) => master.accounts.find((a) => a.code === code)!

  const { data, error, load, setError } = useLoad(async () => {
    if (!month || !sectionId) return { slips: [], advances: new Map<string, number>() }
    const [slips, balances] = await Promise.all([
      // Recent months give the usual salary; older ones matter only while unpaid.
      fetchAll<Slip>('salary_list', ['month', 'id'], (q) =>
        q.eq('section_id', sectionId).or(`month.gte.${addMonths(first, -6)},unpaid.gt.0`)),
      fetchAll<PersonBalance>('person_balances', ['person_id'], (q) => q.eq('account_id', account('1100').id)),
    ])
    return { slips, advances: new Map(balances.map((b) => [b.person_id, b.debit - b.credit])) }
  }, [month, sectionId])

  async function cancel(slip: Slip) {
    try {
      if (await cancelEntry(slip.entry_id, `salary of ${nameOf(master.people, slip.person_id)}`)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const recorded = data?.slips.filter((s) => s.month === first) ?? []
  const older = data?.slips.filter((s) => s.month !== first && s.unpaid > 0) ?? []
  const missing = master.people.filter((p) =>
    p.active && (p.kinds.includes('staff') || p.kinds.includes('director')) && !recorded.some((s) => s.person_id === p.id))

  const slipCard = (slip: Slip) => (
    <details key={slip.id} className="bill">
      <summary>
        <strong>{nameOf(master.people, slip.person_id)}</strong>
        <span className="num">৳{formatTaka(slip.net)}</span>
        <small>{slip.month.slice(0, 7)} · {slip.unpaid === 0 ? 'Paid' : `To pay ৳${formatTaka(slip.unpaid)}`}</small>
      </summary>
      <table>
        <tbody>
          {PARTS.filter((part) => slip[part] > 0).map((part) => (
            <tr key={part}>
              <td>{LABELS[part].replace(' (৳)', '')}</td>
              <td className="num">{part === 'advance' && '−'}{formatTaka(slip[part])}</td>
            </tr>
          ))}
          <tr><th>Net salary</th><td className="num">{formatTaka(slip.net)}</td></tr>
        </tbody>
      </table>
      {/* key: the form starts again with the new remaining amount after each payment */}
      {slip.unpaid > 0 && (
        <PayForm
          key={slip.unpaid}
          title={`Pay ${nameOf(master.people, slip.person_id)}`}
          remaining={slip.unpaid}
          master={master}
          request={(date, moneyId, paisa) => ['post_entry', {
            p_entry_date: date,
            p_section_id: slip.section_id,
            p_memo: `Salary paid: ${nameOf(master.people, slip.person_id)}`,
            p_lines: [
              { account_id: account('2300').id, person_id: slip.person_id, amount: paisa },
              { account_id: moneyId, person_id: null, amount: -paisa },
            ],
          }]}
          done={load}
        />
      )}
      <button className="plain" onClick={() => cancel(slip)}>Cancel salary</button>
    </details>
  )

  const toPay = [...recorded, ...older].reduce((sum, s) => sum + s.unpaid, 0)
  return (
    <section>
      <div className="narrow fields">
        <label>
          Month
          <input type="month" value={month} max={today().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} required />
        </label>
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
      </div>
      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      {!sectionId || !month ? <p>Choose a month and section.</p> : !data ? !error && <p>Loading…</p> : (
        <>
          <p><strong>To pay: ৳{formatTaka(toPay)}</strong></p>
          {recorded.map(slipCard)}
          {older.length > 0 && <><h2>Unpaid from other months</h2>{older.map(slipCard)}</>}
          {missing.length > 0 && (
            <Sheet
              key={`${month}${sectionId}${missing.map((p) => p.id).join()}`}
              month={month}
              sectionId={sectionId}
              people={missing.map((p) => ({
                id: p.id,
                name: p.name,
                owes: data.advances.get(p.id) ?? 0,
                usual: data.slips.findLast((s) => s.person_id === p.id && s.month < first)?.basic ?? 0,
              }))}
              done={load}
            />
          )}
          {missing.length === 0 && recorded.length === 0 && <p>Add people with the type "staff" or "director" in Setup first.</p>}
        </>
      )}
    </section>
  )
}

type SheetProps = {
  month: string
  sectionId: string
  people: { id: string; name: string; owes: number; usual: number }[]
  done: () => Promise<void>
}

function Sheet({ month, sectionId, people, done }: SheetProps) {
  const lastDay = monthEnd(`${month}-01`)
  const [date, setDate] = useState(lastDay < today() ? lastDay : today())
  const [rows, setRows] = useState(() => people.map((p) => ({
    ...p, basic: p.usual ? formatTaka(p.usual) : '', bonus: '', incentive: '', advance: '',
  })))
  const { busy, result, save, refuse } = useSave()

  const value = (text: string) => (text.trim() ? parseTaka(text) : 0)
  const net = (row: (typeof rows)[number]) =>
    (value(row.basic) ?? 0) + (value(row.bonus) ?? 0) + (value(row.incentive) ?? 0) - (value(row.advance) ?? 0)
  const filled = rows.filter((row) => PARTS.some((part) => row[part].trim()))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!filled.length) return refuse('Enter a salary for at least one person')
    const bad = filled.find((row) => PARTS.some((part) => value(row[part]) === null))
    if (bad) return refuse(`${bad.name}: enter valid amounts, for example 12000`)
    const ok = await save(
      'create_salary_sheet',
      {
        p_month: `${month}-01`,
        p_section_id: sectionId,
        p_entry_date: date,
        p_rows: filled.map((row) => ({
          person_id: row.id, basic: value(row.basic), bonus: value(row.bonus), incentive: value(row.incentive), advance: value(row.advance),
        })),
      },
      'Saved',
    )
    if (ok) await done()
  }

  return (
    <form onSubmit={submit} className="narrow">
      <h2>Record salary for {month}</h2>
      <small>Leave a person empty to skip them. This records what they earned; pay it afterwards from the list.</small>
      <label>
        Entry date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      {rows.map((row) => (
        <fieldset key={row.id}>
          <legend>{row.name}</legend>
          <div className="pair">
            {PARTS.filter((part) => part !== 'advance' || row.owes > 0).map((part) => (
              <label key={part}>
                {LABELS[part]}
                <input
                  inputMode="decimal"
                  value={row[part]}
                  onChange={(e) => setRows(rows.map((r) => (r.id === row.id ? { ...r, [part]: e.target.value } : r)))}
                />
              </label>
            ))}
          </div>
          <small>
            Net ৳{formatTaka(net(row))}
            {row.owes > 0 && ` · advance still to return ৳${formatTaka(row.owes)}`}
          </small>
        </fieldset>
      ))}
      <p><strong>{filled.length} people, total ৳{formatTaka(filled.reduce((sum, row) => sum + net(row), 0))}</strong></p>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save salary sheet'}</button>
    </form>
  )
}
