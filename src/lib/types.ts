export const PERSON_KINDS = ['partner', 'director', 'staff', 'supplier', 'lender', 'other'] as const

export type Profile = { full_name: string; role: 'owner' | 'accountant' }
export type Section = { id: string; name: string; active: boolean }
export type Person = { id: string; name: string; kinds: string[]; phone: string | null; active: boolean }
export type Account = {
  id: string
  code: string
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
  is_money: boolean
  requires_person: boolean
  person_kind: string | null
  active: boolean
}
export type Master = { sections: Section[]; people: Person[]; accounts: Account[] }

export type LedgerRow = {
  id: string
  entry_no: number
  entry_date: string
  section_id: string
  memo: string
  created_by_name: string | null
  reverses_no: number | null
  reversed_by_no: number | null
  lines: { account_id: string; person_id: string | null; amount: number }[]
}
export type AccountBalance = { section_id: string; account_id: string; debit: number; credit: number }
export type PersonBalance = { person_id: string; account_id: string; debit: number; credit: number }
export type Bill = {
  id: string
  entry_id: string
  entry_no: number
  bill_date: string
  section_id: string
  supplier_id: string
  bill_ref: string | null
  due_date: string | null
  total: number
  paid: number
  remaining: number
  cancelled: boolean
  items: { account_id: string; description: string; quantity: number; unit_price: number; amount: number }[]
  payments: { entry_id: string; entry_no: number; entry_date: string; account_id: string; amount: number }[]
}
export type ExpenseDay = { entry_date: string; section_id: string; total: number }
