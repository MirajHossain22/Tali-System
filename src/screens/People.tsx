import { type FormEvent, useState } from 'react'
import { downloadCsv, takaCell } from '../lib/csv'
import { addMonths, showDate } from '../lib/dates'
import { debitNormal } from '../lib/entries'
import { Choose, Modal, nameOf, Problem, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { go, link, type Screen, useRoute } from '../lib/route'
import { useSave } from '../lib/save'
import { db, errorText, fetchAll, type Query } from '../lib/supabase'
import { type Instalment, type Master, type Person, PERSON_KINDS, type PersonBalance, type StatementLine } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import { PersonForm } from './PersonForm'

const LOAN = { taken: 'We repay them', given: 'They repay us' }
type Props = { master: Master; reload: () => Promise<void> }

export default function People({ master, reload }: Props) {
  const id = useRoute().params.get('id')
  const person = master.people.find((p) => p.id === id)
  return person ? <PersonPage key={person.id} person={person} master={master} reload={reload} /> : <Directory master={master} reload={reload} />
}

function Directory({ master, reload }: Props) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState('')
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const { data, error, load } = useLoad(async () => {
    const [balances, schedule] = await Promise.all([
      fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id']),
      fetchAll<Instalment>('loan_schedule', ['due_date', 'id'], (q) => q.gt('unpaid', 0)),
    ])
    return { balances, schedule }
  }, [])

  const search = text.trim().toLowerCase()
  const found = master.people.filter((p) =>
    (all || p.active) && (!kind || p.kinds.includes(kind)) && (p.name.toLowerCase().includes(search) || p.phone?.includes(search)))
  const amounts = (p: Person) => master.accounts.flatMap((a) => {
    const b = data?.balances.find((x) => x.person_id === p.id && x.account_id === a.id)
    const amount = b ? (debitNormal(a) ? b.debit - b.credit : b.credit - b.debit) : 0
    return amount ? [{ name: a.name, amount }] : []
  })

  return (
    <section>
      <div className="filters">
        <label>Name or phone<input type="search" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <Choose label="Type" value={kind} list={PERSON_KINDS.map((k) => ({ id: k, name: k }))} set={setKind} all="Everyone" />
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also former</label>
        <button onClick={() => setAdding(true)}>+ Add person</button>
      </div>
      {adding && (
        <Modal title="New person" close={() => setAdding(false)}>
          <PersonForm people={master.people} kind={kind} done={async (id) => { await reload(); go('people', { id }) }} />
        </Modal>
      )}
      <Problem error={error} retry={load} />
      {found.length === 0 ? <p>{master.people.length ? 'Nobody found.' : 'Nobody yet. Add partners, staff, suppliers and customers here.'}</p> : (
        <table>
          <thead><tr><th>Name</th><th className="num">Balances now (৳)</th></tr></thead>
          <tbody>
            {found.map((p) => (
              <tr key={p.id} className={p.active ? undefined : 'void'}>
                <td>
                  <a href={link('people', { id: p.id })}>{p.name}</a><br />
                  <small>{p.kinds.join(', ')}{p.phone && <> · <a href={`tel:${p.phone}`}>{p.phone}</a></>}</small>
                </td>
                <td className="num">{amounts(p).map((b) => <div key={b.name}><small>{b.name}</small> {formatTaka(b.amount)}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && data.schedule.length > 0 && !search && !kind && (
        <>
          <h2>Loan instalments to pay or collect</h2>
          <Instalments rows={data.schedule} master={master} />
        </>
      )}
    </section>
  )
}

function Instalments({ rows, master, remove }: { rows: Instalment[]; master: Master; remove?: (row: Instalment) => void }) {
  return (
    <table>
      <thead><tr><th>Due</th><th className="num">Instalment</th><th className="num">Unpaid</th></tr></thead>
      <tbody>
        {rows.map((row) => {
          const late = row.unpaid > 0 && row.due_date < today()
          return (
            <tr key={row.id} className={row.unpaid === 0 ? 'void' : undefined}>
              <td>
                {!remove && <><a href={link('people', { id: row.person_id })}>{nameOf(master.people, row.person_id)}</a><br /></>}
                {showDate(row.due_date)}{late && <span className="badge bad">Overdue</span>}<br />
                <small>{LOAN[row.kind]}</small>
              </td>
              <td className="num">
                {formatTaka(row.amount)}
                {remove && row.unpaid > 0 && <div><button className="plain" onClick={() => remove(row)}>Remove</button></div>}
              </td>
              <td className="num">{row.unpaid === 0 ? 'Paid' : formatTaka(row.unpaid)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** The usual next step for each type of person: [text, screen, details to fill in]. */
const ACTIONS: Record<string, [string, Screen, Record<string, string>][]> = {
  customer: [['New sale', 'sales', { view: 'new' }], ['Receive an old due', 'entry', { kind: 'customer_paid' }]],
  supplier: [['New bill', 'bills', { view: 'new' }], ['Pay an old due', 'entry', { kind: 'pay_supplier' }]],
  staff: [['Pay advance', 'entry', { kind: 'advance_given' }], ['Meal deposit', 'entry', { kind: 'meal_deposit' }]],
  director: [['Pay advance', 'entry', { kind: 'advance_given' }]],
  partner: [
    ['Invest', 'entry', { kind: 'investment' }], ['Withdraw', 'entry', { kind: 'withdrawal' }], ['Pay profit share', 'entry', { kind: 'profit_paid' }],
  ],
  lender: [['Loan taken', 'entry', { kind: 'loan_taken' }], ['Repay loan', 'entry', { kind: 'loan_repaid' }]],
}

function PersonPage({ person, master, reload }: Props & { person: Person }) {
  const [editing, setEditing] = useState(false)
  const { data, error, load, setError } = useLoad(async () => {
    const mine = (q: Query) => q.eq('person_id', person.id)
    const [schedule, balances, lines] = await Promise.all([
      fetchAll<Instalment>('loan_schedule', ['due_date', 'id'], mine),
      fetchAll<PersonBalance>('person_balances', ['account_id'], mine),
      fetchAll<StatementLine>('person_statement', ['entry_date', 'id'], mine),
    ])
    return { schedule, balances, lines }
  }, [person.id])

  async function remove(row: Instalment) {
    if (!window.confirm(`Remove the instalment of ৳${formatTaka(row.amount)} due ${showDate(row.due_date)}?`)) return
    const { error } = await db().from('loan_instalments').update({ active: false }).eq('id', row.id)
    if (error) setError(errorText(error))
    else await load()
  }

  const account = (id: string) => master.accounts.find((a) => a.id === id)!
  /** Positive when the line adds to what the account holds for this person. */
  const change = (line: StatementLine) => (debitNormal(account(line.account_id)) ? line.amount : -line.amount)
  /** What is left of their loans. Without a loan on the books there is nothing to plan. */
  const left = (code: string, sign: 1 | -1) => {
    const b = data?.balances.find((x) => account(x.account_id).code === code)
    return b ? (b.debit - b.credit) * sign : 0
  }
  const owed = { taken: left('2100', -1), given: left('1200', 1) }
  const actions = person.active ? person.kinds.flatMap((k) => ACTIONS[k] ?? []) : []
  const texts = actions.map(([text]) => text)

  return (
    <section>
      <p className="no-print"><a href={link('people')}>← Everyone</a></p>
      <div className="line">
        <div>
          <h2>{person.name}{!person.active && <span className="badge warn">Former</span>}</h2>
          <small>{person.kinds.join(', ')}{person.phone && <> · <a href={`tel:${person.phone}`}>{person.phone}</a></>}</small>
        </div>
        <button className="plain no-print" onClick={() => setEditing(true)}>Edit</button>
      </div>
      {editing && (
        <Modal title={person.name} close={() => setEditing(false)}>
          <PersonForm people={master.people} person={person} done={async () => { await reload(); setEditing(false) }} />
        </Modal>
      )}
      {actions.length > 0 && (
        <p className="chips no-print">
          {actions.filter(([text], i) => texts.indexOf(text) === i).map(([text, screen, details]) => (
            <a
              key={text} className="button plain"
              href={link(screen, { ...details, [screen === 'sales' ? 'customer' : screen === 'bills' ? 'supplier' : 'person']: person.id })}
            >
              {text}
            </a>
          ))}
        </p>
      )}
      <Problem error={error} retry={load} />
      {!data && !error && <p>Loading…</p>}
      {data && (
        <>
          {data.balances.length === 0 ? <p>Nothing recorded for this person yet.</p> : (
            <table className="stack">
              <thead><tr><th>Account</th><th className="num">Balance</th><th className="num">Added</th><th className="num">Reduced</th></tr></thead>
              <tbody>
                {data.balances.map((b) => {
                  const [added, reduced] = debitNormal(account(b.account_id)) ? [b.debit, b.credit] : [b.credit, b.debit]
                  return (
                    <tr key={b.account_id}>
                      <td>{account(b.account_id).name}</td>
                      <td className="num"><strong>{formatTaka(added - reduced)}</strong></td>
                      <td className="num">{formatTaka(added)}</td>
                      <td className="num">{formatTaka(reduced)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {data.schedule.length > 0 && <><h2>Loan instalments</h2><Instalments rows={data.schedule} master={master} remove={remove} /></>}
          {(owed.taken > 0 || owed.given > 0) && <PlanForm person={person} owed={owed} done={load} />}

          {data.lines.length > 0 && (
            <>
              <h2>Statement</h2>
              <p className="chips no-print">
                <button className="plain" onClick={() => window.print()}>Print or save PDF</button>
                <button className="plain" onClick={() => downloadCsv(`Statement ${person.name}`, [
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
                      <td className="date">{showDate(l.entry_date)}<br /><small>#{l.entry_no}</small></td>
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

type PlanProps = { person: Person; owed: Record<Instalment['kind'], number>; done: () => Promise<void> }

function PlanForm({ person, owed, done }: PlanProps) {
  const [kind, setKind] = useState<Instalment['kind']>(owed.taken > 0 ? 'taken' : 'given')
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
    if (paisa * times > owed[kind]) return refuse(`The plan is ৳${formatTaka(paisa * times)}, but only ৳${formatTaka(Math.max(owed[kind], 0))} of this loan is left`)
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
      <summary>Plan loan instalments</summary>
      <form onSubmit={submit} className="narrow">
        <small>This is only the plan. Record each repayment with New entry; the plan updates by itself.</small>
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
