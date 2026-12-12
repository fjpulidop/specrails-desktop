import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'

/** One holder of a slot (Core's `owner.json`), as `GET /api/execution-slots` reports it. */
export interface SlotHolder {
  slot: number
  state: 'held' | 'pending' | 'stale'
  pid?: number
  host?: string
  since?: string
  label?: string
}

export interface SlotWaiter {
  position: number | null
  state: 'waiting' | 'stale'
  pid: number
  since: string
  label?: string
}

export interface SlotClass {
  /** `<scope>/<name>`: `machine/<name>` or `<project slug>/<name>`. */
  key: string
  scope: string
  name: string
  capacity: number | null
  maxWaitSec?: number
  declared: boolean
  /** Ids of the projects that declare it. */
  projects: string[]
  holders: SlotHolder[]
  queue: SlotWaiter[]
}

/** `GET /api/execution-slots` and the `slots.state` broadcast. */
export interface SlotsSnapshot {
  available: boolean
  classes: SlotClass[]
}

export function readSlotsSnapshot(value: unknown): SlotsSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const body = value as { available?: unknown; classes?: unknown }
  if (typeof body.available !== 'boolean' || !Array.isArray(body.classes)) return null
  return { available: body.available, classes: body.classes as SlotClass[] }
}

export async function getExecutionSlots(signal?: AbortSignal): Promise<SlotsSnapshot> {
  const snapshot = readSlotsSnapshot(await requestJson<unknown>(`${API_ORIGIN}/api/execution-slots`, { signal }))
  if (!snapshot) throw new Error('Invalid execution slots snapshot')
  return snapshot
}

export type SlotRelease = { mode: 'stale' } | { mode: 'force'; class: string; slot: number; pid: number }

/** The person confirmed in the view; the server still checks the holder did not change. */
export async function releaseExecutionSlots(request: SlotRelease): Promise<void> {
  await requestJson<unknown>(`${API_ORIGIN}/api/execution-slots/release`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...request, confirmed: true }),
  })
}
