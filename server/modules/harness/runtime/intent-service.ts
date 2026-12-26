/**
 * Defining a Spec: an Intent is presented, and read by a fresh reader, which is a model that was not in the conversation.
 *
 * When it is read, and what becomes of what the reader marks, is `intent-reading.ts`. This is one presentation and one
 * reading: the first in full, afterwards only on what changed.
 */
import { SpecRecordError, activeCriteria, applyReaderPass, mechanicalProblems, newIntent, openMarks, readerScope, refuse, repositoriesToName, resolveRepositories, type BuildableRepository, type ReaderMark, type ReadingFailure, type SpecActor, type SpecRecord } from '../../specs/domain/spec-record'
import { CARD_LIMITS, askedOnce, defineIntent, goesOnIn, type DefineInput, type HostKnows } from '../../specs/domain/intent-card'
import { chainOfSpec, type SpecChain } from '../../specs/domain/spec-chain'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { listSpecChains } from '../../specs/runtime/spec-record-store'
import { changeSpec, createIntentCard, intentOfConversation, leftFrom, loadSpec, refuseRenumbered, specHash, type SpecChange, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { READER_SYSTEM_PROMPT, leftToThem, parseReaderAnswer, readerUserPrompt, type ReaderGiven } from '../domain/intent-reader'
import { fitIntent, notLookedAt, notTaken, settledBeyond, type Place } from '../domain/intent-input'
import { closeSketch } from '../domain/intent-sketch'
import { goesOnElsewhere, withTheirHand, type IntentFacts } from '../domain/intent-news'
import type { PureModelError, PureModelRunner, PureModelUsage } from './pure-model'
import { HarnessFailure } from './harness-failure'
import { inOneLine, passingFailure, type PassingFailure } from '../../../turn-failure'
import { keepSketchPage } from './intent-sketch'
import { askedBeside } from './plan-questions'
import { SPECRAILS, type ChangeAuthor } from '../../specs/domain/spec-history'

export { HarnessFailure } from './harness-failure'

export interface ReaderDeps {
  runModel: PureModelRunner
  projectId: string
  project: { slug: string; path: string }
  provider: string
  model: string
  /** What it is told besides the Intent. */
  given?: ReaderGiven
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

/** It reads one page, with a list of what to look for: thinking longer about it finds the same, later and for more. */
const READER_EFFORT = 'low'
/** Whether there is enough of it to put in front of a reader. */
export const canBeRead = (record: SpecRecord): boolean => Boolean(record.title && record.problem && record.outcome && activeCriteria(record).length)
/** Whether an Intent holds something the fresh reader has not read: all of it, or what changed since it last read. */
export function intentUnread(record: SpecRecord): boolean {
  if (record.state !== 'intent') return false
  const scope = readerScope(record, specHash)
  return scope.full || scope.body || scope.criteria.length > 0
}
export function standingOf(env: SpecRecordsEnv, record: SpecRecord, extra: Partial<IntentStanding> = {}): IntentStanding {
  return { record, missing: mechanicalProblems(record, env.repositories?.()), marks: openMarks(record), read: false, ...extra }
}

const planOf = (env: Pick<SpecRecordsEnv, 'projectHome'>, { id }: SpecRecord): SpecChain | undefined => chainOfSpec(listSpecChains(env.projectHome), id)
/** The mission whose agent defines it: its own, or the one that planned the steps it is one of. */
export const missionOf = (env: Pick<SpecRecordsEnv, 'projectHome'>, record: SpecRecord): string | undefined => record.conversationId ?? planOf(env, record)?.conversationId

/** An Intent as it is sent: with a page that shows it, when seeing it says more than words. */
export interface PresentedInput extends DefineInput { sketch?: unknown }
/** What only the host can tell about what an agent sends. */
export interface PresentFacts extends HostKnows {
  /** Where a path is in the project. Without it, a path is taken as it is written. */
  place?: Place
  /** What the agent knows of the Intent: what the person changed since is theirs (`intent-news.ts`). */
  told?: IntentFacts
  /** The other steps of the plan it is about to be one of. */
  beside?: readonly number[]
  /** What of what was found is not as it was seen in what a build starts from, in words for the agent. */
  notAsBuilt?: readonly string[]
}
export interface Presented extends IntentStanding {
  created: boolean
  /** What was not kept of what the agent sent, in words for it. */
  left: string[]
  /** What was left out is a part of the Intent itself: it is not read until it comes. */
  waits: boolean
  /** The mission it was in until now, when another one goes on with it. */
  cameFrom?: string
  /** Another mission changed it, and it stays where it was. */
  stays?: true
}

/** The repositories the work changes as the project's ids. A name it lacks is refused to the person, and told to an agent. */
function withRepositories({ repositories, repositoryIds, ...input }: DefineInput, own: readonly BuildableRepository[], by: SpecActor, left: string[]): DefineInput {
  if (by === 'person') return repositories === undefined ? { ...input, ...(repositoryIds === undefined ? {} : { repositoryIds }) } : { ...input, repositoryIds: resolveRepositories(repositories, own) }
  const named = repositories ?? repositoryIds
  if (named === undefined || named === null) return input
  const ids = (Array.isArray(named) ? named : [named]).flatMap(name => { try { return resolveRepositories([name], own) } catch (error) { left.push(error instanceof Error ? error.message : String(error)); return [] } })
  // The only one there is changes nothing, and a yes that waits would have to be given again.
  return ids.length && repositoriesToName(own) ? { ...input, repositoryIds: [...new Set(ids)] } : input
}

/** An agent corrects what is not there: written, it would be an empty card on their board. It may have gone on in another mission. */
function refuseNothingToCorrect(env: SpecRecordsEnv, conversationId: string | undefined, { title, keep, problem, outcome, criteria }: DefineInput): void {
  if (title || !(keep === true || !(problem || outcome || criteria))) return
  const left = conversationId === undefined ? undefined : leftFrom(env, conversationId).find(({ state }) => state === 'intent')
  refuse('missing-field', left ? goesOnElsewhere([left]) : 'There is no Intent here to correct: send it whole, with its title, or say in spec the number of the card it is about.')
}

/**
 * Presents or corrects the Intent of a conversation. The first call opens its card on the board. An agent's wording
 * waits for the person; the person's own is accepted as written (`by`). `author`: who the history says did it.
 */
export function presentIntent(author: ChangeAuthor, env: SpecRecordsEnv, target: { id?: number; conversationId?: string }, { sketch: drawn, ...given }: PresentedInput, by: SpecActor, facts: PresentFacts = {}): Presented {
  const { place = (path, repositoryId) => ({ path, ...(repositoryId ? { repositoryId } : {}) }), told, beside, notAsBuilt = [], ...knows } = facts
  const { sketch, wrong } = closeSketch(drawn)
  if (wrong && by === 'person') refuse('invalid-sketch', wrong)
  const existing = target.id !== undefined ? loadSpec(env, target.id).record : target.conversationId ? intentOfConversation(env, target.conversationId) : undefined
  if (by === 'agent' && !existing) refuseNothingToCorrect(env, target.conversationId, given)
  const { input: fitted, left, waits } = by === 'agent' ? fitIntent(existing, given, place, Boolean(existing?.wordedAt && knows.said)) : { input: given, left: [], waits: false }
  const others = askedBeside(env, existing?.id, beside), asks = Math.max(0, CARD_LIMITS.asked - askedOnce([{ openQuestions: others }]).length)
  const named = withRepositories(fitted, env.repositories?.() ?? [], by, left)
  const input = told && existing ? withTheirHand(told, existing, named) : named
  // A card that nobody was defining becomes the Intent of the conversation that takes it up, and so does one that another's agent names. A step of a plan that is already being built stays with it.
  const { conversationId } = target, plan = existing && planOf(env, existing), was = existing?.conversationId ?? plan?.conversationId
  const isTheirs = by === 'agent' && !!conversationId && !!was && conversationId !== was, stays = isTheirs && !!plan && plan.state !== 'draft', cameFrom = isTheirs && !stays ? was : undefined
  const define = (record: SpecRecord, at: string): SpecRecord => {
    const defined = defineIntent(record, input, by, at, { ...knows, asks, askedBeside: others, ...(sketch === undefined ? {} : { sketch: sketch && { hash: specHash(sketch.html), at, ...(sketch.note ? { note: sketch.note } : {}) } }) })
    if (conversationId && cameFrom) return goesOnIn(defined, conversationId, cameFrom, at)
    return conversationId && !was ? { ...defined, conversationId } : defined
  }
  let id = existing?.id
  if (id === undefined) {
    // Refused before it has a card.
    define(newIntent(0, ''), '')
    id = createIntentCard(author, env, { ...(input.title ? { title: input.title } : {}), ...(target.conversationId ? { conversationId: target.conversationId } : {}), ...(input.repositoryIds ? { repositoryIds: input.repositoryIds } : {}) }).record.id
  }
  const { projectHome } = env, card = id
  // Its page goes with the change that says it is there, and not with one that is refused.
  const change = changeSpec(author, env, id, (record, at) => { const defined = define(record, at); if (sketch !== undefined) keepSketchPage(projectHome, card, sketch); return defined }, conversationId && cameFrom ? ticket => { ticket.origin_conversation_id = conversationId } : undefined)
  if (by === 'agent') left.push(...notAsBuilt, ...(wrong ? [`${wrong} Send it again with keep: true.`] : []), ...notTaken(existing, input, change.record, told), ...(knows.said ? notLookedAt(knows.front?.record ?? existing, input, change.record) : []), ...settledBeyond(input, change.record, asks < CARD_LIMITS.asked))
  return { ...standingOf(env, change.record, { change }), created: !existing, left, waits, ...(cameFrom ? { cameFrom } : {}), ...(stays ? { stays } : {}) }
}

/**
 * Puts what changed in front of the fresh reader and stores its marks. No model is
 * called while there is not enough to read, or when nothing changed since it last read.
 */
export async function checkIntent(env: SpecRecordsEnv, id: number, deps: ReaderDeps): Promise<IntentStanding> {
  const { record } = loadSpec(env, id)
  if (record.state !== 'intent' || !canBeRead(record)) return standingOf(env, record)
  const scope = readerScope(record, specHash)
  if (!scope.full && !scope.body && !scope.criteria.length) return standingOf(env, record)
  refuseElsewhere(env.ownership, { spec: id })
  const refuseIfRenumbered = refuseRenumbered(env, { spec: id })
  let usage: PureModelUsage | undefined
  let failure: unknown
  const note = (spent: PureModelUsage, startedAt: string, ok: boolean): void => {
    try { env.noteModelCall?.({ kind: 'reader', specId: id, ...(record.conversationId ? { conversationId: record.conversationId } : {}), provider: spent.provider, model: spent.model, startedAt, durationMs: spent.durationMs, tokensIn: spent.tokensIn, tokensOut: spent.tokensOut, tokensCacheRead: spent.tokensCacheRead ?? null, tokensCacheCreate: spent.tokensCacheCreate ?? null, costUsd: spent.costUsd, costEstimated: spent.costEstimated, ok }) } catch { /* the accounts never stop a reading */ }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const startedAt = new Date().toISOString()
    try {
      const answer = await deps.runModel({ label: 'Intent reader', projectId: deps.projectId, project: deps.project, provider: deps.provider, model: deps.model, effort: READER_EFFORT, systemPrompt: READER_SYSTEM_PROMPT, userPrompt: readerUserPrompt(record, scope, deps.given), ...(deps.signal ? { signal: deps.signal } : {}) })
      const { text, ...spent } = answer
      usage = spent
      const read = parseReaderAnswer(text, record, scope, deps.given)
      note(spent, startedAt, read !== undefined)
      if (!read) { failure = new Error('The reader did not answer in the form it was asked for.'); continue }
      refuseIfRenumbered()
      // The Intent may have been edited while it was being read: what the reader saw is what gets recorded as seen.
      const change = changeSpec(SPECRAILS, env, id, (current, at) => applyReaderPass(leftToThem(current, read.guesses), read.findings, specHash, at, record, read.whole))
      return standingOf(env, change.record, { change, read: true, usage })
    } catch (error) {
      // What a failed call was billed before failing is still spent.
      const partial = error && typeof error === 'object' ? (error as { partial?: PureModelUsage }).partial : undefined
      if (partial && typeof partial === 'object' && typeof partial.provider === 'string') note(partial, startedAt, false)
      // Cut, or the Intent is not there to be read any more: asking a model again would change nothing.
      if (deps.signal?.aborted || error instanceof SpecRecordError) throw error
      failure = error
      // Nor would asking again right away while there is no way to it, its limit is used up or it asks for a session.
      const why = passes(error)
      if (why && why !== 'provider') break
    }
  }
  const said = failure instanceof Error ? failure.message : String(failure), why = passes(failure)
  throw new HarnessFailure(`The Intent could not be read: ${said}`, failure, why ? { of: deps.provider, why, said: inOneLine(said) } : undefined)
}
const passes = (error: unknown): PassingFailure | null => (error as Partial<PureModelError> | undefined)?.timedOut ? 'provider' : passingFailure({ error: error instanceof Error ? error.message : String(error) })
/** Why it was not read, as its reading keeps it: what was said, and what it needed when that passes. */
export function whyUnread(error: unknown): [detail: string, why?: ReadingFailure] {
  const why = error instanceof HarnessFailure ? error.needs?.why : undefined
  // It is not opened through Core.
  return [error instanceof Error ? error.message : String(error), why === 'engine' ? undefined : why]
}
