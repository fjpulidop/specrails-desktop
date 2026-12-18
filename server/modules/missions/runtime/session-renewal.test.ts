import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { SESSION_RENEWAL_DEFAULTS, type SessionRenewalSettings } from '../../../shared/session-renewal-settings'
import type { RenewalLiveWork } from '../../agent-sessions'
import { createAgentConversation, type AgentConversation } from '../../agents/runtime/agent-store'
import type { IntentHandoffFacts } from './flow-turn-context'
import type { ContextUsageSnapshot } from './mission-context-usage'
import type { MissionPlan } from './mission-plan'
import { SessionRenewalError } from './mission-session-summary'
import {
  SESSION_RENEWAL_TURN_LABEL, SessionRenewalCoordinator, composeHandoff, continuationText, handoffNoteContent, nextStepOf,
  type RenewalSession, type SessionRenewalRequest, type SessionSeedRow,
} from './session-renewal'

const idle: RenewalLiveWork = { turn: false, backgroundTurn: false, queuedInputs: 0, liveSubagents: 0 }
const flush = () => new Promise((resolve) => setImmediate(resolve))
const snapshot = (usedTokens: number, windowTokens: number): ContextUsageSnapshot => ({ provider: 'claude', model: 'haiku', usedTokens, windowTokens, percent: Math.round((usedTokens / windowTokens) * 100), source: 'response', measuredAt: '2026-12-12T10:00:00.000Z' })
const plan: MissionPlan = { title: 'Board', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'pending' }] }
const facts: IntentHandoffFacts = {
  note: '# Intent handoff\n\n## Decisions\n- Use SQLite for the board\n\n## Open questions\n- Pagination size?\n',
  branch: 'feat/7-board', baseSha: '0123456789abcdef',
  files: [{ path: 'src/board.ts', status: 'modified', additions: 40, deletions: 2 }, { path: 'src/board.test.ts', status: 'untracked', additions: null, deletions: null }],
  totals: { files: 2, additions: 40, deletions: 2 },
}

describe('SessionRenewalCoordinator', () => {
  let db: DbInstance
  let conversation: AgentConversation
  let session: RenewalSession | null
  let context: ContextUsageSnapshot | null
  let live: RenewalLiveWork
  let settings: SessionRenewalSettings
  let broadcasts: Array<Record<string, unknown>>
  let seeds: SessionSeedRow[]
  let renew: ReturnType<typeof vi.fn>
  let startAutomaticTurn: ReturnType<typeof vi.fn>
  let summarize: ReturnType<typeof vi.fn>
  let handoff: IntentHandoffFacts | null
  let coordinator: SessionRenewalCoordinator

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    session = { surface: 'intent', coreSessionId: 'flow:f1', flowId: 'f1', generation: 1 }
    context = snapshot(130_000, 200_000)
    live = { ...idle }
    settings = { ...SESSION_RENEWAL_DEFAULTS }
    broadcasts = []
    seeds = []
    handoff = facts
    summarize = vi.fn(async () => ({ summary: '## Goal\nBuild the board.', provider: 'claude', model: 'haiku', includedMessages: 3, totalMessages: 3 }))
    // The mission manager's side: seeds the row and moves the Intent to its next session.
    renew = vi.fn(async (_id: string, request: SessionRenewalRequest) => {
      const from = session!.coreSessionId
      const row = await request.seed(conversation, new AbortController().signal, { fromSession: from })
      seeds.push(row)
      session = { ...session!, coreSessionId: `${from}:g${session!.generation + 1}`, generation: session!.generation + 1 }
      // A fresh session has not been measured yet.
      context = null
      return { messageId: `m${seeds.length}`, row: { ...row, at: 'now' }, fromSession: from, toSession: session.coreSessionId }
    })
    startAutomaticTurn = vi.fn(async () => 'started' as const)
    coordinator = new SessionRenewalCoordinator({
      db,
      host: {
        renewalSession: () => session,
        renewalContext: (_id, coreSessionId) => (session && coreSessionId === session.coreSessionId ? context : null),
        renewalLiveWork: () => live,
        renewSessionWithSummary: renew as never,
        startAutomaticTurn: startAutomaticTurn as never,
      },
      settings: () => settings,
      plan: () => plan,
      handoff: async () => handoff,
      summarize: summarize as never,
      broadcast: (message) => broadcasts.push(message),
    })
  })

  afterEach(() => coordinator.dispose())

  const phases = () => broadcasts.filter((message) => message.type === 'agent_session_renewal').map((message) => message.phase)

  it('waits while a turn, queued input or sub-agents are live, tells the agent to hand off, and renews once they settle', async () => {
    live = { turn: true, backgroundTurn: false, queuedInputs: 1, liveSubagents: 2 }
    coordinator.onStepCompleted({ conversationId: conversation.id })
    expect(coordinator.state(conversation.id)?.pending).toMatchObject({ reason: 'threshold', waitsOn: ['turn', 'queued-input', 'sub-agents'] })
    expect(coordinator.pendingNote(conversation.id)).toMatch(/update \.specrails\/intent-handoff\.md now .* and end your turn/)
    // The turn settles, the sub-agents still run: still pending.
    live = { ...idle, liveSubagents: 1 }
    coordinator.recheck(conversation.id, 'turn-settled')
    await flush()
    expect(renew).not.toHaveBeenCalled()
    expect(coordinator.state(conversation.id)?.pending?.waitsOn).toEqual(['sub-agents'])
    // The session goes idle: it renews now, then one automatic turn continues the work.
    live = { ...idle }
    coordinator.recheck(conversation.id, 'idle')
    await flush()
    await flush()
    expect(renew).toHaveBeenCalledTimes(1)
    expect(renew.mock.calls[0]![1]).toMatchObject({ target: 'intent', reason: 'step-boundary' })
    expect(startAutomaticTurn).toHaveBeenCalledWith(conversation.id, expect.stringContaining('continue with the next step: "API"'), { turnKey: 'session-renewal:flow:f1:g2', label: SESSION_RENEWAL_TURN_LABEL })
    expect(phases()).toEqual(['pending', 'pending', 'renewing', 'renewed'])
    expect(broadcasts.find((message) => message.phase === 'renewed')).toMatchObject({ conversationId: conversation.id, fromSession: 'flow:f1', toSession: 'flow:f1:g2', source: 'note', generation: 2 })
    expect(coordinator.state(conversation.id)).toMatchObject({ coreSessionId: 'flow:f1:g2', generation: 2, pending: null, last: { reason: 'step-boundary', source: 'note' } })
    expect(coordinator.pendingNote(conversation.id)).toBeNull()
  })

  it('a delegated step that settles re-checks a pending renewal (step-settled), and open steps never hold it back', async () => {
    // The orchestrator's turn is live: pending.
    live = { ...idle, turn: true }
    coordinator.onStepCompleted({ conversationId: conversation.id })
    expect(coordinator.state(conversation.id)?.pending?.waitsOn).toEqual(['turn'])
    // The turn ended; two steps the Intent delegated still run: Desktop owns them, not the session.
    live = { ...idle }
    handoff = { ...facts, delegatedSteps: [{ ref: 'step:shop/k3', step: 'Add the export', state: 'running' }, { ref: 'step:shop/k4', step: 'Docs', state: 'queued' }] }
    coordinator.recheck(conversation.id, 'step-settled')
    await flush()
    await flush()
    expect(renew).toHaveBeenCalledTimes(1)
    const row = seeds[0] as { handoff: string }
    expect(row.handoff).toContain('## Delegated steps still open (Specrails runs them apart; they continue in this session)')
    expect(row.handoff).toContain('- step:shop/k3 "Add the export": running')
    expect(row.handoff).toContain('specrails_wait')
    expect(coordinator.state(conversation.id)).toMatchObject({ generation: 2, pending: null })
    // A re-check with nothing pending is a no-op.
    coordinator.recheck(conversation.id, 'step-settled')
    await flush()
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it('renews at once at a safe boundary; nothing below the threshold, with the mode off or without a session', async () => {
    context = snapshot(50_000, 200_000)
    coordinator.onStepCompleted({ conversationId: conversation.id })
    settings = { ...settings, mode: 'off' }
    context = snapshot(190_000, 200_000)
    coordinator.onStepCompleted({ conversationId: conversation.id })
    session = null
    coordinator.onStepCompleted({ conversationId: conversation.id })
    await flush()
    expect(renew).not.toHaveBeenCalled()
    expect(phases()).toEqual([])

    session = { surface: 'intent', coreSessionId: 'flow:f1', flowId: 'f1', generation: 1 }
    settings = { ...SESSION_RENEWAL_DEFAULTS }
    coordinator.onStepCompleted({ conversationId: conversation.id })
    await flush()
    await flush()
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it('is idempotent: one renewal for concurrent requests, and a pending request dies with its session', async () => {
    const [a, b] = await Promise.all([coordinator.force(conversation.id), coordinator.force(conversation.id)])
    expect(renew).toHaveBeenCalledTimes(1)
    expect(a).toMatchObject({ status: 'renewed', fromSession: 'flow:f1', toSession: 'flow:f1:g2' })
    expect(b).toEqual(a)
    // A request pending for a session that ended (the Intent paused, renewed for a provider switch) is dropped.
    live = { ...idle, turn: true }
    coordinator.onStepCompleted({ conversationId: conversation.id })
    expect(coordinator.isPending(conversation.id)).toBe(false) // the new session has no context yet
    await coordinator.force(conversation.id)
    expect(coordinator.isPending(conversation.id)).toBe(true)
    session = { ...session!, coreSessionId: 'flow:f1:other' }
    live = { ...idle }
    coordinator.recheck(conversation.id)
    await flush()
    expect(renew).toHaveBeenCalledTimes(1)
    expect(coordinator.isPending(conversation.id)).toBe(false)
    expect(phases()).toContain('cancelled')
  })

  it('keeps the renewal pending when the manager finds live work at the last moment, and runs it on the next re-check', async () => {
    renew.mockImplementationOnce(async () => { throw new SessionRenewalError(409, 'SESSION_LIVE', 'still working') })
    const outcome = await coordinator.force(conversation.id)
    expect(outcome).toMatchObject({ status: 'pending', waitsOn: ['background-turn'] })
    coordinator.recheck(conversation.id, 'supervisor')
    await flush()
    await flush()
    expect(renew).toHaveBeenCalledTimes(2)
    expect(coordinator.isPending(conversation.id)).toBe(false)
  })

  it('a manual renewal (Start fresh) never waits: it is refused while live and starts no automatic turn', async () => {
    renew.mockImplementationOnce(async () => { throw new SessionRenewalError(409, 'SESSION_LIVE', 'still working') })
    expect(await coordinator.renew(conversation.id, { reason: 'manual', continueAfter: false })).toMatchObject({ status: 'failed', code: 'SESSION_LIVE' })
    expect(coordinator.isPending(conversation.id)).toBe(false)
    expect(await coordinator.renew(conversation.id, { reason: 'manual', continueAfter: false })).toMatchObject({ status: 'renewed' })
    expect(startAutomaticTurn).not.toHaveBeenCalled()
  })

  it('seeds the handoff from the agent\'s note, else from a written summary; a plain mission from a summary', async () => {
    await coordinator.force(conversation.id)
    expect(seeds[0]).toMatchObject({ kind: 'session-handoff', source: 'note', surface: 'intent', reason: 'forced', fromSession: 'flow:f1', contextPercent: 65 })
    const first = (seeds[0] as { handoff: string }).handoff
    expect(first).toContain('- [x] Schema')
    expect(first).toContain('## Next step\nAPI')
    expect(first).toContain('M src/board.ts (+40 -2)')
    expect(first).toContain('? src/board.test.ts')
    expect(first).toContain('Use SQLite for the board')
    expect(summarize).not.toHaveBeenCalled()

    // Only the seeded template: the note was never written.
    handoff = { ...facts, note: '# Intent handoff\n\n<!-- kept by the agent -->\n\n## Plan state\n\n## Decisions\n' }
    await coordinator.force(conversation.id)
    expect(seeds[1]).toMatchObject({ kind: 'session-handoff', source: 'summary' })
    expect((seeds[1] as { handoff: string }).handoff).toContain('Build the board.')

    session = { surface: 'mission', coreSessionId: conversation.id, flowId: null, generation: 1 }
    await coordinator.force(conversation.id)
    expect(seeds[2]).toMatchObject({ kind: 'session-summary', summary: '## Goal\nBuild the board.' })
    expect(startAutomaticTurn.mock.calls.at(-1)![1]).toContain('Specrails continued this mission in a fresh session')
  })

  it('reports a failure and forgets the request', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    summarize.mockImplementationOnce(async () => { throw new Error('usage limit') })
    handoff = null
    expect(await coordinator.force(conversation.id)).toMatchObject({ status: 'failed', code: 'SESSION_SUMMARY_FAILED', error: 'usage limit' })
    expect(coordinator.isPending(conversation.id)).toBe(false)
    expect(phases()).toEqual(['renewing', 'failed'])
  })
})

describe('handoff composition (pure)', () => {
  it('reads an unwritten note as none', () => {
    expect(handoffNoteContent(null)).toBeNull()
    expect(handoffNoteContent('# Intent handoff\n\n## Plan state\n\n<!-- x -->\n')).toBeNull()
    expect(handoffNoteContent('# Intent handoff\n## Decisions\n- one\n')).toBe('# Intent handoff\n## Decisions\n- one')
  })

  it('names the next step (in progress first) and bounds the files', () => {
    expect(nextStepOf({ title: null, steps: [{ content: 'a', status: 'pending' }, { content: 'b', status: 'in_progress' }] })).toBe('b')
    expect(nextStepOf({ title: null, steps: [{ content: 'a', status: 'completed' }] })).toBeNull()
    const many = { ...facts, files: Array.from({ length: 45 }, (_, i) => ({ path: `f${i}.ts`, status: 'added', additions: 1, deletions: 0 })), totals: { files: 45, additions: 45, deletions: 0 } }
    const text = composeHandoff({ plan: null, facts: many, note: 'n' })
    expect(text).toContain('A f39.ts (+1 -0)')
    expect(text).not.toContain('f40.ts')
    expect(text).toContain('… and 5 more')
    expect(continuationText('intent', { next: null, contextPercent: 70, reason: 'step-boundary' })).toContain("the previous session's context was 70% full")
  })
})
