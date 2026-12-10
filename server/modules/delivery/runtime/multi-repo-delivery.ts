import { newId } from '../../../ids'
import { withRepoLock } from '../../../repo-lock'
import { resolveProjectTicketsPath } from '../../../workspace-resolution'
import { getAgentChatManager } from '../../missions/runtime/agent-chat-registry'
import { actionAllowed, executePrDecision, type PrDecisionDeps, type PrDecisionInput, type PrDecisionResult } from './rail-pr-decision'
import {
  claimPrDeliveryOperation, getPrDelivery, releasePrDeliveryOperation, toPrDeliverySnapshot,
  toRailPrStateMessage, toPrDecisionCardEnvelope, transitionClaimedDecision,
  type PrDecisionOperation, type RailPrDeliveryRow,
} from './rail-pr-store'
import { applyRailPrTicketEffect } from './rail-pr-ticket-effects'
import { baseMovedBody } from './base-drift'
import { readDeliveryBaseDrift } from './delivery-base-drift'
import { listRepositoryDeliveries, refreshRepositoryDeliveryGroup } from './multi-repo-execution'
import { readExecutionManifest } from './multi-repo-execution-store'

function completed(row: RailPrDeliveryRow): boolean {
  return row.decision === 'merged' || row.decision === 'completed'
}

/** Decisions that ship a repository: they follow the group's launch order. */
const ORDERED_ACTIONS = new Set<string>(['merge-local', 'publish'])

function dependenciesOf(order: ReadonlyArray<{ repositoryId: string; dependsOn: string[] }>, repositoryId: string | null | undefined): string[] {
  return order.find((step) => step.repositoryId === repositoryId)?.dependsOn ?? []
}

function repositoryName(children: readonly RailPrDeliveryRow[], repositoryId: string): string {
  const row = children.find((child) => child.repository_id === repositoryId)
  return row?.repository_path ? row.repository_path.split(/[\\/]/).pop() || repositoryId : repositoryId
}

/** Steps in launch order (dependencies first); independent repositories keep their order. */
function orderSteps<T extends { row: RailPrDeliveryRow }>(steps: T[], order: ReadonlyArray<{ repositoryId: string; dependsOn: string[] }>): T[] {
  if (!order.length) return steps
  const result: T[] = []
  const placed = new Set<string>()
  const visit = (step: T, trail: Set<string>): void => {
    const id = step.row.repository_id ?? ''
    if (placed.has(id) || trail.has(id)) return
    trail.add(id)
    for (const dependency of dependenciesOf(order, id)) {
      const before = steps.find((candidate) => candidate.row.repository_id === dependency)
      if (before) visit(before, trail)
    }
    placed.add(id)
    result.push(step)
  }
  for (const step of steps) visit(step, new Set())
  return result
}

/** A parent operation has one lease; each child keeps its own existing safe Git
 * decision and immutable SHA. A retry never reintegrates accepted repositories. */
export async function executeRepositoryGroupDecision(deps: PrDecisionDeps, input: PrDecisionInput): Promise<PrDecisionResult> {
  const parent = getPrDelivery(deps.db, input.prDeliveryId)
  if (!parent || !readExecutionManifest(parent.execution_manifest)) return { status: 404, body: { error: 'Unknown repository delivery group' } }
  if (parent.decision !== input.expectedDecision) return { status: 409, body: { error: 'stale_decision', current: parent.decision } }
  if (['building', 'merged', 'completed', 'discarded', 'superseded'].includes(parent.decision)) {
    return { status: 409, body: { error: 'stale_decision', current: parent.decision, reason: 'illegal_action' } }
  }
  const children = listRepositoryDeliveries(deps.db, parent.id)
  // executePrDecision only routes here when children exist; keep the guard
  // truthful for direct callers instead of a bare 404 that reads as "gone".
  if (children.length === 0) return { status: 409, body: { error: 'no_repository_deliveries', detail: 'This delivery failed before any repository was prepared; decide it as a single delivery.', current: parent.decision } }
  const selected = input.repositoryId ? children.filter((row) => row.repository_id === input.repositoryId) : children
  if (selected.length === 0) return { status: 404, body: { error: 'Unknown repository in this delivery' } }
  if ((input.action === 'discard' || input.action === 'dismiss') && children.some(completed)) {
    return { status: 409, body: { error: 'partial_delivery_already_integrated', detail: 'Complete the remaining repository deliveries; already accepted commits cannot be discarded.' } }
  }
  const steps = selected.flatMap((row) => {
    if (completed(row) || row.decision === 'discarded' || row.decision === 'superseded') return []
    const action: PrDecisionOperation = row.decision === 'no_changes' &&
      ['merge-local', 'poll-merge', 'acknowledge-no-changes'].includes(input.action)
      ? 'acknowledge-no-changes' : input.action
    // A continuation group's children share its lineage (see withGroupContinuation).
    return actionAllowed(action, parent.is_continuation === 1 ? { ...row, is_continuation: 1 } : row) ? [{ row, action }] : []
  })
  if (steps.length === 0) return { status: 409, body: { error: 'stale_decision', current: parent.decision, reason: 'illegal_action' } }
  // The launch order: a repository's pull request merges (or is published) only after the
  // ones it depends on are merged. Steps run in that order, so one call can ship a whole chain.
  const launchOrder = readExecutionManifest(parent.execution_manifest)?.launchOrder ?? []
  const ordered = orderSteps(steps, launchOrder)
  if (!input.force && ORDERED_ACTIONS.has(input.action)) {
    const shipping = new Set(ordered.map((step) => step.row.repository_id))
    const blocked = ordered.flatMap(({ row }) => {
      const waiting = dependenciesOf(launchOrder, row.repository_id).filter((dependency) => {
        const child = children.find((candidate) => candidate.repository_id === dependency)
        return child && !completed(child) && !shipping.has(dependency)
      })
      return waiting.length ? [{ repositoryId: row.repository_id!, waitsFor: waiting }] : []
    })
    if (blocked.length) {
      return { status: 409, body: {
        error: 'launch_order_blocked',
        detail: `Merge first: ${blocked.map((entry) => `${repositoryName(children, entry.repositoryId)} waits for ${entry.waitsFor.map((id) => repositoryName(children, id)).join(' & ')}`).join('; ')}. Resend with force to ship it out of order.`,
        blocked,
      } }
    }
  }
  // A repository whose base moved, since the run verified it, in files the delivery changes too: refused before any of them merges, so
  // the group is never left half integrated by it.
  if (!input.mergeUnverified && ordered.some((step) => step.action === 'merge-local')) {
    const merging = new Set(ordered.filter((step) => step.action === 'merge-local').map((step) => step.row.repository_id))
    const moved = (await readDeliveryBaseDrift({ db: deps.db, git: deps.git, projectPath: deps.project.path, row: parent }))
      .flatMap(({ repositoryId, drift }) => repositoryId && drift.overlap && merging.has(repositoryId) ? [{ repositoryId, drift }] : [])
    if (moved.length) return { status: 409, body: baseMovedBody(moved[0]!.drift, moved) }
  }
  const token = newId()
  if (!claimPrDeliveryOperation(deps.db, parent.id, parent.decision, input.action, token)) {
    return { status: 409, body: { error: 'operation_in_progress', current: getPrDelivery(deps.db, parent.id)?.decision } }
  }
  const outcomes: Array<{ repositoryId: string; status: number; body: Record<string, unknown> }> = []
  try {
    deps.assertAdmission?.()
    const ticketFile = deps.ticketFile ?? resolveProjectTicketsPath(deps.project)
    for (const { row, action } of ordered) {
      // A dependency that failed in this same call stops the repositories after it (unless forced).
      if (!input.force && ORDERED_ACTIONS.has(input.action)) {
        const failed = dependenciesOf(launchOrder, row.repository_id).find((dependency) => {
          const child = getPrDelivery(deps.db, children.find((candidate) => candidate.repository_id === dependency)?.id ?? '')
          return child && !completed(child)
        })
        if (failed) {
          outcomes.push({ repositoryId: row.repository_id!, status: 409, body: { error: 'launch_order_blocked', detail: `${repositoryName(children, failed)} has not merged yet.` } })
          continue
        }
      }
      const current = getPrDelivery(deps.db, row.id)
      if (!current || current.parent_delivery_id !== parent.id || current.repository_path !== row.repository_path) {
        outcomes.push({ repositoryId: row.repository_id!, status: 409, body: { error: 'repository_delivery_changed' } })
        continue
      }
      const childDeps: PrDecisionDeps = {
        ...deps, project: { ...deps.project, path: row.repository_path! }, ticketFile,
        repositoryChildOf: parent.id, repositoryIntegrationBranch: readExecutionManifest(row.execution_manifest)?.repositories.find((repo) => repo.repositoryId === row.repository_id)?.integrationBranch, jiraSyncManager: undefined, broadcast: () => {}, agentChat: () => null,
      }
      try {
        const perform = () => executePrDecision(childDeps, { prDeliveryId: row.id, action, expectedDecision: current.decision, ...(input.mergeUnverified ? { mergeUnverified: true } : {}) })
        // merge-local already locks around its checkout resolution and merge.
        const result = action === 'merge-local' ? await perform() : await withRepoLock(row.repository_path!, perform)
        outcomes.push({ repositoryId: row.repository_id!, ...result })
      } catch (error) {
        outcomes.push({ repositoryId: row.repository_id!, status: 500, body: { error: 'repository_delivery_failed', detail: error instanceof Error ? error.message : String(error) } })
      }
      refreshRepositoryDeliveryGroup(deps.db, parent.id)
    }
    const aggregate = refreshRepositoryDeliveryGroup(deps.db, parent.id)!
    if (aggregate.decision === 'merged' || aggregate.decision === 'completed' || aggregate.decision === 'discarded') {
      const effect = applyRailPrTicketEffect(deps, aggregate.id)
      if (!effect.ok) transitionClaimedDecision(deps.db, aggregate.id, aggregate.decision, aggregate.decision, token, {
        statusCode: 'cleanup_incomplete', cleanupWarnings: [`Shared ticket update pending: ${effect.error ?? 'unknown error'}`],
      })
    }
    const failure = outcomes.find((outcome) => outcome.status >= 400)
    return {
      status: failure?.status ?? 200,
      body: { ok: !failure, ...(failure ? { error: 'repository_delivery_incomplete', detail: outcomes.filter((outcome) => outcome.status >= 400).map((outcome) => `${outcome.repositoryId}: ${outcome.body.detail ?? outcome.body.error ?? 'delivery failed'}`).join('; ') } : {}), repositories: outcomes, ...(outcomes.some((outcome) => outcome.body.baseMovedMerge) ? { baseMovedMerge: true } : {}),
        decision: aggregate.decision, prState: aggregate.pr_state, statusCode: aggregate.status_code, statusDetail: aggregate.status_detail,
        snapshot: toPrDeliverySnapshot(getPrDelivery(deps.db, parent.id)!), delivery: toPrDeliverySnapshot(getPrDelivery(deps.db, parent.id)!) },
    }
  } finally {
    releasePrDeliveryOperation(deps.db, parent.id, token)
    const current = getPrDelivery(deps.db, parent.id)
    if (current) {
      const snap = toPrDeliverySnapshot(current)
      deps.broadcast(toRailPrStateMessage(deps.project.id, snap))
      if (current.origin_conversation_id) {
        (deps.agentChat ?? getAgentChatManager)()?.updatePrDecisionCard(current.origin_conversation_id, toPrDecisionCardEnvelope(deps.project.id, snap))
      }
    }
  }
}
