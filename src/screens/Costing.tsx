import { type FormEvent, useState } from 'react'
import { parseQuantity } from '../lib/bills'
import { downloadCsv, takaCell } from '../lib/csv'
import { showDate } from '../lib/dates'
import { Choose, nameOf, Problem, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useRemembered } from '../lib/remember'
import { useSave } from '../lib/save'
import { db, errorText, fetchAll } from '../lib/supabase'
import type { Costing as Row, Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'

const COSTS = ['purchase', 'transport', 'labour', 'packaging', 'overhead'] as const
const LABELS = { purchase: 'Purchase price', transport: 'Transport', labour: 'Labour', packaging: 'Packaging', overhead: 'Overhead' }
const EMPTY = { product: '', quantity: '1', purchase: '', transport: '', labour: '', packaging: '', overhead: '', price: '' }

/** Profit on one unit as a percentage of its selling price. */
const margin = (price: number, cost: number) => `${(((price - cost) / price) * 100).toFixed(1)}%`

export default function Costing({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const [sectionId, setSectionId] = useRemembered('section', sections)
  const [form, setForm] = useState(EMPTY)
  const { busy, result, run, refuse } = useSave()
  const { data, error, load, setError } = useLoad(
    () => fetchAll<Row>('product_costings', ['product', 'costing_date', 'id'], (q) => q.eq('active', true)), [])

  const value = (text: string) => (text.trim() ? parseTaka(text) : 0)
  const total = COSTS.reduce((sum, c) => sum + (value(form[c]) ?? 0), 0)
  const quantity = parseQuantity(form.quantity)
  const unit = quantity ? Math.round((total * 1000) / quantity) : 0
  const price = value(form.price)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!quantity) return refuse('Enter a quantity such as 12 or 2.5')
    const bad = COSTS.find((c) => value(form[c]) === null)
    if (bad) return refuse(`${LABELS[bad]}: enter a valid amount`)
    if (price === null) return refuse('Selling price: enter a valid amount')
    if (!total) return refuse('Enter at least one cost')
    const row = {
      section_id: sectionId,
      costing_date: today(),
      product: form.product.trim(),
      quantity: quantity / 1000,
      ...Object.fromEntries(COSTS.map((c) => [c, value(form[c])])),
      selling_price: price || null,
    }
    const ok = await run(
      row,
      (id) => db().from('product_costings').upsert({ id, ...row }, { onConflict: 'id', ignoreDuplicates: true }),
      `Saved: one ${row.product} costs ৳${formatTaka(unit)}`,
    )
    if (!ok) return
    setForm(EMPTY)
    await load()
  }

  async function remove(row: Row) {
    if (!window.confirm(`Remove the costing of ${row.product}?`)) return
    const { error } = await db().from('product_costings').update({ active: false }).eq('id', row.id)
    if (error) setError(errorText(error))
    else await load()
  }

  const field = (key: keyof typeof EMPTY, label: string, required = false) => (
    <label key={key}>
      {label}
      <input
        inputMode={key === 'product' ? undefined : 'decimal'}
        maxLength={100}
        list={key === 'product' ? 'products' : undefined}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        required={required}
      />
    </label>
  )

  return (
    <section>
      <form onSubmit={submit} className="narrow">
        <small>Enter the total cost of the whole lot. This is a calculation; it does not change the accounts.</small>
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        {field('product', 'Product', true)}
        <datalist id="products">{master.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.name} />)}</datalist>
        <div className="pair">
          {field('quantity', 'Quantity in the lot', true)}
          {COSTS.map((c) => field(c, `${LABELS[c]} (৳)`))}
          {field('price', 'Selling price of one (৳)')}
        </div>
        <p>
          <strong>Cost of one: ৳{formatTaka(unit)}</strong>
          {Boolean(price && unit) && ` · profit ৳${formatTaka(price! - unit)} (${margin(price!, unit)})`}
        </p>
        <Result result={result} />
        <button disabled={busy}>{busy ? 'Saving…' : 'Save costing'}</button>
      </form>

      <Problem error={error} retry={load} />
      {data && data.length > 0 && (
        <>
          <h2>Saved costings</h2>
          <button className="plain no-print" onClick={() => downloadCsv('Product costing', [
            ['Product', 'Section', 'Date', 'Quantity', ...COSTS.map((c) => LABELS[c]), 'Total cost', 'Cost of one', 'Selling price', 'Profit on one'],
            ...data.map((r) => [r.product, nameOf(master.sections, r.section_id), r.costing_date, r.quantity,
              ...COSTS.map((c) => takaCell(r[c])), takaCell(r.total_cost), takaCell(r.unit_cost),
              r.selling_price && takaCell(r.selling_price), r.selling_price && takaCell(r.selling_price - r.unit_cost)]),
          ])}>Excel (CSV)</button>
          <table>
            <thead><tr><th>Product</th><th className="num">Cost of one</th><th className="num">Price · profit</th></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.product}</strong><br />
                    <small>{showDate(r.costing_date)} · {r.quantity} for ৳{formatTaka(r.total_cost)} · {nameOf(master.sections, r.section_id)}</small>
                  </td>
                  <td className="num">{formatTaka(r.unit_cost)}</td>
                  <td className="num">
                    {r.selling_price
                      ? <>{formatTaka(r.selling_price)}<br /><small className={r.selling_price < r.unit_cost ? 'error' : undefined}>
                          {formatTaka(r.selling_price - r.unit_cost)} ({margin(r.selling_price, r.unit_cost)})
                        </small></>
                      : '–'}
                    <div><button className="plain" onClick={() => remove(r)}>Remove</button></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  )
}
