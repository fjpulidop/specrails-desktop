/** What the agents of this world can run, with the app's own catalog of models: every computer of the demo has the same ones connected. */
import { PROVIDER_MODELS } from '../../features/providers/lib/provider-models'
import { reasoningEffortsForProvider } from '../../features/providers/lib/provider-capabilities'
import { AGENTS } from './computer-world'

/** The first model of a provider is its default. */
export const demoModels = (provider: string) => {
  const models = (PROVIDER_MODELS[provider] ?? []).map((model, index) => ({ ...model, ...(index === 0 ? { default: true } : {}) }))
  return { provider, model: models[0]?.value ?? null, models, customModelAliases: true, supportsImageInput: true, efforts: ['low', 'medium', 'high', 'xhigh'] }
}

/** What each connected agent offers (GET /api/provider-models). */
export const demoCatalog = () => ({
  providers: AGENTS.map(({ id, displayName }) => {
    const { models, model } = demoModels(id)
    return { id, displayName, models, defaultModel: model ?? '', supportsEffort: true, customModelAliases: true, effortsByModel: Object.fromEntries(models.map(({ value }) => [value, reasoningEffortsForProvider(id, value)])) }
  }),
})
