import { useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { showDate } from '../lib/dates'
import { Chips, Choose, nameOf, Problem } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { useView } from '../lib/route'
import { cancelEntry } from '../lib/save'
import { errorText, fetchAll, fetchLatest, type Query } from '../lib/supabase'
import type { Bill, Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import NewBill from './NewBill'
import PayForm from './PayForm'

const PAGE = 50
const VIEWS = { open: 'To pay', all: 'All bills', new: '+ New bill' }

function status(bill: Bill) {
  if (bill.cancelled) return 'Cancelled'
  if (bill.remaining === 0) return 'Paid'
  const paid = bill.paid > 0 ? 'Part paid' : 'Unpaid'
  if (!bill.due_date) return paid
  return bill.due_date < today() ? `${paid} · OVERDUE since ${showDate(bill.due_date)}` : `${paid} · due ${showDate(bill.due_date)}`
}

export default function Bills({ master, reload }: { master: Master; reload: () => Promise<void> }) {
  const [view, setView] = useView('bills', ['open', 'all', 'new'] as const)
  return (
    <section>
      <Chips label="Show" views={VIEWS} view={view} set={setView} />
      {view === 'new' ? <NewBill master={master} reload={reload} /> : <BillList key={view} view={view} master={master} />}
    </section>
  )
}

function BillList({ view, master }: { view: 'open' | 'all'; master: Master }) {
  const [sectionId, setSectionId] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const { data: bills, error, load, setError } = useLoad(() => {
    const inSection = (q: Query) => (sectionId ? q.eq('section_id', sectionId) : q)
    return view === 'open'
      // Every unpaid bill, soonest due date first, so the total below is complete.
      ? fetchAll<Bill>('bill_list', ['due_date', 'entry_no'], (q) => inSection(q.gt('remaining', 0)))
      : fetchLatest<Bill>('bill_list', limit, inSection)
  }, [sectionId], limit)

  async function cancel(entryId: string, label: string) {
    try {
      if (await cancelEntry(entryId, label)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const late = (bills ?? []).filter((b) => b.remaining > 0 && b.due_date && b.due_date < today())
  const sum = (list: Bill[]) => formatTaka(list.reduce((total, b) => total + b.remaining, 0))

  return (
    <>
      <div className="filters no-print">
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
      </div>
      <Problem error={error} retry={load} />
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
              #{bill.entry_no}{bill.bill_ref && ` · ${bill.bill_ref}`} · {showDate(bill.bill_date)} · {status(bill)}
            </small>
          </summary>
          <table>
            <thead><tr><th>Item</th><th className="num">Qty × price</th><th className="num">Amount (৳)</th></tr></thead>
            <tbody>
              {bill.items.map((item, i) => (
                <tr key={i}>
                  <td>{item.description}<br /><small>{nameOf(master.accounts, item.account_id)}</small></td>
                  <td className="num wrap">{item.quantity} × {formatTaka(item.unit_price)}</td>
                  <td className="num">{formatTaka(item.amount)}</td>
                </tr>
              ))}
              <tr><th colSpan={2}>Total</th><td className="num">{formatTaka(bill.total)}</td></tr>
              {bill.payments.map((p) => (
                <tr key={p.entry_id}>
                  <td colSpan={2}>
                    Paid {showDate(p.entry_date)} from {nameOf(master.accounts, p.account_id)} (#{p.entry_no})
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
      {view === 'open' && bills && bills.length > 0 && (
        <p>
          <button className="plain" onClick={() => downloadCsv(`To pay ${today()}`, [
            ['Bill', 'Date', 'Section', 'Supplier', 'Bill number', 'Due date', 'Total', 'Paid', 'To pay'],
            ...bills.map((b) => [b.entry_no, b.bill_date, nameOf(master.sections, b.section_id), nameOf(master.people, b.supplier_id), b.bill_ref,
              b.due_date, takaCell(b.total), takaCell(b.paid), takaCell(b.remaining)]),
          ])}>Excel (CSV)</button>
        </p>
      )}
    </>
  )
}
