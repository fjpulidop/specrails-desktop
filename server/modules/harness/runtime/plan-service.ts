/**
 * A plan: work that is too big for one Spec, defined in one conversation as several
 * Intents that are built in order. Each step is an Intent like any other; what holds them
 * together is a chain the conversation owns, not launched until the person agrees to it.
 *
 * Step 1 is the conversation's own Intent, so a conversation that never splits anything
 * works exactly as before.
 */
import { goesOnIn, type DefineInput } from '../../specs/domain/intent-card'
import { SpecChainError, type SpecChain } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { SpecRecordError, fields, refuse, type SpecActor, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, intentOfConversation, loadSpec, onBoard, saveChain, type SpecChange } from '../../specs/runtime/spec-records'
import { cardNamed } from '../domain/intent-input'
import type { BuildEnv } from './build-service'
import { chainOf, chainRecords, createChain, hasSteps, updateChain } from './chain-service'
import { presentIntent, type PresentFacts, type Presented } from './intent-service'

/** The plan a conversation is still putting together: its newest chain that was not launched, unless they deleted every card of it. */
export function draftPlanOf(env: BuildEnv, conversationId: string): SpecChain | undefined {
  return listSpecChains(env.projectHome).filter(chain => chain.conversationId === conversationId && chain.state === 'draft').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).find(chain => hasSteps(env, chain))
}
/** Its steps, in order. One whose card they deleted is none: the ones after it move up. */
const stepsOf = (env: BuildEnv, plan: SpecChain | undefined): SpecRecord[] => plan ? chainRecords(env, plan).map(({ record }) => record) : []

/** Whether what a conversation defines has several steps, and some still has to be agreed to. */
export function isBeingPlanned(env: BuildEnv, conversationId: string): boolean {
  const steps = stepsOf(env, draftPlanOf(env, conversationId))
  return steps.length > 1 && steps.some(({ state }) => state === 'intent')
}

/** What the conversation defined on its own before any plan: its Intent, or the Spec it saved and nobody started. */
function ownSpec(env: BuildEnv, conversationId: string): SpecRecord | undefined {
  return intentOfConversation(env, conversationId)
    ?? listSpecRecords(env.projectHome).filter(record => record.conversationId === conversationId && record.state === 'saved').filter(onBoard(env)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
}

export interface PlanStanding extends Presented {
  /** The plan the step belongs to, when there is one. */
  chain?: SpecChain
  /** The plan itself was created or changed by this call. */
  chainChanged: boolean
}
/** What the host knows of an Intent that is presented, and of the one that was there. */
export type FactsOf = (existing: SpecRecord | undefined) => PresentFacts

/**
 * Presents or corrects step `step` (from 1) of the plan of a conversation. A step past the
 * last one adds to the plan; the first step past 1 is what makes a plan out of the
 * conversation's own Intent. `name` names the plan, or renames it.
 */
export function presentPlanStep(author: ChangeAuthor, env: BuildEnv, conversationId: string, step: unknown, input: DefineInput, by: SpecActor, name?: unknown, factsOf: FactsOf = () => ({})): PlanStanding {
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1) throw new SpecChainError('missing-field', 'step is the place of this Intent in the plan: 1, 2, 3…')
  const draft = draftPlanOf(env, conversationId)
  if (!draft) {
    if (step === 1) {
      const presented = presentIntent(author, env, { conversationId }, input, by, factsOf(intentOfConversation(env, conversationId)))
      if (name === undefined) return { ...presented, chainChanged: false }
      return { ...presented, chain: createChain(env, { name, specs: [presented.record.id], conversationId }), chainChanged: true }
    }
    const first = ownSpec(env, conversationId)
    if (!first || step > 2) throw new SpecChainError('missing-field', first ? 'This plan has 1 step so far: present step 2 before any later one.' : 'Present step 1 first: this conversation has no Intent yet.')
    // Refused before it has a card: the plan could not take it.
    refuseElsewhere(env.ownership, { spec: first.id })
    const presented = presentIntent(author, env, {}, input, by, { ...factsOf(undefined), beside: [first.id] })
    return { ...presented, chain: createChain(env, { name: name ?? (first.title || 'Plan'), specs: [first.id, presented.record.id], conversationId }), chainChanged: true }
  }
  const order = stepsOf(env, draft).map(({ id }) => id)
  if (step > order.length + 1) throw new SpecChainError('missing-field', `This plan has ${order.length} ${order.length === 1 ? 'step' : 'steps'} so far: present step ${order.length + 1} before any later one.`)
  const existing = order[step - 1]
  if (existing === undefined || name !== undefined) refuseElsewhere(env.ownership, { chain: draft.id })
  const presented = existing !== undefined ? presentIntent(author, env, { id: existing }, input, by, factsOf(loadSpec(env, existing).record)) : presentIntent(author, env, {}, input, by, { ...factsOf(undefined), beside: order })
  const specs = existing !== undefined ? undefined : [...order, presented.record.id]
  if (specs === undefined && name === undefined) return { ...presented, chain: draft, chainChanged: false }
  return { ...presented, chain: updateChain(env, draft.id, { ...(specs ? { specs } : {}), ...(name !== undefined ? { name } : {}) }), chainChanged: true }
}

/** A step of the plan of a mission goes on in another one (`from`: the one it was in), and the rest of the plan with it. */
export function takePlanUp(author: ChangeAuthor, env: BuildEnv, step: number, conversationId: string, from: string): { chain?: SpecChain; changes: SpecChange[] } {
  const chain = chainOf(env, step)
  if (chain?.conversationId !== from || chain.state !== 'draft') return { changes: [] }
  refuseElsewhere(env.ownership, { chain: chain.id })
  const others = chainRecords(env, chain).filter(({ record }) => record.id !== step && record.state === 'intent')
  const changes = others.map(({ record }) => changeSpec(author, env, record.id, (current, at) => goesOnIn(current, conversationId, from, at), ticket => { ticket.origin_conversation_id = conversationId }))
  return { chain: saveChain(env, { ...chain, conversationId, updatedAt: env.now?.() ?? new Date().toISOString() }), changes }
}

export interface PresentedSteps {
  /** Each step that is stored, with its place. */
  steps: Array<Presented & { step: number }>
  /** What could not be taken, and why. The others are stored all the same. One that says no place has none. */
  refused: Array<{ step?: number; reason: string }>
  chain?: SpecChain
  chainChanged: boolean
}
/** `isList`: they came as a list of steps, where one with another title is a new step. `name`: names the plan, or renames it. */
export interface SentSteps { entries: readonly unknown[]; isList?: boolean; name?: unknown }
/** The place of a step that is named by the number of its card (`spec`), beside the place it says, if it says one. */
function placeOf(env: BuildEnv, plan: SpecChain | undefined, spec: unknown, step: unknown): unknown {
  const id = cardNamed(spec)
  if (id === undefined) return step
  const at = stepsOf(env, plan).findIndex(record => record.id === id) + 1
  if (!at || (step !== undefined && String(step).trim() !== String(at))) refuse('missing-field', at ? `Spec ${id} is step ${at} of this plan, not ${String(step)}: say one of them.` : `Spec ${id} is not a step of this plan.`)
  return at
}
/**
 * Several steps of the plan of a conversation in one call, each stored on its own: one that is wrong does not stop the
 * others, and a new one keeps its place with its title, so that the ones after it have theirs. One that does not say its
 * place is the step with that title, or a new one of a list; a correction that fits none is refused, and never written
 * over the first.
 */
export function presentSteps(author: ChangeAuthor, env: BuildEnv, conversationId: string, { entries, isList = true, name }: SentSteps, by: SpecActor, factsOf: (existing: SpecRecord | undefined, index: number) => PresentFacts): PresentedSteps {
  const steps: PresentedSteps['steps'] = [], refused: PresentedSteps['refused'] = []
  let chainChanged = false
  for (const [index, entry] of entries.entries()) {
    const { step: place, spec, ...input } = fields(entry) ?? {}
    const draft = draftPlanOf(env, conversationId)
    let said: unknown
    try { said = placeOf(env, draft, spec, place) } catch (error) { refused.push({ reason: (error as Error).message }); continue }
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    const titles = stepsOf(env, draft).map(record => record.title), many = draft ? titles.length : steps.length ? 1 : 0, named = title ? titles.indexOf(title) : -1
    if (said === undefined && named < 0 && many > 1 && !(isList && title && input.keep !== true)) {
      refused.push({ reason: `This plan has ${many} steps: say in step which one (${titles.map((each, place) => `${place + 1} "${each}"`).join(', ')}).` })
      continue
    }
    const step = said === undefined ? (named < 0 ? many : named) + 1 : typeof said === 'string' && /^\d+$/.test(said.trim()) ? Number(said) : said
    const present = (what: DefineInput): Presented => {
      const presented = presentPlanStep(author, env, conversationId, step, what, by, name === draft?.name ? undefined : name, existing => factsOf(existing, index))
      chainChanged ||= presented.chainChanged
      return presented
    }
    try { steps.push({ ...present(input), step: step as number }) } catch (error) {
      if (!(error instanceof SpecRecordError || error instanceof SpecChainError)) throw error
      const reason = [error.message, ...(error.details ?? [])].join(' ')
      try {
        if (!title || step !== many + 1) throw error
        const kept = present({ title })
        steps.push({ ...kept, step, left: [`Only its title was taken: ${reason} Send it again with its step, ${step}.`], waits: true })
      } catch { refused.push({ step: typeof step === 'number' ? step : many + 1, reason }) }
    }
  }
  const chain = draftPlanOf(env, conversationId)
  return { steps, refused, ...(chain ? { chain } : {}), chainChanged }
}
