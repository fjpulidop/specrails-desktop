import type { ResumeOffer } from '../../../lib/continuity-api'

/** Idempotent per interrupted turn: a double click or a retry never sends twice. */
export function resumeQueueId(offer: Pick<ResumeOffer, 'conversationId' | 'startedAt'>): string {
  return `resume-${offer.conversationId}-${Date.parse(offer.startedAt) || 0}`
}
