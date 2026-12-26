/**
 * What this window knows of the cloud: read once from `GET /api/cloud`, then kept by every
 * answer of its routes and by the `desktop.cloud` message. While the feature is switched off
 * (the server says so, or has no such route) it is `CLOUD_OFF` and nobody asks again. It is of
 * the app, never of a project. No React here (see hooks/useCloud.ts).
 */
import { API_ORIGIN } from '../../../lib/origin'
import type { CloudView } from './types'

export const CLOUD_OFF: CloudView = {
  enabled: false, session: 'out', account: null, computers: [], left: [], approvers: [], recovery: { exists: false }, untrusted: [],
  profiles: [], active: 'local', projects: [], orders: { ready: false, from: [], sent: [] }, opening: null, builds: [], conflicts: [], recent: [],
}

export interface CloudStore {
  get(): CloudView
  subscribe(listener: () => void): () => void
  /** The first read, once per window. */
  ready(): Promise<void>
  /** The connection is back: what was said meanwhile is gone, so it is read again (never when switched off). */
  reconnected(): Promise<void>
  /** A view that came with an answer or a message. Anything else is ignored. */
  apply(raw: unknown): void
  /** Back to never read (tests). */
  reset(): void
}

function readView(raw: unknown): CloudView | null {
  const view = raw as Partial<CloudView> | null | undefined
  if (typeof view?.enabled !== 'boolean') return null
  return view.enabled ? { ...CLOUD_OFF, ...view } : CLOUD_OFF
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)
/**
 * The next view with every part that says the same being the same object as before, and the
 * same view when nothing differs. A message comes with every round of the cloud: what reads
 * one part is drawn again only when that part changes.
 */
function keepingParts(before: CloudView, next: CloudView): CloudView {
  if (!next.enabled) return next
  const parts = [...new Set([...Object.keys(before), ...Object.keys(next)])] as Array<keyof CloudView>
  const changed = parts.filter((part) => !same(before[part], next[part]))
  if (!changed.length) return before
  return { ...next, ...Object.fromEntries(parts.filter((part) => part in next && !changed.includes(part)).map((part) => [part, before[part]])) }
}

export function createCloudStore(fetchImpl: () => typeof fetch = () => fetch): CloudStore {
  let view = CLOUD_OFF
  let answered = false
  let applied: unknown = null
  let revision = 0
  let inflight: Promise<void> | null = null
  const listeners = new Set<() => void>()

  const set = (said: CloudView): void => {
    answered = true
    revision++
    const next = keepingParts(view, said)
    if (next === view) return
    view = next
    for (const listener of listeners) listener()
  }
  const load = (): Promise<void> => inflight ??= (async () => {
    const asked = revision
    try {
      const response = await fetchImpl()(`${API_ORIGIN}/api/cloud`)
      if (!response.ok && response.status !== 404) return
      const body = response.ok ? await response.json() as { cloud?: unknown } | null : null
      // A message that arrived while this was on its way is newer.
      if (asked === revision) set(readView(body?.cloud ?? body) ?? CLOUD_OFF)
    } catch {
      // No answer (Specrails is still starting): asked again when the connection is up.
    } finally { inflight = null }
  })()

  return {
    get: () => view,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    ready: () => (answered ? Promise.resolve() : load()),
    reconnected: () => (answered && !view.enabled ? Promise.resolve() : load()),
    apply(raw) {
      // The same message reaches every place of the window that listens.
      const next = raw === applied ? null : readView(raw)
      if (!next) return
      applied = raw
      set(next)
    },
    reset() { answered = false; applied = null; inflight = null; set(CLOUD_OFF); answered = false },
  }
}

/** The app's store (each window has its own JS realm, so one per window). */
export const cloudStore = createCloudStore()
