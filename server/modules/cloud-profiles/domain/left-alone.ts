/**
 * A copy that goes on only on this computer. What another one was building waits in it for the person, and says why: left as
 * being built, nobody would ever finish it there. Opened from the cloud again, that wait is nobody's choice, so it gives way
 * to what the cloud says and is not told as a clash.
 */
import { boardStatus, stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import type { DocumentKind, Json, JsonObject, SpecDocument } from './contract'
import { CHAIN_LIFECYCLE, SPEC_LIFECYCLE } from './merge'

/** The app says these reasons in the person's language (`reasonWords`, in the client). */
const WHEN = 'when this project went on only on this computer.'
const waits = (reason: unknown): boolean => typeof reason === 'string' && reason.includes(WHEN)

/** A chain that waits only because this copy was left alone, and not because of anything that anybody did with it here. */
export const isLeftAlone = (chain: { state?: Json; heldReason?: Json }): boolean => chain.state === 'held' && waits(chain.heldReason)

/** What the copy should have instead of `content`, or null when nothing of it says that it is being built. `computer`: who was building it, when that is known. */
export function leftAlone(kind: DocumentKind, content: Json, computer: string, at: string): JsonObject | null {
  const why = (then: string): string => `${computer ? `${computer} was building it` : 'It was not being built here'} ${WHEN} ${then}`
  if (kind === 'chain') { const chain = content as JsonObject | null; return chain?.state === 'running' ? { ...chain, state: 'held', heldReason: why('Launch it to build it here.') } : null }
  const spec = kind === 'spec' ? content as SpecDocument | null : null, record = spec?.record as unknown as SpecRecord | undefined
  return record?.state === 'building' ? { ...spec, record: stopBuilding(record, { rule: 'person', reason: why('Start it to build it here.') }, at) as unknown as JsonObject } as unknown as JsonObject : null
}

/** `mine` as it would be had it not been left alone, when it still waits because of that and `theirs` is where it goes on. */
export function asIfNotLeft(kind: DocumentKind, mine: Json, theirs: Json): Json {
  const moved = (from: JsonObject, to: JsonObject, names: readonly string[]): JsonObject => Object.fromEntries([...Object.entries(from).filter(([name]) => !names.includes(name)), ...Object.entries(to).filter(([name]) => names.includes(name))])
  if (kind === 'chain') { const from = mine as JsonObject | null, to = theirs as JsonObject | null; return from && to && isLeftAlone(from) ? moved(from, to, CHAIN_LIFECYCLE) : mine }
  const from = kind === 'spec' ? mine as SpecDocument | null : null, to = theirs as SpecDocument | null
  if (!from?.record || !to?.record || from.record.state !== 'stopped' || !waits((from.record.stop as JsonObject | undefined)?.reason)) return mine
  // The card shows what its record says, unless somebody moved it.
  const card = from.card.status === boardStatus('stopped') ? { ...from.card, status: to.card.status! } : from.card
  return { ...from, card, record: moved(from.record, to.record, SPEC_LIFECYCLE) } as unknown as Json
}
