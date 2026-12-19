import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { initDesktopDb } from './desktop-db'
import type { DbInstance } from './db'
import { AUTOMATIC_TURN_REF_KIND, AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { createAgentConversation } from './modules/agents/runtime/agent-store'
import type { WsMessage } from './types'

// ── An automatic, app-authored turn (a rail supervisor's, a session continued in a fresh one) ──
let db: DbInstance
let broadcast: ReturnType<typeof vi.fn>
let manager: AgentChatManager

beforeEach(() => {
  db = initDesktopDb(':memory:')
  broadcast = vi.fn()
  manager = new AgentChatManager(broadcast as unknown as (m: WsMessage) => void, db, 0, null)
})
afterEach(() => { db.close() })

describe('startAutomaticTurn', () => {
  it('routes through sendMessage with its turn key and a muted automatic reference', async () => {
    const conv = createAgentConversation(db, {})
    const send = vi.spyOn(manager, 'sendMessage').mockResolvedValue(undefined)
    expect(await manager.startAutomaticTurn(conv.id, 'Build this Spec alone…', { turnKey: 'rail:p1:7:start:0:', label: 'Specrails' })).toBe('started')
    expect(send).toHaveBeenCalledWith(conv.id, 'Build this Spec alone…', {
      queueId: 'rail:p1:7:start:0:',
      contextRefs: [expect.objectContaining({ kind: AUTOMATIC_TURN_REF_KIND, id: 'rail:p1:7:start:0:', label: 'Specrails', metadata: { automatic: true } })],
    })
    expect(AUTOMATIC_TURN_REF_KIND).toBe('system-briefing')
    expect(await manager.startAutomaticTurn('missing', 'x', { turnKey: 'k', label: 'l' })).toBe('skipped')
  })

  it('never throws when sendMessage rejects', async () => {
    const conv = createAgentConversation(db, {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(manager, 'sendMessage').mockRejectedValue(new Error('boom'))
    expect(await manager.startAutomaticTurn(conv.id, 'x', { turnKey: 'k1', label: 'l' })).toBe('started')
  })

  it('the durable turn key makes a second start a no-op, across manager instances', async () => {
    const conv = createAgentConversation(db, {})
    // A second manager over the same DB (simulated restart): only the durable agent_inputs row stops it.
    const other = new AgentChatManager(broadcast as unknown as (m: WsMessage) => void, db, 0, null)
    const runTurn = vi.spyOn(other as unknown as { _runAcceptedTurns: () => Promise<void> }, '_runAcceptedTurns').mockResolvedValue(undefined)
    expect(await other.startAutomaticTurn(conv.id, 'continue', { turnKey: 'rail:p1:7:continue:1:', label: 'Specrails' })).toBe('started')
    await vi.waitFor(() => expect(runTurn).toHaveBeenCalledTimes(1))
    const third = new AgentChatManager(broadcast as unknown as (m: WsMessage) => void, db, 0, null)
    const runTurn3 = vi.spyOn(third as unknown as { _runAcceptedTurns: () => Promise<void> }, '_runAcceptedTurns').mockResolvedValue(undefined)
    expect(await third.startAutomaticTurn(conv.id, 'continue', { turnKey: 'rail:p1:7:continue:1:', label: 'Specrails' })).toBe('skipped')
    expect(runTurn3).not.toHaveBeenCalled()
  })
})
