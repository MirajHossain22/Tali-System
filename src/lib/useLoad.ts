import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText } from './supabase'

/**
 * Loads data for a screen. A slow older answer never replaces a newer one.
 * `deps` say what is shown: when they change, the old data disappears at once, so nobody acts on the wrong list.
 * When only `refresh` changes, the old data stays until the new data arrives, for example after "Show older".
 */
export function useLoad<T>(read: () => Promise<T>, deps: unknown[], refresh?: unknown) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const latest = useRef(0)
  // `read` is recreated on every render; `deps` and `refresh` say when it really changes.
  const load = useCallback(async () => {
    const run = ++latest.current
    try {
      const next = await read()
      if (run !== latest.current) return
      setData(next)
      setError('')
    } catch (e) {
      if (run !== latest.current) return
      setData(undefined)
      setError(errorText(e))
    }
  }, [...deps, refresh])

  useEffect(() => setData(undefined), deps)
  useEffect(() => void load(), [load])

  return { data, error, load, setError }
}
