import { type FormEvent, useState } from 'react'
import { buildLines, ENTRY_KINDS, type EntryKind } from '../lib/entries'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useRemembered } from '../lib/remember'
import { useRoute } from '../lib/route'
import { useSave } from '../lib/save'
import type { Account, Master } from '../lib/types'

const KINDS = Object.entries(ENTRY_KINDS).map(([id, k]) => ({ id, name: k.label, group: k.group }))

/** Other screens open this form filled in, with ?kind=meal_deposit&person=…&to=5500 */
export default function NewEntry({ master }: { master: Master }) {
  const { params } = useRoute()
  const sections = master.sections.filter((s) => s.active)
  const accounts = master.accounts.filter((a) => a.active)
  const byCode = (code: string | null) => accounts.find((a) => a.code === code)?.id ?? ''

  const [kind, setKind] = useState<EntryKind>(() => (params.get('kind')! in ENTRY_KINDS ? params.get('kind') as EntryKind : 'expense'))
  const [sectionId, setSectionId] = useRemembered('section', sections)
  const [moneyId, setMoneyId] = useRemembered('money', accounts.filter((a) => a.is_money))
  const [date, setDate] = useState(today)
  const [fromId, setFromId] = useState(() => byCode(params.get('from')))
  const [toId, setToId] = useState(() => byCode(params.get('to')))
  const [personId, setPersonId] = useState(params.get('person') ?? '')
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const { busy, result, save, refuse } = useSave()

  const fromList = accounts.filter(ENTRY_KINDS[kind].credit)
  const toList = accounts.filter(ENTRY_KINDS[kind].debit)
  /** A list with one choice is selected automatically, and money comes from the account used last. */
  const pick = (list: Account[], id: string) =>
    list.length === 1 ? list[0] : list.find((a) => a.id === id) ?? (kind === 'transfer' ? undefined : list.find((a) => a.id === moneyId))
  const from = pick(fromList, fromId)
  const to = pick(toList, toId)
  const choose = (set: (id: string) => void) => (id: string) => {
    set(id)
    if (kind !== 'transfer' && accounts.find((a) => a.id === id)?.is_money) setMoneyId(id)
  }

  const needsPerson = Boolean(from?.requires_person || to?.requires_person)
  const personKind = from?.person_kind ?? to?.person_kind
  const people = master.people.filter((p) => p.active && (!personKind || p.kinds.includes(personKind)))
  const person = people.find((p) => p.id === personId)
  const section = sections.find((s) => s.id === sectionId)
  const paisa = parseTaka(amount)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!section || !from || !to || (needsPerson && !person) || paisa === null || !memo.trim()) {
      refuse(paisa === null ? 'Enter a valid amount, for example 1250.50' : 'Fill in every field')
      return
    }
    const args = {
      p_entry_date: date,
      p_section_id: section.id,
      p_memo: memo.trim(),
      p_lines: buildLines(to, from, paisa, person?.id ?? ''),
    }
    if (!(await save('post_entry', args, `Saved ৳${formatTaka(paisa)}: ${args.p_memo}`))) return
    setAmount('')
    setMemo('')
  }

  return (
    <form onSubmit={submit} className="narrow">
      <Choose
        label="What happened"
        value={kind}
        list={KINDS}
        set={(id) => {
          setKind((id || 'expense') as EntryKind)
          setFromId('')
          setToId('')
          setPersonId('')
        }}
      />
      <Choose label="Section" value={section?.id ?? ''} list={sections} set={setSectionId} />
      <label>
        Date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <Choose label="From" value={from?.id ?? ''} list={fromList} set={choose(setFromId)} />
      <Choose label="To" value={to?.id ?? ''} list={toList} set={choose(setToId)} />
      {needsPerson && (
        <>
          <Choose label="Person" value={person?.id ?? ''} list={people} set={setPersonId} />
          {people.length === 0 && <small>Add them first under People{personKind && ` with the type "${personKind}"`}.</small>}
        </>
      )}
      <label>
        Amount (৳)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      {paisa !== null && <small>৳{formatTaka(paisa)}</small>}
      <label>
        Description
        <input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} required />
      </label>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  )
}
