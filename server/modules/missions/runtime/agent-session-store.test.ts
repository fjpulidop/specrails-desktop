import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import {
  advanceSessionCursor,
  conversationSessionState,
  ensureSessionCursor,
  getSessionCursor,
  getSessionSnapshot,
  listActiveSessionCursors,
  listRecentSubagents,
  listSubagents,
  putSessionSnapshot,
  resetSessionProjection,
  setResidentState,
  settleOrphanedSessionCursors,
  upsertSubagent,
} from './agent-session-store'

describe('settleOrphanedSessionCursors', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })
  afterEach(() => { db.close() })

  it('[spec:mission-archive/stale-session-state-after-a-restart] settles every live cursor to idle across conversations, keeping the journal cursor', () => {
    const first = createAgentConversation(db).id
    const second = createAgentConversation(db).id
    const flow = `flow:${first}:abc`
    ensureSessionCursor(db, first, first, 'global')
    ensureSessionCursor(db, first, flow, 'global')
    ensureSessionCursor(db, second, second, 'p1')
    setResidentState(db, first, 'idle', false, 0)
    setResidentState(db, first, 'turn', true, 0, flow)
    advanceSessionCursor(db, first, 115, flow)
    setResidentState(db, second, 'idle', false, 3)

    expect(listActiveSessionCursors(db).map((row) => row.conversationId).sort()).toEqual([first, second].sort())
    const settled = settleOrphanedSessionCursors(db)
    expect(settled).toHaveLength(2)
    expect(settled).toEqual(expect.arrayContaining([{ conversationId: first, coreSessionId: flow }, { conversationId: second, coreSessionId: second }]))

    expect(getSessionCursor(db, first, flow)).toMatchObject({ residentPhase: 'idle', processAlive: false, liveSubagents: 0, lastSeq: 115 })
    expect(getSessionCursor(db, second)).toMatchObject({ residentPhase: 'idle', processAlive: false, liveSubagents: 0 })
    expect(conversationSessionState(db, first)).toEqual({ residentPhase: 'idle', processAlive: false, liveSubagents: 0 })
    expect(listActiveSessionCursors(db)).toEqual([])
  })

  it('settles a resident process left alive between turns and leaves already-idle cursors alone', () => {
    const id = createAgentConversation(db).id
    const other = createAgentConversation(db).id
    ensureSessionCursor(db, id, id, 'global')
    ensureSessionCursor(db, other, other, 'global')
    setResidentState(db, id, 'idle', true, 0)

    expect(settleOrphanedSessionCursors(db)).toEqual([{ conversationId: id, coreSessionId: id }])
    expect(getSessionCursor(db, id)?.processAlive).toBe(false)
    expect(settleOrphanedSessionCursors(db)).toEqual([])
  })
})

describe('projection snapshots', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })
  afterEach(() => { db.close() })

  it('keeps one snapshot per Core session, replaced on save, dropped by a projection reset and with the mission', () => {
    const id = createAgentConversation(db).id
    const flow = `flow:${id}:abc`
    expect(getSessionSnapshot(db, id)).toBeNull()
    putSessionSnapshot(db, id, id, { version: 1, lastSeq: 10, stateJson: '{"a":1}' })
    putSessionSnapshot(db, id, id, { version: 1, lastSeq: 20, stateJson: '{"a":2}' })
    putSessionSnapshot(db, id, flow, { version: 1, lastSeq: 5, stateJson: '{}' })
    expect(getSessionSnapshot(db, id)).toEqual({ version: 1, lastSeq: 20, stateJson: '{"a":2}' })
    resetSessionProjection(db, id, id)
    expect(getSessionSnapshot(db, id)).toBeNull()
    expect(getSessionSnapshot(db, id, flow)).not.toBeNull()
    db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(id)
    expect(getSessionSnapshot(db, id, flow)).toBeNull()
  })
})

describe('the sub-agents of a conversation', () => {
  let db: DbInstance, id: string
  beforeEach(() => { db = initDesktopDb(':memory:'); id = createAgentConversation(db).id; ensureSessionCursor(db, id, id, 'global') })
  afterEach(() => { db.close() })
  const has = (i: number, more: Partial<Parameters<typeof upsertSubagent>[2]> = {}): void => upsertSubagent(db, id, {
    subagentId: `a${i}`, parentId: null, kind: 'background', agentType: null, description: `task ${i}`, phase: 'idle', reason: null, restarts: 0,
    startedAt: new Date(Date.UTC(2026, 9, 7, 10, 0, i)).toISOString(), endedAt: null, usage: null, toolUses: null,
    durationMs: null, resultSummary: null, launchedInTurnId: null, delegated: null, ...more,
  })

  it('leave out the commands of the agent that are steps of a turn, and keep the ones left running', () => {
    has(0)
    has(1, { agentType: 'shell', kind: 'foreground' })
    has(2, { agentType: 'shell', kind: 'foreground', phase: 'running' })
    has(3, { agentType: 'shell' })
    const told = (): string[][] => [listSubagents(db, id), listSubagents(db, id, id), listRecentSubagents(db, id, 2).subagents].map((list) => list.map((node) => node.subagentId))
    setResidentState(db, id, 'turn', true, 1)
    expect(told()).toEqual([['a0', 'a3'], ['a0', 'a3'], ['a0', 'a3']])
    expect(listRecentSubagents(db, id).total).toBe(2)
    setResidentState(db, id, 'background', true, 1)
    expect(told()[0]).toEqual(['a0', 'a2', 'a3'])
  })

  it('that are recent are every running one and the newest finished, oldest first, with the total', () => {
    for (let i = 0; i < 120; i++) has(i, i === 3 || i === 118 ? { phase: 'running' } : {})
    const { subagents, total } = listRecentSubagents(db, id, 10)
    expect(total).toBe(120)
    expect(subagents.map((node) => node.subagentId)).toEqual(['a3', ...Array.from({ length: 10 }, (_, k) => `a${110 + k}`)])
    // Whoever reads the newest 25 of the full list reads the same rows.
    expect(listRecentSubagents(db, id, 50).subagents.slice(-25)).toEqual(listSubagents(db, id).slice(-25))
  })
})
