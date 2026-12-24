import { type FormEvent, useEffect, useState } from 'react'
import { byHand } from '../lib/entries'
import { Choose, Modal, nameOf, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useDraft, useRemembered } from '../lib/remember'
import { useRoute } from '../lib/route'
import { useSave } from '../lib/save'
import type { Master } from '../lib/types'
import ItemRows, { amountOf, emptyItem, itemsTotal, quantityOf } from './ItemRows'
import { ChoosePerson } from './PersonForm'
import ProductForm from './ProductForm'

export default function NewBill({ master, reload }: { master: Master; reload: () => Promise<void> }) {
  const asked = useRoute().params.get('supplier')
  const sections = master.sections.filter((s) => s.active)
  const money = master.accounts.filter((a) => a.active && a.is_money)
  const [sectionId, setSectionId] = useRemembered('section', sections)
  const [moneyId, setMoneyId] = useRemembered('money', money)
  const [date, setDate] = useState(today)
  const [draft, setDraft] = useDraft('bill', () => ({ supplierId: '', ref: '', dueDate: '', items: [emptyItem()] }))
  const [payment, setPayment] = useState<'later' | 'full' | 'part'>('later')
  const [part, setPart] = useState('')
  const [adding, setAdding] = useState(false)
  const { busy, result, save, refuse } = useSave()
  const { supplierId, ref, dueDate, items } = draft
  const edit = (next: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...next }))

  useEffect(() => {
    if (asked) edit({ supplierId: asked })
  }, [asked])

  const products = master.products.filter((p) => p.active)
  const isProduct = (id: string) => products.some((p) => p.id === id)
  const categories = master.accounts.filter((a) => a.active && (byHand(a) || a.code === '1300'))
  const total = itemsTotal(items)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const bad = items.findIndex((item) => !item.what || !amountOf(item) || (!isProduct(item.what) && !item.name.trim()))
    if (bad >= 0) return refuse(`Item ${bad + 1}: choose what was bought, and enter the quantity (such as 2.5) and price`)
    if (payment !== 'full' && dueDate && dueDate < date) return refuse('The due date cannot be before the bill date')
    const paid = payment === 'later' ? 0 : payment === 'full' ? total : parseTaka(part)
    if (paid === null || paid > total) return refuse('Enter how much was paid, not more than the total')

    const saved = await save(
      'create_bill',
      {
        p_bill_date: date,
        p_section_id: sectionId,
        p_supplier_id: supplierId,
        p_bill_ref: ref.trim() || null,
        p_due_date: payment === 'full' ? null : dueDate || null,
        p_items: items.map((item) => ({
          ...(isProduct(item.what) ? { product_id: item.what } : { account_id: item.what, description: item.name.trim() }),
          quantity: quantityOf(item),
          ...(item.total.trim() ? { amount: parseTaka(item.total) } : { unit_price: parseTaka(item.price) }),
        })),
        p_paid: paid,
        p_money_account_id: paid ? moneyId : null,
      },
      `Saved bill from ${nameOf(master.people, supplierId)}: ৳${formatTaka(total)}, still to pay ৳${formatTaka(total - paid)}`,
    )
    if (!saved) return
    setDraft({ supplierId: '', ref: '', dueDate: '', items: [emptyItem()] })
    setPayment('later')
    setPart('')
  }

  return (
    <form onSubmit={submit} className="wide">
      <div className="trio">
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        <label>Bill date<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
        <label>Bill number (optional)<input value={ref} onChange={(e) => edit({ ref: e.target.value })} maxLength={50} /></label>
      </div>
      <ChoosePerson label="Supplier (shop, company or landlord)" kind="supplier" value={supplierId} set={(id) => edit({ supplierId: id })} master={master} reload={reload} />

      <ItemRows
        items={items}
        set={(next) => edit({ items: next })}
        choices={[
          ...products.map((p) => ({ ...p, group: 'Goods to sell (go into stock)' })),
          ...categories.map((a) => ({ ...a, group: 'Expenses and equipment' })),
        ]}
        needsName={(what) => Boolean(what) && !isProduct(what)}
        unitOf={(what) => products.find((p) => p.id === what)?.unit}
        totals
      />
      <div><button type="button" className="link" onClick={() => setAdding(true)}>+ New product</button></div>
      {adding && (
        <Modal title="New product" close={() => setAdding(false)}>
          <ProductForm
            done={async (id) => {
              await reload()
              // The new product goes into the first item that is still empty.
              const free = items.find((item) => !item.what)
              setDraft((d) => ({
                ...d,
                items: free ? d.items.map((item) => (item.key === free.key ? { ...item, what: id } : item)) : [...d.items, emptyItem(d.items, id)],
              }))
              setAdding(false)
            }}
          />
        </Modal>
      )}
      <p className="total">Total <strong>৳{formatTaka(total)}</strong></p>

      <div className="trio">
        <label>
          Payment
          <select value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
            <option value="later">Pay later</option>
            <option value="full">Paid in full</option>
            <option value="part">Part paid</option>
          </select>
        </label>
        {payment !== 'later' && <Choose label="Paid from" value={moneyId} list={money} set={setMoneyId} />}
        {payment === 'part' && (
          <label>Amount paid (৳)<input inputMode="decimal" value={part} onChange={(e) => setPart(e.target.value)} required /></label>
        )}
        {payment !== 'full' && (
          <label>Pay the rest by (optional)<input type="date" value={dueDate} min={date} onChange={(e) => edit({ dueDate: e.target.value })} /></label>
        )}
      </div>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save bill'}</button>
    </form>
  )
}
