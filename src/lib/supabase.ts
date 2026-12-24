import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

/** null until .env is filled in; App shows setup help instead of a blank page. */
export const supabase = url && key ? createClient(url, key) : null

export const db = () => {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/**
 * The API returns a limited number of rows per request. Read every page so a
 * list or total is never silently cut off. `order` must identify rows uniquely.
 */
export async function fetchAll<T>(table: string, order: string[]): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    let query = db().from(table).select('*')
    for (const column of order) query = query.order(column)
    const { data, error } = await query.range(rows.length, rows.length + 999)
    if (error) throw error
    if (data.length === 0) return rows
    rows.push(...(data as T[]))
  }
}

export const errorText = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
