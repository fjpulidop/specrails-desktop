// A session handoff seeds the next session (renewal at a plan-step boundary, or a
// handoff an older version posted when its Intent paused): what the seed keeps,
// and how the handoff renders the plan.
import { beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { addAgentMessage, createAgentConversation, listAgentMessages, type AgentConversation } from '../../agents/runtime/agent-store'
import { buildSessionSeedBlock, parseSessionHandoffRow } from './mission-session-summary'
import { composeHandoff } from './session-renewal'

describe('session handoff seeds', () => {
  let db: DbInstance
  let conversation: AgentConversation

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
  })

  it('a renewal handoff seeds the next session: the handoff and what came after it, never what came before', () => {
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'BEFORE-RENEWAL' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'session-handoff', handoff: 'RENEWAL-HANDOFF', source: 'note', surface: 'intent', reason: 'step-boundary', fromSession: 'flow:f1', toSession: 'flow:f1:g2', contextPercent: 70, at: 'x' }) })
    addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content: 'AFTER-RENEWAL' })
    const seed = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })
    expect(seed).toContain('renewed at a plan-step boundary')
    expect(seed).toContain('RENEWAL-HANDOFF')
    expect(seed).toContain('AFTER-RENEWAL')
    expect(seed).not.toContain('BEFORE-RENEWAL')
  })

  it('a pause handoff an earlier version posted still seeds with its own heading', () => {
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'BEFORE-PAUSE' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'session-handoff', handoff: 'PAUSE-HANDOFF', source: 'note', surface: 'intent', reason: 'pause', fromSession: 'flow:f1', toSession: null, contextPercent: null, at: 'x' }) })
    const seed = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })
    expect(seed).toContain('the Intent was paused and resumed')
    expect(seed).toContain('PAUSE-HANDOFF')
    expect(seed).not.toContain('BEFORE-PAUSE')
  })

  it('a marker covers through a message: what landed while it was written still seeds the next session', () => {
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'COVERED' })
    const covered = addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content: 'ALSO-COVERED' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content: 'SUBAGENT-RESULT: landed while the handoff was written' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'session-handoff', handoff: 'H', source: 'note', surface: 'intent', reason: 'forced', fromSession: 'flow:f1', toSession: 'flow:f1', contextPercent: null, coversThrough: covered.id, providerSession: 'fresh', at: 'x' }) })
    addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content: 'AFTER' })
    const seed = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })
    expect(seed).toContain('SUBAGENT-RESULT')
    expect(seed).toContain('AFTER')
    expect(seed).not.toContain('ALSO-COVERED')
    expect(seed.indexOf('SUBAGENT-RESULT')).toBeLessThan(seed.indexOf('AFTER'))
    expect(parseSessionHandoffRow(listAgentMessages(db, conversation.id).at(-2)!.content)).toMatchObject({ coversThrough: covered.id, providerSession: 'fresh' })
  })

  it('renders plan v2: stable ids, several steps in progress, review and blocked marks, and each step\'s helpers', () => {
    const plan = {
      title: 'Board v2',
      steps: [
        { id: 'schema', content: 'Board schema', status: 'completed' as const },
        { id: 'api', content: 'REST API', status: 'in_progress' as const, helpers: [{ kind: 'subagent' as const, id: 'sa1', label: 'route tests', state: 'running' as const }] },
        { id: 'dnd', content: 'Drag and drop', status: 'in_progress' as const },
        { id: 's4', content: 'Keyboard reordering', status: 'review' as const, helpers: [{ kind: 'subagent' as const, id: 'k3', label: 'Keyboard reordering', state: 'done' as const }] },
        { id: 's5', content: 'Export to CSV', status: 'blocked' as const },
        { id: 's6', content: 'Empty states', status: 'pending' as const },
      ],
    }
    const text = composeHandoff({ plan, facts: null, note: 'n' })
    expect(text).toContain('Marks: [x] done, [>] in progress, [~] its helpers finished (verify it), [!] blocked, [ ] pending.')
    expect(text).toContain('- [x] Board schema (id: schema)')
    expect(text).toContain('- [>] REST API (id: api)\n  helpers: sub-agent "route tests" running')
    expect(text).toContain('- [>] Drag and drop (id: dnd)')
    expect(text).toContain('- [~] Keyboard reordering (id: s4)\n  helpers: sub-agent "Keyboard reordering" done')
    expect(text).toContain('- [!] Export to CSV (id: s5)\n')
    expect(text).not.toContain('delegated step')
    expect(text).toContain('- [ ] Empty states (id: s6)')
    // The next step, then what else runs in parallel, waits for verification or is blocked.
    expect(text).toContain('## Next step\nREST API\nAlso in progress (in parallel): "Drag and drop" (id: dnd)\nHelpers finished, verify: "Keyboard reordering" (id: s4)\nBlocked: "Export to CSV" (id: s5)')
    // A step to verify comes before a pending one; only blocked steps left says so.
    expect(composeHandoff({ plan: { title: null, steps: [{ id: 'a', content: 'A', status: 'pending' }, { id: 'b', content: 'B', status: 'review' }] }, facts: null })).toContain('## Next step\nB')
    expect(composeHandoff({ plan: { title: null, steps: [{ id: 'a', content: 'A', status: 'completed' }, { id: 'b', content: 'B', status: 'blocked' }] }, facts: null })).toContain('## Next step\nEvery open step is blocked')
    // A first-format plan (no ids, no helpers) reads as before.
    expect(composeHandoff({ plan: { title: null, steps: [{ content: 'Old', status: 'completed' }] }, facts: null })).toContain('- [x] Old\n')
  })
})
