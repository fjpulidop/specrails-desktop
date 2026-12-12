import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../../test-utils'
import { AgentHelpersChip } from '../AgentHelpersChip'

const roles = (patch: { differs: boolean; useMissionModel?: boolean }) => ({
  roles: {
    differs: patch.differs, useMissionModel: patch.useMissionModel ?? false,
    roles: [
      { id: 'builder', enabled: true, model: 'opus', effort: 'high', inherits: true },
      { id: 'verifier', enabled: true, model: patch.differs ? 'sonnet' : 'opus', effort: patch.differs ? 'medium' : 'high', inherits: !patch.differs },
      { id: 'runner', enabled: false, model: 'opus', effort: 'high', inherits: true },
    ],
  },
  roleRouting: patch.useMissionModel ? { useMissionModel: true } : null,
})

let calls: Array<{ url: string; init?: RequestInit }>
function respond(get: unknown, patched?: unknown) {
  calls = []
  global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return { ok: true, status: 200, json: async () => (init?.method === 'PATCH' ? patched : get) } as Response
  }) as typeof fetch
}

beforeEach(() => vi.clearAllMocks())

describe('AgentHelpersChip', () => {
  it('shows nothing when every helper runs on the mission selection (the default)', async () => {
    respond(roles({ differs: false }))
    const { container } = render(<AgentHelpersChip conversationId="m1" provider="claude" model="opus" effort="high" />)
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 10_000 })
    expect(calls[0]!.url).toContain('/api/agent/conversations/m1/roles')
    expect(container.querySelector('[data-testid="agent-helpers-chip"]')).toBeNull()
  })

  it('appears when a helper differs, names each enabled helper\'s model, and restores the mission model', async () => {
    respond(roles({ differs: true }), roles({ differs: false, useMissionModel: true }))
    render(<AgentHelpersChip conversationId="m1" provider="claude" model="opus" effort="high" />)
    const chip = await screen.findByTestId('agent-helpers-chip', { timeout: 10_000 })
    fireEvent.focus(chip)
    expect(screen.getByTestId('agent-helper-verifier')).toHaveTextContent('sonnet · medium')
    expect(screen.getByTestId('agent-helper-builder')).toHaveTextContent('Same as the mission')
    expect(screen.queryByTestId('agent-helper-runner')).toBeNull()
    fireEvent.click(screen.getByTestId('agent-helpers-use-mission-model'))
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'PATCH')).toBe(true), { timeout: 10_000 })
    const patch = calls.find((call) => call.init?.method === 'PATCH')!
    expect(JSON.parse(String(patch.init!.body))).toEqual({ roleRouting: { useMissionModel: true } })
    // The switch stays reachable while it is on, so it can be turned off again.
    await waitFor(() => expect(screen.getByTestId('agent-helpers-use-mission-model')).toHaveAttribute('aria-checked', 'true'), { timeout: 10_000 })
  })

  it('re-reads the helpers when the mission selection changes', async () => {
    respond(roles({ differs: false }))
    const { rerender } = render(<AgentHelpersChip conversationId="m1" provider="claude" model="opus" effort="high" />)
    await waitFor(() => expect(calls).toHaveLength(1), { timeout: 10_000 })
    rerender(<AgentHelpersChip conversationId="m1" provider="claude" model="sonnet" effort="high" />)
    await waitFor(() => expect(calls).toHaveLength(2), { timeout: 10_000 })
  })
})
