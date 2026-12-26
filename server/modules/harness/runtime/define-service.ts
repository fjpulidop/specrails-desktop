/**
 * An agent presents what it is defining with the person: one Intent, or several steps of a plan. All of it is stored and
 * shown at once; then it is read, and the answer says what its agent has to know of each and the one thing that is next.
 */
import { lacking, strandedChoices, unanswered, type DefineInput } from '../../specs/domain/intent-card'
import type { FolderGap } from '../../../build-base'
import type { SpecChain } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { fields, refuse, type Said, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { intentOfConversation, loadSpec, type SpecChange } from '../../specs/runtime/spec-records'
import { numbersOf, type AnsweredIntent, type AnsweredRest } from '../domain/intent-answer'
import { cardNamed, placesIn } from '../domain/intent-input'
import { noLongerMarked } from '../domain/intent-reader'
import { factsOf, newsOf, type IntentFacts } from '../domain/intent-news'
import { stopAutoCheck } from './auto-check-service'
import type { BuildEnv } from './build-service'
import { commitsSeen, hasCode, notAsBuilt, placeIn, startsOf, type LookedAtRepository } from './intent-host'
import { noteTold, toldOf } from './intent-news'
import { CALL_WAITS_MS, afterTheirHand, readPresented, type ReadingPorts } from './intent-reading'
import { missionOf, presentIntent, type PresentFacts, type Presented } from './intent-service'
import { intentKey } from './intent-shown'
import { forgetLapsed } from './kept-agreements'
import { answerInAllSteps } from './plan-questions'
import { isBeingPlanned, presentSteps, takePlanUp, type RefusedStep } from './plan-service'
import { leftBefore, restToWrite, takeLines } from './rest-service'

export interface WhatIsPresented {
  conversationId?: string
  /** The number of a card, which is taken up as the Intent of this mission. */
  spec?: unknown
  /** One step of a plan, or several at once, and the name of the plan. */
  step?: unknown; steps?: unknown; plan?: unknown
  intent: DefineInput
}
/** What only the app knows of whoever presents it, and of the project. */
export interface PresentedFrom {
  repositories: readonly LookedAtRepository[]
  /** Where a build starts from something else than what the folder has, and what of it whoever presents it has looked at. */
  gaps?: () => Promise<readonly FolderGap[]>
  /** The pictures the person sent while it was defined. */
  pictures?: SpecRecord['pictures']
  /** The call brings words of the person: the ones they wrote since this Intent was put in front of them, or nothing. */
  said?: (record: SpecRecord) => Said | null
  /** It is not the agent the person writes to about this Intent who calls: with no words of theirs, what it changes is on nobody's. */
  isOutside?: (record: SpecRecord) => boolean
}
export interface DefiningPorts extends ReadingPorts {
  /** It is stored, and has not been read yet. */
  onStored: (change: SpecChange, created: boolean) => void
  onPlan: (chain: SpecChain) => void
}
export interface PresentedByAgent {
  records: SpecRecord[]
  intents: AnsweredIntent[]
  refused: RefusedStep[]
  chain?: SpecChain
  /** What of a plan's rest its call left without a step. */
  rest?: AnsweredRest
}

const GOES_ON_HERE = 'It goes on in this mission from now on, and its card with it. A yes they gave before does not cover it: they look at it here.'
const NOT_THEIR_WORDS = 'Those words are not something they wrote since the Intent was put in front of them, or they only ask: the change is yours, and their yes is still theirs to give.'
const MORE_THAN_THEY_SAID = 'You changed more than they said: a yes they gave with those words does not cover it. They look at it and say yes, here or on the card.'

/** Of each Intent, the last words of the person that its agent follows, and how they had it when they wrote them. The latest ones: it is asked for within a turn. */
const fronts = new Map<string, NonNullable<PresentFacts['front']>>()
const FRONTS_KEPT = 50
function frontOf(env: BuildEnv, existing: SpecRecord, said: Said | null | undefined): PresentFacts['front'] {
  const key = intentKey(env, existing.id), kept = fronts.get(key)
  // What was changed after they had written it was not in front of them.
  if (!said || (kept && (kept.said.messageId ?? kept.said.at) === (said.messageId ?? said.at)) || (existing.passed !== undefined && Date.parse(said.at) < Date.parse(existing.updatedAt))) return kept
  fronts.delete(key)
  fronts.set(key, { said, record: existing })
  if (fronts.size > FRONTS_KEPT) fronts.delete(fronts.keys().next().value!)
  return fronts.get(key)
}

export async function presentByAgent(author: ChangeAuthor, env: BuildEnv, given: WhatIsPresented, from: PresentedFrom, ports: DefiningPorts): Promise<PresentedByAgent> {
  const until = Date.now() + CALL_WAITS_MS, { conversationId } = given, spec = cardNamed(given.spec)
  const list = given.steps === undefined ? [given.intent] : Array.isArray(given.steps) ? given.steps : [given.steps]
  // While the rest of a plan is being written, what comes with no number is more of it, and never goes over the Intent it comes after.
  const rest = conversationId ? restToWrite(env, conversationId, list, spec !== undefined && given.steps === undefined) : undefined
  const isPlan = given.step !== undefined || given.steps !== undefined || given.plan !== undefined || rest !== undefined || (spec === undefined && conversationId !== undefined && isBeingPlanned(env, conversationId))
  if (isPlan && !conversationId) refuse('missing-field', 'A plan belongs to a conversation: step and plan need conversationId.')
  if (from.said && !isPlan && spec === undefined && conversationId) refuseSeveral(env, conversationId)
  const sent: unknown[] = given.steps === undefined ? [{ ...given.intent, ...(given.step === undefined ? {} : { step: given.step }), ...(isPlan && spec !== undefined ? { spec } : {}) }] : list
  // What cannot be told of the folder never stops an Intent.
  const gaps = await from.gaps?.().catch(() => []) ?? [], place = placeIn(from.repositories, gaps)
  const looked = await Promise.all(sent.map(async each => {
    const places = placesIn(fields(each)?.found, place)
    return { commits: await commitsSeen(places, from.repositories, gaps), base: startsOf(places, from.repositories, gaps), notAsBuilt: notAsBuilt(places, from.repositories, gaps) }
  }))

  const before = new Map<number, { record: SpecRecord; told?: IntentFacts; said?: Said | null; isOutside: boolean }>()
  const knows = (existing: SpecRecord | undefined, index: number): PresentFacts => {
    const said = existing?.wordedAt && from.said ? from.said(existing) : undefined, front = existing && frontOf(env, existing, said), isOutside = !said && Boolean(existing && from.isOutside?.(existing))
    // What the agent of its mission was told says nothing of what another one knows.
    const told = existing && !isOutside && (conversationId === undefined || missionOf(env, existing) === conversationId) ? toldOf(env, existing.id) : undefined
    if (existing) before.set(existing.id, { record: existing, isOutside, ...(told ? { told } : {}), ...(said === undefined ? {} : { said }) })
    return { place, ...(from.pictures?.length ? { pictures: from.pictures } : {}), ...looked[index], ...(told ? { told } : {}), ...(isOutside ? { said: null } : said ? { said } : {}), ...(front ? { front } : {}) }
  }
  const { steps, refused, chain, chainChanged } = isPlan ? presentSteps(author, env, conversationId!, { entries: sent, isList: given.steps !== undefined || rest !== undefined, name: given.plan, ...(rest ? { own: rest.own } : {}) }, 'agent', knows) : { ...one(author, env, given, spec, knows), refused: [], chainChanged: false, chain: undefined }
  for (const { change, created } of steps) ports.onStored(change!, created)
  if (chain && chainChanged) ports.onPlan(chain)
  const lines = rest && takeLines(author, env, rest, steps)
  if (lines?.change) ports.onStored(lines.change, false)
  const added = new Set(steps.flatMap(({ record, created, step }) => created && step && step > 1 ? [record.id] : [])), untold = !rest && chain && added.size ? leftBefore(env, chain, added) : undefined
  for (const { record: { id }, cameFrom } of steps) {
    if (!cameFrom || !conversationId) continue
    const plan = takePlanUp(author, env, id, conversationId, cameFrom)
    for (const change of plan.changes) ports.onStored(change, false)
    if (plan.chain) ports.onPlan(plan.chain)
  }
  // What they answered with those words holds in every step that asks it.
  for (const { record } of steps) for (const change of answerInAllSteps(author, env, before.get(record.id)?.record, loadSpec(env, record.id).record)) {
    ports.onStored(change, false)
    if (!steps.some(step => step.record.id === change.record.id)) afterTheirHand(env, change.before, change.record, ports)
  }
  // An Auto Check of it stops where it is. Of a yes that held no more there is nothing to tell once they have gone on talking about it.
  await Promise.all([...before.keys()].map(id => stopAutoCheck(env, id, 'edited')))
  forgetLapsed(env, [...before].flatMap(([id, { said }]) => said ? [id] : []))

  const code = hasCode(from.repositories), stored = new Map(steps.map(({ record: { id } }) => [id, loadSpec(env, id).record]))
  const intents = await Promise.all(steps.map(async ({ record: { id }, created, left, waits, step, cameFrom }): Promise<AnsweredIntent> => {
    const record = stored.get(id)!
    const { next, marks, hasWritten, asked, detail } = await readPresented(env, id, ports, { ...(conversationId ? { conversationId } : {}), hasCode: code, waits, until })
    const known = before.get(id), after = loadSpec(env, id).record, missing = lacking(after, env.repositories?.())
    // The yes they may have given with their words covers what they had in front, with little more than what they asked for.
    const isCovered = !known?.isOutside && known?.said !== null && after.state === 'intent' && after.passed !== undefined && !unanswered(after).length
    const wentBeyond = Boolean(known && (known.said || known.record.passed !== undefined) && record.wordedAt !== known.record.wordedAt)
    // What they did before this call, and while it was being read.
    const meanwhile = [known?.told ? newsOf(known.told, known.record) : '', newsOf(factsOf(record), after)].filter(Boolean).join(' ')
    noteTold(env, after)
    return {
      id, ...(chain && step ? { step } : {}), created, ...(leavesMore(after, known?.record) ? { leavesMore: true as const } : {}), ...(after.sketch ? { drawn: true as const } : {}), next, marks, missing, hasWritten, asked, meanwhile, numbers: numbersOf(known?.record, record), ...(detail ? { detail } : {}), ...(isCovered ? { said: true as const } : {}),
      left: [...left, ...noLongerMarked(record, after), ...(known?.said === null ? [NOT_THEIR_WORDS] : []), ...(cameFrom ? [GOES_ON_HERE] : known?.said !== null && wentBeyond ? [MORE_THAN_THEY_SAID] : []), ...(after.state === 'intent' ? strandedChoices(after) : [])],
    }
  }))
  return { records: steps.map(({ record }) => loadSpec(env, record.id).record), intents, refused, ...(chain ? { chain } : {}), ...(rest && lines?.left.length ? { rest: { id: rest.own.id, left: lines.left } } : untold ? { rest: { ...untold, isUntold: true as const } } : {}) }
}
/** Something comes after it that they have not been told of. */
const leavesMore = ({ state, later }: SpecRecord, before: SpecRecord | undefined): boolean => state === 'intent' && Boolean(later?.some(line => !before?.later?.includes(line)))

function one(author: ChangeAuthor, env: BuildEnv, { conversationId, intent }: WhatIsPresented, spec: number | undefined, knows: (existing: SpecRecord | undefined, index: number) => PresentFacts): { steps: Array<Presented & { step?: number }> } {
  const existing = spec !== undefined ? loadSpec(env, spec).record : conversationId ? intentOfConversation(env, conversationId) : undefined
  return { steps: [presentIntent(author, env, { ...(conversationId ? { conversationId } : {}), ...(spec !== undefined ? { id: spec } : {}) }, intent, 'agent', knows(existing, 0))] }
}
/** What they said was about one of them, and only whoever heard it knows which. */
function refuseSeveral(env: BuildEnv, conversationId: string): void {
  const open = listSpecRecords(env.projectHome).filter(record => record.conversationId === conversationId && record.state === 'intent')
  if (open.length > 1) refuse('missing-field', `This mission has ${open.length} Intents: say in spec which one their words are about.`, open.map(record => `${record.id}: ${record.title}`))
}
