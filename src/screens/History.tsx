import { useState } from 'react'
import { db } from '../lib/supabase'
import { Problem } from '../lib/fields'
import { useLoad } from '../lib/useLoad'

type Change = {
  id: number
  table_name: string
  action: string
  old_row: Record<string, unknown> | null
  new_row: Record<string, unknown>
  changed_by: string | null
  changed_at: string
}

const PAGE = 50
const TABLES: Record<string, string> = {
  profiles: 'User access', sections: 'Section', people: 'Person', accounts: 'Account',
  loan_instalments: 'Loan instalment', meal_days: 'Meal count', product_costings: 'Product costing',
  products: 'Product', company: 'Company',
}
const show = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value ?? 'empty'))

export default function History() {
  const [pages, setPages] = useState(1)
  const { data, error, load } = useLoad(async () => {
    const [changes, users] = await Promise.all([
      db().from('audit_log').select('*').order('id', { ascending: false }).range(0, PAGE - 1),
      db().from('profiles').select('user_id, full_name'),
    ])
    if (changes.error) throw changes.error
    if (users.error) throw users.error
    const rows = changes.data as Change[]
    // Read older pages one by one; the API limits the size of a single answer.
    for (let page = 1; page < pages && rows.length === page * PAGE; page++) {
      const older = await db().from('audit_log').select('*').order('id', { ascending: false }).lt('id', rows[rows.length - 1].id).limit(PAGE)
      if (older.error) throw older.error
      rows.push(...(older.data as Change[]))
    }
    return { rows, users: new Map(users.data.map((u) => [u.user_id as string, u.full_name as string])) }
  }, [], pages)

  if (error) return <Problem error={error} retry={load} />
  if (!data) return <p>Loading…</p>
  return (
    <section>
      <p><small>Changes to setup, meals and plans. Money entries never change; see them in the Ledger.</small></p>
      <table>
        <thead><tr><th>When</th><th>Change</th></tr></thead>
        <tbody>
          {data.rows.map((row) => {
            const fields = Object.keys(row.new_row).filter((k) => JSON.stringify(row.old_row?.[k]) !== JSON.stringify(row.new_row[k]))
            return (
              <tr key={row.id}>
                <td>
                  {new Date(row.changed_at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', timeStyle: 'short' })}<br />
                  <small>{row.changed_by ? data.users.get(row.changed_by) ?? 'unknown' : 'system'}</small>
                </td>
                <td>
                  <strong>
                    {TABLES[row.table_name] ?? row.table_name}{' '}
                    {show(row.new_row.name ?? row.new_row.full_name ?? row.new_row.product ?? row.new_row.meal_date ?? row.new_row.due_date ?? '')}
                  </strong>
                  {row.action === 'INSERT' ? ' added' : row.action === 'PASSWORD' ? ' got a new password' : fields.map((k) => (
                    <div key={k}><small>{k}: {show(row.old_row?.[k])} → {show(row.new_row[k])}</small></div>
                  ))}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {data.rows.length === pages * PAGE && <button onClick={() => setPages(pages + 1)}>Show older</button>}
    </section>
  )
}
