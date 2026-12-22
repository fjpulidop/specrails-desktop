import { describe, it, expect } from 'vitest'
import { getAdapter } from '../../../providers'
import {
  CLAUDE_MODELS,
  CODEX_MODELS,
  GEMINI_MODELS,
  KIMI_MODELS,
  getModelsForProvider,
} from './spec-models'

describe('spec-models', () => {
  it('keeps the Codex default first in its catalog', () => {
    expect(getModelsForProvider('codex')[0]).toEqual({ value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' })
  })

  it('getModelsForProvider returns the matching list', () => {
    expect(getModelsForProvider('claude')).toBe(CLAUDE_MODELS)
    expect(getModelsForProvider('codex')).toBe(CODEX_MODELS)
    expect(getModelsForProvider('gemini')).toBe(GEMINI_MODELS)
    expect(getModelsForProvider('kimi')).toBe(KIMI_MODELS)
  })

  it.each(['claude', 'codex', 'gemini', 'kimi'])('mirrors the %s adapter, archived entries included', (provider) => {
    const pick = (m: { value: string; label: string; archived?: boolean }) => ({ value: m.value, label: m.label, archived: m.archived === true })
    expect(getModelsForProvider(provider).map(pick)).toEqual(getAdapter(provider).modelCatalog().map(pick))
  })

  it('does not silently substitute Claude for an unknown provider', () => {
    expect(getModelsForProvider('mystery')).toEqual([])
  })
})
