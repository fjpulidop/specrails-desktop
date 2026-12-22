/**
 * The models each provider offers, for every picker of the app. Mirrors the
 * server's `spec-models.ts` catalogs and adapter defaults exactly: the server
 * validates the chosen model against its own catalog, so drift here is refused
 * with a 400 instead of running something else. Keep the two in sync. The first
 * entry of each list is that provider's default model.
 */
interface ProviderModel {
  value: string
  label: string
  /** An older version of its family: still selectable, listed under "Archived". */
  archived?: boolean
}

export const PROVIDER_MODELS: Record<string, ProviderModel[]> = {
  claude: [
    { value: 'sonnet', label: 'Claude Sonnet 5.6' },
    { value: 'fable', label: 'Claude Fable 5.2' },
    { value: 'opus', label: 'Claude Opus 5.6' },
    { value: 'haiku', label: 'Claude Haiku 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', archived: true },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', archived: true },
  ],
  codex: [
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
  ],
  gemini: [
    { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
    { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
    { value: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
    { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
  ],
  kimi: [
    { value: 'k3', label: 'Kimi K3' },
    { value: 'kimi-for-coding', label: 'Kimi for Coding' },
    { value: 'kimi-for-coding-highspeed', label: 'Kimi for Coding Highspeed' },
  ],
}

/**
 * Dynamic catalogs for providers with no static list — local AI engines whose
 * models are DISCOVERED by the server (`GET /v1/models`). Fed by
 * `useProviderDetection` (`providers[id].models`) and by the connections card
 * after a successful test; a machine property, not per-project state.
 */
const dynamicCatalogs = new Map<string, ProviderModel[]>()

export function registerDynamicModelCatalog(provider: string, models: readonly string[]): void {
  if (!provider) return
  const unique = Array.from(new Set(models.filter((value) => typeof value === 'string' && value.trim())))
  if (unique.length === 0) { dynamicCatalogs.delete(provider); return }
  dynamicCatalogs.set(provider, unique.map((value) => ({ value, label: value })))
}

/** Test seam. */
export function resetDynamicModelCatalogs(): void {
  dynamicCatalogs.clear()
}

/** The selectable models for a provider: the static catalog, else the dynamic
 *  (discovered) one, else empty — never throws for an unknown id. */
export function modelsForProvider(provider: string | undefined | null): ProviderModel[] {
  if (!provider) return []
  return PROVIDER_MODELS[provider] ?? dynamicCatalogs.get(provider) ?? []
}

/** The provider's default model (its catalog's first entry). */
export function defaultModelForProvider(provider: string | undefined | null): string {
  return modelsForProvider(provider)[0]?.value ?? ''
}

/** A catalog as the pickers show it: the current versions, then the archived ones. */
export function modelSections<T extends { archived?: boolean }>(models: readonly T[]): { id: 'main' | 'archived'; models: T[] }[] {
  const sections = [
    { id: 'main' as const, models: models.filter((model) => !model.archived) },
    { id: 'archived' as const, models: models.filter((model) => model.archived) },
  ]
  return sections.filter((section) => section.models.length > 0)
}
