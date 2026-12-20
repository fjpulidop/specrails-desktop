/**
 * Provider capability guards.
 *
 * Pure functions with no side effects — safe to call from any render context
 * or test without a React provider wrapper.
 */

// Open provider id. The set of valid ids is owned by the server's provider
// registry (surfaced via /available-providers and each project's `providers`),
// not this union — adding a provider needs no edit here. Capability/label
// helpers below already accept `string | null | undefined` and fall back safely.
export type ProviderId = string

/** The CLI adapters shipped with the app. Every other id is a LOCAL engine (an
 *  OpenAI-compatible connection registered as a dynamic adapter — see
 *  openspec/changes/local-ai-engines). Local engines share one capability
 *  block (mirrors server/providers/local-adapter.ts). */
const CLI_PROVIDER_IDS: readonly string[] = ['claude', 'codex', 'gemini', 'kimi']

/** Public choices only; retain private adapters for existing executions. */
export function isPublicProvider(id: string): boolean {
  return id !== 'gemini' && id !== 'kimi'
}

/**
 * The provider an app-level surface (a fresh mission, the Builder) should start
 * on given the machine's usable providers: the fixed CLI preference order
 * first, else the first usable id (a local-only machine lands on its local
 * engine). Mirrors server `defaultMachineProvider`; `claude` while nothing is
 * known yet (the pre-fetch default, byte-identical to before).
 */
export function preferredProvider(usable: readonly string[]): string {
  for (const id of CLI_PROVIDER_IDS) if (usable.includes(id)) return id
  return usable[0] ?? 'claude'
}

/** True for a provider id that is not a bundled CLI — i.e. a local engine. */
export function isLocalEngineId(provider: string | null | undefined): boolean {
  return typeof provider === 'string' && provider.length > 0 && !CLI_PROVIDER_IDS.includes(provider)
}

/**
 * Returns true when the given provider honours a per-invocation reasoning-effort
 * (low/medium/high) control — so the effort selector should be offered.
 *
 *  - claude: native `--effort <level>` flag (low/medium/high/xhigh/max).
 *  - codex: native via `-c model_reasoning_effort` (none/minimal/low/medium/high/xhigh).
 *  - gemini: NO per-invocation mechanism — gemini-cli only supports thinking levels
 *    via settings.json `thinkingConfig` + custom model aliases (no per-spawn flag),
 *    so the selector is hidden and the adapter ignores `reasoning_effort`.
 * (All verified empirically via each CLI's `--help`.)
 *
 * Mirrors each adapter's server-side `capabilities.supportsReasoningEffort`.
 * null/undefined → false (safe default: hide rather than offer a no-op control).
 */
type ProviderReasoningEffort =
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  | 'ultra'

const PROVIDER_REASONING_EFFORTS: Record<string, readonly ProviderReasoningEffort[]> = {
  claude: ['low', 'medium', 'high', 'xhigh'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  gemini: [],
  kimi: ['low', 'high', 'max'],
}

// Mirrors the model-specific Codex CLI capabilities in codex-adapter.ts.
const CODEX_BASE_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const
const CODEX_MODEL_EFFORTS: Record<string, readonly ProviderReasoningEffort[]> = {
  // Codex models/list advertises these six efforts for Sol 6.1 (2026-09-30).
  'gpt-6.2-sol': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-6.1-sol': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-6.1-terra': CODEX_BASE_EFFORTS,
  'gpt-6.3-astra': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-6.2-astra': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-6-astra': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-6-sol': CODEX_BASE_EFFORTS,
  // Most efficient tier: efforts up to `max`, no `ultra`.
  'gpt-6-luna': [...CODEX_BASE_EFFORTS, 'max'],
  'gpt-5.6-sol': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-5.6-terra': [...CODEX_BASE_EFFORTS, 'max', 'ultra'],
  'gpt-5.6-luna': [...CODEX_BASE_EFFORTS, 'max'],
  'gpt-5.5': CODEX_BASE_EFFORTS,
  'gpt-5.4-mini': CODEX_BASE_EFFORTS,
}

/** Exact effort tiers accepted by the provider adapter. */
export function reasoningEffortsForProvider(
  provider: string | null | undefined,
  model?: string | null,
): readonly ProviderReasoningEffort[] {
  // Kimi Code exposes KIMI_MODEL_THINKING_EFFORT only for K3. Fail closed when
  // the effective model is unknown so custom aliases never receive a no-op.
  if (provider === 'kimi' && model !== 'k3' && model !== 'kimi-code/k3') return []
  if (provider === 'codex' && model && CODEX_MODEL_EFFORTS[model]) return CODEX_MODEL_EFFORTS[model]
  return provider ? PROVIDER_REASONING_EFFORTS[provider] ?? [] : []
}

/**
 * Provider-safe initial effort. Prefer medium for providers that expose it,
 * then high (Kimi K3's native default), then the first available tier.
 */
export function defaultReasoningEffortForProvider(
  provider: string | null | undefined,
  model?: string | null,
): ProviderReasoningEffort | undefined {
  const efforts = reasoningEffortsForProvider(provider, model)
  if (efforts.includes('medium')) return 'medium'
  if (efforts.includes('high')) return 'high'
  return efforts[0]
}

type RestrictedToolPolicy = 'none' | 'read-only'

const PROVIDER_TOOL_POLICIES: Record<string, readonly RestrictedToolPolicy[]> = {
  claude: ['none', 'read-only'],
  codex: ['read-only'],
  gemini: ['read-only'],
  kimi: [],
}
const LOCAL_ENGINE_TOOL_POLICIES: readonly RestrictedToolPolicy[] = ['none', 'read-only']

/** Mirrors each adapter's verified native non-default tool boundaries; the
 *  local runner supports `--tools __none__` and the read-only set natively. */
export function providerSupportsToolPolicy(
  provider: string | null | undefined,
  policy: RestrictedToolPolicy,
): boolean {
  if (!provider) return false
  return (PROVIDER_TOOL_POLICIES[provider] ?? (isLocalEngineId(provider) ? LOCAL_ENGINE_TOOL_POLICIES : [])).includes(policy)
}

/** Pure-output actions require no-tools or a native read-only fallback. */
export function providerSupportsPureOutput(
  provider: string | null | undefined,
): boolean {
  return providerSupportsToolPolicy(provider, 'none')
    || providerSupportsToolPolicy(provider, 'read-only')
}

/** Human label for a provider id (UI menus / chips). */
export function providerLabel(provider: string | null | undefined): string {
  if (provider === 'codex') return 'Codex'
  if (provider === 'claude') return 'Claude'
  if (provider === 'gemini') return 'Gemini'
  if (provider === 'kimi') return 'Kimi'
  return provider ?? 'Claude'
}
