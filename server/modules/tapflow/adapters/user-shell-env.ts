/**
 * The person's shell environment, for the tools a mobile build runs (Gradle, xcodebuild, CocoaPods, Flutter).
 *
 * Specrails opened from the Finder or the Dock does not inherit what the person's shell profile exports, while
 * their builds often depend on it: a debug keystore path or password read with `System.getenv`, a private
 * registry token, `JAVA_HOME`. Gradle then read an empty path and reported the module's own folder as the
 * keystore. The values are read from an interactive login shell (the profile a terminal loads), kept in this
 * process's memory for a few minutes, and only fill the names the server's environment lacks.
 */
import { spawn } from 'node:child_process'

const BEGIN = '__SPECRAILS_SHELL_ENV_BEGIN__'
const END = '__SPECRAILS_SHELL_ENV_END__'
/** Shell bookkeeping, not configuration: never passed on. */
const SKIP = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'PS1', 'PS2', 'PROMPT', 'RPROMPT', 'TERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'COLUMNS', 'LINES', 'ZDOTDIR'])
const SUCCESS_TTL_MS = 10 * 60_000
const FAILURE_TTL_MS = 60_000
const TIMEOUT_MS = 10_000

/** The `NAME=value` entries of `env -0` between the sentinels, without shell bookkeeping. */
export function parseShellEnv(stdout: string): Record<string, string> {
  const begin = stdout.indexOf(BEGIN)
  const end = begin === -1 ? -1 : stdout.indexOf(END, begin + BEGIN.length)
  if (begin === -1 || end === -1) return {}
  const out: Record<string, string> = {}
  for (const entry of stdout.slice(begin + BEGIN.length, end).split('\0')) {
    const eq = entry.indexOf('=')
    if (eq <= 0) continue
    const name = entry.slice(0, eq).replace(/^\s+/, '')
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || SKIP.has(name) || name.startsWith('BASH_FUNC_')) continue
    out[name] = entry.slice(eq + 1)
  }
  return out
}

/** The base environment plus every shell variable it lacks (the server's own values always win). */
export function withShellGaps(base: NodeJS.ProcessEnv, shell: Record<string, string>): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base }
  for (const [name, value] of Object.entries(shell)) if (out[name] === undefined || out[name] === '') out[name] = value
  return out
}

export type ShellEnvReader = () => Promise<Record<string, string>>

/** `$SHELL -l -i -c` (zsh reads `.zshrc` only when interactive), stdin closed, bounded in time. */
export const readUserShellEnv: ShellEnvReader = () => new Promise((resolve) => {
  if (process.platform === 'win32') { resolve({}); return }
  const shell = process.env.SHELL && process.env.SHELL.startsWith('/') ? process.env.SHELL : '/bin/zsh'
  let stdout = ''
  let done = false
  const finish = (value: Record<string, string>) => { if (!done) { done = true; resolve(value) } }
  try {
    const child = spawn(shell, ['-l', '-i', '-c', `printf '${BEGIN}'; /usr/bin/env -0; printf '${END}'`], { stdio: ['ignore', 'pipe', 'ignore'], env: process.env })
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({}) }, TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.on('error', () => { clearTimeout(timer); finish({}) })
    child.on('close', () => { clearTimeout(timer); finish(parseShellEnv(stdout)) })
  } catch { finish({}) }
})

/** A cached reader: one shell per few minutes, shared by concurrent builds. */
export function cachedShellEnv(read: ShellEnvReader = readUserShellEnv, now: () => number = Date.now): ShellEnvReader {
  let value: { env: Record<string, string>; until: number } | null = null
  let pending: Promise<Record<string, string>> | null = null
  return () => {
    if (value && now() < value.until) return Promise.resolve(value.env)
    if (!pending) {
      pending = read().catch(() => ({})).then((env) => {
        value = { env, until: now() + (Object.keys(env).length ? SUCCESS_TTL_MS : FAILURE_TTL_MS) }
        pending = null
        return env
      })
    }
    return pending
  }
}

export const userShellEnv = cachedShellEnv()
