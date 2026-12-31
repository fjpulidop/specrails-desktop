import { getDetectionSnapshot, type DetectionSnapshot } from '../../../provider-detection'
import { listAdapters } from '../../../providers'
import { isLocalAdapter } from '../../../providers/local-adapter'
import { getModelsForProvider } from '../../specs/runtime/spec-models'
import type { PresetProviderCandidate } from '../domain'

/**
 * The machine's providers as the preset chooser sees them: usable/auth state from the app-level
 * detection snapshot, and the model each one starts with (a local engine, the first it has).
 */
function presetCandidates(snapshot: DetectionSnapshot): PresetProviderCandidate[] {
  return listAdapters().flatMap((adapter) => {
    const row = snapshot.providers[adapter.id]
    if (!row) return []
    const local = isLocalAdapter(adapter)
    const value = (local ? row.models?.[0] : undefined) ?? adapter.defaultModel()
    const label = getModelsForProvider(adapter.id).find((model) => model.value === value)?.label ?? value
    return [{ id: adapter.id, local, usable: row.usable === true, authState: row.authState, model: { value, label } }]
  })
}

export async function loadPresetCandidates(refresh = false): Promise<PresetProviderCandidate[]> {
  return presetCandidates(await getDetectionSnapshot(refresh ? { refresh: true } : undefined))
}
