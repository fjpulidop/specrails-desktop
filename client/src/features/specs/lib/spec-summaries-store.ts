// One summary per Spec of a project, shared by every surface that shows a Spec's
// state at a glance (board cards, the mission list's attention dot). Loaded once
// per project on first use and kept current by `spec_record_updated` frames
// (see hooks/useSpecSummaries.ts). No React here.

import { specApi } from './spec-record-api'
import type { SpecSummary } from './spec-record'

export type SpecSummaries = ReadonlyMap<number, SpecSummary>
interface Entry { summaries: SpecSummaries; loaded: boolean; loading: Promise<void> | null; listeners: Set<() => void> }

const EMPTY: SpecSummaries = new Map()
const entries = new Map<string, Entry>()

function entry(projectId: string): Entry {
  let found = entries.get(projectId)
  if (!found) { found = { summaries: EMPTY, loaded: false, loading: null, listeners: new Set() }; entries.set(projectId, found) }
  return found
}
let version = 0
const watchers = new Set<() => void>()
function publish(target: Entry, summaries: SpecSummaries): void {
  target.summaries = summaries
  version += 1
  for (const listener of target.listeners) listener()
  for (const watcher of watchers) watcher()
}

export const specSummariesStore = {
  read(projectId: string | null): SpecSummaries { return projectId ? entry(projectId).summaries : EMPTY },
  subscribe(projectId: string | null, listener: () => void): () => void {
    if (!projectId) return () => undefined
    const target = entry(projectId)
    target.listeners.add(listener)
    return () => { target.listeners.delete(listener) }
  },
  /** Loads a project's summaries unless they are loaded or loading. A failure leaves them empty and is retried by the next call. */
  ensure(projectId: string | null): Promise<void> {
    if (!projectId) return Promise.resolve()
    const target = entry(projectId)
    if (target.loaded) return Promise.resolve()
    return target.loading ??= specSummariesStore.reload(projectId)
  },
  reload(projectId: string): Promise<void> {
    const target = entry(projectId)
    const run = specApi.summaries(projectId).then((records) => {
      target.loaded = true
      publish(target, new Map(records.map((summary) => [summary.id, summary])))
    }, () => undefined).finally(() => { if (target.loading === run) target.loading = null })
    target.loading = run
    return run
  },
  /** A Spec changed: its summary replaces the one held. Returns the summary it replaced, when the project was loaded. */
  apply(projectId: string, summary: SpecSummary): SpecSummary | undefined {
    const target = entry(projectId)
    const previous = target.summaries.get(summary.id)
    if (!target.loaded) return undefined
    const next = new Map(target.summaries)
    next.set(summary.id, summary)
    publish(target, next)
    return previous
  },
  /** Hears every change in any project; `version` moves with each one. For surfaces that span projects (the mission list). */
  subscribeAll(listener: () => void): () => void { watchers.add(listener); return () => { watchers.delete(listener) } },
  version(): number { return version },
  /** Projects whose summaries are held (to refresh them after the connection comes back). */
  loadedProjects(): string[] { return [...entries].filter(([, value]) => value.loaded).map(([projectId]) => projectId) },
  /** Tests start from nothing. */
  reset(): void { entries.clear(); version += 1 },
}
