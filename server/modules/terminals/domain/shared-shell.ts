/**
 * The terminal the commands of a mission's replies share: what one of them did (a variable, a folder)
 * is there for the next. Pure rules; the shells' side is in `server/shell-integration/`.
 */

export type SharedShellKind = 'zsh' | 'bash' | 'fish' | 'powershell'

/** The shells whose shim knows how to take a command from the app; null for any other. */
export function sharedShellKind(shell: string): SharedShellKind | null {
  const base = shell.replace(/\\/g, '/').split('/').pop()!.toLowerCase().replace(/\.exe$/, '')
  if (base === 'zsh' || base === 'bash' || base === 'fish') return base
  return base === 'pwsh' || base === 'powershell' ? 'powershell' : null
}

/** The key each shim listens to: nobody presses it, and it writes nothing where it is not bound. */
export const TAKE_KEYS: Record<SharedShellKind, string> = {
  zsh: '\x18\x1d',
  bash: '\x18\x1d',
  fish: '\x1b[24~s',
  powershell: '\x1b[24~s',
}

/**
 * What a shell does on that key, as its prompt mark tells: `run` the command left for it, only `fill` its
 * line with it (Enter is ours), or nothing but getting ready (`type`: the command is typed on an empty line).
 */
export type TakeMode = 'run' | 'fill' | 'type'

/** Null for a shell that says itself that it cannot. */
export const takeMode = (told: string | undefined): TakeMode | null => (told === 'no' ? null : told === 'run' || told === 'fill' ? told : 'type')

/** What is typed once the shell has answered the key. A tab would ask it to complete the line. */
export function keysOnceTaken(mode: TakeMode, command: string): string {
  return mode === 'run' ? '' : mode === 'fill' ? '\r' : `\x15${command.replace(/\t/g, ' ')}\r`
}

/** One line that a shell can take: nothing in it moves the cursor or presses a key. */
// eslint-disable-next-line no-control-regex
export const isOneCommand = (command: string): boolean => !!command.trim() && command.length <= 2000 && !/[\x00-\x08\x0a-\x1f\x7f]/.test(command)

/** What a terminal answers on its own (cursor position, colors, focus, mouse): not something the person has typed. */
// eslint-disable-next-line no-control-regex
const REPLIES = /^(?:\x1b\[[?>]?[\d;]*[cRnuy]|\x1b\[\??[\d;]*\$y|\x1b\[[IO]|\x1b\[<[\d;]+[Mm]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/
export const isTerminalReply = (keys: string): boolean => REPLIES.test(keys)

/** A title, a color, a movement of the cursor: what a terminal is told, and nobody reads. */
// eslint-disable-next-line no-control-regex
const SEQUENCES = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[PX^_][^\x1b]*\x1b\\|[ -/]*[0-OQ-WYZ\\`-~])/g
/** One that goes on for longer has no end. */
const SEQUENCE_MAX = 8 * 1024

/**
 * Whether there is something to read in what a terminal is sent.
 * `rest`: a sequence that has not arrived whole, which goes before what comes next.
 */
export function legible(text: string): { is: boolean; rest: string } {
  const plain = text.replace(SEQUENCES, '')
  const cut = plain.indexOf('\x1b')
  const rest = cut < 0 ? '' : plain.slice(cut)
  // eslint-disable-next-line no-control-regex
  return { is: rest.length > SEQUENCE_MAX || /[^\s\x00-\x1f\x7f]/.test(plain.slice(0, plain.length - rest.length)), rest }
}

export type ShellVariables = ReadonlyMap<string, string>

/** The variables a shell leaves at each prompt: NAME=value, one after another with a NUL between them. */
export function parseVariables(text: string): ShellVariables {
  const variables = new Map<string, string>()
  for (const entry of text.split('\0')) {
    const at = entry.indexOf('=')
    if (at > 0) variables.set(entry.slice(0, at), entry.slice(at + 1))
  }
  return variables
}

/** Belong to one shell, or follow from where it is. */
const OWN = new Set(['_', 'PWD', 'OLDPWD', 'SHLVL', 'COLUMNS', 'LINES'])
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** What the commands of a shell changed in its variables since its first prompt; null is one they removed. */
export function changedVariables(first: ShellVariables, last: ShellVariables): Array<[string, string | null]> {
  const changes: Array<[string, string | null]> = []
  for (const [name, value] of last) if (!OWN.has(name) && NAME.test(name) && first.get(name) !== value) changes.push([name, value])
  for (const name of first.keys()) if (!last.has(name) && !OWN.has(name) && NAME.test(name)) changes.push([name, null])
  return changes
}

/**
 * Those changes over the ones the shell had been given itself when it was opened.
 * `leaving`: the folder the mission no longer works in, whose paths are of no use in the new one.
 */
export function carriedVariables(given: ReadonlyArray<readonly [string, string | null]>, since: ReadonlyArray<readonly [string, string | null]>, leaving: string | null = null): Array<[string, string | null]> {
  return [...new Map([...given, ...since])].filter(([, value]) => !leaving || !value?.includes(leaving))
}

/** Those changes as lines of a shell's start-up file, after the person's own. */
export function restoreLines(kind: SharedShellKind, changes: ReadonlyArray<readonly [string, string | null]>): string {
  return changes.map(([name, value]) => {
    if (kind === 'powershell') return value === null ? `Remove-Item -LiteralPath 'Env:${name}' -ErrorAction SilentlyContinue\n` : `$env:${name} = '${value.replace(/'/g, "''")}'\n`
    if (kind === 'fish') return value === null ? `set -e ${name}\n` : `set -gx ${name} '${value.replace(/[\\']/g, '\\$&')}'\n`
    return value === null ? `unset ${name}\n` : `export ${name}='${value.replace(/'/g, `'\\''`)}'\n`
  }).join('')
}
