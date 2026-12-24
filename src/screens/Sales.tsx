import { useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { showDate } from '../lib/dates'
import { Chips, Choose, nameOf, Problem } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { link, useRoute, useView } from '../lib/route'
import { cancelEntry } from '../lib/save'
import { errorText, fetchAll, fetchLatest, type Query } from '../lib/supabase'
import type { Master, Sale } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import Invoice from './Invoice'
import NewSale from './NewSale'
import PayForm from './PayForm'

const PAGE = 50
const VIEWS = { new: '+ New sale', day: 'One day', open: 'To collect', all: 'All sales' }
type View = keyof typeof VIEWS

export default function Sales({ master, reload }: { master: Master; reload: () => Promise<void> }) {
  const [view, setView] = useView<View | 'invoice'>('sales', ['new', 'day', 'open', 'all', 'invoice'])
  const { params } = useRoute()
  return (
    <section>
      <Chips label="Show" views={VIEWS} view={view as View} set={setView} />
      {view === 'new' ? <NewSale master={master} reload={reload} />
        : view === 'invoice' ? <Invoice id={params.get('id') ?? ''} master={master} />
        : <SaleList key={view} view={view} master={master} />}
    </section>
  )
}

function status(sale: Sale) {
  if (sale.cancelled) return 'Cancelled'
  if (sale.remaining === 0) return 'Paid'
  const paid = sale.received > 0 ? 'Part paid' : 'Not paid'
  if (!sale.due_date) return paid
  return sale.due_date < today() ? `${paid} · OVERDUE since ${showDate(sale.due_date)}` : `${paid} · due ${showDate(sale.due_date)}`
}

const customerOf = (sale: Sale, master: Master) => nameOf(master.people, sale.customer_id) || 'Walk-in customer'

export function saleRows(sales: Sale[], master: Master) {
  return [
    ['Sale', 'Date', 'Section', 'Customer', 'Items', 'Discount', 'Total', 'Received', 'Still due', 'Status'],
    ...sales.map((s) => [
      s.entry_no, s.sale_date, nameOf(master.sections, s.section_id), customerOf(s, master),
      s.items.map((i) => `${i.quantity} ${i.description}`).join(', '),
      takaCell(s.discount), takaCell(s.total), takaCell(s.received), takaCell(s.remaining), status(s),
    ]),
  ]
}

function SaleList({ view, master }: { view: 'day' | 'open' | 'all'; master: Master }) {
  const [sectionId, setSectionId] = useState('')
  const [date, setDate] = useState(today)
  const [limit, setLimit] = useState(PAGE)

  const { data: sales, error, load, setError } = useLoad(async () => {
    const inSection = (q: Query) => (sectionId ? q.eq('section_id', sectionId) : q)
    if (view === 'all') return fetchLatest<Sale>('sale_list', limit, inSection)
    // Only a named customer can owe money. Every unpaid sale is read, so the totals are complete.
    if (view === 'open') {
      return fetchAll<Sale>('sale_list', ['due_date', 'entry_no'], (q) => inSection(q.not('customer_id', 'is', null).gt('remaining', 0)))
    }
    return date ? (await fetchAll<Sale>('sale_list', ['entry_no'], (q) => inSection(q.eq('sale_date', date)))).reverse() : []
  }, [sectionId, date], limit)

  async function cancel(entryId: string, label: string) {
    try {
      if (await cancelEntry(entryId, label)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const live = (sales ?? []).filter((s) => !s.cancelled)
  const late = live.filter((s) => s.remaining > 0 && s.due_date && s.due_date < today())
  const sum = (list: Sale[], key: 'total' | 'received' | 'remaining') => list.reduce((total, s) => total + s[key], 0)
  const into = (accountId: string) =>
    live.flatMap((s) => s.receipts).filter((r) => r.account_id === accountId).reduce((total, r) => total + r.amount, 0)

  return (
    <>
      <div className="filters no-print">
        {view === 'day' && <label>Date<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>}
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
      </div>
      <Problem error={error} retry={load} />
      {!sales && !error && <p>Loading…</p>}

      {view === 'day' && live.length > 0 && (
        <div className="tiles">
          <div className="tile"><span>Sold ({live.length} sales)</span><strong>৳{formatTaka(sum(live, 'total'))}</strong></div>
          {master.accounts.filter((a) => a.is_money && into(a.id) > 0).map((a) => (
            <div key={a.id} className="tile"><span>Received in {a.name}</span><strong>৳{formatTaka(into(a.id))}</strong></div>
          ))}
          <div className="tile"><span>Still due</span><strong>৳{formatTaka(sum(live, 'remaining'))}</strong></div>
        </div>
      )}
      {view === 'open' && live.length > 0 && (
        <p>
          <strong>To collect: ৳{formatTaka(sum(live, 'remaining'))}</strong>
          {late.length > 0 && <span className="error"> · Overdue: ৳{formatTaka(sum(late, 'remaining'))}</span>}
        </p>
      )}
      {sales?.length === 0 && <p>{view === 'open' ? 'Nobody owes you for a sale.' : view === 'day' ? 'No sales on this day.' : 'No sales yet.'}</p>}

      {sales?.map((sale) => (
        <details key={sale.id} className={sale.cancelled ? 'bill void' : 'bill'}>
          <summary>
            <strong>{customerOf(sale, master)}</strong>
            <span className="num">৳{formatTaka(view === 'open' ? sale.remaining : sale.total)}</span>
            <small className={late.includes(sale) ? 'error' : undefined}>
              #{sale.entry_no} · {showDate(sale.sale_date)} · {status(sale)}{sale.remaining > 0 && view !== 'open' && ` ৳${formatTaka(sale.remaining)}`}
              {' '}· {sale.items.map((i) => i.description).join(', ')}
            </small>
          </summary>
          <table>
            <thead><tr><th>Item</th><th className="num">Qty × price</th><th className="num">Amount (৳)</th></tr></thead>
            <tbody>
              {sale.items.map((item, i) => (
                <tr key={i}>
                  <td>{item.description}</td>
                  <td className="num wrap">{item.quantity} × {formatTaka(item.unit_price)}</td>
                  <td className="num">{formatTaka(item.amount)}</td>
                </tr>
              ))}
              {sale.discount > 0 && <tr><td colSpan={2}>Discount</td><td className="num">−{formatTaka(sale.discount)}</td></tr>}
              <tr><th colSpan={2}>Total</th><th className="num">{formatTaka(sale.total)}</th></tr>
              {sale.receipts.map((r) => (
                <tr key={r.entry_id + r.account_id}>
                  <td colSpan={2}>
                    Received {showDate(r.entry_date)} in {nameOf(master.accounts, r.account_id)}
                    {r.entry_id !== sale.entry_id && (
                      <div>
                        <button className="plain" onClick={() => cancel(r.entry_id, `receipt #${r.entry_no} of ৳${formatTaka(r.amount)}`)}>
                          Cancel receipt
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="num">−{formatTaka(r.amount)}</td>
                </tr>
              ))}
              {!sale.cancelled && <tr><th colSpan={2}>Still due</th><th className="num">{formatTaka(sale.remaining)}</th></tr>}
            </tbody>
          </table>
          <p>
            <small>
              {nameOf(master.sections, sale.section_id)}
              {sale.cost > 0 && ` · goods cost ৳${formatTaka(sale.cost)}, profit ৳${formatTaka(sale.total - sale.cost)}`}
            </small>
          </p>
          {/* key: the form starts again with the new remaining amount after each receipt */}
          {sale.remaining > 0 && (
            <PayForm
              key={sale.remaining}
              receive
              title={`Receive money for sale #${sale.entry_no}`}
              remaining={sale.remaining}
              master={master}
              request={(date, moneyId, paisa) =>
                ['receive_payment', { p_sale_id: sale.id, p_entry_date: date, p_money_account_id: moneyId, p_amount: paisa }]}
              done={load}
            />
          )}
          <p className="chips">
            <a className="button" href={link('sales', { view: 'invoice', id: sale.id })}>Invoice</a>
            {!sale.cancelled && sale.receipts.every((r) => r.entry_id === sale.entry_id) && (
              <button className="plain" onClick={() => cancel(sale.entry_id, `sale #${sale.entry_no}`)}>Cancel sale</button>
            )}
          </p>
        </details>
      ))}

      {view === 'all' && sales?.length === limit && <button onClick={() => setLimit(limit + PAGE)}>Show older</button>}
      {view !== 'all' && live.length > 0 && (
        <p>
          <button className="plain" onClick={() => downloadCsv(view === 'day' ? `Sales ${date}` : `To collect ${today()}`, saleRows(live, master))}>
            Excel (CSV)
          </button>
        </p>
      )}
    </>
  )
}
