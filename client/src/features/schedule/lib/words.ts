// How the words of this feature are asked for, in the eight languages.
import type { TFunction } from 'i18next'
import { oneStop } from '../../../../../server/modules/schedule/words/put-together'

export { sentences, spoken } from '../../../../../server/modules/schedule/words/put-together'
/**
 * Chinese and Japanese have one plural form, so i18next would never show there what is written for just one («it starts…»
 * instead of «1 at once»). It is asked for by its name, in every language.
 *
 * `computer`: the name of another one that the words are about. What says «this computer» is written again for it (`…_there`).
 */
export const withOne = (t: TFunction<'schedule'>, computer?: string): TFunction<'schedule'> => {
  const say = t as unknown as (keys: string | string[], options?: object) => string
  return ((key: string, options?: { count?: number }) => {
    const keys = [...(computer ? options?.count === 1 ? [`${key}_there_one`, `${key}_there`] : [`${key}_there`] : []), ...(options?.count === 1 ? [`${key}_one`] : []), key]
    return oneStop(say(keys.length > 1 ? keys : key, computer ? { ...options, computer } : options))
  }) as unknown as TFunction<'schedule'>
}
