/**
 * Reading app log sessions (OpenSpec change `add-mobile-app-logs`): pages for the explorer and the agents, the
 * download, the sessions of a run. A session is only ever read through the project that owns it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { appLogMatcher, formatAppCrash, formatAppLogEntry, groupAppLog, summarizeAppLog, APP_LOG_LEVELS, type AppLogEntry, type AppLogFilter, type AppLogLevel } from '../app-logs'
import type { AppLogCapture, AppLogSessionMeta, AppLogSessionView } from './app-log-capture'
import { defaultAppLogRoot } from './app-log-capture'

export interface AppLogPageRequest extends AppLogFilter {
  /** Entries before this index (scrolling up). */
  before?: number
  /** Entries after this index (a live tail's next poll). */
  after?: number
  /** Entries around this index ("show in context"). */
  around?: number
  limit?: number
}

export type AppLogSessionSummary = Pick<AppLogSessionMeta, 'sessionId' | 'runId' | 'platform' | 'deviceId' | 'deviceName' | 'app' | 'startedAt' | 'endedAt' | 'endReason' | 'crash' | 'truncated'> & { live: boolean; consoleSince: number | null }

export interface AppLogPage {
  session: AppLogSessionSummary
  /** Per level in the chosen scope, whatever the other filters: the chips' numbers. */
  counts: Record<AppLogLevel, number>
  tags: Array<{ tag: string; count: number }>
  /** Entries matching every filter. */
  matched: number
  entries: AppLogEntry[]
  /** More matching entries before the first / after the last returned. */
  hasBefore: boolean
  hasAfter: boolean
  /** The session's first entry still held (older ones were rotated away) and its next index. */
  first: number
  next: number
}

export type AppLogResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

const MAX_LIMIT = 2_000
const levelsOf = (value: unknown): AppLogLevel[] | undefined => {
  const list = Array.isArray(value) ? value : typeof value === 'string' && value ? value.split(',') : []
  const levels = list.filter((level): level is AppLogLevel => (APP_LOG_LEVELS as readonly string[]).includes(String(level)))
  return levels.length ? levels : undefined
}
const intOf = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
}

/** A page request from query parameters or tool arguments (unknown values dropped). */
export function appLogPageRequest(input: Record<string, unknown>): AppLogPageRequest {
  return {
    levels: levelsOf(input.levels),
    scope: input.scope === 'all' ? 'all' : 'app',
    ...(typeof input.query === 'string' && input.query.trim() ? { query: input.query.slice(0, 500) } : {}),
    ...(input.regex === true || input.regex === 'true' || input.regex === '1' ? { regex: true } : {}),
    ...(typeof input.tag === 'string' && input.tag ? { tag: input.tag.slice(0, 300) } : {}),
    ...(intOf(input.since) !== undefined ? { since: intOf(input.since) } : {}),
    ...(intOf(input.before) !== undefined ? { before: intOf(input.before) } : {}),
    ...(intOf(input.after) !== undefined ? { after: intOf(input.after) } : {}),
    ...(intOf(input.around) !== undefined ? { around: intOf(input.around) } : {}),
    ...(intOf(input.limit) !== undefined ? { limit: intOf(input.limit) } : {}),
  }
}

export function createAppLogsService(capture: Pick<AppLogCapture, 'read' | 'meta'> & Partial<Pick<AppLogCapture, 'captureConsole'>>, root: string = defaultAppLogRoot()) {
  /** Ended sessions are immutable: the last few read stay parsed. */
  const cache = new Map<string, AppLogSessionView>()
  const view = (projectId: string, sessionId: string): AppLogResult<AppLogSessionView> => {
    const meta = capture.meta(sessionId)
    // Another project's session is as absent as a missing one.
    if (!meta || meta.projectId !== projectId) return { ok: false, status: 404, error: 'App log session not found' }
    const cached = cache.get(sessionId)
    if (cached) return { ok: true, value: cached }
    const read = capture.read(sessionId)
    if (!read) return { ok: false, status: 404, error: 'App log session not found' }
    if (!read.live) {
      cache.set(sessionId, read)
      while (cache.size > 3) cache.delete(cache.keys().next().value!)
    }
    return { ok: true, value: read }
  }
  const summary = (read: AppLogSessionView): AppLogSessionSummary => {
    const { sessionId, runId, platform, deviceId, deviceName, app, startedAt, endedAt, endReason, crash, truncated } = read.meta
    return { sessionId, runId, platform, deviceId, deviceName, app, startedAt, endedAt, endReason, crash, truncated, live: read.live, consoleSince: read.meta.consoleSince ?? null }
  }

  return {
    /** iOS: relaunches the session's app with its console captured (print()). Only a live session of this project. */
    async captureConsole(projectId: string, sessionId: string): Promise<AppLogResult<{ capturing: true }>> {
      const meta = capture.meta(sessionId)
      if (!meta || meta.projectId !== projectId) return { ok: false, status: 404, error: 'App log session not found' }
      if (meta.endedAt) return { ok: false, status: 409, error: 'This app log has ended: run Test in Mobile Device again.' }
      const outcome = capture.captureConsole ? await capture.captureConsole(meta.deviceId) : { ok: false as const, error: 'Console capture is not available.' }
      return outcome.ok ? { ok: true, value: { capturing: true } } : { ok: false, status: 409, error: outcome.error }
    },
    summary(projectId: string, sessionId: string): AppLogResult<AppLogSessionSummary & { counts: Record<AppLogLevel, number> }> {
      const read = view(projectId, sessionId)
      if (!read.ok) return read
      return { ok: true, value: { ...summary(read.value), counts: summarizeAppLog(read.value.entries, 'app', 0).counts } }
    },

    page(projectId: string, sessionId: string, request: AppLogPageRequest): AppLogResult<AppLogPage> {
      const read = view(projectId, sessionId)
      if (!read.ok) return read
      const matcher = appLogMatcher(request)
      if (!matcher.ok) return { ok: false, status: 400, error: `Invalid regular expression: ${matcher.error}` }
      const { entries } = read.value
      const limit = Math.max(1, Math.min(MAX_LIMIT, request.limit ?? 500))
      const { counts, tags } = summarizeAppLog(entries, request.scope ?? 'app')
      const matching = entries.filter(matcher.test)
      let start: number, stop: number
      if (request.around !== undefined) {
        const at = matching.findIndex((entry) => entry.i >= request.around!)
        const center = at < 0 ? matching.length - 1 : at
        start = Math.max(0, center - Math.floor(limit / 2)); stop = Math.min(matching.length, start + limit)
      } else if (request.after !== undefined) {
        start = matching.findIndex((entry) => entry.i > request.after!)
        if (start < 0) start = matching.length
        stop = Math.min(matching.length, start + limit)
      } else {
        const end = request.before !== undefined ? (() => { const index = matching.findIndex((entry) => entry.i >= request.before!); return index < 0 ? matching.length : index })() : matching.length
        stop = end; start = Math.max(0, end - limit)
      }
      const last = entries.at(-1)
      return {
        ok: true,
        value: {
          session: summary(read.value), counts, tags, matched: matching.length, entries: matching.slice(start, stop),
          hasBefore: start > 0, hasAfter: stop < matching.length, first: read.value.first, next: last ? last.i + 1 : read.value.first,
        },
      }
    },

    /** What an agent reads first: counts, the crash, errors and warnings grouped by message, the newest lines. */
    digest(projectId: string, sessionId: string, request: AppLogPageRequest & { tail?: number } = {}): AppLogResult<{ session: AppLogSessionSummary; counts: Record<AppLogLevel, number>; crash: string | null; groups: ReturnType<typeof groupAppLog>; tail: string[] }> {
      const read = view(projectId, sessionId)
      if (!read.ok) return read
      const { entries } = read.value
      const inScope = (entry: AppLogEntry) => request.scope === 'all' || entry.own || entry.l === 'error' || entry.l === 'fault'
      const scoped = entries.filter((entry) => !entry.k && inScope(entry))
      const platform = read.value.meta.platform
      const tail = entries.filter((entry) => entry.k || inScope(entry)).slice(-(request.tail ?? 15)).map((entry) => formatAppLogEntry(entry, platform))
      return {
        ok: true,
        value: { session: summary(read.value), counts: summarizeAppLog(entries, request.scope ?? 'app', 0).counts, crash: read.value.meta.crash ? formatAppCrash(read.value.meta.crash) : null, groups: groupAppLog(scoped), tail },
      }
    },

    /** The whole session as text (every entry on disk, not only those held in memory). */
    download(projectId: string, sessionId: string): AppLogResult<{ filename: string; text: string }> {
      const meta = capture.meta(sessionId)
      if (!meta || meta.projectId !== projectId) return { ok: false, status: 404, error: 'App log session not found' }
      const lines: string[] = [`# ${meta.app.name} (${meta.app.id}) on ${meta.deviceName}, ${new Date(meta.startedAt).toISOString()}`]
      if (meta.crash) lines.push('#', '# Crash', ...formatAppCrash(meta.crash).split('\n').map((line) => `#   ${line}`))
      for (const name of ['log.1.ndjson', 'log.ndjson']) {
        let text = ''
        try { text = fs.readFileSync(path.join(root, sessionId, name), 'utf8') } catch { continue }
        for (const line of text.split('\n')) {
          if (!line) continue
          try { lines.push(formatAppLogEntry(JSON.parse(line) as AppLogEntry, meta.platform)) } catch { /* torn line */ }
        }
      }
      const stamp = new Date(meta.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-')
      return { ok: true, value: { filename: `${meta.app.name || 'app'}-${meta.platform}-${stamp}.log`, text: lines.join('\n') + '\n' } }
    },
  }
}
export type AppLogsService = ReturnType<typeof createAppLogsService>
