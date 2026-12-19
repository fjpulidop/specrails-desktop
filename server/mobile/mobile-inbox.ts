import type { DbInstance } from '../db'
import { getDesktopSetting, setDesktopSetting } from '../desktop-db'
import type { InboxItem } from '../modules/inbox'

/**
 * The app-wide Snooze / Done record shared by the surfaces without local
 * storage: the paired phone and MCP clients (`specrails_inbox`,
 * `specrails_overview`). The phone reaches the inbox only through MCP v2
 * (`POST /v1/mcp/specrails_inbox`) and acts on an item through its offers
 * (`specrails_inbox(act)`), the same calls and rules as any client.
 */

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

// ── Server-side Snooze / Done ───────────────────────────────────────────────
//
// The desktop inbox keeps Snooze / Done per viewer (localStorage). Remote
// surfaces (the paired phone, MCP clients) have no such storage, so they share
// one app-wide record here (`desktop_settings` key `inbox_dismissals`): Done
// hides an item while its `version` is unchanged (a new state re-arms it), a
// snooze hides it until `until`. Pure state over the inbox's own ids and
// versions; the read-model itself never changes.

export const INBOX_DISMISSALS_KEY = 'inbox_dismissals'
/** Upper bound of stored dismissals (oldest dropped first). */
export const MAX_INBOX_DISMISSALS = 500
const MAX_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000

interface InboxDismissal {
  /** `done`: hidden while the version is unchanged; `snooze`: hidden until `until`. */
  kind: 'done' | 'snooze'
  version: string
  until: string | null
  at: string
}

type InboxDismissals = Record<string, InboxDismissal>

const ITEM_ID = /^[A-Za-z0-9_-]{1,64}:[a-z]{1,16}:[A-Za-z0-9:._-]{1,160}$/

function isInboxItemId(value: unknown): value is string {
  return typeof value === 'string' && ITEM_ID.test(value)
}

/** The stored dismissals; a missing or corrupt record reads as none. */
export function readInboxDismissals(db: DbInstance): InboxDismissals {
  try {
    const raw = getDesktopSetting(db, INBOX_DISMISSALS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    const out: InboxDismissals = {}
    for (const [id, value] of Object.entries(record(parsed))) {
      const entry = record(value)
      if (!isInboxItemId(id) || (entry.kind !== 'done' && entry.kind !== 'snooze') || typeof entry.version !== 'string' || typeof entry.at !== 'string') continue
      out[id] = { kind: entry.kind, version: entry.version, until: typeof entry.until === 'string' ? entry.until : null, at: entry.at }
    }
    return out
  } catch {
    return {}
  }
}

function writeInboxDismissals(db: DbInstance, dismissals: InboxDismissals): void {
  const entries = Object.entries(dismissals).sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, MAX_INBOX_DISMISSALS)
  setDesktopSetting(db, INBOX_DISMISSALS_KEY, JSON.stringify(Object.fromEntries(entries)))
}

/** Whether a stored dismissal still hides an item at `version`, now. */
export function dismissalHides(dismissal: InboxDismissal | undefined, version: string, now: Date = new Date()): boolean {
  if (!dismissal) return false
  if (dismissal.kind === 'done') return dismissal.version === version
  const until = dismissal.until ? Date.parse(dismissal.until) : Number.NaN
  return Number.isFinite(until) && until > now.getTime()
}

/** Store Done (or a snooze until an instant, at most 30 days ahead) for one item at its current version. */
export function dismissInboxItem(db: DbInstance, input: { itemId: string; version: string; until?: string | null }, now: Date = new Date()): InboxDismissal {
  if (!isInboxItemId(input.itemId)) throw new RangeError('Invalid inbox item id')
  let until: string | null = null
  if (input.until !== undefined && input.until !== null) {
    const at = Date.parse(input.until)
    if (!Number.isFinite(at) || at <= now.getTime()) throw new RangeError('until must be a future time')
    until = new Date(Math.min(at, now.getTime() + MAX_SNOOZE_MS)).toISOString()
  }
  const dismissal: InboxDismissal = { kind: until ? 'snooze' : 'done', version: String(input.version).slice(0, 400), until, at: now.toISOString() }
  writeInboxDismissals(db, { ...readInboxDismissals(db), [input.itemId]: dismissal })
  return dismissal
}

/** Bring a dismissed item back. True when something was removed. */
export function restoreInboxItem(db: DbInstance, itemId: string): boolean {
  const current = readInboxDismissals(db)
  if (!current[itemId]) return false
  delete current[itemId]
  writeInboxDismissals(db, current)
  return true
}

/**
 * Split items into visible and hidden. Dismissals of items that are gone, or
 * that no longer hide anything (a lapsed snooze, a Done whose version moved),
 * are pruned when `prune` is set, so the record never grows without bound.
 */
export function applyInboxDismissals<T extends Pick<InboxItem, 'id' | 'version'>>(db: DbInstance, items: readonly T[], options: { now?: Date; prune?: boolean } = {}): { visible: T[]; hidden: Array<T & { dismissed: InboxDismissal }> } {
  const now = options.now ?? new Date()
  const dismissals = readInboxDismissals(db)
  const visible: T[] = []
  const hidden: Array<T & { dismissed: InboxDismissal }> = []
  for (const item of items) {
    const dismissal = dismissals[item.id]
    if (dismissalHides(dismissal, item.version, now)) hidden.push({ ...item, dismissed: dismissal! })
    else visible.push(item)
  }
  if (options.prune) {
    const live = new Set(hidden.map((item) => item.id))
    const kept = Object.fromEntries(Object.entries(dismissals).filter(([id]) => live.has(id)))
    if (Object.keys(kept).length !== Object.keys(dismissals).length) {
      try { writeInboxDismissals(db, kept) } catch { /* pruning is best-effort */ }
    }
  }
  return { visible, hidden }
}
