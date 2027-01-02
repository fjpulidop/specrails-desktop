/** Why something waits, did not begin or went off its list, and what holds a whole list: codes and figures in, sentences out. */
import type { GroupView, Hold, ItemView, LackView, ReasonView } from '../domain/view'
import { amountOf, percentOf } from './put-together'
import { hourOf, lasted, phrase, range, when, type Clock, type Texts } from './when'

export interface Words extends Texts { clock: Clock; language: string }

const size = (bytes: number, language: string): string => new Intl.NumberFormat(language, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1 }).format(bytes / 1e9)

/** It comes back when nothing of its list may begin any more: that it goes on by itself would not be true. */
const isTooLate = (until: string | undefined, endsAt: string | undefined): boolean => !!until && !!endsAt && until >= endsAt
/** Why it does not begin yet. The first thing the person can put right goes before what comes back by itself. `endsAt`: the hour limit of its list. */
export function lackWords(lack: LackView, tonight: boolean, { s, clock, language }: Words, endsAt?: string): string {
  const names = { agent: lack.detail, repository: lack.repository ?? lack.detail, branch: lack.detail, free: percentOf(lack.free ?? 0, language) }, isLate = (lack.code === 'quota' || lack.code === 'plan') && isTooLate(lack.until, endsAt)
  if (!lack.person) return s(isLate ? `left.lacks_${lack.code}` : `note.${lack.code === 'plan' && !lack.until ? 'planNoHour' : lack.code}`, { ...names, when: lack.until ? when(clock, Date.parse(lack.until)) : '' })
  if (lack.code === 'own_limit') return lack.minutes ? s('missing.own_limit_time', { time: lasted(clock, lack.minutes * 60_000) }) : s('missing.own_limit_spend', { amount: amountOf(lack.usd ?? 0, language) })
  if (lack.code === 'question' && lack.only) return s('missing.question_only')
  if (lack.code === 'disk') return s('missing.disk', { free: size(lack.bytes ?? 0, language) })
  if (lack.code === 'commands') return s('missing.commands', { count: lack.count ?? 1 })
  if (lack.code === 'signin' && tonight) return s('missing.signin_tonight', names)
  return s(`missing.${lack.code}`, names)
}
export const firstLack = ({ lacks }: Pick<ItemView, 'lacks'>): LackView | undefined => lacks.find(({ person }) => person) ?? lacks[0]

const at = (value: string | undefined): number => Date.parse(value ?? '')
/** Why it did not begin, by the morning; or why it was left halfway (`isHalfway`). */
export function missedWords(reason: ReasonView, group: Pick<GroupView, 'endsAt'>, words: Words, isHalfway = false): string {
  const { s, clock, language } = words, end = Date.parse(group.endsAt), spans = { range: reason.from && reason.to ? range(clock, at(reason.from), at(reason.to)) : '' }
  switch (reason.code) {
    case 'lacks': {
      const lack = reason.lack!
      if (isHalfway && lack.code === 'signin') return s('missing.signin_halfway', { agent: lack.detail })
      if (lack.person) return lackWords(lack, false, words)
      return s(`left.lacks_${lack.code === 'plan' && !lack.until ? 'planNoHour' : lack.code}`, { agent: lack.detail, free: percentOf(lack.free ?? 0, language), repository: lack.repository ?? lack.detail, until: phrase(clock, 'until', end), by: phrase(clock, 'by', end), when: lack.until ? when(clock, at(lack.until)) : '' })
    }
    case 'limit': return s(reason.detail === 'fits' ? 'left.limit_fits' : 'left.limit', { amount: amountOf(reason.usd ?? 0, language) })
    case 'checks': return s('left.checks', { id: reason.detail })
    case 'refused': return s('left.refused', { reason: reason.detail })
    case 'asleep': case 'closed': return s(`left.${reason.code}`, spans)
    case 'time': return s('left.time', { by: phrase(clock, 'by', end) })
    default: return s(reason.detail === 'atOnce' ? 'left.haltedAtOnce' : 'left.halted')
  }
}
/** When one that has an hour starts. That of a list at work has gone by, and is not announced: there, it waits for its turn. */
export function startsWords({ startsAt }: Pick<GroupView, 'startsAt'>, { s, clock }: Pick<Words, 's' | 'clock'>): string {
  const begins = at(startsAt)
  return begins <= clock.now ? s('spec.itsTurn') : s('spec.starts', { when: when(clock, begins) })
}
/** Why it went off the list by itself. */
export function goneWords(reason: ReasonView, { s, clock }: Words): string {
  if (reason.code === 'started') return reason.live ? s('gone.started_live') : s('gone.started', { at: phrase(clock, 'at', at(reason.at)) })
  return s(`gone.${reason.code}`, { reason: reason.detail, computer: reason.detail })
}

export function holdWords(hold: Hold, group: GroupView, words: Words): string {
  const { s, clock, language } = words, count = group.counts.missed || group.items.length
  const names = { agent: hold.agent, since: hold.since ? phrase(clock, 'since', at(hold.since)) : '', when: hold.until ? when(clock, at(hold.until)) : '' }
  // They go on by themselves only if it is before their hour limit.
  const isLate = isTooLate(hold.until, group.endsAt)
  switch (hold.code) {
    case 'slept': case 'closed': {
      const span = range(clock, at(hold.from), at(hold.to))
      // Of a night that had begun, only how long it was: what was delivered is in the figures.
      return group.items.some(({ state }) => state === 'launched') ? s(hold.code === 'slept' ? 'left.asleep' : 'left.closed', { range: span }) : s(`group.${hold.code}`, { count, range: span })
    }
    case 'quota': return s(isLate ? 'left.lacks_quota' : 'group.quota', names)
    case 'plan': return s(!hold.until ? 'group.planNoHour' : isLate ? 'left.lacks_plan' : 'group.plan', { ...names, free: percentOf(hold.free ?? group.keepFree ?? 0, language) })
    case 'limit': return s(isLate ? 'note.limit' : 'group.limit')
    case 'spend': return s(hold.detail === 'fits' ? 'group.spendFits' : 'group.spend', { amount: amountOf(group.spendUsd ?? 0, language) })
    // Which reason it was is in the two rows right under it: here it would be the third time.
    case 'sameCause': return s(hold.detail === 'atOnce' ? 'group.atOnce' : 'group.sameCause')
    case 'hourPassed': return s('group.hourPassed', { time: hourOf(clock, Date.parse(group.endsAt)) })
    default: return s(`group.${hold.code}`, names)
  }
}
