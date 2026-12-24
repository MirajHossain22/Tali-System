import { type FormEvent, useState } from 'react'
import { Choose, Modal, Result } from '../lib/fields'
import { useSave } from '../lib/save'
import { db } from '../lib/supabase'
import { type Master, type Person, PERSON_KINDS } from '../lib/types'

type FormProps = {
  people: Person[]
  /** The person to change; without one, a new person is added. */
  person?: Person
  /** What a new person is, when the screen already knows it. */
  kind?: string
  done: (id: string) => Promise<void>
}

export function PersonForm({ people, person, kind, done }: FormProps) {
  const [name, setName] = useState(person?.name ?? '')
  const [phone, setPhone] = useState(person?.phone ?? '')
  const [kinds, setKinds] = useState(person?.kinds ?? (kind ? [kind] : []))
  const [active, setActive] = useState(person?.active ?? true)
  const { busy, result, run, refuse } = useSave()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const row = { name: name.trim(), phone: phone.trim() || null, kinds }
    if (!row.name) return refuse('Enter a name')
    if (!kinds.length) return refuse('Choose at least one type')
    const twin = people.find((p) => p.id !== person?.id && p.name.toLowerCase() === row.name.toLowerCase())
    if (twin && !window.confirm(`There is already a "${twin.name}" (${twin.kinds.join(', ')}). Save another person with the same name?`)) return
    let saved = person?.id ?? ''
    const ok = await run(
      [row, active],
      (id) => {
        if (person) return db().from('people').update({ ...row, active }).eq('id', person.id)
        saved = id
        return db().from('people').upsert({ id, ...row }, { onConflict: 'id', ignoreDuplicates: true })
      },
      `Saved ${row.name}`,
    )
    if (ok) await done(saved)
  }

  return (
    <form onSubmit={submit} className="narrow">
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus={!person} /></label>
      <label>Phone (optional)<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} /></label>
      <fieldset>
        <legend>Type (one person can have several)</legend>
        <div className="checks">
          {PERSON_KINDS.map((k) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                checked={kinds.includes(k)}
                onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))}
              />
              {k}
            </label>
          ))}
        </div>
      </fieldset>
      {person && (
        <label className="check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active (switch off when they no longer work with you; their records stay)
        </label>
      )}
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : person ? 'Save changes' : 'Add person'}</button>
    </form>
  )
}

type ChooseProps = {
  label: string
  kind: 'supplier' | 'customer'
  value: string
  set: (id: string) => void
  all?: string
  master: Master
  reload: () => Promise<void>
}

/** Choose a supplier or customer, or add a new one without leaving the form. */
export function ChoosePerson({ label, kind, value, set, all, master, reload }: ChooseProps) {
  const [adding, setAdding] = useState(false)
  return (
    <div>
      <Choose label={label} value={value} list={master.people.filter((p) => p.active && p.kinds.includes(kind))} set={set} all={all} />
      <button type="button" className="link" onClick={() => setAdding(true)}>+ New {kind}</button>
      {adding && (
        <Modal title={`New ${kind}`} close={() => setAdding(false)}>
          <PersonForm people={master.people} kind={kind} done={async (id) => { await reload(); set(id); setAdding(false) }} />
        </Modal>
      )}
    </div>
  )
}
