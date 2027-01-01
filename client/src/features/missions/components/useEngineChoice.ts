import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { useAvailableProviders } from '../../providers/hooks/useAvailableProviders'
import { defaultReasoningEffortForProvider, isPublicProvider, reasoningEffortsForProvider } from '../../providers/lib/provider-capabilities'
import type { AgentRuntimeSelector } from './AgentRuntimeSelector'
import { useAgentProviderCatalog } from './useAgentProviderCatalog'

export interface EngineChosen { provider: string; model?: string; effort?: string }
/** Choosing who builds (assistant, model, effort): what `AgentRuntimeSelector` needs, starting from `engine`. The same in every dialog that launches. */
export function useEngineChoice(engine: EngineChosen | null, onChange: (engine: EngineChosen) => void): { value: EngineChosen; selector: ComponentProps<typeof AgentRuntimeSelector> } {
  const { t } = useTranslation('agent'), { availableIds, labels } = useAvailableProviders(), known = availableIds ?? []
  const provider = engine?.provider ?? known.find(isPublicProvider) ?? 'claude', catalog = useAgentProviderCatalog(provider), models = catalog.models ?? []
  const model = engine?.model ?? models.find((entry) => entry.default)?.value ?? models[0]?.value ?? '', modelEfforts = reasoningEffortsForProvider(provider, model) as readonly string[]
  const efforts = (catalog.efforts ?? []).filter((level) => modelEfforts.includes(level)), usual = defaultReasoningEffortForProvider(provider, model) ?? ''
  const effort = engine?.effort && (catalog.status !== 'ready' || !efforts.length || efforts.includes(engine.effort)) ? engine.effort : usual
  const providers = [provider, ...known].filter((id, index, all) => isPublicProvider(id) && all.indexOf(id) === index).map((value) => ({ value, label: t(`provider.${value}`, { defaultValue: labels?.[value] ?? value }) }))
  return {
    value: { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}) },
    selector: { provider, providers, models, model, efforts, effort, defaultEffort: usual, status: catalog.status, customModelAliases: catalog.customModelAliases, onProvider: (value) => onChange({ provider: value }), onModel: (value) => onChange({ provider, model: value }), onEffort: (value) => onChange({ provider, ...(model ? { model } : {}), ...(value ? { effort: value } : {}) }) },
  }
}
