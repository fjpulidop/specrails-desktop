/**
 * Pure model of a turn's tool activity, as the transcript shows it: one compact
 * row per call (name, short arguments, status, duration) that expands to the
 * whole input and output, and an inline diff for file edits.
 *
 * Inputs come from `agent_tool` (`input`: a 200–1000 char preview, `detail`:
 * the whole input as JSON when it is longer) and sub-agent tool events (the
 * input object itself). Nothing here renders or fetches.
 */
import { diffWordsWithSpace, parsePatch, structuredPatch } from 'diff'
import type { WorkKind } from './turn-work'

export interface ToolCallView {
  id: string
  tool: string
  /** The kind of work it is, when the server says it. */
  do?: WorkKind
  /** Bounded preview of the input (JSON text, maybe cut). */
  input?: string
  /** The whole input as JSON (string fields maybe clipped, still parseable). */
  detail?: string
  detailTruncated?: boolean
  output?: string
  isError?: boolean
  /** Started (ISO). */
  at?: string
  /** Result arrived (ISO). */
  doneAt?: string
}

export type ToolCallStatus = 'running' | 'done' | 'asked' | 'error' | 'settled'

/**
 * Specrails held the call until the person agrees, or sent the agent back to
 * what the person wrote: providers report it as an error, but nothing failed.
 * The output may be a preview cut short, so it is matched, not parsed.
 */
function heldFor(call: ToolCallView): string | undefined {
  if (!call.isError || !/(^|[._])specrails_/.test(call.tool)) return undefined
  return /\\?"(?:code|backendCode)\\?"\s*:\s*\\?"(confirmation_required|person-only)\\?"/.exec(call.output ?? '')?.[1]
}

/** `settled`: the turn ended without a result event for this call (providers that report none). */
export function toolCallStatus(call: ToolCallView, turnLive: boolean): ToolCallStatus {
  const held = heldFor(call)
  if (call.output !== undefined) return held === 'confirmation_required' ? 'asked' : call.isError && !held ? 'error' : 'done'
  return turnLive ? 'running' : 'settled'
}

/** Elapsed ms: start to result, or to `now` while it runs; null without timestamps. */
export function toolCallDurationMs(call: ToolCallView, now: number, turnLive: boolean): number | null {
  const start = call.at ? Date.parse(call.at) : NaN
  if (Number.isNaN(start)) return null
  const end = call.doneAt ? Date.parse(call.doneAt) : turnLive && call.output === undefined ? now : NaN
  if (Number.isNaN(end)) return null
  return Math.max(0, end - start)
}

/** Terminal-style duration: 340ms, 4.2s, 1m 05s. */
export function formatToolDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

/** The input as an object, when the whole of it (or an uncut preview) parses. Codex gives the changes of files as a bare list. */
export function toolCallInput(call: Pick<ToolCallView, 'input' | 'detail'>): Record<string, unknown> | null {
  for (const text of [call.detail, call.input]) {
    if (!text || !/^\s*[{[]/.test(text)) continue
    try {
      const value = JSON.parse(text) as Record<string, unknown> | unknown[]
      return Array.isArray(value) ? { changes: value } : value
    } catch { /* a cut preview: try the next source */ }
  }
  return null
}

/** The changes of files that a Codex call brings, one for each file. */
function changesOf(input: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(input.changes) ? input.changes.filter((change): change is Record<string, unknown> => !!change && typeof change === 'object') : []
}

/** The whole input as readable text (pretty JSON when it parses). */
export function toolCallInputText(call: Pick<ToolCallView, 'input' | 'detail'>): string {
  const parsed = toolCallInput(call)
  if (parsed) return JSON.stringify(parsed, null, 2)
  return call.detail ?? call.input ?? ''
}

/** `mcp__specrails__specrails_specs` (Claude) and `specrails.specrails_specs` (Codex) → `specrails_specs`; built-ins unchanged. */
export function toolDisplayName(tool: string): { name: string; mcp: boolean } {
  if (tool.startsWith('mcp__')) {
    const parts = tool.split('__')
    return { name: parts[parts.length - 1] || tool, mcp: true }
  }
  // `agent.` are the sub-agents of Codex, which are its own.
  const [, name] = /^(?!agent\.)[\w-]+\.(.+)$/.exec(tool) ?? []
  return name ? { name, mcp: true } : { name: tool, mcp: false }
}

const PATH_KEYS = ['file_path', 'filePath', 'path', 'notebook_path', 'file', 'filename']
const COMMAND_KEYS = ['command', 'cmd']
const QUERY_KEYS = ['pattern', 'query', 'q', 'regex', 'glob']
const TEXT_KEYS = ['description', 'url', 'prompt', 'subject', 'title', 'name']
const SUMMARY_MAX = 96

/** The last segments of a path (`…/components/AgentComposer.tsx`). */
export function shortPath(value: string, segments = 3): string {
  const parts = value.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length <= segments) return value
  return `…/${parts.slice(-segments).join('/')}`
}

function clipLine(value: string, max = SUMMARY_MAX): string {
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function firstString(input: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value
    if (Array.isArray(value) && value.length && value.every((item) => typeof item === 'string')) return value.join(' ')
  }
  return null
}

/** Codex runs what it writes in the person's shell, `/bin/zsh -lc 'npm test'`: a person knows it by what it runs. */
function withoutShell(command: string): string {
  const script = /^(?:\S*\/)?(?:ba|da|k|z)?sh -l?c (.+)$/s.exec(command)?.[1]
  if (!script) return command
  const [, single, double] = /^(?:'([^']*)'|"((?:\\.|[^"\\])*)")$/s.exec(script) ?? []
  return single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? script
}

/** The command, the file or the words to look for that a call names. */
function namedIn(input: Record<string, unknown>): string {
  const command = firstString(input, COMMAND_KEYS)
  if (command) return clipLine(withoutShell(command))
  const file = firstString(input, PATH_KEYS)
  return clipLine([firstString(input, QUERY_KEYS), file && shortPath(file)].filter(Boolean).join(' · '))
}

/**
 * The few words a terminal shows after the tool name: the file, the command,
 * the pattern, the MCP action. Falls back to the preview's first line.
 */
export function toolCallSummary(call: Pick<ToolCallView, 'tool' | 'input' | 'detail'>): string {
  const input = toolCallInput(call)
  if (input) {
    const named = namedIn(input)
    if (named) return named
    // Specrails MCP: `action ref` reads like a CLI call.
    const action = typeof input.action === 'string' ? input.action : null
    const ref = typeof input.ref === 'string' ? input.ref : typeof input.project === 'string' ? input.project : null
    if (action) return clipLine([action, ref].filter(Boolean).join(' '))
    const files = typeof input.input === 'string' ? patchFiles(input.input) : changesOf(input).flatMap((change) => str(change, 'path', 'file') ?? [])
    if (files.length) return clipLine(files.map((entry) => shortPath(entry, 2)).join(', '))
    const text = firstString(input, TEXT_KEYS)
    if (text) return clipLine(text)
    for (const value of Object.values(input)) if (typeof value === 'string' && value.trim()) return clipLine(value)
    return ''
  }
  const raw = withoutShell(call.detail ?? call.input ?? '')
  return clipLine(raw.split('\n')[0] ?? '')
}

/** What a call that runs is on, for whoever reads along: the action and the ids of a step in Specrails are for whoever opens it. */
export function toolCallTarget(call: Pick<ToolCallView, 'tool' | 'input' | 'detail'>): string {
  const input = toolCallInput(call)
  return typeof input?.action === 'string' ? namedIn(input) : toolCallSummary(call)
}

// ── File edits ────────────────────────────────────────────────────────────────

export interface ToolDiffLine {
  type: 'add' | 'delete' | 'context'
  text: string
  /** Changed word ranges inside a paired delete/add line ([start, end) on `text`). */
  marks?: Array<[number, number]>
}

interface ToolDiffHunk {
  header: string
  lines: ToolDiffLine[]
}

export interface ToolFileEdit {
  path: string
  /** `write`: the whole new content (the previous one is unknown). */
  kind: 'edit' | 'write' | 'patch' | 'delete'
  hunks: ToolDiffHunk[]
  added: number
  removed: number
  /** A string field of the input was clipped: the diff shows part of the change. */
  partial: boolean
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'str_replace_editor', 'str_replace_based_edit_tool', 'edit', 'write', 'create', 'apply_patch', 'applyPatch', 'patch', 'fileChange', 'file_change'])
const MAX_DIFF_INPUT = 200_000
/** Word marks only for lines a person reads; long lines would cost more than they say. */
const MARK_LINE_MAX = 400

function str(input: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) if (typeof input[key] === 'string') return input[key] as string
  return null
}

function countLines(hunks: ToolDiffHunk[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const hunk of hunks) for (const line of hunk.lines) {
    if (line.type === 'add') added++
    else if (line.type === 'delete') removed++
  }
  return { added, removed }
}

/** Mark the words that changed between runs of deleted and added lines of equal length. */
function markWords(lines: ToolDiffLine[]): ToolDiffLine[] {
  const out = [...lines]
  let i = 0
  while (i < out.length) {
    if (out[i].type !== 'delete') { i++; continue }
    let d = i
    while (d < out.length && out[d].type === 'delete') d++
    let a = d
    while (a < out.length && out[a].type === 'add') a++
    const deletes = d - i
    const adds = a - d
    if (deletes > 0 && deletes === adds) {
      for (let k = 0; k < deletes; k++) {
        const before = out[i + k]
        const after = out[d + k]
        if (before.text.length > MARK_LINE_MAX || after.text.length > MARK_LINE_MAX) continue
        const parts = diffWordsWithSpace(before.text, after.text)
        const beforeMarks: Array<[number, number]> = []
        const afterMarks: Array<[number, number]> = []
        let bPos = 0
        let aPos = 0
        for (const part of parts) {
          if (part.removed) { beforeMarks.push([bPos, bPos + part.value.length]); bPos += part.value.length }
          else if (part.added) { afterMarks.push([aPos, aPos + part.value.length]); aPos += part.value.length }
          else { bPos += part.value.length; aPos += part.value.length }
        }
        // A line rewritten end to end says nothing more with marks.
        if (beforeMarks.length && beforeMarks.some(([s, e]) => e - s < before.text.length)) out[i + k] = { ...before, marks: beforeMarks }
        if (afterMarks.length && afterMarks.some(([s, e]) => e - s < after.text.length)) out[d + k] = { ...after, marks: afterMarks }
      }
    }
    i = Math.max(a, i + 1)
  }
  return out
}

function hunksBetween(before: string, after: string): ToolDiffHunk[] {
  if (before.length + after.length > MAX_DIFF_INPUT) return []
  const patch = structuredPatch('a', 'b', before, after, '', '', { context: 3 })
  return patch.hunks.map((hunk) => ({
    header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    lines: markWords(hunk.lines.filter((line) => !line.startsWith('\\')).map((line) => ({
      type: line[0] === '+' ? 'add' as const : line[0] === '-' ? 'delete' as const : 'context' as const,
      text: line.slice(1),
    }))),
  }))
}

/** The whole of a new file, or of one that was deleted. */
function wholeFile(content: string, type: 'add' | 'delete' = 'add'): ToolDiffHunk[] {
  const lines = content.replace(/\n$/, '').split('\n')
  return [{ header: type === 'add' ? `@@ -0,0 +1,${lines.length} @@` : `@@ -1,${lines.length} +0,0 @@`, lines: lines.map((text) => ({ type, text })) }]
}

const CLIPPED_MARK = /\n… \[\d+ more characters\]$/

/** Files named by a Codex-style `*** Begin Patch` envelope or a unified diff. */
function patchFiles(text: string): string[] {
  const files: string[] = []
  for (const line of text.split('\n')) {
    const codex = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line)
    if (codex) files.push(codex[1].trim())
    const unified = /^\+\+\+ (?:b\/)?(.+)$/.exec(line)
    if (unified && unified[1] !== '/dev/null') files.push(unified[1].trim())
  }
  return [...new Set(files)]
}

/** Codex `apply_patch` envelope → one edit per file. */
function codexPatchEdits(text: string): ToolFileEdit[] {
  const edits: ToolFileEdit[] = []
  let current: ToolFileEdit | null = null
  let hunk: ToolDiffHunk | null = null
  const finish = () => {
    if (!current) return
    current.hunks = current.hunks.filter((entry) => entry.lines.length > 0).map((entry) => ({ ...entry, lines: markWords(entry.lines) }))
    Object.assign(current, countLines(current.hunks))
    edits.push(current)
  }
  for (const line of text.split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (header) {
      finish()
      hunk = { header: '@@', lines: [] }
      current = { path: header[2].trim(), kind: header[1] === 'Add' ? 'write' : header[1] === 'Delete' ? 'delete' : 'patch', hunks: [hunk], added: 0, removed: 0, partial: false }
      continue
    }
    if (!current || !hunk) continue
    if (line.startsWith('*** End Patch') || line.startsWith('*** Move to:') || line.startsWith('*** End of File')) continue
    if (line.startsWith('@@')) {
      hunk = { header: line.trim() || '@@', lines: [] }
      current.hunks.push(hunk)
      continue
    }
    if (line.startsWith('+')) hunk.lines.push({ type: 'add', text: line.slice(1) })
    else if (line.startsWith('-')) hunk.lines.push({ type: 'delete', text: line.slice(1) })
    else if (line.startsWith(' ')) hunk.lines.push({ type: 'context', text: line.slice(1) })
  }
  finish()
  return edits
}

function unifiedPatchEdits(text: string): ToolFileEdit[] {
  try {
    return parsePatch(text).filter((file) => file.hunks.length > 0).map((file) => {
      const hunks = file.hunks.map((hunk) => ({
        header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
        lines: markWords(hunk.lines.filter((line) => !line.startsWith('\\')).map((line) => ({
          type: line[0] === '+' ? 'add' as const : line[0] === '-' ? 'delete' as const : 'context' as const,
          text: line.slice(1),
        }))),
      }))
      const path = (file.newFileName && file.newFileName !== '/dev/null' ? file.newFileName : file.oldFileName ?? '').replace(/^[ab]\//, '')
      return { path, kind: 'patch' as const, hunks, ...countLines(hunks), partial: false }
    })
  } catch {
    return []
  }
}

/**
 * The file changes a tool call makes, as unified diff hunks. Empty when the
 * call is not an edit or its input is not available whole enough to diff.
 */
export function toolCallFileEdits(call: Pick<ToolCallView, 'tool' | 'input' | 'detail' | 'detailTruncated'>): ToolFileEdit[] {
  const { name } = toolDisplayName(call.tool)
  if (!EDIT_TOOLS.has(name)) return []
  const input = toolCallInput(call)
  if (!input) return []
  const partial = call.detailTruncated === true
  const path = str(input, 'file_path', 'filePath', 'path', 'notebook_path') ?? ''
  const clean = (value: string) => value.replace(CLIPPED_MARK, '')
  const edit = (before: string, after: string): ToolFileEdit | null => {
    const hunks = hunksBetween(clean(before), clean(after))
    return hunks.length ? { path, kind: 'edit', hunks, ...countLines(hunks), partial: partial || CLIPPED_MARK.test(before) || CLIPPED_MARK.test(after) } : null
  }
  // Claude Edit / str_replace tools: old → new.
  const before = str(input, 'old_string', 'old_str', 'oldText', 'old_text')
  const after = str(input, 'new_string', 'new_str', 'newText', 'new_text', 'new_source')
  if (before !== null && after !== null) {
    const single = edit(before, after)
    return single ? [single] : []
  }
  // MultiEdit: every edit of one file, in order, as one diff each.
  if (Array.isArray(input.edits)) {
    const hunks: ToolDiffHunk[] = []
    for (const raw of input.edits.slice(0, 50)) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Record<string, unknown>
      const from = str(item, 'old_string', 'old_str', 'oldText')
      const to = str(item, 'new_string', 'new_str', 'newText')
      if (from !== null && to !== null) hunks.push(...hunksBetween(clean(from), clean(to)))
    }
    return hunks.length ? [{ path, kind: 'edit', hunks, ...countLines(hunks), partial }] : []
  }
  // Write / create: the whole new content.
  const content = str(input, 'content', 'file_text', 'contents', 'text')
  if (content !== null && path) {
    const hunks = wholeFile(clean(content))
    return [{ path, kind: 'write', hunks, ...countLines(hunks), partial: partial || CLIPPED_MARK.test(content) }]
  }
  // apply_patch: Codex envelope or a unified diff, in `input`/`patch`.
  const patch = str(input, 'input', 'patch', 'diff')
  if (patch !== null) {
    const edits = patch.includes('*** Begin Patch') ? codexPatchEdits(patch) : unifiedPatchEdits(patch)
    return edits.map((entry) => ({ ...entry, partial: entry.partial || partial }))
  }
  // Codex: one change for each file. A new or a deleted one comes as its content, the others as a patch.
  return changesOf(input).slice(0, 50).flatMap((change) => {
    const diff = str(change, 'diff', 'unified_diff', 'patch')
    const file = str(change, 'path', 'file') ?? ''
    if (!diff) return []
    if (/^@@/m.test(diff)) return unifiedPatchEdits(diff.startsWith('---') ? diff : `--- a/${file}\n+++ b/${file}\n${diff}`).map((entry) => ({ ...entry, path: entry.path || file, partial }))
    const isDeleted = (typeof change.kind === 'object' ? (change.kind as { type?: unknown } | null)?.type : change.kind) === 'delete'
    const hunks = wholeFile(clean(diff), isDeleted ? 'delete' : 'add')
    return [{ path: file, kind: isDeleted ? 'delete' as const : 'write' as const, hunks, ...countLines(hunks), partial: partial || CLIPPED_MARK.test(diff) }]
  })
}

/** Lines a diff shows in all (hunk headers excluded). */
export function diffLineCount(edits: readonly ToolFileEdit[]): number {
  let count = 0
  for (const edit of edits) for (const hunk of edit.hunks) count += hunk.lines.length
  return count
}

/** Language label from a file extension (a hint next to the path). */
export function languageOf(path: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  if (!ext) return null
  const map: Record<string, string> = {
    ts: 'TypeScript', tsx: 'TSX', js: 'JavaScript', jsx: 'JSX', mjs: 'JavaScript', cjs: 'JavaScript', json: 'JSON',
    md: 'Markdown', css: 'CSS', scss: 'SCSS', html: 'HTML', py: 'Python', rs: 'Rust', go: 'Go', rb: 'Ruby',
    java: 'Java', kt: 'Kotlin', swift: 'Swift', c: 'C', h: 'C', cpp: 'C++', cs: 'C#', sh: 'Shell', yml: 'YAML',
    yaml: 'YAML', toml: 'TOML', sql: 'SQL', vue: 'Vue', svelte: 'Svelte', dart: 'Dart', php: 'PHP',
  }
  return map[ext] ?? ext.toUpperCase()
}

// ── Sub-agent tool events ─────────────────────────────────────────────────────

/** A sub-agent's started/completed tool events, paired into calls (order of start). */
export function pairSubagentToolEvents(events: ReadonlyArray<{ seq: number; channel: string; tool: { toolUseId: string; name: string; phase: 'started' | 'completed'; input?: unknown; output?: string; isError?: boolean } | null; createdAt?: string }>): ToolCallView[] {
  const calls = new Map<string, ToolCallView>()
  for (const event of events) {
    const tool = event.tool
    if (event.channel !== 'tool' || !tool) continue
    const key = tool.toolUseId || `seq-${event.seq}`
    const existing = calls.get(key)
    if (tool.phase === 'started') {
      let detail: string | undefined
      try { detail = tool.input === undefined ? undefined : typeof tool.input === 'string' ? tool.input : JSON.stringify(tool.input) } catch { detail = undefined }
      calls.set(key, { ...(existing ?? {}), id: key, tool: tool.name, ...(detail !== undefined ? { detail } : {}), ...(event.createdAt ? { at: event.createdAt } : {}) })
    } else {
      calls.set(key, {
        ...(existing ?? { id: key, tool: tool.name }),
        output: tool.output ?? '',
        ...(tool.isError ? { isError: true } : {}),
        ...(event.createdAt ? { doneAt: event.createdAt } : {}),
      })
    }
  }
  return [...calls.values()]
}
