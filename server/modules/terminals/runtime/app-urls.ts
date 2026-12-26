import net from 'node:net'
import os from 'node:os'
import { getBackgroundProcessLogs, type BackgroundProcess, type BackgroundProcessLogSnapshot } from '../../../transient-children'
import { appUrlsFromLines, isPrivateIPv4, type AppUrls } from '../domain/app-urls'
import { noteAdvertisedUrl } from './listening-ports'

export type { AppUrls } from '../domain/app-urls'

/** Statuses whose announced URLs are still served. */
const LIVE_STATUSES = new Set<BackgroundProcess['status']>(['starting', 'running'])
/** Dev servers announce their URL early but may re-announce after a restart. */
const SCAN_LIMIT = 2000
const MAX_MEMO_ENTRIES = 256

interface AppUrlDeps {
  logs(process: BackgroundProcess): BackgroundProcessLogSnapshot | null
  lanAddresses(): string[]
  /** A process announced a new address (the port scan rescans on its next read). */
  onAdvertised?(): void
}

/** This machine's private IPv4 addresses (Wi-Fi/Ethernet and VPNs such as Tailscale). */
function lanIPv4Addresses(): string[] {
  const addresses: string[] = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address)) addresses.push(entry.address)
    }
  }
  return addresses
}

const defaultDeps: AppUrlDeps = {
  logs: (process) => getBackgroundProcessLogs(process.pid, { projectId: process.projectId, processId: process.processId, limit: SCAN_LIMIT }),
  lanAddresses: lanIPv4Addresses,
  onAdvertised: noteAdvertisedUrl,
}

/**
 * Attaches `appUrls` to a running process: the addresses its own output
 * announced, so Desktop and the Companion can offer them as links that open in
 * the device's browser. Derived on read and never persisted; finished or
 * recovered processes get none. A memo keyed on the log tail keeps repeated
 * reads cheap.
 */
export function createAppUrlResolver(deps: AppUrlDeps = defaultDeps): (process: BackgroundProcess) => BackgroundProcess {
  const memo = new Map<string, { key: string; urls: AppUrls }>()
  return (process) => {
    if (!LIVE_STATUSES.has(process.status)) {
      memo.delete(process.processId)
      return process
    }
    let snapshot: BackgroundProcessLogSnapshot | null = null
    try { snapshot = deps.logs(process) } catch { snapshot = null }
    if (!snapshot) return process
    let lan: string[] = []
    try { lan = deps.lanAddresses() } catch { lan = [] }
    const last = snapshot.lines[snapshot.lines.length - 1]
    const key = `${snapshot.nextSequence}:${last?.sequence ?? 0}:${last?.line.length ?? 0}:${lan.join(',')}`
    let entry = memo.get(process.processId)
    if (entry?.key !== key) {
      // Keyed by unique execution id; bound it for processes never read again after exiting.
      if (!entry && memo.size >= MAX_MEMO_ENTRIES) memo.clear()
      const previous = entry?.urls
      entry = { key, urls: appUrlsFromLines(snapshot.lines.map((line) => line.line), lan) }
      memo.set(process.processId, entry)
      const announced = [...entry.urls.local, ...entry.urls.network]
      if (announced.some((url) => !previous || (!previous.local.includes(url) && !previous.network.includes(url)))) {
        try { deps.onAdvertised?.() } catch { /* observing only */ }
      }
    }
    const { local, network } = entry.urls
    return local.length || network.length ? { ...process, appUrls: { local: [...local], network: [...network] } } : process
  }
}

/** Shared resolver for routes, events and the mission MCP tools. */
export const withAppUrls = createAppUrlResolver()

/** How long an address that somebody wrote has to answer before it is left out. */
const ANSWERS_WITHIN_MS = 400

/** Whether something listens at an address now. Nothing is asked of it. */
const isAnswering = (url: string): Promise<boolean> => new Promise((resolve) => {
  const { hostname, port } = new URL(url)
  const socket = net.connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port), autoSelectFamily: true })
  const done = (answers: boolean): void => { socket.destroy(); resolve(answers) }
  socket.setTimeout(ANSWERS_WITHIN_MS, () => done(false))
  socket.once('connect', () => done(true)).once('error', () => done(false))
})

/**
 * Where something that was built can be seen: what its running apps announce, the newest first, or else the addresses in the last thing
 * that was `said` with one (the newest first), as long as they answer. Absent when there is none.
 */
export async function whereToSee(processes: readonly BackgroundProcess[], said: readonly string[], resolve = withAppUrls, answers = isAnswering): Promise<AppUrls | undefined> {
  // What Specrails runs and reports itself, its checks, is not somewhere to look at.
  const running = processes.filter((process) => !process.observed).sort((a, b) => a.startedAt - b.startedAt).map((process) => resolve(process).appUrls)
  const announced = appUrlsFromLines(running.flatMap((urls) => urls ? [...urls.local].reverse().concat([...urls.network].reverse()) : []), [])
  if (announced.local.length || announced.network.length) return announced
  const written = said.map((text) => appUrlsFromLines(text.split('\n'), [])).find((urls) => urls.local.length || urls.network.length)
  if (!written) return undefined
  const live = async (urls: readonly string[]): Promise<string[]> => (await Promise.all(urls.map(async (url) => await answers(url) ? [url] : []))).flat()
  const [local, network] = await Promise.all([live(written.local), live(written.network)])
  return local.length || network.length ? { local, network } : undefined
}

/** How long whoever starts a process waits for it to say something: most servers have announced their address by then. */
const FIRST_WORD_MS = 4_000, LOOK_EVERY_MS = 100

/** A process that has just been started, once its output says where it answers or it has ended; after `waitMs`, as it is. */
export async function onceItSpeaks(started: BackgroundProcess, waitMs = FIRST_WORD_MS): Promise<{ process: BackgroundProcess; ended: boolean; lines: BackgroundProcessLogSnapshot['lines'] }> {
  for (const until = Date.now() + waitMs; ; await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS))) {
    const logs = getBackgroundProcessLogs(started.pid, { projectId: started.projectId, processId: started.processId, limit: 30 })
    const process = withAppUrls(logs?.process ?? started), ended = !LIVE_STATUSES.has(process.status)
    if (process.appUrls || ended || Date.now() >= until) return { process, ended, lines: logs?.lines ?? [] }
  }
}
