import { type FormEvent, useState } from 'react'
import { buildLines, ENTRY_KINDS, type EntryKind } from '../lib/entries'
import { Choose, Result } from '../lib/fields'
import { formatTaka, parseTaka, today } from '../lib/money'
import { useSave } from '../lib/save'
import type { Master } from '../lib/types'

export default function NewEntry({ master }: { master: Master }) {
  const sections = master.sections.filter((s) => s.active)
  const [kind, setKind] = useState<EntryKind>('expense')
  const [sectionId, setSectionId] = useState('')
  const [date, setDate] = useState(today)
  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [personId, setPersonId] = useState('')
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const { busy, result, save, refuse } = useSave()

  const accounts = master.accounts.filter((a) => a.active)
  const fromList = accounts.filter(ENTRY_KINDS[kind].credit)
  const toList = accounts.filter(ENTRY_KINDS[kind].debit)
  // A list with one choice is selected automatically; otherwise the user must choose.
  const from = fromList.length === 1 ? fromList[0] : fromList.find((a) => a.id === fromId)
  const to = toList.length === 1 ? toList[0] : toList.find((a) => a.id === toId)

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
      <label>
        What happened
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as EntryKind)
            setFromId('')
            setToId('')
            setPersonId('')
          }}
        >
          {Object.entries(ENTRY_KINDS).map(([id, k]) => <option key={id} value={id}>{k.label}</option>)}
        </select>
      </label>
      <Choose label="Section" value={section?.id ?? ''} list={sections} set={setSectionId} />
      <label>
        Date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <Choose label="From" value={from?.id ?? ''} list={fromList} set={setFromId} />
      <Choose label="To" value={to?.id ?? ''} list={toList} set={setToId} />
      {needsPerson && <Choose label="Person" value={person?.id ?? ''} list={people} set={setPersonId} />}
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
