import { describe, expect, it } from 'vitest'
import { initDesktopDb } from './desktop-db'
import { engineTurnsOf } from './engine-turns'
import { createAgentConversation } from './modules/agents/runtime/agent-store'
import { engineWait } from './modules/harness/domain/engine-wait'
import { specModelCallRecorder } from './spec-model-calls'

describe('the last turns of an engine', () => {
  it('a review that it answered ends the wait of whoever has it, and has the model that read it', () => {
    const db = initDesktopDb(':memory:'), { id } = createAgentConversation(db, { provider: 'claude', model: 'opus', title: 'Spec 1' }), last = () => engineTurnsOf(db)('claude')
    db.prepare("INSERT INTO agent_invocations (id, conversation_id, provider, surface, status, started_at, finished_at, failed_why) VALUES ('t1', ?, 'claude', 'flow', 'failed', '2026-12-19T10:00:00.000Z', '2026-12-19T10:00:05.000Z', 'signin')").run(id)
    const review = (ok: boolean): void => { specModelCallRecorder(db, 'p1')({ kind: 'reviewer', specId: 2, conversationId: id, provider: 'claude', model: 'haiku', startedAt: '2026-12-19T10:01:00.000Z', durationMs: 30_000, tokensIn: 1, tokensOut: 1, tokensCacheRead: 0, costUsd: 0.01, costEstimated: false, ok }) }
    // One that was cut, or whose answer nobody could read, says nothing of its engine.
    review(false)
    expect([last().length, engineWait(last())?.why]).toEqual([1, 'signin'])
    review(true)
    expect(last()[0]).toMatchObject({ ok: true, model: 'haiku' })
    expect([last()[1]!.model, engineWait(last())]).toEqual(['opus', null])
  })
})
