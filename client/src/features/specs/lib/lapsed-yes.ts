// A yes that waited in Specrails to be read, given here, on their phone or in words, and that did not go ahead. It is said
// where the gesture is, with why and what to do, until they give it again or change something themselves: also after the
// app was closed in between. No React here.

import type { TFunction } from 'i18next'
import type { Agreement, ChangedMeanwhile } from './agreement-store'
import { notStartedWords } from './refusal-words'
import type { AgreedNext, KeptYes, LapsedYes } from './spec-record'

/** The one to tell. What they pressed in this window since, and what came of it, is told by itself. */
export const lapsedOn = (own: Agreement | null, standing: { kept?: KeptYes | null; lapsed?: LapsedYes | null }): LapsedYes | null => own || standing.kept ? null : standing.lapsed ?? null

/** The same to look at as a press of this window that did not go: what they had not seen, or what is marked, is put in front of them. */
export const lapsedAsStopped = (why: LapsedYes['why'], at: string): ChangedMeanwhile | { state: 'marks'; at: number } | null => why === 'changed' || why === 'marks' ? { state: why, at: Date.parse(at) } : null

/** What they pressed, as its button says it. `plan`: on the card of several. */
export const agreeLabel = (t: TFunction<never>, then: AgreedNext, plan = false): string => t(plan && then === 'live' ? 'specPanel:card.agree.plan' : `specPanel:card.agree.${then}`)
/** Beside the gesture. `marks`: how many things are marked in it now. `plan`: it was to a whole plan. */
export function lapsedWords(t: TFunction<never>, { then, why, reason = '', code = '', details }: LapsedYes, marks: number, plan = false): string {
  const is = why === 'marks' && !marks ? 'changed' : why !== 'refused' ? why : code === 'to-decide' ? 'decide' : code === 'being-built' ? 'building' : why
  return t(`specPanel:card.lapsed.${is}`, { action: agreeLabel(t, then, plan), count: marks, reason: notStartedWords(t, { reason, code, details }) })
}
/** Where there is room for a few words, with the card beside to say the rest. */
export const lapsedInShort = (t: TFunction<never>, { then }: LapsedYes, plan = false): string => t('specPanel:card.lapsed.strip', { action: agreeLabel(t, then, plan) })
