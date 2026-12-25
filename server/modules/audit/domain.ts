/**
 * Agent actions audit — pure domain.
 *
 * Classifies provider tool events into audit rows (what a run READ, WROTE,
 * EXECUTED, called over MCP or fetched from the NETWORK). Only targets are kept:
 * paths, redacted commands, MCP tool names and URLs without query strings. File
 * contents, tool outputs and environment values never become audit data.
 *
 * Completeness is bounded by each provider's stream: a provider that does not
 * report a read never produces a read row.
 */

const AGENT_ACTION_KINDS = ['read', 'write', 'exec', 'mcp', 'network'] as const
type AgentActionKind = typeof AGENT_ACTION_KINDS[number]

const MAX_TARGET_LENGTH = 512
const MAX_ROLE_LENGTH = 64
const MAX_ID_LENGTH = 256

/** One action before persistence. `hashSource` is transient: the application
 * hashes it (when present) and never stores it. */
export interface AgentActionDraft {
  kind: AgentActionKind
  target: string
  role?: string
  source: string
  hash?: string | null
  hashSource?: string
}

/** An action addressed to a run, as accepted by the recorder. */
export interface AgentActionInput extends AgentActionDraft {
  runId: string
  jobId?: string | null
  ts?: string
}

/** A normalised row ready for storage. */
export interface AgentActionRow {
  runId: string
  jobId: string | null
  role: string
  kind: AgentActionKind
  target: string
  hash: string | null
  ts: string
  source: string
}

export interface AgentActionRecord extends AgentActionRow {
  id: number
}

export type AgentActionCounts = Record<AgentActionKind, number>

export function emptyAgentActionCounts(): AgentActionCounts {
  return { read: 0, write: 0, exec: 0, mcp: 0, network: 0 }
}

export function isAgentActionKind(value: unknown): value is AgentActionKind {
  return typeof value === 'string' && (AGENT_ACTION_KINDS as readonly string[]).includes(value)
}

// ─── Target normalisation and redaction ──────────────────────────────────────

/** Single line, bounded, no control characters. */
export function normaliseTarget(value: string, max = MAX_TARGET_LENGTH): string {
  // eslint-disable-next-line no-control-regex
  const single = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1)}…` : single
}

const SECRET_FLAG = /(--?(?:[a-z0-9]+[-_])*(?:token|password|passwd|pass|secret|api[-_]?key|apikey|key|auth|authorization|credentials?|private[-_]?key|access[-_]?key|client[-_]?secret))(=|\s+)("[^"]*"|'[^']*'|[^\s"'-]\S*)/gi
const ENV_ASSIGNMENT = /(^|[\s;&|(])((?:export\s+)?[A-Z_][A-Z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g
const BEARER = /(?<![-\w])(Bearer|Basic|Token)\s+(?!-)[A-Za-z0-9._~+/=-]{6,}/gi
const AUTH_HEADER = /(authorization|x-api-key|api-key|cookie|x-auth-token)(\s*:\s*)("[^"]*"|'[^']*'|[^"'\s]+(?:\s+[^"'\s-][^"'\s]*)?)/gi
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi
const TOKEN_SHAPES = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,})\b/g

/** Remove obvious secrets from a shell command. Environment-style assignments
 * keep their NAME and lose their value, so no environment value is stored. */
export function redactCommand(command: string): string {
  return command
    .replace(URL_CREDENTIALS, '$1***@')
    .replace(AUTH_HEADER, '$1$2***')
    .replace(BEARER, '$1 ***')
    .replace(SECRET_FLAG, (_match, flag: string, sep: string) => `${flag}${sep.includes('=') ? '=' : ' '}***`)
    .replace(ENV_ASSIGNMENT, (_match, lead: string, name: string) => `${lead}${name}=***`)
    .replace(TOKEN_SHAPES, '***')
}

const NAMED_SECRET_ASSIGNMENT = /\b([A-Za-z0-9_.-]*(?:api[_-]?key|token|secret|passw(?:or)?d|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?))(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"',;)]+)/gi
const PEM_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const STRICT_BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{16,}/g

/**
 * Remove obvious secrets from prose (spec text, addenda, reviewer findings,
 * exported hand-off documents). Shares the audit's token shapes, URL
 * credentials and header rules, but is prose-safe: the command-only rules that
 * would mangle ordinary words ("Token refresh", `NODE_ENV=production`) are not
 * applied, and a `name = value` assignment is redacted only when the name
 * itself says secret. Returns the text unchanged when nothing matched.
 */
export function redactProse(text: string): string {
  return text
    .replace(PEM_BLOCK, '***')
    .replace(URL_CREDENTIALS, '$1***@')
    .replace(AUTH_HEADER, '$1$2***')
    .replace(STRICT_BEARER, '$1 ***')
    .replace(NAMED_SECRET_ASSIGNMENT, (_m, name: string, sep: string) => `${name}${sep}***`)
    .replace(TOKEN_SHAPES, '***')
}

/** URL without query string, fragment or credentials (queries can carry keys). */
export function redactUrl(raw: string): string {
  const trimmed = raw.trim()
  const match = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]*@)?([^/?#\s]*)([^?#\s]*)/i.exec(trimmed)
  if (!match) return redactCommand(trimmed.split(/[?#]/)[0] ?? '')
  return `${match[1]}${match[2]}${match[3]}`
}

/** Sub-agent / role labels: `sr-architect`, `specrails:developer` → `architect`, `developer`. */
function normaliseRole(value: unknown, fallback = 'agent'): string {
  if (typeof value !== 'string') return fallback
  const role = value.trim().replace(/^(?:specrails:|sr:|sr-)/i, '').toLowerCase()
  if (!role) return fallback
  return role.length > MAX_ROLE_LENGTH ? role.slice(0, MAX_ROLE_LENGTH) : role
}

// ─── Tool classification ─────────────────────────────────────────────────────

const READ_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'notebookread', 'read_file', 'read_many_files', 'list_directory', 'search_file_content', 'glob_files', 'view', 'find_files', 'list_files', 'read_text_file', 'search'])
const WRITE_TOOLS = new Set(['edit', 'write', 'multiedit', 'notebookedit', 'apply_patch', 'write_file', 'replace', 'edit_file', 'create_file', 'str_replace_editor', 'str_replace_based_edit_tool', 'file_change', 'filechange', 'delete_file'])
const EXEC_TOOLS = new Set(['bash', 'shell', 'exec_command', 'local_shell', 'local_shell_call', 'run_shell_command', 'command_execution', 'commandexecution', 'container.exec', 'powershell', 'run_command', 'terminal'])
const NETWORK_TOOLS = new Set(['webfetch', 'websearch', 'web_fetch', 'web_search', 'google_web_search', 'fetch', 'http_request', 'browse'])
/** Bare commands Core reports as tool names for host-run environment checks. */

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return {} }
  }
  // Codex gives what it changes as a bare list.
  if (Array.isArray(value)) return { changes: value }
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** Classify a provider tool name. `null` = not an audited action (todo lists,
 * sub-agent launches, plan updates, ...). */
export function classifyToolName(name: string): AgentActionKind | null {
  const lower = name.trim().toLowerCase()
  if (!lower) return null
  if (lower.startsWith('mcp__') || lower.startsWith('mcp:') || lower.startsWith('mcp.')) return 'mcp'
  if (READ_TOOLS.has(lower)) return 'read'
  if (WRITE_TOOLS.has(lower)) return 'write'
  if (EXEC_TOOLS.has(lower)) return 'exec'
  if (NETWORK_TOOLS.has(lower)) return 'network'
  // A Core session of Codex names the tool of a server `<server>.<tool>`, and what it asks of its sub-agents `agent.<tool>`.
  if (/^[\w-]+\.[\w./-]+$/.test(lower) && !lower.startsWith('agent.')) return 'mcp'
  return null
}

function commandOf(input: Record<string, unknown>, fallback?: string): string | undefined {
  const command = input.command ?? input.cmd ?? input.script
  if (Array.isArray(command)) {
    const parts = command.filter((part): part is string => typeof part === 'string')
    // Codex wraps commands as ["bash", "-lc", "<script>"]; keep the script.
    if (parts.length >= 3 && /^(?:ba|z|)sh$|\/(?:ba|z|)sh$/.test(parts[0]!) && /^-\w*c$/.test(parts[1]!)) return parts.slice(2).join(' ')
    return parts.join(' ')
  }
  return str(command) ?? fallback
}

/** Paths named by an apply_patch envelope (never its hunks). */
export function patchPaths(patch: string): string[] {
  const paths: string[] = []
  for (const match of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) paths.push(match[1]!.trim())
  for (const match of patch.matchAll(/^\*\*\* Move to: (.+)$/gm)) paths.push(match[1]!.trim())
  if (paths.length === 0) {
    for (const match of patch.matchAll(/^\+\+\+ (?:b\/)?(.+)$/gm)) if (match[1] !== '/dev/null') paths.push(match[1]!.trim())
  }
  return [...new Set(paths)]
}

function pathsOf(input: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const key of ['file_path', 'path', 'notebook_path', 'absolute_path', 'filePath', 'target_file', 'file']) {
    const value = str(input[key])
    if (value) { out.push(value); break }
  }
  if (Array.isArray(input.paths)) for (const value of input.paths) if (typeof value === 'string' && value.trim()) out.push(value)
  if (Array.isArray(input.changes)) for (const change of input.changes) { const changed = str(asRecord(change).path); if (changed) out.push(changed) }
  return out
}

/**
 * Classify one tool call. `input` may be an object, a JSON string or a
 * (possibly truncated) preview. Returns zero or more drafts (an apply_patch
 * touching three files yields three write rows).
 */
export function classifyToolCall(name: string, input: unknown, source: string, role?: string): AgentActionDraft[] {
  const kind = classifyToolName(name)
  if (!kind) return []
  const args = asRecord(input)
  const preview = typeof input === 'string' ? input : undefined
  const base = { source, ...(role ? { role } : {}) }
  switch (kind) {
    case 'mcp':
      return [{ ...base, kind, target: normaliseTarget(name) }]
    case 'exec': {
      const command = commandOf(args, preview && !preview.trimStart().startsWith('{') ? preview : undefined)
      return [{ ...base, kind, target: normaliseTarget(redactCommand(command ?? name)) }]
    }
    case 'network': {
      const url = str(args.url) ?? str(args.uri)
      if (url) return [{ ...base, kind, target: normaliseTarget(redactUrl(url)) }]
      const query = str(args.query) ?? str(args.q)
      return [{ ...base, kind, target: normaliseTarget(query ? `search: ${redactCommand(query)}` : name) }]
    }
    case 'read': {
      const paths = pathsOf(args)
      if (paths.length > 0) return paths.map(path => ({ ...base, kind, target: normaliseTarget(path) }))
      const pattern = str(args.pattern) ?? str(args.query) ?? str(args.glob)
      return [{ ...base, kind, target: normaliseTarget(pattern ? `${name}: ${pattern}` : name) }]
    }
    case 'write': {
      const patch = str(args.patch) ?? str(args.input) ?? (name.toLowerCase() === 'apply_patch' ? preview : undefined)
      const paths = pathsOf(args)
      if (paths.length === 0 && patch) paths.push(...patchPaths(patch))
      if (paths.length === 0 && preview) {
        for (const quoted of preview.matchAll(/"(?:file_path|path|notebook_path)"\s*:\s*"([^"]+)"/g)) paths.push(quoted[1]!)
      }
      // Content hash only when the call carries the whole new file content.
      const content = typeof args.content === 'string' ? args.content : undefined
      if (paths.length === 0) return [{ ...base, kind, target: normaliseTarget(name) }]
      return paths.map(path => ({ ...base, kind, target: normaliseTarget(path), ...(content !== undefined && paths.length === 1 ? { hashSource: content } : {}) }))
    }
  }
}

// ─── Policy denials ──────────────────────────────────────────────────────────

/**
 * Audit rows for a tool call the in-turn policy hook denied. Each row keeps the
 * attempted action's kind and target, prefixed with the rule, and has source
 * `policy-hook`; `attempted` are the drafts of the call (from the stream, or
 * re-classified by the caller). The denial row is the decision about the
 * attempted call.
 */
export function policyDenialDrafts(rule: string, reason: string, attempted: readonly AgentActionDraft[], role?: string): AgentActionDraft[] {
  const prefix = `denied by policy (${rule})`
  const base = { source: 'policy-hook', ...(role ? { role } : {}) }
  if (attempted.length === 0) return [{ ...base, kind: 'exec', target: normaliseTarget(`${prefix}: ${redactCommand(reason)}`) }]
  return attempted.map((draft) => ({ ...base, role: draft.role ?? role, kind: draft.kind, target: normaliseTarget(`${prefix}: ${draft.target}`) }))
}

// ─── Validation for storage ──────────────────────────────────────────────────

/** Normalise an input into a storable row, or null when it is not one. */
export function toAgentActionRow(input: AgentActionInput, hash: string | null, nowIso: string): AgentActionRow | null {
  if (!input || typeof input.runId !== 'string' || !input.runId.trim()) return null
  if (!isAgentActionKind(input.kind)) return null
  const target = typeof input.target === 'string' ? normaliseTarget(input.target) : ''
  if (!target) return null
  const jobId = typeof input.jobId === 'string' && input.jobId.trim() ? input.jobId.slice(0, MAX_ID_LENGTH) : null
  const ts = typeof input.ts === 'string' && !Number.isNaN(Date.parse(input.ts)) ? new Date(input.ts).toISOString() : nowIso
  return {
    runId: input.runId.slice(0, MAX_ID_LENGTH),
    jobId,
    role: normaliseRole(input.role),
    kind: input.kind,
    target,
    hash: hash ? hash.slice(0, 128) : null,
    ts,
    source: normaliseTarget(typeof input.source === 'string' && input.source ? input.source : 'unknown', MAX_ROLE_LENGTH),
  }
}

// ─── Export formats ──────────────────────────────────────────────────────────

export type AgentAuditFormat = 'jsonl' | 'csv'

export function parseAgentAuditFormat(value: unknown): AgentAuditFormat | null {
  if (value === undefined || value === null || value === '') return 'jsonl'
  return value === 'jsonl' || value === 'csv' ? value : null
}

const CSV_COLUMNS = ['id', 'ts', 'run_id', 'job_id', 'role', 'kind', 'target', 'hash', 'source'] as const

function exportShape(record: AgentActionRecord): Record<typeof CSV_COLUMNS[number], string | number | null> {
  return { id: record.id, ts: record.ts, run_id: record.runId, job_id: record.jobId, role: record.role, kind: record.kind, target: record.target, hash: record.hash, source: record.source }
}

export function toJsonl(records: readonly AgentActionRecord[]): string {
  return records.map(record => JSON.stringify(exportShape(record))).join('\n') + (records.length ? '\n' : '')
}

function csvCell(value: string | number | null): string {
  if (value === null) return ''
  let text = String(value)
  // Spreadsheet formula injection: a target such as `=cmd|...` must stay text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(records: readonly AgentActionRecord[]): string {
  const lines = [CSV_COLUMNS.join(',')]
  for (const record of records) {
    const row = exportShape(record)
    lines.push(CSV_COLUMNS.map(column => csvCell(row[column])).join(','))
  }
  return lines.join('\n') + '\n'
}

// ─── Retention ───────────────────────────────────────────────────────────────

export const DEFAULT_AGENT_AUDIT_RETENTION_DAYS = 30
const MIN_AGENT_AUDIT_RETENTION_DAYS = 1
const MAX_AGENT_AUDIT_RETENTION_DAYS = 3650

/** ISO instant before which rows expire. */
export function retentionCutoff(nowMs: number, days: number): string {
  const bounded = Math.min(MAX_AGENT_AUDIT_RETENTION_DAYS, Math.max(MIN_AGENT_AUDIT_RETENTION_DAYS, Math.floor(days)))
  return new Date(nowMs - bounded * 24 * 60 * 60 * 1000).toISOString()
}
