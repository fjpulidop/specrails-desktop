/** Version 1 wire contract shared with Core's agent-runtime.schema.json. */
export const RUNTIME_CLI_PROVIDERS = ['claude', 'codex', 'gemini', 'kimi'] as const
export type RuntimeCli = typeof RUNTIME_CLI_PROVIDERS[number]
/** Optional USD per 1M tokens; when present the app flags the derived cost as estimated. */
interface RuntimeProviderRates { inputPer1M: number; outputPer1M: number }
export interface RuntimeCliProvider { id: string; kind: 'cli'; cli: RuntimeCli }
/**
 * An OpenAI-compatible (local) connection. `label`, `defaultModel`, `rates` and
 * `supportsReasoningEffort` are additive — files without them load unchanged.
 */
export interface RuntimeLocalProvider {
  id: string
  kind: 'openai-compatible'
  baseUrl: string
  apiKeyEnv?: string
  label?: string
  defaultModel?: string
  rates?: RuntimeProviderRates
  supportsReasoningEffort?: boolean
  /** Core small-model runtime: 'compact' (default, host-driven micro-steps) or 'free' (single agentic loop). */
  agentLoop?: 'compact' | 'free'
  /** Server context window used for compaction budgets (tokens). */
  contextWindowTokens?: number
  /** Output budget (max_tokens) of one tool turn; the cut-off retry gets twice this, bounded by the window. Default 8192. */
  maxOutputTokens?: number
}
export type RuntimeProvider = RuntimeCliProvider | RuntimeLocalProvider

/** Live detection status of one connection (`GET /api/runtime-providers` → `status[id]`). */
export interface RuntimeProviderStatus {
  reachable?: boolean
  installed?: boolean
  executable?: boolean
  version?: string
  authState: 'authenticated' | 'unauthenticated' | 'unknown'
  models?: string[]
  latencyMs?: number
  error?: string
  apiKeyEnvMissing?: boolean
}
interface RuntimeProvidersResponse { providers: RuntimeProvider[]; status: Record<string, RuntimeProviderStatus> }
/** `POST /api/runtime-providers/test` reply — a probe of the DRAFT values, nothing saved. */
export interface RuntimeProviderTestResult {
  reachable: boolean
  authState: RuntimeProviderStatus['authState']
  models: string[]
  latencyMs: number
  error?: string
  apiKeyEnvMissing?: boolean
}

/** Display name for a connection: the user's label when set, else the stable id. */
export function runtimeProviderDisplayName(provider: RuntimeProvider): string {
  return provider.kind === 'openai-compatible' && provider.label?.trim() ? provider.label.trim() : provider.id
}

/** Older servers omit `status`; a malformed body must never be treated as a connection list. */
export function isRuntimeProvidersResponse(value: unknown): value is RuntimeProvidersResponse {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<RuntimeProvidersResponse>
  return Array.isArray(data.providers) && data.providers.every((provider) => provider && typeof provider.id === 'string' && ['cli', 'openai-compatible'].includes(provider.kind))
    && (data.status === undefined || (typeof data.status === 'object' && data.status !== null))
}
interface RuntimeCheckPolicy {
  reuse?: 'never' | 'snapshot-local'
  inputs?: string[]
  deterministic?: boolean
  readOnly?: boolean
  toolchainInputs?: string[]
  independentGroup?: string
  resources?: string[]
}
export interface RuntimeVerificationCommand { key?: string; label?: string; policy?: RuntimeCheckPolicy; repositoryId: string; command: string; args: string[]; cwd?: string; env?: Record<string, string>; timeoutMs?: number }
/** A project's checks (`/:projectId/agent-runtime/config`): what verifies a Spec, and what runs before that. */
export interface ProjectChecks {
  verification: RuntimeVerificationCommand[]
  /** Idempotent commands run in the checkout before every verification (the API always answers a list). */
  setup: RuntimeVerificationCommand[]
}
export interface AgentRuntimeSettingsResponse {
  configured: boolean
  config: ProjectChecks
  /** Whether the paired Core that runs the checks was found. */
  runtimeAvailable: boolean
  /** `config` came from another computer or a phone and nobody accepted it on this one: until then `inUse` is what runs. `commands`: the ones to accept, as they are shown. */
  waiting?: { id: string; from: { computer: string } | { phone: true }; inUse: ProjectChecks; commands: Array<{ list: 'verification' | 'setup'; line: string }> }
}
export interface VerificationSuggestion { repositoryId: string; command: string; args: string[]; reason: string }
interface VerificationSuggestionsResponse { repositories: Array<{ id: string; name: string }>; suggestions: VerificationSuggestion[] }

/** Older servers or malformed responses must never poison the project cache. */
export function isAgentRuntimeSettingsResponse(value: unknown): value is AgentRuntimeSettingsResponse {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<AgentRuntimeSettingsResponse>
  const config = data.config
  return typeof data.configured === 'boolean' && typeof data.runtimeAvailable === 'boolean' &&
    !!config && Array.isArray(config.verification) && Array.isArray(config.setup)
}

export function isVerificationSuggestionsResponse(value: unknown): value is VerificationSuggestionsResponse {
  if (!value || typeof value !== 'object') return false
  const data = value as Partial<VerificationSuggestionsResponse>
  return Array.isArray(data.repositories) && Array.isArray(data.suggestions) &&
    data.suggestions.every((item) => item && typeof item.repositoryId === 'string' && typeof item.command === 'string' && Array.isArray(item.args))
}

/** Stable IDs let role assignments survive edits to an endpoint. */
export function nextRuntimeProviderId(providers: RuntimeProvider[], prefix: string): string {
  let candidate = prefix
  let suffix = 2
  while (providers.some(({ id }) => id === candidate)) candidate = `${prefix}-${suffix++}`
  return candidate
}

/** One editable line per command: `npm run test`. Quotes group arguments with spaces. */
export function formatVerificationCommand(command: Pick<RuntimeVerificationCommand, 'command' | 'args'>): string {
  return [command.command, ...command.args].map((word) => /[\s"]/.test(word) ? JSON.stringify(word) : word).join(' ')
}

/** Inverse of formatVerificationCommand; null when the line is empty or has an unterminated quote. */
export function parseVerificationCommand(line: string): { command: string; args: string[] } | null {
  const words: string[] = []
  let current = '', quoted = false, hasWord = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quoted) {
      if (char === '\\' && i + 1 < line.length) { current += line[++i]; continue }
      if (char === '"') { quoted = false; continue }
      current += char
      continue
    }
    if (char === '"') { quoted = true; hasWord = true; continue }
    if (/\s/.test(char)) { if (hasWord) { words.push(current); current = ''; hasWord = false }; continue }
    current += char; hasWord = true
  }
  if (quoted) return null
  if (hasWord) words.push(current)
  if (!words.length || !words[0]) return null
  return { command: words[0], args: words.slice(1) }
}
