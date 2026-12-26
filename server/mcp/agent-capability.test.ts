import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetAgentCapabilitiesForTest,
  agentCallSignal,
  mintAgentCapability,
  revokeAgentCapability,
  stopAgentCapability,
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

  it('does nothing more with that of a stopped turn, which still connects until it is revoked', () => {
    const token = mintAgentCapability({ conversationId: 'conv-stopped', projectId: 'project-a', mode: 'live' })
    const closed = vi.fn(), left = new AbortController()
    onAgentCapabilityRevoked(token, closed)
    const running = agentCallSignal(token, left.signal)!
    expect(running.aborted).toBe(false)
    stopAgentCapability(token)
    expect(verifyAgentCapability(token)).toBeNull()
    expect(running.aborted).toBe(true)
    expect(left.signal.aborted).toBe(false)
    expect(verifyAgentCapability(token, { stopped: true })).toEqual({ conversationId: 'conv-stopped', projectId: 'project-a', mode: 'live', expiresAt: expect.any(Number) })
    onAgentCapabilityRevoked(token, closed)
    expect(closed).not.toHaveBeenCalled()
    revokeAgentCapability(token)
    expect(verifyAgentCapability(token, { stopped: true })).toBeNull()
    expect(closed).toHaveBeenCalled()
  })

  it.each([['revoked', (token: string) => revokeAgentCapability(token)], ['expired', () => { vi.advanceTimersByTime(1_001); verifyAgentCapability('x'.repeat(43)) }]])('ends what is being done with one that is %s', (_name, end) => {
    const token = mintAgentCapability({ conversationId: 'conv-over', mode: 'live', ttlMs: 1_000 })
    const running = agentCallSignal(token, undefined)!
    end(token)
    expect(running.aborted).toBe(true)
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
