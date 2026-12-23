/**
 * Defining a Spec: an Intent is presented, read by a fresh reader, and saved by the person.
 *
 * Two checks stand before the save, and neither is the conversing agent's:
 * - what code alone can tell (`mechanicalProblems`);
 * - the fresh reader, a model that sees only the Intent.
 * The reader runs once in full; afterwards only on what changed.
 */
import { createHash } from 'crypto'
import { applyReaderPass, mechanicalProblems, openMarks, proposeIntent, readerScope, resolveRepositories, saveSpec, type IntentInput, type ReaderMark, type SpecActor, type SpecRecord } from '../../specs/domain/spec-record'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { changeSpec, createIntentCard, intentOfConversation, loadSpec, refuseRenumbered, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { READER_SYSTEM_PROMPT, parseReaderAnswer, readerUserPrompt } from '../domain/intent-reader'
import type { PureModelRunner, PureModelUsage } from './pure-model'
import { HarnessFailure } from './harness-failure'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'

export { HarnessFailure } from './harness-failure'

export interface ReaderDeps {
  runModel: PureModelRunner
  projectId: string
  project: { slug: string; path: string }
  provider: string
  model: string
  signal?: AbortSignal
}
export interface IntentStanding {
  change?: SpecChange
  record: SpecRecord
  /** What code alone says is missing. */
  missing: string[]
  /** What the reader marked and nobody resolved or dismissed. */
  marks: ReaderMark[]
  /** A model was called in this step. */
  read: boolean
  usage?: PureModelUsage
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
/** What cannot be put in front of a reader yet: there is not enough to read. */
function unreadable(record: SpecRecord): boolean {
  return !record.title || !record.problem || !record.outcome || !record.criteria.some(criterion => !criterion.retiredBy) || record.openQuestions.some(item => !item.answer && !item.delegated)
}
/** Whether an Intent holds something the fresh reader has not read: all of it, or what changed since it last read. */
export function intentUnread(record: SpecRecord): boolean {
  if (record.state !== 'intent') return false
  const scope = readerScope(record, hash)
  return scope.full || scope.body || scope.criteria.length > 0
}
function standing(env: SpecRecordsEnv, record: SpecRecord, extra: Partial<IntentStanding> = {}): IntentStanding {
  return { record, missing: mechanicalProblems(record, env.repositories?.()), marks: openMarks(record), read: false, ...extra }
}

/**
 * Presents or corrects the Intent of a conversation. The first call opens its card on the
 * board. An agent's wording waits for the person; the person's own is accepted as written (`by`).
 * `author`: who the history says did it.
 */
export function presentIntent(author: ChangeAuthor, env: SpecRecordsEnv, target: { id?: number; conversationId?: string }, given: IntentInput, by: SpecActor): IntentStanding & { created: boolean } {
  // The repositories the work changes, named by the agent or the person, become the project's ids (a name it lacks is refused).
  const { repositories: named, ...rest } = given
  const input: IntentInput = named === undefined ? rest : { ...rest, repositoryIds: resolveRepositories(named, env.repositories?.() ?? []) }
  let id = target.id
  let created = false
  if (id === undefined) {
    const existing = target.conversationId ? intentOfConversation(env, target.conversationId) : undefined
    if (existing) id = existing.id
    else {
      id = createIntentCard(author, env, { ...(input.title ? { title: input.title } : {}), ...(target.conversationId ? { conversationId: target.conversationId } : {}), ...(input.repositoryIds ? { repositoryIds: input.repositoryIds } : {}) }).record.id
      created = true
    }
  }
  // A card that already existed becomes the Intent of the conversation that takes it up.
  const owner = target.conversationId
  const change = changeSpec(author, env, id, (record, at) => { const proposed = proposeIntent(record, input, by, at); return owner && !proposed.conversationId ? { ...proposed, conversationId: owner } : proposed })
  return { ...standing(env, change.record, { change }), created }
}

/**
 * Puts what changed in front of the fresh reader and stores its marks. No model is
 * called while there is not enough to read, or when nothing changed since it last read.
 */
export async function checkIntent(env: SpecRecordsEnv, id: number, deps: ReaderDeps): Promise<IntentStanding> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'intent' || unreadable(record)) return standing(env, record)
  const scope = readerScope(record, hash)
  if (!scope.full && !scope.body && !scope.criteria.length) return standing(env, record)
  refuseElsewhere(env.ownership, { spec: id })
  let usage: PureModelUsage | undefined
  let failure: unknown
  const note = (spent: PureModelUsage, startedAt: string, ok: boolean): void => {
    try { env.noteModelCall?.({ kind: 'reader', specId: id, ...(record.conversationId ? { conversationId: record.conversationId } : {}), provider: spent.provider, model: spent.model, startedAt, durationMs: spent.durationMs, tokensIn: spent.tokensIn, tokensOut: spent.tokensOut, tokensCacheRead: spent.tokensCacheRead ?? null, tokensCacheCreate: spent.tokensCacheCreate ?? null, costUsd: spent.costUsd, costEstimated: spent.costEstimated, ok }) } catch { /* the accounts never stop a reading */ }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const startedAt = new Date().toISOString()
    try {
      const answer = await deps.runModel({ label: 'Intent reader', projectId: deps.projectId, project: deps.project, provider: deps.provider, model: deps.model, systemPrompt: READER_SYSTEM_PROMPT, userPrompt: readerUserPrompt(record, scope), ...(deps.signal ? { signal: deps.signal } : {}) })
      const { text, ...spent } = answer
      usage = spent
      const findings = parseReaderAnswer(text, record, scope)
      note(spent, startedAt, findings !== null && findings !== undefined)
      if (!findings) { failure = new Error('The reader did not answer in the form it was asked for.'); continue }
      // The Intent may have been edited while it was being read: what the reader saw is what gets recorded as seen.
      const change = changeSpec(SPECRAILS, env, id, (current, at) => current.updatedAt === record.updatedAt ? applyReaderPass(current, findings, hash, at) : current)
      return standing(env, change.record, { change, read: true, usage })
    } catch (error) {
      // What a failed call was billed before failing is still spent.
      const partial = error && typeof error === 'object' ? (error as { partial?: PureModelUsage }).partial : undefined
      if (partial && typeof partial === 'object' && typeof partial.provider === 'string') note(partial, startedAt, false)
      if (deps.signal?.aborted) throw error
      failure = error
    }
  }
  throw new HarnessFailure(`The Intent could not be read: ${failure instanceof Error ? failure.message : String(failure)}`, failure)
}

/**
 * The person saves the Intent as a Spec. Whatever was not read yet is read first; a
 * refusal (`SpecRecordError` with code `not-sufficient`) lists exactly what is missing.
 */
export async function saveIntent(author: ChangeAuthor, env: SpecRecordsEnv, id: number, deps: ReaderDeps): Promise<IntentStanding & { saved: true }> {
  const stillIt = refuseRenumbered(env, { spec: id })
  const checked = await checkIntent(env, id, deps)
  stillIt()
  const change = changeSpec(author, env, id, (record, at) => saveSpec(record, at, env.repositories?.()))
  return { ...standing(env, change.record, { change, read: checked.read, ...(checked.usage ? { usage: checked.usage } : {}) }), saved: true }
}
