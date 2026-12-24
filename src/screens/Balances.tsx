import { useEffect, useState } from 'react'
import { formatTaka } from '../lib/money'
import { errorText, fetchAll } from '../lib/supabase'
import type { Account, AccountBalance, Master, PersonBalance } from '../lib/types'

/** Assets and expenses grow on debit; liabilities, investment and income grow on credit. */
const debitNormal = (a: Account) => a.type === 'asset' || a.type === 'expense'

export default function Balances({ master }: { master: Master }) {
  const [data, setData] = useState<{ accounts: AccountBalance[]; people: PersonBalance[] }>()
  const [sectionId, setSectionId] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    Promise.all([
      fetchAll<AccountBalance>('account_balances', ['section_id', 'account_id']),
      fetchAll<PersonBalance>('person_balances', ['person_id', 'account_id']),
    ]).then(
      ([accounts, people]) => setData({ accounts, people }),
      (e) => setError(errorText(e)),
    )
  }, [])

  if (error) return <p role="alert" className="error">{error}</p>
  if (!data) return <p>Loading…</p>

  const accountRows = master.accounts.flatMap((a) => {
    const rows = data.accounts.filter((b) => b.account_id === a.id && (!sectionId || b.section_id === sectionId))
    const debit = rows.reduce((s, b) => s + b.debit, 0)
    const credit = rows.reduce((s, b) => s + b.credit, 0)
    if (!a.is_money && !rows.length) return []
    return [{ account: a, balance: debitNormal(a) ? debit - credit : credit - debit }]
  })

  return (
    <section>
      <h2>Accounts (all time)</h2>
      <label className="narrow">
        Section
        <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">All sections</option>
          {master.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <div className="scroll">
        <table>
          <thead><tr><th>Account</th><th className="num">Balance (৳)</th></tr></thead>
          <tbody>
            {accountRows.map(({ account, balance }) => (
              <tr key={account.id}>
                <td>{account.name}</td>
                <td className="num">{formatTaka(balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>People (all sections)</h2>
      {data.people.length === 0 && <p>Nothing recorded for any person yet.</p>}
      {master.people.map((p) => {
        const rows = master.accounts.flatMap((a) => {
          const b = data.people.find((x) => x.person_id === p.id && x.account_id === a.id)
          return b ? [{ account: a, ...b }] : []
        })
        if (!rows.length) return null
        return (
          <details key={p.id}>
            <summary>{p.name} <small>{p.kinds.join(', ')}</small></summary>
            <div className="scroll">
              <table>
                <thead>
                  <tr><th>Account</th><th className="num">Balance</th><th className="num">Added</th><th className="num">Reduced</th></tr>
                </thead>
                <tbody>
                  {rows.map(({ account, debit, credit }) => {
                    const [added, reduced] = debitNormal(account) ? [debit, credit] : [credit, debit]
                    return (
                      <tr key={account.id}>
                        <td>{account.name}</td>
                        <td className="num">{formatTaka(added - reduced)}</td>
                        <td className="num">{formatTaka(added)}</td>
                        <td className="num">{formatTaka(reduced)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </details>
        )
      })}
    </section>
  )
}
