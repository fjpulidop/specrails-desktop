/**
 * A plan: work that is too big for one Spec, defined in one conversation as several
 * Intents that are built in order. Each step is an Intent like any other (the person
 * accepts its criteria, a fresh reader reads it, the person saves it); what holds them
 * together is a chain the conversation owns, not launched until the person launches it.
 *
 * Step 1 is the conversation's own Intent, so a conversation that never splits anything
 * works exactly as before.
 */
import { SpecChainError, type SpecChain } from '../../specs/domain/spec-chain'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import type { IntentInput, SpecActor, SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { intentOfConversation } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { createChain, updateChain } from './chain-service'
import { presentIntent, type IntentStanding } from './intent-service'
import type { ChangeAuthor } from '../../specs/domain/spec-history'

/** The plan a conversation is still putting together: its newest chain that was not launched. */
export function draftPlanOf(env: BuildEnv, conversationId: string): SpecChain | undefined {
  return listSpecChains(env.projectHome).filter(chain => chain.conversationId === conversationId && chain.state === 'draft').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}

/** What the conversation defined on its own before any plan: its Intent, or the Spec it saved and nobody started. */
function ownSpec(env: BuildEnv, conversationId: string): SpecRecord | undefined {
  return intentOfConversation(env, conversationId)
    ?? listSpecRecords(env.projectHome).filter(record => record.conversationId === conversationId && record.state === 'saved').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
}

type PlanStanding = IntentStanding & { created: boolean; /** The plan the step belongs to, when there is one. */ chain?: SpecChain; /** The plan itself was created or changed by this call. */ chainChanged: boolean }

/**
 * Presents or corrects step `step` (from 1) of the plan of a conversation. A step past the
 * last one adds to the plan; the first step past 1 is what makes a plan out of the
 * conversation's own Intent. `name` names the plan, or renames it.
 */
export function presentPlanStep(author: ChangeAuthor, env: BuildEnv, conversationId: string, step: unknown, input: IntentInput, by: SpecActor, name?: unknown): PlanStanding {
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1) throw new SpecChainError('missing-field', 'step is the place of this Intent in the plan: 1, 2, 3…')
  const draft = draftPlanOf(env, conversationId)
  if (!draft) {
    if (step === 1) {
      const presented = presentIntent(author, env, { conversationId }, input, by)
      if (name === undefined) return { ...presented, chainChanged: false }
      return { ...presented, chain: createChain(env, { name, specs: [presented.record.id], conversationId }), chainChanged: true }
    }
    const first = ownSpec(env, conversationId)
    if (!first || step > 2) throw new SpecChainError('missing-field', first ? 'This plan has 1 step so far: present step 2 before any later one.' : 'Present step 1 first: this conversation has no Intent yet.')
    // Refused before it has a card: the plan could not take it.
    refuseElsewhere(env.ownership, { spec: first.id })
    const presented = presentIntent(author, env, {}, input, by)
    return { ...presented, chain: createChain(env, { name: name ?? (first.title || 'Plan'), specs: [first.id, presented.record.id], conversationId }), chainChanged: true }
  }
  if (step > draft.specs.length + 1) throw new SpecChainError('missing-field', `This plan has ${draft.specs.length} ${draft.specs.length === 1 ? 'step' : 'steps'} so far: present step ${draft.specs.length + 1} before any later one.`)
  const existing = draft.specs[step - 1]
  if (existing === undefined || name !== undefined) refuseElsewhere(env.ownership, { chain: draft.id })
  const presented = existing !== undefined ? presentIntent(author, env, { id: existing }, input, by) : presentIntent(author, env, {}, input, by)
  const specs = existing !== undefined ? undefined : [...draft.specs, presented.record.id]
  if (specs === undefined && name === undefined) return { ...presented, chain: draft, chainChanged: false }
  return { ...presented, chain: updateChain(env, draft.id, { ...(specs ? { specs } : {}), ...(name !== undefined ? { name } : {}) }), chainChanged: true }
}
