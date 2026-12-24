import type { Company } from '../lib/types'

/** The top of a printed page. Invisible on the screen. */
export default function PrintHead({ company, title }: { company: Company; title: string }) {
  return (
    <div className="print-only center">
      <h1>{company.name}</h1>
      <div>{[company.address, company.phone].filter(Boolean).join(' · ')}</div>
      <h2>{title}</h2>
    </div>
  )
}
