import type { SaveResult } from './save'

type Named = { id: string; name: string }

type ChooseProps = {
  label: string
  value: string
  list: Named[]
  set: (id: string) => void
  /** Text for the empty choice. When given, leaving it empty is allowed. */
  all?: string
}

export function Choose({ label, value, list, set, all }: ChooseProps) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)} required={!all}>
        <option value="">{all ?? 'Choose…'}</option>
        {list.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  )
}

export const Result = ({ result }: { result?: SaveResult }) =>
  result ? <p role="alert" className={result.ok ? 'ok' : 'error'}>{result.text}</p> : null

export const nameOf = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name ?? ''
