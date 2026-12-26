/** What the person can be talking about when they agree in a mission, or take back what they agreed to there. */
import { chainOfSpec, type SpecChain } from '../../specs/domain/spec-chain'
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { readStore } from '../../specs/runtime/ticket-store'
import type { BuildEnv } from './build-service'
import { keptAgreement } from './kept-agreements'

export type Agreeable = Buildable & { title: string }

/**
 * `yes`: every Intent and plan of it that is still to be agreed to; when there is none, what was saved last and nobody
 * builds. `undo`: what they agreed to last there, whether or not it can still be taken back.
 */
export function agreementsOf(env: BuildEnv, conversationId: string): { yes: Agreeable[]; undo?: Agreeable } {
  const tickets = readStore(env.ticketStorePath).tickets, chains = listSpecChains(env.projectHome), all = listSpecRecords(env.projectHome).filter(({ id }) => tickets[String(id)])
  const isOwn = (record: SpecRecord): boolean => record.conversationId === conversationId || tickets[String(record.id)]?.origin_conversation_id === conversationId
  const plans = chains.filter(chain => chain.conversationId === conversationId).map(chain => ({ chain, steps: chain.specs.flatMap(id => all.find(record => record.id === id) ?? []) }))
  const single = all.filter(record => isOwn(record) && !chainOfSpec(chains, record.id))
  const ofSpec = ({ id, title }: SpecRecord): Agreeable => ({ spec: id, title }), ofPlan = ({ id, name }: SpecChain): Agreeable => ({ chain: id, title: name })
  const agreedAt = ({ agreed, savedAt }: SpecRecord): string => agreed?.at ?? savedAt ?? ''
  const last = <T extends { at: string }>(items: T[]): T | undefined => [...items].sort((a, b) => b.at.localeCompare(a.at))[0]

  const open = [...single.filter(({ state }) => state === 'intent').map(ofSpec), ...plans.filter(({ steps }) => steps.some(({ state }) => state === 'intent')).map(({ chain }) => ofPlan(chain))]
  const saved = last([
    ...single.filter(({ state }) => state === 'saved').map(record => ({ at: agreedAt(record), item: ofSpec(record) })),
    ...plans.filter(({ chain, steps }) => chain.state === 'draft' && steps.some(({ state }) => state === 'saved')).map(({ chain, steps }) => ({ at: last(steps.map(record => ({ at: agreedAt(record) })))!.at, item: ofPlan(chain) })),
  ])?.item

  const waits = [...single.map(ofSpec), ...plans.map(({ chain }) => ofPlan(chain))].find(item => keptAgreement(env, item))
  const given = [...new Set([...single, ...plans.flatMap(({ steps }) => steps)])].filter(({ state }) => state === 'saved' || state === 'building')
  const newest = last(given.map(record => ({ at: agreedAt(record), record })))
  // The steps that one yes covered were agreed to at the same instant.
  const plan = newest && plans.find(({ steps }) => steps.some(record => record !== newest.record && agreedAt(record) === newest.at) && steps.includes(newest.record))
  const undo = waits ?? (plan ? ofPlan(plan.chain) : newest && ofSpec(newest.record))
  return { yes: open.length ? open : saved ? [saved] : [], ...(undo ? { undo } : {}) }
}
