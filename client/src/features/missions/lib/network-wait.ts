/**
 * A mission waiting for its provider's network (server mission-network-wait.ts):
 * the `mission-network-wait` system rows it leaves in the history, and the live
 * wait the card reads and controls.
 */
import { API_ORIGIN } from '../../../lib/origin'

export type NetworkWaitStatus = 'lost' | 'resumed' | 'expired' | 'cancelled'

export interface NetworkWaitRow {
  kind: 'mission-network-wait'
  status: NetworkWaitStatus
  /** The outage: the live wait with this key is the one the card controls. */
  key: string
  provider: string
  reason: string | null
  /** Who resumed (`network`: it came back; `person`) or cancelled (`person`, `stop`). */
  by: string | null
  minutes: number | null
  at: string | null
}

export interface NetworkWait {
  key: string
  since: string
  deadline: string
  provider: string
  reason: string
  mode: 'auto' | 'retry_once' | 'manual'
  paused: boolean
  nextProbeAt: string | null
  probes: number
  resumes: number
  queued: number
}

export type NetworkWaitAction = 'resume' | 'pause' | 'wait' | 'cancel'

const STATUSES: readonly NetworkWaitStatus[] = ['lost', 'resumed', 'expired', 'cancelled']
const str = (value: unknown): string | null => typeof value === 'string' && value ? value : null

export function parseNetworkWaitRow(content: string): NetworkWaitRow | null {
  if (!content.startsWith('{')) return null
  try {
    const value = JSON.parse(content) as Record<string, unknown>
    if (value?.kind !== 'mission-network-wait' || !STATUSES.includes(value.status as NetworkWaitStatus) || typeof value.key !== 'string') return null
    return {
      kind: 'mission-network-wait',
      status: value.status as NetworkWaitStatus,
      key: value.key,
      provider: str(value.provider) ?? '',
      reason: str(value.reason),
      by: str(value.by),
      minutes: typeof value.minutes === 'number' && Number.isFinite(value.minutes) ? value.minutes : null,
      at: str(value.at),
    }
  } catch { return null }
}

/**
 * The ids of each outage's last `lost` row: a resume that failed the same way leaves
 * another one after its turn, and the live card belongs there (the earlier ones are
 * history lines).
 */
export function latestLostRowIds(messages: ReadonlyArray<{ id: string; role: string; content: string }>): Set<string> {
  const latest = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== 'system') continue
    const row = parseNetworkWaitRow(message.content)
    if (row?.status === 'lost') latest.set(row.key, message.id)
  }
  return new Set(latest.values())
}

export function parseNetworkWait(value: unknown): NetworkWait | null {
  if (!value || typeof value !== 'object') return null
  const wait = value as Record<string, unknown>
  if (typeof wait.key !== 'string' || typeof wait.since !== 'string' || typeof wait.deadline !== 'string') return null
  return {
    key: wait.key,
    since: wait.since,
    deadline: wait.deadline,
    provider: str(wait.provider) ?? '',
    reason: str(wait.reason) ?? '',
    mode: wait.mode === 'auto' || wait.mode === 'retry_once' ? wait.mode : 'manual',
    paused: wait.paused === true,
    nextProbeAt: str(wait.nextProbeAt),
    probes: typeof wait.probes === 'number' ? wait.probes : 0,
    resumes: typeof wait.resumes === 'number' ? wait.resumes : 0,
    queued: typeof wait.queued === 'number' ? wait.queued : 0,
  }
}

const base = (conversationId: string) => `${API_ORIGIN}/api/agent/conversations/${encodeURIComponent(conversationId)}/network-wait`

export async function getNetworkWait(conversationId: string, signal?: AbortSignal): Promise<NetworkWait | null> {
  const response = await fetch(base(conversationId), { signal })
  if (!response.ok) return null
  const body = await response.json() as { wait?: unknown }
  return parseNetworkWait(body.wait)
}

/** The person's move on the wait; returns the wait after it (null: the mission no longer waits). */
export async function controlNetworkWait(conversationId: string, action: NetworkWaitAction): Promise<NetworkWait | null> {
  const response = await fetch(base(conversationId), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
  const body = await response.json().catch(() => null) as { wait?: unknown; error?: string } | null
  if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`)
  return parseNetworkWait(body?.wait)
}
