/** What is being built is stopped by hand: from this screen, from another of the person's computers, or because its card is deleted. The work stays in its checkout. */
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { SpecRecordError, stopBuilding, type SpecStop } from '../../specs/domain/spec-record'
import { changeSpec, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { cancelJobs, specJobs } from './running-jobs'

export type StopCause = Pick<SpecStop, 'rule' | 'reason'>
/** What the client says in the words of the person (`spec-words.ts`). */
const BY_PERSON: StopCause = { rule: 'person', reason: 'The person stopped the build.' }
/** Whoever deleted it, the person or an agent for them. */
export const CARD_DELETED: StopCause = { rule: 'cardDeleted', reason: 'Its card was deleted while it was being built.' }

/**
 * Its record goes first: what is cut after that finds a Spec that is stopped, and neither the supervisor nor the agent goes on
 * with it. Then what Specrails was running for it, and then the turn of its agent, with what waited behind it.
 */
export function stopByHand(author: ChangeAuthor, env: SpecRecordsEnv, projectId: string, id: number, interrupt: (conversationId: string) => void, cause: StopCause = BY_PERSON): SpecChange {
  const change = changeSpec(author, env, id, (record, at) => {
    if (record.state !== 'building') throw new SpecRecordError('not-building', 'Nothing is being built for this Spec.')
    return stopBuilding(record, cause, at)
  })
  cancelJobs(specJobs(projectId, id), new SpecRecordError('invalid-state', cause.reason))
  if (change.record.conversationId) interrupt(change.record.conversationId)
  return change
}
