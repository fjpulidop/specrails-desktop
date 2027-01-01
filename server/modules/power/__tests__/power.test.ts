import { describe, expect, it, vi } from 'vitest'
import { ALWAYS_HOLDER, INHIBITOR_RESTART_DELAY_MS, createPowerController } from '../application'
import { ACTIVITY_SCOPE, startActivityObserver } from '../activity'
import { cached, commandOnPath, readPowerSource } from '../adapters/process'
import {
  INHIBITOR_HEALTHY_MS, MAX_INHIBITOR_RESTARTS, inhibitorCommand, parseKeepAwakeMode, parsePmsetPowerSource, powerPlatformOf,
  restartDecision, wakeNote, windowsInhibitorScript, type InhibitorCommand, type KeepAwakeMode, type PowerSource,
} from '../domain'
import { getPowerController, setPowerController } from '../registry'
import type { InhibitorProcess } from '../ports'

type Exit = { code: number | null; signal: string | null; error?: string }

/** A fake spawner: every child is recorded, can be made to die, and counts its stops. */
function harness(options: { platform?: string; mode?: KeepAwakeMode; systemd?: boolean; source?: PowerSource; spawnThrows?: boolean } = {}) {
  let mode: KeepAwakeMode = options.mode ?? 'runs'
  let nowMs = 1_000_000
  const timers: Array<{ at: number; fn: () => void; cancelled: boolean }> = []
  const children: Array<{ command: InhibitorCommand; stopped: number; exit(detail?: Exit): void; alive: boolean }> = []
  const logs: string[] = []
  let throws = options.spawnThrows ?? false
  const controller = createPowerController({
    platform: options.platform ?? 'darwin',
    serverPid: 4242,
    mode: () => mode,
    systemdInhibitAvailable: () => options.systemd ?? false,
    powerSource: () => options.source ?? 'ac',
    log: (line) => logs.push(line),
    timers: {
      now: () => nowMs,
      setTimeout: (fn, ms) => { const entry = { at: nowMs + ms, fn, cancelled: false }; timers.push(entry); return entry },
      clearTimeout: (handle) => { (handle as { cancelled: boolean }).cancelled = true },
    },
    spawn: (command) => {
      if (throws) throw new Error('spawn ENOENT')
      let listener: ((detail: Exit) => void) | null = null
      const record = {
        command, stopped: 0, alive: true,
        exit(detail: Exit = { code: 1, signal: null }) { if (!record.alive) return; record.alive = false; listener?.(detail) },
      }
      children.push(record)
      const process: InhibitorProcess = {
        pid: 9000 + children.length,
        stop() { record.stopped += 1; record.exit({ code: null, signal: 'SIGTERM' }) },
        onExit(next) { listener = next },
      }
      return process
    },
  })
  return {
    controller, children, logs,
    setMode(next: KeepAwakeMode) { mode = next },
    setSpawnThrows(next: boolean) { throws = next },
    advance(ms: number) {
      nowMs += ms
      for (const entry of timers.splice(0)) { if (entry.cancelled) continue; if (entry.at <= nowMs) entry.fn(); else timers.push(entry) }
    },
    alive: () => children.filter((child) => child.alive).length,
  }
}

describe('the command that holds the assertion', () => {
  it('macOS: caffeinate without idle or system sleep, released when the server exits', () => {
    expect(inhibitorCommand({ platform: 'darwin', serverPid: 77 })).toEqual({ command: '/usr/bin/caffeinate', args: ['-i', '-s', '-w', '77'], stdinTied: false, prevents: 'idle sleep' })
  })

  it('Windows: the built-in PowerShell holds the execution state and waits for the server', () => {
    const command = inhibitorCommand({ platform: 'win32', serverPid: 77, systemRoot: 'D:\\Win\\' }) as InhibitorCommand
    expect(command.command).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(command.args.slice(0, 6)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'])
    const script = command.args[6]
    expect(script).toBe(windowsInhibitorScript(77))
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED on, ES_CONTINUOUS alone to clear; never the display flag.
    expect(script).toContain('SetThreadExecutionState([uint32]2147483649)')
    expect(script).toContain('finally { [void]$power::SetThreadExecutionState([uint32]2147483648) }')
    expect(script).toContain('Wait-Process -Id 77')
    expect((inhibitorCommand({ platform: 'win32', serverPid: 77 }) as InhibitorCommand).command).toMatch(/^C:\\Windows\\System32/)
  })

  it('Linux: systemd-inhibit tied to a pipe when available, a stated reason when not', () => {
    expect(inhibitorCommand({ platform: 'linux', serverPid: 77, systemdInhibit: true })).toEqual({
      command: 'systemd-inhibit', args: ['--what=idle:sleep', '--who=Specrails', '--why=Runs are active', '--mode=block', 'cat'], stdinTied: true, prevents: 'idle sleep and suspend',
    })
    expect(inhibitorCommand({ platform: 'linux', serverPid: 77, systemdInhibit: false })).toEqual({ unsupported: expect.stringContaining('systemd-inhibit is not available') })
  })

  it('has no mechanism elsewhere or without a server pid', () => {
    expect(inhibitorCommand({ platform: powerPlatformOf('freebsd'), serverPid: 77 })).toEqual({ unsupported: expect.stringContaining('not supported') })
    expect(inhibitorCommand({ platform: 'darwin', serverPid: 0 })).toEqual({ unsupported: expect.stringContaining('process id') })
  })
})

describe('pure rules', () => {
  it('reads the setting with a safe default', () => {
    expect(parseKeepAwakeMode('always')).toBe('always')
    expect(parseKeepAwakeMode('off')).toBe('off')
    expect(parseKeepAwakeMode(undefined)).toBe('runs')
    expect(parseKeepAwakeMode('true')).toBe('runs')
  })

  it('reads the power source from pmset', () => {
    expect(parsePmsetPowerSource("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging")).toBe('battery')
    expect(parsePmsetPowerSource("Now drawing from 'AC Power'\n")).toBe('ac')
    expect(parsePmsetPowerSource('')).toBe('unknown')
  })

  it('bounds the restarts of a dying helper and forgives one that lived', () => {
    expect(restartDecision({ restarts: 0, livedMs: 10 })).toEqual({ restart: true, restarts: 1 })
    expect(restartDecision({ restarts: MAX_INHIBITOR_RESTARTS, livedMs: 10 })).toEqual({ restart: false })
    expect(restartDecision({ restarts: MAX_INHIBITOR_RESTARTS, livedMs: INHIBITOR_HEALTHY_MS })).toEqual({ restart: true, restarts: 1 })
  })

  it('says what the person cannot count on, and nothing when all is well', () => {
    expect(wakeNote({ mode: 'runs', state: 'held', powerSource: 'ac', reason: null })).toBeNull()
    expect(wakeNote({ mode: 'runs', state: 'idle', powerSource: 'battery', reason: null })).toBeNull()
    expect(wakeNote({ mode: 'runs', state: 'held', powerSource: 'battery', reason: null })).toContain('closing the lid still sleeps it')
    expect(wakeNote({ mode: 'off', state: 'disabled', powerSource: 'ac', reason: null })).toContain('Keep awake is off')
    expect(wakeNote({ mode: 'runs', state: 'unsupported', powerSource: 'unknown', reason: 'systemd-inhibit is not available.' })).toBe(
      'Specrails cannot keep this machine awake (systemd-inhibit is not available): if it sleeps, the run waits and continues when it wakes.')
    expect(wakeNote({ mode: 'runs', state: 'failed', powerSource: 'unknown', reason: null })).toContain('cannot keep this machine awake:')
  })
})

describe('the server-owned assertion', () => {
  it('is held from the first holder to the last release, by one child', () => {
    const h = harness()
    expect(h.controller.status()).toMatchObject({ state: 'idle', guarantee: 'none', holders: [], since: null })
    const releaseA = h.controller.hold('run:demo/a')
    const releaseB = h.controller.hold('run:demo/b')
    expect(h.children).toHaveLength(1)
    expect(h.children[0].command.args).toEqual(['-i', '-s', '-w', '4242'])
    expect(h.controller.status()).toMatchObject({ state: 'held', guarantee: 'idle-sleep-prevented', holders: ['run:demo/a', 'run:demo/b'], note: null })
    expect(h.controller.status().since).not.toBeNull()
    releaseA()
    expect(h.alive()).toBe(1)
    releaseB()
    releaseB()
    expect(h.alive()).toBe(0)
    expect(h.children[0].stopped).toBe(1)
    expect(h.controller.status()).toMatchObject({ state: 'idle', holders: [] })
  })

  it('counts a key once however often it is held', () => {
    const h = harness()
    h.controller.hold('run:demo/a')
    const again = h.controller.hold('run:demo/a')
    expect(h.children).toHaveLength(1)
    again()
    expect(h.alive()).toBe(0)
  })

  it('off holds nothing, and turning it off releases at once', () => {
    const h = harness({ mode: 'off' })
    h.controller.hold('run:demo/a')
    expect(h.children).toHaveLength(0)
    expect(h.controller.status()).toMatchObject({ state: 'disabled', guarantee: 'none', mode: 'off' })
    expect(h.controller.status().note).toContain('Keep awake is off')
    h.setMode('runs')
    h.controller.refresh()
    expect(h.alive()).toBe(1)
    h.setMode('off')
    h.controller.refresh()
    expect(h.alive()).toBe(0)
  })

  it('always holds without any run, and composes with run holders', () => {
    const h = harness({ mode: 'always' })
    h.controller.refresh()
    expect(h.alive()).toBe(1)
    expect(h.controller.status().holders).toEqual([ALWAYS_HOLDER])
    const release = h.controller.hold('run:demo/a')
    release()
    expect(h.alive()).toBe(1)
    expect(h.children).toHaveLength(1)
    h.setMode('runs')
    h.controller.refresh()
    expect(h.alive()).toBe(0)
  })

  it('starts a helper that died again, a bounded number of times, then reports the failure once', () => {
    const h = harness()
    h.controller.hold('run:demo/a')
    for (let attempt = 1; attempt <= MAX_INHIBITOR_RESTARTS; attempt += 1) {
      h.children.at(-1)!.exit({ code: 1, signal: null })
      expect(h.alive()).toBe(0)
      h.advance(INHIBITOR_RESTART_DELAY_MS)
      expect(h.children).toHaveLength(attempt + 1)
      expect(h.alive()).toBe(1)
    }
    h.children.at(-1)!.exit({ code: 3, signal: null })
    h.advance(INHIBITOR_RESTART_DELAY_MS * 10)
    expect(h.children).toHaveLength(MAX_INHIBITOR_RESTARTS + 1)
    const status = h.controller.status()
    expect(status).toMatchObject({ state: 'failed', guarantee: 'none' })
    expect(status.reason).toContain('keeps stopping (exit code 3)')
    expect(status.note).toContain('cannot keep this machine awake')
    // Not retried on every tick of the same stretch of work.
    h.controller.setScope('work', ['run:demo/a'])
    h.controller.hold('run:demo/b')
    expect(h.children).toHaveLength(MAX_INHIBITOR_RESTARTS + 1)
    expect(h.logs.filter((line) => line.includes('cannot keep the machine awake'))).toHaveLength(1)
    // Once nothing asks, the next request starts clean.
    h.controller.release('run:demo/a')
    h.controller.release('run:demo/b')
    h.controller.setScope('work', [])
    expect(h.controller.status().state).toBe('idle')
    h.controller.hold('run:demo/c')
    expect(h.alive()).toBe(1)
  })

  it('a helper that lived long gets a fresh restart budget', () => {
    const h = harness()
    h.controller.hold('run:demo/a')
    for (let round = 0; round < MAX_INHIBITOR_RESTARTS + 2; round += 1) {
      h.advance(INHIBITOR_HEALTHY_MS)
      h.children.at(-1)!.exit({ code: null, signal: 'SIGKILL' })
      h.advance(INHIBITOR_RESTART_DELAY_MS)
      expect(h.alive()).toBe(1)
    }
  })

  it('does not restart a helper once nothing asks for it, and cancels a pending restart', () => {
    const h = harness()
    const release = h.controller.hold('run:demo/a')
    h.children[0].exit()
    release()
    h.advance(INHIBITOR_RESTART_DELAY_MS)
    expect(h.children).toHaveLength(1)
  })

  it('reports a platform without a mechanism as unsupported and never spawns', () => {
    const h = harness({ platform: 'linux', systemd: false })
    h.controller.hold('run:demo/a')
    expect(h.children).toHaveLength(0)
    expect(h.controller.status()).toMatchObject({ state: 'unsupported', guarantee: 'none', platform: 'linux' })
    expect(h.controller.status().note).toContain('systemd-inhibit is not available')
    expect(h.logs).toEqual([expect.stringContaining('[power] cannot keep the machine awake: systemd-inhibit is not available')])
  })

  it('Linux with systemd-inhibit and Windows hold through their own helper', () => {
    const linux = harness({ platform: 'linux', systemd: true })
    linux.controller.hold('run:demo/a')
    expect(linux.children[0].command).toMatchObject({ command: 'systemd-inhibit', stdinTied: true })
    const windows = harness({ platform: 'win32' })
    windows.controller.hold('run:demo/a')
    expect(windows.children[0].command.command).toContain('powershell.exe')
    expect(windows.controller.status().state).toBe('held')
  })

  it('a helper that cannot start is a stated failure, never an exception', () => {
    const h = harness({ spawnThrows: true })
    expect(() => h.controller.hold('run:demo/a')).not.toThrow()
    expect(h.controller.status()).toMatchObject({ state: 'failed' })
    expect(h.controller.status().reason).toContain('did not start (spawn ENOENT)')
  })

  it('says so on battery: the lid still sleeps the machine', () => {
    const h = harness({ source: 'battery' })
    h.controller.hold('run:demo/a')
    expect(h.controller.status()).toMatchObject({ state: 'held', powerSource: 'battery' })
    expect(h.controller.status().note).toContain('closing the lid still sleeps it')
  })

  it('dispose ends the helper and nothing can take it again', () => {
    const h = harness()
    h.controller.hold('run:demo/a')
    h.controller.dispose()
    h.controller.dispose()
    expect(h.alive()).toBe(0)
    h.controller.hold('run:demo/b')
    h.controller.setScope('work', ['x'])
    expect(h.children).toHaveLength(1)
    expect(h.controller.status().holders).toEqual([])
  })

  it('survives a setting or a power source that cannot be read', () => {
    const spawned: InhibitorCommand[] = []
    const controller = createPowerController({
      platform: 'darwin', serverPid: 1, mode: () => { throw new Error('db closed') }, powerSource: () => { throw new Error('no pmset') },
      spawn: (command) => { spawned.push(command); return { pid: 1, stop() {}, onExit() {} } },
    })
    controller.hold('run:demo/a')
    expect(spawned).toHaveLength(1)
    expect(controller.status()).toMatchObject({ mode: 'runs', powerSource: 'unknown', state: 'held' })
  })
})

describe('scopes and the activity observer', () => {
  it('replaces the holders of one scope and leaves the others', () => {
    const h = harness()
    const release = h.controller.hold('resume:demo/r9')
    h.controller.setScope('work', ['run:demo/a', 'run:demo/b'])
    h.controller.setScope('work', ['run:demo/b'])
    expect(h.controller.status().holders).toEqual(['resume:demo/r9', 'work:run:demo/b'])
    h.controller.setScope('work', [])
    expect(h.alive()).toBe(1)
    release()
    expect(h.alive()).toBe(0)
  })

  it('holds while something runs and for a minute more, and keeps the state when a read fails', () => {
    const h = harness()
    let active: string[] | Error = ['run:demo/a'], nowMs = 0
    let tickFn: () => void = () => {}
    const cleared: unknown[] = []
    const logs: string[] = []
    const observer = startActivityObserver({
      power: h.controller, read: () => { if (active instanceof Error) throw active; return active },
      setInterval: (fn, ms) => { tickFn = fn; expect(ms).toBe(5_000); return 'handle' }, clearInterval: (handle) => cleared.push(handle), now: () => nowMs, log: (line) => logs.push(line),
    })
    expect(h.alive()).toBe(1)
    expect(h.controller.status().holders).toEqual([`${ACTIVITY_SCOPE}:run:demo/a`])
    active = new Error('database is locked')
    tickFn(); tickFn()
    expect(h.alive()).toBe(1)
    expect(logs).toHaveLength(1)
    // Between a turn and the next one of its rail nothing runs: it is one same stretch of work.
    active = []
    nowMs += 59_000
    tickFn()
    expect(h.alive()).toBe(1)
    active = ['run:demo/b']
    tickFn()
    expect(h.controller.status().holders).toEqual([`${ACTIVITY_SCOPE}:run:demo/b`])
    active = []
    nowMs += 59_000
    tickFn()
    expect(h.alive()).toBe(1)
    nowMs += 1_000
    tickFn()
    expect(h.alive()).toBe(0)
    expect(h.children).toHaveLength(1)
    // The setting flipped between two reads is applied by the next one, also while the last work lingers.
    active = ['run:demo/b']
    observer.tick()
    active = []
    h.setMode('off')
    observer.tick()
    expect(h.alive()).toBe(0)
    h.setMode('runs')
    observer.tick()
    expect(h.alive()).toBe(1)
    observer.stop()
    expect(cleared).toEqual(['handle'])
  })
})

describe('process probes', () => {
  it('reads the power source on macOS only and never throws', () => {
    expect(readPowerSource('darwin', () => "Now drawing from 'Battery Power'")).toBe('battery')
    expect(readPowerSource('darwin', () => { throw new Error('timeout') })).toBe('unknown')
    const run = vi.fn(() => "Now drawing from 'AC Power'")
    expect(readPowerSource('linux', run)).toBe('unknown')
    expect(run).not.toHaveBeenCalled()
  })

  it('finds a command on PATH', () => {
    expect(commandOnPath('sh', { PATH: '/nonexistent-dir:/bin:/usr/bin' })).toBe(process.platform !== 'win32')
    expect(commandOnPath('specrails-no-such-binary', { PATH: '/bin:/usr/bin' })).toBe(false)
    expect(commandOnPath('sh', {})).toBe(false)
  })

  it('caches a probe for its time to live', () => {
    let nowMs = 0
    const read = vi.fn(() => nowMs)
    const value = cached(read, 100, () => nowMs)
    expect(value()).toBe(0)
    nowMs = 99
    expect(value()).toBe(0)
    nowMs = 100
    expect(value()).toBe(100)
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('the process binding', () => {
  it('binds and unbinds the process controller', () => {
    setPowerController(null)
    expect(getPowerController()).toBeNull()
    const h = harness()
    setPowerController(h.controller)
    expect(getPowerController()).toBe(h.controller)
    setPowerController(null)
  })
})
