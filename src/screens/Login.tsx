import { type FormEvent, useState } from 'react'
import { db, errorText } from '../lib/supabase'
import { loginEmail } from '../lib/users'

export default function Login() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [visible, setVisible] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    const { error } = await db().auth.signInWithPassword({
      email: loginEmail(String(form.get('login'))),
      password: String(form.get('password')),
    })
    if (error) setError(error.code === 'invalid_credentials' ? 'Wrong login or password' : errorText(error))
    setBusy(false)
  }

  return (
    <main className="gate">
      <div className="brand"><img src="/icon-192.png" alt="" /> Tali</div>
      <form onSubmit={submit}>
        <label>
          Login name or email
          <input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required />
        </label>
        <label className="check">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show password
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <small>Forgot your password? Ask the owner to set a new one for you.</small>
      </form>
    </main>
  )
}
