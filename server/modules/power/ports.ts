import type { InhibitorCommand, KeepAwakeMode, PowerSource } from './domain'

/** The live child that holds the assertion. */
export interface InhibitorProcess {
  pid: number | null
  /** Ask it to end: close its stdin (when tied) and signal it. Never throws. */
  stop(): void
  /** Called once when the child is gone (exit or spawn error). */
  onExit(listener: (detail: { code: number | null; signal: string | null; error?: string }) => void): void
}

/** Starts the assertion child. Throws when it cannot be started at all. */
export type InhibitorSpawner = (command: InhibitorCommand) => InhibitorProcess

export interface PowerTimers {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface PowerControllerDeps {
  platform: string
  serverPid: number
  spawn: InhibitorSpawner
  /** The setting, read each time the holders change. */
  mode: () => KeepAwakeMode
  /** Linux: whether `systemd-inhibit` can be run. */
  systemdInhibitAvailable?: () => boolean
  /** Current power source; `unknown` when it cannot be read. Never throws. */
  powerSource?: () => PowerSource
  systemRoot?: string
  timers?: PowerTimers
  log?: (line: string) => void
}
