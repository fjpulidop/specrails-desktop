// How the words of this feature are asked for, in the eight languages.
import type { TFunction } from 'i18next'
import { oneStop } from '../../../../../server/modules/schedule/words/put-together'

export { sentences, spoken } from '../../../../../server/modules/schedule/words/put-together'
/**
 * Chinese and Japanese have one plural form, so i18next would never show there what is written for just one («it starts…»
 * instead of «1 at once»). It is asked for by its name, in every language.
 */
export const withOne = (t: TFunction<'schedule'>): TFunction<'schedule'> =>
  ((key: string, options?: { count?: number }) => oneStop(options?.count === 1 ? t([`${key}_one`, key], options) : t(key, options))) as unknown as TFunction<'schedule'>
