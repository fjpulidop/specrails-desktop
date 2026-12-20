import type { InstallUsage } from './domain'

/** App-level key/value settings (`desktop_settings`). */
interface DisclosureSettingsStore {
  get(key: string): string | undefined
  set(key: string, value: string): void
}

/** Real usage, read on demand (counts only). */
export interface DisclosureUsageSource {
  /** Cheap: registered projects and missions, for the one-time baseline. */
  install(): { projects: number; missions: number }
  /** Per-project counts (Specs, chains, rails) and missions. */
  usage(): InstallUsage
}

export interface DisclosureDeps {
  settings: DisclosureSettingsStore
  usage: DisclosureUsageSource
}
