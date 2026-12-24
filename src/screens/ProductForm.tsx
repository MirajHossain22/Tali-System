import { type FormEvent, useState } from 'react'
import { parseQuantity } from '../lib/bills'
import { Result } from '../lib/fields'
import { formatTaka, parseTaka } from '../lib/money'
import { useSave } from '../lib/save'
import { db } from '../lib/supabase'
import type { Product } from '../lib/types'

const UNITS = ['pcs', 'kg', 'g', 'litre', 'packet', 'box', 'carton', 'bag', 'bottle', 'dozen', 'metre', 'set']

export default function ProductForm({ product, done }: { product?: Product; done: (id: string) => Promise<void> }) {
  const [name, setName] = useState(product?.name ?? '')
  const [unit, setUnit] = useState(product?.unit ?? 'pcs')
  const [price, setPrice] = useState(product?.sale_price ? formatTaka(product.sale_price) : '')
  const [low, setLow] = useState(product?.low_stock === null || !product ? '' : String(product.low_stock))
  const [active, setActive] = useState(product?.active ?? true)
  const { busy, result, run, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const sale_price = price.trim() ? parseTaka(price) : null
    const thousandths = /^[0০]$/.test(low.trim()) ? 0 : parseQuantity(low)
    if (!name.trim() || !unit.trim()) return refuse('Enter a name and a unit')
    if (price.trim() && sale_price === null) return refuse('Selling price: enter a valid amount, for example 65')
    if (low.trim() && thousandths === null) return refuse('Low stock: enter a number such as 5 or 2.5')
    const row = { name: name.trim(), unit: unit.trim(), sale_price, low_stock: low.trim() ? thousandths! / 1000 : null }
    let saved = product?.id ?? ''
    const ok = await run(
      [row, active],
      (id) => {
        if (product) return db().from('products').update({ ...row, active }).eq('id', product.id)
        saved = id
        return db().from('products').upsert({ id, ...row }, { onConflict: 'id', ignoreDuplicates: true })
      },
      `Saved ${row.name}`,
    )
    if (ok) await done(saved)
  }

  return (
    <form onSubmit={submit} className="narrow">
      <label>Product name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus={!product} /></label>
      <label>
        Unit
        <input value={unit} onChange={(e) => setUnit(e.target.value)} list="units" maxLength={20} required />
        <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      </label>
      <div className="pair">
        <label>Selling price of one (৳, optional)<input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label>Warn when stock falls to (optional)<input inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value)} /></label>
      </div>
      {product && (
        <label className="check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active (switch off when you stop selling it)
        </label>
      )}
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : product ? 'Save changes' : 'Add product'}</button>
    </form>
  )
}
