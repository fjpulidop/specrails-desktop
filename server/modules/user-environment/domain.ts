/**
 * The person's own provider configuration (Claude Code, Codex) and how
 * Specrails sessions honour it. Pure: parsing files the adapters already read,
 * the inventory view (counts and names, never file contents or secret values),
 * where Specrails sets something else on purpose (conflicts), and the carried
 * part of a Claude session's local settings (merge and strip, exact entries).
 */

export type EnvironmentFormat = 'claude-code' | 'codex'
/** How Specrails sessions get the user scope: read natively, carried by Desktop, or not at all (carrying turned off). */
export type SessionCarry = 'native' | 'carried' | 'off'

/** Names are listed up to this many per kind; `count` is always the full number. */
export const NAME_LIMIT = 50

export interface NamedCount {
  count: number
  names: string[]
}

export interface HookSummary {
  /** Hook commands (every entry of every group). */
  count: number
  /** Events with at least one hook, sorted. */
  events: string[]
}

/** The provider defaults the person set; Specrails chooses its own per session (see conflicts). */
export interface ProviderDefaults {
  model?: string
  effort?: string
  permissionMode?: string
  approvalPolicy?: string
  sandboxMode?: string
  outputStyle?: string
}

export interface ScopeInventory {
  /** An instructions file exists (CLAUDE.md / AGENTS.md). */
  instructions: boolean
  mcpServers: NamedCount
  skills: NamedCount
  /** Claude slash commands; Codex custom prompts. */
  commands: NamedCount
  /** Sub-agent definitions. */
  agents: NamedCount
  /** Enabled and installed plugins. */
  plugins: NamedCount
  hooks: HookSummary
}

export type ConflictCode =
  /** Specrails sessions use the model picked in Specrails. */
  | 'model'
  /** Specrails sessions use the effort picked in Specrails. */
  | 'effort'
  /** Claude `permissions.defaultMode`: Specrails maps its own permission level per surface. */
  | 'permission_mode'
  /** Claude allow/ask/deny lists are not carried (an `ask` would stall an unattended session). */
  | 'permission_rules'
  /** Claude output style: Specrails sessions bring their own system prompt. */
  | 'output_style'
  /** Codex approval policy: Specrails sessions run with `never`, its own gates decide. */
  | 'approval_policy'
  /** Codex sandbox mode: Specrails picks the sandbox per surface. */
  | 'sandbox_mode'
  /** Claude settings `env`: values are not copied into session directories. */
  | 'env_not_carried'
  /** Claude `disableAllHooks`: no user hook is carried. */
  | 'hooks_disabled'
  /** A user MCP server is Specrails' own server: sessions use their capability-bound one. */
  | 'specrails_mcp_duplicate'
  /** User MCP servers turned off in Settings ▸ Connectors. */
  | 'mcp_off_in_specrails'
  /** Claude local-scope MCP servers (`claude mcp add` in the project) are not loaded in Specrails sessions. */
  | 'local_mcp_not_loaded'
  /** The person turned carrying their setup off. */
  | 'carry_off'

export interface EnvironmentConflict {
  code: ConflictCode
  /** The person's own value or names, when there is one (never a secret value). */
  yours: string | null
}

export interface ProviderEnvironmentView {
  provider: string
  displayName: string
  format: EnvironmentFormat
  /** The provider's config home exists. */
  detected: boolean
  /** Config home for display, `~`-relative when under the home directory. */
  home: string
  sessions: SessionCarry
  user: ScopeInventory
  /** The project's own scope, when a project was asked for. */
  project: ScopeInventory | null
  defaults: ProviderDefaults
  conflicts: EnvironmentConflict[]
}

export interface UserEnvironmentView {
  detectedAt: string
  /** App setting: carry the person's own setup into Specrails sessions (default on). */
  carry: boolean
  providers: ProviderEnvironmentView[]
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  return name && name.length <= 200 && !/[\u0000-\u001f]/.test(name) ? name : null
}

export function namedCount(names: Iterable<string>): NamedCount {
  const unique = [...new Set([...names].map(cleanName).filter((name): name is string => name !== null))].sort((a, b) => a.localeCompare(b))
  return { count: unique.length, names: unique.slice(0, NAME_LIMIT) }
}

export function emptyScope(): ScopeInventory {
  return { instructions: false, mcpServers: namedCount([]), skills: namedCount([]), commands: namedCount([]), agents: namedCount([]), plugins: namedCount([]), hooks: { count: 0, events: [] } }
}

/** Canonical JSON (sorted keys): exact-entry comparison for carried settings. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

// ─── Hooks (Claude settings and Codex hooks.json share the shape) ────────────

/** `{ hooks: { <Event>: [ { matcher?, hooks: [ {type, command, …} ] } ] } }` → counts per event. */
export function hookSummary(settings: unknown): HookSummary {
  const hooks = isRecord(settings) && isRecord(settings.hooks) ? settings.hooks : {}
  let count = 0
  const events: string[] = []
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    let inEvent = 0
    for (const group of groups) {
      if (isRecord(group) && Array.isArray(group.hooks)) inEvent += group.hooks.filter(isRecord).length
    }
    if (inEvent > 0) { count += inEvent; events.push(event) }
  }
  return { count, events: events.sort() }
}

/** Merge two hook summaries (user settings + another file of the same scope). */
export function addHooks(a: HookSummary, b: HookSummary): HookSummary {
  return { count: a.count + b.count, events: [...new Set([...a.events, ...b.events])].sort() }
}

// ─── Claude Code ─────────────────────────────────────────────────────────────

/** Names of a native JSON `mcpServers` map (`~/.claude.json`, `.mcp.json`). */
export function jsonMcpServerNames(json: unknown): string[] {
  return isRecord(json) && isRecord(json.mcpServers) ? Object.keys(json.mcpServers).filter((name) => isRecord((json.mcpServers as Record<string, unknown>)[name])) : []
}

/** Local-scope servers of one project in `~/.claude.json` (`projects[<path>].mcpServers`). */
export function claudeLocalScopeServers(claudeJson: unknown, projectPaths: readonly string[]): string[] {
  if (!isRecord(claudeJson) || !isRecord(claudeJson.projects)) return []
  const names = new Set<string>()
  for (const projectPath of projectPaths) {
    const entry = claudeJson.projects[projectPath]
    for (const name of jsonMcpServerNames(entry)) names.add(name)
  }
  return [...names]
}

/** Plugin ids installed for this person (`~/.claude/plugins/installed_plugins.json`, v1 and v2 shapes). */
export function installedClaudePlugins(json: unknown): Set<string> {
  if (!isRecord(json) || !isRecord(json.plugins)) return new Set()
  return new Set(Object.keys(json.plugins))
}

/** Enabled plugin ids of a Claude settings object (`enabledPlugins: { "<name>@<marketplace>": true }`). */
export function enabledClaudePlugins(settings: unknown): string[] {
  if (!isRecord(settings) || !isRecord(settings.enabledPlugins)) return []
  return Object.entries(settings.enabledPlugins).filter(([, on]) => on === true).map(([id]) => id)
}

export interface ClaudeSettingsSummary {
  hooks: HookSummary
  /** Enabled plugin ids (installed or not). */
  enabledPlugins: string[]
  defaults: ProviderDefaults
  /** allow + ask + deny rules. */
  permissionRules: number
  /** Variables set by the settings `env` block (names counted, values never read). */
  envCount: number
  disableAllHooks: boolean
}

export function claudeSettingsSummary(settings: unknown): ClaudeSettingsSummary {
  const record = isRecord(settings) ? settings : {}
  const permissions = isRecord(record.permissions) ? record.permissions : {}
  const rules = ['allow', 'ask', 'deny'].reduce((sum, key) => sum + (Array.isArray(permissions[key]) ? (permissions[key] as unknown[]).length : 0), 0)
  const defaults: ProviderDefaults = {}
  const model = str(record.model)
  if (model) defaults.model = model
  const effort = str(record.effortLevel)
  if (effort) defaults.effort = effort
  const mode = str(permissions.defaultMode)
  if (mode) defaults.permissionMode = mode
  const style = str(record.outputStyle)
  if (style) defaults.outputStyle = style
  return {
    hooks: record.disableAllHooks === true ? { count: 0, events: [] } : hookSummary(record),
    enabledPlugins: enabledClaudePlugins(record),
    defaults,
    permissionRules: rules,
    envCount: isRecord(record.env) ? Object.keys(record.env).length : 0,
    disableAllHooks: record.disableAllHooks === true,
  }
}

/** What Specrails sets on purpose where the person set something else (Claude). */
export function claudeConflicts(input: {
  settings: ClaudeSettingsSummary
  userServers: readonly string[]
  offInSpecrails: readonly string[]
  localScopeServers: readonly string[]
  carry: boolean
}): EnvironmentConflict[] {
  const out: EnvironmentConflict[] = []
  const { settings } = input
  if (!input.carry) out.push({ code: 'carry_off', yours: null })
  if (settings.defaults.model) out.push({ code: 'model', yours: settings.defaults.model })
  if (settings.defaults.effort) out.push({ code: 'effort', yours: settings.defaults.effort })
  if (settings.defaults.permissionMode && settings.defaults.permissionMode !== 'bypassPermissions') out.push({ code: 'permission_mode', yours: settings.defaults.permissionMode })
  if (settings.permissionRules > 0) out.push({ code: 'permission_rules', yours: String(settings.permissionRules) })
  if (settings.defaults.outputStyle && settings.defaults.outputStyle.toLowerCase() !== 'default') out.push({ code: 'output_style', yours: settings.defaults.outputStyle })
  if (settings.envCount > 0) out.push({ code: 'env_not_carried', yours: String(settings.envCount) })
  if (settings.disableAllHooks) out.push({ code: 'hooks_disabled', yours: null })
  const duplicate = input.userServers.filter((name) => name.trim().toLowerCase() === 'specrails')
  if (duplicate.length) out.push({ code: 'specrails_mcp_duplicate', yours: duplicate.join(', ') })
  if (input.offInSpecrails.length) out.push({ code: 'mcp_off_in_specrails', yours: namedCount(input.offInSpecrails).names.join(', ') })
  if (input.localScopeServers.length) out.push({ code: 'local_mcp_not_loaded', yours: namedCount(input.localScopeServers).names.join(', ') })
  return out
}

// ─── Codex ───────────────────────────────────────────────────────────────────

/** Minimal TOML scalar for the top-level keys read here (strings and booleans). */
function tomlScalar(raw: string): string | boolean | undefined {
  const value = raw.replace(/\s+#.*$/, '').trim()
  if (value === 'true') return true
  if (value === 'false') return false
  if (value.startsWith('"')) {
    for (let i = 1; i < value.length; i += 1) {
      if (value[i] === '\\') { i += 1; continue }
      if (value[i] === '"') { try { return JSON.parse(value.slice(0, i + 1)) as string } catch { return undefined } }
    }
    return undefined
  }
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1)
    return end < 0 ? undefined : value.slice(1, end)
  }
  return undefined
}

const TOML_TABLE = /^\s*\[\s*([^\]]+?)\s*\]\s*(?:#.*)?$/
/** `mcp_servers.<name>` / `plugins.<name>` with a bare or quoted name, nested tables excluded. */
function tableName(header: string, prefix: string): string | null {
  if (!header.startsWith(`${prefix}.`)) return null
  const rest = header.slice(prefix.length + 1).trim()
  if (rest.startsWith('"')) {
    const end = rest.indexOf('"', 1)
    if (end < 0 || rest.slice(end + 1).trim()) return null
    try { return JSON.parse(rest.slice(0, end + 1)) as string } catch { return null }
  }
  return /^[A-Za-z0-9_-]+$/.test(rest) ? rest : null
}

export interface CodexConfigSummary {
  mcpServers: string[]
  disabledMcpServers: string[]
  plugins: string[]
  defaults: ProviderDefaults
}

/** The keys of a Codex `config.toml` the inventory reports (never values of env or headers). */
export function codexConfigSummary(toml: string): CodexConfigSummary {
  const servers = new Map<string, boolean>()
  const plugins = new Map<string, boolean>()
  const defaults: ProviderDefaults = {}
  let table: { kind: 'mcp' | 'plugin'; name: string } | null = null
  let topLevel = true
  for (const line of toml.split(/\r?\n/)) {
    const header = TOML_TABLE.exec(line)
    if (header) {
      topLevel = false
      const raw = header[1]!
      if (raw.startsWith('[')) { table = null; continue } // array of tables
      const server = tableName(raw, 'mcp_servers')
      const plugin = tableName(raw, 'plugins')
      table = server ? { kind: 'mcp', name: server } : plugin ? { kind: 'plugin', name: plugin } : null
      if (table?.kind === 'mcp' && !servers.has(table.name)) servers.set(table.name, true)
      if (table?.kind === 'plugin' && !plugins.has(table.name)) plugins.set(table.name, true)
      continue
    }
    const assignment = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    if (!assignment) continue
    const [, key, raw] = assignment
    const value = tomlScalar(raw!)
    if (topLevel) {
      if (typeof value !== 'string') continue
      if (key === 'model') defaults.model = value
      else if (key === 'model_reasoning_effort') defaults.effort = value
      else if (key === 'approval_policy') defaults.approvalPolicy = value
      else if (key === 'sandbox_mode') defaults.sandboxMode = value
      continue
    }
    if (table && key === 'enabled' && typeof value === 'boolean') (table.kind === 'mcp' ? servers : plugins).set(table.name, value)
  }
  return {
    mcpServers: [...servers].filter(([, on]) => on).map(([name]) => name),
    disabledMcpServers: [...servers].filter(([, on]) => !on).map(([name]) => name),
    plugins: [...plugins].filter(([, on]) => on).map(([name]) => name),
    defaults,
  }
}

/** What Specrails sets on purpose where the person set something else (Codex). */
export function codexConflicts(input: { config: CodexConfigSummary; offInSpecrails: readonly string[] }): EnvironmentConflict[] {
  const out: EnvironmentConflict[] = []
  const { defaults } = input.config
  if (defaults.model) out.push({ code: 'model', yours: defaults.model })
  if (defaults.effort) out.push({ code: 'effort', yours: defaults.effort })
  if (defaults.approvalPolicy && defaults.approvalPolicy !== 'never') out.push({ code: 'approval_policy', yours: defaults.approvalPolicy })
  if (defaults.sandboxMode) out.push({ code: 'sandbox_mode', yours: defaults.sandboxMode })
  const duplicate = input.config.mcpServers.filter((name) => name.trim().toLowerCase() === 'specrails')
  if (duplicate.length) out.push({ code: 'specrails_mcp_duplicate', yours: duplicate.join(', ') })
  if (input.offInSpecrails.length) out.push({ code: 'mcp_off_in_specrails', yours: namedCount(input.offInSpecrails).names.join(', ') })
  return out
}

// ─── Instructions ────────────────────────────────────────────────────────────

/**
 * `@path` imports of a Claude memory file, in order: outside fenced code
 * blocks and inline code, a token that starts with `@` and is a path
 * (relative, `~/`, or absolute). Same rule Claude Code applies.
 */
export function memoryImports(text: string): string[] {
  const out: string[] = []
  let fenced = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue }
    if (fenced) continue
    const withoutCode = line.replace(/`[^`]*`/g, ' ')
    for (const match of withoutCode.matchAll(/(?:^|\s)@((?:~\/|\/|\.{1,2}\/|[A-Za-z0-9_])[^\s]*)/g)) {
      const target = match[1]!.replace(/[),.;:]+$/, '')
      if (target && !target.includes('@')) out.push(target)
    }
  }
  return out
}

// ─── Carried local settings (Claude) ─────────────────────────────────────────

/**
 * The part of the person's user settings a Claude session carries in its
 * local settings: hooks (unless `disableAllHooks`) and enabled plugins. Never
 * `env` (values may be secrets) nor permissions (Specrails maps its own level).
 * Null when there is nothing to carry.
 */
export interface CarriedLocalSettings {
  hooks?: Record<string, unknown[]>
  enabledPlugins?: Record<string, true>
}

export function carriedClaudeSettings(settings: unknown): CarriedLocalSettings | null {
  if (!isRecord(settings)) return null
  const out: CarriedLocalSettings = {}
  if (settings.disableAllHooks !== true && isRecord(settings.hooks)) {
    const hooks: Record<string, unknown[]> = {}
    for (const [event, groups] of Object.entries(settings.hooks)) {
      if (!Array.isArray(groups)) continue
      const kept = groups.filter((group) => isRecord(group) && Array.isArray(group.hooks) && group.hooks.length > 0)
      if (kept.length) hooks[event] = kept
    }
    if (Object.keys(hooks).length) out.hooks = hooks
  }
  const plugins = enabledClaudePlugins(settings)
  if (plugins.length) out.enabledPlugins = Object.fromEntries(plugins.sort().map((id) => [id, true as const]))
  return out.hooks || out.enabledPlugins ? out : null
}

/** Add the carried entries to a settings object; an identical group or an explicit plugin choice already there wins. Pure. */
export function mergeCarriedSettings(settings: Record<string, unknown>, carried: CarriedLocalSettings | null): Record<string, unknown> {
  if (!carried) return { ...settings }
  const next: Record<string, unknown> = { ...settings }
  if (carried.hooks) {
    const hooks: Record<string, unknown> = isRecord(next.hooks) ? { ...next.hooks } : {}
    for (const [event, groups] of Object.entries(carried.hooks)) {
      const current = Array.isArray(hooks[event]) ? [...hooks[event] as unknown[]] : []
      const seen = new Set(current.map(stableJson))
      for (const group of groups) if (!seen.has(stableJson(group))) current.push(group)
      hooks[event] = current
    }
    next.hooks = hooks
  }
  if (carried.enabledPlugins) {
    const plugins: Record<string, unknown> = isRecord(next.enabledPlugins) ? { ...next.enabledPlugins } : {}
    for (const id of Object.keys(carried.enabledPlugins)) if (!(id in plugins)) plugins[id] = true
    next.enabledPlugins = plugins
  }
  return next
}

/** Remove exactly the carried entries (deep-equal hook groups, carried plugin switches still on). Pure. */
export function stripCarriedSettings(settings: Record<string, unknown>, carried: CarriedLocalSettings | null | undefined): Record<string, unknown> {
  if (!carried) return { ...settings }
  const next: Record<string, unknown> = { ...settings }
  if (carried.hooks && isRecord(next.hooks)) {
    const hooks: Record<string, unknown> = {}
    for (const [event, groups] of Object.entries(next.hooks)) {
      const owned = new Set((carried.hooks[event] ?? []).map(stableJson))
      if (!Array.isArray(groups) || owned.size === 0) { hooks[event] = groups; continue }
      const kept = groups.filter((group) => !owned.has(stableJson(group)))
      if (kept.length) hooks[event] = kept
    }
    if (Object.keys(hooks).length) next.hooks = hooks
    else delete next.hooks
  }
  if (carried.enabledPlugins && isRecord(next.enabledPlugins)) {
    const plugins = Object.fromEntries(Object.entries(next.enabledPlugins).filter(([id, on]) => !(id in carried.enabledPlugins! && on === true)))
    if (Object.keys(plugins).length) next.enabledPlugins = plugins
    else delete next.enabledPlugins
  }
  return next
}

/** Parse a stored carried record (overlay manifest, app-owned sidecar); null when it is not one. */
export function parseCarriedSettings(value: unknown): CarriedLocalSettings | null {
  if (!isRecord(value)) return null
  const out: CarriedLocalSettings = {}
  if (isRecord(value.hooks)) {
    const hooks: Record<string, unknown[]> = {}
    for (const [event, groups] of Object.entries(value.hooks)) if (Array.isArray(groups)) hooks[event] = groups
    if (Object.keys(hooks).length) out.hooks = hooks
  }
  if (isRecord(value.enabledPlugins)) {
    const ids = Object.entries(value.enabledPlugins).filter(([, on]) => on === true).map(([id]) => id)
    if (ids.length) out.enabledPlugins = Object.fromEntries(ids.map((id) => [id, true as const]))
  }
  return out.hooks || out.enabledPlugins ? out : null
}

/** Rule file (`.claude/rules/…`) a session reads the person's own CLAUDE.md from. Desktop-reserved name. */
export const USER_INSTRUCTIONS_RULE = 'specrails-user-instructions.md'
/** Provider-dir children carried as links, in the order they are linked. */
export const CARRIED_CHILDREN = ['skills', 'agents', 'commands'] as const

/** The rule body: a short provenance line, then the person's own text (imports already inlined). */
export function userInstructionsRule(sourceLabel: string, text: string): string {
  return `<!-- Your own instructions from ${sourceLabel}, carried into this Specrails session. Edit them there. -->\n\n${text.trim()}\n`
}

// ─── App setting ─────────────────────────────────────────────────────────────

/** `desktop_settings` value: whether Specrails sessions carry the person's own setup (absent = on). */
export interface UserEnvironmentSetting {
  carry: boolean
}

export const USER_ENVIRONMENT_DEFAULTS: UserEnvironmentSetting = Object.freeze({ carry: true })

export class UserEnvironmentSettingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserEnvironmentSettingError'
  }
}

/** Stored value, tolerant (junk = defaults). */
export function parseUserEnvironmentSetting(raw: string | null | undefined): UserEnvironmentSetting {
  if (!raw) return { ...USER_ENVIRONMENT_DEFAULTS }
  try {
    const value = JSON.parse(raw) as unknown
    return { carry: isRecord(value) && typeof value.carry === 'boolean' ? value.carry : USER_ENVIRONMENT_DEFAULTS.carry }
  } catch {
    return { ...USER_ENVIRONMENT_DEFAULTS }
  }
}

/** A patch from the API or MCP, strict: `{ carry: boolean }`. */
export function validateUserEnvironmentPatch(patch: unknown): UserEnvironmentSetting {
  if (!isRecord(patch)) throw new UserEnvironmentSettingError('body must be { carry: true | false }')
  const unknown = Object.keys(patch).filter((key) => key !== 'carry')
  if (unknown.length) throw new UserEnvironmentSettingError(`unknown setting ${unknown.join(', ')}; only carry`)
  if (typeof patch.carry !== 'boolean') throw new UserEnvironmentSettingError('carry must be true or false')
  return { carry: patch.carry }
}
