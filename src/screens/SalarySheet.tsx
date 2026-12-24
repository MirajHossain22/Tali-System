import { showMonth } from '../lib/dates'
import { nameOf } from '../lib/fields'
import { formatTaka } from '../lib/money'
import type { Master, Slip } from '../lib/types'
import PrintHead from './PrintHead'

type Props = { month: string; section: string; slips: Slip[]; master: Master }

/** Appears only on paper: one line per person, with room to sign. */
export default function SalarySheet({ month, section, slips, master }: Props) {
  const total = (key: 'basic' | 'bonus' | 'incentive' | 'advance' | 'net') => formatTaka(slips.reduce((sum, s) => sum + s[key], 0))
  return (
    <div className="print-only">
      <PrintHead company={master.company} title={`Salary sheet ${showMonth(month)}, ${section}`} />
      <table className="grid">
        <thead>
          <tr>
            <th>Name</th><th className="num">Salary</th><th className="num">Bonus</th><th className="num">Incentive</th>
            <th className="num">Advance</th><th className="num">Net (৳)</th><th>Paid</th><th className="sign">Signature</th>
          </tr>
        </thead>
        <tbody>
          {slips.map((s) => (
            <tr key={s.id}>
              <td>{nameOf(master.people, s.person_id)}</td>
              <td className="num">{formatTaka(s.basic)}</td>
              <td className="num">{formatTaka(s.bonus)}</td>
              <td className="num">{formatTaka(s.incentive)}</td>
              <td className="num">{s.advance > 0 && '−'}{formatTaka(s.advance)}</td>
              <td className="num">{formatTaka(s.net)}</td>
              <td>{s.unpaid === 0 ? 'Yes' : s.unpaid === s.net ? 'No' : 'Part'}</td>
              <td />
            </tr>
          ))}
          <tr>
            <th>Total</th>
            <th className="num">{total('basic')}</th><th className="num">{total('bonus')}</th><th className="num">{total('incentive')}</th>
            <th className="num">{total('advance')}</th><th className="num">{total('net')}</th><th /><th />
          </tr>
        </tbody>
      </table>
    </div>
  )
}
