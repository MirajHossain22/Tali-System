import { useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { addMonths, monthEnd, monthStart } from '../lib/dates'
import { Choose, nameOf } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { db, errorText, fetchAll, fetchTotals } from '../lib/supabase'
import type { LedgerRow, Master } from '../lib/types'
import { useLoad } from '../lib/useLoad'

export default function Reports({ master, isOwner }: { master: Master; isOwner: boolean }) {
  const [from, setFrom] = useState(monthStart(today()))
  const [to, setTo] = useState(today)
  const [sectionId, setSectionId] = useState('')
  const [busy, setBusy] = useState(false)

  const { data, error, load, setError } = useLoad(
    async () => (from && to && from <= to ? fetchTotals(from, to, sectionId || null) : undefined), [from, to, sectionId])

  const rows = master.accounts.flatMap((account) => {
    const total = data?.find((t) => t.account_id === account.id)
    return total ? [{ account, ...total }] : []
  })
  const income = rows.filter((r) => r.account.type === 'income').map((r) => ({ name: r.account.name, amount: r.credit - r.debit })).filter((r) => r.amount)
  const expense = rows.filter((r) => r.account.type === 'expense').map((r) => ({ name: r.account.name, amount: r.debit - r.credit })).filter((r) => r.amount)
  const money = rows.filter((r) => r.account.is_money)
  const sum = (list: { amount: number }[]) => list.reduce((total, r) => total + r.amount, 0)
  const profit = sum(income) - sum(expense)

  const section = sectionId ? nameOf(master.sections, sectionId) : 'All sections'
  const title = `${section}, ${from} to ${to}`

  function exportSummary() {
    downloadCsv(`Report ${title}`, [
      ['Report', title],
      [],
      ['Income', 'BDT'], ...income.map((r) => [r.name, takaCell(r.amount)]), ['Total income', takaCell(sum(income))],
      [],
      ['Expense', 'BDT'], ...expense.map((r) => [r.name, takaCell(r.amount)]), ['Total expense', takaCell(sum(expense))],
      [],
      ['Profit', takaCell(profit)],
      [],
      ['Cash and bank', 'Opening', 'In', 'Out', 'Closing'],
      ...money.map((r) => [r.account.name, takaCell(r.before), takaCell(r.debit), takaCell(r.credit), takaCell(r.before + r.debit - r.credit)]),
    ])
  }

  async function exportEntries() {
    setBusy(true)
    try {
      const entries = await fetchAll<LedgerRow>('ledger', ['entry_date', 'entry_no'], (q) => {
        const range = q.gte('entry_date', from).lte('entry_date', to)
        return sectionId ? range.eq('section_id', sectionId) : range
      })
      downloadCsv(`Entries ${title}`, [
        ['Date', 'Entry', 'Section', 'Description', 'Account', 'Person', 'Debit', 'Credit', 'Entered by', 'Status'],
        ...entries.flatMap((e) => e.lines.map((l) => [
          e.entry_date, e.entry_no, nameOf(master.sections, e.section_id), e.memo, nameOf(master.accounts, l.account_id),
          nameOf(master.people, l.person_id), l.amount > 0 ? takaCell(l.amount) : null, l.amount < 0 ? takaCell(-l.amount) : null,
          e.created_by_name,
          e.reversed_by_no !== null ? `Cancelled by #${e.reversed_by_no}` : e.reverses_no !== null ? `Cancels #${e.reverses_no}` : '',
        ])),
      ])
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const table = (heading: string, list: typeof income, totalLabel: string) => (
    <table>
      <thead><tr><th>{heading}</th><th className="num">৳</th></tr></thead>
      <tbody>
        {list.map((r) => <tr key={r.name}><td>{r.name}</td><td className="num">{formatTaka(r.amount)}</td></tr>)}
        <tr><th>{totalLabel}</th><th className="num">{formatTaka(sum(list))}</th></tr>
      </tbody>
    </table>
  )

  const lastMonth = addMonths(monthStart(today()), -1)
  return (
    <section>
      <div className="narrow fields no-print">
        <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
        <div className="pair">
          <label>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></label>
          <label>To<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></label>
        </div>
      </div>
      <p className="chips no-print">
        <button className="plain" onClick={() => { setFrom(monthStart(today())); setTo(today()) }}>This month</button>
        <button className="plain" onClick={() => { setFrom(lastMonth); setTo(monthEnd(lastMonth)) }}>Last month</button>
        <button className="plain" onClick={() => { setFrom(`${today().slice(0, 4)}-01-01`); setTo(today()) }}>This year</button>
      </p>
      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      {!data && !error && <p>{from && to && from <= to ? 'Loading…' : 'Choose a start date that is not after the end date.'}</p>}
      {data && (
        <>
          <h2>{title}</h2>
          <p className="chips no-print">
            <button onClick={() => window.print()}>Print or save PDF</button>
            <button onClick={exportSummary}>Excel (CSV)</button>
            <button disabled={busy} onClick={exportEntries}>All entries (CSV)</button>
          </p>
          {table('Income', income, 'Total income')}
          {table('Expense', expense, 'Total expense')}
          <p className={profit < 0 ? 'error' : undefined}><strong>{profit < 0 ? 'Loss' : 'Profit'}: ৳{formatTaka(Math.abs(profit))}</strong></p>
          <h2>Cash and bank</h2>
          <table>
            <thead><tr><th>Account</th><th className="num">Opening</th><th className="num">In</th><th className="num">Out</th><th className="num">Closing</th></tr></thead>
            <tbody>
              {money.map((r) => (
                <tr key={r.account.id}>
                  <td>{r.account.name}</td>
                  <td className="num">{formatTaka(r.before)}</td>
                  <td className="num">{formatTaka(r.debit)}</td>
                  <td className="num">{formatTaka(r.credit)}</td>
                  <td className="num">{formatTaka(r.before + r.debit - r.credit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <small>Cancelled entries are not counted. Purchases count as expense when bought, not when sold.</small>
        </>
      )}
      {isOwner && <CloseMonth />}
    </section>
  )
}

function CloseMonth() {
  const { data, error, load, setError } = useLoad(async () => {
    const { data, error } = await db().from('book_closings').select('closed_through').order('id', { ascending: false }).limit(1)
    if (error) throw error
    return { through: (data[0]?.closed_through ?? null) as string | null }
  }, [])
  const lastMonth = addMonths(monthStart(today()), -1)

  async function close(through: string | null, question: string) {
    if (!window.confirm(question)) return
    const { error } = await db().rpc('close_books', { p_through: through })
    if (error) setError(errorText(error))
    else await load()
  }

  // Close the month after the last closed one; the first time, close last month.
  const next = data?.through ? monthEnd(addMonths(monthStart(data.through), 1)) : monthEnd(lastMonth)
  const previous = data?.through ? monthEnd(addMonths(monthStart(data.through), -1)) : null
  return (
    <div className="no-print">
      <h2>Close months</h2>
      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      {data && (
        <>
          <p>{data.through ? `Closed up to ${data.through}.` : 'No month is closed.'} Nobody can add or cancel entries in a closed month.</p>
          <p className="chips">
            {next < today() && (
              <button onClick={() => close(next, `Close all months up to ${next}? Record salaries, meals and bills for them first.`)}>
                Close up to {next}
              </button>
            )}
            {data.through && (
              <button className="plain" onClick={() => close(previous, `Reopen ${data.through!.slice(0, 7)}? Its reports can change again.`)}>
                Reopen {data.through.slice(0, 7)}
              </button>
            )}
          </p>
        </>
      )}
    </div>
  )
}
