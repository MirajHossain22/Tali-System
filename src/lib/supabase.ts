import { createClient } from '@supabase/supabase-js'
import type { AccountTotal } from './types'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY // the publishable key; the database rules protect the data

const NO_ANSWER = 'The server did not answer in time'

/** Ends every request after 20 seconds, so a bad connection gives a message instead of "Saving…" forever. */
const withTimeLimit: typeof fetch = (input, init) => {
  const stop = new AbortController()
  // An AbortError on purpose: after any other failure the library repeats a read three times, which would take minutes.
  setTimeout(() => stop.abort(new DOMException(NO_ANSWER, 'AbortError')), 20_000)
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal })
}

/** null until .env is filled in; App shows setup help instead of a blank page. */
export const supabase = url && key ? createClient(url, key, { global: { fetch: withTimeLimit } }) : null

export const db = () => {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

const select = (table: string) => db().from(table).select('*')
export type Query = ReturnType<typeof select>

/**
 * The API returns a limited number of rows per request. Read every page so a
 * list or total is never silently cut off. `order` must identify rows uniquely.
 */
export async function fetchAll<T>(table: string, order: string[], filter = (q: Query) => q): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    let query = filter(select(table))
    for (const column of order) query = query.order(column)
    const { data, error } = await query.range(rows.length, rows.length + 999)
    if (error) throw error
    if (data.length === 0) return rows
    rows.push(...(data as T[]))
  }
}

/** The newest `limit` rows of a view that has entry_no. */
export async function fetchLatest<T extends { entry_no: number }>(table: string, limit: number, filter = (q: Query) => q): Promise<T[]> {
  const rows: T[] = []
  while (rows.length < limit) {
    let query = filter(select(table))
    if (rows.length) query = query.lt('entry_no', rows[rows.length - 1].entry_no)
    const { data, error } = await query.order('entry_no', { ascending: false }).limit(limit - rows.length)
    if (error) throw error
    if (!data.length) break
    rows.push(...(data as T[]))
  }
  return rows
}

/** Movement of every account in a period; null means all sections. One row per account. */
export async function fetchTotals(from: string, to: string, sectionId: string | null): Promise<AccountTotal[]> {
  const { data, error } = await db().rpc('account_totals', { p_from: from, p_to: to, p_section_id: sectionId })
  if (error) throw error
  return data as AccountTotal[]
}

type Failure = { name?: string; message?: string; code?: unknown; hint?: string; details?: string; stack?: string }

const NO_CONNECTION = /failed to fetch|networkerror|load failed/i
/** Refused by one of our own rules, a double name or number, or signed out: nothing is wrong with the app. */
const NORMAL_CODE = /^(P0001|23505|PGRST30\d)$/

function isMistake({ name = '', message = '', code }: Failure, error: unknown) {
  if (message.endsWith(NO_ANSWER)) return true
  if (name.startsWith('Auth')) return false // a wrong or weak password, for example
  if (typeof code === 'string' && code) return !NORMAL_CODE.test(code)
  return error instanceof Error && name !== 'Error' // our own messages are plain Errors; a TypeError is a bug
}

/** The library puts this word in front when a request was stopped. */
const plain = (message: string) => message.replace(/^AbortError: /, '')

const reported = new Set<string>()

/** Records a mistake in the app, for the owner to find under History > App errors. It never fails itself. */
export function report(error: unknown) {
  const { message = String(error), code, hint, details, stack }: Failure = Object(error)
  const screen = window.location.hash || '#/'
  if (!supabase || NO_CONNECTION.test(message) || reported.has(screen + message)) return
  reported.add(screen + message)
  const detail = [hint, details, stack].filter(Boolean).join('\n')
  const p_error = { screen, code, message: plain(message), detail, device: navigator.userAgent }
  supabase.rpc('report_app_error', { p_error }).then(() => {}, () => {}) // lost without a connection or a login
}

/** What to tell the user. Every error that is shown passes here, so unexpected ones are recorded here too. */
export function errorText(error: unknown) {
  const failure: Failure = Object(error)
  const text = String(failure.message ?? error)
  if (NO_CONNECTION.test(text)) return 'No connection to the server'
  if (/duplicate key.*_name_key/.test(text)) return 'This name is already used'
  if (/rate limit/i.test(text)) return 'Too many tries. Wait five minutes, then try again'
  if (isMistake(failure, error)) report(error)
  return plain(text)
}
