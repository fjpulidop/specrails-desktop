/**
 * Composer slash commands: a few words typed at the start of the composer that
 * run an existing mission capability instead of becoming a message, the way a
 * terminal agent's `/model` or `/compact` do. Anything else that starts with a
 * slash (a provider's own command, the `/` actions' text) is sent unchanged.
 *
 * Every command maps to a capability that already exists in the app and in the
 * MCP v2 surface (`mcp`), so a terminal user and an MCP client do the same thing.
 */

export type SlashCommandId = 'model' | 'effort' | 'plan' | 'compact' | 'interrupt' | 'steer' | 'queue' | 'cost' | 'help'

interface SlashCommandSpec {
  id: SlashCommandId
  /** Typed names, the canonical one first (`/compact` and `/fresh` are one command). */
  names: readonly string[]
  /** What may follow the name: a model, an effort level or a message. */
  arg?: 'model' | 'effort' | 'message'
  /** The argument is required (`/steer` needs a message). */
  argRequired?: boolean
  /** The same capability over MCP v2 (shown in /help). */
  mcp: string
}

export const SLASH_COMMANDS: readonly SlashCommandSpec[] = [
  { id: 'model', names: ['model'], arg: 'model', mcp: 'specrails_missions(update, model)' },
  { id: 'effort', names: ['effort'], arg: 'effort', mcp: 'specrails_missions(update, effort)' },
  { id: 'plan', names: ['plan'], mcp: 'specrails_missions(get, fields:["plan"])' },
  { id: 'compact', names: ['compact', 'fresh'], mcp: 'specrails_missions(renew)' },
  { id: 'interrupt', names: ['interrupt'], arg: 'message', mcp: 'specrails_missions(abort)' },
  { id: 'steer', names: ['steer'], arg: 'message', argRequired: true, mcp: 'specrails_missions(send, deliveryMode:"steer")' },
  { id: 'queue', names: ['queue'], arg: 'message', argRequired: true, mcp: 'specrails_missions(send, deliveryMode:"queue")' },
  { id: 'cost', names: ['cost'], mcp: 'specrails_missions(cost)' },
  { id: 'help', names: ['help'], mcp: 'specrails_system(help)' },
]

const BY_NAME = new Map<string, SlashCommandSpec>(SLASH_COMMANDS.flatMap((command) => command.names.map((name) => [name, command] as const)))

export interface ParsedSlashCommand {
  command: SlashCommandSpec
  /** The name as typed (lowercase). */
  name: string
  /** Everything after the name, trimmed (may be empty). */
  args: string
}

/**
 * A known command at the very start of the draft (`/model opus`), or null.
 * Null means "send the text as typed": an unknown `/word`, a path (`/usr/bin`),
 * a slash later in the text, or a required argument that is missing.
 */
export function parseSlashCommand(text: string): ParsedSlashCommand | null {
  const match = /^\/([A-Za-z]+)(?:(\s+)([\s\S]*))?$/.exec(text.trim())
  if (!match) return null
  const name = match[1].toLowerCase()
  const command = BY_NAME.get(name)
  if (!command) return null
  const args = (match[3] ?? '').trim()
  if (!command.arg && args) return null
  if (command.argRequired && !args) return null
  return { command, name, args }
}

/** True when the command acts on a message the person typed after it. */
export function isMessageCommand(parsed: ParsedSlashCommand): boolean {
  return parsed.command.arg === 'message' && parsed.args.length > 0
}

/**
 * Commands for the `/` palette, given what follows the slash: a name prefix
 * first, then a name containing it. Empty: every command, in catalogue order.
 */
export function matchSlashCommands(query: string): SlashCommandSpec[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...SLASH_COMMANDS]
  const prefix: SlashCommandSpec[] = []
  const inside: SlashCommandSpec[] = []
  for (const command of SLASH_COMMANDS) {
    if (command.names.some((name) => name.startsWith(q))) prefix.push(command)
    else if (command.names.some((name) => name.includes(q))) inside.push(command)
  }
  return [...prefix, ...inside]
}

interface SlashArgumentContext {
  command: SlashCommandSpec
  /** The argument typed so far (up to the caret). */
  query: string
  /** Where the argument starts and the caret is, in the draft. */
  start: number
  end: number
}

/**
 * The caret sits in the argument of a command that completes its argument
 * (`/model op|`, `/effort |`): the palette offers the choices.
 */
export function slashArgumentContext(text: string, caret = text.length): SlashArgumentContext | null {
  const leading = text.length - text.trimStart().length
  const match = /^\/([A-Za-z]+)(\s+)(\S*)$/.exec(text.slice(leading, caret))
  if (!match) return null
  const command = BY_NAME.get(match[1].toLowerCase())
  if (!command || (command.arg !== 'model' && command.arg !== 'effort')) return null
  // The argument runs to the end of the draft: nothing after the caret but spaces.
  if (text.slice(caret).trim()) return null
  const start = leading + 1 + match[1].length + match[2].length
  return { command, query: match[3], start, end: caret }
}

/** The `/name` the palette inserts for a command (with a space when an argument follows). */
export function slashInsertText(command: SlashCommandSpec): string {
  return `/${command.names[0]}${command.arg ? ' ' : ''}`
}

/** The model a `/model` argument names: its value or label, case-insensitively; a unique prefix
 *  also counts, a current version winning over the archived ones. */
export function resolveModelArg<T extends { value: string; label: string; archived?: boolean }>(arg: string, models: readonly T[]): T | null {
  const q = arg.trim().toLowerCase()
  if (!q) return null
  const exact = models.find((model) => model.value.toLowerCase() === q || model.label.toLowerCase() === q)
  if (exact) return exact
  const prefixed = models.filter((model) => model.value.toLowerCase().startsWith(q) || model.label.toLowerCase().startsWith(q))
  const current = prefixed.filter((model) => !model.archived)
  const matches = current.length ? current : prefixed
  return matches.length === 1 ? matches[0] : null
}

/** The effort level an `/effort` argument names (exact or a unique prefix). */
export function resolveEffortArg(arg: string, efforts: readonly string[]): string | null {
  const q = arg.trim().toLowerCase()
  if (!q) return null
  if (efforts.includes(q)) return q
  const prefixed = efforts.filter((level) => level.startsWith(q))
  return prefixed.length === 1 ? prefixed[0] : null
}
