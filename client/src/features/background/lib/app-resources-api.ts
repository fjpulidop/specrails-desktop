import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'
import type { ResourceSample } from './mission-resources-api'

export type AppResourceCategoryId = 'missions' | 'rails' | 'background' | 'terminals' | 'tapflow' | 'agent-cli' | 'mcp' | 'git' | 'other' | 'server'

export interface AppResourceTotals {
  cpuPercent: number
  /** Memory in RAM. */
  memoryBytes: number
  /** Memory compressed or swapped out (simulators/emulators only; absent when none). */
  swappedBytes?: number
  processCount: number
}

/** The run whose app a device window shows (Open). */
export interface DeviceOpenRun { projectId: string; runId: string; platform: 'ios' | 'android' }

/** A process holding far more memory than it should (a leak), by name: in RAM and out of it. */
export interface RunawayProcess { pid: number; name: string; bytes: number; swappedBytes: number }

export interface AppResourceItem extends AppResourceTotals {
  label: string
  projectId?: string
  projectName?: string
  chatId?: string
  /** Loop run or job id (rails). */
  runId?: string
  /** A simulator/emulator Tapflow runs: its id (Shut down). */
  deviceId?: string
  /** The Test in Mobile Device that last launched an app on it: Open shows that app. */
  open?: DeviceOpenRun
  runaway?: RunawayProcess
}

export interface AppResourceCategory extends AppResourceTotals {
  id: AppResourceCategoryId
  items: AppResourceItem[]
}

/** `GET /api/resources`: what everything Specrails launched consumes right now. */
export interface AppResourcesSnapshot {
  measuredAt: number
  supported: boolean
  totals: AppResourceTotals
  categories: AppResourceCategory[]
  /** Oldest first; kept by the server only while the view is polled. */
  history?: ResourceSample[]
  /** Logical cores: every `cpuPercent` is a share of the whole machine (absent from older servers). */
  cpuCores?: number
}

export async function getAppResources(signal?: AbortSignal): Promise<AppResourcesSnapshot> {
  const body = await requestJson<AppResourcesSnapshot | null>(`${API_ORIGIN}/api/resources`, { signal })
  if (!body || !body.totals || !Array.isArray(body.categories)) throw new Error('Invalid resources snapshot')
  return body as AppResourcesSnapshot
}

/** Shuts down a simulator/emulator Tapflow runs (it boots again on the next mobile test). */
export async function shutdownResourceDevice(deviceId: string): Promise<void> {
  await requestJson(`${API_ORIGIN}/api/resources/devices/${encodeURIComponent(deviceId)}/shutdown`, { method: 'POST' })
}

/** Opens a device in its Specrails window, with the app its run launched (the main window opens it). */
export async function openResourceDevice(open: DeviceOpenRun): Promise<void> {
  await requestJson(`${API_ORIGIN}/api/projects/${encodeURIComponent(open.projectId)}/mobile-test/runs/${encodeURIComponent(open.runId)}/open-device`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform: open.platform }),
  })
}
