// The person's words for what a Spec holds. The server answers in codes and in its own
// English; what is shown is worded here, in the app's language.

import type { TFunction } from 'i18next'
import { formatElapsed } from '../../../../lib/format-duration'
import { formatUsd } from '../../../../lib/format-usd'
import { reasonWords } from '../../../cloud-profiles/lib/cloud-words'
import type { DeliveryGap, IntentGap, PlanStep, RailLogLine, RailStanding, SpecRuleName, SpecRules, SpecStanding, SpecState, SpecStop } from '../../lib/spec-record'

export type SpecT = TFunction<'specPanel'>

export const stateLabel = (t: SpecT, state: SpecState): string => t(`state.${state}`)
export const standingLabel = (t: SpecT, standing: RailStanding): string => t(`standing.${standing}`)
export const stepWords = (t: SpecT, step: PlanStep): string => t('rails.step', { ...step })
export const ruleLabel = (t: SpecT, rule: SpecStop['rule']): string => t(`rules.name.${rule}`)

/** Why a Spec stopped: the rule in the person's words, and what was written about it when somebody wrote it. */
export function stopWords(t: SpecT, stop: SpecStop): { headline: string; detail: string } {
  // The agent (it needs something only a person has) and the person write their own reason; the supervisor's are worded here.
  const written = stop.rule === 'personOnly' || stop.rule === 'person' || stop.rule === 'machine' || stop.rule === 'keepTheBar'
  return { headline: t('stop.by', { rule: ruleLabel(t, stop.rule) }), detail: written ? reasonWords(t, stop.reason) : t(`stop.why.${stop.rule}`) }
}

/** A supervisor line in the person's words; a spent limit adds its own text ("Today's spend of $20.00 has reached…"). */
export const logLine = (t: SpecT, line: RailLogLine): string => line.code === 'waiting-limit' && line.detail ? `${t('log.waiting-limit')} ${line.detail}` : t(`log.${line.code}`)

export function intentGapText(t: SpecT, gap: IntentGap): string {
  switch (gap.kind) {
    case 'acceptance': return t('intent.gap.acceptance', { count: gap.ids.length, ids: gap.ids.join(', ') })
    case 'questions': return t('intent.gap.questions', { count: gap.count })
    case 'marks': return t('intent.gap.marks', { count: gap.count })
    default: return t(`intent.gap.${gap.kind}`)
  }
}

export function deliveryGapText(t: SpecT, gap: DeliveryGap, standing: Pick<SpecStanding, 'record' | 'verification' | 'candidateHash'>): string {
  const refs = (gap.refs ?? []).join(', ')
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
