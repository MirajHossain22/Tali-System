import { latinDigits } from './money'

/** Quantity in thousandths (2.5 is 2500), or null when the text is not a positive quantity. */
export function parseQuantity(text: string): number | null {
  const value = latinDigits(text.trim())
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 1000 + Number(fraction.padEnd(3, '0')) || null
}

/** Paisa for one item, rounded half up exactly as the database does it. */
export const itemAmount = (thousandths: number, unitPrice: number) =>
  Number((BigInt(thousandths) * BigInt(unitPrice) + 500n) / 1000n)
