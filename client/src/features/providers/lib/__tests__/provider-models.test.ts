import { describe, it, expect } from 'vitest'
import { PROVIDER_MODELS, modelSections, modelsForProvider, defaultModelForProvider } from '../provider-models'

describe('loop-run-models', () => {
  it('exposes an exact catalog for each provider', () => {
    expect(PROVIDER_MODELS.claude.map((m) => m.value)).toEqual(['sonnet', 'fable', 'opus', 'haiku', 'claude-sonnet-5-5', 'claude-opus-5-5'])
    expect(PROVIDER_MODELS.codex.map((m) => m.value)).toEqual(
      ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.3-astra', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-5.6-luna'],
    )
    expect(PROVIDER_MODELS.gemini.map((m) => m.value)).toEqual([
      'gemini-3.5-flash', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite',
    ])
  })

  it('splits a catalog into current and archived models, without empty sections', () => {
    const split = (provider: string) => modelSections(modelsForProvider(provider)).map((s) => [s.id, s.models.length])
    expect(split('claude')).toEqual([['main', 4], ['archived', 2]])
    expect(split('codex')).toEqual([['main', 4], ['archived', 7]])
    expect(split('kimi')).toEqual([['main', 3]])
    expect(modelSections([])).toEqual([])
  })

  it('default model is each provider catalog first entry', () => {
    expect(defaultModelForProvider('claude')).toBe('sonnet')
    expect(defaultModelForProvider('codex')).toBe('gpt-6.2-sol')
    expect(defaultModelForProvider('gemini')).toBe('gemini-3.5-flash')
  })

  it('returns an empty list / default for an unknown or missing provider', () => {
    expect(modelsForProvider('nope')).toEqual([])
    expect(modelsForProvider(undefined)).toEqual([])
    expect(defaultModelForProvider(null)).toBe('')
  })
})
