/**
 * What this computer lets the person decide from another one, as it is published beside how a build goes and in each mission.
 * An answer brings back the `seen` of what it answers; here it is made again from what there is then, and it has to be the same.
 */
import { createHash } from 'crypto'
import type { SpecAsks } from '../../specs/domain/spec-progress'
import { pendingAmendments, type SpecRecord } from '../../specs/domain/spec-record'
import type { MissionAsk } from '../domain/contract'
import { seenOfCard, seenToAnswer, seenToDeliver, seenToStop } from '../domain/orders'

/** As it goes in an order (`seenHash` in `domain/orders.ts`). */
export const seenOf = (seen: string): string => createHash('sha256').update(seen).digest('base64url')

export interface DeliveryWaits { waits: 'word' | 'findings'; findings?: string[]; /** What was verified. */ content: string }
export function specAsks(record: SpecRecord, delivery: DeliveryWaits | null): SpecAsks | undefined {
  if (record.state !== 'building' && record.state !== 'delivered') return undefined
  const changes = pendingAmendments(record).map(change => ({ id: change.id, seen: seenOf(seenToAnswer(change)) }))
  const asks: SpecAsks = {
    ...(record.state === 'building' ? { build: seenOf(seenToStop({ record })) } : {}), ...(changes.length ? { changes } : {}),
    ...(delivery ? { delivery: { waits: delivery.waits, ...(delivery.findings ? { findings: delivery.findings } : {}), seen: seenOf(seenToDeliver(delivery.content, delivery.findings ?? [])) } } : {}),
  }
  return Object.keys(asks).length ? asks : undefined
}
export const missionAsk = (card: string, options: string[], dismiss = false): MissionAsk => ({ card, options, ...(dismiss ? { dismiss: true as const } : {}), seen: seenOf(seenOfCard(card, options)) })
