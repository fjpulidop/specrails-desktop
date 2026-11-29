/**
 * The app's own log on a simulator or emulator (OpenSpec change `add-mobile-app-logs`): one normalized entry shape
 * for iOS's unified log and Android's logcat, the crash record, and the queries the explorer and the agents run.
 * Pure: no process, file or clock here (the capture lives in `adapters/app-log-capture.ts`).
 */
import type { MobilePlatform } from './mobile-project'

/** Ordered from least to most severe; iOS has no warning level, Android no notice/fault (F and A map to fault). */
export const APP_LOG_LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'fault'] as const
export type AppLogLevel = typeof APP_LOG_LEVELS[number]

export interface AppLogEntry {
  /** Position in the session, from 0; stable, so a page or a "show in context" names an entry by it. */
  i: number
  /** Milliseconds since the epoch. */
  t: number
  l: AppLogLevel
  /** iOS `subsystem:category` (or the sender image when it has none), Android the logcat tag. */
  tag: string
  pid: number | null
  tid: number | null
  m: string
  /** The app's own entry (its subsystem or tag), as opposed to the frameworks running in its process. */
  own: boolean
  /** A line Specrails wrote: the app's lifecycle, a flow, the crash. */
  k?: 'marker' | 'crash'
}
export type AppLogEntryDraft = Omit<AppLogEntry, 'i'>

export interface AppCrashFrame { text: string; own: boolean }
export interface AppCrash {
  at: number
  /** "EXC_BREAKPOINT (SIGTRAP)", "java.lang.IllegalStateException". */
  title: string
  /** The message that explains it, when the platform gave one ("Fatal error: Index out of range"). */
  reason: string | null
  /** The crashing thread, top first; the app's own frames are marked. */
  frames: AppCrashFrame[]
  /** The crash entry in the session (`k: 'crash'`), to jump to. */
  entry: number | null
}

const MAX_MESSAGE = 16_000

// ── iOS: `log stream --style ndjson` ─────────────────────────────────────────

const IOS_LEVELS: Record<string, AppLogLevel> = { Debug: 'debug', Info: 'info', Default: 'notice', Error: 'error', Fault: 'fault' }

/**
 * The `log stream` predicate for one app on a simulator: its executable wherever the simulator installed it, without
 * the debug messages of Apple's own subsystems (~80 % of what a launch logs, measured on iOS 26.4) but with every
 * message of the app and its libraries, and Apple's info and above (a framework's error about the app stays).
 */
export function iosLogPredicate(app: { bundleName: string; executable: string }): string {
  const quoted = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return `processImagePath ENDSWITH ${quoted(`/${app.bundleName}/${app.executable}`)} AND (messageType != debug OR NOT subsystem BEGINSWITH "com.apple.")`
}

/** One NDJSON line of `log stream`; null for its header and for events that are not log messages. */
export function parseIosLogLine(line: string): AppLogEntryDraft | null {
  if (!line.startsWith('{')) return null
  let event: Record<string, unknown>
  try { event = JSON.parse(line) as Record<string, unknown> } catch { return null }
  if (event.eventType !== 'logEvent') return null
  const level = IOS_LEVELS[String(event.messageType)] ?? 'notice'
  const subsystem = typeof event.subsystem === 'string' ? event.subsystem : ''
  const category = typeof event.category === 'string' ? event.category : ''
  const senderPath = typeof event.senderImagePath === 'string' ? event.senderImagePath : ''
  const processPath = typeof event.processImagePath === 'string' ? event.processImagePath : ''
  const sender = senderPath.split('/').pop() ?? ''
  // The app's bundle (`…/Shop.app/`): its executable and the frameworks it embeds.
  const bundle = processPath.slice(0, processPath.lastIndexOf('/') + 1)
  const at = typeof event.timestamp === 'string' ? Date.parse(event.timestamp.replace(' ', 'T').replace(/(\.\d{3})\d*/, '$1').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : NaN
  return {
    t: Number.isFinite(at) ? at : 0,
    l: level,
    tag: subsystem ? (category ? `${subsystem}:${category}` : subsystem) : sender,
    pid: typeof event.processID === 'number' ? event.processID : null,
    tid: typeof event.threadID === 'number' ? event.threadID : null,
    m: String(event.eventMessage ?? '').slice(0, MAX_MESSAGE),
    // The app and its libraries: a subsystem that is not Apple's; without one (NSLog), code inside the app's bundle.
    own: subsystem ? !subsystem.startsWith('com.apple.') : Boolean(bundle) && senderPath.startsWith(bundle),
  }
}

// ── Android: `logcat -v epoch` ───────────────────────────────────────────────

const LOGCAT_LEVELS: Record<string, AppLogLevel> = { V: 'debug', D: 'debug', I: 'info', W: 'warning', E: 'error', F: 'fault', A: 'fault' }
/** Framework tags that log in every app's process; everything else in the app's uid is the app's own. */
const ANDROID_FRAMEWORK_TAGS = new Set([
  'ActivityThread', 'AndroidRuntime', 'Choreographer', 'OpenGLRenderer', 'EGL_emulation', 'HWUI', 'Gralloc4', 'gralloc4', 'libEGL',
  'ViewRootImpl', 'InputMethodManager', 'InsetsController', 'nativeloader', 'ziparchive', 'ApplicationLoaders', 'CompatibilityChangeReporter',
  'AppCompatDelegate', 'WindowOnBackDispatcher', 'ProfileInstaller', 'DesktopModeFlags', 'HostConnection', 'FrameEvents', 'Zygote',
  'linker', 'studio.deploy', 'ashmem', 'TrafficStats', 'NetworkSecurityConfig', 'ResourcesManager', 'ImeTracker', 'InteractionJankMonitor',
  'VRI', 'BLASTBufferQueue', 'AutofillManager', 'ContentCatcher', 'SurfaceView', 'TextInputLayout', 'Looper', 'ResourcesImpl',
  'GraphicsEnvironment', 'WindowManager', 'ActivityTaskManager', 'CoreBackPreview', 'ViewConfiguration', 'DisplayManager', 'ApkAssets',
  'AssetManager2', 'SurfaceComposerClient', 'BufferQueueProducer', 'InsetsSourceConsumer', 'AppIdleHistory', 'GFXSTREAM', 'Perf',
])

/**
 * The app's own line on Android: not a framework tag, and not ART's own messages, which carry the process name cut to
 * its last 15 characters ("etbrains.kmpapp" for com.jetbrains.kmpapp).
 */
export function androidLineIsOwn(tag: string, appPackage: string): boolean {
  return parseLogcatLine(`0.0 0 0 I ${tag}: x`)?.own !== false && !(tag.length >= 8 && appPackage.endsWith(tag))
}
const LOGCAT_LINE = /^\s*(\d+\.\d+)\s+(?:(\d+)\s+)?(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*: (.*)$/

/** One line of `logcat -v epoch` (with or without the uid column); null for its "--------- beginning of" separators. */
export function parseLogcatLine(line: string): AppLogEntryDraft | null {
  const match = LOGCAT_LINE.exec(line)
  if (!match) return null
  const [, seconds, , pid, tid, level, tag, message] = match
  const name = tag!.trim()
  return {
    t: Math.round(Number(seconds) * 1000),
    l: LOGCAT_LEVELS[level!] ?? 'info',
    tag: name,
    pid: Number(pid),
    tid: Number(tid),
    m: message!.slice(0, MAX_MESSAGE),
    own: !ANDROID_FRAMEWORK_TAGS.has(name) && !name.startsWith('androidx.') && !name.startsWith('chromium'),
  }
}

/**
 * Android's crash block: `AndroidRuntime` E lines from "FATAL EXCEPTION" on (Process, the exception, `at` frames,
 * "Caused by"). The cause, when there is one, is what explains the crash: it becomes the title.
 */
export function androidCrashFrom(lines: readonly AppLogEntry[], appPackage: string): AppCrash | null {
  const start = lines.findIndex((entry) => entry.tag === 'AndroidRuntime' && /FATAL EXCEPTION/.test(entry.m))
  if (start < 0) return null
  const block = lines.slice(start).filter((entry) => entry.tag === 'AndroidRuntime' && entry.pid === lines[start]!.pid).map((entry) => entry.m)
  const exceptions = block.filter((text) => /^(?:Caused by: )?[\w$.]+(?:Exception|Error|Throwable)\b/.test(text.trim()))
  const main = (exceptions.at(-1) ?? exceptions[0] ?? block[2] ?? 'Crash').trim().replace(/^Caused by: /, '')
  const colon = main.indexOf(': ')
  const frames = block.filter((text) => /^\s*at /.test(text)).slice(0, 40).map((text) => {
    const frame = text.trim().replace(/^at /, '')
    return { text: frame, own: frame.startsWith(`${appPackage}.`) || frame.startsWith(`${appPackage}/`) }
  })
  return { at: lines[start]!.t, title: colon > 0 ? main.slice(0, colon) : main, reason: colon > 0 ? main.slice(colon + 2) : null, frames, entry: lines[start]!.i }
}

// ── iOS crash report (`.ips`, macOS 12+ JSON) ────────────────────────────────

interface IpsFrame { imageIndex?: number; symbol?: string; symbolLocation?: number; imageOffset?: number; sourceFile?: string; sourceLine?: number }

/** The crash in a simulator `.ips` report (a JSON header line, then the JSON body); null when it is not one. */
export function parseIpsReport(text: string, app: { executable: string }): Omit<AppCrash, 'entry'> | null {
  const newline = text.indexOf('\n')
  if (newline < 0) return null
  let header: Record<string, unknown>, body: Record<string, unknown>
  try {
    header = JSON.parse(text.slice(0, newline)) as Record<string, unknown>
    body = JSON.parse(text.slice(newline + 1)) as Record<string, unknown>
  } catch { return null }
  const exception = (body.exception ?? {}) as { type?: string; signal?: string; subtype?: string }
  const termination = (body.termination ?? {}) as { indicator?: string; reasons?: string[] }
  const images = (Array.isArray(body.usedImages) ? body.usedImages : []) as Array<{ name?: string; path?: string }>
  const threads = (Array.isArray(body.threads) ? body.threads : []) as Array<{ triggered?: boolean; frames?: IpsFrame[] }>
  const faulting = typeof body.faultingThread === 'number' ? threads[body.faultingThread] : threads.find((thread) => thread.triggered)
  const asi = body.asi && typeof body.asi === 'object' ? Object.values(body.asi as Record<string, unknown>).flat().filter((value): value is string => typeof value === 'string') : []
  const reason = asi.find((value) => value.trim()) ?? termination.reasons?.find((value) => value.trim()) ?? termination.indicator ?? exception.subtype ?? null
  const frames = (faulting?.frames ?? []).slice(0, 40).map((frame) => {
    const image = images[frame.imageIndex ?? -1]?.name ?? '?'
    const where = frame.symbol ? `${frame.symbol}${frame.symbolLocation ? ` + ${frame.symbolLocation}` : ''}` : `0x${(frame.imageOffset ?? 0).toString(16)}`
    const source = frame.sourceFile ? ` (${frame.sourceFile}${frame.sourceLine ? `:${frame.sourceLine}` : ''})` : ''
    return { text: `${image}  ${where}${source}`, own: image === app.executable || image === `${app.executable}.debug.dylib` }
  })
  const at = typeof header.timestamp === 'string' ? Date.parse(header.timestamp.replace(' ', 'T').replace(/(\.\d{3})\d*/, '$1').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2')) : NaN
  return {
    at: Number.isFinite(at) ? at : 0,
    title: [exception.type, exception.signal ? `(${exception.signal})` : ''].filter(Boolean).join(' ') || 'Crash',
    reason: reason ? reason.trim().slice(0, 2000) : null,
    frames,
  }
}

/** The crashed process's pid in a `.ips` report (null when it does not say). */
export function ipsReportPid(text: string): number | null {
  try {
    const body = JSON.parse(text.slice(text.indexOf('\n') + 1)) as { pid?: unknown }
    return typeof body.pid === 'number' ? body.pid : null
  } catch { return null }
}

/** A reason that only names the signal or the termination namespace: the log usually says more. */
export const SIGNAL_ONLY = /^(?:Trace\/BPT trap|Segmentation fault|Abort trap|Bus error|Illegal instruction|Killed|Namespace SIGNAL|EXC_)/i
const LAST_WORDS = /Fatal error:|Precondition failed|Assertion failed|Terminating app due to uncaught exception|\*\*\* Terminating|Unexpectedly found nil|fatalError|Thread \d+: Fatal/i

/** What the crashed process said last about why (a Swift runtime error, an uncaught exception), if anything. */
export function crashReasonFromLog(entries: readonly AppLogEntry[], pid: number | null): string | null {
  for (let index = entries.length - 1, seen = 0; index >= 0 && seen < 60; index--) {
    const entry = entries[index]!
    if (entry.k || (pid !== null && entry.pid !== null && entry.pid !== pid)) continue
    seen++
    if (LAST_WORDS.test(entry.m)) {
      const text = entry.m.trim()
      const at = text.search(LAST_WORDS)
      return text.slice(at >= 0 ? at : 0).split('\n')[0]!.slice(0, 500)
    }
  }
  return null
}

/** The report belongs to this app's process (its name), not to another app or a system process. */
export function ipsReportIsFor(text: string, app: { executable: string; bundleId: string }): boolean {
  const newline = text.indexOf('\n')
  try {
    const header = JSON.parse(text.slice(0, newline)) as { app_name?: string; bundleID?: string; name?: string }
    return header.bundleID === app.bundleId || header.app_name === app.executable || header.name === app.executable
  } catch { return false }
}

// ── Queries ──────────────────────────────────────────────────────────────────

export interface AppLogFilter {
  /** Levels shown; absent or empty = all. */
  levels?: readonly AppLogLevel[]
  /** `app`: the app's own entries plus anything at error or above; `all`: the whole process. */
  scope?: 'app' | 'all'
  /** Case-insensitive text, or a regular expression when `regex`. */
  query?: string
  regex?: boolean
  /** Exact tag. */
  tag?: string
  /** Entries at or after this time (ms). */
  since?: number
}

const ALWAYS_SHOWN: ReadonlySet<AppLogLevel> = new Set(['error', 'fault'])

/** A matcher for `filter`, or an error naming what is wrong with its expression. */
export function appLogMatcher(filter: AppLogFilter): { ok: true; test: (entry: AppLogEntry) => boolean } | { ok: false; error: string } {
  let text: ((value: string) => boolean) | null = null
  const query = filter.query?.trim()
  if (query) {
    if (filter.regex) {
      try {
        const pattern = new RegExp(query, 'i')
        text = (value) => pattern.test(value)
      } catch (error) { return { ok: false, error: (error as Error).message } }
    } else {
      const needle = query.toLowerCase()
      text = (value) => value.toLowerCase().includes(needle)
    }
  }
  const levels = filter.levels?.length ? new Set(filter.levels) : null
  return {
    ok: true,
    test: (entry) => {
      // Markers and crashes always show: they are the timeline the rest is read against.
      if (entry.k) return !text || text(entry.m)
      if (levels && !levels.has(entry.l)) return false
      if (filter.scope === 'app' && !entry.own && !ALWAYS_SHOWN.has(entry.l)) return false
      if (filter.tag && entry.tag !== filter.tag) return false
      if (filter.since !== undefined && entry.t < filter.since) return false
      return !text || text(entry.m) || text(entry.tag)
    },
  }
}

export type AppLogCounts = Record<AppLogLevel, number>
export function emptyCounts(): AppLogCounts { return { debug: 0, info: 0, notice: 0, warning: 0, error: 0, fault: 0 } }

/** Counts per level and the most frequent tags, of the entries in `scope` (markers excluded). */
export function summarizeAppLog(entries: readonly AppLogEntry[], scope: 'app' | 'all' = 'all', topTags = 40): { counts: AppLogCounts; tags: Array<{ tag: string; count: number }> } {
  const counts = emptyCounts()
  const tags = new Map<string, number>()
  for (const entry of entries) {
    if (entry.k) continue
    if (scope === 'app' && !entry.own && !ALWAYS_SHOWN.has(entry.l)) continue
    counts[entry.l]++
    tags.set(entry.tag, (tags.get(entry.tag) ?? 0) + 1)
  }
  return { counts, tags: [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, topTags).map(([tag, count]) => ({ tag, count })) }
}

/** The same message with its numbers, ids and addresses blanked: the key errors are grouped by. */
export function messageShape(message: string): string {
  return message
    .replace(/0x[0-9a-f]+/gi, '<hex>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .slice(0, 300)
}

export interface AppLogGroup { level: AppLogLevel; tag: string; message: string; count: number; first: number; last: number; entry: number }

/** Errors and warnings (or `levels`) grouped by message shape, most frequent first: what an agent reads first. */
export function groupAppLog(entries: readonly AppLogEntry[], levels: readonly AppLogLevel[] = ['warning', 'error', 'fault'], limit = 20): AppLogGroup[] {
  const wanted = new Set(levels)
  const groups = new Map<string, AppLogGroup>()
  for (const entry of entries) {
    if (entry.k || !wanted.has(entry.l)) continue
    const key = `${entry.l}\u0000${entry.tag}\u0000${messageShape(entry.m)}`
    const group = groups.get(key)
    if (group) { group.count++; group.last = entry.t; group.entry = entry.i }
    else groups.set(key, { level: entry.l, tag: entry.tag, message: entry.m.slice(0, 500), count: 1, first: entry.t, last: entry.t, entry: entry.i })
  }
  const severity = (level: AppLogLevel) => APP_LOG_LEVELS.indexOf(level)
  return [...groups.values()].sort((a, b) => severity(b.level) - severity(a.level) || b.count - a.count).slice(0, limit)
}

/** One entry as a text line (copy, download, an agent's page). */
/** `YYYY-MM-DD HH:MM:SS.mmm` in this Mac's time zone: the person's, the explorer's and the agent's are one clock. */
export function localStamp(at: number): string {
  const date = new Date(at)
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function formatAppLogEntry(entry: AppLogEntry, platform: MobilePlatform): string {
  const at = localStamp(entry.t)
  if (entry.k) return `${at}  ── ${entry.m} ──`
  const level = { debug: 'D', info: 'I', notice: platform === 'ios' ? 'N' : 'I', warning: 'W', error: 'E', fault: 'F' }[entry.l]
  return `${at}  ${level}  ${entry.pid ?? '-'}/${entry.tid ?? '-'}  ${entry.tag}  ${entry.m}`
}

/** A crash as text (copy, an agent's answer). */
export function formatAppCrash(crash: AppCrash): string {
  return [crash.title, crash.reason, ...crash.frames.map((frame) => `${frame.own ? '→ ' : '  '}${frame.text}`)].filter(Boolean).join('\n')
}


/**
 * Lines of an app's redirected stdout/stderr (iOS console capture), from what was appended since the last read:
 * complete lines out, the unterminated tail kept for the next read. NSLog also writes to stderr when it is not
 * /dev/null, but its lines are already in the unified log: they are left out here.
 */
export function consoleLines(previous: string, chunk: string): { lines: string[]; rest: string } {
  const text = previous + chunk
  const parts = text.split('\n')
  const rest = parts.pop() ?? ''
  return { lines: parts.map((line) => line.replace(/\r$/, '')).filter((line) => line.trim() && !isNSLogEcho(line)), rest }
}

/** `2026-11-29 17:25:27.967 Probe[94848:270151264] message`: NSLog's own stderr echo. */
export function isNSLogEcho(line: string): boolean {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+ [^[]+\[\d+:\d+\] /.test(line)
}
