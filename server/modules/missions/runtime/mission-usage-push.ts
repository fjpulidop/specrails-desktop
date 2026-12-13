import type { DbInstance } from '../../../db'
import { missionUsage, type MissionUsage } from '../../accounting/runtime/mission-usage'

/** At most one `agent_usage` per mission per interval: a busy mission reports many sub-agent updates a second. */
export const USAGE_PUSH_INTERVAL_MS = 1_000

export interface UsagePushDeps {
  db: DbInstance
  broadcast: (message: { type: 'agent_usage'; conversationId: string; usage: MissionUsage; timestamp: string }) => void
  intervalMs?: number
  /** Test seam. */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  now?: () => number
}

/**
 * Pushes a mission's consumption summary (`missionUsage`, default limit) when
 * what it reads changes: the first change of a quiet mission goes out at once,
 * later ones are coalesced into one push per interval (trailing, so the last
 * state is always sent). Never throws into the projection.
 */
export function createUsagePush(deps: UsagePushDeps) {
  const interval = deps.intervalMs ?? USAGE_PUSH_INTERVAL_MS
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => { const handle = setTimeout(fn, ms); handle.unref?.(); return handle })
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const now = deps.now ?? Date.now
  const lastSent = new Map<string, number>()
  const pending = new Map<string, unknown>()
  let disposed = false

  function send(conversationId: string): void {
    pending.delete(conversationId)
    if (disposed) return
    lastSent.set(conversationId, now())
    try {
      const usage = missionUsage(deps.db, { conversationId })
      deps.broadcast({ type: 'agent_usage', conversationId, usage, timestamp: new Date().toISOString() })
    } catch (error) {
      console.warn(`[agent-usage] not pushed (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  return {
    touch(conversationId: string): void {
      if (disposed || pending.has(conversationId)) return
      const wait = Math.max(0, (lastSent.get(conversationId) ?? -Infinity) + interval - now())
      if (wait === 0) { send(conversationId); return }
      pending.set(conversationId, setTimer(() => send(conversationId), wait))
    },
    forget(conversationId: string): void {
      const handle = pending.get(conversationId)
      if (handle !== undefined) clearTimer(handle)
      pending.delete(conversationId)
      lastSent.delete(conversationId)
    },
    dispose(): void {
      disposed = true
      for (const handle of pending.values()) clearTimer(handle)
      pending.clear()
    },
  }
}

export type UsagePush = ReturnType<typeof createUsagePush>
