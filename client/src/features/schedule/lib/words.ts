// How the words of this feature are asked for and put together, in the eight languages.
import type { TFunction } from 'i18next'

/** «11:30 p. m.», «4 Std.»: what already ends in a full stop does not get another one at the end of its sentence. */
const oneStop = (text: string): string => text.replace(/([^.])\.\.(?!\.)/g, '$1.')
/**
 * Chinese and Japanese have one plural form, so i18next would never show there what is written for just one («it starts…»
 * instead of «1 at once»). It is asked for by its name, in every language.
 */
export const withOne = (t: TFunction<'schedule'>): TFunction<'schedule'> =>
  ((key: string, options?: { count?: number }) => oneStop(options?.count === 1 ? t([`${key}_one`, key], options) : t(key, options))) as unknown as TFunction<'schedule'>

const isJoined = (language: string): boolean => /^(zh|ja)/.test(language)
/** Whole sentences, one after another: Chinese and Japanese put no space between them. */
export const sentences = (parts: ReadonlyArray<string | null | undefined | false>, language: string): string => parts.filter(Boolean).join(isJoined(language) ? '' : ' ')
/** Short notes that a screen reader says one after another, with a pause. */
export const spoken = (parts: ReadonlyArray<string | null | undefined | false>, language: string): string => oneStop(parts.filter(Boolean).join(isJoined(language) ? '。' : '. '))
