// Money is handled as whole paisa. Text is converted without floating point.

// Plain, western (1,000,000) or lakh (10,00,000) grouping; at most 2 decimals.
const AMOUNT = /^(\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d{1,2})?$/

/** Returns paisa, or null when the text is not a positive amount. */
export function parseTaka(text: string): number | null {
  const value = text.trim()
  if (!AMOUNT.test(value)) return null
  const [taka, fraction = ''] = value.replaceAll(',', '').split('.')
  if (taka.length > 11) return null
  const paisa = Number(taka) * 100 + Number(fraction.padEnd(2, '0'))
  return paisa > 0 ? paisa : null
}

const format = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Adding 0 turns -0 into 0, which would otherwise print as "-0.00".
export const formatTaka = (paisa: number) => format.format(paisa / 100 + 0)

/** Today in Bangladesh as YYYY-MM-DD, whatever the device time zone is. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
