import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import Ajv from 'ajv'
import { isDeepStrictEqual } from 'node:util'
import runtimeSchema from '../../../schemas/agent-runtime.schema.json'
import { resolveProjectExecution } from '../../../workspace-resolution'
import { hasAdapter, adapterKind, isLocalAdapterId } from '../../../providers/registry'
import { listNativeAgentFiles } from '../../agents/runtime/agent-catalog'
import { projectCustomAgentRoles, RUNTIME_ROLE_ID, type RuntimeRoleDescriptor } from '../../agents/runtime/agent-role-descriptor'
import { resolveSpecrailsHome } from '../../../util/specrails-home'
export { RUNTIME_ROLE_ID, type RuntimeRoleDescriptor } from '../../agents/runtime/agent-role-descriptor'

export type RuntimeRole = 'architect' | 'developer' | 'reviewer'
export type RuntimeCli = 'claude' | 'codex' | 'gemini' | 'kimi'
/** Desktop-only additive fields on an openai-compatible connection (local AI
 *  engines). Core's validator rejects unknown keys, so they are STRIPPED before
 *  any config reaches Core (`stripDesktopConnectionFields`). */
export interface LocalConnectionExtras {
  label?: string
  defaultModel?: string
  rates?: { inputPer1M: number; outputPer1M: number }
  supportsReasoningEffort?: boolean
  /** Core-owned (compact small-model runtime); stripped for cores without `compactAgentLoop`. */
  agentLoop?: 'compact' | 'free'
  contextWindowTokens?: number
  /** Core-owned: output budget (`max_tokens`) of one tool turn; stripped for cores without `compactOutputBudget`. */
  maxOutputTokens?: number
}
export type RuntimeProvider = { id: string; kind: 'cli'; cli: RuntimeCli } | ({ id: string; kind: 'openai-compatible'; baseUrl: string; apiKeyEnv?: string } & LocalConnectionExtras)
const DESKTOP_CONNECTION_FIELDS = ['label', 'defaultModel', 'rates'] as const
/** Core-owned small-model fields: known only to cores advertising `capabilities.compactAgentLoop`
 *  (`supportsReasoningEffort` moved here: core forwards it as OpenAI `reasoning_effort`). */
const CORE_COMPACT_FIELDS = ['agentLoop', 'contextWindowTokens', 'supportsReasoningEffort'] as const
/** Known only to cores advertising `capabilities.compactOutputBudget`. */
const CORE_OUTPUT_BUDGET_FIELDS = ['maxOutputTokens'] as const
export const CONTEXT_WINDOW_TOKENS_MIN = 4096
export const CONTEXT_WINDOW_TOKENS_MAX = 4_000_000
export const MAX_OUTPUT_TOKENS_MIN = 1024
export const MAX_OUTPUT_TOKENS_MAX = 1_000_000
const MODEL_PATTERN = /^[^-\r\n\u0000][^\r\n\u0000]*$/

/** Core-shaped providers: desktop-only connection fields removed. */
export function stripDesktopConnectionFields<T extends { kind: string }>(providers: readonly T[], opts?: { coreCompactLoop?: boolean; coreOutputBudget?: boolean }): T[] {
  return providers.map((provider) => {
    if (provider.kind !== 'openai-compatible') return { ...provider }
    const copy: Record<string, unknown> = { ...provider }
    for (const field of DESKTOP_CONNECTION_FIELDS) delete copy[field]
    // Older cores reject unknown keys: only hand the compact-loop fields to a
    // core that advertises them. Absent opts ⇒ conservative (strip).
    if (opts?.coreCompactLoop !== true) for (const field of CORE_COMPACT_FIELDS) delete copy[field]
    if (opts?.coreOutputBudget !== true) for (const field of CORE_OUTPUT_BUDGET_FIELDS) delete copy[field]
    return copy as T
  })
}

function validateDesktopConnectionFields(provider: Record<string, unknown>, index: number): LocalConnectionExtras {
  const at = `/providers/${index}`
  const extras: LocalConnectionExtras = {}
  if (provider.label !== undefined) {
    if (typeof provider.label !== 'string' || !provider.label.trim() || provider.label.length > 64 || /[\r\n\u0000]/.test(provider.label)) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/label: must be 1–64 characters`)
    extras.label = provider.label
  }
  if (provider.defaultModel !== undefined) {
    if (typeof provider.defaultModel !== 'string' || !provider.defaultModel.trim() || provider.defaultModel.length > 256 || !MODEL_PATTERN.test(provider.defaultModel)) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/defaultModel: must be a model id (no leading '-', no control characters)`)
    extras.defaultModel = provider.defaultModel
  }
  if (provider.rates !== undefined) {
    const rates = provider.rates as Record<string, unknown> | null
    if (!rates || typeof rates !== 'object' || Array.isArray(rates) || Object.keys(rates).some((key) => key !== 'inputPer1M' && key !== 'outputPer1M')) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/rates: expected { inputPer1M, outputPer1M }`)
    for (const key of ['inputPer1M', 'outputPer1M'] as const) {
      const value = rates[key]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/rates/${key}: must be a non-negative number`)
    }
    extras.rates = { inputPer1M: rates.inputPer1M as number, outputPer1M: rates.outputPer1M as number }
  }
  if (provider.supportsReasoningEffort !== undefined) {
    if (typeof provider.supportsReasoningEffort !== 'boolean') throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/supportsReasoningEffort: must be a boolean`)
    extras.supportsReasoningEffort = provider.supportsReasoningEffort
  }
  if (provider.agentLoop !== undefined) {
    if (provider.agentLoop !== 'compact' && provider.agentLoop !== 'free') throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/agentLoop: must be "compact" or "free"`)
    extras.agentLoop = provider.agentLoop
  }
  if (provider.contextWindowTokens !== undefined) {
    const n = provider.contextWindowTokens
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < CONTEXT_WINDOW_TOKENS_MIN || n > CONTEXT_WINDOW_TOKENS_MAX) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/contextWindowTokens: must be an integer between ${CONTEXT_WINDOW_TOKENS_MIN} and ${CONTEXT_WINDOW_TOKENS_MAX}`)
    extras.contextWindowTokens = n
  }
  if (provider.maxOutputTokens !== undefined) {
    const n = provider.maxOutputTokens
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < MAX_OUTPUT_TOKENS_MIN || n > MAX_OUTPUT_TOKENS_MAX) throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${at}/maxOutputTokens: must be an integer between ${MAX_OUTPUT_TOKENS_MIN} and ${MAX_OUTPUT_TOKENS_MAX}`)
    extras.maxOutputTokens = n
  }
  return extras
}
/** The strip options for a loaded core: each core-owned field family travels only when the core advertises it. */
export function coreConnectionFieldGates(capabilities: Record<string, unknown> | undefined): { coreCompactLoop: boolean; coreOutputBudget: boolean } {
  return { coreCompactLoop: capabilities?.compactAgentLoop === 1, coreOutputBudget: capabilities?.compactOutputBudget === 1 }
}
export interface RuntimeEfficiencyPolicy {
  schemaVersion: 1
  contextMode?: 'full' | 'incremental'
  reviewMode?: 'full' | 'incremental'
  planning?: 'full' | 'proportional'
  acceptDeveloperChecks?: boolean
  verification?: { maxConcurrency?: number }
}
export interface RuntimeCheckPolicy {
  reuse?: 'never' | 'snapshot-local'
  inputs?: string[]
  deterministic?: boolean
  readOnly?: boolean
  toolchainInputs?: string[]
  independentGroup?: string
  resources?: string[]
}
/** One host-run command entry, shared by `verification` and `setup`. */
export interface RuntimeHostCommand { key?: string; label?: string; policy?: RuntimeCheckPolicy; repositoryId: string; command: string; args: string[]; cwd?: string; env?: Record<string, string>; timeoutMs?: number }
/**
 * How Core treats an effort its transport cannot confirm (Core capability `effortPreference`):
 * `required` (the default, an explicit choice) refuses the launch; `preference` (a Settings
 * default) runs the role at the provider default and records it. Sent only to a Core that
 * advertises the capability (`applyEffortModeGate`).
 */
export type RuntimeEffortMode = 'preference' | 'required'
export interface RuntimeConfig {
  efficiency?: RuntimeEfficiencyPolicy
  schemaVersion: 1
  rolePrompts?: Record<string, string>
  roles?: Record<string, RuntimeRoleDescriptor>
  enabled: boolean
  providers: RuntimeProvider[]
  agents: Record<RuntimeRole, { provider: string; model?: string; maxTurns?: number; effort?: string; effortMode?: RuntimeEffortMode; thinking?: 'on' | 'off'; escalation?: { model: string; effort?: string } }>
  /** Optional engine for correction rounds (failed verification / rejected review); unset ⇒ the developer corrects. */
  fixer?: { provider: string; model?: string; maxTurns?: number; effort?: string; effortMode?: RuntimeEffortMode; thinking?: 'on' | 'off'; escalation?: { model: string; effort?: string } }
  limits?: { maxAttempts?: number; maxTokens?: number; maxCostUsd?: number; timeoutMs?: number }
  verification: RuntimeHostCommand[]
  /** Idempotent commands Core runs inside the repository checkout before every verification plan (same entry shape as `verification`). Forwarded to Core only when it advertises `setupCommands`. */
  setup?: RuntimeHostCommand[]
  approvalBeforeArchive?: boolean
  review?: { minScore?: number; aspects?: Partial<Record<ReviewAspect, number>> }
  architect?: { onLowConfidence?: 'ask' | 'proceed'; clarifications?: 'ask-on-high' | 'always-proceed' }
  /** Baseline on touch (Core `baselineOnTouch: 1`): characterize uncovered modules before changing them. Default false. */
  baselineOnTouch?: boolean
  /** Core's resilience switches; the bridge sets each one the active Core announces (`applyResilienceSwitches`). */
  resilience?: { launchRetry?: boolean; structuredReemit?: boolean; toolIdleWindow?: boolean }
  /** Compact-runtime guardrails the project switched OFF (`{ id: false }`); unset = all on. Forwarded to Core only when it advertises `configurableGuardrails`. */
  guardrails?: Record<string, boolean>
}
export type ReviewAspect = 'type_correctness' | 'pattern_adherence' | 'test_coverage' | 'security' | 'architectural_alignment'
/** Core's own review gate. Configured thresholds may only tighten it (mirrors Core's config.ts). */
export const REVIEW_THRESHOLD_FLOORS: { minScore: number; aspects: Record<ReviewAspect, number> } = {
  minScore: 70,
  aspects: { type_correctness: 60, pattern_adherence: 60, test_coverage: 60, security: 75, architectural_alignment: 60 },
}
export interface RuntimeConfigProject { path: string; slug?: string; provider?: string }
export type LoopRuntimeSettings = Omit<RuntimeConfig, 'enabled' | 'providers' | 'verification' | 'setup'>

/** Validate a portable recipe without accepting host-owned fields or project fallbacks. */
export function validateLoopRuntimeSettings(input: unknown, providers = loadRuntimeProviders()): LoopRuntimeSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => ![
    'schemaVersion', 'agents', 'fixer', 'roles', 'rolePrompts', 'limits', 'review', 'architect', 'approvalBeforeArchive', 'efficiency', 'guardrails',
  ].includes(key))) throw new AgentRuntimeConfigError('Invalid loop agent configuration')
  // "inherit" is a recipe-only assignment, resolved before Core sees it.
  const portableProviders = [...providers, { id: 'inherit', kind: 'cli' as const, cli: 'claude' as const }]
  const config = validateAgentRuntimeConfig({ ...input, enabled: true, providers: portableProviders, verification: [] })
  if (['architect', 'developer', 'reviewer', 'fixer'].some(role => !config.rolePrompts?.[role]?.trim())) throw new AgentRuntimeConfigError('Loop agents require an explicit definition for architect, developer, reviewer and fixer')
  const { enabled: _enabled, providers: _providers, verification: _checks, setup: _setup, ...settings } = config
  return settings
}

/** Read only repository checks from the old project file. Role migration is explicit. */
export function loadLoopRuntimeConfig(file: string, input: LoopRuntimeSettings, selection: RuntimeProviderOverride = { provider: 'claude' }): RuntimeConfig {
  let verification: unknown = [], setup: unknown = undefined
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new AgentRuntimeConfigError('Saved runtime configuration must be an object')
    verification = saved.verification ?? []
    setup = saved.setup
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  const providers = loadRuntimeProviders()
  const settings = validateLoopRuntimeSettings(input, providers)
  const inherit = <T extends RuntimeConfig['agents']['architect']>(agent: T): T => {
    if (agent.provider !== 'inherit') return agent
    // One `effortMode` qualifies a role's base AND escalation effort. A role that sets its own
    // escalation effort made an explicit choice there: a preferred (Settings default) effort is
    // not laid under it, or its mark would turn that choice into a preference too.
    const taken = agent.effort === undefined && !(selection.effortMode === 'preference' && agent.escalation?.effort !== undefined) ? selection.effort : undefined
    return {
      ...agent, provider: selection.provider, model: agent.model ?? selection.model, effort: agent.effort ?? taken,
      // The mode belongs to the effort it qualifies: a role's own effort keeps its own.
      ...(taken !== undefined && selection.effortMode ? { effortMode: selection.effortMode } : {}),
    }
  }
  for (const role of ROLES) settings.agents[role] = inherit(settings.agents[role])
  if (settings.fixer) settings.fixer = inherit(settings.fixer)
  for (const [role, agent] of Object.entries(settings.roles ?? {})) settings.roles![role] = inherit(agent)
  return validateAgentRuntimeConfig({ ...settings, providers, enabled: true, verification, ...(setup !== undefined ? { setup } : {}) })
}
const CLI_PROVIDERS: RuntimeCli[] = ['claude', 'codex', 'gemini', 'kimi']
const ROLES: RuntimeRole[] = ['architect', 'developer', 'reviewer']
const schemaValidator = new Ajv({ allErrors: true }).compile<RuntimeConfig>(runtimeSchema)

export class AgentRuntimeConfigError extends Error {
  constructor(message: string) { super(message); this.name = 'AgentRuntimeConfigError' }
}

/** Vendored from Core's schema; parity tests keep offline configuration aligned.
 *  Semantic checks mirror Core because JSON Schema cannot check provider refs. */
export function validateAgentRuntimeConfig(input: unknown): RuntimeConfig {
  // Desktop-only connection fields ride the openai-compatible entries; the
  // vendored (byte-identical to Core) schema forbids unknown keys, so they are
  // validated here and re-attached after the schema pass.
  const extrasByIndex = new Map<number, LocalConnectionExtras>()
  if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray((input as { providers?: unknown }).providers)) {
    const rawProviders = (input as { providers: unknown[] }).providers
    rawProviders.forEach((provider, index) => {
      if (!provider || typeof provider !== 'object' || (provider as { kind?: unknown }).kind !== 'openai-compatible') return
      extrasByIndex.set(index, validateDesktopConnectionFields(provider as Record<string, unknown>, index))
    })
    input = { ...(input as object), providers: stripDesktopConnectionFields(rawProviders as { kind: string }[]) }
  }
  if (!schemaValidator(input)) {
    const error = schemaValidator.errors?.[0]
    throw new AgentRuntimeConfigError(`Invalid runtime configuration at ${error?.instancePath || '/'}: ${error?.message ?? 'invalid value'}`)
  }
  const config = input as RuntimeConfig
  if (config.rolePrompts !== undefined) validateRuntimeRolePrompts(config.rolePrompts, Object.keys(config.roles ?? {}))
  if (new Set(config.providers.map(({ id }) => id)).size !== config.providers.length) throw new AgentRuntimeConfigError('Provider IDs must be unique')
  for (const provider of config.providers) {
    if (provider.kind !== 'openai-compatible') continue
    // A connection id may never shadow a registered CLI adapter (claude/codex/
    // gemini/kimi): local adapters register under the connection id.
    if (hasAdapter(provider.id) && adapterKind(provider.id) !== 'local') throw new AgentRuntimeConfigError(`Provider id '${provider.id}' is reserved for the ${provider.id} CLI adapter`)
    let url: URL
    try { url = new URL(provider.baseUrl) } catch { throw new AgentRuntimeConfigError('Provider base URL must be an absolute HTTP(S) URL') }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || provider.baseUrl.includes('\0')) throw new AgentRuntimeConfigError('Provider URLs must use HTTP(S) without credentials, query parameters or fragments')
  }
  const assignments = [...Object.entries(config.agents), ...Object.entries(config.roles ?? {}), ...(config.fixer ? [['fixer', config.fixer] as const] : [])]
  for (const [role, agent] of assignments) {
    const provider = config.providers.find(({ id }) => id === agent.provider)
    if (!provider) throw new AgentRuntimeConfigError(`Role ${role} references a provider that is not configured`)
    // Core requires a model on API providers, but a LOCAL engine (a registered
    // connection with a discovered/stored default) may be saved as "provider
    // default": the launch path fills the connection's CURRENT default
    // (`fillDefaultRoleModels`), so changing the connection's default later
    // applies to every role that did not pin one. Persisting the filled value
    // used to freeze gpt-oss-fast into the architect after the user switched
    // the connection to qwen3-coder.
    if (provider.kind === 'openai-compatible' && !agent.model && !(hasAdapter(provider.id) && isLocalAdapterId(provider.id))) throw new AgentRuntimeConfigError(`Role ${role} requires a model for its API provider`)
    if (agent.model !== undefined && !agent.model.trim()) throw new AgentRuntimeConfigError(`Role ${role} requires a nonempty model identifier`)
    for (const value of [agent.model, agent.effort, agent.escalation?.model, agent.escalation?.effort]) if (value !== undefined && (!value.trim() || value.includes('\0'))) throw new AgentRuntimeConfigError(`Role ${role} has an invalid model or effort`)
    if (agent.escalation && (!agent.model || (agent.escalation.model === agent.model && agent.escalation.effort === agent.effort))) throw new AgentRuntimeConfigError(`Role ${role} escalation requires an explicit base and a different model or effort`)
    if (agent.maxTurns !== undefined && !Number.isSafeInteger(agent.maxTurns)) throw new AgentRuntimeConfigError(`Role ${role} maxTurns must be a safe integer`)
    if (agent.thinking !== undefined && agent.thinking !== 'on' && agent.thinking !== 'off') throw new AgentRuntimeConfigError(`Role ${role} thinking must be "on" or "off"`)
    if (agent.effortMode !== undefined && agent.effort === undefined && agent.escalation?.effort === undefined) throw new AgentRuntimeConfigError(`Role ${role} effortMode requires an effort`)
  }
  const builtinPolicies = {
    architect: { access: 'read', artifacts: 'all', openspecSkill: 'openspec-ff-change' },
    developer: { access: 'write', artifacts: 'tasks-checkboxes', openspecSkill: 'openspec-apply-change' },
    reviewer: { access: 'read', artifacts: 'none', openspecSkill: 'openspec-verify-change' },
  } as const
  for (const [id, descriptor] of Object.entries(config.roles ?? {})) {
    if (!RUNTIME_ROLE_ID.test(id) || id === 'fixer') throw new AgentRuntimeConfigError(`Invalid custom role ID: ${id}`)
    if (descriptor.prompt !== undefined && (!descriptor.prompt.trim() || descriptor.prompt.includes('\0'))) throw new AgentRuntimeConfigError(`Role ${id} requires a nonblank prompt without null bytes`)
    if (ROLES.includes(id as RuntimeRole)) {
      const { access, artifacts, openspecSkill, prompt, ...assignment } = descriptor
      if (prompt !== undefined || !isDeepStrictEqual(assignment, config.agents[id as RuntimeRole]) || !isDeepStrictEqual({ access, artifacts, openspecSkill }, builtinPolicies[id as RuntimeRole])) throw new AgentRuntimeConfigError(`Built-in role ${id} must retain its implicit assignment and access policy`)
    }
  }
  for (const [key, value] of Object.entries(config.limits ?? {})) {
    if (!Number.isFinite(value) || (key !== 'maxCostUsd' && !Number.isSafeInteger(value))) throw new AgentRuntimeConfigError('Workflow limits must be finite, safe numbers')
  }
  // `setup` entries share the verification entry shape and rules (Core validates both with one validator; keys are unique across the two lists).
  const hostCommands = [...config.verification, ...(config.setup ?? [])]
  const keys = hostCommands.flatMap(command => command.key ? [command.key] : [])
  if (new Set(keys).size !== keys.length) throw new AgentRuntimeConfigError('Verification check keys must be unique')
  for (const command of hostCommands) {
    for (const value of [command.label, ...(command.policy?.inputs ?? []), ...(command.policy?.toolchainInputs ?? []), ...(command.policy?.resources ?? [])]) if (value !== undefined && (!value.trim() || value.includes('\0'))) throw new AgentRuntimeConfigError('Invalid verification label or policy input')
    if (![command.command, ...command.args, ...(command.cwd === undefined ? [] : [command.cwd])].every((value) => !value.includes('\0')) || !command.command.trim() || (command.cwd !== undefined && !command.cwd.trim())) throw new AgentRuntimeConfigError('Verification command contains an empty or invalid value')
    if (command.timeoutMs !== undefined && !Number.isSafeInteger(command.timeoutMs)) throw new AgentRuntimeConfigError('Verification timeout must be a safe integer')
    for (const [key, value] of Object.entries(command.env ?? {})) {
      if (/(?:token|secret|password|api_?key|credential)/i.test(key)) throw new AgentRuntimeConfigError('Verification credentials must be inherited from environment variables, never saved')
      if (value.includes('\0')) throw new AgentRuntimeConfigError('Verification environment contains an invalid value')
    }
  }
  if (config.review?.minScore !== undefined && config.review.minScore < REVIEW_THRESHOLD_FLOORS.minScore) throw new AgentRuntimeConfigError(`Review threshold review.minScore must be at least ${REVIEW_THRESHOLD_FLOORS.minScore} (Core's own review gate)`)
  for (const [aspect, value] of Object.entries(config.review?.aspects ?? {}) as Array<[ReviewAspect, number]>) {
    if (value < REVIEW_THRESHOLD_FLOORS.aspects[aspect]) throw new AgentRuntimeConfigError(`Review threshold review.aspects.${aspect} must be at least ${REVIEW_THRESHOLD_FLOORS.aspects[aspect]} (Core's own review gate)`)
  }
  const cloned = structuredClone(config)
  for (const [index, extras] of extrasByIndex) cloned.providers[index] = { ...cloned.providers[index], ...extras } as RuntimeProvider
  return cloned
}

export function defaultAgentRuntimeConfig(project: RuntimeConfigProject): RuntimeConfig {
  const provider = CLI_PROVIDERS.includes(project.provider as RuntimeCli) ? project.provider! : 'claude'
  return {
    schemaVersion: 1, enabled: true,
    providers: CLI_PROVIDERS.map((cli) => ({ id: cli, kind: 'cli', cli })),
    agents: { architect: { provider }, developer: { provider }, reviewer: { provider } },
    verification: [],
  }
}

export function agentRuntimeConfigPath(project: RuntimeConfigProject): string {
  return path.join(resolveProjectExecution(project).specrailsDir, 'agent-runtime.json')
}

/** Global connections are resolved for new runs; admitted runs keep their snapshot. */
export function runtimeProvidersPath(): string { return path.join(resolveSpecrailsHome(), '.specrails', 'runtime-providers.json') }

function atomicJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(temporary, file)
  } finally { fs.rmSync(temporary, { force: true }) }
}

export function loadRuntimeProviders(): RuntimeProvider[] {
  try { return validateRuntimeProviders(JSON.parse(fs.readFileSync(runtimeProvidersPath(), 'utf8'))) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultAgentRuntimeConfig({ path: '' }).providers
    throw error
  }
}

export function validateRuntimeProviders(input: unknown): RuntimeProvider[] {
  if (!Array.isArray(input) || !input.length) throw new AgentRuntimeConfigError('At least one provider connection is required')
  const first = input[0] as RuntimeProvider
  const role = { provider: first?.id, ...(first?.kind === 'openai-compatible' ? { model: 'validation' } : {}) }
  return validateAgentRuntimeConfig({ schemaVersion: 1, enabled: true, providers: input, agents: { architect: role, developer: role, reviewer: role }, verification: [] }).providers
}

export function saveRuntimeProviders(input: unknown): RuntimeProvider[] {
  const providers = validateRuntimeProviders(input)
  atomicJson(runtimeProvidersPath(), providers)
  return providers
}

/** Migrate embedded connections once. Conflicting IDs receive a stable ID so
 *  two projects with different endpoints never silently share a connection. */
export function loadRuntimeConfigFile(file: string, fallbackProvider?: string): RuntimeConfig {
  let parsed: Record<string, unknown> | undefined
  let text: string | undefined
  try { text = fs.readFileSync(file, 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  if (text !== undefined) {
    try { parsed = JSON.parse(text) }
    catch { throw new AgentRuntimeConfigError('Saved runtime configuration is not valid JSON') }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new AgentRuntimeConfigError('Saved runtime configuration must be an object')
  }
  const providers = loadRuntimeProviders()
  if (!parsed) {
    const config = defaultAgentRuntimeConfig({ path: '', provider: fallbackProvider })
    const selected = providers.find(item => item.id === config.agents.architect.provider) ?? providers.find(item => item.kind === 'cli')
    if (!selected || selected.kind !== 'cli') throw new AgentRuntimeConfigError('Configure project role models before using API-only connections')
    for (const role of ROLES) config.agents[role].provider = selected.id
    return withCustomAgentRoles(validateAgentRuntimeConfig({ ...config, providers }), file, fallbackProvider)
  }
  if (Array.isArray(parsed.providers)) {
    const legacy = validateAgentRuntimeConfig(parsed)
    for (const original of legacy.providers) {
      let connection = providers.find(item => item.id === original.id)
      if (connection && JSON.stringify(connection) !== JSON.stringify(original)) {
        const id = `${original.id.slice(0, 117)}-${createHash('sha256').update(JSON.stringify(original)).digest('hex').slice(0, 10)}`
        for (const role of [...Object.values(legacy.agents), ...Object.values(legacy.roles ?? {}), ...(legacy.fixer ? [legacy.fixer] : [])]) if (role.provider === original.id) role.provider = id
        connection = providers.find(item => item.id === id)
        if (!connection) providers.push({ ...original, id })
      } else if (!connection) providers.push(original)
    }
    saveRuntimeProviders(providers)
    const { providers: _embedded, enabled: _enabled, ...settings } = legacy
    atomicJson(file, settings)
    parsed = settings
  }
  return withCustomAgentRoles(validateAgentRuntimeConfig({ ...parsed, enabled: true, providers }), file, fallbackProvider)
}

/** Agent Studio documents supply defaults; explicit project roles always win. */
function withCustomAgentRoles(config: RuntimeConfig, file: string, fallbackProvider?: string): RuntimeConfig {
  const connection = config.providers.find(connection => connection.id === config.agents.architect.provider)
  const provider = fallbackProvider && hasAdapter(fallbackProvider) && adapterKind(fallbackProvider) !== 'local'
    ? fallbackProvider : connection?.kind === 'cli' ? connection.cli : 'claude'
  try {
    const documents = listNativeAgentFiles(path.dirname(path.dirname(file)), provider).filter(entry => entry.id.startsWith('custom-'))
      .map(entry => ({ id: entry.id, content: fs.readFileSync(entry.file, 'utf8') }))
    if (!documents.length) return config
    const roles = projectCustomAgentRoles(documents, config.agents.architect, config.roles)
    return validateAgentRuntimeConfig({ ...config, roles })
  } catch (error) { throw new AgentRuntimeConfigError(error instanceof Error ? error.message : 'Custom agent roles could not be loaded') }
}

/** Missing settings use the programmatic engine. Malformed files fail closed. */
export function loadAgentRuntimeConfig(project: RuntimeConfigProject): RuntimeConfig | null {
  return loadRuntimeConfigFile(agentRuntimeConfigPath(project), project.provider)
}

/** Atomic replacement works on macOS and Windows, with no partial file on errors. */
export function saveAgentRuntimeConfig(project: RuntimeConfigProject, input: unknown): RuntimeConfig {
  const config = validateAgentRuntimeConfig({ ...(input as object), enabled: true, providers: loadRuntimeProviders() })
  const file = agentRuntimeConfigPath(project)
  const { providers: _providers, enabled: _enabled, ...settings } = config
  atomicJson(file, settings)
  return config
}

/** Roles with an editable definition: the trio plus the FIXER stance (the developer role on a correction round). */
export type RuntimePromptRole = RuntimeRole | 'fixer'
const PROMPT_ROLES: RuntimePromptRole[] = [...ROLES, 'fixer']
/** A loop recipe definition that follows the engine: resolved at launch to the selected Core's factory definition plus the user's global override. */
export const INHERIT_ROLE_PROMPT = 'inherit'
const INHERITED_ROLE_PROMPT = /^inherit:(architect|developer|reviewer|fixer)$/
/** The prompt a declared recipe role carries when it follows a built-in definition (`inherit:<role>`), or the recipe's own text. */
export function inheritedRolePrompt(prompts: Partial<Record<RuntimePromptRole, string>> | undefined, role: RuntimePromptRole): string {
  const value = prompts?.[role]
  return value === undefined || value === INHERIT_ROLE_PROMPT ? `${INHERIT_ROLE_PROMPT}:${role}` : value
}
/** Replace `inherit` definitions (built-in roles) and `inherit:<role>` prompts (declared roles) with the effective engine definitions. Explicit recipe text is kept verbatim. */
export function resolveInheritedRolePrompts<T extends Pick<RuntimeConfig, 'rolePrompts' | 'roles'>>(settings: T, effective: Partial<Record<RuntimePromptRole, string>>): T {
  // A Core predating the fixer stance has no fixer default: the fixer then follows the developer definition.
  const resolved = { ...effective, fixer: effective.fixer ?? effective.developer }
  const lookup = (role: string): string | undefined => resolved[role as RuntimePromptRole]
  const rolePrompts = settings.rolePrompts && Object.fromEntries(Object.entries(settings.rolePrompts).map(([role, text]) =>
    [role, text === INHERIT_ROLE_PROMPT ? lookup(role) ?? text : text]))
  const roles = settings.roles && Object.fromEntries(Object.entries(settings.roles).map(([id, role]) => {
    const inherited = role.prompt?.match(INHERITED_ROLE_PROMPT)
    const text = inherited ? lookup(inherited[1]!) : undefined
    return [id, text ? { ...role, prompt: text } : role]
  }))
  return { ...settings, ...(rolePrompts ? { rolePrompts } : {}), ...(roles ? { roles } : {}) }
}
export function validateRuntimeRolePrompts(input: unknown, extraRoles: readonly string[] = []): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AgentRuntimeConfigError('Role prompts must be an object')
  const prompts: Record<string, string> = {}
  for (const [role, text] of Object.entries(input)) {
    if (![...PROMPT_ROLES, ...extraRoles].includes(role) || typeof text !== 'string' || !text.trim() || text.length > 20000 || text.includes('\0')) throw new AgentRuntimeConfigError('Role prompts must use architect, developer, reviewer or fixer with 1–20000 nonblank characters and no null bytes')
    prompts[role] = text
  }
  return prompts
}
/**
 * How a GLOBAL role override combines with the engine's built-in definition.
 * `append` keeps the built-in definition and adds the text after it; `replace` swaps the whole
 * definition and is only honoured when it is marked explicitly and is a plausible definition.
 */
export type RolePromptOverrideMode = 'append' | 'replace'
export interface RuntimeRolePromptOverride { mode: RolePromptOverrideMode; text: string }
export type RuntimeRolePromptOverrides = Partial<Record<RuntimePromptRole, RuntimeRolePromptOverride>>
/** Core's ceiling for one role definition (`rolePrompts.<role>`). */
export const ROLE_PROMPT_MAX_CHARS = 20000
/** A full replacement shorter than this cannot be a role definition (the built-in ones are thousands of characters). */
export const ROLE_PROMPT_REPLACEMENT_MIN_CHARS = 200
/** Heading that separates the built-in definition from the user's addition. */
export const ROLE_PROMPT_ADDITION_HEADING = '## Additional instructions'
const OVERRIDE_SHAPE_ERROR = 'Role prompt overrides must use architect, developer, reviewer or fixer; each value is text (an addition to the built-in definition) or { "mode": "append" | "replace", "text": … } with 1–20000 nonblank characters and no null bytes'

export function isPlausibleRoleReplacement(text: string): boolean {
  return text.trim().length >= ROLE_PROMPT_REPLACEMENT_MIN_CHARS
}

/**
 * Read the stored or submitted shape. A bare string is the original file shape and means an
 * ADDITION: the built-in definition is never lost to a value nobody marked as a replacement.
 * Structure is checked here; whether a replacement is plausible is the caller's decision
 * (`validateRuntimeRoleOverrides` refuses it, `composeRoleDefinition` demotes and flags it).
 */
export function parseRuntimeRoleOverrides(input: unknown): RuntimeRolePromptOverrides {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AgentRuntimeConfigError('Role prompts must be an object')
  const overrides: RuntimeRolePromptOverrides = {}
  for (const [role, value] of Object.entries(input)) {
    const entry = typeof value === 'string' ? { mode: 'append', text: value } : value as { mode?: unknown; text?: unknown } | null
    if (!(PROMPT_ROLES as string[]).includes(role) || !entry || typeof entry !== 'object' || Array.isArray(entry)
      || Object.keys(entry).some(key => key !== 'mode' && key !== 'text') || (entry.mode !== 'append' && entry.mode !== 'replace')
      || typeof entry.text !== 'string' || !entry.text.trim() || entry.text.length > ROLE_PROMPT_MAX_CHARS || entry.text.includes('\0')) throw new AgentRuntimeConfigError(OVERRIDE_SHAPE_ERROR)
    overrides[role as RuntimePromptRole] = { mode: entry.mode, text: entry.text }
  }
  return overrides
}

export interface ComposedRoleDefinition {
  text: string
  /** Absent when no override applies (the built-in definition is used as is). */
  mode?: RolePromptOverrideMode
  /**
   * `implausible-replacement`: a stored replacement too short to be a definition was applied as an addition instead.
   * `oversized-addition`: a stored text that does not fit after the built-in definition, and is at least as long as it,
   *   was applied as the whole definition (what a bare string meant before additions existed).
   * `addition-dropped`: a stored addition that does not fit and cannot stand as a definition was left out; the built-in text runs alone.
   */
  flag?: 'implausible-replacement' | 'oversized-addition' | 'addition-dropped'
}

/**
 * The effective definition of one role: the built-in text, plus or replaced by the global override.
 *
 * `strict` is for a WRITE: a joined text over Core's ceiling is refused. Without it (a launch, the
 * settings read) a stored value never throws: a launch must not fail, and the settings must stay
 * readable and fixable, because of a value saved by an earlier build or a built-in definition that
 * grew. The outcome is flagged instead, and every run records it.
 */
export function composeRoleDefinition(role: string, builtin: string | undefined, override: RuntimeRolePromptOverride | undefined, opts: { strict?: boolean } = {}): ComposedRoleDefinition | undefined {
  if (!override) return builtin === undefined ? undefined : { text: builtin }
  const plausible = isPlausibleRoleReplacement(override.text)
  if (override.mode === 'replace' && plausible) return { text: override.text, mode: 'replace' }
  const flag = override.mode === 'replace' ? { flag: 'implausible-replacement' as const } : {}
  // No built-in text to keep (a role this Core does not define): the addition is all there is.
  if (builtin === undefined) return { text: override.text, mode: 'append', ...flag }
  const text = `${builtin.trimEnd()}\n\n${ROLE_PROMPT_ADDITION_HEADING}\n\n${override.text.trim()}`
  if (text.length > ROLE_PROMPT_MAX_CHARS) {
    if (opts.strict) throw new AgentRuntimeConfigError(`The ${role} definition with its global addition has ${text.length} characters; the limit is ${ROLE_PROMPT_MAX_CHARS}. Shorten the addition in the global role prompts.`)
    // A text at least as long as the definition it would follow is the bulk of the role: it stands as
    // the definition (earlier builds stored whole replacements as bare strings). Anything shorter is
    // left out, so the built-in definition is never lost to a text nobody marked as a replacement.
    if (override.mode === 'append' && override.text.trim().length >= builtin.trim().length) return { text: override.text, mode: 'replace', flag: 'oversized-addition' }
    return { text: builtin, mode: 'append', flag: 'addition-dropped' }
  }
  return { text, mode: 'append', ...flag }
}

/** Built-in definitions by role. A Core predating the fixer stance has no fixer default: the fixer then follows the developer definition. */
function builtinRoleDefinition(defaults: Partial<Record<RuntimePromptRole, string>>, role: RuntimePromptRole): string | undefined {
  return defaults[role] ?? (role === 'fixer' ? defaults.developer : undefined)
}

/** Every role's effective definition (built-in ⊕ global override) with how it was composed. */
export function composeRoleDefinitions(defaults: Partial<Record<RuntimePromptRole, string>>, overrides: RuntimeRolePromptOverrides): Partial<Record<RuntimePromptRole, ComposedRoleDefinition>> {
  const composed: Partial<Record<RuntimePromptRole, ComposedRoleDefinition>> = {}
  for (const role of PROMPT_ROLES) {
    // An untouched fixer stays absent on a Core without a fixer default, so callers keep their developer fallback.
    if (defaults[role] === undefined && !overrides[role]) continue
    const entry = composeRoleDefinition(role, builtinRoleDefinition(defaults, role), overrides[role])
    if (entry) composed[role] = entry
  }
  return composed
}

/** The texts a run uses for the built-in roles: Core's defaults with the user's global overrides applied. */
export function effectiveRuntimeRolePrompts(defaults: Partial<Record<RuntimePromptRole, string>>, overrides: RuntimeRolePromptOverrides = loadRuntimeRoleOverrides()): Partial<Record<RuntimePromptRole, string>> {
  return Object.fromEntries(Object.entries(composeRoleDefinitions(defaults, overrides)).map(([role, entry]) => [role, entry.text]))
}

/**
 * Strict check for a write. A replacement must be marked (`mode: "replace"`) AND be a plausible
 * definition; with `defaults` known, an addition must also fit Core's ceiling once joined.
 */
export function validateRuntimeRoleOverrides(input: unknown, defaults?: Partial<Record<RuntimePromptRole, string>>): RuntimeRolePromptOverrides {
  const overrides = parseRuntimeRoleOverrides(input)
  for (const [role, entry] of Object.entries(overrides) as Array<[RuntimePromptRole, RuntimeRolePromptOverride]>) {
    if (entry.mode === 'replace' && !isPlausibleRoleReplacement(entry.text)) throw new AgentRuntimeConfigError(`A full replacement of the ${role} definition needs at least ${ROLE_PROMPT_REPLACEMENT_MIN_CHARS} characters (it has ${entry.text.trim().length}). To add instructions to the built-in definition use mode "append".`)
    if (defaults) composeRoleDefinition(role, builtinRoleDefinition(defaults, role), entry, { strict: true })
  }
  return overrides
}

/** Why a project text for a built-in role was not taken as the role's whole definition. */
export type ProjectRoleAdditionFlag = 'short-definition' | 'addition-dropped'

/**
 * The project's role texts over the effective (built-in ⊕ global) definitions, as the Implement
 * rail merges them. A project text is a complete definition and replaces the role's, as before,
 * EXCEPT a text too short to be one (under `ROLE_PROMPT_REPLACEMENT_MIN_CHARS`) for a built-in
 * role: that is the same accident as a short global override, so it is added to the role's
 * definition instead of standing in for it, and the run records it. Never throws.
 */
export function mergeProjectRolePrompts(effective: Partial<Record<RuntimePromptRole, string>>, project: Record<string, string> | undefined): { rolePrompts: Record<string, string>; additions: Record<string, ProjectRoleAdditionFlag> } {
  const rolePrompts: Record<string, string> = { ...effective as Record<string, string> }
  const additions: Record<string, ProjectRoleAdditionFlag> = {}
  for (const [role, text] of Object.entries(project ?? {})) {
    const base = (PROMPT_ROLES as string[]).includes(role) ? builtinRoleDefinition(effective, role as RuntimePromptRole) : undefined
    if (base === undefined || isPlausibleRoleReplacement(text)) { rolePrompts[role] = text; continue }
    const joined = `${base.trimEnd()}\n\n${ROLE_PROMPT_ADDITION_HEADING}\n\n${text.trim()}`
    const fits = joined.length <= ROLE_PROMPT_MAX_CHARS
    rolePrompts[role] = fits ? joined : base
    additions[role] = fits ? 'short-definition' : 'addition-dropped'
  }
  return { rolePrompts, additions }
}

const runtimeRolePromptsPath = (): string => path.join(resolveSpecrailsHome(), '.specrails', 'runtime-role-prompts.json')

/** The stored global overrides. A hand-edited implausible replacement is returned as stored; composing demotes and flags it. */
export function loadRuntimeRoleOverrides(): RuntimeRolePromptOverrides {
  try { return parseRuntimeRoleOverrides(JSON.parse(fs.readFileSync(runtimeRolePromptsPath(), 'utf8'))) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error }
}

/**
 * Additions are written as bare strings (the original file shape, so a file holding only additions
 * is unchanged on disk) and replacements as `{ mode: "replace", text }`.
 */
export function saveRuntimeRoleOverrides(input: unknown, defaults?: Partial<Record<RuntimePromptRole, string>>): RuntimeRolePromptOverrides {
  const overrides = validateRuntimeRoleOverrides(input, defaults)
  atomicJson(runtimeRolePromptsPath(), Object.fromEntries(Object.entries(overrides).map(([role, entry]) => [role, entry.mode === 'append' ? entry.text : entry])))
  return overrides
}

/**
 * Whole-definition replacements only, as `{ ...defaults, ...loadRuntimeRolePrompts() }` callers expect.
 * Additions are NOT in this map (spreading one over the defaults would drop the built-in definition):
 * use `effectiveRuntimeRolePrompts(defaults)` for the texts a run really uses.
 */
export function loadRuntimeRolePrompts(): Partial<Record<RuntimePromptRole, string>> {
  return Object.fromEntries(Object.entries(loadRuntimeRoleOverrides()).filter(([, entry]) => entry.mode === 'replace' && isPlausibleRoleReplacement(entry.text)).map(([role, entry]) => [role, entry.text]))
}
export function saveRuntimeRolePrompts(input: unknown, defaults?: Partial<Record<RuntimePromptRole, string>>): RuntimeRolePromptOverrides {
  return saveRuntimeRoleOverrides(input, defaults)
}

/** Where a run's role definition came from. `loop` is the launched loop's own text, `project` the project's runtime settings or a custom agent. */
export type RoleDefinitionSource = 'built-in' | 'global' | 'project' | 'loop' | 'workflow'
export interface RoleDefinitionFact {
  source: RoleDefinitionSource
  /** For `global`: whether the override was added to the built-in definition or replaced it. For `project`: `append` when a short project text was added to the role's definition. */
  mode?: RolePromptOverrideMode
  /** The built-in role a declared role follows (`inherit:<role>`). */
  follows?: RuntimePromptRole
  /** First 12 hex characters of the SHA-256 of the exact definition text the run received. */
  hash: string
  chars: number
  /**
   * `implausible-replacement`: a global replacement too short to be a definition was applied as an addition.
   * `oversized-addition`: a global text too long to add, and at least as long as the built-in definition, was applied as the whole definition.
   * `addition-dropped`: a text too long to add was left out; the role ran on the definition without it.
   * `short-definition`: a project or loop text for a built-in role has fewer characters than a definition plausibly has. With
   *   `mode: "append"` (project) it was added to the role's definition; without a mode (loop) it IS the whole definition.
   */
  flag?: RoleDefinitionFlag
}
export const ROLE_DEFINITION_FLAGS = ['implausible-replacement', 'oversized-addition', 'addition-dropped', 'short-definition'] as const
export type RoleDefinitionFlag = typeof ROLE_DEFINITION_FLAGS[number]
export type RoleDefinitionFacts = Record<string, RoleDefinitionFact>

export function roleDefinitionHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)
}

/**
 * Classify the definition each role of a run really received. The texts are compared with the
 * built-in and globally overridden definitions, so the fact reflects what Core was given whatever
 * path produced it (launch merge, `inherit`, `inherit:<role>`).
 */
export function describeRoleDefinitions(input: {
  /** Role id → the exact definition text in the run's frozen config. */
  definitions: Record<string, string | undefined>
  defaults: Partial<Record<RuntimePromptRole, string>>
  overrides: RuntimeRolePromptOverrides
  /** Source of a text that is neither built-in nor the global override (per role, else the fallback). */
  ownSource(role: string): Exclude<RoleDefinitionSource, 'built-in' | 'global'>
  /** Roles whose short project text was added to the role's definition (`mergeProjectRolePrompts`). */
  projectAdditions?: Record<string, ProjectRoleAdditionFlag>
}): RoleDefinitionFacts {
  const composed = composeRoleDefinitions(input.defaults, input.overrides)
  const facts: RoleDefinitionFacts = {}
  for (const [role, text] of Object.entries(input.definitions)) {
    if (typeof text !== 'string') continue
    const identity = { hash: roleDefinitionHash(text), chars: text.length }
    const added = input.projectAdditions?.[role]
    if (added) { facts[role] = { source: 'project', mode: 'append', ...identity, flag: added }; continue }
    // The role's own built-in definition first, then any built-in role it may follow.
    const candidates = [...((PROMPT_ROLES as string[]).includes(role) ? [role as RuntimePromptRole] : []), ...PROMPT_ROLES.filter(candidate => candidate !== role)]
    let fact: RoleDefinitionFact | undefined
    for (const base of candidates) {
      const follows = base === role ? {} : { follows: base }
      const effective = composed[base]
      if (effective?.mode && effective.text === text) { fact = { source: 'global', mode: effective.mode, ...follows, ...identity, ...(effective.flag ? { flag: effective.flag } : {}) }; break }
      if (builtinRoleDefinition(input.defaults, base) === text) { fact = { source: 'built-in', ...follows, ...identity }; break }
    }
    facts[role] = fact ?? { source: input.ownSource(role), ...identity, ...((PROMPT_ROLES as string[]).includes(role) && !isPlausibleRoleReplacement(text) ? { flag: 'short-definition' as const } : {}) }
  }
  return facts
}

/** One operator-readable line, e.g. `architect: overridden (global, addition) 3f2a…; developer: built-in 9c1d…`. */
export function formatRoleDefinitionFacts(facts: RoleDefinitionFacts): string {
  return Object.entries(facts).map(([role, fact]) => {
    const follows = fact.follows ? ` as ${fact.follows}` : ''
    const note = fact.flag === 'implausible-replacement' ? ', implausible replacement applied as addition'
      : fact.flag === 'oversized-addition' ? ', too long to add: applied as the whole definition'
        : fact.flag === 'addition-dropped' ? ', too long to add: NOT applied' : ''
    const label = fact.source === 'built-in' ? `built-in${follows}`
      : fact.source === 'global' ? `overridden (global, ${fact.mode === 'replace' ? 'full replacement' : 'addition'}${note})${follows}`
        : fact.mode === 'append' ? `overridden (${fact.source}, short text added to the built-in definition${note})`
          : `own definition (${fact.source}${fact.flag === 'short-definition' ? `, only ${fact.chars} characters: it replaces the whole built-in definition` : ''})`
    return `${role}: ${label} ${fact.hash}`
  }).join('; ')
}

/** Tolerant reader for stored facts (run metadata written by this or a later build). */
export function readRoleDefinitionFacts(value: unknown): RoleDefinitionFacts | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const facts: RoleDefinitionFacts = {}
  for (const [role, raw] of Object.entries(value)) {
    const fact = raw as Partial<RoleDefinitionFact> | null
    if (!fact || typeof fact !== 'object' || typeof fact.source !== 'string' || typeof fact.hash !== 'string') continue
    facts[role] = {
      source: fact.source as RoleDefinitionSource, ...(fact.mode === 'append' || fact.mode === 'replace' ? { mode: fact.mode } : {}),
      ...(typeof fact.follows === 'string' ? { follows: fact.follows as RuntimePromptRole } : {}), hash: fact.hash, chars: typeof fact.chars === 'number' ? fact.chars : 0,
      ...((ROLE_DEFINITION_FLAGS as readonly unknown[]).includes(fact.flag) ? { flag: fact.flag as RoleDefinitionFlag } : {}),
    }
  }
  return Object.keys(facts).length ? facts : null
}


export interface RuntimeProviderOverride { provider: string; model?: string; effort?: string
  /** Set by the launch only for a Settings default handed to a Core that advertises `effortPreference`; an explicit choice carries none (required). */
  effortMode?: RuntimeEffortMode }
export function validateRuntimeProviderOverride(value: unknown): RuntimeProviderOverride | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AgentRuntimeConfigError('Invalid runtime provider override')
  const raw = value as Record<string, unknown>
  if (Object.keys(raw).some(key => !['provider', 'model', 'effort', 'effortMode'].includes(key)) || typeof raw.provider !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(raw.provider)) throw new AgentRuntimeConfigError('Invalid runtime provider override provider')
  if (raw.model !== undefined && (typeof raw.model !== 'string' || !raw.model.trim() || raw.model.length > 256 || /^-|[\r\n\0]/.test(raw.model))) throw new AgentRuntimeConfigError('Invalid runtime provider override model')
  if (raw.effort !== undefined && (typeof raw.effort !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(raw.effort))) throw new AgentRuntimeConfigError('Invalid runtime provider override effort')
  if (raw.effortMode !== undefined && ((raw.effortMode !== 'preference' && raw.effortMode !== 'required') || raw.effort === undefined)) throw new AgentRuntimeConfigError('Invalid runtime provider override effort mode')
  return structuredClone(raw) as unknown as RuntimeProviderOverride
}

/** The loaded Core treats `effortMode: "preference"` as a preference (contract 5.20). */
export function coreSupportsEffortPreference(capabilities: Record<string, unknown> | undefined): boolean {
  return capabilities?.effortPreference === 1
}

type EffortAssignment = { effort?: string; effortMode?: RuntimeEffortMode; model?: string; escalation?: { model: string; effort?: string } }
/**
 * `effortMode` reaches Core only when it advertises `effortPreference`: an older Core rejects
 * the unknown key and refuses every unconfirmed effort. For such a Core the key is removed,
 * and an effort that was only a preference is removed with it, so it cannot fail the run
 * (the roles run at the provider default, as before the preference existed). Returns the
 * roles whose preferred effort was dropped, for the run log. Mutates `config`.
 */
export function applyEffortModeGate(config: { agents: Record<string, EffortAssignment>; fixer?: EffortAssignment; roles?: Record<string, EffortAssignment> }, capabilities: Record<string, unknown> | undefined): string[] {
  if (coreSupportsEffortPreference(capabilities)) return []
  const dropped: string[] = []
  for (const [role, agent] of [...Object.entries(config.agents), ...(config.fixer ? [['fixer', config.fixer] as const] : []), ...Object.entries(config.roles ?? {})]) {
    if (agent.effortMode === undefined) continue
    if (agent.effortMode === 'preference') {
      if (agent.effort !== undefined) dropped.push(role)
      delete agent.effort
      if (agent.escalation?.effort !== undefined) {
        dropped.includes(role) || dropped.push(role)
        delete agent.escalation.effort
        // An escalation that only raised the effort has nothing left to select.
        if (agent.escalation.model === agent.model) delete agent.escalation
      }
    }
    delete agent.effortMode
  }
  return dropped
}

/** Older Core runtimes reject unknown top-level keys: drop `guardrails` unless the loaded Core advertises `configurableGuardrails`, and `setup` unless it advertises `setupCommands`. */
export function forCoreRuntime<T extends { guardrails?: unknown; setup?: unknown; agents?: Record<string, { thinking?: unknown }>; roles?: Record<string, { thinking?: unknown }>; fixer?: { thinking?: unknown } }>(config: T, capabilities: Record<string, number> | undefined): T {
  let out: T = config
  // `effortMode` is known only to cores advertising `effortPreference` (see applyEffortModeGate).
  const assignments = (value: T) => [...Object.values(value.agents ?? {}), ...Object.values(value.roles ?? {}), ...(value.fixer ? [value.fixer] : [])] as Array<{ effortMode?: unknown } | undefined>
  if (!coreSupportsEffortPreference(capabilities) && out.agents && assignments(out).some(agent => agent?.effortMode !== undefined)) {
    out = structuredClone(out)
    applyEffortModeGate(out as unknown as Parameters<typeof applyEffortModeGate>[0], capabilities)
  }
  if (capabilities?.openRoles !== 1 && out.roles !== undefined) {
    if (Object.keys(out.roles).length) throw new AgentRuntimeConfigError('Update the paired Core runtime to use custom roles')
    const { roles: _roles, ...rest } = out; out = rest as T
  }
  if (capabilities?.configurableGuardrails !== 1 && out.guardrails !== undefined) { const { guardrails: _dropped, ...rest } = out; out = rest as T }
  if (!coreSupportsSetupCommands(capabilities) && out.setup !== undefined) { const { setup: _dropped, ...rest } = out; out = rest as T }
  // The per-role thinking switch is known only to cores advertising `roleThinkingControl`.
  if (capabilities?.roleThinkingControl !== 1 && ([...Object.values(out.agents ?? {}), ...Object.values(out.roles ?? {})].some(agent => agent?.thinking !== undefined) || out.fixer?.thinking !== undefined)) {
    const strip = <A extends { thinking?: unknown }>(agent: A): A => { const { thinking: _t, ...rest } = agent; return rest as A }
    out = { ...out, ...(out.agents ? { agents: Object.fromEntries(Object.entries(out.agents).map(([role, agent]) => [role, strip(agent)])) } : {}), ...(out.fixer ? { fixer: strip(out.fixer) } : {}), ...(out.roles ? { roles: Object.fromEntries(Object.entries(out.roles).map(([id, role]) => [id, strip(role)])) } : {}) }
  }
  return out
}

/** Core advertises `setupCommands: 1` when its verify piece runs `RuntimeConfig.setup` before each verification plan. */
export function coreSupportsSetupCommands(capabilities: Record<string, number> | undefined): boolean {
  return (capabilities?.setupCommands ?? 0) >= 1
}
