/**
 * What stands between a Spec and its pull request when the only thing missing is the person: their word, or that they let it out
 * with findings that still block. It uses the content of the last verification: the gate checks the one there is when they give it.
 */
import { deliveryGaps, nextReview, undeliveredChanges, type SpecRecord } from '../../specs/domain/spec-record'
import { proofsNotAccepted, type BuildEnv } from './build-service'
import type { ConversationFactsReader } from './rail-view'
import { readStoredVerification } from './spec-workspace'

/** `content`: what was verified. Null: something else is missing, its agent is at work, it is already going out (`delivering`), or it is built alone and nobody is asked. */
export function deliveryWaiting(env: BuildEnv, facts: ConversationFactsReader | null, record: SpecRecord, delivering: boolean): { waits: 'word' | 'findings'; findings?: string[]; content: string } | null {
  // Building with the person, or delivered with work done since that has not gone out yet.
  const redelivery = record.state === 'delivered' && !!record.delivery?.candidateHash
  if (delivering || (record.state !== 'building' && !redelivery) || (record.mode ?? 'live') !== 'live') return null
  if (record.conversationId && facts?.(record.conversationId, record.savedAt ?? record.createdAt)?.turnLive) return null
  const standing = readStoredVerification(env.projectHome, record.id).standing
  if (!standing) return null
  if (redelivery && !undeliveredChanges(record, standing.candidateHash)) return null
  const gaps = deliveryGaps(record, standing.candidateHash, standing, proofsNotAccepted(env, record)), content = standing.candidateHash
  if (gaps.length === 0) return { waits: 'word', content }
  if (nextReview(record) === 'exhausted' && gaps.every(gap => gap.kind === 'findings')) return { waits: 'findings', findings: gaps.flatMap(gap => gap.refs ?? []), content }
  return null
}
