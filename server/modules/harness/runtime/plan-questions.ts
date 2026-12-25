/**
 * What the steps of a plan ask the person, all of it in front of them at once. What several steps ask in the same words is
 * one question: it takes the room of one, and an answer to it holds in all of them.
 */
import { CARD_LIMITS, answerAsBeside, askedOnce, isSameQuestion, untouchedQuestions } from '../../specs/domain/intent-card'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import type { SpecQuestion, SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, readSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, onBoard, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'

/** The other steps of its plan that are still an Intent. `steps`: those of the plan it is about to be one of. */
function beside(env: SpecRecordsEnv, id: number | undefined, steps: readonly number[] = (id === undefined ? undefined : chainOfSpec(listSpecChains(env.projectHome), id)?.specs) ?? []): SpecRecord[] {
  const here = onBoard(env)
  return steps.filter(step => step !== id).flatMap(step => { const record = readSpecRecord(env.projectHome, step); return record?.state === 'intent' && here(record) ? [record] : [] })
}
/** What the other steps ask or have asked, for one that is about to be presented. */
export const askedBeside = (env: SpecRecordsEnv, id: number | undefined, steps?: readonly number[]): SpecQuestion[] => beside(env, id, steps).flatMap(record => record.openQuestions)
/** How many questions may wait in it for the person, counting what others of its plan ask and it does not. */
export function roomForQuestions(env: SpecRecordsEnv, id: number): number {
  const own = readSpecRecord(env.projectHome, id), mine = own ? untouchedQuestions(own) : []
  return Math.max(0, CARD_LIMITS.asked - askedOnce(beside(env, id)).filter(item => !mine.some(each => isSameQuestion(each.question, item.question))).length)
}

/** What the person has just answered in an Intent, or taken back, in the other steps of its plan that ask it too: the ones that changed, as they were and as they are. */
export function answerInAllSteps(author: ChangeAuthor, env: SpecRecordsEnv, before: SpecRecord | undefined, after: SpecRecord): Array<SpecChange & { before: SpecRecord }> {
  const given = after.openQuestions.filter(item => {
    const was = before?.openQuestions.find(each => each.question === item.question)
    return (item.settledBy === 'person' || was?.settledBy === 'person') && (item.answer !== was?.answer || Boolean(item.delegated) !== Boolean(was?.delegated))
  })
  const answered = (record: SpecRecord, at: string): SpecRecord => given.reduce((next, item) => answerAsBeside(next, item, at), record)
  return !given.length ? [] : beside(env, after.id).flatMap(record => answered(record, record.updatedAt) === record ? [] : [{ ...changeSpec(author, env, record.id, answered), before: record }])
}
