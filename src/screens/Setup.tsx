import { type FormEvent, useState } from 'react'
import { db, errorText } from '../lib/supabase'
import { type Master, PERSON_KINDS } from '../lib/types'

type Props = { master: Master; isOwner: boolean; reload: () => Promise<void> }

export default function Setup({ master, isOwner, reload }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(action: () => PromiseLike<{ error: unknown }>, form?: HTMLFormElement) {
    setBusy(true)
    setError('')
    try {
      const { error } = await action()
      if (error) throw error
      form?.reset()
      await reload()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const submit = (handler: (data: FormData, form: HTMLFormElement) => void) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handler(new FormData(event.currentTarget), event.currentTarget)
  }

  const toggle = (table: 'sections' | 'people' | 'accounts', row: { id: string; active: boolean }) => (
    <button className="plain" disabled={busy} onClick={() => save(() => db().from(table).update({ active: !row.active }).eq('id', row.id))}>
      {row.active ? 'Deactivate' : 'Activate'}
    </button>
  )

  /** Next free code: money accounts use 10xx, expense categories 52xx. */
  const nextCode = (from: number, to: number) => {
    const used = master.accounts.map((a) => Number(a.code)).filter((c) => c >= from && c <= to)
    return String(Math.max(from - 1, ...used) + 1)
  }

  return (
    <section>
      {error && <p role="alert" className="error">{error}</p>}

      <h2>People</h2>
      <form
        className="narrow"
        onSubmit={submit((data, form) => {
          const kinds = data.getAll('kinds').map(String)
          if (!kinds.length) return setError('Choose at least one type for this person')
          void save(() => db().from('people').insert({
            name: String(data.get('name')).trim(),
            phone: String(data.get('phone')).trim() || null,
            kinds,
          }), form)
        })}
      >
        <label>Name<input name="name" required /></label>
        <label>Phone<input name="phone" type="tel" /></label>
        <fieldset>
          <legend>Type (one person can have several)</legend>
          {PERSON_KINDS.map((k) => (
            <label key={k} className="check"><input type="checkbox" name="kinds" value={k} />{k}</label>
          ))}
        </fieldset>
        <button disabled={busy}>Add person</button>
      </form>
      <ul>
        {master.people.map((p) => (
          <li key={p.id} className={p.active ? undefined : 'void'}>
            {p.name} <small>{p.kinds.join(', ')}{p.phone && ` · ${p.phone}`}</small> {toggle('people', p)}
          </li>
        ))}
      </ul>

      {isOwner && (
        <>
          <h2>Sections</h2>
          <form
            className="narrow"
            onSubmit={submit((data, form) => void save(() => db().from('sections').insert({ name: String(data.get('name')).trim() }), form))}
          >
            <label>Name<input name="name" required /></label>
            <button disabled={busy}>Add section</button>
          </form>
          <ul>
            {master.sections.map((s) => (
              <li key={s.id} className={s.active ? undefined : 'void'}>
                <input
                  aria-label="Section name"
                  defaultValue={s.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name && name !== s.name) void save(() => db().from('sections').update({ name }).eq('id', s.id))
                  }}
                /> {toggle('sections', s)}
              </li>
            ))}
          </ul>

          <h2>Accounts and expense categories</h2>
          <form
            className="narrow"
            onSubmit={submit((data, form) => {
              const money = data.get('group') === 'money'
              void save(() => db().from('accounts').insert({
                name: String(data.get('name')).trim(),
                code: money ? nextCode(1000, 1099) : nextCode(5200, 5299),
                type: money ? 'asset' : 'expense',
                is_money: money,
              }), form)
            })}
          >
            <label>Name<input name="name" required /></label>
            <label>
              Kind
              <select name="group">
                <option value="expense">Expense category</option>
                <option value="money">Cash, bank or mobile wallet</option>
              </select>
            </label>
            <button disabled={busy}>Add account</button>
          </form>
          <ul>
            {master.accounts.map((a) => (
              <li key={a.id} className={a.active ? undefined : 'void'}>
                {a.name} <small>{a.is_money ? 'money' : a.type}</small> {toggle('accounts', a)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
