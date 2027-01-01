// Amounts as the page says them: a limit without its zeros («20 US$»), what was spent with its cents («11,40 US$»).
import { formatUsd } from '../../../lib/format-usd'

const whole = (language: string): Intl.NumberFormat => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
export const amountOf = (usd: number, language: string): string => (Number.isInteger(usd) ? whole(language).format(usd) : formatUsd(usd, language))
/** «11,40 US$ de 20»: where the currency goes last it is not said twice; where it goes first («$11.40 of $20») it is. */
export function bareAmount(usd: number, language: string): string {
  const parts = whole(language).formatToParts(usd)
  return Number.isInteger(usd) && parts[parts.length - 1]?.type === 'currency' ? new Intl.NumberFormat(language).format(usd) : amountOf(usd, language)
}
