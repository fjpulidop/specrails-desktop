import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'

/**
 * Consumption by agent of a mission or an Intent — the server's `missionUsage`
 * (`GET /api/agent/conversations/:id/usage`, pushed as `agent_usage`, and the
 * Intent cost's `usage`). Tokens come in one meaning for every provider:
 * `inputTokens` is fresh input only; `null` = not reported, never estimated.
 */
export interface UsageTokens {
  inputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
}

export type UsageContextLevel = 'normal' | 'warning' | 'danger' | 'unknown'

export interface UsageContext {
  usedTokens: number | null
  windowTokens: number | null
  percent: number | null
  level: UsageContextLevel
  model: string | null
  compacted?: boolean
}

export type AgentUsageRole = 'main' | 'intent' | 'subagent' | 'delegated' | 'unitemized' | 'others'
export type AgentUsageState = 'running' | 'background' | 'idle' | 'done' | 'failed' | 'stopped'

export interface AgentUsageEntry {
  id: string
  role: AgentUsageRole
  coreSessionId: string | null
  parentId: string | null
  flowId: string | null
  description: string | null
  agentType: string | null
  planStep: string | null
  provider: string | null
  model: string | null
  state: AgentUsageState
  tokens: UsageTokens
  processedTokens: number | null
  itemized: 'full' | 'prompt-only' | 'none'
  costUsd: number | null
  costEstimated: boolean
  context: UsageContext | null
  toolUses: number | null
  durationMs: number | null
  startedAt: string | null
  count?: number
}

export type UsageCoverageNote = 'legacy-turns' | 'unreported-subagents' | 'ledger-only'
export type ProviderBillingMode = 'plan' | 'api' | 'unknown'

export interface MissionUsage {
  conversationId: string
  flowId: string | null
  measuredAt: string
  totals: {
    tokens: UsageTokens
    processedTokens: number | null
    allTokens: number | null
    costUsd: number
    costEstimated: boolean
    unpricedTurns: number
  }
  mainContext: UsageContext | null
  /** The id of the agent that window belongs to (absent from an older server). */
  mainContextAgent?: string | null
  agents: AgentUsageEntry[]
  counts: { subagents: number; running: number; listed: number }
  coverage: { tokens: 'complete' | 'partial'; notes: UsageCoverageNote[] }
  billing: Array<{ provider: string; billing: ProviderBillingMode; plan: string | null }>
  headline: 'cost' | 'tokens'
}

/** A value shaped like the server's `MissionUsage` (an older server, or another route's answer, is not). */
export function isMissionUsage(value: unknown): value is MissionUsage {
  if (!value || typeof value !== 'object') return false
  const usage = value as Partial<MissionUsage>
  return !!usage.totals && typeof usage.totals === 'object' && !!usage.totals.tokens && Array.isArray(usage.agents) && !!usage.counts && !!usage.coverage && Array.isArray(usage.billing)
}

export async function getMissionUsage(conversationId: string, options: { detail?: boolean } = {}): Promise<MissionUsage> {
  const value = await requestJson<unknown>(`${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/usage${options.detail ? '?detail=1' : ''}`)
  if (!isMissionUsage(value)) throw new Error('This Desktop does not report usage by agent')
  return value
}

/** A usage that has something to show: work done, or the main agent's window. */
export function hasUsage(usage: MissionUsage | null | undefined): usage is MissionUsage {
  return isMissionUsage(usage) && ((usage.totals.processedTokens ?? 0) > 0 || (usage.totals.allTokens ?? 0) > 0 || usage.totals.costUsd > 0 || !!usage.mainContext)
}

/** A plan id as people read it: `ultra` → `Ultra`, `max` → `Max`. */
export function planName(plan: string): string {
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

/** The plan the work runs on, when every provider that did work is on one (`Max`, `Ultra`…); null otherwise. */
export function planOf(usage: MissionUsage): { plan: string | null } | null {
  if (usage.billing.length === 0 || !usage.billing.every((entry) => entry.billing === 'plan')) return null
  const plans = [...new Set(usage.billing.map((entry) => entry.plan).filter((plan): plan is string => !!plan))]
  return { plan: plans.length === 1 ? planName(plans[0]!) : null }
}

/** Share of the scope's processed tokens per agent, for the stacked bar (sums to ≤ 1). */
export function agentShares(usage: MissionUsage): Array<{ entry: AgentUsageEntry; share: number }> {
  const total = usage.totals.processedTokens ?? 0
  if (total <= 0) return []
  return usage.agents
    .filter((entry) => (entry.processedTokens ?? 0) > 0)
    .map((entry) => ({ entry, share: Math.min(1, (entry.processedTokens ?? 0) / total) }))
}

/**
 * The work one sub-agent did, as the usage panel counts it: its own fresh
 * input + cache writes + output (Core 5.26). An older Core reports only a
 * total (for Claude, the size of its conversation): that total, as before.
 */
export function subagentWorkTokens(node: { consumed?: Partial<UsageTokens> | null; usage?: { totalTokens?: number | null; inputTokens?: number | null; outputTokens?: number | null } | null }): number | null {
  const consumed = node.consumed
  if (consumed) {
    const parts = [consumed.inputTokens, consumed.cacheWriteTokens, consumed.outputTokens].filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    if (parts.length > 0) return parts.reduce((sum, value) => sum + value, 0)
  }
  return node.usage?.totalTokens ?? ((node.usage?.inputTokens ?? 0) + (node.usage?.outputTokens ?? 0) || null)
}
