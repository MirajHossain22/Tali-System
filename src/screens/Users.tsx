import { type FormEvent, useState } from 'react'
import { Choose, Modal, nameOf, Problem, Result } from '../lib/fields'
import type { SaveResult } from '../lib/save'
import { db, errorText } from '../lib/supabase'
import type { Master, Profile } from '../lib/types'
import { useLoad } from '../lib/useLoad'
import { loginEmail, loginName, manageUser, newPassword } from '../lib/users'

type UserRow = Profile & {
  user_id: string
  email: string
  person_id: string | null
  active: boolean
  last_sign_in_at: string | null
}
type Given = { name: string; login: string; password: string }

const ROLES: Record<Profile['role'], string> = {
  owner: 'Owner: everything, also users, sections and closing months',
  accountant: 'Accountant: records and sees all money, but not users',
  staff: 'Staff: only their own salary and meals',
}
const when = (time: string | null) => time
  ? `last signed in ${new Date(time).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' })}`
  : 'never signed in'

export default function Users({ master, self }: { master: Master; self: string }) {
  const [open, setOpen] = useState<UserRow | 'new'>()
  const [given, setGiven] = useState<Given>()
  const { data, error, load, setError } = useLoad(async () => {
    const { data, error } = await db().rpc('list_users')
    if (error) throw error
    return data as UserRow[]
  }, [])

  async function reset(user: UserRow) {
    if (!window.confirm(`Set a new password for ${user.full_name}? Their old password stops working at once.`)) return
    const password = newPassword()
    try {
      await manageUser({ action: 'reset_password', user_id: user.user_id, password })
      setGiven({ name: user.full_name, login: loginName(user.email), password })
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <section>
      <p><button onClick={() => setOpen('new')}>+ Add user</button></p>
      {given && (
        <div className="notice" role="status">
          <div>
            <strong>Give this to {given.name} now. It is not shown again.</strong>
            <div>Login: <code>{given.login}</code></div>
            <div>Password for the first sign-in: <code>{given.password}</code></div>
            <small>They choose their own password when they sign in.</small>
            <p className="chips">
              <button onClick={() => navigator.clipboard.writeText(`Tali: ${window.location.origin}\nLogin: ${given.login}\nPassword: ${given.password}`)}>Copy</button>
              <button className="plain" onClick={() => setGiven(undefined)}>Done</button>
            </p>
          </div>
        </div>
      )}
      <Problem error={error} retry={load} />
      {!data && !error && <p>Loading…</p>}
      {data?.map((user) => (
        <div key={user.user_id} className={user.active ? 'bill line' : 'bill line void'}>
          <div>
            <strong>{user.full_name}</strong>{user.user_id === self && ' (you)'} <span className="badge">{user.role}</span>
            {!user.active && <span className="badge warn">No access</span>}<br />
            <small>
              {loginName(user.email)} · {when(user.last_sign_in_at)}
              {user.person_id && ` · linked to ${nameOf(master.people, user.person_id)}`}
            </small>
          </div>
          <div className="chips">
            <button className="plain" onClick={() => setOpen(user)}>Edit</button>
            {user.user_id !== self && <button className="plain" onClick={() => reset(user)}>New password</button>}
          </div>
        </div>
      ))}
      {open && (
        <Modal title={open === 'new' ? 'New user' : open.full_name} close={() => setOpen(undefined)}>
          <UserForm
            user={open === 'new' ? undefined : open}
            self={self}
            master={master}
            done={async (next) => {
              setOpen(undefined)
              if (next) setGiven(next)
              await load()
            }}
          />
        </Modal>
      )}
    </section>
  )
}

type FormProps = { user?: UserRow; self: string; master: Master; done: (given?: Given) => Promise<void> }

function UserForm({ user, self, master, done }: FormProps) {
  const [name, setName] = useState(user?.full_name ?? '')
  const [login, setLogin] = useState('')
  const [role, setRole] = useState<Profile['role']>(user?.role ?? 'accountant')
  const [personId, setPersonId] = useState(user?.person_id ?? '')
  const [active, setActive] = useState(user?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SaveResult>()

  async function send(): Promise<Given | undefined> {
    const full_name = name.trim()
    const person_id = personId || null
    if (!full_name) throw new Error('Enter a name')
    if (role === 'staff' && !person_id) throw new Error('Choose whose salary and meals this user may see')
    if (user) {
      const { data, error } = await db().from('profiles').update({ full_name, role, person_id, active }).eq('user_id', user.user_id).select('user_id')
      if (error) throw error
      if (!data.length) throw new Error('Only the owner can manage users')
      return
    }
    const email = loginEmail(login)
    if (!/^[a-z0-9._+-]{2,60}@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
      throw new Error('Login: use an email address, or a short name with only a-z, 0-9, dot or dash')
    }
    const password = newPassword()
    await manageUser({ action: 'create', email, password, full_name, role, person_id })
    return { name: full_name, login: loginName(email), password }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setResult(undefined)
    try {
      await done(await send())
    } catch (e) {
      const text = errorText(e)
      setResult({ ok: false, text: /already been registered|already exists/.test(text) ? 'This login is already in use' : text })
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="narrow">
      <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus={!user} /></label>
      {user ? <p>Login: <strong>{loginName(user.email)}</strong></p> : (
        <label>
          Login name or email
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={100} required />
          <small>A short name such as "rahim" is enough; no email is needed.</small>
        </label>
      )}
      <fieldset>
        <legend>What may this user do?</legend>
        {(Object.keys(ROLES) as Profile['role'][]).map((r) => (
          <label key={r} className="check">
            <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} /> <span>{ROLES[r]}</span>
          </label>
        ))}
      </fieldset>
      <Choose
        label="This user is" value={personId} set={setPersonId}
        list={master.people.filter((p) => p.active && p.kinds.some((k) => ['staff', 'director', 'partner'].includes(k)))}
        all={role === 'staff' ? undefined : 'Not in the People list'}
      />
      {role === 'staff' && <small>Not in the list? Add them under People with the type "staff" first.</small>}
      {user && user.user_id !== self && (
        <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> May sign in and use Tali</label>
      )}
      <Result result={result} />
      <button disabled={busy}>{busy ? 'Saving…' : user ? 'Save changes' : 'Create user'}</button>
    </form>
  )
}
