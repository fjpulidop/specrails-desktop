import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetAgentCapabilitiesForTest,
  mintAgentCapability,
  revokeAgentCapability,
  verifyAgentCapability,
  onAgentCapabilityRevoked,
} from './agent-capability'

describe('agent MCP capabilities', () => {
  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-09T12:00:00Z'))
  })

  afterEach(() => {
    _resetAgentCapabilitiesForTest()
    vi.useRealTimers()
  })

  it('binds conversation, project and mode server-side', () => {
    const token = mintAgentCapability({
      conversationId: 'conv-42',
      projectId: 'project-a',
      mode: 'alone',
    })

    expect(token).toHaveLength(43)
    expect(verifyAgentCapability(token)).toMatchObject({
      conversationId: 'conv-42',
      projectId: 'project-a',
      mode: 'alone',
    })
    expect(verifyAgentCapability('x'.repeat(43))).toBeNull()
  })

  it('expires and revokes capabilities', () => {
    const expiring = mintAgentCapability({ conversationId: 'conv-exp', mode: 'live', ttlMs: 1_000 })
    vi.advanceTimersByTime(1_001)
    expect(verifyAgentCapability(expiring)).toBeNull()

    const revoked = mintAgentCapability({ conversationId: 'conv-revoked', mode: 'live' })
    revokeAgentCapability(revoked)
    expect(verifyAgentCapability(revoked)).toBeNull()
  })

  it('rejects unsafe conversation ids before minting', () => {
    expect(() => mintAgentCapability({ conversationId: '../escape', mode: 'live' })).toThrow(/unsafe/)
  })

  it('rejects an unknown turn mode and ambiguous duplicate headers', () => {
    expect(() => mintAgentCapability({ conversationId: 'bad-mode', mode: 'autonomous' as never })).toThrow('turn mode')
    expect(() => mintAgentCapability({ conversationId: 'bad-mode', tierLevel: 3 } as never)).toThrow('turn mode')
    const token = mintAgentCapability({ conversationId: 'valid', mode: 'live' })
    expect(verifyAgentCapability([token, 'other'])).toBeNull()
  })

  it('notifies session owners once on revoke or expiration and supports unsubscribing', () => {
    const token = mintAgentCapability({ conversationId: 'owner', mode: 'live', ttlMs: 1000 })
    const close = vi.fn()
    const detached = vi.fn()
    onAgentCapabilityRevoked(token, close)
    onAgentCapabilityRevoked(token, detached)()
    vi.advanceTimersByTime(1001)
    expect(verifyAgentCapability(token)).toBeNull()
    revokeAgentCapability(token)
    expect(close).toHaveBeenCalledOnce()
    expect(detached).not.toHaveBeenCalled()
  })
})
