/**
 * Bringing back what a Spec said before.
 *
 * It is always a new change, through the operations that change a Spec, never a file put back: an Intent is written whole
 * again; a saved Spec changes only in its criteria, by amendments of the person; a card without a Spec is edited; and out of
 * any version there can be a new Intent, which is all a Spec that is over allows. How the work went (state, proofs, reviews,
 * rules, delivery) never comes back.
 *
 * `bringBackPreview` says what would come out, made by the same steps, and gives the mark of what it was made on: `bringBack`
 * does it only while that is still so.
 */
import { createHash } from 'crypto'
import { canonical, changedFields, criteriaSteps, definitionOf, differingFields, type ChangeAuthor, type CriterionStep, type DefinitionField, type SpecDefinition } from '../../specs/domain/spec-history'
import { validateSpecIntent } from '../../specs/domain/intent'
import { defineIntent, turnDecision, type DefineInput } from '../../specs/domain/intent-card'
import { validateNonGoals } from '../../specs/domain/non-goals'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { MOST_CRITERIA, SpecRecordError, activeCriteria, amend, intentFromLegacy, newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import type { HistoryLine, SpecHistory } from '../../specs/runtime/spec-history'
import { SpecNotFoundError, changeSpec, createIntentCard, loadSpec, type SpecRecordsEnv } from '../../specs/runtime/spec-records'
import { normalizeSpecTitle, specDescriptionError } from '../../specs/runtime/spec-title'
import { isValidPriority, mutateStore, readStore, validatePriorityForStatus, type Ticket } from '../../specs/runtime/ticket-store'
import { stopAutoCheck } from './auto-check-service'
import { briefAgain } from './build-turns'

/** `card`: there is no Spec yet, only its card. `new`: another Intent, and this Spec stays as it is. */
export type BringBackWay = 'card' | 'intent' | 'amendments' | 'new'
export interface BringBackPreview {
  way: BringBackWay
  line: HistoryLine
  /** What it said then. */
  version: SpecDefinition
  /** What the Spec says now, and what it (or the new Intent) would say. */
  now: SpecDefinition
  after: SpecDefinition
  /** In what that version and now are not the same. */
  differs: DefinitionField[]
  /** What changes, and what of that version does not come back. */
  changes: DefinitionField[]
  stays: DefinitionField[]
  /** What it was made on, that version too: the computer that tells it may say something else later. `bringBack` asks for it. */
  expect: string
  /** Why it cannot be done now. */
  refused?: { code: SpecRecordError['code']; detail: string }
}
export interface BroughtBack { way: BringBackWay; ticket: Ticket; record?: SpecRecord; revision: number; changes: DefinitionField[] }

const isOver = ({ state }: SpecRecord): boolean => state === 'closed' || state === 'discarded'
/** What a card without a Spec said: its text is not the one of a Spec. */
const isOfCard = (said: SpecDefinition): boolean => said.description !== undefined || (said.intent !== undefined && said.problem === undefined && said.outcome === undefined && !said.criteria?.length)

interface Step { way: BringBackWay; now: { definition: SpecDefinition; createdAt: string }; line: HistoryLine; version: SpecDefinition; expect: string; onCard: (ticket: Ticket) => void; onRecord: (record: SpecRecord, at: string) => SpecRecord; refused?: SpecRecordError }

const backTo = (line: HistoryLine): string => `Back to the version of ${line.at.slice(0, 16).replace('T', ' ')} UTC.`
/** The decisions it had then: one that is still there, whichever of its two ways it goes now, is that one, and what was decided since is not there any more. */
function decidedThen(record: SpecRecord, decisions: NonNullable<SpecDefinition['decisions']>, at: string): SpecRecord {
  let next = record
  for (const { text } of decisions) {
    const here = next.decisions.filter(item => item.defining)
    if (here.some(item => item.text === text)) continue
    const turned = here.find(item => item.turned?.text === text), other = here.find(item => !item.turned && item.otherwise?.text === text)
    if (turned) next = turnDecision(next, turned.id, { back: true }, at)
    else if (other) next = turnDecision(next, other.id, { turn: true }, at)
  }
  return { ...next, decisions: next.decisions.filter(item => !item.defining || decisions.some(({ text }) => text === item.text)) }
}
/** The whole Intent of a version. `known`: the criteria that are still there keep their ids. */
function intentOf(env: SpecRecordsEnv, version: SpecDefinition, known: SpecRecord | undefined, at: string, why: string): DefineInput {
  const said = isOfCard(version) ? definitionOf({}, intentFromLegacy(0, at, { ...version, repositoryIds: version.repositories })) : version
  const ids = new Set(isOfCard(version) ? [] : known?.criteria.map(({ id }) => id)), here = env.repositories?.()
  return {
    title: said.title, problem: said.problem ?? '', outcome: said.outcome ?? '', constraints: said.constraints ?? [], outOfScope: said.outOfScope ?? [], openQuestions: said.openQuestions ?? [],
    criteria: (said.criteria ?? []).map(({ id, text, kind, shown }) => ({ ...(ids.has(id) ? { id } : {}), text, kind, shown: shown ?? null })),
    decisions: (said.decisions ?? []).map(({ text, reason }) => ({ text, reason: reason ?? why })), seeing: said.seeing ?? '', completes: said.completes ?? '', later: said.later ?? [], careful: said.careful ?? [],
    // One that the project does not have any more cannot be named again.
    repositoryIds: (said.repositories ?? []).filter(id => !here || here.some(repository => repository.id === id)),
  }
}
/** What only the card has, as that version had it: only what the board would take from the person. */
function cardFields(version: SpecDefinition): (ticket: Ticket) => void {
  return ticket => {
    const priority = version.priority ?? null
    if ((priority === null || isValidPriority(priority)) && !validatePriorityForStatus(ticket.status, priority)) ticket.priority = priority
    ticket.labels = [...version.labels ?? []]
    ticket.assignee = version.assignee ?? null
    const nonGoals = validateNonGoals(version.nonGoals ?? null), intent = validateSpecIntent(version.intent ?? null)
    if (nonGoals.ok) { if (nonGoals.nonGoals.length) ticket.nonGoals = nonGoals.nonGoals; else delete ticket.nonGoals }
    if (intent.ok) { if (intent.intent) ticket.intent = intent.intent; else delete ticket.intent }
  }
}

function stepOf(env: SpecRecordsEnv, history: SpecHistory, id: number, change: string, asNew: boolean): Step {
  const now = history.now(id), found = history.version(id, change)
  if (!now) throw new SpecNotFoundError(id)
  if (!found) throw new SpecRecordError('unknown-version', 'What the Spec said then is not kept here.')
  const { line, content: version } = found, { record, persisted } = loadSpec(env, id)
  const way = asNew || isOver(record) ? 'new' : record.state !== 'intent' ? 'amendments' : persisted || !isOfCard(version) ? 'intent' : 'card'
  const step: Step = { way, now, line, version, onCard: () => {}, onRecord: record => record, expect: createHash('sha256').update(canonical([way, now.createdAt, record.state, now.definition, version])).digest('hex') }
  if (way === 'card') step.onCard = ticket => {
    const title = normalizeSpecTitle(version.title), tooLong = specDescriptionError(version.description), here = env.repositories?.()
    if (tooLong) throw new SpecRecordError('too-long', tooLong)
    if (title.ok) ticket.title = title.title
    ticket.description = version.description ?? ''
    const repositories = (version.repositories ?? []).filter(id => !here || here.some(repository => repository.id === id))
    if (repositories.length) ticket.repositoryIds = repositories; else delete ticket.repositoryIds
    cardFields(version)(ticket)
  }
  else if (way === 'amendments') {
    if (record.state === 'building') step.refused = new SpecRecordError('being-built', 'It is being built: who builds it was told what it asks for when it began, and would not hear of this. Stop the build first.')
    else if (!version.criteria?.length) step.refused = new SpecRecordError('nothing-to-bring-back', 'It had no criteria then, and only the criteria of a saved Spec can go back. Make a new Intent out of that version.')
    else step.onRecord = (current, at) => criteriaSteps(activeCriteria(current), version.criteria!, MOST_CRITERIA)
      .reduce((now: SpecRecord, one: CriterionStep) => amend(now, { ...one, reason: backTo(line), by: 'person' }, current.mode ?? 'live', at).record, current)
  } else {
    step.onRecord = (current, at) => {
      const then = decidedThen(current, version.decisions ?? [], at)
      return defineIntent(then, intentOf(env, version, way === 'intent' ? then : undefined, at, backTo(line)), 'person', at)
    }
    step.onCard = ticket => { cardFields(version)(ticket); delete ticket.repositoryIds }
  }
  return step
}

/** What comes out of it, without writing anything. */
function outcomeOf(env: SpecRecordsEnv, id: number, step: Step): SpecDefinition {
  const at = new Date().toISOString(), ticket = readStore(env.ticketStorePath).tickets[String(id)]!, { record } = loadSpec(env, id)
  if (step.way === 'new') { const made = { ...ticket, title: '', status: 'draft' as const }; step.onCard(made); return definitionOf(made, step.onRecord(newIntent(0, at), at)) }
  step.onCard(ticket)
  return definitionOf(ticket, step.way === 'card' ? undefined : step.onRecord(record, at))
}

/** `asNew`: a new Intent out of it, whatever state the Spec is in. */
export function bringBackPreview(env: SpecRecordsEnv, history: SpecHistory, id: number, change: string, asNew = false): BringBackPreview {
  const step = stepOf(env, history, id, change, asNew), { way, line, version, now, expect } = step
  let after = now.definition, refused = step.refused
  if (!refused) try {
    after = outcomeOf(env, id, step)
    if (way !== 'new' && !differingFields(now.definition, after).length) refused = new SpecRecordError('nothing-to-bring-back', 'The Spec already says that.')
  } catch (error) { if (!(error instanceof SpecRecordError)) throw error; refused = error }
  return {
    way, line, version, now: now.definition, after, expect, differs: differingFields(version, now.definition), changes: way === 'new' ? changedFields(null, after) : differingFields(now.definition, after), stays: differingFields(version, after),
    ...(refused ? { refused: { code: refused.code, detail: refused.message } } : {}),
  }
}

/** The person has that version back. Refused when the Spec is not the one of the preview (`expect`), and, whoever asks, when it is not the person. */
export function bringBack(by: ChangeAuthor, env: SpecRecordsEnv, history: SpecHistory, id: number, change: string, expect: string, asNew = false): BroughtBack {
  if (by.actor !== 'person' || by.via === 'order') throw new SpecRecordError('person-only', 'Only the person brings back what a Spec said.')
  refuseElsewhere(env.ownership, { spec: id })
  const preview = bringBackPreview(env, history, id, change, asNew), step = stepOf(env, history, id, change, asNew), { way, changes } = preview
  if (preview.expect !== expect) throw new SpecRecordError('changed-since', 'The Spec changed after you looked. Look at it again before you bring anything back.')
  if (preview.refused) throw new SpecRecordError(preview.refused.code, preview.refused.detail)
  const author: ChangeAuthor = { ...by, op: 'brought_back', ref: change }
  if (way === 'card') {
    const store = mutateStore(author, env.ticketStorePath, current => { const ticket = current.tickets[String(id)]!; step.onCard(ticket); ticket.updated_at = new Date().toISOString() })
    return { way, ticket: store.tickets[String(id)]!, revision: store.revision, changes }
  }
  // The person's hand goes first, as in any other edit.
  if (way === 'intent') void stopAutoCheck(env, id, 'edited')
  const target = way === 'new' ? createIntentCard(by, env, preview.after.title ? { title: preview.after.title } : {}).record.id : id
  const changed = changeSpec(author, env, target, step.onRecord, step.onCard)
  // Who built it is told what it asks for when it goes on.
  if (way === 'amendments' && changed.record.conversationId) briefAgain(env, id)
  return { way, ticket: changed.ticket, record: changed.record, revision: changed.revision, changes }
}
