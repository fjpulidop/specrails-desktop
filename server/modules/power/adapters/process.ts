/**
 * The real assertion child and the probes around it (process and filesystem access).
 * The child never outlives the server: caffeinate and the PowerShell holder wait on
 * the server's pid, the Linux holder reads a pipe that closes with the server, and
 * `stop()` ends it at release.
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parsePmsetPowerSource, type InhibitorCommand, type PowerSource } from '../domain'
import type { InhibitorProcess, InhibitorSpawner } from '../ports'

export const spawnInhibitor: InhibitorSpawner = (command: InhibitorCommand): InhibitorProcess => {
  const child = spawn(command.command, command.args, {
    stdio: [command.stdinTied ? 'pipe' : 'ignore', 'ignore', 'ignore'],
    windowsHide: true,
    // In the server's own process group: a signal to the group ends it with the server.
    detached: false,
  })
  let exited = false
  const listeners: Array<(detail: { code: number | null; signal: string | null; error?: string }) => void> = []
  const settle = (detail: { code: number | null; signal: string | null; error?: string }): void => {
    if (exited) return
    exited = true
    for (const listener of listeners) { try { listener(detail) } catch { /* a listener never breaks the child's teardown */ } }
  }
  child.once('exit', (code, signal) => settle({ code, signal }))
  child.once('error', (error) => settle({ code: null, signal: null, error: error.message }))
  // A closed pipe (the child died first) must not surface as an unhandled stream error.
  child.stdin?.on('error', () => {})
  // The server never waits for this child at exit.
  child.unref()
  return {
    pid: child.pid ?? null,
    stop() {
      try { child.stdin?.end() } catch { /* already closed */ }
      if (!exited) { try { child.kill() } catch { /* already gone */ } }
    },
    onExit(listener) { listeners.push(listener) },
  }
}

/** Whether `name` is an executable file on PATH (POSIX). Never throws. */
export function commandOnPath(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  for (const directory of (env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue
    try { fs.accessSync(path.join(directory, name), fs.constants.X_OK); return true } catch { /* next directory */ }
  }
  return false
}

/** The power source right now. Read on macOS only (`pmset`); `unknown` elsewhere or on failure. */
export function readPowerSource(platform: string = process.platform, run: (command: string, args: string[]) => string = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', timeout: 3_000, stdio: ['ignore', 'pipe', 'ignore'] })): PowerSource {
  if (platform !== 'darwin') return 'unknown'
  try { return parsePmsetPowerSource(run('/usr/bin/pmset', ['-g', 'batt'])) } catch { return 'unknown' }
}

/** `read` cached for `ttlMs`: status is read often, the source changes rarely. */
export function cached<T>(read: () => T, ttlMs: number, now: () => number = Date.now): () => T {
  let at = -Infinity
  let value: T
  return () => {
    if (now() - at >= ttlMs) { value = read(); at = now() }
    return value!
  }
}
