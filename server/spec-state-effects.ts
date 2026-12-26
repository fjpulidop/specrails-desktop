/**
 * What follows a Spec outside its own record when it changes state: the Jira issue it is
 * linked to, the webhooks that asked to be told, the person's other computers, and, once it is over, the
 * processes its build left running (an app it started to check its work, a watcher). Bound to one project's context and
 * handed to everything that changes a Spec (`SpecRecordsEnv.onStateMoved`), so a Spec that
 * is launched, delivered, closed or discarded from the screen, by its agent, by the
 * supervisor or through MCP has the same consequences.
 */
import type { DbInstance } from './db'
import type { WebhookEvent } from './desktop-db'
import type { JiraSyncManager } from './jira/jira-sync-manager'
import type { SpecState } from './modules/specs/domain/spec-record'
import type { SpecStateMove } from './modules/specs/runtime/spec-records'
import { ownershipOf } from './modules/cloud-profiles/runtime/binding'
import { WebhookManager } from './webhook-manager'
import { buildFlowId } from './modules/harness/runtime/build-turns'
import { stopBackgroundProcessesForFlow } from './transient-children'

/** The person took back the start of its build, or the yes that had started it: nothing of it is being built any more. */
const startTakenBack = ({ from, to }: { from: SpecState; to: SpecState }): boolean => from === 'building' && (to === 'intent' || to === 'saved')

/** The webhook event of a Spec that moved; none for an Intent, and for a Spec saved again, unless it was being built. */
export function webhookEventOf(move: { from: SpecState; to: SpecState }): WebhookEvent | null {
  if (startTakenBack(move)) return 'spec.stopped'
  switch (move.to) {
    case 'building': return 'spec.started'
    case 'delivered': return 'spec.delivered'
    case 'stopped': return 'spec.stopped'
    case 'closed': return 'spec.closed'
    case 'discarded': return 'spec.discarded'
    default: return null
  }
}

/** What a webhook is told of a move: the Spec, where it went, and what explains it. Never its text or its code. */
export function webhookData(move: SpecStateMove): Record<string, unknown> {
  const { record } = move
  return {
    specId: move.id,
    title: record.title,
    from: move.from,
    to: move.to,
    ...(record.mode ? { mode: record.mode } : {}),
    ...(move.to === 'stopped' && record.stop ? { stop: { rule: record.stop.rule, reason: record.stop.reason } } : {}),
    ...(startTakenBack(move) ? { stop: { rule: 'person', reason: 'The person took back its start.' } } : {}),
    ...(record.delivery?.prUrl ? { prUrl: record.delivery.prUrl } : {}),
  }
}

export function specStateEffects(context: {
  project: { id: string }
  desktopDb?: DbInstance
  jiraSyncManager: Pick<JiraSyncManager, 'onSpecMoved'>
}, webhooks: Pick<WebhookManager, 'deliver'> | null = context.desktopDb ? new WebhookManager(context.desktopDb) : null,
stopProcesses: (flowId: string, projectId: string) => Promise<unknown> = stopBackgroundProcessesForFlow): (move: SpecStateMove) => void {
  return (move) => {
    // The move's own instant names it: the same move told twice enqueues nothing twice.
    context.jiraSyncManager.onSpecMoved(move.id, move.to, `spec:${move.id}:${move.at}`, { prUrl: move.record.delivery?.prUrl ?? null, from: move.from })
    const event = webhookEventOf(move)
    if (event && webhooks) webhooks.deliver(context.project.id, event, webhookData(move))
    ownershipOf(context.project.id).publish()
    if (move.to === 'closed' || move.to === 'discarded') {
      void stopProcesses(buildFlowId({ id: move.id }), context.project.id).catch((error: unknown) => {
        console.warn(`[spec-state] the processes of Spec ${move.id} could not be stopped:`, error instanceof Error ? error.message : error)
      })
    }
  }
}
