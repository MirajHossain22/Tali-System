import { useEffect, useState } from 'react'

type Item = { id: string; active: boolean }

/** A choice this device remembers, such as the section someone always works in. Used only while it is still active. */
export function useRemembered(key: string, list: Item[]) {
  const [id, setId] = useState(() => {
    const active = list.filter((x) => x.active)
    const last = localStorage.getItem(key)
    return active.length === 1 ? active[0].id : active.find((x) => x.id === last)?.id ?? ''
  })
  const choose = (next: string) => {
    setId(next)
    if (next) localStorage.setItem(key, next)
  }
  return [id, choose] as const
}

/** Like useState, but a half-filled form survives leaving the screen. Signing out clears it. */
export function useDraft<T>(key: string, empty: () => T) {
  const [value, setValue] = useState<T>(() => {
    const saved = sessionStorage.getItem(key)
    return saved ? (JSON.parse(saved) as T) : empty()
  })
  useEffect(() => sessionStorage.setItem(key, JSON.stringify(value)), [key, value])
  return [value, setValue] as const
}
