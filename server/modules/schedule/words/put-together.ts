/** How the words of this feature are put together, in the eight languages. */
const isJoined = (language: string): boolean => /^(zh|ja)/.test(language)
/** «11:30 p. m.», «4 Std.»: what already ends in a full stop does not get another one at the end of its sentence. */
export const oneStop = (text: string): string => text.replace(/([^.])\.\.(?!\.)/g, '$1.')
/** Whole sentences, one after another: Chinese and Japanese put no space between them. */
export const sentences = (parts: ReadonlyArray<string | null | undefined | false>, language: string): string => parts.filter(Boolean).join(isJoined(language) ? '' : ' ')
/** Short notes that a screen reader says one after another, with a pause. */
export const spoken = (parts: ReadonlyArray<string | null | undefined | false>, language: string): string => oneStop(parts.filter(Boolean).join(isJoined(language) ? '。' : '. '))

const dollars = (usd: number, language: string, digits: number): string => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits }).format(usd)
/** A limit without its zeros («20 US$»), what was spent with its cents («11,40 US$»). */
export const amountOf = (usd: number, language: string): string => dollars(usd, language, Number.isInteger(usd) ? 0 : Math.abs(usd) < 0.01 ? 4 : 2)
/** «20 %»: a part of a plan, as each language writes it. */
export const percentOf = (percent: number, language: string): string => new Intl.NumberFormat(language, { style: 'percent' }).format(percent / 100)
/** «11,40 US$ de 20»: where the currency goes last it is not said twice; where it goes first («$11.40 of $20») it is. */
export function bareAmount(usd: number, language: string): string {
  const parts = new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).formatToParts(usd)
  return Number.isInteger(usd) && parts[parts.length - 1]?.type === 'currency' ? new Intl.NumberFormat(language).format(usd) : amountOf(usd, language)
}

type ListFormat = new (language: string, options: { style: 'long'; type: 'conjunction' }) => { format(list: string[]): string }
/** «A, B y C»: the types of the window do not know `Intl.ListFormat` yet. */
export const joinList = (parts: string[], language: string): string => new (Intl as unknown as { ListFormat: ListFormat }).ListFormat(language, { style: 'long', type: 'conjunction' }).format(parts)
