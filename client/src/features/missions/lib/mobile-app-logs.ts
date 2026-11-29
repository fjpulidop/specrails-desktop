// The app's log on a simulator or emulator (OpenSpec change `add-mobile-app-logs`), as the log explorer reads it.
// Server: server/modules/tapflow/adapters/app-logs-service.ts (`/mobile-test/logs/:sessionId`).
import { API_ORIGIN } from '../../../lib/origin'

export type AppLogLevel = 'debug' | 'info' | 'notice' | 'warning' | 'error' | 'fault'
export interface AppLogEntry { i: number; t: number; l: AppLogLevel; tag: string; pid: number | null; tid: number | null; m: string; own: boolean; k?: 'marker' | 'crash' }
export interface AppCrash { at: number; title: string; reason: string | null; frames: Array<{ text: string; own: boolean }>; entry: number | null }
export interface AppLogSession {
  sessionId: string
  runId: string | null
  platform: 'ios' | 'android'
  deviceId: string
  deviceName: string
  app: { id: string; name: string }
  startedAt: number
  endedAt: number | null
  endReason: string | null
  crash: AppCrash | null
  truncated: boolean
  live: boolean
  /** iOS: print() output is captured since then (null: not captured). */
  consoleSince?: number | null
}
export interface AppLogPage {
  session: AppLogSession
  counts: Record<AppLogLevel, number>
  tags: Array<{ tag: string; count: number }>
  matched: number
  entries: AppLogEntry[]
  hasBefore: boolean
  hasAfter: boolean
  first: number
  next: number
}
export interface AppLogQuery {
  levels: AppLogLevel[]
  scope: 'app' | 'all'
  query: string
  regex: boolean
  tag: string
}
export type AppLogCursor = { before: number } | { after: number } | { around: number } | null

/** The explorer's level chips: Info gathers iOS's info and default ("notice") messages. */
export const LEVEL_CHIPS = [
  { id: 'debug', levels: ['debug'] },
  { id: 'info', levels: ['info', 'notice'] },
  { id: 'warning', levels: ['warning'] },
  { id: 'error', levels: ['error'] },
  { id: 'fault', levels: ['fault'] },
] as const satisfies ReadonlyArray<{ id: string; levels: readonly AppLogLevel[] }>
export type LevelChip = typeof LEVEL_CHIPS[number]['id']

export const DEFAULT_QUERY: AppLogQuery = { levels: [], scope: 'app', query: '', regex: false, tag: '' }

/** The levels of the chips that are on (none on, or all on, = every level). */
export function levelsFor(chips: ReadonlySet<LevelChip>): AppLogLevel[] {
  if (!chips.size || chips.size === LEVEL_CHIPS.length) return []
  return LEVEL_CHIPS.filter((chip) => chips.has(chip.id)).flatMap((chip) => [...chip.levels])
}
export function chipOf(level: AppLogLevel): LevelChip {
  return level === 'notice' ? 'info' : level
}
export function chipCount(counts: Record<AppLogLevel, number> | undefined, chip: LevelChip): number {
  if (!counts) return 0
  return LEVEL_CHIPS.find((candidate) => candidate.id === chip)!.levels.reduce((sum, level) => sum + (counts[level] ?? 0), 0)
}

const base = (projectId: string, sessionId: string) => `${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/logs/${encodeURIComponent(sessionId)}`

export function appLogDownloadUrl(projectId: string, sessionId: string): string {
  return `${base(projectId, sessionId)}/download`
}

/** One page of a session: the tail, older entries, newer ones (a live poll) or those around one entry. */
export async function fetchAppLogPage(projectId: string, sessionId: string, query: AppLogQuery, cursor: AppLogCursor, limit: number, signal?: AbortSignal): Promise<{ ok: true; page: AppLogPage } | { ok: false; status: number; error: string }> {
  const params = new URLSearchParams({ scope: query.scope, limit: String(limit) })
  if (query.levels.length) params.set('levels', query.levels.join(','))
  if (query.query.trim()) params.set('query', query.query.trim())
  if (query.regex) params.set('regex', '1')
  if (query.tag) params.set('tag', query.tag)
  if (cursor) for (const [key, value] of Object.entries(cursor)) params.set(key, String(value))
  try {
    const res = await fetch(`${base(projectId, sessionId)}?${params}`, { signal })
    const body = await res.json().catch(() => ({})) as AppLogPage & { error?: string }
    return res.ok ? { ok: true, page: body } : { ok: false, status: res.status, error: body.error ?? '' }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return { ok: false, status: 0, error: '' }
  }
}

/** A session's summary (status, crash, counts) for a card, or null. */
/** iOS: relaunches the app with its print() output captured into this log; the reason when it could not. */
export async function captureAppConsole(projectId: string, sessionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(projectId)}/mobile-test/logs/${encodeURIComponent(sessionId)}/console`, { method: 'POST' })
    const body = await res.json().catch(() => ({})) as { error?: string }
    return res.ok ? { ok: true } : { ok: false, error: body.error ?? '' }
  } catch { return { ok: false, error: '' } }
}

export async function fetchAppLogSummary(projectId: string, sessionId: string): Promise<(AppLogSession & { counts: Record<AppLogLevel, number> }) | null> {
  try {
    const res = await fetch(`${base(projectId, sessionId)}/summary`)
    return res.ok ? await res.json() as AppLogSession & { counts: Record<AppLogLevel, number> } : null
  } catch { return null }
}

/** Newer entries after the ones held (a poll), without duplicates; older ones dropped past `max`. */
export function appendEntries(held: readonly AppLogEntry[], incoming: readonly AppLogEntry[], max: number): { entries: AppLogEntry[]; dropped: number } {
  const last = held[held.length - 1]?.i ?? -1
  const fresh = incoming.filter((entry) => entry.i > last)
  const entries = held.concat(fresh)
  const dropped = Math.max(0, entries.length - max)
  return { entries: dropped ? entries.slice(dropped) : entries, dropped }
}

/** Older entries before the ones held (scrolling up). */
export function prependEntries(held: readonly AppLogEntry[], incoming: readonly AppLogEntry[]): AppLogEntry[] {
  const first = held[0]?.i ?? Number.POSITIVE_INFINITY
  return incoming.filter((entry) => entry.i < first).concat(held)
}

/** `text` cut into plain and matching parts (case-insensitive text, or the regular expression), for highlighting. */
export function matchParts(text: string, query: string, regex: boolean): Array<{ text: string; match: boolean }> {
  const needle = query.trim()
  if (!needle) return [{ text, match: false }]
  let pattern: RegExp
  try { pattern = new RegExp(regex ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') } catch { return [{ text, match: false }] }
  const parts: Array<{ text: string; match: boolean }> = []
  let at = 0
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) break
    if (found.index! > at) parts.push({ text: text.slice(at, found.index), match: false })
    parts.push({ text: found[0], match: true })
    at = found.index! + found[0].length
    if (parts.length > 200) break
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false })
  return parts.length ? parts : [{ text, match: false }]
}

/** `HH:MM:SS.mmm` in the person's time zone. */
export function clockTime(at: number): string {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** Entries as text (copy of what is shown). */
export function formatEntries(entries: readonly AppLogEntry[]): string {
  const letter: Record<AppLogLevel, string> = { debug: 'D', info: 'I', notice: 'N', warning: 'W', error: 'E', fault: 'F' }
  return entries.map((entry) => entry.k ? `${clockTime(entry.t)}  ── ${entry.m} ──` : `${clockTime(entry.t)}  ${letter[entry.l]}  ${entry.tag}  ${entry.m}`).join('\n')
}

export function formatCrash(crash: AppCrash): string {
  return [crash.title, crash.reason, ...crash.frames.map((frame) => `${frame.own ? '→ ' : '  '}${frame.text}`)].filter(Boolean).join('\n')
}

/**
 * A session changed on the server (`mobile_logs.changed | crash | ended`), re-emitted on the window by the mission
 * chat's WebSocket handler, for the run card's crash badge.
 */
export const APP_LOGS_EVENT = 'specrails:mobile-logs'
export interface AppLogsEventDetail { projectId: string; sessionId: string; type: 'changed' | 'crash' | 'ended' }
export function emitAppLogsEvent(detail: AppLogsEventDetail): void {
  try { window.dispatchEvent(new CustomEvent<AppLogsEventDetail>(APP_LOGS_EVENT, { detail })) } catch { /* no window */ }
}
