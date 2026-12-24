import { describe, expect, it } from 'vitest'
import { axisTicks } from '../src/lib/chart'
import { buildLines, byHand, ENTRY_KINDS } from '../src/lib/entries'
import { loginEmail, loginName, newPassword } from '../src/lib/users'
import { itemAmount, parseQuantity } from '../src/lib/bills'
import { toCsv } from '../src/lib/csv'
import { addMonths, monthEnd, showDate, showMonth } from '../src/lib/dates'
import { splitAmount } from '../src/lib/share'
import { formatTaka, parseTaka, shortTaka, today } from '../src/lib/money'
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

describe('dates', () => {
  it('keeps monthly due dates inside the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
    expect(monthEnd('2026-04-03')).toBe('2026-04-30')
  })
})

describe('splitAmount', () => {
  it.each([
    [1000, [1, 1, 1], [334, 333, 333]],
    [100, [50_000, 30_000, 20_000], [50, 30, 20]],
    [7, [0, 5], [0, 7]],
    [100, [0, 0], [0, 0]],
  ])('splits %d by %j', (total, weights, parts) => expect(splitAmount(total, weights)).toEqual(parts))
})

describe('csv', () => {
  it('quotes text and stops Excel running it as a formula', () => {
    expect(toCsv([['a,b', 'say "hi"', '=1+1', -5, null]])).toBe(`"a,b","say ""hi""",'=1+1,-5,`)
  })
})

it('never prints a negative zero', () => expect(formatTaka(-0)).toBe('0.00'))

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

describe('logins', () => {
  it('turns a short name into an address and back', () => {
    expect(loginEmail(' Rahim ')).toBe('rahim@tali.internal')
    expect(loginName('rahim@tali.internal')).toBe('rahim')
    expect(loginEmail('A@b.com')).toBe('a@b.com')
    expect(loginName('a@b.com')).toBe('a@b.com')
  })
  it('makes long passwords that differ', () => {
    expect(newPassword()).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
    expect(newPassword()).not.toBe(newPassword())
  })
})

describe('display', () => {
  it('writes dates, months and short amounts', () => {
    expect(showDate('2026-02-01')).toBe('1 Feb 2026')
    expect(showDate('')).toBe('')
    expect(showMonth('2026-12-31')).toBe('December 2026')
    expect([shortTaka(0), shortTaka(1_250_000), shortTaka(35_000_000), shortTaka(1_200_000_000)]).toEqual(['0', '12.5 k', '3.5 lakh', '1.2 crore'])
  })
  it('reads Bangla digits', () => expect(parseTaka('১,২৫০.৫০')).toBe(125_050))
  it.each([0, 1, 99, 100, 101, 2_157_333, 999_999_999])('gives an axis that holds %d', (max) => {
    const ticks = axisTicks(max)
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max)
    expect(ticks.length).toBeLessThanOrEqual(6)
  })
  it('keeps automatic cost accounts out of the expense list', () => {
    const cost = { id: '1', code: '5010', name: 'Cost of Goods Sold', type: 'expense', is_money: false, requires_person: false, person_kind: null, active: true } as const
    expect(byHand(cost)).toBe(false)
    expect(byHand({ ...cost, code: '5600' })).toBe(true)
  })
})
