import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { register, _clearForTests } from './providers/registry'
import { claudeAdapter } from './providers/claude-adapter'
import { codexAdapter } from './providers/codex-adapter'
import { syncLocalAdapters } from './providers/local-adapter-registry'
import { setDetectedProvidersSupplier, derivePrimaryProvider } from './provider-selection'

const local = { id: 'local', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:8080/v1' }

describe('provider-selection with local engines', () => {
  beforeEach(() => { _clearForTests(); register(claudeAdapter); register(codexAdapter); syncLocalAdapters([local]) })
  afterEach(() => { setDetectedProvidersSupplier(null); _clearForTests() })

  it('primary derivation never picks a local id while a CLI is detected', () => {
    setDetectedProvidersSupplier(() => ['local', 'codex'])
    expect(derivePrimaryProvider({ provider: 'local' })).toBe('codex')
    expect(derivePrimaryProvider({})).toBe('codex')
    setDetectedProvidersSupplier(() => ['claude', 'local'])
    expect(derivePrimaryProvider({ provider: 'local' })).toBe('claude')
  })

  it('a local-only machine may pick the local id', () => {
    setDetectedProvidersSupplier(() => ['local'])
    expect(derivePrimaryProvider({ provider: 'local' })).toBe('local')
    expect(derivePrimaryProvider({ provider: 'claude' })).toBe('local')
    expect(derivePrimaryProvider({})).toBe('local')
  })

  it('legacy row fallback (no supplier) keeps the stored primary', () => {
    expect(derivePrimaryProvider({ provider: 'kimi', providers: ['kimi'] })).toBe('kimi')
  })
})
