// What a row says: its state in the app's one vocabulary, and the sentence of why. Pure: codes and figures in, words out.

import { GitMerge, type LucideIcon } from 'lucide-react'
import type { TFunction } from 'i18next'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { railRunState } from '../../specs/lib/spec-record'
import { standingLabel } from '../../specs/components/spec-panel/spec-words'
import { amountOf } from './money'
import { needsPerson, type GroupView, type Hold, type ItemView, type Lack, type Reason, type SpecView } from './view'
import { hourOf, lasted, phrase, range, sentence, when, type Clock } from './when'

/** `s`: of this page. `p`: of the Spec panel, whose names it uses for every state. `inbox`: «Abrir misión», «Abrir Spec». */
export interface Words { s: TFunction<'schedule'>; p: TFunction<'specPanel'>; inbox: TFunction<'inbox'>; clock: Clock; language: string }
/** `lined`: with its hairline. Before the hour only what is not ready has it, so that a list of forty ready ones stays quiet. */
export interface Said { state: RunState; label: string; lined: boolean; icon?: LucideIcon; quiet?: boolean }

export function specSaid(spec: SpecView, { s, p }: Words): Said {
  if (spec.standing === 'saved') return { state: 'queued', label: spec.waitsFor ? p('chain.waitsFor', { id: spec.waitsFor }) : s('state.waiting'), lined: false }
  if (spec.standing === 'live') return { state: 'working', label: p('mode.live'), lined: false }
  if (spec.standing === 'merged') return { state: 'done', label: s('state.merged'), lined: false, icon: GitMerge }
  if (spec.standing === 'gone') return { state: 'stopped', label: s('state.gone'), lined: false }
  return { state: railRunState(spec.standing), label: standingLabel(p, spec.standing), lined: false, quiet: spec.standing === 'watching-ci' }
}

const CHAIN_STATE = { ready: 'queued', working: 'working', checks: 'working', stopped: 'blocked', held: 'paused', done: 'review' } as const
/** `isFull`: every place of the computer is taken. Only then, and with nothing else in the way, it waits for a place. */
export function itemSaid(item: ItemView, group: Pick<GroupView, 'moment' | 'hold'> | null, words: Words, isFull = false): Said {
  const { s, p } = words, lined = group?.moment !== 'ahead'
  if (item.state === 'waiting') {
    if (needsPerson(item)) return { state: 'needs-input', label: s('state.needsYou'), lined: true }
    if (!item.lookedAt) return { state: 'queued', label: s('state.checking'), lined }
    if (item.lacks.length) return { state: 'queued', label: s('state.waiting'), lined }
    return { state: 'queued', label: !lined ? s('state.ready') : isFull && (!group?.hold || group.hold.code === 'slow') ? p('standing.queued') : s('state.waiting'), lined }
  }
  if (item.state === 'launching') return { state: 'queued', label: s('state.starting'), lined }
  if (item.state === 'missed') return { state: 'stopped', label: s('state.missed'), lined }
  // With checks that do not finish, or on hold since the hour limit: for the person, unless it was given another hour.
  if (item.waits) return { state: 'needs-input', label: s('state.waitsForYou'), lined: true }
  if (item.heldAt) return { state: 'queued', label: s('state.waiting'), lined: true }
  // While the Spec it is at is on hold, a chain does not work either: it says the same.
  const held = item.chain && item.specs.find(({ standing }) => standing.startsWith('paused'))
  if (held) return { ...specSaid(held, words), lined }
  if (item.chain) return { state: CHAIN_STATE[item.chain.standing], label: p(`chain.standing.${item.chain.standing}`), lined, quiet: item.chain.standing === 'checks' }
  return { ...specSaid(item.specs[0]!, words), lined }
}

const size = (bytes: number, language: string): string => new Intl.NumberFormat(language, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 1 }).format(bytes / 1e9)

/** It comes back when nothing of its list may begin any more: that it goes on by itself would not be true. */
const isTooLate = (until: string | undefined, endsAt: string | undefined): boolean => !!until && !!endsAt && until >= endsAt
/** Why it does not begin yet. The first thing the person can put right goes before what comes back by itself. `endsAt`: the hour limit of its list. */
export function lackWords(lack: Lack, tonight: boolean, { s, clock, language }: Words, endsAt?: string): string {
  const names = { agent: lack.detail, repository: lack.repository ?? lack.detail, branch: lack.detail }, isLate = lack.code === 'quota' && isTooLate(lack.until, endsAt)
  if (!lack.person) return s(isLate ? 'left.lacks_quota' : `note.${lack.code}`, { ...names, when: lack.until ? when(clock, Date.parse(lack.until)) : '' })
  if (lack.code === 'own_limit') return lack.minutes ? s('missing.own_limit_time', { time: lasted(clock, lack.minutes * 60_000) }) : s('missing.own_limit_spend', { amount: amountOf(lack.usd ?? 0, language) })
  if (lack.code === 'question' && lack.only) return s('missing.question_only')
  if (lack.code === 'disk') return s('missing.disk', { free: size(lack.bytes ?? 0, language) })
  if (lack.code === 'commands') return s('missing.commands', { count: lack.count ?? 1 })
  if (lack.code === 'signin' && tonight) return s('missing.signin_tonight', names)
  return s(`missing.${lack.code}`, names)
}
export const firstLack = ({ lacks }: Pick<ItemView, 'lacks'>): Lack | undefined => lacks.find(({ person }) => person) ?? lacks[0]

const at = (value: string | undefined): number => Date.parse(value ?? '')
/** Why it did not begin, by the morning; or why it was left halfway (`isHalfway`). */
export function missedWords(reason: Reason, group: Pick<GroupView, 'endsAt'>, words: Words, isHalfway = false): string {
  const { s, clock, language } = words, end = Date.parse(group.endsAt), spans = { range: reason.from && reason.to ? range(clock, at(reason.from), at(reason.to)) : '' }
  switch (reason.code) {
    case 'lacks': {
      const lack = reason.lack!
      if (isHalfway && lack.code === 'signin') return s('missing.signin_halfway', { agent: lack.detail })
      if (lack.person) return lackWords(lack, false, words)
      return s(`left.lacks_${lack.code}`, { agent: lack.detail, repository: lack.repository ?? lack.detail, until: phrase(clock, 'until', end), by: phrase(clock, 'by', end), when: lack.until ? when(clock, at(lack.until)) : '' })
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
export function goneWords(reason: Reason, { s, clock }: Words): string {
  if (reason.code === 'started') return reason.live ? s('gone.started_live') : s('gone.started', { at: phrase(clock, 'at', at(reason.at)) })
  return s(`gone.${reason.code as 'closed'}`, { reason: reason.detail, computer: reason.detail })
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
    case 'limit': return s(isLate ? 'note.limit' : 'group.limit')
    case 'spend': return s(hold.detail === 'fits' ? 'group.spendFits' : 'group.spend', { amount: amountOf(group.spendUsd ?? 0, language) })
    // Which reason it was is in the two rows right under it: here it would be the third time.
    case 'sameCause': return s(hold.detail === 'atOnce' ? 'group.atOnce' : 'group.sameCause')
    case 'hourPassed': return s('group.hourPassed', { time: hourOf(clock, Date.parse(group.endsAt)) })
    default: return s(`group.${hold.code}`, names)
  }
}

export { lasted, sentence }
