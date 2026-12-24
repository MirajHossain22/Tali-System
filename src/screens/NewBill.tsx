import { type FormEvent, useRef, useState } from 'react'
import { itemAmount, parseQuantity } from '../lib/bills'
import { Choose, nameOf, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useSave } from '../lib/save'
import type { Master } from '../lib/types'

type Item = { key: number; description: string; accountId: string; quantity: string; price: string }

const amountOf = (item: Item) => {
  const quantity = parseQuantity(item.quantity)
  const price = parseTaka(item.price)
  return quantity === null || price === null ? null : itemAmount(quantity, price)
}

export default function NewBill({ master }: { master: Master }) {
  const nextKey = useRef(1)
  const emptyItem = (accountId = ''): Item => ({ key: nextKey.current++, description: '', accountId, quantity: '1', price: '' })

  const [sectionId, setSectionId] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [date, setDate] = useState(today)
  const [ref, setRef] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [items, setItems] = useState<Item[]>(() => [emptyItem()])
  const [payment, setPayment] = useState<'later' | 'full' | 'part'>('later')
  const [moneyId, setMoneyId] = useState('')
  const [part, setPart] = useState('')
  const { busy, result, save, refuse } = useSave()

  const suppliers = master.people.filter((p) => p.active && p.kinds.includes('supplier'))
  const categories = master.accounts.filter(
    (a) => a.active && !a.requires_person && (a.type === 'expense' || a.code === '1300'),
  )
  const total = items.reduce((sum, item) => sum + (amountOf(item) ?? 0), 0)

  const change = (key: number, next: Partial<Item>) =>
    setItems(items.map((item) => (item.key === key ? { ...item, ...next } : item)))

  async function submit(event: FormEvent) {
    event.preventDefault()
    const bad = items.findIndex((item) => !amountOf(item) || !item.description.trim() || !item.accountId)
    if (bad >= 0) return refuse(`Item ${bad + 1}: enter a name, category, quantity (such as 2.5) and price`)
    if (dueDate && dueDate < date) return refuse('The due date cannot be before the bill date')
    const paid = payment === 'later' ? 0 : payment === 'full' ? total : parseTaka(part)
    if (paid === null || paid > total) return refuse('Enter how much was paid, not more than the total')

    const saved = await save(
      'create_bill',
      {
        p_bill_date: date,
        p_section_id: sectionId,
        p_supplier_id: supplierId,
        p_bill_ref: ref.trim() || null,
        p_due_date: dueDate || null,
        p_items: items.map((item) => ({
          account_id: item.accountId,
          description: item.description.trim(),
          quantity: item.quantity.trim(),
          unit_price: parseTaka(item.price),
        })),
        p_paid: paid,
        p_money_account_id: paid ? moneyId : null,
      },
      `Saved bill from ${nameOf(suppliers, supplierId)}: ৳${formatTaka(total)}, still to pay ৳${formatTaka(total - paid)}`,
    )
    if (!saved) return
    setRef('')
    setDueDate('')
    setItems([emptyItem()])
    setPayment('later')
    setPart('')
  }

  return (
    <form onSubmit={submit} className="narrow">
      <Choose label="Section" value={sectionId} list={master.sections.filter((s) => s.active)} set={setSectionId} />
      <Choose label="Supplier" value={supplierId} list={suppliers} set={setSupplierId} />
      <small>Not in the list? Add the shop, landlord or company in Setup with the type "supplier".</small>
      <label>
        Bill date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label>
        Bill number (optional)
        <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={50} />
      </label>

      {items.map((item, i) => (
        <fieldset key={item.key}>
          <legend>Item {i + 1}</legend>
          <label>
            Name
            <input value={item.description} onChange={(e) => change(item.key, { description: e.target.value })} maxLength={100} required />
          </label>
          <Choose label="Category" value={item.accountId} list={categories} set={(accountId) => change(item.key, { accountId })} />
          <div className="pair">
            <label>
              Quantity
              <input inputMode="decimal" value={item.quantity} onChange={(e) => change(item.key, { quantity: e.target.value })} required />
            </label>
            <label>
              Price of one (৳)
              <input inputMode="decimal" value={item.price} onChange={(e) => change(item.key, { price: e.target.value })} required />
            </label>
          </div>
          <small>৳{formatTaka(amountOf(item) ?? 0)}</small>
          {items.length > 1 && (
            <button type="button" className="plain" onClick={() => setItems(items.filter((x) => x.key !== item.key))}>
              Remove item {i + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        className="plain"
        disabled={items.length >= 100}
        onClick={() => setItems([...items, emptyItem(items[items.length - 1].accountId)])}
      >
        + Add item
      </button>
      <p><strong>Total: ৳{formatTaka(total)}</strong></p>

      <label>
        Payment
        <select value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
          <option value="later">Pay later</option>
          <option value="full">Paid in full</option>
          <option value="part">Part paid</option>
        </select>
      </label>
      {payment !== 'later' && (
        <Choose label="Paid from" value={moneyId} list={master.accounts.filter((a) => a.active && a.is_money)} set={setMoneyId} />
      )}
      {payment === 'part' && (
        <label>
          Amount paid (৳)
          <input inputMode="decimal" value={part} onChange={(e) => setPart(e.target.value)} required />
        </label>
      )}
      {payment !== 'full' && (
        <label>
          Due date (optional)
          <input type="date" value={dueDate} min={date} onChange={(e) => setDueDate(e.target.value)} />
        </label>
      )}
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save bill'}</button>
    </form>
  )
}
