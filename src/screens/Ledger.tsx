import { useCallback, useEffect, useRef, useState } from 'react'
import { formatTaka } from '../lib/money'
import { db, errorText } from '../lib/supabase'
import type { LedgerRow, Master } from '../lib/types'

const PAGE = 50

export default function Ledger({ master }: { master: Master }) {
  const [rows, setRows] = useState<LedgerRow[]>([])
  const [sectionId, setSectionId] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const latest = useRef(0)

  const load = useCallback(async () => {
    const run = ++latest.current
    setLoading(true)
    try {
      const found: LedgerRow[] = []
      // The API caps one response, so read older entries in further requests.
      while (found.length < limit) {
        let query = db().from('ledger').select('*').order('entry_no', { ascending: false }).limit(limit - found.length)
        if (sectionId) query = query.eq('section_id', sectionId)
        if (found.length) query = query.lt('entry_no', found[found.length - 1].entry_no)
        const { data, error } = await query
        if (error) throw error
        if (!data.length) break
        found.push(...(data as LedgerRow[]))
      }
      if (run !== latest.current) return // a newer filter has taken over
      setRows(found)
      setError('')
    } catch (e) {
      if (run !== latest.current) return
      setRows([])
      setError(errorText(e))
    }
    setLoading(false)
  }, [sectionId, limit])

  useEffect(() => {
    void load()
  }, [load])

  const name = (list: { id: string; name: string }[], id: string | null) => list.find((x) => x.id === id)?.name ?? ''

  async function cancel(row: LedgerRow) {
    const reason = window.prompt(`Cancel entry #${row.entry_no} "${row.memo}"? Type the reason:`)?.trim()
    if (!reason) return
    try {
      const { error } = await db().rpc('reverse_entry', { p_entry_id: row.id, p_reason: reason })
      if (error) throw error
      await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <section>
      <label className="narrow">
        Section
        <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">All sections</option>
          {master.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      <div className="scroll">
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
                  <td>#{row.entry_no}<br /><small>{row.entry_date}</small></td>
                  <td>
                    <strong>{row.memo}</strong>
                    {row.lines.map((l, i) => (
                      <div key={i}>
                        {l.amount > 0 ? 'To' : 'From'} {name(master.accounts, l.account_id)}
                        {l.person_id && ` — ${name(master.people, l.person_id)}`}
                      </div>
                    ))}
                    <small>
                      {name(master.sections, row.section_id)} · by {row.created_by_name ?? 'unknown'}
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
      </div>
      {loading ? <p>Loading…</p> : rows.length === 0 && <p>No entries yet.</p>}
      {!loading && rows.length === limit && (
        <button onClick={() => setLimit(limit + PAGE)}>Show older</button>
      )}
    </section>
  )
}
