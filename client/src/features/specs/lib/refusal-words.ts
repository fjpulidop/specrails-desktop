import type { TFunction } from 'i18next'
import i18n from '../../../lib/i18n'
import { ownershipWords, reasonWords } from '../../cloud-profiles/lib/cloud-words'
import type { NotStartedWhy, SpecChain } from './spec-record'
import type { Away, NotDelivered } from './spec-record-api'

/** What a refusal says, in the person's language, when it is one of those the app knows how to put. Null: any other. `said`: the server's own words. */
export function refusalWords(t: TFunction<never>, code: string, details: readonly string[], said: string): string | null {
  switch (code) {
    case 'repository_has_no_commits': return t('specPanel:errors.noCommits')
    case 'git_identity_missing': return t('specPanel:errors.noGitIdentity')
    case 'closed-before-start': return t('specPanel:errors.closedBeforeStart')
    // How much fits comes only in what the server says.
    case 'too-long': { const most = /(\d+) characters/.exec(said)?.[1]; return most ? t('specPanel:errors.tooLong', { most: Number(most).toLocaleString(i18n.language) }) : null }
    // Something moved since they looked: the row they pressed is read again, and says what.
    case 'not-mergeable': return t('specPanel:errors.notMergeable')
    // A Spec that does not say where it is built: which ones; they choose on the Spec.
    case 'no-repository': return details.length ? t('specPanel:errors.noRepository', { count: details.length, specs: details.map((id) => `#${id}`).join(', ') }) : t('specPanel:errors.noGitRepository')
    default: return ownershipWords(t, code, details, said)
  }
}
const ENGINE_AWAY: readonly string[] = ['quota', 'network', 'provider', 'signin']
/** Why an engine could not do its part, in the person's language. Null: it was not that, or the app has no words for it. */
export const awayWords = (t: TFunction<never>, away: Away | undefined): string | null =>
  away && away.of !== 'git' && ENGINE_AWAY.includes(away.why) ? t('specPanel:card.state.failedWhy', { reason: t(`specPanel:card.state.why.${away.why}`) }) : null
/** Why a building could not start: as it came, when the app has no words of its own for it. */
export const notStartedWords = (t: TFunction<never>, { reason, code = '', details = [] }: NotStartedWhy): string => refusalWords(t, code, details, reason) ?? reason
/** Why Specrails holds a plan: one of its Specs could not start, or what it wrote about another computer. */
export const heldWords = (t: TFunction<never>, { heldReason = '', heldStart }: Pick<SpecChain, 'heldReason' | 'heldStart'>): string =>
  heldStart ? t('specPanel:chain.startFailed', { id: heldStart.spec, reason: notStartedWords(t, heldStart) }) : reasonWords(t, heldReason)

const WORDED_STOPS = ['budget', 'noProgress', 'specrailsFailure', 'prClosed', 'missionElsewhere', 'missionArchived', 'cardDeleted'] as const
const AGENT_CANNOT = ['signin', 'notStarted', 'silent', 'failed'] as const
/**
 * Why a Spec stopped. Specrails' own reasons are worded here, and first why its agent could not work when that was it (`code`);
 * the agent (it needs something only a person has) and the person write theirs.
 */
export function stopReason(t: TFunction<never>, { rule, reason, code }: { rule: string; reason: string; code?: string }): string {
  const cannot = AGENT_CANNOT.find((one) => one === code), worded = WORDED_STOPS.find((one) => one === rule)
  return cannot ? t(`specPanel:stop.agent.${cannot}`, { reason }) : worded ? t(`specPanel:stop.why.${worded}`) : reasonWords(t, reason)
}

/** Why the gate did not let a delivery through: as it came, when the app has no words of its own for it. */
export function notDeliveredWords(t: TFunction<never>, { why, reason, refs = [], findings = [], remarks = [] }: NotDelivered): string {
  const ids = findings.map(({ id }) => id), about = (named: readonly string[]) => ({ count: named.length, refs: named.join(', ') })
  switch (why) {
    case 'amendments': return t('specPanel:gaps.amendment', about(refs))
    case 'no-proof': return t('specPanel:gaps.proof', about(refs))
    case 'not-accepted': return t('specPanel:gaps.notAccepted', about(refs))
    case 'findings': return t('specPanel:gaps.findings', about(ids))
    case 'no-reviews-left': return t('specPanel:tasks.findings.title', { count: ids.length, ids: ids.join(', ') })
    case 'remarks': return t('specPanel:deliver.why.remarks', about(remarks.map(({ id }) => id)))
    case 'asked-since': case 'not-shown': return t(`specPanel:deliver.why.${why}`, about(refs))
    case 'checks-fail': case 'cannot-run': case 'not-finished': case 'changed-meanwhile': return t(`specPanel:deliver.why.${why}`)
    default: return reason
  }
}
