/**
 * "Back to Intent": the inverse of the Intent hand-off adoption
 * (flow-worktree-handoff.ts). An Intent session → Spec delivery that stopped with
 * requested changes keeps the adopted Intent worktree in the rail ledger
 * (`rail_worktrees`, `needs-review`). Returning it removes the ledger row,
 * closes the delivery as `returned_to_flow` and hands ownership back to the
 * Intent — all in ONE SQLite transaction that delivery owns, mirroring the
 * adoption: Intent supplies only the `commit` callback (its own state change),
 * delivery never touches Intent's table and never removes the worktree.
 */
import type { DbInstance } from '../../../db'
import type { WsMessage } from '../../../types'
import { getAgentChatManager } from '../../missions/runtime/agent-chat-registry'
import { FLOW_SPEC_DELIVERY_LOOP_ID } from './flow-review-outcome'
import { getPrDelivery, toPrDecisionCardEnvelope, toPrDeliverySnapshot, toRailPrStateMessage, transitionDecision, type PrDeliverySnapshot, type RailPrDeliveryRow } from './rail-pr-store'

const TERMINAL_DECISIONS = new Set(['merged', 'completed', 'discarded', 'superseded'])

/** The delivery cannot give its worktree back now (HTTP 409). */
export class IntentReturnRejectedError extends Error {
  constructor(readonly code: 'flow_return_not_found' | 'flow_return_not_allowed' | 'flow_return_busy' | 'flow_return_worktree_mismatch', message: string) {
    super(message)
    this.name = 'IntentReturnRejectedError'
  }
}

export interface IntentWorktreeReturnInput {
  deliveryId: string
  /** The Intent's own mount; the delivery must have adopted exactly this path. */
  worktreePath: string
  /** Shown on the closed delivery (statusDetail). */
  detail: string
  /** A multi-repository Intent: its other repositories' mounts, returned in the same transaction. */
  companionWorktreePaths?: string[]
}

/**
 * Transfer the adopted worktree back. `commit` runs INSIDE the transaction
 * (it saves the Intent's state); throwing rolls back the ledger and the delivery
 * too. Idempotent: a delivery already `returned_to_flow` returns its snapshot
 * without calling `commit` again.
 */
export function returnFlowWorktree(db: DbInstance, input: IntentWorktreeReturnInput, commit: () => void): PrDeliverySnapshot {
  return db.transaction(() => {
    const row = getPrDelivery(db, input.deliveryId)
    if (!row || row.loop_id !== FLOW_SPEC_DELIVERY_LOOP_ID) throw new IntentReturnRejectedError('flow_return_not_found', 'This delivery is not an Intent session → Spec run')
    if (row.decision === 'discarded' && row.status_code === 'returned_to_flow') return toPrDeliverySnapshot(row)
    if (row.decision !== 'implementation_failed') {
      throw new IntentReturnRejectedError('flow_return_not_allowed', 'Only an Intent session → Spec run that stopped before delivery can go back to its Intent')
    }
    if (row.operation_token || row.operation) throw new IntentReturnRejectedError('flow_return_busy', 'The delivery is busy; try again when its current action finishes')
    const snap = toPrDeliverySnapshot(row)
    // An Intent in a non-primary repository ran as a one-repository group, a
    // multi-repository Intent as a group of its repositories: every child row
    // closes with the parent (all before Intent commits), so no later group
    // projection can reopen or re-settle the returned delivery.
    const children = db.prepare('SELECT * FROM rail_pr_deliveries WHERE parent_delivery_id = ? ORDER BY rowid').all(row.id) as RailPrDeliveryRow[]
    const paths = [input.worktreePath, ...(input.companionWorktreePaths ?? [])]
    if (children.length > paths.length) throw new IntentReturnRejectedError('flow_return_not_allowed', 'This delivery spans repositories that are not this Intent\'s')
    const snapshots = [snap, ...children.map((child) => toPrDeliverySnapshot(child))]
    const adopted = new Set(snapshots.flatMap((entry) => entry.branches.map((unit) => unit.worktreePath)))
    if (paths.some((worktreePath) => !adopted.has(worktreePath))) {
      throw new IntentReturnRejectedError('flow_return_worktree_mismatch', 'The delivery did not adopt this Intent worktree')
    }
    const runIds = new Set(snapshots.flatMap((entry) => entry.runIds))
    const ledger = paths.flatMap((worktreePath) => (db.prepare('SELECT id, run_id FROM rail_worktrees WHERE worktree_path = ?').all(worktreePath) as Array<{ id: string; run_id: string | null }>)
      .filter((entry) => entry.run_id === null || runIds.has(entry.run_id)))
    for (const entry of ledger) db.prepare('DELETE FROM rail_worktrees WHERE id = ?').run(entry.id)
    const released = new Set(ledger.map((entry) => entry.id))
    if (children.some((child) => child.operation_token || child.operation)) throw new IntentReturnRejectedError('flow_return_busy', 'The delivery is busy; try again when its current action finishes')
    if (!transitionDecision(db, row.id, 'implementation_failed', 'discarded', {
      statusCode: 'returned_to_flow',
      statusDetail: input.detail,
      worktreeIds: snap.worktreeIds.filter((id) => !released.has(id)),
    })) throw new IntentReturnRejectedError('flow_return_busy', 'The delivery changed while returning its worktree')
    for (const child of children) {
      if (TERMINAL_DECISIONS.has(child.decision)) continue
      if (!transitionDecision(db, child.id, child.decision, 'discarded', {
        statusCode: 'returned_to_flow',
        statusDetail: input.detail,
        worktreeIds: toPrDeliverySnapshot(child).worktreeIds.filter((id) => !released.has(id)),
      })) throw new IntentReturnRejectedError('flow_return_busy', 'The delivery changed while returning its worktree')
    }
    commit()
    return toPrDeliverySnapshot(getPrDelivery(db, row.id)!)
  })()
}

/** Re-broadcast a closed delivery to the rail strip and its mission card. Never throws. */
export function announceReturnedDelivery(projectId: string, snap: PrDeliverySnapshot, broadcast: (message: WsMessage) => void): void {
  try { broadcast(toRailPrStateMessage(projectId, snap) as WsMessage) } catch { /* hydration recovers */ }
  try {
    if (snap.originConversationId) getAgentChatManager()?.updatePrDecisionCard(snap.originConversationId, toPrDecisionCardEnvelope(projectId, snap))
  } catch { /* the card refreshes on its next hydration */ }
}
