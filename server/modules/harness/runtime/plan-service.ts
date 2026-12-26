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
import { chainOf, chainOfConversation, chainRecords, createChain, hasSteps, updateChain } from './chain-service'
import { presentIntent, type PresentFacts, type Presented } from './intent-service'

/** The plan a conversation is still putting together: its newest chain that was not launched, unless they deleted every card of it. */
export function draftPlanOf(env: BuildEnv, conversationId: string): SpecChain | undefined {
  return listSpecChains(env.projectHome).filter(chain => chain.conversationId === conversationId && chain.state === 'draft').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).find(chain => hasSteps(env, chain))
}
/**
 * The plan that more steps go to: the one being put together or, while its first Specs are built already, the one that has
 * Intents left. Not that one once they are at something else in the conversation. `own`: the plan that this one is in.
 */
export function planOf(env: BuildEnv, conversationId: string, own?: SpecRecord): SpecChain | undefined {
  if (own) { const plan = chainOf(env, own.id); return plan?.conversationId === conversationId && plan.state !== 'done' ? plan : undefined }
  const draft = draftPlanOf(env, conversationId), latest = draft || intentOfConversation(env, conversationId) ? undefined : chainOfConversation(env, conversationId)
  return draft ?? (latest && latest.state !== 'done' && stepsOf(env, latest).some(({ state }) => state === 'intent') ? latest : undefined)
}
/** Its steps, in order. One whose card they deleted is none: the ones after it move up. */
export const stepsOf = (env: BuildEnv, plan: SpecChain | undefined): SpecRecord[] => plan ? chainRecords(env, plan).map(({ record }) => record) : []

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
 * conversation's own Intent. `name` names the plan, or renames it. `own`: the one that the
 * plan goes on from, when it is known: by then it may be saved, or being built.
 */
export function presentPlanStep(author: ChangeAuthor, env: BuildEnv, conversationId: string, step: unknown, input: DefineInput, by: SpecActor, name?: unknown, factsOf: FactsOf = () => ({}), own?: SpecRecord): PlanStanding {
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1) throw new SpecChainError('missing-field', 'step is the place of this Intent in the plan: 1, 2, 3…')
  // The first step of a plan that is under way is done with: what is presented as step 1 then begins another one.
  const plan = step === 1 && !own ? draftPlanOf(env, conversationId) : planOf(env, conversationId, own)
  if (!plan) {
    if (step === 1) {
      const presented = presentIntent(author, env, { conversationId }, input, by, factsOf(intentOfConversation(env, conversationId)))
      if (name === undefined) return { ...presented, chainChanged: false }
      return { ...presented, chain: createChain(env, { name, specs: [presented.record.id], conversationId }), chainChanged: true }
    }
    const first = own ?? ownSpec(env, conversationId)
    if (!first || step > 2) throw new SpecChainError('missing-field', first ? 'This plan has 1 step so far: present step 2 before any later one.' : 'Present step 1 first: this conversation has no Intent yet.')
    // Refused before it has a card: the plan could not take it.
    refuseElsewhere(env.ownership, { spec: first.id })
    if (chainOf(env, first.id)) throw new SpecChainError('in-another-chain', `Spec #${first.id} is in a plan that is over, or of another mission: nothing can be added after it there.`)
    const presented = presentIntent(author, env, {}, input, by, { ...factsOf(undefined), beside: [first.id] })
    return { ...presented, chain: createChain(env, { name: name ?? (first.title || 'Plan'), specs: [first.id, presented.record.id], conversationId }), chainChanged: true }
  }
  const order = stepsOf(env, plan).map(({ id }) => id)
  if (step > order.length + 1) throw new SpecChainError('missing-field', `This plan has ${order.length} ${order.length === 1 ? 'step' : 'steps'} so far: present step ${order.length + 1} before any later one.`)
  const existing = order[step - 1]
  if (existing === undefined || name !== undefined) refuseElsewhere(env.ownership, { chain: plan.id })
  const presented = existing !== undefined ? presentIntent(author, env, { id: existing }, input, by, factsOf(loadSpec(env, existing).record)) : presentIntent(author, env, {}, input, by, { ...factsOf(undefined), beside: order })
  const specs = existing !== undefined ? undefined : [...order, presented.record.id]
  if (specs === undefined && name === undefined) return { ...presented, chain: plan, chainChanged: false }
  return { ...presented, chain: updateChain(env, plan.id, { ...(specs ? { specs } : {}), ...(name !== undefined ? { name } : {}) }), chainChanged: true }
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

export interface RefusedStep { step?: number; reason: string; stays?: true }
export interface PresentedSteps {
  /** Each step that is stored, with its place and the lines of what comes after the first one that it is of, as they were sent. */
  steps: Array<Presented & { step: number; takes?: unknown }>
  /** What could not be taken, and why. The others are stored all the same. One that says no place has none. `stays`: there is nothing to send again. */
  refused: RefusedStep[]
  chain?: SpecChain
  chainChanged: boolean
}
/**
 * `isList`: they came as a list of steps, where one with another title is a new step. `name`: names the plan, or renames it.
 * `own`: they are what comes after this one, which stays as it is, whatever is sent of it.
 */
export interface SentSteps { entries: readonly unknown[]; isList?: boolean; name?: unknown; own?: SpecRecord }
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
export function presentSteps(author: ChangeAuthor, env: BuildEnv, conversationId: string, { entries, isList = true, name, own }: SentSteps, by: SpecActor, factsOf: (existing: SpecRecord | undefined, index: number) => PresentFacts): PresentedSteps {
  const steps: PresentedSteps['steps'] = [], refused: PresentedSteps['refused'] = []
  let chainChanged = false
  for (const [index, entry] of entries.entries()) {
    const { step: place, spec, takes, ...input } = fields(entry) ?? {}
    // One that says nothing of its place is of what is being put together now.
    const plan = own || spec !== undefined || Number(place) > 1 ? planOf(env, conversationId, own) : draftPlanOf(env, conversationId)
    let said: unknown
    try { said = placeOf(env, plan, spec, place) } catch (error) { refused.push({ reason: (error as Error).message }); continue }
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    const there = plan ? stepsOf(env, plan) : own ? [own] : [], titles = there.map(record => record.title), many = there.length || (steps.length ? 1 : 0), named = title ? titles.indexOf(title) : -1
    if (said === undefined && named < 0 && many > 1 && !(isList && title && input.keep !== true)) {
      refused.push({ reason: `This plan has ${many} steps: say in step which one (${titles.map((each, place) => `${place + 1} "${each}"`).join(', ')}).` })
      continue
    }
    const step = said === undefined ? (named < 0 ? many : named) + 1 : typeof said === 'string' && /^\d+$/.test(said.trim()) ? Number(said) : said
    if (own && there[Number(step) - 1]?.id === own.id) { refused.push({ step: Number(step), reason: `Spec ${own.id} stays as it is, with all they did on it. A change they ask for in it goes alone, with spec: ${own.id} and keep: true.`, stays: true }); continue }
    const present = (what: DefineInput): Presented => {
      const presented = presentPlanStep(author, env, conversationId, step, what, by, name === plan?.name ? undefined : name, existing => factsOf(existing, index), own)
      chainChanged ||= presented.chainChanged
      return presented
    }
    const of = takes === undefined ? {} : { takes }
    try { steps.push({ ...present(input), step: step as number, ...of }) } catch (error) {
      if (!(error instanceof SpecRecordError || error instanceof SpecChainError)) throw error
      const reason = [error.message, ...(error.details ?? [])].join(' ')
      try {
        if (!title || step !== many + 1) throw error
        const kept = present({ title })
        steps.push({ ...kept, step, ...of, left: [`Only its title was taken: ${reason} Send it again with its step, ${step}.`], waits: true })
      } catch { refused.push({ step: typeof step === 'number' ? step : many + 1, reason }) }
    }
  }
  const chain = own || steps.some(({ step }) => step > 1) ? planOf(env, conversationId, own) : draftPlanOf(env, conversationId)
  return { steps, refused, ...(chain ? { chain } : {}), chainChanged }
}
