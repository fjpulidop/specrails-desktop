/**
 * Metro for React Native and Expo apps on a device: a debug Expo app on iOS asks Metro for its JavaScript and has no
 * bundled fallback (a plain React Native app falls back to the bundle Specrails builds in), and Metro is what lets a
 * person see an edit on the device without a rebuild.
 *
 * One Metro per working copy, on React Native's default port (8081, where the debug apps look: the iOS simulator at
 * localhost, the Android emulator at 10.0.2.2). A Metro already answering there is used as it is. Ours stop when
 * another working copy needs the port, after `maxIdleMs` without a run, or with the server.
 */
import { spawn, type ChildProcess } from 'node:child_process'

export const METRO_PORT = 8081

export interface JsDevServerDeps {
  /** The Metro's status at `port` ("packager-status:running"), or null when nothing answers. */
  status?: (port: number) => Promise<string | null>
  spawn?: (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => ChildProcess
  now?: () => number
  readyTimeoutMs?: number
  pollMs?: number
  maxIdleMs?: number
  reload?: (port: number) => Promise<boolean>
}

function metroBroadcastReload(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const done = (ok: boolean) => { if (!settled) { settled = true; clearTimeout(timer); try { socket.close() } catch { /* closed */ } resolve(ok) } }
    const socket = new WebSocket(`ws://127.0.0.1:${port}/message`)
    const timer = setTimeout(() => done(false), 5_000)
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ version: 2, method: 'reload' }))
      // The broadcast has no answer: give it a moment to leave before closing.
      setTimeout(() => done(true), 150)
    })
    socket.addEventListener('error', () => done(false))
  })
}

async function metroStatus(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1_500) })
    return res.ok ? (await res.text()).trim() : null
  } catch { return null }
}

/** The command that starts Metro for an app (its own CLI, from its node_modules, never a global one). */
export function metroCommand(stack: 'expo' | 'react-native', port: number): string[] {
  return stack === 'expo'
    ? ['npx', 'expo', 'start', '--port', String(port)]
    : ['npx', 'react-native', 'start', '--port', String(port)]
}

export function createJsDevServers(deps: JsDevServerDeps = {}) {
  const status = deps.status ?? metroStatus
  const spawnImpl = deps.spawn ?? ((command, args, options) => spawn(command, args, { ...options, stdio: ['ignore', 'ignore', 'ignore'], detached: false }))
  const now = deps.now ?? Date.now
  let current: { root: string; child: ChildProcess; lastUsed: number } | null = null
  let idleTimer: ReturnType<typeof setInterval> | null = null

  const stop = () => {
    if (!current) return
    try { current.child.kill('SIGTERM') } catch { /* gone */ }
    current = null
  }
  process.once('exit', stop)

  return {
    /**
     * Metro for the app in `root` is answering on METRO_PORT: ours already, someone else's (used as it is), or one
     * started now. Never fails a run: a Metro that does not come up is said in the log, and the app falls back to its
     * bundled JavaScript where it has one.
     */
    async ensure(root: string, stack: 'expo' | 'react-native', log: (line: string) => void): Promise<{ port: number; started: boolean } | null> {
      if (current?.root === root && current.child.exitCode === null) {
        current.lastUsed = now()
        if ((await status(METRO_PORT)) !== null) return { port: METRO_PORT, started: false }
      }
      if (current && current.root !== root) { log('Stopping the Metro of another working copy (one Metro serves the devices at a time).'); stop() }
      if (!current && (await status(METRO_PORT)) !== null) {
        log(`Using the Metro already running on port ${METRO_PORT} (started outside Specrails): the app loads its JavaScript from it.`)
        return { port: METRO_PORT, started: false }
      }
      const [command, ...args] = metroCommand(stack, METRO_PORT)
      log(`Starting Metro for the app's JavaScript (${[command, ...args].join(' ')})…`)
      // Never CI: Metro (and Expo) stop watching files in CI mode, and Fast Refresh with them. No TTY (stdin ignored)
      // already keeps it from prompting.
      const { CI: _ci, ...env } = process.env
      const child = spawnImpl(command!, args, { cwd: root, env: { ...env, EXPO_NO_TELEMETRY: '1', BROWSER: 'none' } })
      current = { root, child, lastUsed: now() }
      const deadline = now() + (deps.readyTimeoutMs ?? 90_000)
      while (now() < deadline) {
        if (child.exitCode !== null) break
        if ((await status(METRO_PORT))?.includes('running')) { log(`Metro is ready on port ${METRO_PORT}.`); armIdle(); return { port: METRO_PORT, started: true } }
        await new Promise((resolve) => setTimeout(resolve, deps.pollMs ?? 500))
      }
      log(`Metro did not answer on port ${METRO_PORT}${child.exitCode !== null ? ` (it exited with ${child.exitCode})` : ''}: the app may show "No script URL provided".`)
      stop()
      return null
    },
    stop,
    /**
     * Reloads the apps connected to Metro (what pressing "r" in its terminal does: a `reload` broadcast on its
     * `/message` socket, the same for React Native's CLI and Expo's). False when Metro did not take it.
     */
    reload: (): Promise<boolean> => (deps.reload ?? metroBroadcastReload)(METRO_PORT),
    /** The working copy whose Metro runs (tests, Resources). */
    running: () => (current && current.child.exitCode === null ? { root: current.root, pid: current.child.pid ?? 0 } : null),
  }

  function armIdle() {
    if (idleTimer) return
    idleTimer = setInterval(() => {
      if (current && now() - current.lastUsed > (deps.maxIdleMs ?? 2 * 60 * 60 * 1000)) stop()
      if (!current && idleTimer) { clearInterval(idleTimer); idleTimer = null }
    }, 60_000)
    idleTimer.unref?.()
  }
}
export type JsDevServers = ReturnType<typeof createJsDevServers>
