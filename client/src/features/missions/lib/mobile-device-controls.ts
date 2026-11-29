// Device controls of a launched run (OpenSpec change `add-mobile-device-controls`).
// Server: server/modules/tapflow/adapters/http.ts (`/mobile-test/runs/:runId/device`).
import { API_ORIGIN } from '../../../lib/origin'

export type PermissionService = 'location' | 'location-always' | 'camera' | 'microphone' | 'photos' | 'contacts' | 'calendar' | 'reminders' | 'motion' | 'notifications'
export interface DeviceControlsDevice {
  platform: 'ios' | 'android'
  name: string
  /** Per action: null when the device can do it, else why not. */
  actions: Record<string, string | null>
  /** Per unsupported action: a stable code to translate (`deviceControls.unsupported.<code>`). */
  codes?: Record<string, string>
  permissions: PermissionService[]
}

const base = (projectId: string, runId: string) => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/runs/${encodeURIComponent(runId)}/device`

export async function fetchDeviceControls(projectId: string, runId: string): Promise<DeviceControlsDevice[]> {
  try {
    const res = await fetch(base(projectId, runId))
    if (!res.ok) return []
    const body = await res.json() as { devices?: DeviceControlsDevice[] }
    return Array.isArray(body.devices) ? body.devices : []
  } catch { return [] }
}

/** Runs one control on the run's device on `platform`: what was done, or why not. */
export async function runDeviceControl(projectId: string, runId: string, body: Record<string, unknown> & { action: string; platform: 'ios' | 'android' }): Promise<{ ok: true; summary: string; notDeclared: string[] } | { ok: false; error: string; reason: string | null }> {
  try {
    const res = await fetch(base(projectId, runId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({})) as { summary?: string; error?: string; reason?: string; notDeclared?: string[] }
    return res.ok && data.summary ? { ok: true, summary: data.summary, notDeclared: data.notDeclared ?? [] } : { ok: false, error: data.error ?? '', reason: data.reason ?? null }
  } catch { return { ok: false, error: '', reason: null } }
}
