import { type FormEvent, useRef, useState } from 'react'
import { buildLines, ENTRY_KINDS, type EntryKind } from '../lib/entries'
import { formatTaka, parseTaka, today } from '../lib/money'
import { db, errorText } from '../lib/supabase'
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
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const request = useRef<{ key: string; id: string }>(undefined)
  const sending = useRef(false)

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
    if (sending.current) return
    if (!section || !from || !to || (needsPerson && !person) || paisa === null || !memo.trim()) {
      setResult({ ok: false, text: paisa === null ? 'Enter a valid amount, for example 1250.50' : 'Fill in every field' })
      return
    }
    const args = {
      p_entry_date: date,
      p_section_id: section.id,
      p_memo: memo.trim(),
      p_lines: buildLines(to, from, paisa, person?.id ?? ''),
    }
    // Same content keeps the same request id, so retrying after a lost connection cannot post twice.
    const key = JSON.stringify(args)
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }

    sending.current = true
    setBusy(true)
    setResult(undefined)
    try {
      const { error } = await db().rpc('post_entry', { p_request_id: request.current.id, ...args })
      if (error) throw error
      request.current = undefined
      setResult({ ok: true, text: `Saved ৳${formatTaka(paisa)}: ${args.p_memo}` })
      setAmount('')
      setMemo('')
    } catch (e) {
      // A database error carries a code: it was refused. No code means the reply never arrived.
      const refused = Boolean((e as { code?: string }).code)
      setResult({
        ok: false,
        text: refused
          ? `Not saved: ${errorText(e)}`
          : `Not confirmed: ${errorText(e)}. Press Save again without changing anything; it will not be saved twice. If you close this screen, check the Ledger first.`,
      })
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const select = (label: string, value: string, list: { id: string; name: string }[], set: (id: string) => void) => (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)} required>
        <option value="">Choose…</option>
        {list.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  )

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
      {select('Section', section?.id ?? '', sections, setSectionId)}
      <label>
        Date
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required />
      </label>
      {select('From', from?.id ?? '', fromList, setFromId)}
      {select('To', to?.id ?? '', toList, setToId)}
      {needsPerson && select('Person', person?.id ?? '', people, setPersonId)}
      <label>
        Amount (৳)
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </label>
      {paisa !== null && <small>৳{formatTaka(paisa)}</small>}
      <label>
        Description
        <input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} required />
      </label>
      {result && <p role="alert" className={result.ok ? 'ok' : 'error'}>{result.text}</p>}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  )
}
