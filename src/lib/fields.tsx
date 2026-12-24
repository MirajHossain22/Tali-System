import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SaveResult } from './save'

type Named = { id: string; name: string; phone?: string | null; group?: string }

type ChooseProps = {
  label: string
  value: string
  list: Named[]
  set: (id: string) => void
  /** Text for the empty choice. When given, leaving it empty is allowed. */
  all?: string
}

/** Two people can share a name; the phone number then tells them apart. */
function distinct(list: Named[]) {
  const count = new Map<string, number>()
  for (const { name } of list) count.set(name, (count.get(name) ?? 0) + 1)
  return list.map((x) => (count.get(x.name)! > 1 ? { ...x, name: `${x.name} (${x.phone || x.group || x.id.slice(0, 4)})` } : x))
}

/** A normal list while it is short, and a box you can type in once it is long. */
export function Choose(props: ChooseProps) {
  const list = distinct(props.list)
  if (list.length > 25) return <Search {...props} list={list} />
  const groups = [...new Set(list.map((x) => x.group))]
  const options = (items: Named[]) => items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)
  return (
    <label>
      {props.label}
      <select value={props.value} onChange={(e) => props.set(e.target.value)} required={!props.all}>
        <option value="">{props.all ?? 'Choose…'}</option>
        {groups.map((group) => {
          const items = options(list.filter((x) => x.group === group))
          return group ? <optgroup key={group} label={group}>{items}</optgroup> : items
        })}
      </select>
    </label>
  )
}

function Search({ label, value, list, set, all }: ChooseProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const nameNow = () => list.find((x) => x.id === value)?.name ?? ''
  const [text, setText] = useState(nameNow)
  const reported = useRef(value)

  // The form can change the choice too, for example when it is emptied after saving.
  useEffect(() => {
    if (value === reported.current) return
    reported.current = value
    setText(nameNow())
  }, [value])
  useEffect(() => {
    input.current!.setCustomValidity(text.trim() && !value ? 'Choose a name from the list' : '')
  }, [text, value])

  function type(next: string) {
    setText(next)
    reported.current = list.find((x) => x.name.toLowerCase() === next.trim().toLowerCase())?.id ?? ''
    set(reported.current)
  }

  return (
    <label>
      {label}
      <input
        ref={input}
        list={id}
        value={text}
        placeholder={all ?? 'Type to search…'}
        onFocus={(e) => e.target.select()}
        onChange={(e) => type(e.target.value)}
        required={!all}
        autoComplete="off"
      />
      <datalist id={id}>{list.map((x) => <option key={x.id} value={x.name}>{x.group}</option>)}</datalist>
    </label>
  )
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal()
  }, [])
  return createPortal(
    // React passes events on to the form that opened this window; saving here must not submit that one.
    <dialog ref={dialog} aria-label={title} onClose={close} onSubmit={(e) => e.stopPropagation()}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="plain" onClick={close}>Close</button>
      </header>
      {children}
    </dialog>,
    document.body,
  )
}

type ChipsProps<T extends string> = { label: string; views: Record<T, string>; view: T; set: (view: T) => void }

/** The buttons at the top of a screen that switch between its parts. */
export function Chips<T extends string>({ label, views, view, set }: ChipsProps<T>) {
  return (
    <div className="chips views no-print" role="group" aria-label={label}>
      {(Object.keys(views) as T[]).map((v) => (
        <button key={v} type="button" aria-pressed={v === view} onClick={() => set(v)}>{views[v]}</button>
      ))}
    </div>
  )
}

export const Result = ({ result }: { result?: SaveResult }) =>
  result ? <p role="alert" className={result.ok ? 'ok' : 'error'}>{result.text}</p> : null

export const Problem = ({ error, retry }: { error: string; retry: () => void }) =>
  error ? <p role="alert" className="error">{error} <button type="button" onClick={retry}>Retry</button></p> : null

export const nameOf = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name ?? ''
