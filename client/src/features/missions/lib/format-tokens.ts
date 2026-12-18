/** 18612 → "18.6k", 200000 → "200k", 1000000 → "1M". */
export function formatCompactTokens(value: number): string {
  const trim = (n: number) => (Math.round(n * 10) / 10).toString()
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M`
  if (value >= 1_000) return `${trim(value / 1_000)}k`
  return String(Math.round(value))
}
