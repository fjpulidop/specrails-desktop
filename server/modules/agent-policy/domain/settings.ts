/**
 * Merging the policy hook into a Claude settings object without touching
 * anything else in it.
 *
 * A hook entry is OURS when its command names the hook script
 * (`specrails-policy-hook`). Merge removes every entry of ours (from any event,
 * so an older install under another event is cleaned up) and appends the
 * current one; strip only removes ours. Every other key — the mission
 * connectors' `deniedMcpServers`, a project's own hooks, permissions — is kept
 * byte-for-byte in value. The limit of the agent's shell (`limitShell`) is ours
 * too, and goes with the hook. Pure.
 */

export const POLICY_HOOK_SCRIPT_NAME = 'specrails-policy-hook'
/** Seconds Claude waits for the hook before treating it as a non-blocking error (the tool then runs). */
const POLICY_HOOK_TIMEOUT_SECONDS = 10
/**
 * How long a command of the agent's shell holds its turn: when the agent does not say, and at most, because told the first
 * one it asks for more just where it fears that something hangs. Past it, Claude goes on with it in the background.
 */
const SHELL_LIMITS: Readonly<Record<string, string>> = { BASH_DEFAULT_TIMEOUT_MS: '60000', BASH_MAX_TIMEOUT_MS: '90000' }
/** Whether these variables say already how long a command may take. */
export const hasShellLimit = (env: Record<string, unknown>): boolean => Object.keys(SHELL_LIMITS).some(name => env[name] !== undefined)

export type ClaudeSettings = Record<string, unknown>

interface HookCommand { type?: unknown; command?: unknown; [key: string]: unknown }
interface HookGroup { matcher?: unknown; hooks?: unknown; [key: string]: unknown }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPolicyHookCommand(command: unknown): boolean {
  return typeof command === 'string' && command.includes(POLICY_HOOK_SCRIPT_NAME)
}

/** The hook group this module owns, for a fully quoted command line. */
function policyHookGroup(command: string): HookGroup {
  return { matcher: '*', hooks: [{ type: 'command', command, timeout: POLICY_HOOK_TIMEOUT_SECONDS }] }
}

/** A test that hangs must not hold a turn for the two minutes Claude gives it. A limit that is already set wins. */
export function limitShell(settings: ClaudeSettings): ClaudeSettings {
  const env = isRecord(settings.env) ? settings.env : {}
  return hasShellLimit(env) ? settings : { ...settings, env: { ...env, ...SHELL_LIMITS } }
}
function withoutShellLimit(settings: ClaudeSettings): ClaudeSettings {
  if (!isRecord(settings.env)) return { ...settings }
  const { env: theirs, ...next } = settings, env = Object.fromEntries(Object.entries(theirs as Record<string, unknown>).filter(([name, value]) => SHELL_LIMITS[name] !== value))
  return Object.keys(env).length || !Object.keys(theirs as Record<string, unknown>).length ? { ...next, env } : next
}

/** Remove our entries; returns a new object (input untouched). */
export function stripPolicyHook(settings: ClaudeSettings): ClaudeSettings {
  const next = withoutShellLimit(settings)
  if (!isRecord(settings.hooks)) return next
  const hooks: Record<string, unknown> = {}
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) { hooks[event] = groups; continue }
    const kept: unknown[] = []
    for (const group of groups as unknown[]) {
      if (!isRecord(group) || !Array.isArray((group as HookGroup).hooks)) { kept.push(group); continue }
      const commands = ((group as HookGroup).hooks as unknown[]).filter((hook) => !(isRecord(hook) && isPolicyHookCommand((hook as HookCommand).command)))
      if (commands.length === ((group as HookGroup).hooks as unknown[]).length) kept.push(group)
      else if (commands.length > 0) kept.push({ ...group, hooks: commands })
    }
    if (kept.length > 0) hooks[event] = kept
  }
  if (Object.keys(hooks).length > 0) next.hooks = hooks
  else delete next.hooks
  return next
}

/** Install (or refresh) our PreToolUse hook; returns a new object. */
export function mergePolicyHook(settings: ClaudeSettings, command: string): ClaudeSettings {
  const next = stripPolicyHook(settings)
  const hooks = isRecord(next.hooks) ? { ...next.hooks } : {}
  const pre = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse as unknown[]] : []
  pre.push(policyHookGroup(command))
  hooks.PreToolUse = pre
  return { ...next, hooks }
}

/** POSIX single-quote (or Windows double-quote) one argument for a hook command line. */
function quoteHookArg(value: string, platform: string = process.platform): string {
  if (platform === 'win32') return `"${value.replace(/"/g, '\\"')}"`
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The hook command line: `<node> <script> --specrails-home <dir> --app-ports <port,…>`. */
export function policyHookCommand(input: { node: string; script: string; specrailsHome: string; appPorts: readonly number[]; platform?: string }): string {
  const q = (value: string) => quoteHookArg(value, input.platform)
  return [q(input.node), q(input.script), '--specrails-home', q(input.specrailsHome), '--app-ports', q(input.appPorts.join(','))].join(' ')
}

/** True when `settings` carries any hook entry of ours (whatever its exact command). */
export function hasAnyPolicyHook(settings: ClaudeSettings): boolean {
  if (!isRecord(settings.hooks)) return false
  return Object.values(settings.hooks).some((groups) => Array.isArray(groups) && (groups as unknown[]).some((group) =>
    isRecord(group) && Array.isArray(group.hooks) && (group.hooks as unknown[]).some((hook) => isRecord(hook) && isPolicyHookCommand(hook.command))))
}
