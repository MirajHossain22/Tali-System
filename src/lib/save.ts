import { useRef, useState } from 'react'
import { db, errorText } from './supabase'

export type SaveResult = { ok: boolean; text: string }

/** Sends one money record to the database, safely: a double click or a retry never saves twice. */
export function useSave() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SaveResult>()
  const request = useRef<{ key: string; id: string }>(undefined)
  const sending = useRef(false)

  async function save(rpc: 'post_entry' | 'create_bill' | 'pay_bill', args: object, done: string): Promise<boolean> {
    if (sending.current) return false
    // Same content keeps the same request id, so retrying after a lost connection cannot post twice.
    const key = JSON.stringify([rpc, args])
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }

    sending.current = true
    setBusy(true)
    setResult(undefined)
    try {
      const { error } = await db().rpc(rpc, { p_request_id: request.current.id, ...args })
      if (error) throw error
      request.current = undefined
      setResult({ ok: true, text: done })
      return true
    } catch (e) {
      // A database error carries a code: it was refused. No code means the reply never arrived.
      const refused = Boolean((e as { code?: string }).code)
      setResult({
        ok: false,
        text: refused
          ? `Not saved: ${errorText(e)}`
          : `Not confirmed: ${errorText(e)}. Press Save again without changing anything; it will not be saved twice. If you close this screen, check the Ledger first.`,
      })
      return false
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return { busy, result, save, refuse: (text: string) => setResult({ ok: false, text }) }
}

/** Asks for a reason and cancels an entry. Returns false when the user backs out. */
export async function cancelEntry(entryId: string, label: string): Promise<boolean> {
  const reason = window.prompt(`Cancel ${label}? Type the reason:`)?.trim()
  if (!reason) return false
  const { error } = await db().rpc('reverse_entry', { p_entry_id: entryId, p_reason: reason })
  if (error) throw error
  return true
}
