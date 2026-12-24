import { type FormEvent, useState } from 'react'
import { Result } from '../lib/fields'
import { link } from '../lib/route'
import type { SaveResult } from '../lib/save'
import { db, errorText } from '../lib/supabase'
import type { Master } from '../lib/types'

type Props = { master: Master; isOwner: boolean; reload: () => Promise<void> }
type Row = { id: string; name: string; active: boolean }

export default function Setup({ master, isOwner, reload }: Props) {
  const [result, setResult] = useState<SaveResult>()
  const [busy, setBusy] = useState(false)
  const { company } = master

  async function save(action: () => PromiseLike<{ error: unknown }>, done: string, form?: HTMLFormElement) {
    setBusy(true)
    try {
      const { error } = await action()
      if (error) throw error
      form?.reset()
      await reload()
      setResult({ ok: true, text: done })
    } catch (e) {
      setResult({ ok: false, text: errorText(e) })
    }
    setBusy(false)
  }
  const submit = (handler: (data: FormData, form: HTMLFormElement) => void) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handler(new FormData(event.currentTarget), event.currentTarget)
  }
  const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim()

  /** Next free code in a range, so new accounts sort beside similar ones. */
  function nextCode(from: number, to: number) {
    const used = master.accounts.map((a) => Number(a.code)).filter((c) => c >= from && c <= to)
    return String(Math.max(from - 1, ...used) + 1)
  }

  function rename(table: 'sections' | 'accounts', row: Row) {
    const name = window.prompt('New name:', row.name)?.trim()
    if (name && name !== row.name) void save(() => db().from(table).update({ name }).eq('id', row.id), `Renamed to ${name}`)
  }
  const toggle = (table: 'sections' | 'accounts', row: Row) =>
    save(() => db().from(table).update({ active: !row.active }).eq('id', row.id), `${row.name} is ${row.active ? 'off' : 'on'}`)

  const list = (table: 'sections' | 'accounts', rows: Row[]) => (
    <ul className="plain-list">
      {rows.map((row) => (
        <li key={row.id} className={row.active ? undefined : 'void'}>
          <span>{row.name}</span>
          <span className="chips">
            <button className="plain" disabled={busy} onClick={() => rename(table, row)}>Rename</button>
            <button className="plain" disabled={busy} onClick={() => toggle(table, row)}>{row.active ? 'Switch off' : 'Switch on'}</button>
          </span>
        </li>
      ))}
    </ul>
  )

  if (!isOwner) return <p>Only the owner can change the company, sections and accounts. Add and edit people under <a href={link('people')}>People</a>.</p>
  return (
    <section>
      <div aria-live="polite"><Result result={result} /></div>
      <h2>Company</h2>
      <form
        className="narrow"
        onSubmit={submit((data) => save(
          () => db().from('company').update({ name: text(data, 'name'), address: text(data, 'address') || null, phone: text(data, 'phone') || null }).eq('id', true),
          'Company details saved',
        ))}
      >
        <small>Printed at the top of invoices, salary sheets and reports.</small>
        <label>Name<input name="name" defaultValue={company.name} maxLength={100} required /></label>
        <label>Address<input name="address" defaultValue={company.address ?? ''} maxLength={200} /></label>
        <label>Phone<input name="phone" type="tel" defaultValue={company.phone ?? ''} maxLength={50} /></label>
        <button disabled={busy}>Save company</button>
      </form>

      <h2>Sections</h2>
      <p><small>Each part of the company with its own money, stock and profit. Switch one off when it closes; its records stay.</small></p>
      {list('sections', master.sections)}
      <form className="narrow" onSubmit={submit((data, form) => save(() => db().from('sections').insert({ name: text(data, 'name') }), 'Section added', form))}>
        <label>New section<input name="name" maxLength={100} required /></label>
        <button disabled={busy}>Add section</button>
      </form>

      <h2>Money accounts</h2>
      <p><small>Every place money is kept: a cash box, bank account, bKash or Nagad number.</small></p>
      {list('accounts', master.accounts.filter((a) => a.is_money))}
      <form
        className="narrow"
        onSubmit={submit((data, form) => save(
          () => db().from('accounts').insert({ code: nextCode(1000, 1099), name: text(data, 'name'), type: 'asset', is_money: true }), 'Account added', form))}
      >
        <label>New money account<input name="name" maxLength={100} required /></label>
        <button disabled={busy}>Add money account</button>
      </form>

      <h2>Office expense categories</h2>
      <p><small>Shown on Daily expense and on bills.</small></p>
      {list('accounts', master.accounts.filter((a) => a.code >= '5200' && a.code <= '5299'))}
      <form
        className="narrow"
        onSubmit={submit((data, form) => save(
          () => db().from('accounts').insert({ code: nextCode(5200, 5299), name: text(data, 'name'), type: 'expense', is_money: false }), 'Category added', form))}
      >
        <label>New category<input name="name" maxLength={100} required /></label>
        <button disabled={busy}>Add category</button>
      </form>

      <h2>All other accounts</h2>
      <details>
        <summary>Show</summary>
        {list('accounts', master.accounts.filter((a) => !a.is_money && !(a.code >= '5200' && a.code <= '5299')))}
      </details>
    </section>
  )
}
