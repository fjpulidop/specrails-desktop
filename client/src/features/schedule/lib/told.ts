// What is going to happen, in one or two sentences: the same ones before the button of the dialog, in the agent's card and in the question that MCP asks.
import { amountOf } from './money'
import type { Words } from './said'
import { phrase, sentence, when } from './when'
import { sentences } from './words'

export interface Told { count: number; /** The rows they are in: a chain works on one Spec at a time. */ rows: number; /** What that hour has already: it is said, and the limits are of all. */ others?: number; most: number; startsAt: number; endsAt: number; spendUsd: number | null }
/** Until when something begins, and what happens if they come to what they may spend: the two sentences that go after any beginning. In several languages the first one begins with the hour. */
export const limitWords = (count: number, endsAt: number, spendUsd: number | null, { s, clock, language }: Words): string[] => [
  sentence(s('dialog.told.limit', { count, by: phrase(clock, 'by', endsAt), fromOn: phrase(clock, 'fromOn', endsAt) }), language),
  ...(spendUsd === null ? [] : [s('dialog.told.spend', { count, limit: amountOf(spendUsd, language) })]),
]
export function toldWords({ count, rows, others = 0, most, startsAt, endsAt, spendUsd }: Told, words: Words): string {
  const { s, clock, language } = words, atOnce = s('dialog.told.atOnce', { count: Math.min(most, rows) })
  // The hour of a list at work has gone by: what goes with it now begins in the first place that is free.
  const start = startsAt <= clock.now ? s('dialog.told.soon', { count, atOnce }) : sentence(s('dialog.told.start', { count, when: when(clock, startsAt), atOnce }), language)
  const joins = others ? s('dialog.told.joins', { count: others }) : ''
  return sentences([start, joins, ...limitWords(count + others, endsAt, spendUsd, words)], language)
}
/** What was done, once it is done. */
export const doneWords = (count: number, startsAt: number, { s, clock }: Pick<Words, 's' | 'clock'>): string =>
  startsAt <= clock.now ? s('toast.launched', { count }) : s('toast.scheduled', { count, when: when(clock, startsAt, 'for') })
