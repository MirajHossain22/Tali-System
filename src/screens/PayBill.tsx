import { type FormEvent, useState } from 'react'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useSave } from '../lib/save'
import type { Bill, Master } from '../lib/types'

export default function PayBill({ bill, master, done }: { bill: Bill; master: Master; done: () => Promise<void> }) {
  const [date, setDate] = useState(today)
  const [moneyId, setMoneyId] = useState('')
  const [amount, setAmount] = useState(formatTaka(bill.remaining))
  const { busy, result, save, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const paisa = parseTaka(amount)
    if (paisa === null) return refuse('Enter a valid amount, for example 1250.50')
    if (paisa > bill.remaining) return refuse(`Only ৳${formatTaka(bill.remaining)} remains on this bill`)
    const args = { p_bill_id: bill.id, p_entry_date: date, p_money_account_id: moneyId, p_amount: paisa }
    if (await save('pay_bill', args, `Paid ৳${formatTaka(paisa)}`)) await done()
  }

  return (
    <form onSubmit={submit} className="narrow" aria-label={`Pay bill #${bill.entry_no}`}>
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
