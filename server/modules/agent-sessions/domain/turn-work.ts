/** What the calls of an agent did, in the few kinds that a person tells apart, and how many of each. Pure. */
import { structuredPatch } from 'diff'

export type WorkKind = 'read' | 'search' | 'edit' | 'run' | 'web' | 'agent' | 'app' | 'tool'
export type CallState = 'running' | 'done' | 'failed' | 'asked' | 'cut'
export interface TurnCall {
  id: string
  tool: string
  /** `plan`: nobody counts it as work. It reads or moves the plan, says that a message was read, looks for the agent's own tools or waits for its sub-agents. */
  do: WorkKind | 'plan'
  files: string[]
  added: number
  removed: number
  startedAt: string
  endedAt: string | null
  /** `asked`: Specrails held it until the person agrees. `cut`: its turn was cut before it ended. Neither failed. */
  state: CallState
}

export interface TurnWork {
  kind: 'turn-work'
  v: 1
  turnId: string
  startedAt: string
  /** Null while more calls may come. */
  endedAt: string | null
  calls: number
  running: number
  /** Tools that could not do what they were asked. */
  failed: number
  /** Commands that ran and ended with an error, as a test that does not pass yet: the everyday of the work, and no fault of a tool. Rows of before count them in `failed`. */
  erred?: number
  asked: number
  /** What is over, by kind, in the order it was first done. `n`: files for `read` and `edit`, calls for the rest. */
  did: Array<{ do: WorkKind; n: number; added?: number; removed?: number }>
  /** How many of its calls launched sub-agents, for a screen that has another place for them. */
  agents?: { calls: number; running: number; failed: number }
}

const KINDS: Record<Exclude<WorkKind, 'app' | 'tool'> | 'plan', string[]> = {
  read: ['Read', 'read_file', 'view', 'NotebookRead'],
  search: ['Grep', 'Glob', 'LS', 'grep', 'glob', 'search', 'list_dir'],
  edit: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write', 'edit', 'create', 'write_file', 'replace', 'apply_patch', 'applyPatch', 'patch', 'fileChange', 'file_change', 'str_replace_editor', 'str_replace_based_edit_tool'],
  run: ['Bash', 'BashOutput', 'shell', 'local_shell', 'exec', 'exec_command', 'commandExecution', 'run_command'],
  web: ['WebFetch', 'WebSearch', 'webSearch', 'web_search', 'web_fetch'],
  agent: ['Task', 'Agent', 'spawnAgent', 'spawn_agent', 'agent.spawnAgent'],
  plan: ['TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'update_plan', 'ToolSearch', 'agent.wait'],
}
const BY_TOOL = new Map(Object.entries(KINDS).flatMap(([kind, tools]) => tools.map((tool) => [tool, kind as WorkKind | 'plan'])))
/** Specrails' own: `mcp__<server>__<tool>` (Claude) or `<server>.<tool>` (Codex). */
const OWN_TOOL = /^mcp__specrails|(^|[._])specrails_/
/** What an agent does through them that it also does with tools of its own. */
const OWN_ACTIONS: Record<string, Record<string, WorkKind | 'plan'>> = {
  integrations: { code_read: 'read', code_tree: 'search', code_find: 'search', code_search: 'search' },
  mission: { plan: 'plan', acknowledge_inputs: 'plan', subagent_start: 'agent', subagent_wait: 'plan', subagent_list: 'plan', subagent_stop: 'plan' },
}

export function workKindOf(tool: string, input?: unknown): WorkKind | 'plan' {
  const known = BY_TOOL.get(tool)
  if (known) return known
  if (!OWN_TOOL.test(tool)) return 'tool'
  const actions = OWN_ACTIONS[/specrails_([a-z]+)$/.exec(tool)?.[1] ?? '']
  return actions?.[isRecord(input) ? String(input.action) : ''] ?? 'app'
}

/** What Claude itself answers to the calls that a stop cuts, for the agent to read. Codex says nothing of them. */
const CUT_BY_A_STOP = /^(The user doesn't want to proceed with this tool use\.|\[Request interrupted by user)/

/**
 * How a call ended. Providers tell as an error that Specrails held it until the person agrees, that it sent the agent back
 * to what the person wrote, and that it was stopped, but nothing failed. The output can be cut short, so it is matched, not
 * parsed.
 */
export function callOutcome({ name, isError, output }: { name: string; isError?: boolean; output?: string | null }): Exclude<CallState, 'running'> {
  if (!isError) return 'done'
  if (CUT_BY_A_STOP.test(output ?? '')) return 'cut'
  const held = OWN_TOOL.test(name) ? /\\?"(?:code|backendCode)\\?"\s*:\s*\\?"(confirmation_required|person-only)\\?"/.exec(output ?? '')?.[1] : undefined
  return held === 'confirmation_required' ? 'asked' : held ? 'done' : 'failed'
}

type Json = Record<string, unknown>
interface Lines { added: number; removed: number }
const textOf = (from: Json, ...keys: string[]): string | null => {
  for (const key of keys) if (typeof from[key] === 'string') return from[key]
  return null
}
const linesOf = (value: string): number => value ? value.replace(/\n$/, '').split('\n').length : 0
const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

const ofPatch = (lines: string[]): Lines => ({
  added: lines.filter((line) => /^\+(?!\+\+ )/.test(line)).length,
  removed: lines.filter((line) => /^-(?!-- )/.test(line)).length,
})

/** Counted, not drawn: a change too long to compare counts as all of it. */
function between(before: string, after: string): Lines {
  if (!before) return { added: linesOf(after), removed: 0 }
  // What is given is a part of a file: its last line is as whole as the others.
  const whole = (part: string): string => !part || part.endsWith('\n') ? part : `${part}\n`
  const patch = structuredPatch('a', 'b', whole(before), whole(after), '', '', { context: 0, timeout: 25, maxEditLength: 1_000 })
  return patch ? ofPatch(patch.hunks.flatMap(({ lines }) => lines)) : { added: linesOf(after), removed: linesOf(before) }
}

/** Codex: one change for each file. A new or a deleted file comes as its content, the others as a patch. */
function ofChange(change: Json): Lines {
  const diff = textOf(change, 'diff', 'unified_diff', 'patch') ?? ''
  if (/^@@/m.test(diff)) return ofPatch(diff.split('\n'))
  const kind = isRecord(change.kind) ? change.kind.type : change.kind
  return kind === 'delete' ? { added: 0, removed: linesOf(diff) } : { added: linesOf(diff), removed: 0 }
}

/** The files a call names and the lines it changes in them. They are counted here and stay here. */
export function touchedBy(tool: string, input: unknown): Pick<TurnCall, 'files' | 'added' | 'removed'> {
  const kind = workKindOf(tool, input)
  const given: Json = Array.isArray(input) ? { changes: input } : typeof input === 'string' ? { patch: input } : isRecord(input) ? input : {}
  const file = textOf(given, 'file_path', 'filePath', 'notebook_path', 'path')
  if (kind === 'read') return { files: file ? [file] : [], added: 0, removed: 0 }
  if (kind !== 'edit') return { files: [], added: 0, removed: 0 }
  const files = file ? [file] : []
  const lines: Lines[] = []
  const patch = textOf(given, 'patch', 'input', 'diff')
  if (Array.isArray(given.changes)) {
    for (const change of given.changes.filter(isRecord)) {
      const path = textOf(change, 'path', 'file')
      if (path) files.push(path)
      lines.push(ofChange(change))
    }
  } else if (patch !== null) {
    const parts = patch.split('\n')
    files.push(...parts.flatMap((line) => /^(?:\*\*\* (?:Add|Update|Delete) File: |\+\+\+ (?:b\/)?)(.+)$/.exec(line)?.[1] ?? []))
    lines.push(ofPatch(parts))
  } else {
    for (const edit of Array.isArray(given.edits) ? given.edits.filter(isRecord) : [given]) {
      lines.push(between(
        textOf(edit, 'old_string', 'old_str', 'oldText', 'old_text') ?? '',
        textOf(edit, 'new_string', 'new_str', 'newText', 'new_text', 'new_source', 'content', 'file_text', 'contents', 'text') ?? '',
      ))
    }
  }
  return {
    files: [...new Set(files)],
    added: lines.reduce((sum, { added }) => sum + added, 0),
    removed: lines.reduce((sum, { removed }) => sum + removed, 0),
  }
}

const countsOf = (calls: readonly TurnCall[]) => ({
  calls: calls.length,
  running: calls.filter(({ endedAt }) => endedAt === null).length,
  failed: calls.filter((call) => call.state === 'failed' && call.do !== 'run').length,
})

/** `endedAt`: when its line was closed; null while more calls may come. */
export function workOf(turnId: string, { startedAt, calls }: { startedAt: string; calls: readonly TurnCall[] }, endedAt: string | null): TurnWork {
  const seen = calls.filter((call) => call.do !== 'plan')
  const over = seen.filter((call) => call.endedAt !== null)
  const did = [...new Set(over.map((call) => call.do as WorkKind))].map((kind) => {
    const own = over.filter((call) => call.do === kind)
    const n = kind === 'read' || kind === 'edit' ? new Set(own.flatMap(({ files, id }) => files.length ? files : [`call:${id}`])).size : own.length
    const done = own.filter(({ state }) => state === 'done')
    const added = done.reduce((sum, call) => sum + call.added, 0)
    const removed = done.reduce((sum, call) => sum + call.removed, 0)
    return { do: kind, n, ...(added ? { added } : {}), ...(removed ? { removed } : {}) }
  })
  const agents = seen.filter((call) => call.do === 'agent')
  const erred = seen.filter((call) => call.state === 'failed' && call.do === 'run').length
  // Its time is that of its calls, not of what came after them.
  const last = over.reduce((end, call) => call.endedAt! > end ? call.endedAt! : end, startedAt)
  return {
    kind: 'turn-work',
    v: 1,
    turnId,
    startedAt,
    endedAt: endedAt === null ? null : seen.length > over.length ? endedAt : last,
    ...countsOf(seen),
    ...(erred ? { erred } : {}),
    asked: over.filter(({ state }) => state === 'asked').length,
    did,
    ...(agents.length ? { agents: countsOf(agents) } : {}),
  }
}
