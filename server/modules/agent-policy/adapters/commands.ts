/**
 * What an agent hands to Specrails to run or to read (a process, a terminal, a proof, a check, a connected tool, a file
 * to attach) goes through no hook, and some assistants have none. What is off limits in its own shell is off limits here.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isAgentPolicyHookEnabled } from '../../../feature-flags'
import { resolveSpecrailsHome } from '../../../util/specrails-home'
import { evaluateOffLimits, isOffLimitsFile, namesOffLimitsAddress, type OffLimitsFacts } from '../domain/rules'
import { appPorts } from './install'

/** The rules read paths as a Unix shell has them: `C:\a` is `/C:/a`. */
export function asRead(text: string, home: string, platform: string = process.platform): string {
  if (platform !== 'win32') return text
  return text.replace(/%USERPROFILE%|\$env:USERPROFILE/gi, () => home).replace(/\\/g, '/').replace(/(?<![\w/])([a-z]):\//gi, '/$1:/')
}

/** Where it really is; of what does not exist yet, the folder it would be in. `known`: what the disk said before, not to ask it twice. */
export function realpathAsRead(file: string, platform: string = process.platform, resolve: (file: string) => string = fs.realpathSync, known = new Map<string, string>()): string {
  // Longer than any path.
  if (file.length > 4096) return file
  const missing: string[] = []
  let found: string | undefined
  for (let at = file; found === undefined; at = path.posix.dirname(at)) {
    found = known.get(at)
    if (found !== undefined) break
    // `/C:/a` is how the rules have it, not how Windows does.
    const own = platform === 'win32' ? at.replace(/^\/([a-z]:)/i, '$1') : at
    try { found = asRead(resolve(own), '', platform); known.set(at, found) } catch {
      if (path.posix.dirname(at) === at) return file
      missing.push(at)
    }
  }
  for (const at of missing.reverse()) { found = path.posix.join(found, path.posix.basename(at)); known.set(at, found) }
  return found
}

const factsIn = (cwd: string | null): OffLimitsFacts => {
  const home = os.homedir(), known = new Map<string, string>()
  return {
    home: asRead(home, home), specrailsHome: asRead(resolveSpecrailsHome(), home), cwd: cwd === null ? null : asRead(cwd, home), appPorts: appPorts(),
    realpath: (file) => realpathAsRead(file, process.platform, fs.realpathSync, known),
  }
}
const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`

/** A line of Windows, in the two ways a `\"` of it can be meant: a folder that ends there, or a quote that stays in its word. */
function linesAsRead(line: string, home: string): string[] {
  const kept = line.split('\\"')
  return process.platform === 'win32' && kept.length > 1 ? [asRead(line, home), kept.map((part) => asRead(part, home)).join('\\"')] : [asRead(line, home)]
}

/**
 * Why an agent's command is not run, or null. A list is an executable and its arguments, which no shell opens. `cwd`: where it
 * will run, which is what its relative paths are read from; null when that is not known. `env`: what is set for it.
 */
export function refusedCommand(command: string | readonly string[], cwd: string | null, env: Readonly<Record<string, string>> = {}): string | null {
  if (!isAgentPolicyHookEnabled()) return null
  const line = typeof command === 'string' ? command : command.map(quoted).join(' ')
  // A word is read before it is quoted: what quotes it is ours, and no path.
  const home = os.homedir(), facts = factsIn(cwd), word = (text: string): string => quoted(asRead(text, home))
  const given = Object.entries(env).filter(([name]) => /^[A-Za-z_]\w*$/.test(name)).map(([name, value]) => `${name}=${word(value)} `).join('')
  for (const read of typeof command === 'string' ? linesAsRead(command, home) : [command.map(word).join(' ')]) {
    const decision = evaluateOffLimits(given + read, facts)
    if (decision) return `${decision.reason} Refused: ${line.length > 200 ? `${line.slice(0, 200)}…` : line}`
  }
  return null
}

/** The folders where a check of a project may run: a Spec's checkout, also of one of several repositories, and the project's own. */
export function checkFolders(project: { slug: string; path: string }): string[] {
  const checkouts = path.join(resolveSpecrailsHome(), '.specrails', 'projects', project.slug, 'worktrees')
  return [path.join(checkouts, 'run'), path.join(checkouts, 'repository', 'run'), project.path]
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
/** The same for one that is left written, as a check or a connected server: `{ command, args, cwd, env }` or `{ url }`. */
export function refusedEntry(value: unknown, folders: readonly string[] = []): string | null {
  const entry = record(value)
  if (typeof entry.command === 'string') {
    const words = [entry.command, ...(Array.isArray(entry.args) ? entry.args.map(String) : [])]
    const env = Object.fromEntries(Object.entries(record(entry.env)).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
    const cwds = folders.length ? folders.map((folder) => path.resolve(folder, typeof entry.cwd === 'string' ? entry.cwd : '.')) : [null]
    for (const cwd of cwds) { const refused = refusedCommand(words, cwd, env); if (refused) return refused }
  }
  return refusedAddress(entry.url)
}

/** Why a file is not read for an agent, or null. */
export function refusedFile(file: string): string | null {
  return isAgentPolicyHookEnabled() ? isOffLimitsFile(asRead(path.resolve(file), os.homedir()), factsIn(null))?.reason ?? null : null
}

/** Why an address is not given to an agent's tools, or null. */
export function refusedAddress(address: unknown): string | null {
  return isAgentPolicyHookEnabled() ? namesOffLimitsAddress(address, appPorts())?.reason ?? null : null
}
