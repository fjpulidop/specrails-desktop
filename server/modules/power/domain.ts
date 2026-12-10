/**
 * Keeping the machine awake while work runs: pure rules.
 *
 * The server holds one system-sleep assertion while at least one holder exists
 * (a run executing, a mission turn in flight, a resume that is scheduled, the
 * person's "always"). The assertion is a child process whose lifetime is tied to
 * the server: it ends when the server ends, however the server ends.
 *
 * What no assertion can do: stop a laptop from sleeping when its lid is closed
 * (on battery always; on mains unless an external display is attached). Core's
 * limits count awake time, so a sleep does not fail a run; the assertion only
 * keeps the work moving while the lid is open.
 */

/** `runs`: awake while work is active (default). `always`: awake while the app runs. `off`: never. */
export type KeepAwakeMode = 'runs' | 'always' | 'off'
export const KEEP_AWAKE_MODES: readonly KeepAwakeMode[] = ['runs', 'always', 'off']
export const DEFAULT_KEEP_AWAKE_MODE: KeepAwakeMode = 'runs'

export function parseKeepAwakeMode(value: unknown): KeepAwakeMode {
  return KEEP_AWAKE_MODES.includes(value as KeepAwakeMode) ? value as KeepAwakeMode : DEFAULT_KEEP_AWAKE_MODE
}

/** What the server process is on. Anything but the three supported systems has no mechanism. */
export type PowerPlatform = 'darwin' | 'win32' | 'linux' | 'other'

export function powerPlatformOf(platform: string): PowerPlatform {
  return platform === 'darwin' || platform === 'win32' || platform === 'linux' ? platform : 'other'
}

/** The child that holds the assertion. `stdinTied`: it also ends when its stdin closes. */
export interface InhibitorCommand {
  command: string
  args: string[]
  stdinTied: boolean
  /** What the mechanism prevents, in the person's words. */
  prevents: string
}

/**
 * The Windows holder: one PowerShell process whose pipeline thread sets
 * ES_CONTINUOUS | ES_SYSTEM_REQUIRED (no display lock) and then waits for the
 * server process to exit. The state is thread-owned, so the same thread that set
 * it stays blocked in Wait-Process; it is cleared when that thread ends.
 */
export function windowsInhibitorScript(serverPid: number): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$signature = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
    '$power = Add-Type -MemberDefinition $signature -Name KeepAwake -Namespace SpecrailsPower -PassThru',
    'if ($power::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 3 }',
    `try { Wait-Process -Id ${serverPid} -ErrorAction SilentlyContinue } finally { [void]$power::SetThreadExecutionState([uint32]2147483648) }`,
  ].join('; ')
}

/**
 * The command that holds the assertion on this platform, or why there is none.
 * `systemdInhibit` is the resolved availability of `systemd-inhibit` (Linux only).
 */
export function inhibitorCommand(input: { platform: PowerPlatform; serverPid: number; systemdInhibit?: boolean; systemRoot?: string }): InhibitorCommand | { unsupported: string } {
  if (!Number.isSafeInteger(input.serverPid) || input.serverPid <= 0) return { unsupported: 'The server process id is unknown.' }
  if (input.platform === 'darwin') {
    // -i: no idle sleep (any power source). -s: no system sleep on mains. -w: release when the server exits.
    return { command: '/usr/bin/caffeinate', args: ['-i', '-s', '-w', String(input.serverPid)], stdinTied: false, prevents: 'idle sleep' }
  }
  if (input.platform === 'win32') {
    const root = (input.systemRoot || 'C:\\Windows').replace(/[\\/]$/, '')
    return {
      command: `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', windowsInhibitorScript(input.serverPid)],
      stdinTied: false, prevents: 'idle sleep',
    }
  }
  if (input.platform === 'linux') {
    if (!input.systemdInhibit) return { unsupported: 'systemd-inhibit is not available on this system, so nothing keeps it awake.' }
    // `cat` reads the pipe this server holds: it ends when the pipe closes, which happens when the server exits.
    return {
      command: 'systemd-inhibit',
      args: ['--what=idle:sleep', '--who=Specrails', '--why=Runs are active', '--mode=block', 'cat'],
      stdinTied: true, prevents: 'idle sleep and suspend',
    }
  }
  return { unsupported: 'Keeping the machine awake is not supported on this platform.' }
}

export type PowerSource = 'ac' | 'battery' | 'unknown'

/** `pmset -g batt` (macOS): "Now drawing from 'Battery Power'" / "'AC Power'". */
export function parsePmsetPowerSource(output: string): PowerSource {
  if (/'Battery Power'/.test(output)) return 'battery'
  if (/'AC Power'/.test(output)) return 'ac'
  return 'unknown'
}

/** What the assertion is doing right now. */
export type AssertionState =
  /** Nothing asks for it. */
  | 'idle'
  /** The setting turned it off. */
  | 'disabled'
  /** Held: the child is alive. */
  | 'held'
  /** Asked for, but this platform has no mechanism. */
  | 'unsupported'
  /** Asked for, but the child could not be kept alive. */
  | 'failed'

/**
 * What the person can count on while work runs.
 * - `idle-sleep-prevented`: the machine will not sleep by itself; closing the lid still sleeps it.
 * - `none`: nothing keeps it awake (off, unsupported, failed).
 */
export type WakeGuarantee = 'idle-sleep-prevented' | 'none'

export interface PowerStatus {
  mode: KeepAwakeMode
  platform: PowerPlatform
  state: AssertionState
  guarantee: WakeGuarantee
  /** Who asks for the assertion right now (`run:<project>/<id>`, `mission`, `resume:<id>`, `always`). */
  holders: string[]
  powerSource: PowerSource
  /** Why it is not held, when it should be. */
  reason: string | null
  /** One plain sentence for a run's log or a card; null when there is nothing to say. */
  note: string | null
  since: string | null
}

/** The sentence a run carries when the platform cannot guarantee the machine stays awake. */
export function wakeNote(input: { mode: KeepAwakeMode; state: AssertionState; powerSource: PowerSource; reason: string | null }): string | null {
  if (input.mode === 'off') return 'Keep awake is off: if this machine sleeps, the run waits and continues when it wakes.'
  if (input.state === 'unsupported' || input.state === 'failed') {
    return `Specrails cannot keep this machine awake${input.reason ? ` (${input.reason.replace(/\.$/, '')})` : ''}: if it sleeps, the run waits and continues when it wakes.`
  }
  if (input.state === 'held' && input.powerSource === 'battery') {
    return 'On battery: Specrails keeps the machine from sleeping by itself, but closing the lid still sleeps it. The run waits and continues when it wakes.'
  }
  return null
}

export function guaranteeOf(state: AssertionState): WakeGuarantee {
  return state === 'held' ? 'idle-sleep-prevented' : 'none'
}

/** How many times a dying child is started again before the assertion is reported failed. */
export const MAX_INHIBITOR_RESTARTS = 3
/** A child that lived this long was healthy: its next death starts a fresh restart budget. */
export const INHIBITOR_HEALTHY_MS = 60_000

/** What to do when the child exits while the assertion is still wanted. */
export function restartDecision(input: { restarts: number; livedMs: number }): { restart: true; restarts: number } | { restart: false } {
  const used = input.livedMs >= INHIBITOR_HEALTHY_MS ? 0 : input.restarts
  return used < MAX_INHIBITOR_RESTARTS ? { restart: true, restarts: used + 1 } : { restart: false }
}
