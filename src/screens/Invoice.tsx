import { showDate } from '../lib/dates'
import { Problem } from '../lib/fields'
import { formatTaka } from '../lib/money'
import { link } from '../lib/route'
import { fetchAll } from '../lib/supabase'
import type { Master, Sale } from '../lib/types'
import { useLoad } from '../lib/useLoad'

export default function Invoice({ id, master }: { id: string; master: Master }) {
  const { data, error, load } = useLoad(() => fetchAll<Sale>('sale_list', ['id'], (q) => q.eq('id', id)), [id])
  if (!data) return error ? <Problem error={error} retry={load} /> : <p>Loading…</p>
  const sale = data[0]
  if (!sale) return <p>This sale does not exist.</p>

  const { company } = master
  const customer = master.people.find((p) => p.id === sale.customer_id)
  const lines = [
    `${company.name}, invoice ${sale.entry_no}, ${showDate(sale.sale_date)}`,
    ...sale.items.map((i) => `${i.description}: ${i.quantity} × ${formatTaka(i.unit_price)} = ${formatTaka(i.amount)}`),
    ...(sale.discount ? [`Discount: ${formatTaka(sale.discount)}`] : []),
    `Total: ৳${formatTaka(sale.total)}`,
    sale.remaining ? `Still due: ৳${formatTaka(sale.remaining)}` : 'Paid',
  ]

  return (
    <section>
      <p className="chips no-print">
        <button onClick={() => window.print()}>Print or save PDF</button>
        {'share' in navigator && <button onClick={() => navigator.share({ text: lines.join('\n') }).catch(() => {})}>Send as text</button>}
        <a className="button" href={link('sales', { view: 'new' })}>New sale</a>
      </p>
      <article className="paper">
        <header>
          <div>
            <h2>{company.name}</h2>
            {company.address && <div>{company.address}</div>}
            {company.phone && <div>Phone: {company.phone}</div>}
          </div>
          <div className="num">
            <h2>Invoice</h2>
            <div>No. {sale.entry_no}</div>
            <div>{showDate(sale.sale_date)}</div>
          </div>
        </header>
        {sale.cancelled && <p className="error"><strong>CANCELLED</strong></p>}
        <p>Customer: <strong>{customer?.name ?? 'Walk-in customer'}</strong>{customer?.phone && ` · ${customer.phone}`}</p>
        <table className="stack">
          <thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Price (৳)</th><th className="num">Amount (৳)</th></tr></thead>
          <tbody>
            {sale.items.map((item, i) => (
              <tr key={i}>
                <td>{item.description}</td>
                <td className="num">{item.quantity} {master.products.find((p) => p.id === item.product_id)?.unit}</td>
                <td className="num">{formatTaka(item.unit_price)}</td>
                <td className="num">{formatTaka(item.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {sale.discount > 0 && <tr><td colSpan={3}>Discount</td><td className="num">−{formatTaka(sale.discount)}</td></tr>}
            <tr><th colSpan={3}>Total</th><th className="num">{formatTaka(sale.total)}</th></tr>
            <tr><td colSpan={3}>Received</td><td className="num">{formatTaka(sale.received)}</td></tr>
            {sale.remaining > 0 && (
              <tr><th colSpan={3}>Still due{sale.due_date && ` (by ${showDate(sale.due_date)})`}</th><th className="num">{formatTaka(sale.remaining)}</th></tr>
            )}
          </tfoot>
        </table>
        <p className="center">Thank you.</p>
      </article>
    </section>
  )
}
