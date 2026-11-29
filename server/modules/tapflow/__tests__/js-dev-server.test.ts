import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { createJsDevServers, metroCommand } from '../adapters/js-dev-server'

/** A fake Metro: answers its status once "started", stays up until killed. */
function harness(over: { answering?: boolean; startsAnswering?: boolean } = {}) {
  let answering = over.answering ?? false
  const children: Array<ChildProcess & { killed: boolean }> = []
  const spawned: Array<{ command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }> = []
  const servers = createJsDevServers({
    status: async () => (answering ? 'packager-status:running' : null),
    spawn: (command, args, options) => {
      spawned.push({ command, args, cwd: options.cwd, env: options.env })
      const child = Object.assign(new EventEmitter(), { exitCode: null as number | null, pid: 4242 + children.length, killed: false, kill: () => { child.killed = true; child.exitCode = 0; return true } }) as unknown as ChildProcess & { killed: boolean }
      children.push(child)
      if (over.startsAnswering !== false) answering = true
      return child
    },
    readyTimeoutMs: 200, pollMs: 10,
  })
  return { servers, spawned, children, setAnswering: (value: boolean) => { answering = value } }
}

describe('Metro for React Native and Expo apps', () => {
  it('starts the app\'s own Metro on 8081, non-interactive, and reuses it for the next run', async () => {
    const h = harness()
    const lines: string[] = []
    expect(await h.servers.ensure('/repo', 'expo', (line) => lines.push(line))).toEqual({ port: 8081, started: true })
    expect(h.spawned[0]).toMatchObject({ command: 'npx', args: ['expo', 'start', '--port', '8081'], cwd: '/repo', env: expect.objectContaining({ BROWSER: 'none' }) })
    // Never CI mode: Metro and Expo stop watching files there, and Fast Refresh with them.
    expect(h.spawned[0]!.env.CI).toBeUndefined()
    expect(lines.at(-1)).toBe('Metro is ready on port 8081.')
    expect(await h.servers.ensure('/repo', 'expo', () => {})).toEqual({ port: 8081, started: false })
    expect(h.spawned).toHaveLength(1)
    expect(metroCommand('react-native', 8081)).toEqual(['npx', 'react-native', 'start', '--port', '8081'])
  })

  it('uses a Metro someone else runs on the port, and swaps ours when another working copy needs it', async () => {
    const outside = harness({ answering: true })
    const lines: string[] = []
    expect(await outside.servers.ensure('/repo', 'react-native', (line) => lines.push(line))).toEqual({ port: 8081, started: false })
    expect(outside.spawned).toHaveLength(0)
    expect(lines[0]).toContain('already running on port 8081')
    const h = harness()
    await h.servers.ensure('/a', 'react-native', () => {})
    h.setAnswering(false)
    await h.servers.ensure('/b', 'react-native', () => {})
    expect(h.children[0]!.killed).toBe(true)
    expect(h.spawned.map((entry) => entry.cwd)).toEqual(['/a', '/b'])
    expect(h.servers.running()).toEqual({ root: '/b', pid: 4243 })
  })

  it('never fails a run when Metro does not come up: it says so and stops it', async () => {
    const h = harness({ startsAnswering: false })
    const lines: string[] = []
    expect(await h.servers.ensure('/repo', 'expo', (line) => lines.push(line))).toBeNull()
    expect(lines.at(-1)).toContain('Metro did not answer on port 8081')
    expect(h.children[0]!.killed).toBe(true)
    expect(h.servers.running()).toBeNull()
  })
})
