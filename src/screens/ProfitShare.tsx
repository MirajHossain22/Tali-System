import { type FormEvent, useState } from 'react'
import { parseQuantity } from '../lib/bills'
import { addMonths, monthEnd, monthStart, showDate } from '../lib/dates'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { link } from '../lib/route'
import { useSave } from '../lib/save'
import { splitAmount } from '../lib/share'
import { fetchAll, fetchTotals } from '../lib/supabase'
import type { Master, PersonBalance } from '../lib/types'
import { useLoad } from '../lib/useLoad'

export default function ProfitShare({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const partners = master.people.filter((p) => p.active && p.kinds.includes('partner'))
  const account = (code: string) => master.accounts.find((a) => a.code === code)!

  const lastMonth = addMonths(monthStart(today()), -1)
  const [from, setFrom] = useState(lastMonth)
  const [to, setTo] = useState(monthEnd(lastMonth))
  const [sectionId, setSectionId] = useState('')
  const [amount, setAmount] = useState('')
  const [shares, setShares] = useState<Record<string, string>>({})
  const [date, setDate] = useState(today)
  const { busy, result, save, refuse } = useSave()

  const { data, error, load } = useLoad(async () => {
    if (!from || !to || !sectionId) return
    const [period, allTime, balances] = await Promise.all([
      fetchTotals(from, to, sectionId),
      fetchTotals('1900-01-01', today(), sectionId),
      fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id'], (q) =>
        q.in('account_id', [account('2200').id, account('3000').id])),
    ])
    const profit = (totals: typeof period) => totals.reduce((sum, t) => {
      const type = master.accounts.find((a) => a.id === t.account_id)?.type
      return type === 'income' || type === 'expense' ? sum + t.credit - t.debit : sum
    }, 0)
    const shared = allTime.find((t) => t.account_id === account('3200').id)
    return { profit: profit(period), left: profit(allTime) - (shared ? shared.debit - shared.credit : 0), balances }
  }, [from, to, sectionId])

  const held = (personId: string, code: string) => {
    const b = data?.balances.find((x) => x.person_id === personId && x.account_id === account(code).id)
    return b ? b.credit - b.debit : 0
  }
  const total = parseTaka(amount) ?? 0
  const weights = partners.map((p) => parseQuantity(shares[p.id] ?? '') ?? 0)
  const amounts = splitAmount(total, weights)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!total) return refuse('Enter the amount to share')
    const bad = partners.find((p, i) => shares[p.id]?.trim() && Number(shares[p.id]) !== 0 && !weights[i])
    if (bad) return refuse(`${bad.name}: enter a share such as 50 or 33.333`)
    if (!amounts.some((a) => a > 0)) return refuse("Enter each partner's share")
    if (data && total > data.left
      && !window.confirm(`Only ৳${formatTaka(data.left)} of this section's profit has not been shared yet. Share ৳${formatTaka(total)} anyway?`)) return
    const ok = await save(
      'post_entry',
      {
        p_entry_date: date,
        p_section_id: sectionId,
        p_memo: `Profit share ${showDate(from)} to ${showDate(to)}`,
        p_lines: [
          { account_id: account('3200').id, person_id: null, amount: total },
          ...partners.flatMap((p, i) => (amounts[i] ? [{ account_id: account('2200').id, person_id: p.id, amount: -amounts[i] }] : [])),
        ],
      },
      `Shared ৳${formatTaka(total)}. Pay it with New entry → "Profit share paid to a partner".`,
    )
    if (!ok) return
    setAmount('')
    await load()
  }

  return (
    <section>
      <form onSubmit={submit} className="narrow">
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
        <div className="pair">
          <label>
            Profit from
            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required />
          </label>
          <label>
            Profit to
            <input type="date" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} required />
          </label>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {data && (
          <p>
            <strong>{data.profit < 0 ? 'Loss' : 'Profit'} in this period: ৳{formatTaka(Math.abs(data.profit))}</strong><br />
            <small>All profit so far that is not shared yet: ৳{formatTaka(data.left)}</small>
          </p>
        )}
        <label>
          Amount to share (৳)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
        {partners.length === 0 && <p>First add <a href={link('people')}>people</a> with the type "partner".</p>}
        {data && partners.length > 0 && (
          <fieldset>
            <legend>Shares (percent or parts)</legend>
            <button
              type="button"
              className="plain"
              onClick={() => setShares(Object.fromEntries(partners.map((p) => [p.id, (Math.max(held(p.id, '3000'), 0) / 100).toFixed(2)])))}
            >
              Use each partner's investment
            </button>
            {partners.map((p, i) => (
              <label key={p.id} className="row">
                <span>{p.name}<br /><small>৳{formatTaka(amounts[i])} · already owed ৳{formatTaka(held(p.id, '2200'))}</small></span>
                <input inputMode="decimal" value={shares[p.id] ?? ''} onChange={(e) => setShares({ ...shares, [p.id]: e.target.value })} />
              </label>
            ))}
          </fieldset>
        )}
        <label>
          Entry date
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <Result result={result} />
        <button disabled={busy || !data}>{busy ? 'Saving…' : 'Share profit'}</button>
      </form>
    </section>
  )
}
