/**
 * A process left running after the shell command that started it ends: put in
 * the background with `&` and neither waited for nor stopped in that command,
 * or started through `nohup`, `setsid` or `disown`. Only the agent knows it is
 * there. In a Spec's build the person could not read its log or stop it,
 * while a process started through Specrails shows in the mission's Processes.
 *
 * What counts (stack-neutral; no tool, engine or path is special):
 * - `nohup`, `setsid` or `disown`, anywhere in the command line;
 * - a command ending in `&` with no `wait`, `kill`, `pkill` or `killall`
 *   after it, and no `trap` anywhere, in the same command line.
 *
 * Not counted: `a & b & wait`, a background server stopped by the same
 * command (`… & pid=$!; …; kill $pid`), a backgrounded `timeout …` (it ends by
 * itself), and heredoc bodies (data). Pure; never throws.
 */
import { readCommandWords, type CommandWords, type ShellWord } from './shell'

export type DetachKind = 'detacher' | 'background'

const DETACHERS = new Set(['nohup', 'setsid', 'disown'])
/** What settles a backgrounded command started before it, in the same command line. */
const SETTLERS = new Set(['wait', 'kill', 'pkill', 'killall'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '{', '}', '!', 'time'])
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nice', 'env', 'stdbuf', 'caffeinate'])
const MAX_DEPTH = 4

/** The command's own name, after keywords, assignments and transparent wrappers. */
function headOf(words: ShellWord[]): { head: string; rest: ShellWord[] } {
  let rest = words
  for (let guard = 0; guard < 16 && rest.length > 0; guard++) {
    const text = rest[0]!.text
    const name = text.split('/').pop() ?? ''
    if (KEYWORDS.has(text) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(text)) { rest = rest.slice(1); continue }
    if (WRAPPERS.has(name)) {
      let j = 1
      while (j < rest.length && (rest[j]!.text.startsWith('-') || (name === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[j]!.text)))) j++
      rest = rest.slice(j)
      continue
    }
    return { head: name, rest }
  }
  return { head: '', rest }
}

/** The script a `sh -c …` or `eval …` runs, when it says one. */
function innerScript(head: string, rest: ShellWord[]): string | undefined {
  if (head === 'eval') return rest.slice(1).map((word) => word.text).join(' ')
  if (!SHELLS.has(head)) return undefined
  const flag = rest.findIndex((word, index) => index > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(word.text))
  return flag === -1 ? undefined : rest[flag + 1]?.text
}

function scan(script: string, home: string, depth: number): DetachKind | null {
  if (depth > MAX_DEPTH) return null
  let pending = false
  // A trap cleans up on exit whatever was put in the background, before or after it.
  let trapped = false
  for (const command of readCommandWords(script, home) as CommandWords[]) {
    const { head, rest } = headOf(command.words)
    if (DETACHERS.has(head)) return 'detacher'
    const inner = innerScript(head, rest)
    if (inner !== undefined) {
      const found = scan(inner, home, depth + 1)
      if (found) return found
    }
    if (head === 'trap') trapped = true
    if (SETTLERS.has(head)) pending = false
    if (command.background && head && head !== 'timeout') pending = true
  }
  return pending && !trapped ? 'background' : null
}

/** How a command line leaves a process running after it ends, or null. */
export function findDetachedLaunch(script: string, home: string): DetachKind | null {
  try {
    return scan(script, home, 0)
  } catch {
    return null
  }
}
