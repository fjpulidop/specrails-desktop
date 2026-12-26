/**
 * The accounts of the models Specrails itself calls for a Spec: the fresh reader of
 * an Intent and the reviewer of the work. Each call is one row of the same ledger
 * that holds the turns of a mission, under the Spec's conversation, so what a Spec
 * cost includes them and its spending rule counts them. They are not turns.
 */
import { randomUUID } from 'crypto'
import { recordAgentInvocation, type AgentInvocationSurface } from './desktop-db'
import { estimateCostUsd } from './modules/accounting/runtime/pricing'
import { promptRangeOf } from './modules/missions/runtime/mission-context-usage'
import type { DbInstance } from './db'
import type { SpecModelCall } from './modules/specs/runtime/spec-records'

const SURFACE: Record<SpecModelCall['kind'], AgentInvocationSurface> = { reader: 'spec-reader', reviewer: 'spec-review' }

export function specModelCallRecorder(db: DbInstance, projectId: string): (call: SpecModelCall) => void {
  return (call) => {
    try {
      // A provider that reports no cost gets the price of its tokens, said to be an estimate, as a turn does. Each call is a session of its own: it grew from nothing.
      const estimate = call.costUsd === null ? estimateCostUsd(call.provider, call.model, { tokens_in: call.tokensIn ?? undefined, tokens_out: call.tokensOut ?? undefined, tokens_cache_read: call.tokensCacheRead ?? undefined, tokens_cache_create: call.tokensCacheCreate ?? undefined, prompt_range: promptRangeOf(0, call.context) ?? undefined }) : null
      recordAgentInvocation(db, {
        id: randomUUID(), conversation_id: call.conversationId ?? null, project_id: projectId, provider: call.provider, surface: SURFACE[call.kind], model: call.model,
        status: call.ok ? 'success' : 'failed', started_at: call.startedAt, finished_at: new Date(Date.parse(call.startedAt) + Math.max(0, call.durationMs)).toISOString(), duration_ms: Math.max(0, Math.round(call.durationMs)),
        tokens_in: call.tokensIn, tokens_out: call.tokensOut, tokens_cache_read: call.tokensCacheRead ?? null, tokens_cache_create: call.tokensCacheCreate ?? null,
        total_cost_usd: call.costUsd ?? estimate, total_cost_usd_estimated: call.costUsd === null ? estimate !== null : call.costEstimated, num_turns: 1, origin: 'system',
      })
    } catch (error) { console.warn('[spec-model-calls] a call was not recorded:', error instanceof Error ? error.message : error) }
  }
}
