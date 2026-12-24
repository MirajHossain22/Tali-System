import type { User } from '@supabase/supabase-js'
import { type FormEvent, useState } from 'react'
import { Result } from '../lib/fields'
import type { SaveResult } from '../lib/save'
import { db, errorText } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { loginName } from '../lib/users'

/** Leaves this device, or every device. Half-filled forms are forgotten. */
export async function signOut(scope: 'local' | 'global') {
  const { error } = await db().auth.signOut({ scope })
  if (error) window.alert(`Not signed out: ${errorText(error)}`)
  else sessionStorage.clear()
}

export function PasswordForm({ email, first }: { email: string; first?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SaveResult>()

  async function change(form: HTMLFormElement) {
    const data = new FormData(form)
    const password = String(data.get('new'))
    if (password.length < 10) throw new Error('Use at least 10 characters')
    if (password !== data.get('repeat')) throw new Error('The two new passwords are not the same')
    if (!first) {
      const check = await db().auth.signInWithPassword({ email, password: String(data.get('current')) })
      if (check.error) throw check.error.code === 'invalid_credentials' ? new Error('The current password is wrong') : check.error
    }
    const { error } = await db().auth.updateUser({ password, data: { must_change_password: false } })
    if (error) throw error.code === 'same_password' ? new Error('Choose a password that is different from the old one') : error
    await db().auth.signOut({ scope: 'others' }) // the old password may still be in use elsewhere
    form.reset()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setResult(undefined)
    try {
      await change(event.currentTarget)
      setResult({ ok: true, text: 'Password changed. Other devices are signed out.' })
    } catch (e) {
      setResult({ ok: false, text: errorText(e) })
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="narrow">
      <input type="hidden" name="username" value={email} autoComplete="username" />
      {!first && <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label>}
      <label>New password (at least 10 characters)<input name="new" type="password" autoComplete="new-password" minLength={10} required /></label>
      <label>New password again<input name="repeat" type="password" autoComplete="new-password" minLength={10} required /></label>
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
    </form>
  )
}

export default function MyAccount({ user, profile }: { user: User; profile: Profile }) {
  return (
    <section>
      <p><strong>{profile.full_name}</strong><br />{loginName(user.email ?? '')} · {profile.role}</p>
      <h2>Change password</h2>
      <PasswordForm email={user.email ?? ''} />
      <h2>Lost a phone or used a shared computer?</h2>
      <p><button className="plain" onClick={() => signOut('global')}>Sign out on all devices</button></p>
    </section>
  )
}
