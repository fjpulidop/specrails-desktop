import type { SlotClassReading } from './domain'

/** Read-only view of Core's slot store, plus the one write the person may ask for. */
export interface SlotStore {
  /** Holders and tickets of `<root>/<scope>/<name>` (empty when the directory is missing). */
  readClass(scope: string, name: string): SlotClassReading
  /**
   * Free slot `slot` of `<scope>/<name>` if `pid` still holds it (the slot
   * directory is moved aside, checked again and removed; waiters are woken).
   */
  forceRelease(key: string, slot: number, pid: number): 'released' | 'not_found' | 'changed'
}

export interface RemovedSlotEntry {
  class: string
  kind: string
  slot?: number
  pid?: number
  label?: string
}

/** Core's `slot release --stale`: what dead processes left, judged by Core itself. */
export interface StaleSlotReleaser {
  releaseStale(): Promise<{ removed: RemovedSlotEntry[] }>
}
