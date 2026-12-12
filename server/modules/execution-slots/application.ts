import {
  SlotReleaseError,
  projectClassState,
  type DeclaredSlotClass,
  type SlotClassView,
  type SlotLivenessProbes,
  type SlotReleaseRequest,
  type SlotsSnapshot,
} from './domain'
import type { RemovedSlotEntry, SlotStore, StaleSlotReleaser } from './ports'

export interface ExecutionSlotsUseCaseDeps {
  /** The active Core advertises `slots`. */
  available(): boolean
  /** Classes the loaded projects declare, with the ids of the projects declaring each. */
  declared(): Array<DeclaredSlotClass & { projects: string[] }>
  store: SlotStore
  probes: SlotLivenessProbes
  stale: StaleSlotReleaser
}

export type SlotReleaseResult =
  | { mode: 'stale'; removed: RemovedSlotEntry[] }
  | { mode: 'force'; class: string; slot: number; pid: number; label: string | null; released: true }

/** What a release would do, for the confirmation the person gives first. */
export interface SlotReleasePreview {
  mode: SlotReleaseRequest['mode']
  /** Force: the holder that loses its slot (its command keeps running). */
  holder?: { class: string; slot: number; pid: number; label: string | null; since: string | null }
  /** Stale: holders and waiters whose process is gone. */
  stale?: Array<{ class: string; kind: 'holder' | 'waiter'; slot?: number; pid?: number; label: string | null }>
}

/** Status and release, over a store bound by the composition. */
export function createExecutionSlotsUseCases(deps: ExecutionSlotsUseCaseDeps) {
  function snapshot(): SlotsSnapshot {
    if (!deps.available()) return { available: false, classes: [] }
    const classes = deps.declared().map((entry): SlotClassView => {
      const reading = deps.store.readClass(entry.scope, entry.name)
      return {
        key: entry.key, scope: entry.scope, name: entry.name,
        capacity: reading.declaration?.capacity ?? null,
        ...(reading.declaration?.maxWaitSec !== undefined ? { maxWaitSec: reading.declaration.maxWaitSec } : {}),
        declared: reading.declaration !== null,
        projects: [...entry.projects],
        ...projectClassState(reading, deps.probes),
      }
    })
    return { available: true, classes }
  }

  function preview(request: SlotReleaseRequest): SlotReleasePreview {
    const current = snapshot()
    if (!current.available) throw new SlotReleaseError('The installed Core does not support execution slots', 'unavailable')
    if (request.mode === 'stale') {
      const stale = current.classes.flatMap((entry) => [
        ...entry.holders.filter((holder) => holder.state === 'stale').map((holder) => ({ class: entry.key, kind: 'holder' as const, slot: holder.slot, ...(holder.pid ? { pid: holder.pid } : {}), label: holder.label ?? null })),
        ...entry.queue.filter((waiter) => waiter.state === 'stale').map((waiter) => ({ class: entry.key, kind: 'waiter' as const, pid: waiter.pid, label: waiter.label ?? null })),
      ])
      return { mode: 'stale', stale }
    }
    const entry = current.classes.find((candidate) => candidate.key === request.key)
    if (!entry) throw new SlotReleaseError(`No declared slot class ${request.key}`, 'not_found')
    const holder = entry.holders.find((candidate) => candidate.slot === request.slot && candidate.pid === request.pid)
    if (!holder) throw new SlotReleaseError(`Slot ${request.slot} of ${request.key} is not held by pid ${request.pid}`, 'not_found')
    return { mode: 'force', holder: { class: entry.key, slot: holder.slot, pid: request.pid, label: holder.label ?? null, since: holder.since ?? null } }
  }

  async function release(request: SlotReleaseRequest): Promise<SlotReleaseResult> {
    const planned = preview(request)
    if (!request.confirmed) throw new SlotReleaseError('Releasing slots needs the person\'s confirmation (confirmed: true)', 'confirmation_required')
    if (request.mode === 'stale') return { mode: 'stale', removed: (await deps.stale.releaseStale()).removed }
    const outcome = deps.store.forceRelease(request.key, request.slot, request.pid)
    if (outcome === 'not_found') throw new SlotReleaseError(`Slot ${request.slot} of ${request.key} is already free`, 'not_found')
    if (outcome === 'changed') throw new SlotReleaseError(`Slot ${request.slot} of ${request.key} changed hands; look again`, 'changed')
    return { mode: 'force', class: request.key, slot: request.slot, pid: request.pid, label: planned.holder?.label ?? null, released: true }
  }

  return { snapshot, preview, release }
}

export type ExecutionSlotsUseCases = ReturnType<typeof createExecutionSlotsUseCases>
