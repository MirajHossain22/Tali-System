import { createClient } from '@supabase/supabase-js'
import type { AccountTotal } from './types'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

/** null until .env is filled in; App shows setup help instead of a blank page. */
export const supabase = url && key ? createClient(url, key) : null

export const db = () => {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

const select = (table: string) => db().from(table).select('*')
type Query = ReturnType<typeof select>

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

/** The newest `limit` rows of a view with entry_no and section_id. An empty sectionId means all sections. */
export async function fetchLatest<T extends { entry_no: number }>(table: string, limit: number, sectionId: string): Promise<T[]> {
  const rows: T[] = []
  while (rows.length < limit) {
    let query = select(table).order('entry_no', { ascending: false }).limit(limit - rows.length)
    if (sectionId) query = query.eq('section_id', sectionId)
    if (rows.length) query = query.lt('entry_no', rows[rows.length - 1].entry_no)
    const { data, error } = await query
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

export const errorText = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
