// The project's app flows (Tapflow YAML in `.tapflow/flows/`) as a mission sees them, and runs on demand.
// Server: server/modules/tapflow/adapters/http.ts (`/mobile-test/flows`).
import { API_ORIGIN } from '../../../lib/origin'

export interface FlowView {
  file: string
  name: string
  description: string | null
  tags: string[]
  steps: string[]
  error: string | null
  lastResult: { status: 'passed' | 'failed' | 'skipped'; detail: string | null; at: string } | null
}

const base = (projectId: string) => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/flows`

/** The mission's flows, or null when they could not be read (keep what is shown). */
export async function fetchMissionFlows(projectId: string, conversationId: string): Promise<FlowView[] | null> {
  try {
    const res = await fetch(`${base(projectId)}?conversationId=${encodeURIComponent(conversationId)}`)
    if (!res.ok) return null
    const body = await res.json().catch(() => ({})) as { flows?: FlowView[] }
    return Array.isArray(body.flows) ? body.flows : []
  } catch { return null }
}

/** Starts a run of some (or all) flows: null when it started, else the reason (empty when unknown). */
export async function runMissionFlows(projectId: string, conversationId: string, files?: string[]): Promise<string | null> {
  try {
    const res = await fetch(`${base(projectId)}/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversationId, ...(files ? { files } : {}) }) })
    if (res.ok) return null
    const body = await res.json().catch(() => ({})) as { error?: string }
    return body.error ?? ''
  } catch { return '' }
}

/**
 * A project's flows changed (saved, deleted, run): the server's `mobile_flows.changed`, re-emitted on the window
 * by the mission chat's WebSocket handler (one handler per surface) for the Flows pill.
 */
export const MOBILE_FLOWS_CHANGED_EVENT = 'specrails:mobile-flows-changed'
export interface MobileFlowsChanged { projectId: string; conversationId?: string }

export function emitMobileFlowsChanged(detail: MobileFlowsChanged): void {
  try { window.dispatchEvent(new CustomEvent<MobileFlowsChanged>(MOBILE_FLOWS_CHANGED_EVENT, { detail })) } catch { /* non-DOM */ }
}
