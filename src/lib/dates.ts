// Dates are plain YYYY-MM-DD text, so no time zone can move them.

/** Same day `count` months later (or earlier); the 31st becomes the last day of a shorter month. */
export function addMonths(date: string, count: number) {
  const [year, month, day] = date.split('-').map(Number)
  const index = year * 12 + month - 1 + count
  const y = Math.floor(index / 12)
  const m = (index % 12) + 1
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`
}

export const monthStart = (date: string) => `${date.slice(0, 7)}-01`

export const monthEnd = (date: string) => addMonths(`${date.slice(0, 7)}-31`, 0)
