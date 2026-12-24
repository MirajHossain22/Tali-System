export const PERSON_KINDS = ['partner', 'director', 'staff', 'supplier', 'customer', 'lender', 'other'] as const

export type Profile = { full_name: string; role: 'owner' | 'accountant' | 'staff' }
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
export type Product = {
  id: string
  name: string
  unit: string
  sale_price: number | null
  low_stock: number | null
  active: boolean
}
export type Company = { name: string; address: string | null; phone: string | null }
export type Master = { sections: Section[]; people: Person[]; accounts: Account[]; products: Product[]; company: Company }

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
  items: { account_id: string; product_id: string | null; description: string; quantity: number; unit_price: number; amount: number }[]
  payments: { entry_id: string; entry_no: number; entry_date: string; account_id: string; amount: number }[]
}
export type Sale = {
  id: string
  entry_id: string
  entry_no: number
  sale_date: string
  section_id: string
  customer_id: string | null
  due_date: string | null
  discount: number
  total: number
  received: number
  remaining: number
  cancelled: boolean
  cost: number
  items: { product_id: string | null; description: string; quantity: number; unit_price: number; amount: number }[]
  receipts: { entry_id: string; entry_no: number; entry_date: string; account_id: string; amount: number }[]
}
export type Stock = { section_id: string; product_id: string; quantity: number; value: number }
export type StockMove = Stock & { entry_id: string; entry_no: number; entry_date: string; memo: string }
export type ExpenseDay = { entry_date: string; section_id: string; total: number }
export type AccountTotal = { account_id: string; before: number; debit: number; credit: number }
export type StatementLine = {
  id: number
  person_id: string | null
  account_id: string
  amount: number
  entry_id: string
  entry_no: number
  entry_date: string
  section_id: string
  memo: string
}
export type Instalment = { id: string; person_id: string; kind: 'taken' | 'given'; due_date: string; amount: number; unpaid: number }
export type Slip = {
  id: string
  entry_id: string
  entry_no: number
  person_id: string
  section_id: string
  month: string
  basic: number
  bonus: number
  incentive: number
  advance: number
  net: number
  unpaid: number
}
export type MealDay = { meal_date: string; section_id: string; person_id: string; meals: number }
export type MealMonth = {
  section_id: string
  month: string
  meals: number
  cost: number
  settlement_id: string | null
  company_paid: number | null
}
export type MealPerson = { section_id: string; month: string; person_id: string; meals: number; charged: number | null }
export type Costing = {
  id: string
  section_id: string
  costing_date: string
  product: string
  quantity: number
  purchase: number
  transport: number
  labour: number
  packaging: number
  overhead: number
  selling_price: number | null
  total_cost: number
  unit_cost: number
  active: boolean
}
export type Summary = {
  name: string
  advance: number
  meal_deposit: number
  salary: (Pick<Slip, 'month' | 'basic' | 'bonus' | 'incentive' | 'advance' | 'net' | 'unpaid'> & { section: string })[]
  meals: { month: string; section: string; meals: number; charged: number | null }[]
}
