/**
 * Two things a person configures and Specrails hands to Core:
 *
 * - **Provider connections** (`~/.specrails/runtime-providers.json`): the CLI
 *   providers and the OpenAI-compatible engines a mission can run on. Shared by
 *   every project.
 * - **The checks of a project** (`<specrailsDir>/agent-runtime.json`): the
 *   `verification` commands Specrails runs on the host to verify a Spec, and the
 *   `setup` commands it runs before them.
 *
 * `agent-runtime.json` used to hold more (role assignments and their policy). A
 * file written by an older version still loads: only its `verification` and
 * `setup` are read, and a save replaces those two and leaves every other key of
 * the file as it was.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { resolveProjectExecution } from '../../../workspace-resolution'
import { hasAdapter, adapterKind } from '../../../providers/registry'
import { resolveSpecrailsHome } from '../../../util/specrails-home'

export class AgentRuntimeConfigError extends Error {
  constructor(message: string) { super(message); this.name = 'AgentRuntimeConfigError' }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const unknownKey = (value: Record<string, unknown>, allowed: readonly string[]): string | undefined => Object.keys(value).find((key) => !allowed.includes(key))

function atomicJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(temporary, file)
  } finally { fs.rmSync(temporary, { force: true }) }
}

// ─── Provider connections ───────────────────────────────────────────────────

type RuntimeCli = 'claude' | 'codex' | 'gemini' | 'kimi'
const CLI_PROVIDERS: RuntimeCli[] = ['claude', 'codex', 'gemini', 'kimi']

/** What an OpenAI-compatible connection may carry besides its endpoint. */
interface LocalConnectionExtras {
  label?: string
  defaultModel?: string
  rates?: { inputPer1M: number; outputPer1M: number }
  supportsReasoningEffort?: boolean
  agentLoop?: 'compact' | 'free'
  contextWindowTokens?: number
  /** Output limit (`max_tokens`) of one tool turn. */
  maxOutputTokens?: number
}
type RuntimeProvider = { id: string; kind: 'cli'; cli: RuntimeCli } | ({ id: string; kind: 'openai-compatible'; baseUrl: string; apiKeyEnv?: string } & LocalConnectionExtras)

const CONTEXT_WINDOW_TOKENS_MIN = 4096
const CONTEXT_WINDOW_TOKENS_MAX = 4_000_000
const MAX_OUTPUT_TOKENS_MIN = 1024
const MAX_OUTPUT_TOKENS_MAX = 1_000_000
const MODEL_PATTERN = /^[^-\r\n\u0000][^\r\n\u0000]*$/
const BASE_URL = /^https?:\/\/[^/?#@]+(?:\/[^?#]*)?$/
const CLI_KEYS = ['id', 'kind', 'cli'] as const
const LOCAL_KEYS = ['id', 'kind', 'baseUrl', 'apiKeyEnv', 'label', 'defaultModel', 'rates', 'supportsReasoningEffort', 'agentLoop', 'contextWindowTokens', 'maxOutputTokens'] as const

function validateConnectionExtras(provider: Record<string, unknown>, at: string): LocalConnectionExtras {
  const extras: LocalConnectionExtras = {}
  if (provider.label !== undefined) {
    if (typeof provider.label !== 'string' || !provider.label.trim() || provider.label.length > 64 || /[\r\n\u0000]/.test(provider.label)) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/label: must be 1–64 characters`)
    extras.label = provider.label
  }
  if (provider.defaultModel !== undefined) {
    if (typeof provider.defaultModel !== 'string' || !provider.defaultModel.trim() || provider.defaultModel.length > 256 || !MODEL_PATTERN.test(provider.defaultModel)) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/defaultModel: must be a model id (no leading '-', no control characters)`)
    extras.defaultModel = provider.defaultModel
  }
  if (provider.rates !== undefined) {
    const rates = provider.rates
    if (!isObject(rates) || Object.keys(rates).some((key) => key !== 'inputPer1M' && key !== 'outputPer1M')) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/rates: expected { inputPer1M, outputPer1M }`)
    for (const key of ['inputPer1M', 'outputPer1M'] as const) {
      const value = rates[key]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/rates/${key}: must be a non-negative number`)
    }
    extras.rates = { inputPer1M: rates.inputPer1M as number, outputPer1M: rates.outputPer1M as number }
  }
  if (provider.supportsReasoningEffort !== undefined) {
    if (typeof provider.supportsReasoningEffort !== 'boolean') throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/supportsReasoningEffort: must be a boolean`)
    extras.supportsReasoningEffort = provider.supportsReasoningEffort
  }
  if (provider.agentLoop !== undefined) {
    if (provider.agentLoop !== 'compact' && provider.agentLoop !== 'free') throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/agentLoop: must be "compact" or "free"`)
    extras.agentLoop = provider.agentLoop
  }
  if (provider.contextWindowTokens !== undefined) {
    const n = provider.contextWindowTokens
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < CONTEXT_WINDOW_TOKENS_MIN || n > CONTEXT_WINDOW_TOKENS_MAX) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/contextWindowTokens: must be an integer between ${CONTEXT_WINDOW_TOKENS_MIN} and ${CONTEXT_WINDOW_TOKENS_MAX}`)
    extras.contextWindowTokens = n
  }
  if (provider.maxOutputTokens !== undefined) {
    const n = provider.maxOutputTokens
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < MAX_OUTPUT_TOKENS_MIN || n > MAX_OUTPUT_TOKENS_MAX) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/maxOutputTokens: must be an integer between ${MAX_OUTPUT_TOKENS_MIN} and ${MAX_OUTPUT_TOKENS_MAX}`)
    extras.maxOutputTokens = n
  }
  return extras
}

/**
 * The connections as they are saved. An environment variable is only ever
 * named (`apiKeyEnv`): a URL with credentials, a query or a fragment is refused,
 * so no secret can be written to the file.
 */
export function validateRuntimeProviders(input: unknown): RuntimeProvider[] {
  if (!Array.isArray(input) || !input.length) throw new AgentRuntimeConfigError('At least one provider connection is required')
  const providers = input.map((raw, index): RuntimeProvider => {
    const at = `/providers/${index}`
    if (!isObject(raw)) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}: must be an object`)
    if (typeof raw.id !== 'string' || !ID.test(raw.id)) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/id: must be 1–128 letters, digits, dots, dashes or underscores`)
    if (raw.kind === 'cli') {
      const extra = unknownKey(raw, CLI_KEYS)
      if (extra) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}: unknown field "${extra}"`)
      if (!CLI_PROVIDERS.includes(raw.cli as RuntimeCli)) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/cli: must be one of ${CLI_PROVIDERS.join(', ')}`)
      return { id: raw.id, kind: 'cli', cli: raw.cli as RuntimeCli }
    }
    if (raw.kind !== 'openai-compatible') throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/kind: must be "cli" or "openai-compatible"`)
    const extra = unknownKey(raw, LOCAL_KEYS)
    if (extra) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}: unknown field "${extra}"`)
    // The value is never echoed: a refused URL may carry a credential.
    if (typeof raw.baseUrl !== 'string' || !BASE_URL.test(raw.baseUrl) || raw.baseUrl.includes('\0')) throw new AgentRuntimeConfigError('Provider URLs must use HTTP(S) without credentials, query parameters or fragments')
    let url: URL
    try { url = new URL(raw.baseUrl) } catch { throw new AgentRuntimeConfigError('Provider base URL must be an absolute HTTP(S) URL') }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new AgentRuntimeConfigError('Provider URLs must use HTTP(S) without credentials, query parameters or fragments')
    if (raw.apiKeyEnv !== undefined && (typeof raw.apiKeyEnv !== 'string' || !ENV_NAME.test(raw.apiKeyEnv))) throw new AgentRuntimeConfigError(`Invalid provider connection at ${at}/apiKeyEnv: must be the name of an environment variable`)
    // A connection id may never shadow a registered CLI adapter (claude/codex/
    // gemini/kimi): local adapters register under the connection id.
    if (hasAdapter(raw.id) && adapterKind(raw.id) !== 'local') throw new AgentRuntimeConfigError(`Provider id '${raw.id}' is reserved for the ${raw.id} CLI adapter`)
    return { id: raw.id, kind: 'openai-compatible', baseUrl: raw.baseUrl, ...(raw.apiKeyEnv !== undefined ? { apiKeyEnv: raw.apiKeyEnv as string } : {}), ...validateConnectionExtras(raw, at) }
  })
  if (new Set(providers.map(({ id }) => id)).size !== providers.length) throw new AgentRuntimeConfigError('Provider IDs must be unique')
  return providers
}

export function runtimeProvidersPath(): string { return path.join(resolveSpecrailsHome(), '.specrails', 'runtime-providers.json') }

/** The saved connections; the four CLI providers until a person saves a list of their own. */
export function loadRuntimeProviders(): RuntimeProvider[] {
  try { return validateRuntimeProviders(JSON.parse(fs.readFileSync(runtimeProvidersPath(), 'utf8'))) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return CLI_PROVIDERS.map((cli) => ({ id: cli, kind: 'cli', cli }))
    throw error
  }
}

export function saveRuntimeProviders(input: unknown): RuntimeProvider[] {
  const providers = validateRuntimeProviders(input)
  atomicJson(runtimeProvidersPath(), providers)
  return providers
}

// ─── The checks of a project ────────────────────────────────────────────────

interface RuntimeCheckPolicy {
  reuse?: 'never' | 'snapshot-local'
  inputs?: string[]
  deterministic?: boolean
  readOnly?: boolean
  toolchainInputs?: string[]
  independentGroup?: string
  resources?: string[]
}
/** One command Specrails runs on the host, in a repository of the project. `verification` and `setup` share the shape. */
interface RuntimeHostCommand { key?: string; label?: string; policy?: RuntimeCheckPolicy; repositoryId: string; command: string; args: string[]; cwd?: string; env?: Record<string, string>; timeoutMs?: number }
/** What Specrails runs to verify a Spec of this project, and what it runs before that. */
export interface ProjectChecks {
  verification: RuntimeHostCommand[]
  /** Idempotent commands run in the checkout before every verification; absent until a person saves one. */
  setup?: RuntimeHostCommand[]
}
interface RuntimeConfigProject { path: string; slug?: string }

const COMMAND_KEYS = ['key', 'label', 'policy', 'repositoryId', 'command', 'args', 'cwd', 'env', 'timeoutMs'] as const
const POLICY_KEYS = ['reuse', 'inputs', 'toolchainInputs', 'resources', 'deterministic', 'readOnly', 'independentGroup'] as const

function validateInputList(value: unknown, at: string): string[] {
  if (!Array.isArray(value) || value.length > 256 || !value.every((item) => typeof item === 'string' && item.length >= 1 && item.length <= 4096)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: must be a list of at most 256 paths`)
  if ((value as string[]).some((item) => !item.trim() || item.includes('\0'))) throw new AgentRuntimeConfigError('Invalid verification label or policy input')
  return [...value as string[]]
}

function validatePolicy(value: unknown, at: string): RuntimeCheckPolicy {
  if (!isObject(value)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: must be an object`)
  const extra = unknownKey(value, POLICY_KEYS)
  if (extra) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: unknown field "${extra}"`)
  const policy: RuntimeCheckPolicy = {}
  if (value.reuse !== undefined) {
    if (value.reuse !== 'never' && value.reuse !== 'snapshot-local') throw new AgentRuntimeConfigError(`Invalid checks at ${at}/reuse: must be "never" or "snapshot-local"`)
    policy.reuse = value.reuse
  }
  for (const key of ['inputs', 'toolchainInputs', 'resources'] as const) if (value[key] !== undefined) policy[key] = validateInputList(value[key], `${at}/${key}`)
  for (const key of ['deterministic', 'readOnly'] as const) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'boolean') throw new AgentRuntimeConfigError(`Invalid checks at ${at}/${key}: must be a boolean`)
    policy[key] = value[key] as boolean
  }
  if (value.independentGroup !== undefined) {
    if (typeof value.independentGroup !== 'string' || !ID.test(value.independentGroup)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}/independentGroup: must be an identifier`)
    policy.independentGroup = value.independentGroup
  }
  return policy
}

function validateCommand(raw: unknown, at: string): RuntimeHostCommand {
  if (!isObject(raw)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: must be an object`)
  const extra = unknownKey(raw, COMMAND_KEYS)
  if (extra) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: unknown field "${extra}"`)
  if (typeof raw.repositoryId !== 'string' || !ID.test(raw.repositoryId)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}/repositoryId: must name a repository of the project`)
  if (typeof raw.command !== 'string' || !Array.isArray(raw.args) || !raw.args.every((arg) => typeof arg === 'string') || (raw.cwd !== undefined && typeof raw.cwd !== 'string')) throw new AgentRuntimeConfigError(`Invalid checks at ${at}: needs a command and a list of arguments`)
  const args = raw.args as string[]
  if (![raw.command, ...args, ...(raw.cwd === undefined ? [] : [raw.cwd as string])].every((value) => !value.includes('\0')) || !raw.command.trim() || (raw.cwd !== undefined && !(raw.cwd as string).trim())) throw new AgentRuntimeConfigError('Verification command contains an empty or invalid value')
  const command: RuntimeHostCommand = { repositoryId: raw.repositoryId, command: raw.command, args: [...args] }
  if (raw.key !== undefined) {
    if (typeof raw.key !== 'string' || !ID.test(raw.key)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}/key: must be an identifier`)
    command.key = raw.key
  }
  if (raw.label !== undefined) {
    if (typeof raw.label !== 'string' || raw.label.length > 256 || !raw.label.trim() || raw.label.includes('\0')) throw new AgentRuntimeConfigError('Invalid verification label or policy input')
    command.label = raw.label
  }
  if (raw.policy !== undefined) command.policy = validatePolicy(raw.policy, `${at}/policy`)
  if (raw.cwd !== undefined) command.cwd = raw.cwd as string
  if (raw.env !== undefined) {
    if (!isObject(raw.env)) throw new AgentRuntimeConfigError(`Invalid checks at ${at}/env: must be an object of names and values`)
    const env: Record<string, string> = {}
    for (const [name, value] of Object.entries(raw.env)) {
      // Never echo a name or a value here: a refused entry may be a secret.
      if (/(?:token|secret|password|api_?key|credential)/i.test(name)) throw new AgentRuntimeConfigError('Verification credentials must be inherited from environment variables, never saved')
      if (!ENV_NAME.test(name) || typeof value !== 'string' || value.includes('\0')) throw new AgentRuntimeConfigError('Verification environment contains an invalid value')
      env[name] = value
    }
    command.env = env
  }
  if (raw.timeoutMs !== undefined) {
    if (typeof raw.timeoutMs !== 'number' || !Number.isSafeInteger(raw.timeoutMs) || raw.timeoutMs < 1) throw new AgentRuntimeConfigError('Verification timeout must be a safe integer')
    command.timeoutMs = raw.timeoutMs
  }
  return command
}

/** The checks as they are saved: validated, and never the caller's own objects. */
export function validateProjectChecks(input: unknown): ProjectChecks {
  if (!isObject(input)) throw new AgentRuntimeConfigError('Invalid checks: must be an object')
  const list = (value: unknown, name: 'verification' | 'setup'): RuntimeHostCommand[] => {
    if (!Array.isArray(value)) throw new AgentRuntimeConfigError(`Invalid checks at /${name}: must be a list of commands`)
    return value.map((command, index) => validateCommand(command, `/${name}/${index}`))
  }
  const checks: ProjectChecks = { verification: list(input.verification ?? [], 'verification') }
  if (input.setup !== undefined) checks.setup = list(input.setup, 'setup')
  // Keys are unique across the two lists: Core reports each command by its key.
  const keys = [...checks.verification, ...(checks.setup ?? [])].flatMap((command) => command.key ? [command.key] : [])
  if (new Set(keys).size !== keys.length) throw new AgentRuntimeConfigError('Verification check keys must be unique')
  return checks
}

export function agentRuntimeConfigPath(project: RuntimeConfigProject): string {
  return path.join(resolveProjectExecution(project).specrailsDir, 'agent-runtime.json')
}

/** The file as it is on disk, or undefined when there is none. Malformed files fail closed, without echoing their content. */
function readSavedFile(file: string): Record<string, unknown> | undefined {
  let text: string
  try { text = fs.readFileSync(file, 'utf8') }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new AgentRuntimeConfigError('Saved runtime configuration is not valid JSON') }
  if (!isObject(parsed)) throw new AgentRuntimeConfigError('Saved runtime configuration must be an object')
  return parsed
}

/**
 * A project file from before connections were shared carried its own
 * `providers`. They move to the shared list once: one that differs from a shared
 * connection of the same id gets an id of its own, so two projects with
 * different endpoints never silently share one. The key then leaves the file,
 * and nothing else in it changes.
 */
function adoptEmbeddedConnections(file: string, saved: Record<string, unknown>): void {
  if (!Array.isArray(saved.providers)) return
  const embedded = validateRuntimeProviders(saved.providers)
  const shared = loadRuntimeProviders()
  let changed = false
  for (const connection of embedded) {
    const existing = shared.find((item) => item.id === connection.id)
    if (!existing) { shared.push(connection); changed = true; continue }
    if (isDeepStrictEqual(existing, connection)) continue
    const id = `${connection.id.slice(0, 117)}-${createHash('sha256').update(JSON.stringify(connection)).digest('hex').slice(0, 10)}`
    if (!shared.some((item) => item.id === id)) { shared.push({ ...connection, id }); changed = true }
  }
  if (changed) saveRuntimeProviders(shared)
  const { providers: _moved, ...rest } = saved
  atomicJson(file, rest)
}

/** The project's checks, for the person who edits them. A project with no file has none; a malformed file is an error, never an empty list. */
export function loadProjectChecks(project: RuntimeConfigProject): ProjectChecks {
  const file = agentRuntimeConfigPath(project)
  const saved = readSavedFile(file)
  if (!saved) return { verification: [] }
  // Best effort: connections that cannot be moved now stay in the file for the next read.
  try { adoptEmbeddedConnections(file, saved) } catch { /* the checks are read all the same */ }
  return validateProjectChecks({ verification: saved.verification ?? [], ...(saved.setup !== undefined ? { setup: saved.setup } : {}) })
}

/**
 * What a verification of this project runs: every saved command that is well
 * formed. One malformed entry never takes the others with it, and a project
 * with no readable file has none (Core then falls back to each repository's
 * standard check). Never throws and never writes.
 */
export function runnableProjectChecks(project: RuntimeConfigProject): Required<ProjectChecks> {
  const list = (value: unknown, name: string): RuntimeHostCommand[] => Array.isArray(value)
    ? value.flatMap((command, index) => { try { return [validateCommand(command, `/${name}/${index}`)] } catch { return [] } })
    : []
  try {
    const saved = readSavedFile(agentRuntimeConfigPath(project))
    return { verification: list(saved?.verification, 'verification'), setup: list(saved?.setup, 'setup') }
  } catch { return { verification: [], setup: [] } }
}

/**
 * Saves the project's checks: `verification` and `setup` are replaced, every
 * other key of an existing file stays as it was. The replacement is atomic on
 * macOS and Windows, with no partial file on errors.
 */
export function saveProjectChecks(project: RuntimeConfigProject, input: unknown): ProjectChecks {
  const checks = validateProjectChecks(input)
  const file = agentRuntimeConfigPath(project)
  let saved: Record<string, unknown> | undefined
  // A file nobody can read holds nothing to keep: the save replaces it.
  try { saved = readSavedFile(file) } catch (error) { if (!(error instanceof AgentRuntimeConfigError)) throw error }
  const { verification: _verification, setup: _setup, ...rest } = saved ?? {}
  atomicJson(file, { schemaVersion: 1, ...rest, verification: checks.verification, ...(checks.setup !== undefined ? { setup: checks.setup } : {}) })
  return checks
}
