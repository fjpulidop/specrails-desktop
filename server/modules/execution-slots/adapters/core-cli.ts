/**
 * Core's own `slot release --stale --json`: Core judges what dead processes
 * left (holders, abandoned slots, tickets, leftovers) by the same rules its
 * waiters use. Desktop never reclaims stale entries by itself.
 */
import { execFile } from 'node:child_process'
import type { RemovedSlotEntry, StaleSlotReleaser } from '../ports'
import { SlotReleaseError } from '../domain'

export interface CoreSlotCommand {
  node: string
  coreBin: string
}

type ExecFile = (file: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number; windowsHide: boolean; maxBuffer: number }, callback: (error: Error | null, stdout: string, stderr: string) => void) => void

export function parseStaleRelease(stdout: string): { removed: RemovedSlotEntry[] } {
  const line = stdout.trim().split(/\r?\n/).reverse().find((entry) => entry.startsWith('{'))
  if (!line) throw new Error('Core printed no release report')
  const value = JSON.parse(line) as { type?: unknown; removed?: unknown }
  if (value.type !== 'slot-release' || !Array.isArray(value.removed)) throw new Error('Core printed an unexpected release report')
  const removed = value.removed.flatMap((entry): RemovedSlotEntry[] => {
    if (!entry || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    if (typeof row.class !== 'string' || typeof row.kind !== 'string') return []
    return [{
      class: row.class, kind: row.kind,
      ...(typeof row.slot === 'number' ? { slot: row.slot } : {}),
      ...(typeof row.pid === 'number' ? { pid: row.pid } : {}),
      ...(typeof row.label === 'string' ? { label: row.label } : {}),
    }]
  })
  return { removed }
}

export function createCoreStaleReleaser(options: {
  command: () => CoreSlotCommand | null
  root: string
  env?: () => NodeJS.ProcessEnv
  timeoutMs?: number
  execFileImpl?: ExecFile
}): StaleSlotReleaser {
  const run: ExecFile = options.execFileImpl ?? ((file, args, execOptions, callback) => { execFile(file, args, { ...execOptions, encoding: 'utf8' }, (error, stdout, stderr) => callback(error, String(stdout), String(stderr))) })
  return {
    releaseStale() {
      const command = options.command()
      if (!command) return Promise.reject(new SlotReleaseError('The selected Core runtime cannot be run', 'unavailable'))
      const env = { ...(options.env ? options.env() : process.env), SPECRAILS_SLOTS_ROOT: options.root }
      return new Promise((resolve, reject) => {
        run(command.node, [command.coreBin, 'slot', 'release', '--stale', '--json'], { env, timeout: options.timeoutMs ?? 20_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
          if (error) { reject(new Error(`Core could not release stale slots: ${(stderr || error.message).trim().slice(0, 300)}`)); return }
          try { resolve(parseStaleRelease(stdout)) } catch (parseError) { reject(parseError) }
        })
      })
    },
  }
}
