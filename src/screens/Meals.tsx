import { type FormEvent, useState } from 'react'
import { addMonths, monthStart, showDate, showMonth } from '../lib/dates'
import { Choose, nameOf, Problem, Result } from '../lib/fields'
import { formatTaka, latinDigits, parseTaka, today } from '../lib/money'
import { useRemembered } from '../lib/remember'
import { link } from '../lib/route'
import { cancelEntry, useSave } from '../lib/save'
import { db, errorText, fetchAll } from '../lib/supabase'
import type { Master, MealDay, MealMonth, MealPerson, PersonBalance } from '../lib/types'
import { useLoad } from '../lib/useLoad'

const EATS = ['staff', 'director', 'partner']

export default function Meals({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const [date, setDate] = useState(today)
  const [sectionId, setSectionId] = useRemembered('section', sections)

  const { data, error, load, setError } = useLoad(async () => {
    if (!date || !sectionId) return
    const month = monthStart(date)
    const deposit = master.accounts.find((a) => a.code === '2400')!
    const [days, months, people, balances] = await Promise.all([
      fetchAll<MealDay>('meal_days', ['person_id'], (q) => q.eq('section_id', sectionId).eq('meal_date', date)),
      fetchAll<MealMonth>('meal_months', ['month'], (q) => q.eq('section_id', sectionId).eq('month', month)),
      fetchAll<MealPerson>('meal_month_people', ['person_id'], (q) => q.eq('section_id', sectionId).eq('month', month)),
      fetchAll<PersonBalance>('person_balances', ['person_id'], (q) => q.eq('account_id', deposit.id)),
    ])
    return { days, month: months[0] as MealMonth | undefined, people, deposits: new Map(balances.map((b) => [b.person_id, b.credit - b.debit])) }
  }, [date, sectionId])

  async function cancelSettlement(id: string) {
    try {
      if (await cancelEntry(id, `the meal settlement of ${showMonth(date)}`)) await load()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const month = data?.month
  const settled = Boolean(month?.settlement_id)
  const rate = month && month.meals > 0 ? (month.cost - (month.company_paid ?? 0)) / month.meals : 0
  const eaters = master.people.filter((p) =>
    (p.active && p.kinds.some((k) => EATS.includes(k))) || data?.days.some((d) => d.person_id === p.id))
  // Everyone with meals this month or money in the meal fund.
  const members = master.people.filter((p) => data?.people.some((m) => m.person_id === p.id) || data?.deposits.get(p.id))

  return (
    <section>
      <div className="filters">
        <label>
          Date
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <Choose label="Section" value={sectionId} list={sections} set={setSectionId} />
      </div>
      <Problem error={error} retry={load} />
      {!sectionId || !date ? <p>Choose a date and section.</p> : !data ? !error && <p>Loading…</p> : (
        <>
          {settled
            ? <p>Meals for {showMonth(date)} are settled and can no longer be changed.</p>
            : <DayForm key={date + sectionId} date={date} sectionId={sectionId} people={eaters} days={data.days} done={load} />}

          <h2>{showMonth(date)}</h2>
          <p>
            Bazar ৳{formatTaka(month?.cost ?? 0)}
            {settled && ` · company paid ৳${formatTaka(month?.company_paid ?? 0)}`}
            {' '}· {month?.meals ?? 0} meals · <strong>one meal ৳{formatTaka(rate)}</strong>
          </p>
          <p className="chips">
            <a className="button plain" href={link('entry', { kind: 'expense', to: '5500' })}>+ Bazar</a>
            <a className="button plain" href={link('entry', { kind: 'meal_deposit' })}>+ Meal deposit</a>
          </p>
          {members.length > 0 && (
            <table className="stack">
              <thead>
                <tr><th>Person</th><th className="num">Meals</th><th className="num">{settled ? 'Charged' : 'Estimate'}</th><th className="num">Deposit left</th></tr>
              </thead>
              <tbody>
                {members.map((p) => {
                  const row = data.people.find((m) => m.person_id === p.id)
                  const left = data.deposits.get(p.id) ?? 0
                  return (
                    <tr key={p.id}>
                      <td>{nameOf(master.people, p.id)}</td>
                      <td className="num">{row?.meals ?? 0}</td>
                      <td className="num">{formatTaka(row?.charged ?? Math.round(rate * (row?.meals ?? 0)))}</td>
                      <td className={left < 0 ? 'num error' : 'num'}>{formatTaka(left)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {!settled && <small>Estimates are taken from the deposits only when the month is settled.</small>}
          {month?.settlement_id && (
            <p><button className="plain" onClick={() => cancelSettlement(month.settlement_id!)}>Cancel settlement</button></p>
          )}
          {month && !settled && month.cost > 0 && month.meals > 0 && addMonths(monthStart(date), 1) <= today() && (
            <SettleForm key={date.slice(0, 7) + sectionId} month={month} done={load} />
          )}
        </>
      )}
    </section>
  )
}

type DayProps = { date: string; sectionId: string; people: { id: string; name: string }[]; days: MealDay[]; done: () => Promise<void> }

function DayForm({ date, sectionId, people, days, done }: DayProps) {
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(days.map((d) => [d.person_id, String(d.meals)])))
  const { busy, result, run, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    // Empty means nobody counted this person, unless a count was saved before.
    const rows = people
      .map((p) => ({ person_id: p.id, name: p.name, text: latinDigits((counts[p.id] ?? '').trim()) }))
      .filter((r) => r.text || days.some((d) => d.person_id === r.person_id))
    const bad = rows.find((r) => r.text && !/^\d{1,2}(\.\d)?$/.test(r.text))
    if (bad) return refuse(`${bad.name}: enter meals such as 1, 2 or 0.5`)
    if (!rows.length) return refuse('Enter meals for at least one person')
    const args = {
      p_date: date,
      p_section_id: sectionId,
      p_rows: rows.map((r) => ({ person_id: r.person_id, meals: Number(r.text || 0) })),
    }
    if (await run(args, () => db().rpc('save_meals', args), `Saved meals for ${showDate(date)}`)) await done()
  }

  if (!people.length) return <p>First add <a href={link('people')}>people</a> with the type "staff", "director" or "partner".</p>
  return (
    <form onSubmit={submit} className="narrow">
      <h2>Meals on {showDate(date)}</h2>
      {people.map((p) => (
        <label key={p.id} className="row">
          {p.name}
          <input inputMode="decimal" value={counts[p.id] ?? ''} onChange={(e) => setCounts({ ...counts, [p.id]: e.target.value })} />
        </label>
      ))}
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save meals'}</button>
    </form>
  )
}

function SettleForm({ month, done }: { month: MealMonth; done: () => Promise<void> }) {
  const [company, setCompany] = useState('')
  const { busy, result, save, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const paid = company.trim() ? parseTaka(company) : 0
    if (paid === null || paid >= month.cost) return refuse('The company share must be less than the bazar')
    if (await save('settle_meals', { p_section_id: month.section_id, p_month: month.month, p_company_paid: paid }, 'Settled')) await done()
  }

  return (
    <form onSubmit={submit} className="narrow">
      <h2>Settle {showMonth(month.month)}</h2>
      <small>Takes each person's share of the bazar from their deposit and locks the month's meals.</small>
      <label>
        Company pays (৳, empty for nothing)
        <input inputMode="decimal" value={company} onChange={(e) => setCompany(e.target.value)} />
      </label>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Settle month'}</button>
    </form>
  )
}
