import { type FormEvent, useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { addMonths } from '../lib/dates'
import { debitNormal } from '../lib/entries'
import { Choose, nameOf, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useSave } from '../lib/save'
import { db, errorText, fetchAll } from '../lib/supabase'
import type { Instalment, Master, Person, PersonBalance, StatementLine } from '../lib/types'
import { useLoad } from '../lib/useLoad'

const LOAN = { taken: 'We repay them', given: 'They repay us' }

export default function People({ master }: { master: Master }) {
  const [personId, setPersonId] = useState('')
  const person = master.people.find((p) => p.id === personId)

  const { data, error, load, setError } = useLoad(async () => {
    const [schedule, balances, lines] = await Promise.all([
      fetchAll<Instalment>('loan_schedule', ['due_date', 'id'], (q) => (personId ? q.eq('person_id', personId) : q.gt('unpaid', 0))),
      personId ? fetchAll<PersonBalance>('person_balances', ['account_id'], (q) => q.eq('person_id', personId)) : [],
      personId ? fetchAll<StatementLine>('person_statement', ['entry_date', 'id'], (q) => q.eq('person_id', personId)) : [],
    ])
    return { schedule, balances, lines }
  }, [personId])

  async function remove(row: Instalment) {
    if (!window.confirm(`Remove the instalment of ৳${formatTaka(row.amount)} due ${row.due_date}?`)) return
    const { error } = await db().from('loan_instalments').update({ active: false }).eq('id', row.id)
    if (error) setError(errorText(error))
    else await load()
  }

  const account = (id: string) => master.accounts.find((a) => a.id === id)!
  /** Positive when the line adds to what the account holds for this person. */
  const change = (line: StatementLine) => (debitNormal(account(line.account_id)) ? line.amount : -line.amount)

  const instalments = data && data.schedule.length > 0 && (
    <table>
      <thead><tr><th>Due</th><th className="num">Instalment</th><th className="num">Unpaid</th></tr></thead>
      <tbody>
        {data.schedule.map((row) => {
          const late = row.unpaid > 0 && row.due_date < today()
          return (
            <tr key={row.id} className={row.unpaid === 0 ? 'void' : undefined}>
              <td>
                {!person && <><strong>{nameOf(master.people, row.person_id)}</strong><br /></>}
                {row.due_date}{late && <span className="error"> OVERDUE</span>}<br />
                <small>{LOAN[row.kind]}</small>
              </td>
              <td className="num">
                {formatTaka(row.amount)}
                {person && row.unpaid > 0 && <div><button className="plain" onClick={() => remove(row)}>Remove</button></div>}
              </td>
              <td className="num">{row.unpaid === 0 ? 'Paid' : formatTaka(row.unpaid)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )

  return (
    <section>
      <div className="narrow fields no-print">
        <Choose label="Person" value={personId} list={master.people} set={setPersonId} all="Everyone: loan instalments to pay" />
      </div>
      {error && <p role="alert" className="error">{error} <button onClick={load}>Retry</button></p>}
      {!data && !error && <p>Loading…</p>}
      {data && !person && (instalments || <p>No unpaid loan instalments. Choose a person to see their profile.</p>)}
      {data && person && (
        <>
          <h2>{person.name}</h2>
          <p><small>{person.kinds.join(', ')}{person.phone && ` · ${person.phone}`}</small></p>
          {data.balances.length === 0 ? <p>Nothing recorded for this person yet.</p> : (
            <table>
              <thead><tr><th>Account</th><th className="num">Balance</th><th className="num">Added</th><th className="num">Reduced</th></tr></thead>
              <tbody>
                {data.balances.map((b) => {
                  const [added, reduced] = debitNormal(account(b.account_id)) ? [b.debit, b.credit] : [b.credit, b.debit]
                  return (
                    <tr key={b.account_id}>
                      <td>{account(b.account_id).name}</td>
                      <td className="num">{formatTaka(added - reduced)}</td>
                      <td className="num">{formatTaka(added)}</td>
                      <td className="num">{formatTaka(reduced)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          <h2>Loan instalments</h2>
          {instalments || <p>No instalments planned.</p>}
          <PlanForm key={person.id} person={person} done={load} />

          {data.lines.length > 0 && (
            <>
              <h2>Statement</h2>
              <p className="chips no-print">
                <button onClick={() => window.print()}>Print or save PDF</button>
                <button onClick={() => downloadCsv(`Statement ${person.name}`, [
                  ['Date', 'Entry', 'Section', 'Description', 'Account', 'Change (BDT)'],
                  ...data.lines.map((l) => [l.entry_date, l.entry_no, nameOf(master.sections, l.section_id), l.memo,
                    account(l.account_id).name, takaCell(change(l))]),
                ])}>Excel (CSV)</button>
              </p>
              <table>
                <thead><tr><th>Date</th><th>Details</th><th className="num">Change (৳)</th></tr></thead>
                <tbody>
                  {data.lines.toReversed().map((l) => (
                    <tr key={l.id}>
                      <td>{l.entry_date}<br /><small>#{l.entry_no}</small></td>
                      <td>{l.memo}<br /><small>{account(l.account_id).name} · {nameOf(master.sections, l.section_id)}</small></td>
                      <td className="num">{change(l) > 0 && '+'}{formatTaka(change(l))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  )
}

function PlanForm({ person, done }: { person: Person; done: () => Promise<void> }) {
  const [kind, setKind] = useState<Instalment['kind']>('taken')
  const [date, setDate] = useState('')
  const [amount, setAmount] = useState('')
  const [count, setCount] = useState('1')
  const { busy, result, run, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const paisa = parseTaka(amount)
    const times = Number(count)
    if (paisa === null) return refuse('Enter a valid amount, for example 5000')
    if (!Number.isInteger(times) || times < 1 || times > 120) return refuse('Enter between 1 and 120 instalments')
    const ok = await run(
      [person.id, kind, date, paisa, times],
      // Ids are derived from one id, so a retry adds nothing twice.
      (id) => db().from('loan_instalments').upsert(
        Array.from({ length: times }, (_, i) => ({
          id: id.slice(0, -2) + i.toString(16).padStart(2, '0'),
          person_id: person.id, kind, due_date: addMonths(date, i), amount: paisa,
        })),
        { onConflict: 'id', ignoreDuplicates: true },
      ),
      'Instalments added',
    )
    if (!ok) return
    setAmount('')
    await done()
  }

  return (
    <details className="no-print">
      <summary>Add instalments</summary>
      <form onSubmit={submit} className="narrow">
        <small>This is only the plan. Record the loan itself and each repayment with New entry; the plan updates by itself.</small>
        <label>
          Loan
          <select value={kind} onChange={(e) => setKind(e.target.value as Instalment['kind'])}>
            <option value="taken">{LOAN.taken}</option>
            <option value="given">{LOAN.given}</option>
          </select>
        </label>
        <label>
          First due date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Amount each month (৳)
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </label>
        <label>
          Number of months
          <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} required />
        </label>
        <Result result={result} />
        <button disabled={busy}>{busy ? 'Saving…' : 'Add instalments'}</button>
      </form>
    </details>
  )
}
