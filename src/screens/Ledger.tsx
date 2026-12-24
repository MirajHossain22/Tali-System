import { useEffect, useState } from 'react'
import { showDate } from '../lib/dates'
import { Choose, nameOf, Problem } from '../lib/fields'
import { formatTaka, latinDigits } from '../lib/money'
import { cancelEntry } from '../lib/save'
import { errorText, fetchLatest } from '../lib/supabase'
import type { LedgerRow, Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'

const PAGE = 50

export default function Ledger({ master }: { master: Master }) {
  const [typed, setTyped] = useState('')
  const [text, setText] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [limit, setLimit] = useState(PAGE)

  // Search a moment after the last key, not at every key.
  useEffect(() => {
    const timer = setTimeout(() => setText(latinDigits(typed.trim())), 300)
    return () => clearTimeout(timer)
  }, [typed])

  const { data: rows, error, load, setError } = useLoad(
    () => fetchLatest<LedgerRow>('ledger', limit, (q) => {
      if (sectionId) q = q.eq('section_id', sectionId)
      if (from) q = q.gte('entry_date', from)
      if (to) q = q.lte('entry_date', to)
      if (/^#?\d+$/.test(text)) return q.eq('entry_no', Number(text.replace('#', '')))
      return text ? q.ilike('memo', `%${text.replace(/[\\%_*]/g, '\\$&')}%`) : q
    }), [text, from, to, sectionId], limit)

  async function cancel(row: LedgerRow) {
    try {
      if (await cancelEntry(row.id, `entry #${row.entry_no} "${row.memo}"`)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const filtered = Boolean(text || from || to || sectionId)
  return (
    <section>
      <div className="filters no-print">
        <label>Description or entry number<input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
      </div>
      <Problem error={error} retry={load} />
      {!rows && !error && <p>Loading…</p>}
      {rows?.length === 0 && <p>{filtered ? 'Nothing found.' : 'No entries yet.'}</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr><th>No. / Date</th><th>Details</th><th className="num">Amount (৳)</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const void_ = row.reversed_by_no !== null || row.reverses_no !== null
              const total = row.lines.reduce((sum, l) => sum + Math.max(l.amount, 0), 0)
              return (
                <tr key={row.id} className={void_ ? 'void' : undefined}>
                  <td className="date">#{row.entry_no}<br /><small>{showDate(row.entry_date)}</small></td>
                  <td>
                    <strong>{row.memo}</strong>
                    {row.lines.map((l, i) => (
                      <div key={i}>
                        {l.amount > 0 ? 'To' : 'From'} {nameOf(master.accounts, l.account_id)}
                        {l.person_id && ` — ${nameOf(master.people, l.person_id)}`}
                        {row.lines.length > 2 && ` ৳${formatTaka(Math.abs(l.amount))}`}
                      </div>
                    ))}
                    <small>
                      {nameOf(master.sections, row.section_id)} · by {row.created_by_name ?? 'unknown'}
                      {row.reversed_by_no !== null && ` · cancelled by #${row.reversed_by_no}`}
                      {row.reverses_no !== null && ` · cancels #${row.reverses_no}`}
                    </small>
                  </td>
                  <td className="num">
                    {formatTaka(total)}
                    {!void_ && <div><button className="plain" onClick={() => cancel(row)}>Cancel</button></div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {rows?.length === limit && <button onClick={() => setLimit(limit + PAGE)}>Show older</button>}
    </section>
  )
}
