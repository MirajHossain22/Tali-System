// Turns everyday actions ("loan repaid") into debit and credit lines.
import type { Account } from './types'

type Pick = (a: Account) => boolean

const money: Pick = (a) => a.is_money
const codes = (...list: string[]): Pick => (a) => list.includes(a.code)
const ofType = (type: Account['type']): Pick => (a) => a.type === type

/** Expense categories a person may choose. The cost of goods sold and stock losses are booked by sales and stock counts. */
export const byHand: Pick = (a) => a.type === 'expense' && !a.requires_person && a.code !== '5010' && a.code !== '5020'

/** debit = where the value goes ("To"), credit = where it comes from ("From"). */
export const ENTRY_KINDS = {
  expense: { group: 'Every day', label: 'Expense (paid now)', debit: byHand, credit: money },
  income: { group: 'Every day', label: 'Other income, or a sales total without details', debit: money, credit: ofType('income') },
  transfer: { group: 'Every day', label: 'Transfer between cash, bank and bKash', debit: money, credit: money },
  equipment: { group: 'Every day', label: 'Equipment bought (paid)', debit: codes('1300'), credit: money },
  customer_paid: { group: 'Old dues', label: 'Customer pays an old due (not on a sale)', debit: money, credit: codes('1500') },
  pay_supplier: { group: 'Old dues', label: 'Pay an old supplier due (not on a bill)', debit: codes('2000'), credit: money },
  advance_given: { group: 'Staff', label: 'Staff advance paid', debit: codes('1100'), credit: money },
  advance_returned: { group: 'Staff', label: 'Staff advance returned in cash', debit: money, credit: codes('1100') },
  meal_deposit: { group: 'Staff', label: 'Meal deposit received', debit: money, credit: codes('2400') },
  meal_refund: { group: 'Staff', label: 'Meal deposit paid back', debit: codes('2400'), credit: money },
  investment: { group: 'Partners', label: 'Partner invests', debit: money, credit: codes('3000') },
  withdrawal: { group: 'Partners', label: 'Partner withdraws', debit: codes('3100'), credit: money },
  profit_paid: { group: 'Partners', label: 'Profit share paid to a partner', debit: codes('2200'), credit: money },
  loan_taken: { group: 'Loans', label: 'Loan taken', debit: money, credit: codes('2100') },
  loan_repaid: { group: 'Loans', label: 'Loan repaid', debit: codes('2100'), credit: money },
  loan_given: { group: 'Loans', label: 'Loan given', debit: codes('1200'), credit: money },
  loan_returned: { group: 'Loans', label: 'Given loan returned to us', debit: money, credit: codes('1200') },
  opening_have: {
    group: 'Opening balances (once, when you start)', label: 'Opening balance: we have it or are owed it',
    debit: (a) => a.type === 'asset' && a.code !== '1400', credit: codes('3900'),
  },
  opening_owe: {
    group: 'Opening balances (once, when you start)', label: 'Opening balance: we owe it or a partner invested it',
    debit: codes('3900'), credit: codes('2000', '2100', '2200', '2300', '2400', '3000'),
  },
  opening_withdrawn: {
    group: 'Opening balances (once, when you start)', label: 'Opening balance: partner already withdrew',
    debit: codes('3100'), credit: codes('3900'),
  },
} satisfies Record<string, { group: string; label: string; debit: Pick; credit: Pick }>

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
