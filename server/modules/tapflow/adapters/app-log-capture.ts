/**
 * Records the launched app's log on its simulator or emulator (OpenSpec change `add-mobile-app-logs`).
 *
 * One session per launch, from just before Tapflow launches the app until the device goes down, another run on the
 * device supersedes it, or 4 hours pass. iOS: `log stream --style ndjson` in the simulator, scoped to the app's
 * executable (`iosLogPredicate`); Android: `logcat --uid` of the app's package, so a relaunch stays in the same log.
 * The app's process is followed every second: start, restart and close become markers, and a crash becomes a crash
 * record (iOS `.ips` report, Android `FATAL EXCEPTION` block).
 *
 * Storage: `<home>/.specrails/mobile-logs/<sessionId>/` with `meta.json` (owner project, run, device, app, crash) and
 * `log.ndjson` (one entry per line; rotated once to `log.1.ndjson` past `fileBytes`). Sessions are kept 7 days.
 * Live sessions also hold their last `memoryEntries` entries in memory for the explorer and the agents.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { consoleLines, androidCrashFrom, androidLineIsOwn, crashReasonFromLog, iosLogPredicate, ipsReportIsFor, ipsReportPid, parseIosLogLine, parseIpsReport, parseLogcatLine, SIGNAL_ONLY, type AppCrash, type AppLogEntry, type AppLogEntryDraft } from '../app-logs'
import type { MobilePlatform } from '../mobile-project'
import { aapt2Path, adbPath } from './android-toolchain'
import { runningEmulators } from './delivery'
import { resolveSpecrailsHome } from '../../../util/specrails-home'

export interface AppLogApp {
  /** iOS bundle id, Android package. */
  id: string
  /** What the person calls it: the `.app` name or the package's last part. */
  name: string
}
export interface AppLogSessionMeta {
  schemaVersion: 1
  sessionId: string
  projectId: string
  runId: string | null
  platform: MobilePlatform
  deviceId: string
  deviceName: string
  app: AppLogApp
  startedAt: number
  endedAt: number | null
  /** Why the capture stopped: the device went down, another run took the device, the time limit. */
  endReason: string | null
  crash: AppCrash | null
  /** Entries were dropped (the oldest beyond the rotation). */
  truncated: boolean
  /** iOS: the app was relaunched with its stdout/stderr captured (print() output), from this time. */
  consoleSince?: number | null
}
export interface AppLogSessionView { meta: AppLogSessionMeta; live: boolean; entries: readonly AppLogEntry[]; first: number }

/** A long-running process read line by line. */
export interface LineStream { onLine(listener: (line: string) => void): void; onExit(listener: () => void): void; kill(): void }
export type AppLogEvent = { type: 'changed' | 'crash' | 'ended'; meta: AppLogSessionMeta }

export interface AppLogCaptureDeps {
  /** How often captured console files (iOS stdout/stderr) are read. */
  consolePollMs?: number
  /** Parent of the session folders (default `<home>/.specrails/mobile-logs`). */
  root?: string
  now?: () => number
  stream?: (command: string, args: string[]) => LineStream
  exec?: (command: string, args: string[], timeoutMs: number) => Promise<string>
  /** Where macOS writes crash reports (simulator apps included). */
  crashReportsDir?: string
  pollMs?: number
  crashReportWaitMs?: number
  maxAgeMs?: number
  memoryEntries?: number
  fileBytes?: number
  keepMs?: number
  onEvent?: (event: AppLogEvent) => void
}

const DAY = 24 * 60 * 60 * 1000

export function defaultAppLogRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveSpecrailsHome(env.SPECRAILS_REGISTRY_HOME || undefined), '.specrails', 'mobile-logs')
}

function spawnLines(command: string, args: string[]): LineStream {
  const child: ChildProcess = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] })
  live.add(child)
  const lines = createInterface({ input: child.stdout! })
  const exits: Array<() => void> = []
  let exited = false
  const exit = () => { if (exited) return; exited = true; live.delete(child); for (const listener of exits) listener() }
  child.on('exit', exit)
  child.on('error', exit)
  return {
    onLine: (listener) => { lines.on('line', listener) },
    onExit: (listener) => { if (exited) listener(); else exits.push(listener) },
    kill: () => { try { child.kill('SIGTERM') } catch { /* gone */ } },
  }
}

function execText(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

/** Every capture process of this server: stopped when it exits, so none outlives it. */
const live = new Set<ChildProcess>()
process.once('exit', () => { for (const child of live) { try { child.kill('SIGTERM') } catch { /* gone */ } } })

/** Our `log stream` command line inside a simulator (an orphan of a server that died is recognised by it). */
const OUR_IOS_STREAM = /log stream --style ndjson --level debug --predicate processImagePath ENDSWITH /

interface LiveSession {
  meta: AppLogSessionMeta
  entries: AppLogEntry[]
  /** Index of `entries[0]` in the session. */
  first: number
  next: number
  /** The open `log.ndjson` (null when the disk refused: the session goes on in memory). */
  file: number | null
  bytes: number
  streams: LineStream[]
  timers: Array<ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>>
  appPid: number | null
  /** Android: the emulator's adb serial (the app's process is sampled through it). */
  serial: string | null
  /** iOS: the files the app's stdout/stderr go to, and how much of each was read. */
  console: { files: { stdout: string; stderr: string }; read: { stdout: number; stderr: number }; rest: { stdout: string; stderr: string } } | null
  ending: boolean
  /** Android: a FATAL EXCEPTION seen, collected for a moment before it becomes the crash. */
  pendingCrash: number | null
  /** Lifecycle markers in order: an exit is settled (crash or close) before the next start is written. */
  lifecycle: Promise<void>
  crashedPids: Set<number>
  /** Processes seen gone: a late line of theirs is not a restart. */
  exitedPids: Set<number>
}

export function createAppLogCapture(deps: AppLogCaptureDeps = {}) {
  const root = deps.root ?? defaultAppLogRoot()
  const now = deps.now ?? Date.now
  const stream = deps.stream ?? spawnLines
  const exec = deps.exec ?? execText
  const crashReportsDir = deps.crashReportsDir ?? path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports')
  const pollMs = deps.pollMs ?? 1_000
  const memoryEntries = deps.memoryEntries ?? 100_000
  const fileBytes = deps.fileBytes ?? 40 * 1024 * 1024
  const sessions = new Map<string, LiveSession>()
  const byDevice = new Map<string, string>()
  const lastChange = new Map<string, number>()
  let pruned = false

  const dirOf = (sessionId: string) => path.join(root, sessionId)
  const writeMeta = (meta: AppLogSessionMeta) => {
    try { fs.writeFileSync(path.join(dirOf(meta.sessionId), 'meta.json'), JSON.stringify(meta, null, 2), { mode: 0o600 }) } catch { /* best effort */ }
  }
  const emit = (type: AppLogEvent['type'], session: LiveSession) => {
    if (type === 'changed') {
      // The explorer polls; this only nudges a card (at most twice a second).
      const at = now()
      if (at - (lastChange.get(session.meta.sessionId) ?? 0) < 500) return
      lastChange.set(session.meta.sessionId, at)
    }
    try { deps.onEvent?.({ type, meta: session.meta }) } catch { /* observers cannot stop a capture */ }
  }

  const append = (session: LiveSession, draft: AppLogEntryDraft) => {
    const entry: AppLogEntry = { i: session.next++, ...draft }
    session.entries.push(entry)
    if (session.entries.length > memoryEntries) {
      const drop = Math.ceil(memoryEntries / 10)
      session.entries.splice(0, drop)
      session.first += drop
    }
    if (session.file !== null) {
      const line = JSON.stringify(entry) + '\n'
      // Synchronous and in order: a reader (or a crash right after) finds every line written so far.
      try { session.bytes += fs.writeSync(session.file, line) } catch { closeFile(session) }
      if (session.bytes > fileBytes) rotate(session)
    }
    emit('changed', session)
    return entry
  }
  const marker = (session: LiveSession, text: string, kind: 'marker' | 'crash' = 'marker', at = now(), pid: number | null = session.appPid) =>
    append(session, { t: at, l: kind === 'crash' ? 'fault' : 'notice', tag: 'Specrails', pid, tid: null, m: text, own: true, k: kind })

  const openFile = (sessionId: string): number | null => {
    try { return fs.openSync(path.join(dirOf(sessionId), 'log.ndjson'), 'a', 0o600) } catch { return null }
  }
  const closeFile = (session: LiveSession) => {
    if (session.file === null) return
    try { fs.closeSync(session.file) } catch { /* already closed */ }
    session.file = null
  }

  /** Past `fileBytes`: the current file becomes `log.1.ndjson` (an older one is dropped) and a new one starts. */
  const rotate = (session: LiveSession) => {
    const dir = dirOf(session.meta.sessionId)
    closeFile(session)
    try {
      const older = path.join(dir, 'log.1.ndjson')
      if (fs.existsSync(older)) { fs.rmSync(older); session.meta.truncated = true; writeMeta(session.meta) }
      fs.renameSync(path.join(dir, 'log.ndjson'), older)
    } catch { /* keep writing to a fresh file anyway */ }
    session.file = openFile(session.meta.sessionId)
    session.bytes = 0
  }

  const end = (session: LiveSession, reason: string) => {
    if (session.ending) return
    session.ending = true
    for (const timer of session.timers) clearInterval(timer as ReturnType<typeof setInterval>)
    for (const child of session.streams) child.kill()
    marker(session, reason)
    session.meta.endedAt = now()
    session.meta.endReason = reason
    closeFile(session)
    writeMeta(session.meta)
    if (byDevice.get(session.meta.deviceId) === session.meta.sessionId) byDevice.delete(session.meta.deviceId)
    emit('ended', session)
    // Readers still get it from disk; memory goes after a minute (a last poll of the explorer).
    const keep = setTimeout(() => { sessions.delete(session.meta.sessionId); lastChange.delete(session.meta.sessionId) }, 60_000)
    keep.unref?.()
  }

  /** The session's latest crash (a second crash of a relaunched app replaces the first; both stay in the log). */
  const recordCrash = (session: LiveSession, crash: Omit<AppCrash, 'entry'>, pid: number | null, at = now()) => {
    if (pid !== null && session.crashedPids.has(pid)) return
    if (pid !== null) session.crashedPids.add(pid)
    // A signal says little ("Trace/BPT trap: 5"); the process's last words usually say why ("Fatal error: …").
    const told = crashReasonFromLog(session.entries, pid)
    const reason = told && (!crash.reason || SIGNAL_ONLY.test(crash.reason)) ? told : crash.reason
    const entry = marker(session, `App crashed${pid ? ` (pid ${pid})` : ''}: ${crash.title}${reason ? ` — ${reason}` : ''}`, 'crash', at, pid)
    session.meta.crash = { ...crash, reason, at: crash.at || at, entry: entry.i }
    writeMeta(session.meta)
    emit('crash', session)
  }

  /**
   * The app's process came, went or changed. An exit is settled first (its crash report looked for, or "closed"),
   * then the next start is written, each with the time it was seen.
   */
  const onAppPid = (session: LiveSession, pid: number | null, findCrash: (pid: number) => Promise<Omit<AppCrash, 'entry'> | 'recorded' | null>) => {
    if (pid === session.appPid) return
    const previous = session.appPid
    if (previous) session.exitedPids.add(previous)
    session.appPid = pid
    const at = now()
    // A start is written at once (before the new process's lines); an exit once its crash report was looked for.
    if (pid && !session.ending) marker(session, `App started (pid ${pid})`, 'marker', at, pid)
    if (previous) {
      session.lifecycle = session.lifecycle.then(async () => {
        const crash = await findCrash(previous).catch(() => null)
        if (crash && crash !== 'recorded') recordCrash(session, crash, previous, at)
        else if (!crash && !session.ending) marker(session, `App closed (pid ${previous})`, 'marker', at, previous)
      }).catch(() => undefined)
    }
  }

  /** Our `log stream`s left in this simulator by a server that died (they would stream for nobody until it shuts down). */
  const sweepIosOrphans = async (udid: string) => {
    const table = await exec('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], 5_000).catch(() => '')
    const rows = table.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter((m): m is RegExpExecArray => Boolean(m))
    const launchd = new Set(rows.filter((m) => /launchd_sim /.test(m[3]!) && m[3]!.includes(`/Devices/${udid}/`)).map((m) => m[1]))
    const ours = new Set([...live].map((child) => String(child.pid)))
    for (const m of rows) if (launchd.has(m[2]) && OUR_IOS_STREAM.test(m[3]!) && !ours.has(m[1]!)) { try { process.kill(Number(m[1]), 'SIGTERM') } catch { /* gone */ } }
  }

  const startIos = async (session: LiveSession, artifactPath: string) => {
    const udid = session.meta.deviceId
    const plist = JSON.parse(await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(artifactPath, 'Info.plist')], 10_000)) as { CFBundleIdentifier?: string; CFBundleExecutable?: string }
    const bundleId = plist.CFBundleIdentifier, executable = plist.CFBundleExecutable
    if (!bundleId || !executable) throw new Error('The build has no bundle identifier or executable')
    const bundleName = path.basename(artifactPath)
    session.meta.app = { id: bundleId, name: bundleName.replace(/\.app$/, '') }
    await sweepIosOrphans(udid)
    const logs = stream('xcrun', ['simctl', 'spawn', udid, 'log', 'stream', '--style', 'ndjson', '--level', 'debug', '--predicate', iosLogPredicate({ bundleName, executable })])
    logs.onLine((line) => {
      const entry = parseIosLogLine(line)
      if (!entry) return
      // Every line of this stream is the app's process: a new pid is a (re)start, seen before the poll sees it.
      if (entry.pid && entry.pid !== session.appPid && !session.exitedPids.has(entry.pid)) onAppPid(session, entry.pid, findCrash)
      append(session, entry)
    })
    // `log stream` ends with the simulator: the device went down.
    logs.onExit(() => { if (!session.ending) end(session, 'The simulator shut down') })
    session.streams.push(logs)
    const suffix = `/${bundleName}/${executable}`
    const seenReports = new Set<string>()
    const findCrash = async (pid: number) => {
      const deadline = now() + (deps.crashReportWaitMs ?? 4_000)
      for (;;) {
        // The report is written a moment after the process is gone.
        let names: string[] = []
        try { names = fs.readdirSync(crashReportsDir).filter((name) => name.startsWith(`${executable}-`) && name.endsWith('.ips')) } catch { /* no folder */ }
        for (const name of names) {
          if (seenReports.has(name)) continue
          const file = path.join(crashReportsDir, name)
          let stat: fs.Stats
          try { stat = fs.statSync(file) } catch { continue }
          if (stat.mtimeMs < session.meta.startedAt - 1_000) { seenReports.add(name); continue }
          seenReports.add(name)
          const text = fs.readFileSync(file, 'utf8')
          if (!ipsReportIsFor(text, { executable, bundleId }) || !text.includes(udid)) continue
          // Another launch's report (a crash right after a relaunch) waits for its own process.
          const reported = ipsReportPid(text)
          if (reported !== null && reported !== pid) { seenReports.delete(name); continue }
          const crash = parseIpsReport(text, { executable })
          if (crash) return crash
        }
        if (now() >= deadline) return null
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    // Reports already there belong to earlier launches.
    try { for (const name of fs.readdirSync(crashReportsDir)) if (name.startsWith(`${executable}-`)) seenReports.add(name) } catch { /* none */ }
    const poll = async () => {
      if (session.ending) return
      const table = await exec('/bin/ps', ['-axww', '-o', 'pid=,command='], 5_000).catch(() => null)
      if (table === null || session.ending) return
      const row = table.split('\n').find((line) => line.includes(`/Devices/${udid}/`) && line.trimEnd().split(/\s+/).some((part) => part.endsWith(suffix)))
      onAppPid(session, row ? Number(row.trim().split(/\s+/)[0]) : null, findCrash)
    }
    let busy = false
    session.timers.push(setInterval(() => { if (busy) return; busy = true; void poll().finally(() => { busy = false }) }, pollMs))
  }

  const startAndroid = async (session: LiveSession, artifactPath: string) => {
    const avd = session.meta.deviceId.replace(/^avd:/, '')
    const serial = (await runningEmulators((args, timeoutMs) => exec(adbPath(), args, timeoutMs))).find((emulator) => emulator.name === avd)?.serial
    if (!serial) throw new Error(`The emulator ${avd} is not running`)
    session.serial = serial
    const aapt2 = aapt2Path()
    if (!aapt2) throw new Error('No aapt2 in the Android SDK build-tools')
    const pkg = (await exec(aapt2, ['dump', 'packagename', artifactPath], 15_000)).trim().split('\n')[0]!.trim()
    if (!pkg) throw new Error('The APK has no package name')
    session.meta.app = { id: pkg, name: pkg.split('.').pop() ?? pkg }
    const adb = (args: string[], timeoutMs = 10_000) => exec(adbPath(), ['-s', serial, ...args], timeoutMs)
    const listed = await adb(['shell', 'pm', 'list', 'packages', '-U', pkg])
    const uid = new RegExp(`package:${pkg.replace(/\./g, '\\.')} uid:(\\d+)`).exec(listed)?.[1]
    if (!uid) throw new Error(`${pkg} is not installed on ${avd}`)
    const from = session.meta.startedAt - 2_000
    const logs = stream(adbPath(), ['-s', serial, 'logcat', '-v', 'epoch', `--uid=${uid}`, '-T', `${(from / 1000).toFixed(3)}`])
    logs.onLine((line) => {
      const draft = parseLogcatLine(line)
      if (!draft || draft.t < from) return
      draft.own = androidLineIsOwn(draft.tag, pkg)
      const entry = append(session, draft)
      // The crash block follows FATAL EXCEPTION within milliseconds: wait a moment for all of it.
      if (entry.tag === 'AndroidRuntime' && /FATAL EXCEPTION/.test(entry.m) && session.pendingCrash === null) {
        session.pendingCrash = entry.i
        const timer = setTimeout(() => {
          const startAt = session.pendingCrash!
          session.pendingCrash = null
          const crashed = session.entries.filter((candidate) => candidate.i >= startAt)
          const crash = androidCrashFrom(crashed, pkg)
          if (crash) recordCrash(session, { at: crash.at, title: crash.title, reason: crash.reason, frames: crash.frames }, crashed[0]?.pid ?? null, crash.at)
        }, 1_500)
        session.timers.push(timer)
      }
    })
    logs.onExit(() => { if (!session.ending) end(session, 'The emulator shut down') })
    session.streams.push(logs)
    const poll = async () => {
      if (session.ending) return
      const out = await adb(['shell', 'pidof', pkg], 5_000).catch((err: Error & { code?: number }) => (err.code === 1 ? '' : null))
      if (out === null || session.ending) return
      const pid = Number(out.trim().split(/\s+/)[0]) || null
      // Android's crash comes from the log itself (FATAL EXCEPTION): the exit waits for it a moment.
      onAppPid(session, pid, async (gone) => {
        for (let waited = 0; waited < 2_500; waited += 250) {
          if (session.crashedPids.has(gone)) return 'recorded'
          if (session.pendingCrash === null && waited >= 500) break
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
        return session.crashedPids.has(gone) ? 'recorded' : null
      })
    }
    let busy = false
    session.timers.push(setInterval(() => { if (busy) return; busy = true; void poll().finally(() => { busy = false }) }, pollMs))
  }

  /** Sessions older than `keepMs` (7 days), never a live one. */
  const prune = () => {
    pruned = true
    let names: string[] = []
    try { names = fs.readdirSync(root) } catch { return }
    for (const name of names) {
      if (sessions.has(name)) continue
      try {
        const stat = fs.statSync(path.join(root, name))
        if (now() - stat.mtimeMs > (deps.keepMs ?? 7 * DAY)) fs.rmSync(path.join(root, name), { recursive: true, force: true })
      } catch { /* gone */ }
    }
  }

  /** The session's console files (created empty: simctl appends) and the poll that reads them into entries. */
  const consoleLaunchOf = (session: LiveSession): { args: string[]; env: Record<string, string> } => {
    if (!session.console) {
      const dir = dirOf(session.meta.sessionId)
      const files = { stdout: path.join(dir, 'console.out'), stderr: path.join(dir, 'console.err') }
      session.console = { files, read: { stdout: 0, stderr: 0 }, rest: { stdout: '', stderr: '' } }
      const poll = setInterval(() => readConsole(session), deps.consolePollMs ?? 400)
      poll.unref?.()
      session.timers.push(poll)
    }
    for (const stream of ['stdout', 'stderr'] as const) {
      try { fs.writeFileSync(session.console.files[stream], '', { mode: 0o600 }) } catch { /* the launch says */ }
      session.console.read[stream] = 0
      session.console.rest[stream] = ''
    }
    return { args: [`--stdout=${session.console.files.stdout}`, `--stderr=${session.console.files.stderr}`], env: { SIMCTL_CHILD_NSUnbufferedIO: 'YES' } }
  }

  const readConsole = (session: LiveSession) => {
    const console = session.console
    if (!console || session.ending) return
    for (const stream of ['stdout', 'stderr'] as const) {
      let size = 0
      try { size = fs.statSync(console.files[stream]).size } catch { continue }
      if (size < console.read[stream]) console.read[stream] = 0
      if (size === console.read[stream]) continue
      const fd = fs.openSync(console.files[stream], 'r')
      try {
        const length = Math.min(size - console.read[stream], 1024 * 1024)
        const buffer = Buffer.alloc(length)
        fs.readSync(fd, buffer, 0, length, console.read[stream])
        console.read[stream] += length
        const { lines, rest } = consoleLines(console.rest[stream], buffer.toString('utf8'))
        console.rest[stream] = rest.length > 16_384 ? '' : rest
        for (const line of lines) append(session, { t: now(), l: stream === 'stderr' ? 'notice' : 'info', tag: stream, pid: session.appPid, tid: null, m: line, own: true })
      } finally { fs.closeSync(fd) }
    }
  }

  const launchWithConsole = (udid: string, bundleId: string, launch: { args: string[]; env: Record<string, string> }) => new Promise<{ ok: true } | { ok: false; error: string }>((resolve) => {
    execFile('/usr/bin/xcrun', ['simctl', 'launch', '--terminate-running-process', ...launch.args, udid, bundleId], { timeout: 60_000, env: { ...process.env, ...launch.env } }, (error, _stdout, stderr) => {
      resolve(error ? { ok: false, error: `The relaunch failed: ${String(stderr || error.message).trim().split('\n').slice(-1)[0]}` } : { ok: true })
    })
  })

  const readMeta = (sessionId: string): AppLogSessionMeta | null => {
    if (!/^[0-9a-f-]{36}$/.test(sessionId)) return null
    try { return JSON.parse(fs.readFileSync(path.join(dirOf(sessionId), 'meta.json'), 'utf8')) as AppLogSessionMeta } catch { return null }
  }

  return {
    /**
     * Starts recording the app at `artifactPath` on the device, just before it is launched. Never fails a delivery:
     * a capture that cannot start returns null (and says why to `log`).
     */
    async start(input: { projectId: string; runId: string | null; platform: MobilePlatform; deviceId: string; deviceName: string; artifactPath: string; log?: (line: string) => void }): Promise<AppLogSessionMeta | null> {
      if (!pruned) prune()
      const previous = byDevice.get(input.deviceId)
      if (previous && sessions.get(previous)) end(sessions.get(previous)!, 'A new run on this device')
      const sessionId = crypto.randomUUID()
      const meta: AppLogSessionMeta = {
        schemaVersion: 1, sessionId, projectId: input.projectId, runId: input.runId, platform: input.platform, deviceId: input.deviceId, deviceName: input.deviceName,
        app: { id: '', name: '' }, startedAt: now(), endedAt: null, endReason: null, crash: null, truncated: false,
      }
      const session: LiveSession = { meta, entries: [], first: 0, next: 0, file: null, bytes: 0, streams: [], timers: [], appPid: null, serial: null, console: null, ending: false, pendingCrash: null, lifecycle: Promise.resolve(), crashedPids: new Set(), exitedPids: new Set() }
      try {
        fs.mkdirSync(dirOf(sessionId), { recursive: true, mode: 0o700 })
        if (input.platform === 'ios') await startIos(session, input.artifactPath)
        else await startAndroid(session, input.artifactPath)
      } catch (error) {
        for (const child of session.streams) child.kill()
        for (const timer of session.timers) clearInterval(timer as ReturnType<typeof setInterval>)
        fs.rmSync(dirOf(sessionId), { recursive: true, force: true })
        input.log?.(`App logs are not recorded for this run: ${(error as Error).message.split('\n')[0]}`)
        return null
      }
      session.file = openFile(sessionId)
      writeMeta(meta)
      sessions.set(sessionId, session)
      byDevice.set(input.deviceId, sessionId)
      marker(session, `Recording ${meta.app.name}'s log on ${input.deviceName}`)
      const limit = setTimeout(() => end(session, 'Stopped after 4 hours'), deps.maxAgeMs ?? 4 * 60 * 60 * 1000)
      limit.unref?.()
      session.timers.push(limit)
      return meta
    },

    /** A line in the device's live session (a flow starting or ending); false when nothing records the device. */
    mark(deviceId: string, text: string): boolean {
      const session = sessions.get(byDevice.get(deviceId) ?? '')
      if (!session || session.ending) return false
      marker(session, text)
      return true
    },

    /**
     * iOS: relaunches the app with its stdout and stderr going to the session (print() never reaches the unified log),
     * unbuffered as Xcode runs it (`NSUnbufferedIO`). Later relaunches through `consoleLaunch` keep capturing.
     */
    async captureConsole(deviceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
      const session = sessions.get(byDevice.get(deviceId) ?? '')
      if (!session || session.ending) return { ok: false, error: 'No live app log on this device: run Test in Mobile Device again.' }
      if (session.meta.platform !== 'ios') return { ok: false, error: 'Android already writes System.out (println) to logcat: it is in the app log.' }
      if (!session.meta.app.id) return { ok: false, error: 'The app\'s bundle identifier is not known.' }
      const launch = consoleLaunchOf(session)
      const out = await launchWithConsole(deviceId, session.meta.app.id, launch)
      if (!out.ok) return out
      if (!session.meta.consoleSince) { session.meta.consoleSince = now(); writeMeta(session.meta) }
      marker(session, 'Relaunched with its console captured: print() output (stdout) and stderr now appear here')
      return { ok: true }
    },

    /** iOS: what a relaunch adds to keep capturing the console (simctl arguments and env), or null when not capturing. */
    consoleLaunch(deviceId: string): { args: string[]; env: Record<string, string> } | null {
      const session = sessions.get(byDevice.get(deviceId) ?? '')
      if (!session || session.ending || !session.console) return null
      return consoleLaunchOf(session)
    },

    /** The app the device's live session follows: its process now (null between launches) and where to reach it. */
    appOn(deviceId: string): { sessionId: string; platform: MobilePlatform; appId: string; pid: number | null; serial: string | null } | null {
      const session = sessions.get(byDevice.get(deviceId) ?? '')
      return session && !session.ending ? { sessionId: session.meta.sessionId, platform: session.meta.platform, appId: session.meta.app.id, pid: session.appPid, serial: session.serial } : null
    },

    /** The live session on a device and its next entry index (a flow's excerpt reads from there). */
    liveOn(deviceId: string): { sessionId: string; next: number } | null {
      const session = sessions.get(byDevice.get(deviceId) ?? '')
      return session && !session.ending ? { sessionId: session.meta.sessionId, next: session.next } : null
    },

    /** A session (live from memory, ended from disk, at most `memoryEntries` of its newest entries). */
    read(sessionId: string): AppLogSessionView | null {
      const session = sessions.get(sessionId)
      if (session) return { meta: session.meta, live: !session.ending, entries: session.entries, first: session.first }
      const meta = readMeta(sessionId)
      if (!meta) return null
      const entries: AppLogEntry[] = []
      for (const name of ['log.1.ndjson', 'log.ndjson']) {
        let text = ''
        try { text = fs.readFileSync(path.join(dirOf(sessionId), name), 'utf8') } catch { continue }
        for (const line of text.split('\n')) {
          if (!line) continue
          try { entries.push(JSON.parse(line) as AppLogEntry) } catch { /* a torn last line */ }
        }
      }
      const kept = entries.length > memoryEntries ? entries.slice(-memoryEntries) : entries
      // A session whose server died never got its end: it is over all the same.
      return { meta: meta.endedAt ? meta : { ...meta, endedAt: kept.at(-1)?.t ?? meta.startedAt, endReason: meta.endReason ?? 'Specrails stopped' }, live: false, entries: kept, first: kept[0]?.i ?? 0 }
    },

    meta: (sessionId: string): AppLogSessionMeta | null => sessions.get(sessionId)?.meta ?? readMeta(sessionId),

    stop(sessionId: string, reason = 'Stopped'): void {
      const session = sessions.get(sessionId)
      if (session) end(session, reason)
    },
    stopAll(reason = 'Specrails stopped'): void { for (const session of [...sessions.values()]) end(session, reason) },
    prune,
  }
}
export type AppLogCapture = ReturnType<typeof createAppLogCapture>
