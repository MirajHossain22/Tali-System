import { type ReactNode, useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { addMonths, monthEnd, monthStart, showDate, showMonth } from '../lib/dates'
import { debitNormal } from '../lib/entries'
import { Chips, Choose, nameOf, Problem } from '../lib/fields'
import { formatTaka, today } from '../lib/money'
import { useRoute, useView } from '../lib/route'
import { db, errorText, fetchAll, fetchTotals, type Query } from '../lib/supabase'
import type { LedgerRow, Master, Sale, StatementLine } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import PrintHead from './PrintHead'
import { saleRows } from './Sales'

const VIEWS = { profit: 'Profit and loss', book: 'Cash book and accounts', products: 'Product sales', close: 'Close months' }
type View = keyof typeof VIEWS
type Period = { from: string; to: string; sectionId: string; title: string; master: Master }

export default function Reports({ master, isOwner }: { master: Master; isOwner: boolean }) {
  const [view, setView] = useView<View>('reports', isOwner ? ['profit', 'book', 'products', 'close'] : ['profit', 'book', 'products'])
  const [from, setFrom] = useState(monthStart(today()))
  const [to, setTo] = useState(today)
  const [sectionId, setSectionId] = useState('')
  const { close, ...open } = VIEWS

  const lastMonth = addMonths(monthStart(today()), -1)
  const period = (text: string, start: string, end: string) => (
    <button className="plain" onClick={() => { setFrom(start); setTo(end) }}>{text}</button>
  )
  const props: Period = {
    from, to, sectionId, master,
    title: `${sectionId ? nameOf(master.sections, sectionId) : 'All sections'}, ${from === to ? showDate(from) : `${showDate(from)} to ${showDate(to)}`}`,
  }

  return (
    <section>
      <Chips label="Report" views={(isOwner ? VIEWS : open) as typeof VIEWS} view={view} set={setView} />
      {view === 'close' ? <CloseMonth /> : (
        <>
          <div className="filters no-print">
            <Choose label="Section" value={sectionId} list={master.sections} set={setSectionId} all="All sections" />
            <label>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></label>
            <label>To<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></label>
          </div>
          <p className="chips no-print">
            {period('Today', today(), today())}
            {period('This month', monthStart(today()), today())}
            {period('Last month', lastMonth, monthEnd(lastMonth))}
            {period('This year', `${today().slice(0, 4)}-01-01`, today())}
          </p>
          {!from || !to || from > to ? <p>Choose a start date that is not after the end date.</p>
            : view === 'book' ? <Book {...props} />
            : view === 'products' ? <ProductSales {...props} />
            : <ProfitAndLoss {...props} />}
        </>
      )}
    </section>
  )
}

const print = <button className="plain" onClick={() => window.print()}>Print or save PDF</button>

type Line = { name: string; amount: number }
const sum = (list: Line[]) => list.reduce((total, r) => total + r.amount, 0)

function ProfitAndLoss({ from, to, sectionId, title, master }: Period) {
  const [busy, setBusy] = useState(false)
  const { data, error, load, setError } = useLoad(() => fetchTotals(from, to, sectionId || null), [from, to, sectionId])
  if (!data) return error ? <Problem error={error} retry={load} /> : <p>Loading…</p>

  const rows = master.accounts.flatMap((account) => {
    const total = data.find((t) => t.account_id === account.id)
    return total ? [{ account, ...total }] : []
  })
  const lines = (keep: (r: (typeof rows)[number]) => boolean): Line[] => rows.filter(keep)
    .map((r) => ({ name: r.account.name, amount: r.account.type === 'income' ? r.credit - r.debit : r.debit - r.credit })).filter((r) => r.amount)
  // 5000 to 5099 is what the sold goods cost; every other expense is the cost of running the company.
  const forGoods = (code: string) => code >= '5000' && code <= '5099'
  const income = lines((r) => r.account.type === 'income')
  const goods = lines((r) => r.account.type === 'expense' && forGoods(r.account.code))
  const expense = lines((r) => r.account.type === 'expense' && !forGoods(r.account.code))
  const money = rows.filter((r) => r.account.is_money)
  const gross = sum(income) - sum(goods)
  const profit = gross - sum(expense)

  function exportSummary() {
    const part = (heading: string, list: Line[], total: string) =>
      [[heading, 'BDT'], ...list.map((r) => [r.name, takaCell(r.amount)]), [total, takaCell(sum(list))], []]
    downloadCsv(`Report ${title}`, [
      ['Report', title],
      [],
      ...part('Income', income, 'Total income'),
      ...(goods.length ? [...part('Cost of goods', goods, 'Total cost of goods'), ['Gross profit', takaCell(gross)], []] : []),
      ...part('Expense', expense, 'Total expense'),
      ['Net profit', takaCell(profit)],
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

  const table = (heading: string, list: Line[], totalLabel: string) => (
    <table>
      <thead><tr><th>{heading}</th><th className="num">৳</th></tr></thead>
      <tbody>
        {list.map((r) => <tr key={r.name}><td>{r.name}</td><td className="num">{formatTaka(r.amount)}</td></tr>)}
        <tr><th>{totalLabel}</th><th className="num">{formatTaka(sum(list))}</th></tr>
      </tbody>
    </table>
  )
  const result = (name: 'Gross' | 'Net', amount: number) => (
    <p className={amount < 0 ? 'total error' : 'total'}>{name} {amount < 0 ? 'loss' : 'profit'} <strong>৳{formatTaka(Math.abs(amount))}</strong></p>
  )

  return (
    <>
      <PrintHead company={master.company} title={`Profit and loss: ${title}`} />
      <p className="chips no-print">
        {print}
        <button className="plain" onClick={exportSummary}>Excel (CSV)</button>
        <button className="plain" disabled={busy} onClick={exportEntries}>All entries (CSV)</button>
      </p>
      {table('Income', income, 'Total income')}
      {goods.length > 0 && <>{table('Cost of goods', goods, 'Total cost of goods')}{result('Gross', gross)}</>}
      {table('Expense', expense, 'Total expense')}
      {result('Net', profit)}
      <h2>Cash and bank</h2>
      <table className="stack two">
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
      <small>Cancelled entries are not counted. Goods from the product list cost money when they are sold; everything else when it is bought.</small>
    </>
  )
}

/** Every line of one account with a running balance: the cash book, the bank book or what one customer owes. */
function Book({ from, to, sectionId, title, master }: Period) {
  const asked = useRoute().params.get('account')
  const [accountId, setAccountId] = useState(asked ?? master.accounts.find((a) => a.code === '1000')!.id)
  const [personId, setPersonId] = useState('')
  const account = master.accounts.find((a) => a.id === accountId)
  const sign = account && !debitNormal(account) ? -1 : 1

  const { data, error, load } = useLoad(async () => {
    if (!accountId) return
    const inBook = (q: Query) => {
      q = q.eq('account_id', accountId).lte('entry_date', to)
      if (sectionId) q = q.eq('section_id', sectionId)
      return personId ? q.eq('person_id', personId) : q
    }
    const order = ['entry_date', 'entry_no', 'id']
    // One person has few lines, so read them all; for a whole account the database adds up what came before.
    if (personId) {
      const all = await fetchAll<StatementLine>('account_statement', order, inBook)
      return { before: all.filter((l) => l.entry_date < from).reduce((total, l) => total + l.amount, 0), lines: all.filter((l) => l.entry_date >= from) }
    }
    const [totals, lines] = await Promise.all([
      fetchTotals(from, to, sectionId || null),
      fetchAll<StatementLine>('account_statement', order, (q) => inBook(q).gte('entry_date', from)),
    ])
    return { before: totals.find((t) => t.account_id === accountId)?.before ?? 0, lines }
  }, [accountId, personId, from, to, sectionId])

  let balance = (data?.before ?? 0) * sign
  const opening = balance
  const rows = (data?.lines ?? []).map((l) => {
    balance += l.amount * sign
    return { ...l, change: l.amount * sign, balance }
  })
  const [plus, minus] = account?.is_money ? ['In', 'Out'] : ['Added', 'Reduced']
  const added = rows.reduce((total, r) => total + Math.max(r.change, 0), 0)
  const reduced = rows.reduce((total, r) => total + Math.max(-r.change, 0), 0)
  /** On a phone the date moves under the description, and In and Out become one column with a sign. */
  const line = (key: string | number, date: string, what: ReactNode, note: string, up: number, down: number, now: number) => (
    <tr key={key}>
      <td className="date wide-only">{showDate(date)}</td>
      <td>
        {what}
        <div><small><span className="phone-only">{showDate(date)}{note && ' · '}</span>{note}</small></div>
      </td>
      <td className="num wide-only">{up > 0 && formatTaka(up)}</td>
      <td className="num wide-only">{down > 0 && formatTaka(down)}</td>
      <td className="num phone-only">{up > down && '+'}{up !== down && formatTaka(up - down)}</td>
      <td className="num">{formatTaka(now)}</td>
    </tr>
  )
  const name = `${account?.name ?? ''}${personId ? `, ${nameOf(master.people, personId)}` : ''}`

  return (
    <>
      <PrintHead company={master.company} title={`${name}: ${title}`} />
      <div className="filters no-print">
        <Choose
          label="Account" value={accountId} set={(id) => { setAccountId(id); setPersonId('') }}
          list={[...master.accounts].sort((a, b) => Number(b.is_money) - Number(a.is_money))}
        />
        {account?.requires_person && <Choose label="Person" value={personId} list={master.people} set={setPersonId} all="Everyone" />}
      </div>
      <Problem error={error} retry={load} />
      {accountId && !data && !error && <p>Loading…</p>}
      {data && (
        <>
          <p className="chips no-print">
            {print}
            <button className="plain" onClick={() => downloadCsv(`${name} ${title}`, [
              ['Date', 'Entry', 'Section', 'Person', 'Description', plus, minus, 'Balance'],
              [from, null, null, null, 'Opening balance', null, null, takaCell(opening)],
              ...rows.map((r) => [r.entry_date, r.entry_no, nameOf(master.sections, r.section_id), nameOf(master.people, r.person_id), r.memo,
                r.change > 0 ? takaCell(r.change) : null, r.change < 0 ? takaCell(-r.change) : null, takaCell(r.balance)]),
            ])}>Excel (CSV)</button>
          </p>
          <table>
            <thead>
              <tr>
                <th className="wide-only">Date</th><th>Description</th><th className="num wide-only">{plus}</th><th className="num wide-only">{minus}</th>
                <th className="num phone-only">Change</th><th className="num">Balance (৳)</th>
              </tr>
            </thead>
            <tbody>
              {line('opening', from, 'Opening balance', '', 0, 0, opening)}
              {rows.map((r) => line(r.id, r.entry_date, r.memo,
                [`#${r.entry_no}`, !personId && nameOf(master.people, r.person_id), !sectionId && nameOf(master.sections, r.section_id)].filter(Boolean).join(' · '),
                Math.max(r.change, 0), Math.max(-r.change, 0), r.balance))}
              {line('closing', to, <strong>Closing balance</strong>, '', added, reduced, balance)}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}

type Sold = { product_id: string | null; quantity: number; amount: number; cost: number }

function ProductSales({ from, to, sectionId, title, master }: Period) {
  const [busy, setBusy] = useState(false)
  const { data, error, load, setError } = useLoad(async () => {
    const { data, error } = await db().rpc('product_sales', { p_from: from, p_to: to, p_section_id: sectionId || null })
    if (error) throw error
    return (data as Sold[]).map((r) => {
      const product = master.products.find((p) => p.id === r.product_id)
      return { ...r, name: product?.name ?? 'Services and other items', unit: product?.unit ?? '', profit: r.amount - r.cost }
    }).sort((a, b) => b.amount - a.amount)
  }, [from, to, sectionId])

  async function exportSales() {
    setBusy(true)
    try {
      const sales = await fetchAll<Sale>('sale_list', ['sale_date', 'entry_no'], (q) => {
        const range = q.gte('sale_date', from).lte('sale_date', to)
        return sectionId ? range.eq('section_id', sectionId) : range
      })
      downloadCsv(`Sales ${title}`, saleRows(sales, master))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(false)
  }

  if (!data) return error ? <Problem error={error} retry={load} /> : <p>Loading…</p>
  if (!data.length) return <p>No sales in this period.</p>
  const total = (key: 'amount' | 'cost' | 'profit') => data.reduce((t, r) => t + r[key], 0)
  return (
    <>
      <PrintHead company={master.company} title={`Product sales: ${title}`} />
      <p className="chips no-print">
        {print}
        <button className="plain" onClick={() => downloadCsv(`Product sales ${title}`, [
          ['Product', 'Sold', 'Unit', 'Sales', 'Cost', 'Profit'],
          ...data.map((r) => [r.name, r.quantity, r.unit, takaCell(r.amount), takaCell(r.cost), takaCell(r.profit)]),
        ])}>Excel (CSV)</button>
        <button className="plain" disabled={busy} onClick={exportSales}>Every sale (CSV)</button>
      </p>
      <table className="stack two">
        <thead><tr><th>Product</th><th className="num">Sold</th><th className="num">Sales (৳)</th><th className="num">Cost</th><th className="num">Profit</th></tr></thead>
        <tbody>
          {data.map((r) => (
            <tr key={r.product_id}>
              <td>{r.name}</td>
              <td className="num">{r.product_id && `${r.quantity} ${r.unit}`}</td>
              <td className="num">{formatTaka(r.amount)}</td>
              <td className="num">{formatTaka(r.cost)}</td>
              <td className={r.profit < 0 ? 'num error' : 'num'}>{formatTaka(r.profit)}</td>
            </tr>
          ))}
          <tr>
            <th colSpan={2}>Total</th>
            <th className="num">{formatTaka(total('amount'))}</th><th className="num">{formatTaka(total('cost'))}</th><th className="num">{formatTaka(total('profit'))}</th>
          </tr>
        </tbody>
      </table>
      <small>Discounts are taken off. Profit here is before rent, salary and other expenses.</small>
    </>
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
    <>
      <Problem error={error} retry={load} />
      {data && (
        <>
          <p>{data.through ? `Closed up to ${showDate(data.through)}.` : 'No month is closed.'} Nobody can add or cancel entries in a closed month.</p>
          <p className="chips">
            {next < today() && (
              <button onClick={() => close(next, `Close all months up to ${showDate(next)}? Record salaries, meals and bills for them first.`)}>
                Close up to {showDate(next)}
              </button>
            )}
            {data.through && (
              <button className="plain" onClick={() => close(previous, `Reopen ${showMonth(data.through!)}? Its reports can change again.`)}>
                Reopen {showMonth(data.through)}
              </button>
            )}
          </p>
        </>
      )}
    </>
  )
}
