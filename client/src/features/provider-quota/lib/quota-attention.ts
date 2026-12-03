/**
 * Quota escalations → attention events (category `budget`). Pure: given the
 * previous and current views and what was already announced, which providers
 * just crossed into a worse level (≥80 %, ≥90 %, refused).
 *
 * Announced once per usage period, like other apps' usage banners: the
 * status-bar chip shows the level all along, the toast only marks the
 * crossing. An "episode" is the provider's limiting window and the hour its
 * reset falls in (providers recompute the reset each read, so the exact
 * second drifts); within one episode a level is announced once, even when the
 * reading flaps (80 % → unknown → 80 %), across missions and app restarts.
 */
import type { ProviderQuota, QuotaLevel } from './types'

const RANK: Record<QuotaLevel, number> = { unknown: 0, ok: 0, warning: 1, critical: 2, rejected: 3 }
const HOUR_MS = 3_600_000

export interface QuotaEscalation { providerId: string; level: Exclude<QuotaLevel, 'unknown' | 'ok'>; key: string; episode: string; until: number | null; quota: ProviderQuota }

/** The highest level already announced per `<provider>|<episode>`. */
export type AnnouncedQuotaLevels = ReadonlyMap<string, number>

/** A reset timestamp to the start of its hour (UTC), or `open` when unknown. */
function resetHour(iso: string | null | undefined): { label: string; until: number | null } {
  const at = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(at)) return { label: 'open', until: null }
  const hour = Math.floor(at / HOUR_MS) * HOUR_MS
  return { label: new Date(hour).toISOString().slice(0, 13), until: hour + HOUR_MS }
}

/** The usage period a level belongs to (refusals: until the refusal lifts). */
export function quotaEpisode(quota: ProviderQuota): { episode: string; until: number | null } {
  if (quota.level === 'rejected') {
    const reset = resetHour(quota.rejectedUntil)
    return { episode: `rejected:${reset.label}`, until: reset.until }
  }
  const window = quota.windows.find((item) => item.id === quota.windowId)
  const reset = resetHour(window?.resetsAt)
  return { episode: `${quota.windowId ?? 'window'}:${reset.label}`, until: reset.until }
}

export const announcementKey = (providerId: string, episode: string): string => `${providerId}|${episode}`

export function quotaEscalations(previous: readonly ProviderQuota[], current: readonly ProviderQuota[], announced: AnnouncedQuotaLevels = new Map()): QuotaEscalation[] {
  return current.flatMap((quota) => {
    const rank = RANK[quota.level]
    if (rank === 0) return []
    const before = previous.find((item) => item.providerId === quota.providerId)
    if (before && RANK[before.level] >= rank) return []
    const { episode, until } = quotaEpisode(quota)
    if ((announced.get(announcementKey(quota.providerId, episode)) ?? 0) >= rank) return []
    return [{ providerId: quota.providerId, level: quota.level as QuotaEscalation['level'], key: `quota:${quota.providerId}:${quota.level}:${episode}`, episode, until, quota }]
  })
}

// ─── What was announced, kept across missions and restarts ───────────────────

const STORAGE_KEY = 'specrails-desktop:quota-announced'
/** Episodes without a known reset are forgotten after a week. */
const OPEN_EPISODE_MS = 7 * 24 * HOUR_MS

interface StoredAnnouncement { rank: number; until: number }

function readStored(now: number): Record<string, StoredAnnouncement> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, StoredAnnouncement>
    return Object.fromEntries(Object.entries(raw).filter(([, entry]) => entry && typeof entry.rank === 'number' && typeof entry.until === 'number' && entry.until > now))
  } catch {
    return {}
  }
}

/** The levels already announced for episodes that have not reset yet. */
export function loadAnnouncedQuotaLevels(now: number = Date.now()): Map<string, number> {
  return new Map(Object.entries(readStored(now)).map(([key, entry]) => [key, entry.rank]))
}

/** Remembers an announced level until its episode resets (expired ones are dropped). */
export function rememberQuotaAnnouncement(escalation: QuotaEscalation, now: number = Date.now()): void {
  const stored = readStored(now)
  const key = announcementKey(escalation.providerId, escalation.episode)
  stored[key] = { rank: Math.max(RANK[escalation.level], stored[key]?.rank ?? 0), until: escalation.until ?? now + OPEN_EPISODE_MS }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(stored)) } catch { /* private mode / quota: the in-memory dedupe still holds */ }
}
