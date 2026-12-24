// Turns everyday actions ("loan repaid") into debit and credit lines.
import type { Account } from './types'

type Pick = (a: Account) => boolean

const money: Pick = (a) => a.is_money
const codes = (...list: string[]): Pick => (a) => list.includes(a.code)
const ofType = (type: Account['type']): Pick => (a) => a.type === type

/** debit = where the value goes ("To"), credit = where it comes from ("From"). */
export const ENTRY_KINDS = {
  expense: { label: 'Expense (paid now)', debit: (a) => a.type === 'expense' && !a.requires_person, credit: money },
  income: { label: 'Sales or other income (received)', debit: money, credit: ofType('income') },
  pay_supplier: { label: 'Pay an old supplier due (not on a bill)', debit: codes('2000'), credit: money },
  investment: { label: 'Partner invests', debit: money, credit: codes('3000') },
  withdrawal: { label: 'Partner withdraws', debit: codes('3100'), credit: money },
  loan_taken: { label: 'Loan taken', debit: money, credit: codes('2100') },
  loan_repaid: { label: 'Loan repaid', debit: codes('2100'), credit: money },
  loan_given: { label: 'Loan given', debit: codes('1200'), credit: money },
  loan_returned: { label: 'Given loan returned to us', debit: money, credit: codes('1200') },
  advance_given: { label: 'Staff advance paid', debit: codes('1100'), credit: money },
  advance_returned: { label: 'Staff advance returned in cash', debit: money, credit: codes('1100') },
  profit_paid: { label: 'Profit share paid to a partner', debit: codes('2200'), credit: money },
  meal_deposit: { label: 'Meal deposit received', debit: money, credit: codes('2400') },
  meal_refund: { label: 'Meal deposit paid back', debit: codes('2400'), credit: money },
  equipment: { label: 'Equipment bought (paid)', debit: codes('1300'), credit: money },
  transfer: { label: 'Transfer between cash, bank and bKash', debit: money, credit: money },
  opening_have: { label: 'Opening balance: we have it or are owed it', debit: ofType('asset'), credit: codes('3900') },
  opening_owe: { label: 'Opening balance: we owe it or a partner invested it', debit: codes('3900'), credit: codes('2000', '2100', '2200', '2300', '2400', '3000') },
  opening_withdrawn: { label: 'Opening balance: partner already withdrew', debit: codes('3100'), credit: codes('3900') },
} satisfies Record<string, { label: string; debit: Pick; credit: Pick }>

export type EntryKind = keyof typeof ENTRY_KINDS

/** Assets and expenses grow on the debit side, everything else on the credit side. */
export const debitNormal = (a: Account) => a.type === 'asset' || a.type === 'expense'

export function buildLines(debit: Account, credit: Account, paisa: number, personId: string) {
  const line = (account: Account, amount: number) => ({
    account_id: account.id,
    person_id: account.requires_person ? personId : null,
    amount,
  })
  return [line(debit, paisa), line(credit, -paisa)]
}
