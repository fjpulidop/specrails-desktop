import { describe, it, expect } from 'vitest'
import { preferredProvider, providerLabel, providerSupportsPureOutput, providerSupportsToolPolicy, defaultReasoningEffortForProvider, reasoningEffortsForProvider } from '../provider-capabilities'

describe('providerLabel', () => {
  it('returns "Claude" for provider "claude"', () => {
    expect(providerLabel('claude')).toBe('Claude')
  })

  it('returns "Codex" for provider "codex"', () => {
    expect(providerLabel('codex')).toBe('Codex')
  })

  it('returns "Gemini" for provider "gemini"', () => {
    expect(providerLabel('gemini')).toBe('Gemini')
  })

  it('returns "Kimi" for provider "kimi"', () => {
    expect(providerLabel('kimi')).toBe('Kimi')
  })

  it('returns the raw string for an unknown provider', () => {
    expect(providerLabel('openai')).toBe('openai')
    expect(providerLabel('')).toBe('')
  })

  it('returns "Claude" for null (backward-compat default)', () => {
    expect(providerLabel(null)).toBe('Claude')
  })

  it('returns "Claude" for undefined (backward-compat default)', () => {
    expect(providerLabel(undefined)).toBe('Claude')
  })
})

describe('reasoning efforts', () => {
  it('exposes only the exact Kimi tiers and a provider-safe default', () => {
    expect(reasoningEffortsForProvider('kimi', 'k3')).toEqual(['low', 'high', 'max'])
    expect(defaultReasoningEffortForProvider('kimi', 'k3')).toBe('high')
    expect(reasoningEffortsForProvider('kimi', 'k3')).not.toContain('medium')
    expect(reasoningEffortsForProvider('kimi', 'kimi-for-coding')).toEqual([])
    expect(defaultReasoningEffortForProvider('kimi', 'custom-alias')).toBeUndefined()
  })

  it('offers only the model-supported Codex tiers, including Astra ultra', () => {
    expect(reasoningEffortsForProvider('codex', 'gpt-6-astra')).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
    expect(reasoningEffortsForProvider('codex', 'gpt-5.6-luna')).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(reasoningEffortsForProvider('codex', 'gpt-5.5')).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(reasoningEffortsForProvider('codex', 'gpt-5.4-mini')).not.toContain('minimal')
    expect(defaultReasoningEffortForProvider('codex', 'gpt-6-astra')).toBe('medium')
  })

  it('does not invent effort tiers for an unknown provider', () => {
    expect(reasoningEffortsForProvider('mystery')).toEqual([])
    expect(defaultReasoningEffortForProvider('mystery')).toBeUndefined()
  })
})

describe('restricted tool-policy capabilities', () => {
  it('fails closed for Kimi pure-output and read-only surfaces', () => {
    expect(providerSupportsPureOutput('kimi')).toBe(false)
    expect(providerSupportsToolPolicy('kimi', 'read-only')).toBe(false)
  })

  it('keeps verified pure-output providers available', () => {
    expect(providerSupportsPureOutput('claude')).toBe(true)
    expect(providerSupportsPureOutput('codex')).toBe(true)
    expect(providerSupportsPureOutput('gemini')).toBe(true)
    expect(providerSupportsToolPolicy('claude', 'read-only')).toBe(true)
  })
})

describe('preferredProvider', () => {
  it('follows the CLI preference order, then the first usable id', () => {
    expect(preferredProvider(['kimi', 'codex'])).toBe('codex')
    expect(preferredProvider(['gemini', 'claude'])).toBe('claude')
    expect(preferredProvider(['lmstudio'])).toBe('lmstudio')
    expect(preferredProvider(['lmstudio', 'gemini'])).toBe('gemini')
  })
  it('is claude while nothing is known yet', () => {
    expect(preferredProvider([])).toBe('claude')
  })
})

it('offers all Codex GPT-6.1 Sol efforts and uses medium as the initial selection', () => {
  expect(reasoningEffortsForProvider('codex', 'gpt-6.1-sol')).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
  expect(defaultReasoningEffortForProvider('codex', 'gpt-6.1-sol')).toBe('medium')
})

it('maps GPT-6.1 Terra / GPT-6 Sol to base efforts and GPT-6 Luna up to max (never ultra)', () => {
  expect(reasoningEffortsForProvider('codex', 'gpt-6.1-terra')).toEqual(['low', 'medium', 'high', 'xhigh'])
  expect(reasoningEffortsForProvider('codex', 'gpt-6-sol')).toEqual(['low', 'medium', 'high', 'xhigh'])
  expect(reasoningEffortsForProvider('codex', 'gpt-6-luna')).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
})
