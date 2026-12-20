import { useEffect, useState } from 'react'
import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'

/**
 * Who spent a mission's (or an Intent's) cost — the server's cost attribution
 * (`GET /api/agent/conversations/:id/cost`, the Intent cost route). A
 * provider-native sub-agent is billed inside its parent's turns; its share is
 * an estimate carved out of them (`estimated: true`), and the agent's own share
 * plus the sub-agents' always sums to the billed turns.
 */
interface CostSubagent {
  subagentId: string
  parentId: string | null
  description: string
  agentType: string | null
  planTitle: string | null
  planStep: string | null
  costUsd: number | null
  estimated: boolean
  tokens: number
  calls: number
  delegated: { provider: string; model: string | null } | null
}

interface CostPlanStep {
  title: string | null
  step: string | null
  costUsd: number
  estimated: boolean
  subagents: number
}

/**
 * How much of the billed cost the split covers (the server's
 * `breakdown.attribution`): `rebuilding` while turns recorded before cost
 * attribution are being split from their session history, `partial` when some
 * billed cost has no split. Absent from older servers.
 */
interface CostAttribution {
  status: 'complete' | 'partial' | 'rebuilding'
  billedUsd: number
  attributedUsd: number
  unattributedUsd: number
  unledgeredUsd: number
  rebuiltTurns: number
  uncheckedSessions: number
  rebuild: { state: string; sessions: number; done: number; rebuiltTurns: number } | null
}

export interface CostBreakdown {
  attributed: { turns: number; reportedUsd: number; ownUsd: number; subagentsUsd: number; billedSubagentsUsd: number; estimated: boolean }
  attribution?: CostAttribution
  subagents: CostSubagent[]
  planSteps: CostPlanStep[]
}

export interface CostMetrics {
  apiCalls: number | null
  avgContextTokensPerCall: number | null
  compactions: { count: number; reported: number; detected: number; estimated: boolean }
  completedPlanSteps: number
  costPerCompletedStepUsd: number | null
  replyLatency: { samples: number; medianMs: number | null; p90Ms: number | null }
}

interface MissionCost {
  conversationId: string
  costUsd: number
  turns: number
  unpricedTurns: number
  breakdown: CostBreakdown
  metrics: CostMetrics
}

async function getMissionCost(conversationId: string): Promise<MissionCost> {
  return requestJson(`${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/cost`)
}

const FRESH_MS = 15_000
const cache = new Map<string, { at: number; value: Promise<MissionCost> }>()

/**
 * The mission's cost, fetched only while `enabled` (a details surface the
 * person opened) and shared by every reader for a few seconds.
 */
export function useMissionCost(conversationId: string, enabled: boolean): MissionCost | null {
  const [cost, setCost] = useState<MissionCost | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const hit = cache.get(conversationId)
    const value = hit && Date.now() - hit.at < FRESH_MS ? hit.value : getMissionCost(conversationId)
    if (value !== hit?.value) cache.set(conversationId, { at: Date.now(), value })
    value.then((result) => { if (live) setCost(result) }, () => { cache.delete(conversationId) })
    return () => { live = false }
  }, [conversationId, enabled])
  return cost
}
