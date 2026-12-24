import type { Session } from '@supabase/supabase-js'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Problem } from './lib/fields'
import { type Screen, SCREENS, useRoute } from './lib/route'
import { db, errorText, fetchAll, supabase } from './lib/supabase'
import type { Account, Company, Master, Person, Product, Profile, Section } from './lib/types'
import Balances from './screens/Balances'
import Bills from './screens/Bills'
import Costing from './screens/Costing'
import Daily from './screens/Daily'
import Dashboard from './screens/Dashboard'
import Help from './screens/Help'
import History from './screens/History'
import Ledger from './screens/Ledger'
import Login from './screens/Login'
import Meals from './screens/Meals'
import MyAccount, { PasswordForm, signOut } from './screens/MyAccount'
import MyRecords from './screens/MyRecords'
import NewEntry from './screens/NewEntry'
import People from './screens/People'
import ProfitShare from './screens/ProfitShare'
import Reports from './screens/Reports'
import Salary from './screens/Salary'
import Sales from './screens/Sales'
import Setup from './screens/Setup'
import Stock from './screens/Stock'
import Users from './screens/Users'
import Shell from './Shell'

const HOUR = 3_600_000

/** An open app looks for a new version every hour, and changes only when the user says so. */
function Update() {
  const { needRefresh: [ready], updateServiceWorker } = useRegisterSW({
    onRegisteredSW: (_url, worker) => {
      if (worker) setInterval(() => void worker.update().catch(() => {}), HOUR)
    },
  })
  return ready && (
    <p className="notice update" role="status">
      A new version of Tali is ready. <button onClick={() => updateServiceWorker()}>Update now</button>
    </p>
  )
}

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
      <main className="gate">
        <h1>Tali</h1>
        <p>Not connected yet. Copy .env.example to .env, add your Supabase URL and publishable key, then restart.</p>
      </main>
    )
  }
  return (
    <>
      <Update />
      {!ready ? <main className="gate">Loading…</main>
        // key: a different user starts with a clean screen
        : session ? <Workspace key={session.user.id} session={session} /> : <Login />}
    </>
  )
}

const FOR_OWNER: Screen[] = ['users', 'history']
const FOR_STAFF: Screen[] = ['records', 'account', 'help']

/** The database decides what each role can really see; this only leaves out what would be empty. */
function screensFor(role: Profile['role']) {
  if (role === 'staff') return FOR_STAFF
  return (Object.keys(SCREENS) as Screen[]).filter((s) => s !== 'records' && (role === 'owner' || !FOR_OWNER.includes(s)))
}

function Workspace({ session }: { session: Session }) {
  const { user } = session
  const [profile, setProfile] = useState<Profile | null>()
  const [master, setMaster] = useState<Master>()
  const [error, setError] = useState('')
  const loaded = useRef(0)
  const { screen: asked, params } = useRoute()

  const reload = useCallback(async () => {
    try {
      const { data, error } = await db().from('profiles').select('full_name, role').eq('user_id', user.id).eq('active', true).maybeSingle()
      if (error) throw error
      if (data && data.role !== 'staff') {
        const [sections, people, accounts, products, company] = await Promise.all([
          fetchAll<Section>('sections', ['name', 'id']),
          fetchAll<Person>('people', ['name', 'id']),
          fetchAll<Account>('accounts', ['code']),
          fetchAll<Product>('products', ['name', 'id']),
          fetchAll<Company>('company', ['id']),
        ])
        setMaster({ sections, people, accounts, products, company: company[0] })
      }
      setProfile(data as Profile | null)
      loaded.current = Date.now()
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [user.id])

  useEffect(() => {
    void reload()
    // The office computer stays open all day: pick up people and products that others have added.
    const refresh = () => {
      if (document.visibilityState === 'visible' && Date.now() - loaded.current > 60_000) void reload()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [reload])

  const gate = (content: ReactNode) => (
    <main className="gate">
      <div className="brand"><img src="/icon-192.png" alt="" /> Tali</div>
      {content}
      <button className="plain" onClick={() => signOut('local')}>Sign out</button>
    </main>
  )

  if (user.user_metadata.must_change_password) {
    return gate(<><h1>Choose your own password</h1><p>The password you were given works only once.</p><PasswordForm email={user.email ?? ''} first /></>)
  }
  if (profile === null) return gate(<p>Your account has no access. Ask the owner.</p>)
  if (!profile || (!master && profile.role !== 'staff')) return gate(error ? <Problem error={error} retry={reload} /> : <p>Loading…</p>)

  const allowed = screensFor(profile.role)
  const screen = allowed.includes(asked as Screen) ? (asked as Screen) : allowed[0]
  const isOwner = profile.role === 'owner'

  const content = () => {
    if (screen === 'account') return <MyAccount user={user} profile={profile} />
    if (screen === 'help') return <Help role={profile.role} />
    if (!master) return <MyRecords />
    switch (screen) {
      case 'sales': return <Sales master={master} reload={reload} />
      case 'bills': return <Bills master={master} reload={reload} />
      case 'daily': return <Daily master={master} />
      // key: a link with other details starts a fresh form
      case 'entry': return <NewEntry key={params.toString()} master={master} />
      case 'stock': return <Stock master={master} reload={reload} />
      case 'costing': return <Costing master={master} />
      case 'people': return <People master={master} reload={reload} />
      case 'salary': return <Salary master={master} />
      case 'meals': return <Meals master={master} />
      case 'share': return <ProfitShare master={master} />
      case 'ledger': return <Ledger master={master} />
      case 'balances': return <Balances master={master} />
      case 'reports': return <Reports master={master} isOwner={isOwner} />
      case 'setup': return <Setup master={master} isOwner={isOwner} reload={reload} />
      case 'users': return <Users master={master} self={user.id} />
      case 'history': return <History />
      default: return <Dashboard master={master} />
    }
  }

  return (
    <Shell screen={screen} allowed={allowed} profile={profile} company={master?.company.name}>
      <Problem error={error} retry={reload} />
      <div key={screen}>{content()}</div>
    </Shell>
  )
}
