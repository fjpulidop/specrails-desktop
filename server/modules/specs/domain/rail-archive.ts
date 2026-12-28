/**
 * A rail that is over, as it is listed: a chain, or one Spec that was built with nobody present. Pure.
 */
import { chainOver, type SpecChain } from './spec-chain'
import type { SpecRecord } from './spec-record'

interface ArchivedSpec { id: number; title: string; state: SpecRecord['state']; conversationId?: string }
/** `kind` says what it is: a chain, by its `chain` id, or one Spec by itself. Both name their Specs in `members`. */
export interface ArchivedRail {
  kind: 'chain' | 'spec'
  /** `K1`, or the number of the Spec. */
  id: string
  name: string
  outcome: 'completed' | 'cancelled'
  /** When it finished or was cancelled. */
  at: string
  /** How many of its Specs were completed, of all it had. */
  done: number
  total: number
  prUrl?: string
  /** Everything it delivered is known to be merged. Absent: a Spec closed by hand, or by a version that did not note it. */
  merged?: true
  members: ArchivedSpec[]
}

function archivedRail(what: Pick<ArchivedRail, 'kind' | 'id' | 'name' | 'outcome'> & { at?: string }, records: readonly SpecRecord[]): ArchivedRail {
  const closed = records.filter(({ state }) => state === 'closed'), prUrl = closed.map(({ delivery }) => delivery?.prUrl ?? delivery?.pullRequests?.find(({ prUrl: url }) => url)?.prUrl).filter(Boolean).pop()
  return {
    kind: what.kind, id: what.id, name: what.name, outcome: what.outcome,
    at: what.at ?? records.map(({ updatedAt }) => updatedAt).sort().pop() ?? '',
    done: closed.length, total: records.length, ...(prUrl ? { prUrl } : {}),
    ...(closed.length && closed.every(({ delivery }) => delivery?.merged) ? { merged: true as const } : {}),
    members: records.map(({ id, title, state, conversationId }) => ({ id, title, state, ...(conversationId ? { conversationId } : {}) })),
  }
}
/** A chain that is over, with the Specs it has or, cancelled, the ones it had. Null: it is still active, or nothing of it is left to show. */
export function archivedChain(chain: SpecChain, records: readonly SpecRecord[]): ArchivedRail | null {
  if (!records.length || (!chain.cancelled && !chainOver(records))) return null
  const isCompleted = !chain.cancelled && records.some(({ state }) => state === 'closed')
  return archivedRail({ kind: 'chain', id: chain.id, name: chain.name, outcome: isCompleted ? 'completed' : 'cancelled', at: chain.cancelled?.at ?? chain.doneAt }, records)
}
/** Built with nobody present, and over. */
export const isRailOver = ({ mode, state }: Pick<SpecRecord, 'mode' | 'state'>): boolean => mode === 'alone' && (state === 'closed' || state === 'discarded')
/** One Spec that was built by itself. */
export const archivedSpec = (record: SpecRecord): ArchivedRail => archivedRail({ kind: 'spec', id: String(record.id), name: record.title, outcome: record.state === 'closed' ? 'completed' : 'cancelled' }, [record])
export const newestFirst = (a: Pick<ArchivedRail, 'at' | 'id'>, b: Pick<ArchivedRail, 'at' | 'id'>): number => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)
