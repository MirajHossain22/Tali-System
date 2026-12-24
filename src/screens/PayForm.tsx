import { type FormEvent, useState } from 'react'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useRemembered } from '../lib/remember'
import { useSave } from '../lib/save'
import type { Master } from '../lib/types'

type Props = {
  title: string
  remaining: number
  master: Master
  /** Money comes in instead of going out. */
  receive?: boolean
  /** Turns the filled-in form into the database call that records the payment. */
  request: (date: string, moneyId: string, paisa: number) => ['pay_bill' | 'receive_payment' | 'post_entry', object]
  done: () => Promise<void>
}

export default function PayForm({ title, remaining, master, receive, request, done }: Props) {
  const money = master.accounts.filter((a) => a.active && a.is_money)
  const [date, setDate] = useState(today)
  const [moneyId, setMoneyId] = useRemembered('money', money)
  const [amount, setAmount] = useState(formatTaka(remaining))
  const { busy, result, save, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const paisa = parseTaka(amount)
    if (paisa === null) return refuse('Enter a valid amount, for example 1250.50')
    if (paisa > remaining) return refuse(`Only ৳${formatTaka(remaining)} remains to be paid`)
    const saved = await save(...request(date, moneyId, paisa), `${receive ? 'Received' : 'Paid'} ৳${formatTaka(paisa)}`)
    if (saved) await done()
  }

  return (
    <form onSubmit={submit} className="narrow" aria-label={title}>
      <label>
        {receive ? 'Received on' : 'Payment date'}
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <Choose label={receive ? 'Received in' : 'Pay from'} value={moneyId} list={money} set={setMoneyId} />
      <label>
        {receive ? 'Amount received (৳)' : 'Amount to pay (৳)'}
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : receive ? 'Save money received' : 'Save payment'}</button>
    </form>
  )
}
