// Debugging a launched app (OpenSpec change `add-mobile-app-debug`): its CPU and memory, its network requests.
// Server: server/modules/tapflow/adapters/http.ts (`/mobile-test/runs/:runId/debug/*`).
import { API_ORIGIN } from '../../../lib/origin'

export interface PerfSample { t: number; pid: number; cpu: number | null; memory: number }
export interface PerfSummary {
  samples: number
  cpu: { now: number | null; average: number | null; peak: number | null }
  memory: { now: number | null; peak: number | null; start: number | null }
  memoryGrowthPerMinute: number | null
  restarts: number
}
export interface NetworkRequest {
  id: string; at: number; url: string | null; hostOnly: boolean; status: number | null
  outcome: 'success' | 'redirect' | 'failure' | 'pending'; durationMs: number | null
  requestBytes: number | null; responseBytes: number | null; cached: boolean; error: string | null
}
export type DebugResult<T> = { ok: true; data: T } | { ok: false; error: string; reason: string | null }

const base = (projectId: string, runId: string) => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/runs/${encodeURIComponent(runId)}/debug`

async function get<T>(url: string): Promise<DebugResult<T>> {
  try {
    const res = await fetch(url)
    const body = await res.json().catch(() => ({})) as T & { error?: string; reason?: string }
    return res.ok ? { ok: true, data: body } : { ok: false, error: body.error ?? '', reason: body.reason ?? null }
  } catch { return { ok: false, error: '', reason: null } }
}

export const fetchAppPerf = (projectId: string, runId: string, platform: 'ios' | 'android') =>
  get<{ summary: PerfSummary; samples: PerfSample[] }>(`${base(projectId, runId)}/perf?platform=${platform}`)

export const fetchAppNetwork = (projectId: string, runId: string, platform: 'ios' | 'android', failedOnly: boolean) =>
  get<{ requests: NetworkRequest[]; digest: { total: number; failed: number }; live: boolean }>(`${base(projectId, runId)}/network?platform=${platform}${failedOnly ? '&failed=1' : ''}`)

export function formatMegabytes(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`
}
