// Live reload of a run's app (OpenSpec change `add-mobile-live-reload`).
// Server: server/modules/tapflow/adapters/http.ts (`/mobile-test/runs/:runId/reload`).
import { API_ORIGIN } from '../../../lib/origin'

export type LiveReloadMode = 'fast-refresh' | 'hot-reload' | 'rebuild'
export interface ReloadOutcome { ok: boolean; kind: 'fast-refresh' | 'hot-reload' | 'hot-restart' | 'rebuild'; trigger: 'save' | 'request'; at: number; ms: number; summary: string; errors: string[] }
export interface LiveReloadDevice {
  projectId: string
  runId: string
  platform: 'ios' | 'android'
  deviceId: string
  deviceName: string
  mode: LiveReloadMode
  state: 'starting' | 'ready' | 'reloading' | 'unavailable'
  onSave: boolean
  detail: string | null
  last: ReloadOutcome | null
}

const base = (projectId: string, runId: string) => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/runs/${encodeURIComponent(runId)}/reload`

export async function fetchLiveReload(projectId: string, runId: string): Promise<LiveReloadDevice[]> {
  try {
    const res = await fetch(base(projectId, runId))
    if (!res.ok) return []
    const body = await res.json() as { devices?: LiveReloadDevice[] }
    return Array.isArray(body.devices) ? body.devices : []
  } catch { return [] }
}

/** Applies the working copy's code to the run's app on one platform: the outcome, or why it could not start. */
export async function requestReload(projectId: string, runId: string, input: { platform: 'ios' | 'android'; full?: boolean }): Promise<{ ok: true; outcome: ReloadOutcome } | { ok: false; error: string }> {
  try {
    const res = await fetch(base(projectId, runId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
    const body = await res.json().catch(() => ({})) as { outcome?: ReloadOutcome; error?: string }
    return res.ok && body.outcome ? { ok: true, outcome: body.outcome } : { ok: false, error: body.error ?? '' }
  } catch { return { ok: false, error: '' } }
}

/** A device's reload state changed on the server (`mobile_reload.changed`), re-emitted by the mission's WebSocket handler. */
export const LIVE_RELOAD_EVENT = 'specrails:mobile-reload'
export function emitLiveReload(detail: LiveReloadDevice): void {
  try { window.dispatchEvent(new CustomEvent<LiveReloadDevice>(LIVE_RELOAD_EVENT, { detail })) } catch { /* no window */ }
}
