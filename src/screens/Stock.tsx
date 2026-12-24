import { type FormEvent, useState } from 'react'
import { parseQuantity } from '../lib/bills'
import { downloadCsv, takaCell } from '../lib/csv'
import { showDate } from '../lib/dates'
import { Chips, Choose, Modal, nameOf, Problem, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useRemembered } from '../lib/remember'
import { link, useRoute, useView } from '../lib/route'
import { useSave } from '../lib/save'
import { db, fetchAll } from '../lib/supabase'
import type { Master, Product, Stock as Row, StockMove } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import ProductForm from './ProductForm'

const VIEWS = { stock: 'In stock', products: 'Products', count: 'Count stock', opening: 'Opening stock' }
type View = keyof typeof VIEWS
type Props = { master: Master; reload: () => Promise<void> }

/** Quantities are added up in thousandths, because 0.1 + 0.2 is not exactly 0.3 on a computer. */
const addUp = (list: number[]) => list.reduce((sum, n) => sum + Math.round(n * 1000), 0) / 1000

export default function Stock({ master, reload }: Props) {
  const [view, setView] = useView<View | 'moves'>('stock', ['stock', 'products', 'count', 'opening', 'moves'])
  return (
    <section>
      <Chips label="Show" views={VIEWS} view={view as View} set={setView} />
      {view === 'stock' && <InStock master={master} />}
      {view === 'moves' && <Moves master={master} />}
      {view === 'products' && <Products master={master} reload={reload} />}
      {(view === 'count' || view === 'opening') && <Count key={view} opening={view === 'opening'} master={master} />}
    </section>
  )
}

export const isLow = (row: Row, products: Product[]) => {
  const product = products.find((p) => p.id === row.product_id)
  return Boolean(product?.active && product.low_stock !== null && row.quantity <= product.low_stock)
}

function InStock({ master }: { master: Master }) {
  const [sectionId, setSectionId] = useState('')
  const [onlyLow, setOnlyLow] = useState(useRoute().params.get('low') === 'yes')
  const { data, error, load } = useLoad(() => fetchAll<Row>('product_stock', ['section_id', 'product_id']), [])
  if (!data) return error ? <Problem error={error} retry={load} /> : <p>Loading…</p>

  const rows = master.products.flatMap((product) => data
    .filter((r) => r.product_id === product.id && (!sectionId || r.section_id === sectionId))
    .filter((r) => (onlyLow ? isLow(r, master.products) : r.quantity > 0 || isLow(r, master.products)))
    .map((r) => ({ ...r, product, low: isLow(r, master.products) })))
  const average = (r: Row) => (r.quantity > 0 ? Math.round(r.value / r.quantity) : 0)

  return (
    <>
      <div className="filters no-print">
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
        <label className="check"><input type="checkbox" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} /> Only low stock</label>
      </div>
      {rows.length === 0 ? (
        <p>
          {onlyLow ? 'Nothing is running low.' : <>
            Nothing in stock yet. Add your goods under <a href={link('stock', { view: 'products' })}>Products</a>, then enter what you already
            have as <a href={link('stock', { view: 'opening' })}>Opening stock</a>. New goods come in with a <a href={link('bills', { view: 'new' })}>bill</a>.
          </>}
        </p>
      ) : (
        <>
          <table className="stack">
            <thead><tr><th>Product</th><th className="num">In stock</th><th className="num">Average cost</th><th className="num">Value (৳)</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.product_id + r.section_id}>
                  <td>
                    <a href={link('stock', { view: 'moves', product: r.product_id, section: r.section_id })}>{r.product.name}</a>
                    {r.low && <span className="badge warn">Low</span>}
                    {master.sections.length > 1 && <><br /><small>{nameOf(master.sections, r.section_id)}</small></>}
                  </td>
                  <td className="num">{r.quantity} {r.product.unit}</td>
                  <td className="num">{formatTaka(average(r))}</td>
                  <td className="num">{formatTaka(r.value)}</td>
                </tr>
              ))}
              <tr><th colSpan={3}>Total</th><th className="num">{formatTaka(rows.reduce((sum, r) => sum + r.value, 0))}</th></tr>
            </tbody>
          </table>
          <p className="chips no-print">
            <button className="plain" onClick={() => window.print()}>Print or save PDF</button>
            <button className="plain" onClick={() => downloadCsv(`Stock ${today()}`, [
              ['Product', 'Section', 'In stock', 'Unit', 'Average cost', 'Value', 'Selling price', 'Low'],
              ...rows.map((r) => [r.product.name, nameOf(master.sections, r.section_id), r.quantity, r.product.unit,
                takaCell(average(r)), takaCell(r.value), r.product.sale_price && takaCell(r.product.sale_price), r.low ? 'Low' : '']),
            ])}>Excel (CSV)</button>
          </p>
        </>
      )}
    </>
  )
}

/** Everything that came in and went out for one product in one section. */
function Moves({ master }: { master: Master }) {
  const { params } = useRoute()
  const productId = params.get('product')
  const sectionId = params.get('section')
  const product = master.products.find((p) => p.id === productId)
  const { data, error, load } = useLoad(async () => {
    if (!productId || !sectionId) return []
    let left: number[] = []
    const moves = await fetchAll<StockMove>('live_stock_moves', ['entry_date', 'entry_no'], (q) => q.eq('product_id', productId).eq('section_id', sectionId))
    return moves.map((m) => {
      left = [addUp([...left, m.quantity])]
      return { ...m, left: left[0] }
    }).reverse()
  }, [productId, sectionId])

  if (!product) return <p>Choose a product under "In stock".</p>
  return (
    <>
      <h2>{product.name} · {nameOf(master.sections, sectionId)}</h2>
      <Problem error={error} retry={load} />
      {!data && !error && <p>Loading…</p>}
      {data && (
        <table>
          <thead><tr><th>Date</th><th>What happened</th><th className="num">Change ({product.unit})</th><th className="num">Left</th></tr></thead>
          <tbody>
            {data.map((m) => (
              <tr key={m.entry_id}>
                <td className="date">{showDate(m.entry_date)}<br /><small>#{m.entry_no}</small></td>
                <td>{m.memo}</td>
                <td className="num">{m.quantity > 0 && '+'}{m.quantity}</td>
                <td className="num">{m.left}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Products({ master, reload }: Props) {
  const [open, setOpen] = useState<Product | 'new'>()
  const [text, setText] = useState('')
  const found = master.products.filter((p) => p.name.toLowerCase().includes(text.trim().toLowerCase()))
  return (
    <>
      <div className="filters">
        <label>Search<input type="search" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button onClick={() => setOpen('new')}>+ Add product</button>
      </div>
      {open && (
        <Modal title={open === 'new' ? 'New product' : open.name} close={() => setOpen(undefined)}>
          <ProductForm product={open === 'new' ? undefined : open} done={async () => { await reload(); setOpen(undefined) }} />
        </Modal>
      )}
      {found.length === 0 ? <p>{master.products.length ? 'No product with this name.' : 'No products yet. Add the goods you buy and sell.'}</p> : (
        <table>
          <thead><tr><th>Product</th><th className="num">Selling price (৳)</th><th className="num">Warn at</th><th></th></tr></thead>
          <tbody>
            {found.map((p) => (
              <tr key={p.id} className={p.active ? undefined : 'void'}>
                <td>{p.name}<br /><small>{p.unit}{!p.active && ' · not sold any more'}</small></td>
                <td className="num">{p.sale_price ? formatTaka(p.sale_price) : '–'}</td>
                <td className="num">{p.low_stock ?? '–'}</td>
                <td className="num"><button className="plain" onClick={() => setOpen(p)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Count({ opening, master }: { opening: boolean; master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const products = master.products.filter((p) => p.active)
  const [sectionId, setSectionId] = useRemembered('section', sections)
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [rows, setRows] = useState<Record<string, { quantity?: string; cost?: string }>>({})
  const { busy, result, run, refuse } = useSave()
  const { data, error, load } = useLoad(
    async () => (sectionId ? fetchAll<Row>('product_stock', ['product_id'], (q) => q.eq('section_id', sectionId)) : []), [sectionId])

  const edit = (id: string, next: { quantity?: string; cost?: string }) => setRows({ ...rows, [id]: { ...rows[id], ...next } })
  const booked = (id: string) => data?.find((r) => r.product_id === id)?.quantity ?? 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    const filled = products.flatMap((product) => {
      const quantity = rows[product.id]?.quantity?.trim()
      if (!quantity) return []
      const cost = rows[product.id].cost?.trim()
      return [{ product, thousandths: /^[0০]+$/.test(quantity) ? 0 : parseQuantity(quantity), cost: cost ? parseTaka(cost) : undefined }]
    })
    if (!filled.length) return refuse('Enter a quantity for at least one product')
    const bad = filled.find((r) => r.thousandths === null || r.cost === null || (opening && (!r.thousandths || !r.cost)))
    if (bad) return refuse(`${bad.product.name}: enter a quantity such as 12 or 2.5${opening ? ', and what one costs' : ''}`)

    const args = {
      p_section_id: sectionId,
      p_count_date: date,
      p_opening: opening,
      p_note: note.trim() || null,
      p_rows: filled.map((r) => ({ product_id: r.product.id, quantity: r.thousandths! / 1000, unit_cost: r.cost ?? null })),
    }
    const ok = await run(args, (id) => db().rpc('record_stock_count', { p_request_id: id, ...args }),
      opening ? `Saved the opening stock of ${filled.length} products` : `Saved the count of ${filled.length} products. Stock now matches it.`)
    if (!ok) return
    setRows({})
    setNote('')
    await load()
  }

  if (!products.length) return <p>First add your goods under <a href={link('stock', { view: 'products' })}>Products</a>.</p>
  return (
    <form onSubmit={submit} className="wide">
      <small>
        {opening
          ? 'Goods you already had when you started using Tali. Enter each product once, with what one costs you. Goods bought later come in with a bill.'
          : 'Count what is really there and enter it. Leave a product empty to skip it. Differences are booked as stock loss or gain.'}
      </small>
      <div className="trio">
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        <label>{opening ? 'Date' : 'Counted on'}<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
        {!opening && <label>Reason (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={100} placeholder="Damaged, monthly count…" /></label>}
      </div>
      <Problem error={error} retry={load} />
      <table>
        <thead>
          <tr>
            <th>Product</th>
            {!opening && <th className="num">In the books now</th>}
            <th className="num">{opening ? 'Quantity' : 'Counted'}</th>
            {opening && <th className="num">Cost of one (৳)</th>}
          </tr>
        </thead>
        <tbody>
          {products.map((p) => {
            const row = rows[p.id]
            // Goods the books do not know yet need a cost; for the rest the average cost is used.
            const needsCost = opening || (!booked(p.id) && row?.quantity && parseQuantity(row.quantity))
            return (
              <tr key={p.id}>
                <td>{p.name} <small>({p.unit})</small></td>
                {!opening && <td className="num">{booked(p.id)}</td>}
                <td className="num">
                  <input
                    className="short" inputMode="decimal" aria-label={`${opening ? 'Quantity' : 'Counted'}: ${p.name}`}
                    value={row?.quantity ?? ''} onChange={(e) => edit(p.id, { quantity: e.target.value })}
                  />
                  {!opening && needsCost && (
                    <label>Cost of one (৳)<input className="short" inputMode="decimal" value={row?.cost ?? ''} onChange={(e) => edit(p.id, { cost: e.target.value })} required /></label>
                  )}
                </td>
                {opening && (
                  <td className="num">
                    <input
                      className="short" inputMode="decimal" aria-label={`Cost of one: ${p.name}`}
                      value={row?.cost ?? ''} onChange={(e) => edit(p.id, { cost: e.target.value })}
                    />
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : opening ? 'Save opening stock' : 'Save count'}</button>
    </form>
  )
}
