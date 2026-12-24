import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Choose, nameOf, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { cancelEntry, useSave } from '../lib/save'
import { errorText, fetchAll } from '../lib/supabase'
import type { ExpenseDay, LedgerRow, Master } from '../lib/types'

/** First day of the month after the one `date` is in. */
function nextMonth(date: string) {
  const [year, month] = date.split('-').map(Number)
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
}

export default function Daily({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const moneyAccounts = master.accounts.filter((a) => a.active && a.is_money)
  // Codes 5200-5299 are office expenses; categories added in Setup get these codes too.
  const office = master.accounts.filter((a) => a.code >= '5200' && a.code <= '5299')

  const [date, setDate] = useState(today)
  const [sectionId, setSectionId] = useState('')
  const [moneyId, setMoneyId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const { busy, result, save, refuse } = useSave()

  const [data, setData] = useState<{ rows: LedgerRow[]; days: ExpenseDay[] }>()
  const [error, setError] = useState('')
  const latest = useRef(0)

  const load = useCallback(async () => {
    const run = ++latest.current
    if (!date) return
    try {
      const [rows, days] = await Promise.all([
        fetchAll<LedgerRow>('ledger', ['entry_no'], (q) => q.eq('entry_date', date)),
        fetchAll<ExpenseDay>('office_expense_days', ['entry_date', 'section_id'], (q) =>
          q.gte('entry_date', `${date.slice(0, 7)}-01`).lt('entry_date', nextMonth(date))),
      ])
      if (run !== latest.current) return // a newer date has taken over
      setData({ rows, days })
      setError('')
    } catch (e) {
      if (run !== latest.current) return
      setData(undefined)
      setError(errorText(e))
    }
  }, [date])

  useEffect(() => {
    void load()
  }, [load])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const category = office.find((a) => a.id === categoryId)
    const paisa = parseTaka(amount)
    if (!category) return refuse('Choose what the money was spent on')
    if (paisa === null) return refuse('Enter a valid amount, for example 120.50')
    const memo = note.trim() || category.name
    const saved = await save(
      'post_entry',
      {
        p_entry_date: date,
        p_section_id: sectionId,
        p_memo: memo,
        p_lines: [
          { account_id: category.id, person_id: null, amount: paisa },
          { account_id: moneyId, person_id: null, amount: -paisa },
        ],
      },
      `Saved ৳${formatTaka(paisa)}: ${memo}`,
    )
    if (!saved) return
    setAmount('')
    setNote('')
    await load()
  }

  async function cancel(row: LedgerRow) {
    try {
      if (await cancelEntry(row.id, `"${row.memo}"`)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const inSection = (row: { section_id: string }) => !sectionId || row.section_id === sectionId
  const spent = (data?.rows ?? []).filter(inSection).flatMap((row) => {
    if (row.reverses_no !== null || row.reversed_by_no !== null) return []
    const lines = row.lines.filter((l) => office.some((a) => a.id === l.account_id))
    return lines.length ? [{ row, lines, total: lines.reduce((sum, l) => sum + l.amount, 0) }] : []
  })
  const totals = new Map<string, number>()
  for (const day of (data?.days ?? []).filter(inSection)) {
    totals.set(day.entry_date, (totals.get(day.entry_date) ?? 0) + day.total)
  }
  const month = [...totals].sort().reverse()

  return (
    <section>
      <form onSubmit={submit} className="narrow">
        <label>
          Date
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        <Choose label="Paid from" value={moneyId} list={moneyAccounts} set={setMoneyId} />
        <div className="chips" role="group" aria-label="Spent on">
          {office.filter((a) => a.active).map((a) => (
            <button key={a.id} type="button" aria-pressed={a.id === categoryId} onClick={() => setCategoryId(a.id)}>{a.name}</button>
          ))}
        </div>
        <label>
          Amount (৳)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
        <label>
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
        </label>
        <Result result={result} />
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>

      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      {data && date && (
        <>
          <h2>{date}: ৳{formatTaka(totals.get(date) ?? 0)}</h2>
          {spent.length === 0 ? <p>No office expenses on this day.</p> : (
            <table>
              <thead><tr><th>Details</th><th className="num">Amount (৳)</th></tr></thead>
              <tbody>
                {spent.map(({ row, lines, total }) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.memo}</strong><br />
                      <small>
                        {lines.map((l) => nameOf(master.accounts, l.account_id)).join(', ')} · {nameOf(master.sections, row.section_id)}
                        {' '}· by {row.created_by_name ?? 'unknown'}
                      </small>
                    </td>
                    <td className="num">
                      {formatTaka(total)}
                      <div><button className="plain" onClick={() => cancel(row)}>Cancel</button></div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h2>Month {date.slice(0, 7)}: ৳{formatTaka(month.reduce((sum, [, total]) => sum + total, 0))}</h2>
          <table>
            <thead><tr><th>Day</th><th className="num">Total (৳)</th></tr></thead>
            <tbody>
              {month.map(([day, total]) => (
                <tr key={day}>
                  <td><button className="plain" onClick={() => setDate(day)}>{day}</button></td>
                  <td className="num">{formatTaka(total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
