import { useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { showDate } from '../lib/dates'
import { debitNormal } from '../lib/entries'
import { Choose, nameOf, Problem } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { link } from '../lib/route'
import { fetchTotals } from '../lib/supabase'
import type { Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import PrintHead from './PrintHead'

type Row = { id?: string; name: string; amount: number }
const sum = (rows: Row[]) => rows.reduce((total, r) => total + r.amount, 0)

/** The balance sheet: what the company has, and whom it belongs to. Both sides are always equal. */
export default function Balances({ master }: { master: Master }) {
  const [date, setDate] = useState(today)
  const [sectionId, setSectionId] = useState('')
  const { data, error, load } = useLoad(
    async () => (date ? fetchTotals('1900-01-01', date, sectionId || null) : undefined), [date, sectionId])

  const total = (accountId: string) => {
    const t = data?.find((x) => x.account_id === accountId)
    return t ? t.before + t.debit - t.credit : 0
  }
  const of = (type: 'asset' | 'liability' | 'equity'): Row[] => master.accounts
    .filter((a) => a.type === type)
    .map((a) => ({ id: a.id, name: a.name, amount: total(a.id) * (debitNormal(a) ? 1 : -1) }))
    .filter((r) => r.amount || master.accounts.find((a) => a.id === r.id)!.is_money)
  const profit = -master.accounts.filter((a) => a.type === 'income' || a.type === 'expense').reduce((s, a) => s + total(a.id), 0)

  const have = of('asset')
  const owe = of('liability')
  const own: Row[] = [...of('equity'), { name: 'Profit so far', amount: profit }]
  const title = `Balance sheet on ${showDate(date)}, ${sectionId ? nameOf(master.sections, sectionId) : 'all sections'}`

  const table = (heading: string, rows: Row[], totalLabel: string) => (
    <table>
      <thead><tr><th>{heading}</th><th className="num">৳</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td>{r.id ? <a href={link('reports', { view: 'book', account: r.id })}>{r.name}</a> : r.name}</td>
            <td className={r.amount < 0 ? 'num error' : 'num'}>{formatTaka(r.amount)}</td>
          </tr>
        ))}
        <tr><th>{totalLabel}</th><th className="num">{formatTaka(sum(rows))}</th></tr>
      </tbody>
    </table>
  )

  return (
    <section>
      <PrintHead company={master.company} title={title} />
      <div className="filters no-print">
        <label>On<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></label>
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
      </div>
      <Problem error={error} retry={load} />
      {!data && !error && date && <p>Loading…</p>}
      {data && (
        <>
          <p className="chips no-print">
            <button className="plain" onClick={() => window.print()}>Print or save PDF</button>
            <button className="plain" onClick={() => downloadCsv(title, [
              ['What we have', 'BDT'], ...have.map((r) => [r.name, takaCell(r.amount)]), ['Total', takaCell(sum(have))], [],
              ['What we owe', 'BDT'], ...owe.map((r) => [r.name, takaCell(r.amount)]), ['Total', takaCell(sum(owe))], [],
              ["Owners' share", 'BDT'], ...own.map((r) => [r.name, takaCell(r.amount)]), ['Total', takaCell(sum(own))],
            ])}>Excel (CSV)</button>
          </p>
          <div className="columns-2">
            {table('What we have (assets)', have, 'Total')}
            <div>
              {table('What we owe (liabilities)', owe, 'Total owed')}
              {table("Owners' share (equity)", own, "Total owners' share")}
              <p className="total">Owed + owners' share <strong>৳{formatTaka(sum(owe) + sum(own))}</strong></p>
            </div>
          </div>
          <small>Choose an account to see every entry in it. What each person owes or is owed is under People.</small>
        </>
      )}
    </section>
  )
}
