/** The person stops what is being built, from this screen or from another of their computers. The work stays in its checkout. */
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { SpecRecordError, stopBuilding } from '../../specs/domain/spec-record'
import { changeSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { cancelJobs, specJobs } from './running-jobs'

/** What the client says in the words of the person (`spec-words.ts`). */
const STOPPED_BY_PERSON = 'The person stopped the build.'

/**
 * Its record goes first: what is cut after that finds a Spec that is stopped, and neither the supervisor nor the agent goes on
 * with it. Then what Specrails was running for it, and then the turn of its agent, with what waited behind it.
 */
export function stopByPerson(author: ChangeAuthor, env: BuildEnv, projectId: string, id: number, interrupt: (conversationId: string) => void): SpecChange {
  const change = changeSpec(author, env, id, (record, at) => {
    if (record.state !== 'building') throw new SpecRecordError('not-building', 'Nothing is being built for this Spec.')
    return stopBuilding(record, { rule: 'person', reason: STOPPED_BY_PERSON }, at)
  })
  cancelJobs(specJobs(projectId, id), new SpecRecordError('invalid-state', STOPPED_BY_PERSON))
  if (change.record.conversationId) interrupt(change.record.conversationId)
  return change
}
