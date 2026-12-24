import { db, errorText } from './supabase'

const DOMAIN = '@tali.internal'

/** Someone without email signs in with a short name. It is stored as an address that can never receive mail. */
export function loginEmail(text: string) {
  const login = text.trim().toLowerCase()
  return login.includes('@') ? login : login + DOMAIN
}
export const loginName = (email: string) => (email.endsWith(DOMAIN) ? email.slice(0, -DOMAIN.length) : email)

/** A one-time password that is easy to read out: no 0/O or 1/l. */
export function newPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'
  const random = crypto.getRandomValues(new Uint32Array(12))
  return [...random].map((n, i) => (i && i % 4 === 0 ? '-' : '') + letters[n % letters.length]).join('')
}

type Request =
  | { action: 'create'; email: string; password: string; full_name: string; role: string; person_id: string | null }
  | { action: 'reset_password'; user_id: string; password: string }

/** Creating logins and setting passwords happens on the server, in supabase/functions/manage-users. */
export async function manageUser(body: Request) {
  const { error } = await db().functions.invoke('manage-users', { body })
  if (!error) return
  const answer = error.context instanceof Response ? error.context : undefined
  const reason = (await answer?.json().catch(() => null))?.error
  if (typeof reason === 'string') throw new Error(reason)
  if (answer?.status === 404) throw new Error('The server part for users is not installed yet. See "Go live" in the README.')
  throw new Error(errorText(error.context instanceof Error ? error.context : error))
}
