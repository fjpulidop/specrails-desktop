import type { ProviderId } from '../../../providers/types'
import { getAdapter, hasAdapter } from '../../../providers'

// Open provider id (see desktop-db `CliProvider`). The per-provider model
// catalog below is a data-driven lookup, not a closed union — a new provider
// adds one entry to `PROVIDER_MODELS` + `PROVIDER_DEFAULT_MODEL`, no branching.
type SpecProvider = ProviderId

interface SpecModelOption {
  value: string
  label: string
  /** An older version of its family: still selectable, listed apart. */
  archived?: boolean
}

export const CLAUDE_MODELS: SpecModelOption[] = [
  { value: 'sonnet', label: 'Claude Sonnet 5.6' },
  { value: 'fable', label: 'Claude Fable 5.2' },
  { value: 'opus', label: 'Claude Opus 5.6' },
  { value: 'haiku', label: 'Claude Haiku 5.5' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', archived: true },
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', archived: true },
]

export const CODEX_MODELS: SpecModelOption[] = [
  { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
  { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', archived: true },
  { value: 'gpt-6-sol', label: 'GPT-6 Sol', archived: true },
  { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', archived: true },
  { value: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', archived: true },
  { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', archived: true },
  { value: 'gpt-6-astra', label: 'GPT-6 Astra', archived: true },
  { value: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', archived: true },
]

// Mirrors GEMINI_MODELS in server/providers/gemini-adapter.ts.
export const GEMINI_MODELS: SpecModelOption[] = [
  { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
  { value: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
  { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
]

// Mirrors KIMI_MODELS in server/providers/kimi-adapter.ts.
export const KIMI_MODELS: SpecModelOption[] = [
  { value: 'k3', label: 'Kimi K3' },
  { value: 'kimi-for-coding', label: 'Kimi for Coding' },
  { value: 'kimi-for-coding-highspeed', label: 'Kimi for Coding Highspeed' },
]

/** Per-provider model catalog. Unknown providers intentionally return none. */
const PROVIDER_MODELS: Record<string, SpecModelOption[]> = {
  claude: CLAUDE_MODELS,
  codex: CODEX_MODELS,
  gemini: GEMINI_MODELS,
  kimi: KIMI_MODELS,
}

export const PROVIDER_DEFAULT_MODEL: Record<string, string> = {
  claude: 'sonnet',
  codex: 'gpt-6.2-sol',
  gemini: 'gemini-3.5-flash',
  kimi: 'k3',
}

export function getModelsForProvider(provider: SpecProvider): SpecModelOption[] {
  const fixed = PROVIDER_MODELS[provider]
  if (fixed) return fixed
  // Dynamically registered adapters (local OpenAI-compatible engines) own a
  // live catalog — the discovered `GET /v1/models` ids, or the stored default.
  if (hasAdapter(provider)) return getAdapter(provider).modelCatalog().map(({ value, label }) => ({ value, label }))
  return []
}
