// What is going to happen, in a few sentences: the same ones before the button of the dialog, in the agent's card and in the question that MCP asks.
import type { PlanLeft } from '../ports'
import { amountOf, joinList, percentOf, sentences } from './put-together'
import type { Words } from './said'
import { phrase, sentence, when } from './when'

/** `endsAt`: left out where its field is in sight, and says it. `plans`: of the agents that build them, when it is known. */
export interface Limits { count: number; endsAt?: number; spendUsd: number | null; keepFree: number | null; plans?: PlanLeft[]; /** When they start: what began again by then is not what is left. */ startsAt: number }
export interface Told extends Omit<Limits, 'endsAt'> { endsAt?: number; /** The rows they are in: a chain works on one Spec at a time. */ rows: number; /** What that hour has already: it is said, and the limits are of all. */ others?: number; most: number; /** «Son #41 y #43», right after when they start. */ which?: string }

/** Of each agent, the window of its plan that has less left and still counts at that hour. */
function fullest(plans: readonly PlanLeft[], at: number): PlanLeft[] {
  const least = new Map<string, PlanLeft>()
  for (const plan of plans) if ((!plan.until || Date.parse(plan.until) > at) && plan.left < (least.get(plan.agent)?.left ?? Infinity)) least.set(plan.agent, plan)
  return [...least.values()]
}
/** «Ahora te queda un 71 % de Claude esta semana; si baja del 20 %, se paran y esperan.» Without anything to leave free, nothing. */
export function planWords({ count, keepFree, plans = [], startsAt }: Limits, { s, clock, language }: Words): string {
  if (keepFree === null) return ''
  const now = fullest(plans, Math.max(startsAt, clock.now)), below = now.filter(({ left }) => left <= keepFree), free = percentOf(keepFree, language)
  const parts = (of: PlanLeft[]): string => joinList(of.map(({ agent, left, window }) => s(`dialog.told.planPart.${window}`, { agent, left: percentOf(left, language) })), language)
  return !now.length ? s('dialog.told.planUnread', { count, free }) : below.length ? s('dialog.told.planBelow', { count, free, parts: parts(below) }) : s('dialog.told.plan', { count, free, parts: parts(now) })
}
/** Until when something begins, and what happens if they come to what they may use: the sentences that go after any beginning. In several languages the first one begins with the hour. */
export const limitWords = (limits: Limits, words: Words): string[] => {
  const { s, clock, language } = words, { count, endsAt, spendUsd } = limits
  return [
    endsAt === undefined ? '' : sentence(s('dialog.told.limit', { count, by: phrase(clock, 'by', endsAt), fromOn: phrase(clock, 'fromOn', endsAt) }), language),
    planWords(limits, words), spendUsd === null ? '' : s('dialog.told.spend', { count, limit: amountOf(spendUsd, language) }),
  ].filter(Boolean)
}
export function toldWords({ rows, others = 0, most, which, ...limits }: Told, words: Words): string {
  const { s, clock, language } = words, { count, startsAt } = limits, atOnce = s('dialog.told.atOnce', { count: Math.min(most, rows) })
  // The hour of a list at work has gone by: what goes with it now begins in the first place that is free.
  const start = startsAt <= clock.now ? s('dialog.told.soon', { count, atOnce }) : sentence(s('dialog.told.start', { count, when: when(clock, startsAt), atOnce }), language)
  const joins = others ? s('dialog.told.joins', { count: others }) : ''
  return sentences([start, which, joins, ...limitWords({ ...limits, count: count + others }, words)], language)
}
/** What was done, once it is done. */
export const doneWords = (count: number, startsAt: number, { s, clock }: Pick<Words, 's' | 'clock'>): string =>
  startsAt <= clock.now ? s('toast.launched', { count }) : s('toast.scheduled', { count, when: when(clock, startsAt, 'for') })
