import type { OrderView } from '../../../modules/cloud-profiles/domain/contract'
import type { JournalDraft } from '../../../modules/events-journal'

/**
 * What the person asked of another of their computers, as rows of the event journal, so that `specrails_wait` answers when it is
 * done, refused or over. Read from the view that the app broadcasts, which has what is under way and what ended lately; the journal
 * drops what it already knew. None of them waits for the person: whoever asked is told, and nothing stands still.
 */
const ENDED: ReadonlySet<OrderView['state']> = new Set(['done', 'refused', 'failed', 'unknown', 'expired', 'cancelled'])
const short = (text: string | undefined, max: number): string | null => text?.trim() ? (text.length > max ? `${text.slice(0, max - 1)}…` : text) : null

export const orderDraft = (order: OrderView): JournalDraft => ({
  projectId: order.projectId, refKind: 'order', refId: order.id, kind: 'order.status', status: order.state, hold: order.code ?? null, attention: null, settled: ENDED.has(order.state),
  title: short(order.title, 120), detail: short(order.detail, 240), data: null, source: 'desktop.cloud',
})
export function orderJournalDrafts(message: unknown): JournalDraft[] {
  const { type, cloud } = (message ?? {}) as { type?: unknown; cloud?: { orders?: { sent?: OrderView[] } } }
  return type === 'desktop.cloud' ? (cloud?.orders?.sent ?? []).map(orderDraft) : []
}
