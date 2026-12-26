import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb, type DbInstance } from '../../../desktop-db'
import { addAgentMessage, createAgentConversation } from '../../agents/runtime/agent-store'
import { lastTurnCut } from './last-turn-failure'

let db: DbInstance, mission: string, second = 0
beforeEach(() => { db = initDesktopDb(':memory:'); mission = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id })
afterEach(() => { db.close() })

function row(role: 'user' | 'assistant' | 'system', content: string | object): void {
  const { id } = addAgentMessage(db, { conversationId: mission, role, content: typeof content === 'string' ? content : JSON.stringify(content) })
  db.prepare('UPDATE agent_messages SET created_at = ? WHERE id = ?').run(`2026-12-26 04:00:${String(++second % 60).padStart(2, '0')}`, id)
}
const ends = (end: object): ReturnType<typeof lastTurnCut> => { row('user', 'Define this too'); row('system', { kind: 'turn-end', ...end }); return lastTurnCut(db, mission) }

describe('what cut the last turn of a mission', () => {
  it('is that somebody stopped it, or that what its agent needs was away', () => {
    expect(ends({ status: 'stopped' })).toBe('stopped')
    expect(ends({ status: 'failed', code: 'provider_inactivity' })).toBe('provider')
    expect(ends({ status: 'failed', detail: "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)" })).toBe('network')
    expect(ends({ status: 'failed', detail: 'Not logged in. Please run /login' })).toBe('signin')
    row('user', 'Define this too'); row('system', { kind: 'usage-limit', provider: 'claude' })
    expect(lastTurnCut(db, mission)).toBe('quota')
  })
  it('is nothing when it got to its end, when it failed for something else, or when there is none', () => {
    expect(lastTurnCut(db, mission)).toBeNull()
    expect(ends({ status: 'failed', detail: 'the tool broke' })).toBeNull()
    expect(ends({ status: 'completed' })).toBeNull()
    row('system', '{"kind":"turn-end" and nobody can read it')
    expect(lastTurnCut(db, mission)).toBeNull()
  })
  it('is not what cut the one before', () => {
    ends({ status: 'stopped' })
    row('user', 'Go on'); row('assistant', 'There it is.')
    expect(lastTurnCut(db, mission)).toBeNull()
  })
})
