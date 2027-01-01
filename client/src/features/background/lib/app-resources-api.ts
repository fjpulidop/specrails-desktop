import { API_ORIGIN } from '../../../lib/origin'
import { requestJson } from '../../../lib/api-response'
import type { ResourceSample } from './mission-resources-api'

export type AppResourceCategoryId = 'missions' | 'background' | 'terminals' | 'agent-cli' | 'mcp' | 'git' | 'other' | 'server'

interface AppResourceTotals {
  cpuPercent: number
  /** Memory in RAM. */
  memoryBytes: number
  processCount: number
}

export interface AppResourceItem extends AppResourceTotals {
  label: string
  projectId?: string
  projectName?: string
  chatId?: string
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
