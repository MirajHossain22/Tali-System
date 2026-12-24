import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { itemAmount, parseQuantity } from '../lib/bills'
import { Choose } from '../lib/fields'
import { formatTaka, parseTaka } from '../lib/money'

/** One line of a bill or sale while it is being typed. `what` is the id of a product or category. */
export type Item = { key: number; what: string; name: string; quantity: string; price: string; total: string }

export const emptyItem = (items: Item[] = [], what = ''): Item =>
  ({ key: Math.max(0, ...items.map((i) => i.key)) + 1, what, name: '', quantity: '1', price: '', total: '' })

/** Paisa for the whole item, or null while something is missing. */
export function amountOf(item: Item) {
  const quantity = parseQuantity(item.quantity)
  if (quantity === null) return null
  if (item.total.trim()) return parseTaka(item.total)
  const price = parseTaka(item.price)
  return price === null ? null : itemAmount(quantity, price)
}

export const itemsTotal = (items: Item[]) => items.reduce((sum, item) => sum + (amountOf(item) ?? 0), 0)

/** Quantity as a number, with at most 3 decimals. */
export const quantityOf = (item: Item) => (parseQuantity(item.quantity) ?? 0) / 1000

type Props = {
  items: Item[]
  set: (items: Item[]) => void
  choices: { id: string; name: string; group?: string }[]
  /** Some choices, such as an expense category, also need a name for the item. */
  needsName: (what: string) => boolean
  unitOf: (what: string) => string | undefined
  /** Fills in the usual price when a product is chosen. */
  priceOf?: (what: string) => number | null | undefined
  /** Lets the user type the total of the item instead of the price of one. */
  totals?: boolean
  hint?: (item: Item) => ReactNode
}

export default function ItemRows({ items, set, choices, needsName, unitOf, priceOf, totals, hint }: Props) {
  const change = (key: number, next: Partial<Item>) => set(items.map((item) => (item.key === key ? { ...item, ...next } : item)))

  function choose(item: Item, what: string) {
    const price = priceOf?.(what)
    change(item.key, { what, ...(price ? { price: formatTaka(price), total: '' } : {}) })
  }

  return (
    <div className="fields">
      {items.map((item, i) => {
        const amount = amountOf(item)
        const quantity = parseQuantity(item.quantity)
        const unit = unitOf(item.what)
        const number = i + 1
        return (
          <fieldset key={item.key} className={totals ? 'item with-total' : 'item'}>
            <legend>Item {number}</legend>
            <div className="what">
              <Choose label="What" value={item.what} list={choices} set={(what) => choose(item, what)} />
              {needsName(item.what) && (
                <label>Name<input value={item.name} onChange={(e) => change(item.key, { name: e.target.value })} maxLength={100} required /></label>
              )}
            </div>
            <label>
              Quantity{unit && ` (${unit})`}
              <input inputMode="decimal" value={item.quantity} onChange={(e) => change(item.key, { quantity: e.target.value })} required />
            </label>
            <label>
              Price of one (৳)
              <input
                inputMode="decimal"
                value={item.price}
                placeholder={item.total && amount && quantity ? `about ${formatTaka(Math.round((amount * 1000) / quantity))}` : undefined}
                onChange={(e) => change(item.key, { price: e.target.value, total: '' })}
                required={!item.total}
              />
            </label>
            {totals ? (
              <label>
                or total (৳)
                <input
                  inputMode="decimal"
                  value={item.total}
                  placeholder={item.price && amount ? formatTaka(amount) : undefined}
                  onChange={(e) => change(item.key, { total: e.target.value, price: '' })}
                />
              </label>
            ) : <output>৳{formatTaka(amount ?? 0)}</output>}
            {items.length > 1 && (
              <button type="button" className="icon" aria-label={`Remove item ${number}`} onClick={() => set(items.filter((x) => x.key !== item.key))}>
                <X size={18} aria-hidden />
              </button>
            )}
            {hint && <small className="hint">{hint(item)}</small>}
          </fieldset>
        )
      })}
      <div>
        <button
          type="button"
          className="plain"
          disabled={items.length >= 100}
          onClick={() => set([...items, emptyItem(items, needsName(items[items.length - 1].what) ? items[items.length - 1].what : '')])}
        >
          + Add item
        </button>
      </div>
    </div>
  )
}
