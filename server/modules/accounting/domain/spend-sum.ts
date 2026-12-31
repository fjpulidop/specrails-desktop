/** What was spent in one day, as the computer that spent it counts its days, for one use of one model. */
export interface SpendSum {
  /** `YYYY-MM-DD`. */
  day: string
  /** `SpendCategory`; a newer Specrails may have others. */
  category: string
  provider: string
  model: string | null
  /** Said by the provider. */
  usd: number
  /** Worked out by Specrails. It is not in `usd`. */
  estimatedUsd: number
  /** How many runs have no cost at all. */
  unpriced: number
  runs: number
  workedMs: number
  tokensIn: number
  tokensOut: number
  cacheRead: number
  cacheCreate: number
}

/** The numbers of a row, which are what is added up. */
export const SPEND_FIGURES = ['usd', 'estimatedUsd', 'unpriced', 'runs', 'workedMs', 'tokensIn', 'tokensOut', 'cacheRead', 'cacheCreate'] as const
export type SpendFigures = Pick<SpendSum, (typeof SPEND_FIGURES)[number]>

const NANOS = 1e9
/** Money is added in whole numbers and told with six decimals: the same runs give the same figure in any order, on any computer. */
export const usdOf = (nanos: number): number => Math.round(nanos / 1e3) / 1e6
export const nanosOf = (usd: number): number => Math.round(usd * NANOS)

export const nothingSpent = (): SpendFigures => ({ usd: 0, estimatedUsd: 0, unpriced: 0, runs: 0, workedMs: 0, tokensIn: 0, tokensOut: 0, cacheRead: 0, cacheCreate: 0 })
/** `sign` -1 takes it away. */
export function addSpent(to: SpendFigures, what: SpendFigures, sign: 1 | -1 = 1): void {
  for (const figure of SPEND_FIGURES) to[figure] = figure === 'usd' || figure === 'estimatedUsd' ? usdOf(nanosOf(to[figure]) + sign * nanosOf(what[figure])) : to[figure] + sign * what[figure]
}
/** What a row is about. */
export const spendKey = ({ day, category, provider, model }: Pick<SpendSum, 'day' | 'category' | 'provider' | 'model'>): string => JSON.stringify([day, category, provider, model])
