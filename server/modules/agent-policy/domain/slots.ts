/**
 * Execution-slot steering: a Bash call that starts work of a slot class the
 * project declares (an executable its `commands` name, or a command line its
 * `match` globs cover) without going through the slot wrapper is turned back
 * with the wrapped form. Agent-facing only, like busy-wait steering: no
 * marker, no audit entry, nothing for the person. Stack-neutral: the project's
 * own declaration is the only list of commands.
 *
 * Wrapped means the simple command starts with `sr-slot`, `"$SPECRAILS_SLOT"`
 * or `specrails-core slot`: its arguments run inside the slot. A shell or
 * `eval` handed a script, and command substitutions, are read too.
 */
import { normaliseCommandWords, readCommandWords, type ShellWord } from './shell'
import { slotGlobMatches, type SlotLedgerClass } from '../../../shared/execution-slots'

export type SlotPolicyClass = Pick<SlotLedgerClass, 'name' | 'commands' | 'match'>

export interface SlotPolicyHit {
  /** The classes the command takes, in declaration order. */
  classes: string[]
  /** The command as read (words re-quoted for a shell). */
  command: string
}

const KEYWORDS = new Set(['if', 'then', 'do', 'else', 'elif', 'while', 'until', '!', '{', '}', 'time'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const MAX_DEPTH = 4
const COMMAND_SHOWN_MAX = 300

function wrapped(words: readonly ShellWord[]): boolean {
  const head = words[0]?.text ?? ''
  if (head === 'sr-slot' || head === '$SPECRAILS_SLOT' || head === '${SPECRAILS_SLOT}') return true
  return head === 'specrails-core' && words[1]?.text === 'slot'
}

/** A word as a shell reads it back: an expansion stays as written, anything unusual is single-quoted. */
function shellWord(word: ShellWord): string {
  if (word.dynamic || /^[A-Za-z0-9_@%+=:,./~-]+$/.test(word.text)) return word.text
  return `'${word.text.replace(/'/g, `'\\''`)}'`
}

function render(words: readonly ShellWord[]): string {
  const text = words.map(shellWord).join(' ')
  return text.length > COMMAND_SHOWN_MAX ? `${text.slice(0, COMMAND_SHOWN_MAX - 1)}…` : text
}

/**
 * `commands` name an executable's basename; `match` globs are tried on the
 * command as written (`./scripts/x --all`) and with its program reduced to the
 * basename (`x --all`).
 */
function classesOf(written: readonly ShellWord[], normalised: readonly ShellWord[], classes: readonly SlotPolicyClass[]): string[] {
  const head = normalised[0]!.text
  const bare = head.replace(/\.(exe|cmd|bat|com)$/i, '')
  const lines = [written.map((word) => word.text).join(' '), normalised.map((word) => word.text).join(' ')]
  return classes
    .filter((entry) => entry.commands.includes(head) || entry.commands.includes(bare) || entry.match.some((glob) => lines.some((line) => slotGlobMatches(glob, line))))
    .map((entry) => entry.name)
}

function scan(script: string, classes: readonly SlotPolicyClass[], home: string, depth: number): SlotPolicyHit | null {
  if (depth > MAX_DEPTH) return null
  for (const command of readCommandWords(script, home)) {
    let words = command.words
    while (words.length && KEYWORDS.has(words[0]!.text)) words = words.slice(1)
    const normalised = words.length ? normaliseCommandWords(words).words : []
    if (normalised.length && !wrapped(normalised)) {
      // The same words with the program as written (the normalised list is a suffix with its head reduced).
      const written = words.slice(words.length - normalised.length)
      const hit = classesOf(written, normalised, classes)
      if (hit.length) return { classes: hit, command: render(written) }
      const head = normalised[0]!.text
      let inner: string | null = null
      if (head === 'eval') inner = normalised.slice(1).map((word) => word.text).join(' ')
      else if (SHELLS.has(head)) {
        const flag = normalised.findIndex((word, index) => index > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(word.text))
        if (flag !== -1 && normalised[flag + 1]) inner = normalised[flag + 1]!.text
      }
      const nested = inner ? scan(inner, classes, home, depth + 1) : null
      if (nested) return nested
    }
    // Command substitutions run before the command, wrapped or not.
    for (const substitution of command.inner) {
      const nested = scan(substitution, classes, home, depth + 1)
      if (nested) return nested
    }
  }
  return null
}

/** The first command of `script` that takes a declared class outside the wrapper, or null. */
export function findUnwrappedSlotCommand(script: string, classes: readonly SlotPolicyClass[], home: string): SlotPolicyHit | null {
  if (!classes.length || !script.trim()) return null
  try { return scan(script, classes, home, 0) } catch { return null }
}

/** What the agent reads instead of the tool result: the wrapped form to run. */
export function slotGuidanceReason(hit: SlotPolicyHit): string {
  const names = hit.classes.join(',')
  return `This command is execution-slot work for this project (${hit.classes.length > 1 ? 'classes' : 'class'} ${names}): run it as \`sr-slot run ${names} -- ${hit.command}\` so heavy work on this machine takes turns. It waits for a free slot and prints its place in line; run it in the background if the wait may be long.`
}
