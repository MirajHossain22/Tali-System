import { type FormEvent, useState } from 'react'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useSave } from '../lib/save'
import type { Master } from '../lib/types'

type Props = {
  title: string
  remaining: number
  master: Master
  /** Turns the filled-in form into the database call that records the payment. */
  request: (date: string, moneyId: string, paisa: number) => ['pay_bill' | 'post_entry', object]
  done: () => Promise<void>
}

export default function PayForm({ title, remaining, master, request, done }: Props) {
  const [date, setDate] = useState(today)
  const [moneyId, setMoneyId] = useState('')
  const [amount, setAmount] = useState(formatTaka(remaining))
  const { busy, result, save, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const paisa = parseTaka(amount)
    if (paisa === null) return refuse('Enter a valid amount, for example 1250.50')
    if (paisa > remaining) return refuse(`Only ৳${formatTaka(remaining)} remains to be paid`)
    if (await save(...request(date, moneyId, paisa), `Paid ৳${formatTaka(paisa)}`)) await done()
  }

  return (
    <form onSubmit={submit} className="narrow" aria-label={title}>
      <label>
        Payment date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <Choose label="Pay from" value={moneyId} list={master.accounts.filter((a) => a.active && a.is_money)} set={setMoneyId} />
      <label>
        Amount to pay (৳)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
    </form>
  )
}
