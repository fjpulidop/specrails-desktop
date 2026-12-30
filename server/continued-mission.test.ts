import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { putAwayPlanner, type PutAwayHost } from './continued-mission'
import { initDesktopDb } from './desktop-db'
import { createAgentConversation, getAgentConversation } from './modules/agents/runtime/agent-store'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { setAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { newIntent, type SpecRecord } from './modules/specs/domain/spec-record'
import { writeSpecRecord } from './modules/specs/runtime/spec-record-store'

describe('the mission that planned a chain', () => {
  let home: string, host: PutAwayHost, planner: string, builder: string
  const record = (id: number, over: Partial<SpecRecord> = {}): void => writeSpecRecord(home, { ...newIntent(id, '2026-12-30T10:00:00.000Z', { title: `Spec ${id}` }), state: 'saved', ...over })
  const isArchived = (id: string): boolean => !!getAgentConversation(host.desktopDb, id)?.archivedAt

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'continued-mission-'))
    host = { desktopDb: initDesktopDb(':memory:'), env: { projectHome: home, ticketStorePath: path.join(home, 'tickets.json') }, broadcast: vi.fn() }
    planner = createAgentConversation(host.desktopDb, { provider: 'claude' }).id
    builder = createAgentConversation(host.desktopDb, { provider: 'claude' }).id
    setAgentChatManager({ isBusy: () => false, sessionState: () => null, pendingMessages: () => [] } as unknown as AgentChatManager)
  })
  afterEach(() => { setAgentChatManager(null); fs.rmSync(home, { recursive: true, force: true }) })

  it('is put away when its first Spec starts alone', () => {
    record(1); record(2)
    putAwayPlanner(host, { specs: [1, 2], conversationId: planner }, 1, builder)
    expect([isArchived(planner), isArchived(builder)]).toEqual([true, false])
    expect(host.broadcast).toHaveBeenCalledWith(expect.objectContaining({ conversationId: planner, continuedIn: builder }))
  })
  it('stays when a later one starts: they were in it from the first one, or brought it back', () => {
    record(1, { mode: 'live' }); record(2)
    putAwayPlanner(host, { specs: [1, 2], conversationId: planner }, 2, builder)
    expect(isArchived(planner)).toBe(false)
  })
})
