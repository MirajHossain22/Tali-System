/** Round axis values from 0 up to at least `max`, about four of them. */
export function axisTicks(max: number) {
  if (max <= 0) return [0]
  const rough = max / 4
  const size = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((n) => n * size).find((n) => n >= rough)!
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}
