type Cell = string | number | null

/** Excel runs text that starts with these characters as a formula, so it is marked as text. */
const cell = (value: Cell) => {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const toCsv = (rows: Cell[][]) => rows.map((row) => row.map(cell).join(',')).join('\r\n')

/** Taka as a plain number, so Excel can add it up. */
export const takaCell = (paisa: number) => paisa / 100

export function downloadCsv(name: string, rows: Cell[][]) {
  // The first character tells Excel the file is UTF-8, which Bangla text needs.
  const url = URL.createObjectURL(new Blob(['\uFEFF' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
