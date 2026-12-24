import type { Session } from '@supabase/supabase-js'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { db, errorText, fetchAll, supabase } from './lib/supabase'
import type { Account, Master, Person, Profile, Section } from './lib/types'
import Balances from './screens/Balances'
import Bills from './screens/Bills'
import Costing from './screens/Costing'
import Daily from './screens/Daily'
import Dashboard from './screens/Dashboard'
import History from './screens/History'
import Ledger from './screens/Ledger'
import Meals from './screens/Meals'
import MyRecords from './screens/MyRecords'
import NewEntry from './screens/NewEntry'
import People from './screens/People'
import ProfitShare from './screens/ProfitShare'
import Reports from './screens/Reports'
import Salary from './screens/Salary'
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

const TABS = [
  'Dashboard', 'New entry', 'Daily expense', 'Bills', 'Salary', 'Meals', 'People', 'Profit share', 'Costing',
  'Ledger', 'Balances', 'Reports', 'History', 'Setup',
] as const

function Workspace({ userId }: { userId: string }) {
  const [profile, setProfile] = useState<Profile | null>()
  const [master, setMaster] = useState<Master>()
  const [tab, setTab] = useState<(typeof TABS)[number]>('Dashboard')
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
      if (!data || data.role === 'staff') return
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
  if (profile?.role === 'staff') {
    return (
      <main>
        <header>
          <h1>Tali</h1>
          <span>{profile.full_name} {signOut}</span>
        </header>
        <MyRecords />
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

  // The database shows the change history to the owner only.
  const tabs = TABS.filter((t) => t !== 'History' || profile.role === 'owner')

  return (
    <main>
      <header>
        <h1>Tali</h1>
        <span>{profile.full_name} ({profile.role}) {signOut}</span>
      </header>
      <nav>
        {tabs.map((t) => (
          <button key={t} aria-current={t === tab ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      <label className="phone-nav">
        Screen
        <select value={tab} onChange={(e) => setTab(e.target.value as typeof tab)}>
          {tabs.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      {tab === 'Dashboard' && <Dashboard master={master} open={setTab} />}
      {tab === 'New entry' && <NewEntry master={master} />}
      {tab === 'Daily expense' && <Daily master={master} />}
      {tab === 'Bills' && <Bills master={master} />}
      {tab === 'Salary' && <Salary master={master} />}
      {tab === 'Meals' && <Meals master={master} />}
      {tab === 'People' && <People master={master} />}
      {tab === 'Profit share' && <ProfitShare master={master} />}
      {tab === 'Costing' && <Costing master={master} />}
      {tab === 'Ledger' && <Ledger master={master} />}
      {tab === 'Balances' && <Balances master={master} />}
      {tab === 'Reports' && <Reports master={master} isOwner={profile.role === 'owner'} />}
      {tab === 'History' && <History />}
      {tab === 'Setup' && <Setup master={master} isOwner={profile.role === 'owner'} reload={reload} />}
    </main>
  )
}
