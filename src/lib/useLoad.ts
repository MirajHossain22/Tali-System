import { useCallback, useEffect, useRef, useState } from 'react'
import { errorText } from './supabase'

/** Loads data and reloads it when `deps` change. A slow older answer never replaces a newer one. */
export function useLoad<T>(read: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const latest = useRef(0)
  // `read` is recreated on every render; `deps` says when it really changes.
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
  }, deps)

  useEffect(() => {
    setData(undefined)
    void load()
  }, [load])

  return { data, error, load, setError }
}
