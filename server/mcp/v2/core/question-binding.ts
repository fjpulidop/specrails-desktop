import { shortHash } from './canonical'
import { hasMessage } from './lang'
import { oneLine } from './envelope'
import { neutralize } from './untrusted'

/**
 * A confirmed answer belongs to the question the person saw.
 *
 * A confirmation token is bound to the session, the tool, the arguments and a `version`. The
 * arguments of an answer (`ref`, `optionId`) are the same for every question a run asks with the
 * same choices, so a version made of them alone let a token issued for one question confirm a
 * later one: the person declines to deliver with open findings, asks for another round, the run
 * comes back with other findings, and the old token delivers those. The version therefore names
 * the pending question itself: Core's interrupt id (new for every question it raises) and the
 * words shown, findings included. A token issued for any other question answers `stale`, and the
 * preview that comes back with it shows the question that waits now.
 */
export interface PendingQuestionIdentity { interruptId?: unknown; text?: unknown; why?: unknown; detail?: unknown }

const part = (value: unknown): string | null => typeof value === 'string' && value ? value : null

/** `optionId` as the question spells it (the menu's `answer.<id>` names the same option). */
const optionOf = (optionId: unknown): string | null => typeof optionId === 'string' ? optionId.replace(/^answer\./, '') : null

export function questionConfirmVersion(subject: string | null, optionId: unknown, question: PendingQuestionIdentity | null | undefined): string {
  return `q${shortHash({ subject, option: optionOf(optionId), interrupt: part(question?.interruptId), text: part(question?.text), why: part(question?.why), detail: part(question?.detail) })}`
}

const SHOWN_LIMIT = 700

/** What the confirmation says: the effect of delivering with open findings, and the question (its findings) being answered. */
export function deliverWithFindingsEffect(t: (key: string, vars?: Record<string, string | number>) => string, question?: PendingQuestionIdentity | null): string {
  const effect = hasMessage('inbox.confirm.deliver_with_findings') ? t('inbox.confirm.deliver_with_findings')
    : 'The change is delivered with its review findings still open, by the person\'s decision. The delivery is marked as accepted with open findings and is not counted as a clean one.'
  const shown = [part(question?.text), part(question?.detail)].filter((value): value is string => value !== null).join(' ')
  if (!shown) return effect
  const text = oneLine(neutralize(shown), SHOWN_LIMIT)
  return `${effect} ${hasMessage('inbox.confirm.deliver_question') ? t('inbox.confirm.deliver_question', { question: text }) : `The question being answered: ${text}`}`
}
