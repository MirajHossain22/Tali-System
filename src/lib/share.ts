/**
 * Splits an amount by weights into whole paisa that add up exactly.
 * Paisa lost to rounding go to the largest fractions.
 */
export function splitAmount(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n)
  if (sum === 0n) return weights.map(() => 0)
  const parts = weights.map((weight, index) => {
    const product = BigInt(total) * BigInt(weight)
    return { index, amount: Number(product / sum), rest: product % sum }
  })
  let left = total - parts.reduce((a, p) => a + p.amount, 0)
  for (const part of [...parts].sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1))) {
    if (left <= 0) break
    part.amount++
    left--
  }
  return parts.map((p) => p.amount)
}
