import type { Session } from '@supabase/supabase-js'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { db, errorText, fetchAll, supabase } from './lib/supabase'
import type { Account, Master, Person, Profile, Section } from './lib/types'
import Balances from './screens/Balances'
import Bills from './screens/Bills'
import Daily from './screens/Daily'
import Ledger from './screens/Ledger'
import NewEntry from './screens/NewEntry'
import Setup from './screens/Setup'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setReady(true)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (!supabase) {
    return (
      <main>
        <h1>Tali</h1>
        <p>Not connected yet. Copy .env.example to .env, add your Supabase URL and anon key, then restart.</p>
      </main>
    )
  }
  if (!ready) return <main>Loading…</main>
  // key: a different user starts with a clean screen
  return session ? <Workspace key={session.user.id} userId={session.user.id} /> : <Login />
}

function Login() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    const { error } = await db().auth.signInWithPassword({
      email: String(form.get('email')),
      password: String(form.get('password')),
    })
    if (error) setError(error.message)
    setBusy(false)
  }

  return (
    <main className="narrow">
      <h1>Tali</h1>
      <form onSubmit={submit}>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>Sign in</button>
      </form>
    </main>
  )
}

const TABS = ['New entry', 'Daily expense', 'Bills', 'Ledger', 'Balances', 'Setup'] as const

function Workspace({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<Profile | null>()
  const [master, setMaster] = useState<Master>()
  const [tab, setTab] = useState<(typeof TABS)[number]>('New entry')
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    try {
      const { data, error } = await db()
        .from('profiles')
        .select('full_name, role')
        .eq('user_id', userId)
        .eq('active', true)
        .maybeSingle()
      if (error) throw error
      setProfile(data as Profile | null)
      if (!data) return
      const [sections, people, accounts] = await Promise.all([
        fetchAll<Section>('sections', ['name', 'id']),
        fetchAll<Person>('people', ['name', 'id']),
        fetchAll<Account>('accounts', ['code']),
      ])
      setMaster({ sections, people, accounts })
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [userId])

  useEffect(() => {
    void reload()
  }, [reload])

  const signOut = <button className="plain" onClick={() => db().auth.signOut()}>Sign out</button>

  if (profile === null) {
    return (
      <main>
        <p>Your account has no access yet. Ask the owner.</p>
        {signOut}
      </main>
    )
  }
  if (!profile || !master) {
    return (
      <main>
        {error ? <p role="alert" className="error">{error} <button onClick={reload}>Retry</button></p> : 'Loading…'}
      </main>
    )
  }

  return (
    <main>
      <header>
        <h1>Tali</h1>
        <span>{profile.full_name} ({profile.role}) {signOut}</span>
      </header>
      <nav>
        {TABS.filter((t) => t !== 'Setup' || profile.role === 'owner' || profile.role === 'accountant').map((t) => (
          <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      {error && <p role="alert" className="error">{error}</p>}
      {tab === 'New entry' && <NewEntry master={master} />}
      {tab === 'Daily expense' && <Daily master={master} />}
      {tab === 'Bills' && <Bills master={master} />}
      {tab === 'Ledger' && <Ledger master={master} />}
      {tab === 'Balances' && <Balances master={master} />}
      {tab === 'Setup' && <Setup master={master} isOwner={profile.role === 'owner'} reload={reload} />}
    </main>
  )
}
