// A paused Intent resumes from a handoff (setting `resumeWith`): the coordinator
// builds it without an AI call and the seed of the resumed session starts from it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { SESSION_RENEWAL_DEFAULTS, type SessionRenewalSettings } from '../../../shared/session-renewal-settings'
import { addAgentMessage, createAgentConversation, findAgentSystemMessages, listAgentMessages, type AgentConversation } from '../../agents/runtime/agent-store'
import type { IntentHandoffFacts } from './flow-turn-context'
import type { MissionPlan } from './mission-plan'
import { buildSessionSeedBlock, parseSessionHandoffRow } from './mission-session-summary'
import { SessionRenewalCoordinator, composeHandoff, endsWithDecision, handoffIsCurrent, lastExchangeOf, type RenewalSession } from './session-renewal'

const NOTE = [
  '# Intent handoff',
  '',
  '## Plan state',
  '- [x] Board schema (SQLite, migration 12)',
  '- [x] REST API for columns and cards',
  '- [>] Drag and drop between columns',
  '',
  '## Decisions',
  '- HANDOFF-DECISION: cards keep a fractional `position` (REAL) so a move rewrites one row',
  '- Optimistic updates in the client; the server is the source of truth on conflict',
  '- No websocket yet: the board refetches after each move',
  '',
  '## Files touched',
  '- server/board/schema.sql, server/board/routes.ts, server/board/position.ts',
  '- client/src/board/Board.tsx, client/src/board/useDragCard.ts',
  '',
  '## Open questions',
  '- Should archived cards stay in the column order?',
  '',
  '## Next step',
  '- Wire `useDragCard` to PATCH /cards/:id/position and cover the reorder edge cases',
].join('\n')

const PLAN: MissionPlan = {
  title: 'Kanban board',
  steps: [
    { content: 'Board schema', status: 'completed' },
    { content: 'REST API for columns and cards', status: 'completed' },
    { content: 'Drag and drop between columns', status: 'in_progress' },
    { content: 'Keyboard reordering', status: 'pending' },
    { content: 'Empty states and loading', status: 'pending' },
    { content: 'Tests and visual check', status: 'pending' },
  ],
}

const FILES = [
  'server/board/schema.sql', 'server/board/routes.ts', 'server/board/routes.test.ts', 'server/board/position.ts', 'server/board/position.test.ts',
  'server/db/migrations.ts', 'client/src/board/Board.tsx', 'client/src/board/Column.tsx', 'client/src/board/Card.tsx', 'client/src/board/useDragCard.ts',
  'client/src/board/board.css', 'client/src/board/api.ts', 'client/src/board/__tests__/Board.test.tsx', 'client/src/App.tsx', 'client/src/routes.tsx',
  'docs/board.md', 'package.json', 'package-lock.json',
].map((path, i) => ({ path, status: i % 5 === 0 ? 'added' : 'modified', additions: 20 + i * 7, deletions: i % 3 }))

const FACTS: IntentHandoffFacts = {
  note: NOTE, branch: 'feat/7-kanban', baseSha: '9f1c2ab34de5f6a7b8c9',
  files: FILES, totals: { files: FILES.length, additions: FILES.reduce((sum, file) => sum + file.additions, 0), deletions: FILES.reduce((sum, file) => sum + file.deletions, 0) },
  openQuestions: ['Do cards need due dates in this version?'],
}

/** A long agent reply as Intent agents write them: what changed, code, commands and their output. */
function agentReply(turn: number): string {
  return [
    `Step ${turn}: I updated the board so a card move only rewrites its own row.`,
    '',
    '```ts',
    ...Array.from({ length: 24 }, (_, line) => `export function position${turn}_${line}(before: number | null, after: number | null): number { return before === null ? (after ?? 1) - 1 : after === null ? before + 1 : (before + after) / 2 }`),
    '```',
    '',
    'I ran `npm test -- board` (42 passed) and `npm run typecheck` (clean). The reorder edge cases (first, last, empty column) are covered.',
    '',
    `Next I will continue with the drag handle and the PATCH call (turn ${turn}).`,
  ].join('\n')
}

/** A realistic Intent conversation: the mission talk before it, ~30 exchanges, plan rows and boundaries. */
function seedConversation(db: DbInstance, conversationId: string): void {
  addAgentMessage(db, { conversationId, role: 'user', content: 'EARLIER-MISSION-TALK: we want a kanban board in the admin app.' })
  addAgentMessage(db, { conversationId, role: 'assistant', content: 'Let us build it in an Intent: schema first, then the API, then drag and drop.' })
  addAgentMessage(db, { conversationId, role: 'system', content: JSON.stringify({ kind: 'flow-boundary', flowId: 'f1', event: 'entered', reason: 'started', branch: 'feat/7-kanban', at: '2026-12-12T09:00:00.000Z' }) })
  for (let turn = 1; turn <= 30; turn++) {
    addAgentMessage(db, { conversationId, role: 'user', content: turn === 1 ? 'Start with the schema.' : `Turn ${turn}: looks good, keep going. Make sure the API validates the column id and returns 404 for an unknown card.` })
    if (turn % 4 === 0) addAgentMessage(db, { conversationId, role: 'system', content: JSON.stringify({ kind: 'mission-plan', plan: PLAN, source: 'todo-tool', at: '2026-12-12T09:30:00.000Z' }) })
    addAgentMessage(db, { conversationId, role: 'assistant', content: agentReply(turn) })
  }
  addAgentMessage(db, { conversationId, role: 'user', content: 'LAST-PERSON: pause here, I will review the drag handle tomorrow.' })
  addAgentMessage(db, { conversationId, role: 'assistant', content: 'Paused after the reorder tests. Which handle style do you prefer?\n\n```options\n["A grip icon on the left", "The whole card"]\n```' })
  addAgentMessage(db, { conversationId, role: 'system', content: JSON.stringify({ kind: 'flow-boundary', flowId: 'f1', event: 'paused', reason: 'paused', branch: 'feat/7-kanban', at: '2026-12-12T10:00:00.000Z' }) })
}

describe('resume handoff (a paused Intent)', () => {
  let db: DbInstance
  let conversation: AgentConversation
  let settings: SessionRenewalSettings
  let facts: IntentHandoffFacts | null
  let coordinator: SessionRenewalCoordinator
  let session: RenewalSession | null
  const postSystemRow = (conversationId: string, row: Record<string, unknown> & { kind: string }, dedupeKey: string): string | null => {
    if (findAgentSystemMessages(db, conversationId, (content) => content.includes(`"dedupeKey":${JSON.stringify(dedupeKey)}`)).length) return null
    return addAgentMessage(db, { conversationId, role: 'system', content: JSON.stringify({ ...row, dedupeKey }) }).id
  }

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversation = createAgentConversation(db, { provider: 'claude', model: 'haiku' })
    settings = { ...SESSION_RENEWAL_DEFAULTS }
    facts = FACTS
    session = null
    coordinator = new SessionRenewalCoordinator({
      db,
      host: {
        renewalSession: () => session,
        renewalContext: () => null,
        renewalLiveWork: () => ({ turn: false, backgroundTurn: false, queuedInputs: 0, liveSubagents: 0 }),
        renewSessionWithSummary: vi.fn() as never,
        startAutomaticTurn: vi.fn() as never,
        postSystemRow,
      },
      settings: () => settings,
      plan: () => PLAN,
      handoff: async () => facts,
      broadcast: () => {},
    })
  })

  const handoffRows = () => findAgentSystemMessages(db, conversation.id, (content) => content.includes('"kind":"session-handoff"')).map((message) => parseSessionHandoffRow(message.content)!)

  it('at pause: posts the plan, the files, the note, the open questions and the last exchange (no AI call); the resumed session starts from it', async () => {
    seedConversation(db, conversation.id)
    const outcome = await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })
    expect(outcome).toMatchObject({ status: 'posted' })
    const [row] = handoffRows()
    expect(row).toMatchObject({ kind: 'session-handoff', source: 'note', surface: 'intent', reason: 'pause', fromSession: 'flow:f1', toSession: null })
    expect(row.coversThrough).toBe(listAgentMessages(db, conversation.id).at(-2)!.id)
    expect(row.handoff).toContain('- [>] Drag and drop between columns')
    expect(row.handoff).toContain('## Next step\nDrag and drop between columns')
    expect(row.handoff).toContain('## Files changed (branch feat/7-kanban, vs base 9f1c2ab34d): 18 files')
    expect(row.handoff).toContain('HANDOFF-DECISION')
    expect(row.handoff).toContain('## Open questions\n- Do cards need due dates in this version?')
    expect(row.handoff).toContain('The person has not answered your last question yet')
    expect(row.handoff).toContain('LAST-PERSON: pause here')
    expect(row.handoff).toContain('the person has not answered its question yet')
    expect(row.handoff).toContain('"A grip icon on the left"')
    // A pause handoff is posted once per closed session.
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })).toEqual({ status: 'skipped', reason: 'current' })

    // The resume finds it current: nothing new; the seed is the handoff, never the raw history.
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'flow-boundary', flowId: 'f1', event: 'resumed', reason: 'resumed', branch: 'feat/7-kanban', at: 'x' }) })
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: null, when: 'resume' })).toEqual({ status: 'skipped', reason: 'current' })
    expect(coordinator.resumeState(conversation.id)).toMatchObject({ with: 'handoff', handoff: { reason: 'pause', chars: row.handoff.length } })
    const seed = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })
    expect(seed).toContain('## Handoff from the previous session (the Intent was paused and resumed)')
    expect(seed).toContain('HANDOFF-DECISION')
    expect(seed).not.toContain('EARLIER-MISSION-TALK')
    expect(seed).not.toContain('position12_')
    // After it, only what came later (the resumed boundary).
    expect(seed).toContain('Included 1 of 1 stored messages')
  })

  it('measures the seed: the handoff is far smaller than the history a resumed session re-read before', async () => {
    seedConversation(db, conversation.id)
    const history = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true, resumeHandoff: false })
    await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })
    const handoff = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })
    // Measured on this fixture: history 16,387 characters (~4.1k tokens: the 12 newest messages,
    // capped at 17k, mostly code the agent already wrote), handoff 3,072 (~0.8k tokens): -81%.
    expect(history).toContain('## Persisted conversation history (fresh provider session)')
    expect(history.length).toBeGreaterThan(15_000)
    expect(handoff.length).toBeLessThan(3_500)
    expect(handoff.length / history.length).toBeLessThan(0.25)
  })

  it('falls back to the history: no written note, `resumeWith: history`, or a stale handoff rebuilt at resume', async () => {
    seedConversation(db, conversation.id)
    facts = { ...FACTS, note: '# Intent handoff\n\n## Plan state\n\n<!-- kept by the agent -->\n' }
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })).toEqual({ status: 'skipped', reason: 'no-note' })
    facts = null
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })).toEqual({ status: 'skipped', reason: 'no-note' })
    expect(handoffRows()).toHaveLength(0)
    expect(buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })).toContain('## Persisted conversation history')

    // The setting: nothing is posted, and an earlier pause handoff is not a marker for the resumed session.
    facts = FACTS
    await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1', when: 'pause' })
    settings = { ...SESSION_RENEWAL_DEFAULTS, resumeWith: 'history' }
    expect(coordinator.resumeWith(conversation.id)).toBe('history')
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: 'flow:f1:g2', when: 'pause' })).toEqual({ status: 'skipped', reason: 'history' })
    expect(coordinator.resumeState(conversation.id)).toEqual({ with: 'history', handoff: null })
    const history = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true, resumeHandoff: false })
    expect(history).toContain('## Persisted conversation history')
    expect(history).not.toContain('Handoff from the previous session')

    // The person talked with the mission while it was paused: the handoff is stale, and the resume rebuilds it.
    settings = { ...SESSION_RENEWAL_DEFAULTS }
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'WHILE-PAUSED: use a grip icon.' })
    expect(handoffIsCurrent(listAgentMessages(db, conversation.id))).toBe(false)
    expect(coordinator.resumeState(conversation.id)).toEqual({ with: 'handoff', handoff: null })
    expect(await coordinator.postResumeHandoff(conversation.id, { flowId: 'f1', coreSessionId: null, when: 'resume' })).toMatchObject({ status: 'posted' })
    const rows = handoffRows()
    expect(rows.map((row) => row.reason)).toEqual(['pause', 'resume'])
    expect(rows[1].handoff).toContain('WHILE-PAUSED: use a grip icon.')
    expect(buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true })).not.toContain('Paused after the reorder tests. Which handle')
  })

  it('a renewal handoff keeps seeding with `resumeWith: history` (only pause/resume handoffs are skipped)', () => {
    addAgentMessage(db, { conversationId: conversation.id, role: 'user', content: 'BEFORE-RENEWAL' })
    addAgentMessage(db, { conversationId: conversation.id, role: 'system', content: JSON.stringify({ kind: 'session-handoff', handoff: 'RENEWAL-HANDOFF', source: 'note', surface: 'intent', reason: 'step-boundary', fromSession: 'flow:f1', toSession: 'flow:f1:g2', contextPercent: 70, at: 'x' }) })
    addAgentMessage(db, { conversationId: conversation.id, role: 'assistant', content: 'AFTER-RENEWAL' })
    const seed = buildSessionSeedBlock(listAgentMessages(db, conversation.id), { handoff: true, resumeHandoff: false })
    expect(seed).toContain('renewed at a plan-step boundary')
    expect(seed).toContain('RENEWAL-HANDOFF')
    expect(seed).toContain('AFTER-RENEWAL')
    expect(seed).not.toContain('BEFORE-RENEWAL')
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
        { id: 's4', content: 'Keyboard reordering', status: 'review' as const, helpers: [{ kind: 'step' as const, id: 'k3', label: 'Keyboard reordering', state: 'done' as const, ref: 'step:shop/k3' }] },
        { id: 's5', content: 'Export to CSV', status: 'blocked' as const, helpers: [{ kind: 'step' as const, id: 'k4', label: 'CSV export', state: 'blocked' as const, ref: 'step:shop/k4' }] },
        { id: 's6', content: 'Empty states', status: 'pending' as const },
      ],
    }
    const text = composeHandoff({ plan, facts: null, note: 'n' })
    expect(text).toContain('Marks: [x] done, [>] in progress, [~] its helpers finished (verify it), [!] blocked, [ ] pending.')
    expect(text).toContain('- [x] Board schema (id: schema)')
    expect(text).toContain('- [>] REST API (id: api)\n  helpers: sub-agent "route tests" running')
    expect(text).toContain('- [>] Drag and drop (id: dnd)')
    expect(text).toContain('- [~] Keyboard reordering (id: s4)\n  helpers: delegated step step:shop/k3 "Keyboard reordering" done')
    expect(text).toContain('- [!] Export to CSV (id: s5)\n  helpers: delegated step step:shop/k4 "CSV export" blocked')
    expect(text).toContain('- [ ] Empty states (id: s6)')
    // The next step, then what else runs in parallel, waits for verification or is blocked.
    expect(text).toContain('## Next step\nREST API\nAlso in progress (in parallel): "Drag and drop" (id: dnd)\nHelpers finished, verify: "Keyboard reordering" (id: s4)\nBlocked: "Export to CSV" (id: s5)')
    // A step to verify comes before a pending one; only blocked steps left says so.
    expect(composeHandoff({ plan: { title: null, steps: [{ id: 'a', content: 'A', status: 'pending' }, { id: 'b', content: 'B', status: 'review' }] }, facts: null })).toContain('## Next step\nB')
    expect(composeHandoff({ plan: { title: null, steps: [{ id: 'a', content: 'A', status: 'completed' }, { id: 'b', content: 'B', status: 'blocked' }] }, facts: null })).toContain('## Next step\nEvery open step is blocked')
    // A first-format plan (no ids, no helpers) reads as before.
    expect(composeHandoff({ plan: { title: null, steps: [{ content: 'Old', status: 'completed' }] }, facts: null })).toContain('- [x] Old\n')
  })

  it('reads the last exchange and a decision the person has not answered', () => {
    expect(endsWithDecision('Which one?\n\n```options\n["A", "B"]\n```')).toBe(true)
    expect(endsWithDecision('```options\n["A", "B"]\n```\n\nThen I continue.')).toBe(false)
    const messages = [
      { id: '1', role: 'user', content: 'go', delivery_status: null },
      { id: '2', role: 'assistant', content: 'Which one?\n\n```options\n["A", "B"]\n```', delivery_status: null },
    ] as never
    expect(lastExchangeOf(messages)).toEqual({ person: 'go', agent: 'Which one?\n\n```options\n["A", "B"]\n```', pendingDecision: true })
    // The person answered: no reply after it yet.
    expect(lastExchangeOf([...(messages as unknown as unknown[]), { id: '3', role: 'user', content: 'A', delivery_status: null }] as never)).toEqual({ person: 'A', agent: null, pendingDecision: false })
    const text = composeHandoff({ plan: null, facts: null, note: 'n', openQuestions: ['q1'], lastExchange: { person: 'p', agent: 'x'.repeat(5_000) + 'END', pendingDecision: false } })
    expect(text).toContain('## Open questions\n- q1')
    expect(text).toContain('[earlier part omitted]')
    expect(text).toContain('END')
  })
})
