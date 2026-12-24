import { type FormEvent, useEffect, useState } from 'react'
import { Choose, nameOf, Result } from '../lib/fields'
import { formatTaka, latinDigits, parseTaka, today } from '../lib/money'
import { useDraft, useRemembered } from '../lib/remember'
import { link, useRoute } from '../lib/route'
import { useSave } from '../lib/save'
import { db, fetchAll } from '../lib/supabase'
import type { Master, Stock } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import ItemRows, { amountOf, emptyItem, type Item, itemsTotal, quantityOf } from './ItemRows'
import { ChoosePerson } from './PersonForm'

const OTHER = 'other'

export default function NewSale({ master, reload }: { master: Master; reload: () => Promise<void> }) {
  const asked = useRoute().params.get('customer')
  const sections = master.sections.filter((s) => s.active)
  const money = master.accounts.filter((a) => a.active && a.is_money)
  const [sectionId, setSectionId] = useRemembered('section', sections)
  const [moneyId, setMoneyId] = useRemembered('money', money)
  const [date, setDate] = useState(today)
  const [draft, setDraft] = useDraft('sale', () => ({ customerId: '', items: [emptyItem()], discount: '', dueDate: '' }))
  const [how, setHow] = useState<'one' | 'split' | 'later'>('one')
  const [parts, setParts] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState('')
  const { busy, result, run, refuse } = useSave()
  const { customerId, items, discount, dueDate } = draft
  const edit = (next: Partial<typeof draft>) => setDraft({ ...draft, ...next })

  useEffect(() => {
    if (asked) edit({ customerId: asked })
  }, [asked])

  const { data: stock, load } = useLoad(
    async () => (sectionId ? fetchAll<Stock>('product_stock', ['product_id'], (q) => q.eq('section_id', sectionId)) : []), [sectionId])

  const products = master.products.filter((p) => p.active)
  const product = (id: string) => products.find((p) => p.id === id)
  const subtotal = itemsTotal(items)
  const off = discount.trim() ? parseTaka(discount) : 0
  const total = subtotal - (off ?? 0)
  const amounts = money.map((a) => (parts[a.id]?.trim() ? parseTaka(parts[a.id]) : 0))
  const received = how === 'one' ? total : how === 'split' ? amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0) : 0

  function hint(item: Item) {
    const chosen = product(item.what)
    if (!chosen || !stock) return null
    const row = stock.find((s) => s.product_id === chosen.id)
    const left = row?.quantity ?? 0
    const wanted = items.filter((i) => i.what === chosen.id).reduce((sum, i) => sum + quantityOf(i), 0)
    if (wanted > left) {
      return <span className="error">Only {left} {chosen.unit} in stock in this section. Record the purchase in Bills first.</span>
    }
    const cost = left > 0 ? Math.round(row!.value / left) : 0
    const price = parseTaka(item.price)
    return (
      <>
        {left} {chosen.unit} in stock
        {price !== null && price < cost && <span className="error"> · below the average cost of ৳{formatTaka(cost)}</span>}
      </>
    )
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const bad = items.findIndex((item) => !item.what || !amountOf(item) || (item.what === OTHER && !item.name.trim()))
    if (bad >= 0) return refuse(`Item ${bad + 1}: choose what was sold, and enter the quantity (such as 2.5) and price`)
    if (off === null) return refuse('Discount: enter a valid amount')
    if (total < 1) return refuse('The discount must be less than the total')
    if (how === 'one' && !moneyId) return refuse('Choose how the money was received')
    if (amounts.includes(null)) return refuse('Money received: enter valid amounts')
    if (received > total) return refuse('The money received is more than the total')
    if (!customerId && received < total) return refuse('Choose a customer to sell on credit. A walk-in customer pays everything now.')

    const args = {
      p_sale_date: date,
      p_section_id: sectionId,
      p_customer_id: customerId || null,
      p_due_date: received < total ? dueDate || null : null,
      p_items: items.map((item) => ({
        ...(item.what === OTHER ? { description: item.name.trim() } : { product_id: item.what }),
        quantity: quantityOf(item),
        unit_price: parseTaka(item.price),
      })),
      p_discount: off,
      p_payments: how === 'later' ? []
        : how === 'one' ? [{ account_id: moneyId, amount: total }]
        : money.flatMap((a, i) => (amounts[i] ? [{ account_id: a.id, amount: amounts[i] }] : [])),
    }
    let id = ''
    const ok = await run(
      args,
      async (request) => {
        const answer = await db().rpc('create_sale', { p_request_id: request, ...args })
        id = answer.data
        return answer
      },
      `Saved sale of ৳${formatTaka(total)}${received < total ? `, still due ৳${formatTaka(total - received)}` : ''}`,
    )
    if (!ok) return
    setSaved(id)
    setDraft({ customerId: '', items: [emptyItem()], discount: '', dueDate: '' })
    setHow('one')
    setParts({})
    await load()
  }

  const way = (value: typeof how, text: string, account = '') => (
    <button
      key={value + account}
      type="button"
      aria-pressed={how === value && (value !== 'one' || moneyId === account)}
      onClick={() => {
        setHow(value)
        if (account) setMoneyId(account)
      }}
    >
      {text}
    </button>
  )

  return (
    <form onSubmit={submit} onChange={() => setSaved('')} className="wide">
      <div className="trio">
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        <label>Date<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
        <ChoosePerson
          label="Customer" kind="customer" value={customerId} set={(id) => setDraft((d) => ({ ...d, customerId: id }))}
          all="Walk-in customer" master={master} reload={reload}
        />
      </div>

      <ItemRows
        items={items}
        set={(next) => edit({ items: next })}
        choices={[...products, { id: OTHER, name: 'Other item or service' }]}
        needsName={(what) => what === OTHER}
        unitOf={(what) => product(what)?.unit}
        priceOf={(what) => product(what)?.sale_price}
        hint={hint}
      />
      {products.length === 0 && <small>To sell from stock, first add your goods under <a href={link('stock', { view: 'products' })}>Products and stock</a>.</small>}

      <label className="row">
        Discount (৳, optional)
        <input inputMode="decimal" value={discount} onChange={(e) => edit({ discount: e.target.value })} />
      </label>
      <p className="total">Total <strong>৳{formatTaka(Math.max(total, 0))}</strong></p>

      <fieldset>
        <legend>Money received</legend>
        <div className="chips">
          {money.map((a) => way('one', a.name, a.id))}
          {way('split', 'Part or several ways')}
          {customerId && way('later', 'Nothing yet')}
        </div>
        {how === 'split' && money.map((a) => (
          <label key={a.id} className="row">
            {a.name} (৳)
            <input inputMode="decimal" value={parts[a.id] ?? ''} onChange={(e) => setParts({ ...parts, [a.id]: latinDigits(e.target.value) })} />
          </label>
        ))}
        {total > 0 && received !== total && (
          <p>Received ৳{formatTaka(received)} · <strong>still due ৳{formatTaka(total - received)}</strong></p>
        )}
        {customerId && received < total && (
          <label>Customer pays the rest by (optional)<input type="date" value={dueDate} min={date} onChange={(e) => edit({ dueDate: e.target.value })} /></label>
        )}
      </fieldset>

      <Result result={result} />
      {saved && result?.ok && <a className="button" href={link('sales', { view: 'invoice', id: saved })}>Open the invoice</a>}
      <button disabled={busy}>
        {busy ? 'Saving…' : `Save sale${how === 'one' && moneyId && total > 0 ? ` · ৳${formatTaka(total)} to ${nameOf(money, moneyId)}` : ''}`}
      </button>
    </form>
  )
}
