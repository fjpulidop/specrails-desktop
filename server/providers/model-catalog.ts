/**
 * What each registered provider offers: its models, the built-in default model
 * and the reasoning efforts each model accepts. Served by `GET /provider-models`
 * and read by the MCP (`specrails_providers(list|models)`). Detection state is
 * not part of it: an undetected provider is still listed.
 */
import { listAdapters, reasoningEffortsForModel } from './index'

interface ProviderModelCatalogEntry {
  id: string
  displayName: string
  models: { value: string; label: string; default?: boolean; archived?: boolean }[]
  defaultModel: string
  supportsEffort: boolean
  customModelAliases: boolean
  effortsByModel: Record<string, string[]>
}

export function buildProviderModelCatalog(): ProviderModelCatalogEntry[] {
  return listAdapters().map((adapter) => {
    const models = adapter.modelCatalog().map((m) => ({ ...m }))
    const effortsByModel: Record<string, string[]> = {}
    for (const m of models) effortsByModel[m.value] = [...reasoningEffortsForModel(adapter, m.value)]
    return {
      id: adapter.id,
      displayName: adapter.displayName,
      models,
      defaultModel: adapter.defaultModel(),
      supportsEffort: adapter.capabilities.supportsReasoningEffort === true,
      customModelAliases: adapter.capabilities.customModelAliases === true,
      effortsByModel,
    }
  })
}
