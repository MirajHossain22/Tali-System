import { useCallback, useEffect, useRef, useState } from 'react'
import { nameOf } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { cancelEntry } from '../lib/save'
import { errorText, fetchAll, fetchLatest } from '../lib/supabase'
import type { Bill, Master } from '../lib/types'
import NewBill from './NewBill'
import PayForm from './PayForm'

const PAGE = 50

function status(bill: Bill) {
  if (bill.cancelled) return 'Cancelled'
  if (bill.remaining === 0) return 'Paid'
  const paid = bill.paid > 0 ? 'Part paid' : 'Unpaid'
  if (!bill.due_date) return paid
  return bill.due_date < today() ? `${paid} · OVERDUE since ${bill.due_date}` : `${paid} · due ${bill.due_date}`
}

export default function Bills({ master }: { master: Master }) {
  const [view, setView] = useState<'open' | 'all' | 'new'>('open')
  const [sectionId, setSectionId] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [bills, setBills] = useState<Bill[]>()
  const [error, setError] = useState('')
  const latest = useRef(0)

  const load = useCallback(async () => {
    const run = ++latest.current
    if (view === 'new') return
    try {
      const found = view === 'open'
        // Every unpaid bill, soonest due date first, so the total below is complete.
        ? await fetchAll<Bill>('bill_list', ['due_date', 'entry_no'], (q) =>
            sectionId ? q.gt('remaining', 0).eq('section_id', sectionId) : q.gt('remaining', 0))
        : await fetchLatest<Bill>('bill_list', limit, sectionId)
      if (run !== latest.current) return // a newer filter has taken over
      setBills(found)
      setError('')
    } catch (e) {
      if (run !== latest.current) return
      setBills(undefined)
      setError(errorText(e))
    }
  }, [view, sectionId, limit])

  useEffect(() => {
    void load()
  }, [load])

  async function cancel(entryId: string, label: string) {
    try {
      if (await cancelEntry(entryId, label)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  function show(next: typeof view) {
    setBills(undefined)
    setError('')
    setView(next)
  }

  const late = (bills ?? []).filter((b) => b.remaining > 0 && b.due_date && b.due_date < today())
  const sum = (list: Bill[]) => formatTaka(list.reduce((total, b) => total + b.remaining, 0))

  return (
    <section>
      <div className="chips" role="group" aria-label="Show">
        <button aria-pressed={view === 'open'} onClick={() => show('open')}>To pay</button>
        <button aria-pressed={view === 'all'} onClick={() => show('all')}>All bills</button>
        <button aria-pressed={view === 'new'} onClick={() => show('new')}>+ New bill</button>
      </div>
      {view === 'new' ? <NewBill master={master} /> : (
        <>
          <label className="narrow">
            Section
            <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              <option value="">All sections</option>
              {master.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
          {!bills && !error && <p>Loading…</p>}
          {bills && view === 'open' && bills.length > 0 && (
            <p>
              <strong>To pay: ৳{sum(bills)}</strong>
              {late.length > 0 && <span className="error"> · Overdue: ৳{sum(late)}</span>}
            </p>
          )}
          {bills?.length === 0 && <p>{view === 'open' ? 'Nothing to pay.' : 'No bills yet.'}</p>}
          {bills?.map((bill) => (
            <details key={bill.id} className={bill.cancelled ? 'bill void' : 'bill'}>
              <summary>
                <strong>{nameOf(master.people, bill.supplier_id)}</strong>
                <span className="num">৳{formatTaka(bill.remaining || bill.total)}</span>
                <small className={late.includes(bill) ? 'error' : undefined}>
                  #{bill.entry_no}{bill.bill_ref && ` · ${bill.bill_ref}`} · {bill.bill_date} · {status(bill)}
                </small>
              </summary>
              <table>
                <thead><tr><th>Item</th><th className="num">Qty × price</th><th className="num">Amount (৳)</th></tr></thead>
                <tbody>
                  {bill.items.map((item, i) => (
                    <tr key={i}>
                      <td>{item.description}<br /><small>{nameOf(master.accounts, item.account_id)}</small></td>
                      <td className="num">{item.quantity} × {formatTaka(item.unit_price)}</td>
                      <td className="num">{formatTaka(item.amount)}</td>
                    </tr>
                  ))}
                  <tr><th colSpan={2}>Total</th><td className="num">{formatTaka(bill.total)}</td></tr>
                  {bill.payments.map((p) => (
                    <tr key={p.entry_id}>
                      <td colSpan={2}>
                        Paid {p.entry_date} from {nameOf(master.accounts, p.account_id)} (#{p.entry_no})
                        <div>
                          <button className="plain" onClick={() => cancel(p.entry_id, `payment #${p.entry_no} of ৳${formatTaka(p.amount)}`)}>
                            Cancel payment
                          </button>
                        </div>
                      </td>
                      <td className="num">−{formatTaka(p.amount)}</td>
                    </tr>
                  ))}
                  {!bill.cancelled && <tr><th colSpan={2}>Remaining</th><td className="num">{formatTaka(bill.remaining)}</td></tr>}
                </tbody>
              </table>
              <p><small>{nameOf(master.sections, bill.section_id)}</small></p>
              {/* key: the form starts again with the new remaining amount after each payment */}
              {bill.remaining > 0 && (
                <PayForm
                  key={bill.remaining}
                  title={`Pay bill #${bill.entry_no}`}
                  remaining={bill.remaining}
                  master={master}
                  request={(date, moneyId, paisa) =>
                    ['pay_bill', { p_bill_id: bill.id, p_entry_date: date, p_money_account_id: moneyId, p_amount: paisa }]}
                  done={load}
                />
              )}
              {!bill.cancelled && bill.paid === 0 && (
                <button className="plain" onClick={() => cancel(bill.entry_id, `bill #${bill.entry_no}`)}>Cancel bill</button>
              )}
            </details>
          ))}
          {view === 'all' && bills?.length === limit && <button onClick={() => setLimit(limit + PAGE)}>Show older</button>}
        </>
      )}
    </section>
  )
}
