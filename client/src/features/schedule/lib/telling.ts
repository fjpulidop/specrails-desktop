// The two notices of what is scheduled: before its hour, if something is missing that only the person can put right; and in the morning, how the night went.
import type { AttentionEvent } from '../../../lib/attention/attention-center'
import { stopWords } from '../../specs/components/spec-panel/spec-words'
import { lackWords, type Words } from './said'
import type { Counts, Telling } from './view'
import { isOfNight, timeOf } from './hours'
import { phrase, range } from './when'
import { sentences } from './words'

/** So long after its hour, the person has just come back: with the app in front of them it is told inside it. */
const LATE = 5 * 60_000
/** After this it is not «last night» any more, and the page has it. */
const TOO_LATE = 24 * 60 * 60_000
export const isTooLate = (telling: Telling, now: number): boolean => now - Date.parse(telling.kind === 'night' ? telling.to : telling.startsAt) > (telling.kind === 'night' ? TOO_LATE : 0)

/** «4 entregadas, 1 parada, 1 sin empezar»: what is none is not said. */
function countWords(counts: Counts, { s }: Words): string {
  const parts = ([
    ['sum.delivered', counts.delivered], ['sum.stopped', counts.stopped], ['sum.notStarted', counts.behind], ['sum.missed', counts.missed],
    ['notice.summary.still', counts.working + counts.paused + counts.waiting + counts.ready], ['sum.waitsForYou', counts.needsYou],
  ] as const).flatMap(([key, count]) => (count ? [s(key, { count })] : []))
  return parts.reduce((first, second) => (first ? s('sum.join', { first, second }) : second), '')
}

export function tellingWords(telling: Telling, words: Words): { title: string; body: string } {
  const { s, p, clock, language } = words
  if (telling.kind === 'missing') {
    const { first, count, startsAt } = telling, starts = Date.parse(startsAt)
    return { title: s('notice.missing.title', { count, before: phrase(clock, 'before', starts) }), body: s('notice.missing.body', { spec: first.title, reason: lackWords(first.lack, isOfNight(timeOf(starts)), words) }) }
  }
  const { counts, byHand, first, gap } = telling, ofLists = countWords(counts, words), hand = countWords(byHand, words)
  const aside = hand && s('notice.summary.title', { day: s('byHand.many'), counts: hand })
  const why = first ? s('notice.summary.stopped', { spec: first.title, why: stopWords(p, first.stop).detail })
    : gap && !counts.delivered && !counts.stopped ? s(`group.${gap.closed ? 'closed' : 'slept'}`, { count: counts.missed || 1, range: range(clock, Date.parse(gap.from), Date.parse(gap.to)) })
    : s('notice.summary.body')
  return { title: ofLists ? s('notice.summary.title', { day: s('notice.summary.night'), counts: ofLists }) : aside, body: sentences([why, ofLists ? aside && `${aside}.` : ''], language) }
}

export function tellingEvent(telling: Telling, words: Words, open: () => void): AttentionEvent {
  const isLate = telling.kind === 'night' && words.clock.now - Date.parse(telling.to) > LATE
  return { key: `schedule:${telling.id}`, category: 'schedule', projectId: null, ...tellingWords(telling, words), ...(isLate ? {} : { persistent: true }), open }
}
