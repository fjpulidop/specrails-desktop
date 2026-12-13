import { beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { createUsagePush } from './mission-usage-push'

describe('agent_usage push', () => {
  let db: DbInstance
  let conversationId: string
  let clock: number
  let timers: Array<{ fn: () => void; at: number; cleared: boolean }>
  let sent: Array<{ conversationId: string; usage: { conversationId: string } }>

  const push = () => createUsagePush({
    db,
    broadcast: (message) => sent.push(message),
    intervalMs: 1_000,
    now: () => clock,
    setTimer: (fn, ms) => { const timer = { fn, at: clock + ms, cleared: false }; timers.push(timer); return timer },
    clearTimer: (handle) => { (handle as { cleared: boolean }).cleared = true },
  })
  const advance = (ms: number) => {
    clock += ms
    for (const timer of timers.filter((entry) => !entry.cleared && entry.at <= clock)) { timer.cleared = true; timer.fn() }
  }

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    clock = 10_000
    timers = []
    sent = []
  })

  it('sends a quiet mission\'s first change at once, then coalesces a burst into one trailing push per second', () => {
    const usage = push()
    usage.touch(conversationId)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ type: 'agent_usage', conversationId, usage: { conversationId } })

    for (let i = 0; i < 50; i++) { advance(10); usage.touch(conversationId) }
    expect(sent).toHaveLength(1)
    advance(1_000)
    expect(sent).toHaveLength(2)
    advance(5_000)
    expect(sent).toHaveLength(2)
  })

  it('keeps missions apart and sends nothing once disposed', () => {
    const other = createAgentConversation(db, { provider: 'codex', model: 'gpt' }).id
    const usage = push()
    usage.touch(conversationId)
    usage.touch(other)
    expect(sent.map((message) => message.conversationId)).toEqual([conversationId, other])
    usage.touch(conversationId)
    usage.dispose()
    advance(2_000)
    usage.touch(other)
    expect(sent).toHaveLength(2)
  })

  it('never throws into the projection when the read fails', () => {
    const usage = createUsagePush({ db, broadcast: () => { throw new Error('socket gone') }, now: () => clock })
    expect(() => usage.touch(conversationId)).not.toThrow()
  })
})
