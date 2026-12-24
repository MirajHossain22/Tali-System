import { describe, expect, it } from 'vitest'
import { buildLines, ENTRY_KINDS } from '../src/lib/entries'
import { itemAmount, parseQuantity } from '../src/lib/bills'
import { parseTaka, today } from '../src/lib/money'
import type { Account } from '../src/lib/types'

describe('parseTaka', () => {
  it.each([
    ['1250', 125000],
    ['1250.5', 125050],
    ['0.29', 29],
    ['1,250.75', 125075],
    ['1,00,000', 10000000],
    ['1,000,000', 100000000],
    ['99999999999.99', 9999999999999],
  ])('reads %s', (text, paisa) => expect(parseTaka(text)).toBe(paisa))

  it.each(['', '0', '-5', '1,5', '12,34', '1.005', '1e3', 'abc', '100000000000'])('refuses "%s"', (text) =>
    expect(parseTaka(text)).toBeNull(),
  )
})

describe('bill items', () => {
  it.each([['1', 1000], ['2.5', 2500], ['0.125', 125]])('reads quantity %s', (text, n) => expect(parseQuantity(text)).toBe(n))
  it.each(['', '0', '-1', '1.0001', '1,5', 'abc'])('refuses quantity "%s"', (text) => expect(parseQuantity(text)).toBeNull())

  it('rounds half up, like the database', () => {
    expect(itemAmount(2500, 3333)).toBe(8333) // 8332.5
    expect(itemAmount(333, 1000)).toBe(333)
    expect(itemAmount(999_999_999, 9_999_999)).toBe(9_999_998_990_000) // too big for plain number maths
  })
})

describe('entries', () => {
  const account = (code: string, requires_person = false): Account => ({
    id: code, code, name: code, type: 'asset', is_money: code.startsWith('10'),
    requires_person, person_kind: null, active: true,
  })

  it('balances and tags the person only where the account needs one', () => {
    expect(buildLines(account('2100', true), account('1000'), 500, 'p1')).toEqual([
      { account_id: '2100', person_id: 'p1', amount: 500 },
      { account_id: '1000', person_id: null, amount: -500 },
    ])
  })

  it('repaying a loan moves money out, taking one brings it in', () => {
    expect(ENTRY_KINDS.loan_repaid.debit(account('2100', true))).toBe(true)
    expect(ENTRY_KINDS.loan_repaid.credit(account('1000'))).toBe(true)
    expect(ENTRY_KINDS.loan_taken.debit(account('1000'))).toBe(true)
    expect(ENTRY_KINDS.loan_taken.credit(account('2100', true))).toBe(true)
  })

  it('gives today as YYYY-MM-DD', () => expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/))
})
