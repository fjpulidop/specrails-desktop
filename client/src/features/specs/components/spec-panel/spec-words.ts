// The person's words for what a Spec holds. The server answers in codes and in its own
// English; what is shown is worded here, in the app's language.

import type { TFunction } from 'i18next'
import { formatElapsed } from '../../../../lib/format-duration'
import { formatUsd } from '../../../../lib/format-usd'
import { shortDay } from '../../../../lib/relative-time'
import { stopReason } from '../../lib/refusal-words'
import type { DeliveryGap, PlanStep, RailLogLine, RailStanding, SpecRuleName, SpecRules, SpecStanding, SpecState, SpecStop } from '../../lib/spec-record'

export type SpecT = TFunction<'specPanel'>

export const stateLabel = (t: SpecT, state: SpecState): string => t(`state.${state}`)
export const standingLabel = (t: SpecT, standing: RailStanding): string => t(`standing.${standing}`)
export const stepWords = (t: SpecT, step: PlanStep): string => t('rails.step', { ...step })
export const ruleLabel = (t: SpecT, rule: SpecStop['rule']): string => t(`rules.name.${rule}`)

/** Why a Spec stopped: the rule in the person's words, and the reason. */
export const stopWords = (t: SpecT, stop: SpecStop): { headline: string; detail: string } => ({ headline: t('stop.by', { rule: ruleLabel(t, stop.rule) }), detail: stopReason(t, stop) })

/** It waits because its list leaves a part of the plan free: a code, not something that somebody said. */
const PLAN_KEPT = 'plan-kept'
/** A supervisor line in the person's words. Some say more: a spent limit adds its own text, a finished Spec that waits says what was said to it, and the time that was lost, from when to when. */
export function logLine(t: SpecT, { code, detail, checks }: Pick<RailLogLine, 'code' | 'detail' | 'checks'>): string {
  if (code === 'waiting-limit' && detail) return `${t('log.waiting-limit')} ${detail}`
  if (code === 'waiting-quota' && detail === PLAN_KEPT) return t('log.planKept')
  if (code === 'finished' && checks === 'none') return t('log.finished-unchecked')
  const [from, to] = (code === 'slept' || code === 'closed') && detail ? detail.split('/').map(at => shortDay(new Date(at), { withTime: true })) : []
  return t(`log.${code}`, { said: detail, from, to })
}
/** What was said when it began to wait, when its line does not say it already. */
export const saidUnder = ({ code, detail }: Pick<RailLogLine, 'code' | 'detail'>): string | undefined => code.startsWith('waiting-') && code !== 'waiting-limit' && code !== 'waiting-delivery' && detail !== PLAN_KEPT ? detail : undefined

/** `computer`: the other one that has its work. */
export function deliveryGapText(t: SpecT, gap: DeliveryGap, standing: Pick<SpecStanding, 'record' | 'verification' | 'candidateHash'>, computer = ''): string {
  const refs = (gap.refs ?? []).join(', ')
  if (gap.notKnown) return t('gaps.onlyThere', { computer })
  switch (gap.kind) {
    case 'proof': return t(gap.notAccepted ? 'gaps.notAccepted' : 'gaps.proof', { count: gap.refs?.length ?? 0, refs })
    case 'amendment': return t('gaps.amendment', { count: gap.refs?.length ?? 0, refs })
    case 'findings': return t('gaps.findings', { count: gap.refs?.length ?? 0, refs })
    case 'review': return standing.record.reviews.length ? t('gaps.reviewStale') : t('gaps.reviewNone')
    case 'verification': return standing.verification && standing.candidateHash && standing.verification.candidateHash === standing.candidateHash ? t('gaps.verificationFailed') : t('gaps.verificationNone')
  }
}

/** A limit in the person's words: "4 h", "30 min", "$5.00", or that there is none. */
export function limitWords(t: SpecT, limit: SpecRules['budget']): { time: string; spend: string } {
  return {
    time: limit.minutes === null ? t('rules.noLimit') : formatElapsed(limit.minutes * 60_000).replace(/ 0s$/, '').replace(/ 0m$/, ''),
    spend: limit.spendUsd === null ? t('rules.noLimit') : formatUsd(limit.spendUsd),
  }
}

/** One line per rule, as it stands. */
export function ruleSummary(t: SpecT, rule: SpecRuleName, rules: SpecRules): string {
  switch (rule) {
    case 'budget': {
      const words = limitWords(t, rules.budget), time = rules.budget.minutes !== null, spend = rules.budget.spendUsd !== null
      return t(time && spend ? 'rules.summary.budgetBoth' : time ? 'rules.summary.budgetTime' : spend ? 'rules.summary.budgetSpend' : 'rules.summary.budgetNone', { time: words.time, spend: words.spend })
    }
    case 'machine': return rules.machine.allow.length ? t('rules.summary.machineAllow', { allowed: rules.machine.allow.join('; ') }) : rules.machine.strict ? t('rules.summary.machineStrict') : t('rules.summary.machineRelaxed')
    case 'keepTheBar': return rules.keepTheBar ? t('rules.summary.keepTheBarOn') : t('rules.summary.keepTheBarOff')
    case 'personOnly': return rules.personOnly.provided.length ? t('rules.summary.personOnlyProvided', { provided: rules.personOnly.provided.join('; ') }) : t('rules.summary.personOnlyStop')
    case 'noProgress': return rules.noProgress ? t('rules.summary.noProgress', { warnAt: rules.noProgress.warnAt, stopAt: rules.noProgress.stopAt }) : t('rules.summary.noProgressOff')
    case 'specrailsFailure': return t('rules.summary.specrailsFailure', { count: rules.specrailsFailure.retries })
  }
}
