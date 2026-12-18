import { describe, expect, it, vi } from 'vitest'
import {
  IntentConflictError,
  IntentNotFoundError,
  IntentTransitionError,
  IntentUnavailableError,
  IntentValidationError,
  createFlowService,
  transition,
  type IntentEffectsStore,
  type IntentPorts,
  type IntentRepository,
  type IntentSession,
  type IntentSettlementEffect,
} from '..'
import { AUTO_RETURN_RECHECK_LIMIT } from '../application'

const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const FROZEN = 'c'.repeat(40)

/** In-memory repository honouring the port contract (unique open Intent per conversation). */
function memoryRepository(): IntentRepository & { rows: Map<string, IntentSession> } {
  const rows = new Map<string, IntentSession>()
  const open = (conversationId: string) => [...rows.values()].find((row) => row.conversationId === conversationId && (row.state === 'active' || row.state === 'paused')) ?? null
  return {
    rows,
    insert(session) {
      if (rows.has(session.id) || open(session.conversationId)) throw new IntentConflictError('flow_already_open', 'open', open(session.conversationId)?.id ?? session.id)
      rows.set(session.id, { ...session })
    },
    save(session) {
      if (!rows.has(session.id)) throw new Error('missing')
      rows.set(session.id, { ...session })
    },
    get: (id) => (rows.has(id) ? { ...rows.get(id)! } : null),
    findOpenByConversation: (conversationId) => open(conversationId),
    latestByConversation: (conversationId) => [...rows.values()].filter((row) => row.conversationId === conversationId).at(-1) ?? null,
    listUnsettled: () => [...rows.values()].filter((row) => row.state === 'active' || row.state === 'paused' || row.step !== null),
    listHandedOff: () => [...rows.values()].filter((row) => row.state === 'handed_off'),
    findByDelivery: (deliveryId) => [...rows.values()].find((row) => row.deliveryId === deliveryId) ?? null,
    lastRepositoryId: () => [...rows.values()].filter((row) => row.repositoryId).at(-1)?.repositoryId ?? null,
  }
}

/** In-memory `flow_effects` honouring INSERT OR IGNORE. */
export function memoryEffects(): IntentEffectsStore & { rows: Map<string, IntentSettlementEffect> } {
  const rows = new Map<string, IntentSettlementEffect>()
  return {
    rows,
    enqueue(effects) { for (const effect of effects) if (!rows.has(effect.key)) rows.set(effect.key, { ...effect }) },
    list: (flowId) => [...rows.values()].filter((row) => row.flowId === flowId).sort((a, b) => a.seq - b.seq).map((row) => ({ ...row })),
    save(effect) { rows.set(effect.key, { ...effect }) },
    pendingFlowIds: () => [...new Set([...rows.values()].filter((row) => row.status === 'pending').map((row) => row.flowId))],
  }
}

function setup(overrides: Partial<IntentPorts> = {}) {
  const timeShift = { ms: 0 }
  const repository = memoryRepository()
  let clock = 0
  let ids = 0
  const existingSpec = { id: 12, title: 'Calmer onboarding', description: '## Acceptance criteria\n- [ ] Progress rail\n\n---\n\n## Contract Layer\n\nInputs: none', status: 'todo', nonGoals: ['No analytics'], repositoryIds: [] as string[], addenda: '' }
  const tickets = {
    createPlaceholder: vi.fn(() => 7), setFlowState: vi.fn(), deletePlaceholder: vi.fn(), markDelivered: vi.fn(), reopen: vi.fn(),
    read: vi.fn((_ticketId: number) => ({ title: 'Try a kanban board', description: 'Try a kanban board', status: 'on_review' })),
    inspectExisting: vi.fn((_ticketId: number): ReturnType<IntentPorts['tickets']['inspectExisting']> => ({ spec: existingSpec, blocker: null })),
    adoptExisting: vi.fn((_input: { ticketId: number; flowId: string; conversationId: string; startedAt: string }) => existingSpec),
    restoreExisting: vi.fn(),
    preserveOriginal: vi.fn(),
    applyAddenda: vi.fn(),
  }
  const effects = memoryEffects()
  const jira = {
    connected: vi.fn(() => true),
    enqueueCreate: vi.fn((): 'enqueued' | 'already_linked' | 'inactive' | 'failed' => 'enqueued'),
    linked: vi.fn(() => true),
    enqueueReview: vi.fn(),
    enqueueUpdate: vi.fn((): 'enqueued' | 'not_linked' | 'inactive' | 'failed' => 'enqueued'),
  }
  const publication = {
    deliveryState: vi.fn(() => ({ delivered: true }) as { delivered: boolean } | null),
    derivedChange: vi.fn(async () => ({ changeName: 'kanban-board', proposal: '## Why\nBoard', design: '## Blast radius\n- a.ts', diffstat: ' a.ts | 3 +++' })),
    conversationSummary: vi.fn(() => '---\ntranscriptTurns: 1\n---\n'),
    rewriteSpec: vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
    jira,
  }
  const worktrees = {
    reserve: vi.fn(async ({ flowId, ticketId }: { flowId: string; ticketId: number }) => ({ branch: `feat/${ticketId}-idea`, worktreePath: `/wt/${flowId}/ticket-${ticketId}`, baseSha: BASE, headSha: HEAD })),
    release: vi.fn(async () => {}),
    freeze: vi.fn(async () => ({ headSha: FROZEN })),
    exists: vi.fn(() => true),
    diff: vi.fn(async () => ({ branch: 'feat/7-idea', baseSha: BASE, headSha: HEAD, files: [{ path: 'a.ts', status: 'added' as const, additions: 3, deletions: 0 }], totals: { files: 1, additions: 3, deletions: 0 } })),
  }
  let generation = 0
  const agent = {
    assertReady: vi.fn(async () => {}),
    // A resume opens a new Core session generation (a closed one never takes a turn).
    open: vi.fn(async ({ flowId, renew }: { flowId: string; renew?: boolean }) => ({ coreSessionId: renew ? `flow:${flowId}:r${++generation}` : `flow:${flowId}` })),
    close: vi.fn(async () => {}),
    launchEngine: vi.fn((_conversationId: string): { aiEngine?: string; model?: string; reasoningEffort?: string } | null => null),
  }
  const processes = { stop: vi.fn(async (_input: { flowId: string; conversationId: string }) => {}) }
  // The real launcher adopts inside delivery's transaction; the fake mirrors that commit.
  const rails = {
    launch: vi.fn(async ({ flowId, railIndex }: { flowId: string; railIndex: number }) => {
      const current = repository.get(flowId)!
      repository.save(transition(current, { type: 'handed-off', railIndex, deliveryId: 'delivery-1', headSha: current.headSha!, now: 't-adopt' }).session)
      return { loopRunIds: ['run-1'], deliveryId: 'delivery-1' }
    }),
    stoppedDelivery: vi.fn((_deliveryId: string) => ({
      railIndex: 2,
      options: { aiEngine: 'claude', model: 'sonnet' },
      findings: { reason: 'review' as const, summary: 'Two gaps remain', issues: ['Tag the tests with [spec:fx/toggles]', 'Test the Options screen'], issuesOmitted: 0, score: 58, failingChecks: [] },
    }) as ReturnType<IntentPorts['rails']['stoppedDelivery']>),
    // The real binding runs `commit` inside delivery's ledger transaction.
    returnWorktree: vi.fn((input: { deliveryId: string; worktreePath: string; detail: string; commit: () => void }) => { input.commit() }),
  }
  const usage = { costSoFar: vi.fn(() => ({ costUsd: 1.25, turns: 3, unpricedTurns: 1, tokensIn: 100, tokensOut: 50 })) }
  const notifier = { changed: vi.fn() }
  const availability = vi.fn(async () => ({ available: true, reason: 'ok', missing: [] as string[] }))
  const ports: IntentPorts = {
    repository, tickets, worktrees, agent, processes, rails, usage, notifier, effects, publication,
    clock: { now: () => new Date(Date.parse('2026-10-21T10:00:00.000Z') + 1000 * clock++ + timeShift.ms).toISOString() },
    ids: () => `flow-${++ids}`,
    availability,
    ...overrides,
  }
  const warn = vi.fn()
  return { service: createFlowService(ports, { warn }), ports, repository, tickets, worktrees, agent, processes, rails, usage, notifier, availability, warn, effects, publication, jira, timeShift }
}

const startInput = { conversationId: 'conv-1', idea: 'Try a kanban board\nwith drag and drop' }

describe('startFlow', () => {
  it('creates the spec, reserves the worktree, persists active and opens the session', async () => {
    const { service, tickets, worktrees, agent, notifier, repository } = setup()
    const flow = await service.startFlow(startInput)
    expect(flow).toMatchObject({ id: 'flow-1', state: 'active', step: null, ticketId: 7, branch: 'feat/7-idea', worktreePath: '/wt/flow-1/ticket-7', baseSha: BASE, headSha: HEAD, coreSessionId: 'flow:flow-1' })
    expect(tickets.createPlaceholder).toHaveBeenCalledWith(expect.objectContaining({ flowId: 'flow-1', conversationId: 'conv-1', title: 'Try a kanban board', description: startInput.idea }))
    expect(worktrees.reserve).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7 })
    expect(agent.open).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', worktreePath: '/wt/flow-1/ticket-7' })
    expect(notifier.changed.mock.calls.map(([session]) => session.step)).toEqual(['start:ticket', 'start:worktree', 'start:session', null])
    expect(repository.get('flow-1')).toEqual(flow)
  })

  it('starts from an intent: the placeholder carries it and the first turn is seeded with it', async () => {
    const { service, tickets } = setup()
    const intent = { problem: 'Boards are hard to scan', outcome: 'A kanban board', successSignals: [], affects: [], constraints: [], openQuestions: [] }
    tickets.read.mockImplementation(() => ({ title: 'Boards are hard to scan', description: 'Boards are hard to scan', status: 'in_progress', intent: '## Intent (source of truth)\n\n### Problem\n\nBoards are hard to scan' }))
    const flow = await service.startFlow({ ...startInput, idea: 'Boards are hard to scan', intent })
    expect(tickets.createPlaceholder).toHaveBeenCalledWith(expect.objectContaining({ intent, description: 'Boards are hard to scan' }))
    expect(flow.returnBriefing).toContain('[Intent session started from an intent')
    expect(flow.returnBriefing).toContain('### Problem\n\nBoards are hard to scan')
  })

  it('a seeded start opens with an automatic turn; a free idea waits for the person', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), startOpeningTurn: vi.fn(async () => {}) }
    const seeded = setup({ conversation })
    const intent = { problem: 'Boards are hard to scan', outcome: 'A kanban board', successSignals: [], affects: [], constraints: [], openQuestions: [] }
    seeded.tickets.read.mockImplementation(() => ({ title: 'Boards', description: 'Boards', status: 'in_progress', intent: '## Intent\n\nBoards are hard to scan', nonGoals: [], addenda: '' }))
    const flow = await seeded.service.startFlow({ ...startInput, idea: 'Boards are hard to scan', intent })
    expect(conversation.startOpeningTurn).toHaveBeenCalledWith({ conversationId: startInput.conversationId, flowId: flow.id })

    const free = setup({ conversation: { ...conversation, startOpeningTurn: vi.fn(async () => {}) } })
    await free.service.startFlow(startInput)
    expect(free.ports.conversation!.startOpeningTurn).not.toHaveBeenCalled()
  })

  it('a free idea without an intent seeds nothing', async () => {
    const { service, tickets } = setup()
    const flow = await service.startFlow(startInput)
    expect(tickets.createPlaceholder.mock.calls[0][0]).not.toHaveProperty('intent')
    expect(flow.returnBriefing ?? null).toBeNull()
  })

  it('is idempotent by flowId and allows one open Intent per conversation', async () => {
    const { service, tickets } = setup()
    const first = await service.startFlow({ ...startInput, flowId: 'client-id' })
    await expect(service.startFlow({ ...startInput, flowId: 'client-id' })).resolves.toEqual(first)
    expect(tickets.createPlaceholder).toHaveBeenCalledTimes(1)
    await expect(service.startFlow(startInput)).rejects.toMatchObject({ code: 'flow_already_open', flowId: 'client-id' })
    await expect(service.startFlow({ conversationId: 'conv-2', idea: 'x', flowId: 'client-id' })).rejects.toMatchObject({ code: 'flow_id_conflict' })
  })

  it('serializes concurrent starts of one conversation', async () => {
    const { service } = setup()
    const results = await Promise.allSettled([service.startFlow(startInput), service.startFlow(startInput)])
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('refuses without the Core capabilities and before any effect', async () => {
    const { service, tickets, availability } = setup()
    availability.mockResolvedValueOnce({ available: false, reason: 'Intent needs a Core that advertises flowSessions', missing: ['flowSessions'] })
    const error = await service.startFlow(startInput).catch((caught) => caught)
    expect(error).toBeInstanceOf(IntentUnavailableError)
    expect(error).toMatchObject({ code: 'feature_unavailable', missing: ['flowSessions'] })
    expect(tickets.createPlaceholder).not.toHaveBeenCalled()
  })

  it('refuses a conversation that cannot run Intent before any effect', async () => {
    const { service, tickets, agent } = setup()
    agent.assertReady.mockRejectedValueOnce(new IntentValidationError('conversation_not_pinned', 'Pin the mission'))
    await expect(service.startFlow(startInput)).rejects.toMatchObject({ code: 'conversation_not_pinned' })
    expect(tickets.createPlaceholder).not.toHaveBeenCalled()
  })

  it.each([
    ['', 'idea', 'idea_required'],
    ['conv', 'x'.repeat(20_001), 'idea_too_long'],
  ])('validates input (%s)', async (conversationId, idea, code) => {
    const { service } = setup()
    await expect(service.startFlow({ conversationId: conversationId || ' ', idea: conversationId ? idea : '' })).rejects.toBeInstanceOf(IntentValidationError)
    await expect(service.startFlow({ conversationId: 'c', idea, ...(code === 'idea_required' ? { flowId: 'bad id!' } : {}) })).rejects.toBeInstanceOf(IntentValidationError)
  })

  it('compensates when the placeholder spec cannot be written', async () => {
    const { service, tickets, worktrees, repository } = setup()
    tickets.createPlaceholder.mockImplementationOnce(() => { throw new Error('store locked') })
    await expect(service.startFlow(startInput)).rejects.toThrow('store locked')
    expect(worktrees.release).not.toHaveBeenCalled()
    expect(tickets.deletePlaceholder).not.toHaveBeenCalled()
    expect(repository.get('flow-1')).toMatchObject({ state: 'discarded', step: null })
  })

  it('compensates when the worktree cannot be reserved', async () => {
    const { service, tickets, worktrees, repository } = setup()
    worktrees.reserve.mockRejectedValueOnce(new Error('git worktree add failed'))
    await expect(service.startFlow(startInput)).rejects.toThrow('git worktree add failed')
    expect(worktrees.release).toHaveBeenCalledWith({ flowId: 'flow-1', ticketId: 7, worktreePath: null, branch: null })
    expect(tickets.deletePlaceholder).toHaveBeenCalledWith(7)
    expect(repository.get('flow-1')?.state).toBe('discarded')
  })

  it('compensates when the agent session cannot open, and frees the conversation', async () => {
    const { service, tickets, worktrees, agent, repository } = setup()
    agent.open.mockRejectedValueOnce(new IntentUnavailableError('no driver'))
    await expect(service.startFlow(startInput)).rejects.toBeInstanceOf(IntentUnavailableError)
    expect(worktrees.release).toHaveBeenCalledWith({ flowId: 'flow-1', ticketId: 7, worktreePath: '/wt/flow-1/ticket-7', branch: 'feat/7-idea' })
    expect(tickets.deletePlaceholder).toHaveBeenCalledWith(7)
    expect(repository.findOpenByConversation('conv-1')).toBeNull()
    await expect(service.startFlow(startInput)).resolves.toMatchObject({ id: 'flow-2', state: 'active' })
  })

  it('keeps the row for review when compensation cannot remove the worktree', async () => {
    const { service, worktrees, agent, repository, warn } = setup()
    agent.open.mockRejectedValueOnce(new Error('boom'))
    worktrees.release.mockRejectedValueOnce(new Error('worktree busy'))
    await expect(service.startFlow(startInput)).rejects.toThrow('boom')
    expect(repository.get('flow-1')?.state).toBe('needs-review')
    expect(warn).toHaveBeenCalled()
  })

  it('closes a needs-review Intent keeping its branch: nothing is released, the history says it left', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postBoundary: vi.fn() }
    const { service, worktrees, agent, repository, tickets } = setup({ conversation })
    agent.open.mockRejectedValueOnce(new Error('boom'))
    worktrees.release.mockRejectedValueOnce(new Error('worktree busy'))
    await expect(service.startFlow(startInput)).rejects.toThrow('boom')
    worktrees.release.mockClear()
    // The worktree survived: the panel still reads what it holds.
    await expect(service.diffSummary('flow-1')).resolves.toMatchObject({ totals: { files: 1 } })
    const closed = await service.closeFlow('flow-1')
    expect(closed).toMatchObject({ state: 'closed', branch: 'feat/7-idea' })
    expect(repository.get('flow-1')?.state).toBe('closed')
    expect(worktrees.release).not.toHaveBeenCalled()
    expect(tickets.deletePlaceholder).not.toHaveBeenCalled()
    expect(tickets.setFlowState).toHaveBeenLastCalledWith(7, 'closed')
    expect(conversation.postBoundary).toHaveBeenLastCalledWith({ conversationId: 'conv-1', flowId: 'flow-1', event: 'left', reason: 'closed', branch: 'feat/7-idea' })
    // Idempotent: a second close changes nothing and posts nothing.
    await service.closeFlow('flow-1')
    expect(conversation.postBoundary).toHaveBeenCalledTimes(1)
  })

  it('refuses to close an open Intent (that is a discard)', async () => {
    const { service } = setup()
    await service.startFlow(startInput)
    await expect(service.closeFlow('flow-1')).rejects.toBeInstanceOf(IntentTransitionError)
  })
})

describe('startFlow in a workspace / multi-repository project', () => {
  const members = (...list: Array<{ id: string; kind: 'git' | 'folder'; isPrimary?: boolean; available?: boolean }>) => ({
    list: () => list.map((member) => ({ name: member.id, isPrimary: false, ...member })),
  })

  it('a single-repository project is never triaged (no repository on the Intent, the spec or the worktree)', async () => {
    const { service, tickets, worktrees } = setup({ repositories: members({ id: 'primary', kind: 'git', isPrimary: true }) })
    const flow = await service.startFlow(startInput)
    expect(flow.repositoryId).toBeUndefined()
    expect(tickets.createPlaceholder.mock.calls[0]![0]).not.toHaveProperty('repositoryIds')
    expect(worktrees.reserve).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7 })
  })

  it('runs in the chosen Git member: persisted on the Intent, the placeholder spec, the worktree, the freeze and the hand-off', async () => {
    const { service, tickets, worktrees, rails, repository } = setup({
      repositories: members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'web', kind: 'git' }, { id: 'api', kind: 'git' }),
    })
    const flow = await service.startFlow({ ...startInput, repositoryId: 'api' })
    expect(flow.repositoryId).toBe('api')
    expect(repository.get(flow.id)?.repositoryId).toBe('api')
    expect(tickets.createPlaceholder).toHaveBeenCalledWith(expect.objectContaining({ repositoryIds: ['api'] }))
    expect(worktrees.reserve).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7, repositoryId: 'api' })
    await service.handOffFlow({ flowId: flow.id, railIndex: 1 })
    expect(worktrees.freeze).toHaveBeenCalledWith(expect.objectContaining({ repositoryId: 'api' }))
    expect(rails.launch).toHaveBeenCalledWith(expect.objectContaining({ repositoryId: 'api' }))
    await service.diffSummary(flow.id)
    expect(worktrees.diff).toHaveBeenCalledWith(expect.objectContaining({ repositoryId: 'api' }))
  })

  it('defaults to the only Git member of a workspace and releases there on discard', async () => {
    const { service, worktrees } = setup({ repositories: members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'app', kind: 'git' }) })
    const flow = await service.startFlow(startInput)
    expect(flow.repositoryId).toBe('app')
    await service.discardFlow(flow.id)
    expect(worktrees.release).toHaveBeenCalledWith(expect.objectContaining({ repositoryId: 'app' }))
  })

  it('choosing the primary keeps the pre-workspace behaviour', async () => {
    const { service, worktrees } = setup({ repositories: members({ id: 'core', kind: 'git', isPrimary: true }, { id: 'docs', kind: 'git' }) })
    const flow = await service.startFlow({ ...startInput, repositoryId: 'core' })
    expect(flow.repositoryId).toBeUndefined()
    expect(worktrees.reserve).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7 })
  })

  // Nobody named a repository in a workspace with several Git members: it is not asked, as Implement
  // never asks. The project's last Intent repository, else the first Git member.
  it('[spec:intent-repository-default/no-one-named-a-repository] runs where the last Intent ran, else in the first Git member, without asking', async () => {
    const workspace = members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'web', kind: 'git' }, { id: 'api', kind: 'git' })
    const { service, repository } = setup({ repositories: workspace })
    expect(service.defaultRepository()).toEqual({ repositoryId: 'web' })
    expect(await service.startFlow(startInput)).toMatchObject({ repositoryId: 'web' })
    repository.rows.set('earlier', { ...repository.rows.get('flow-1')!, id: 'earlier', conversationId: 'other', state: 'discarded', repositoryId: 'api' })
    expect(service.defaultRepository()).toEqual({ repositoryId: 'api' })
    // A Git primary is the default whatever the history says.
    const gitPrimary = setup({ repositories: members({ id: 'main', kind: 'git', isPrimary: true }, { id: 'api', kind: 'git' }) })
    gitPrimary.repository.rows.set('earlier', { ...repository.rows.get('flow-1')!, id: 'earlier', conversationId: 'other', state: 'discarded', repositoryId: 'api' })
    expect(gitPrimary.service.defaultRepository()).toEqual({ repositoryId: 'main' })
  })

  it('refuses before any effect: a folder, an unknown id, no Git at all', async () => {
    const cases: Array<[ReturnType<typeof members>, string | undefined, string]> = [
      [members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'web', kind: 'git' }), 'workspace', 'flow_repository_not_git'],
      [members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'web', kind: 'git' }), 'nope', 'flow_repository_unknown'],
      [members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'notes', kind: 'folder' }), undefined, 'flow_repository_not_git'],
      [members({ id: 'workspace', kind: 'folder', isPrimary: true }, { id: 'web', kind: 'git', available: false }), 'web', 'flow_repository_not_git'],
    ]
    for (const [repositories, repositoryId, code] of cases) {
      const { service, tickets, worktrees, repository } = setup({ repositories })
      const error = await service.startFlow({ ...startInput, ...(repositoryId ? { repositoryId } : {}) }).catch((caught) => caught)
      expect(error).toBeInstanceOf(IntentValidationError)
      expect(error).toMatchObject({ code })
      expect(tickets.createPlaceholder).not.toHaveBeenCalled()
      expect(worktrees.reserve).not.toHaveBeenCalled()
      expect(repository.rows.size).toBe(0)
    }
  })
})

describe('pause, resume and discard', () => {
  it('pauses (closing the session) and resumes (reopening it), idempotently', async () => {
    const { service, agent, tickets } = setup()
    await service.startFlow(startInput)
    const paused = await service.pauseFlow('flow-1')
    expect(paused).toMatchObject({ state: 'paused', coreSessionId: null })
    expect(agent.close).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', coreSessionId: 'flow:flow-1' })
    expect(tickets.setFlowState).toHaveBeenLastCalledWith(7, 'paused')
    await expect(service.pauseFlow('flow-1')).resolves.toEqual(paused)
    expect(agent.close).toHaveBeenCalledTimes(1)
    const resumed = await service.resumeFlow('flow-1')
    // The paused session was closed in Core: resuming opens a NEW session.
    expect(resumed).toMatchObject({ state: 'active', coreSessionId: 'flow:flow-1:r1' })
    expect(agent.open).toHaveBeenLastCalledWith(expect.objectContaining({ renew: true }))
    expect(tickets.setFlowState).toHaveBeenLastCalledWith(7, 'active')
    await expect(service.resumeFlow('flow-1')).resolves.toEqual(resumed)
    expect(agent.open).toHaveBeenCalledTimes(2)
  })

  it('stops the Intent apps before closing the session on pause, discard and hand-off', async () => {
    const order: string[] = []
    const ctx = setup()
    ctx.processes.stop.mockImplementation(async () => { order.push('stop') })
    ctx.agent.close.mockImplementation(async () => { order.push('close') })
    ctx.worktrees.release.mockImplementation(async () => { order.push('release') })
    ctx.worktrees.freeze.mockImplementation(async () => { order.push('freeze'); return { headSha: FROZEN } })
    await ctx.service.startFlow(startInput)
    await ctx.service.pauseFlow('flow-1')
    expect(ctx.processes.stop).toHaveBeenLastCalledWith({ flowId: 'flow-1', conversationId: 'conv-1' })
    expect(order).toEqual(['stop', 'close'])
    await ctx.service.resumeFlow('flow-1')
    order.length = 0
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    expect(order).toEqual(['stop', 'close', 'freeze'])

    const other = setup()
    other.processes.stop.mockImplementation(async () => { order.push('stop') })
    other.worktrees.release.mockImplementation(async () => { order.push('release') })
    await other.service.startFlow(startInput)
    order.length = 0
    await other.service.discardFlow('flow-1')
    expect(order).toEqual(['stop', 'release'])
  })

  it('a failing app stop never blocks pause or discard', async () => {
    const { service, processes, warn, worktrees } = setup()
    await service.startFlow(startInput)
    processes.stop.mockRejectedValue(new Error('kill failed'))
    await expect(service.pauseFlow('flow-1')).resolves.toMatchObject({ state: 'paused' })
    await expect(service.discardFlow('flow-1')).resolves.toMatchObject({ state: 'discarded' })
    expect(worktrees.release).toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stopProcesses failed'))
  })

  it('a failing label update never blocks pause', async () => {
    const { service, tickets, warn } = setup()
    await service.startFlow(startInput)
    tickets.setFlowState.mockImplementationOnce(() => { throw new Error('store locked') })
    await expect(service.pauseFlow('flow-1')).resolves.toMatchObject({ state: 'paused' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('setTicketFlowState failed'))
  })

  it('refuses to resume when the worktree disappeared or Intent became unavailable', async () => {
    const { service, worktrees, availability } = setup()
    await service.startFlow(startInput)
    await service.pauseFlow('flow-1')
    worktrees.exists.mockReturnValueOnce(false)
    await expect(service.resumeFlow('flow-1')).rejects.toMatchObject({ code: 'flow_worktree_missing' })
    availability.mockResolvedValueOnce({ available: false, reason: 'no', missing: ['deriveChange'] })
    await expect(service.resumeFlow('flow-1')).rejects.toBeInstanceOf(IntentUnavailableError)
  })

  it('discards: closes the session, releases the worktree, deletes the spec', async () => {
    const { service, agent, worktrees, tickets } = setup()
    await service.startFlow(startInput)
    const discarded = await service.discardFlow('flow-1')
    expect(discarded.state).toBe('discarded')
    expect(agent.close).toHaveBeenCalled()
    expect(worktrees.release).toHaveBeenCalledWith({ flowId: 'flow-1', ticketId: 7, worktreePath: '/wt/flow-1/ticket-7', branch: 'feat/7-idea' })
    expect(tickets.deletePlaceholder).toHaveBeenCalledWith(7)
    await expect(service.discardFlow('flow-1')).resolves.toEqual(discarded)
    expect(worktrees.release).toHaveBeenCalledTimes(1)
  })

  it('keeps an open (paused) Intent when the worktree cannot be released', async () => {
    const { service, worktrees, repository } = setup()
    await service.startFlow(startInput)
    worktrees.release.mockRejectedValueOnce(new Error('busy'))
    await expect(service.discardFlow('flow-1')).rejects.toThrow('busy')
    expect(repository.get('flow-1')).toMatchObject({ state: 'paused', coreSessionId: null })
  })

  it('reports unknown flows', async () => {
    const { service } = setup()
    await expect(service.pauseFlow('nope')).rejects.toBeInstanceOf(IntentNotFoundError)
    expect(() => service.getFlow('nope')).toThrow(IntentNotFoundError)
  })
})

describe('delegated steps of an Intent', () => {
  it('a hand-off gives up a spec sync still running before it looks for open steps: only work of the orchestrator holds it', async () => {
    let syncOpen = true
    const order: string[] = []
    const delegatedSteps = {
      stop: vi.fn(async (_input: { flowId: string }) => {}),
      stopSpecSync: vi.fn(async (_input: { flowId: string }) => { order.push('stop-sync'); syncOpen = false }),
      open: vi.fn((_input: { flowId: string }) => { order.push('open'); return syncOpen }),
    }
    const { service, rails } = setup({ delegatedSteps })
    await service.startFlow(startInput)
    await expect(service.handOffFlow({ flowId: 'flow-1', railIndex: 0 })).resolves.toMatchObject({ flow: { state: 'handed_off' } })
    expect(delegatedSteps.stopSpecSync).toHaveBeenCalledWith({ flowId: 'flow-1' })
    expect(order).toEqual(['stop-sync', 'open'])
    expect(rails.launch).toHaveBeenCalled()
  })

  it('a spec sync that cannot be stopped never fails the hand-off by itself', async () => {
    const delegatedSteps = { stop: vi.fn(async () => {}), stopSpecSync: vi.fn(async () => { throw new Error('store busy') }), open: vi.fn(() => false) }
    const { service } = setup({ delegatedSteps })
    await service.startFlow(startInput)
    await expect(service.handOffFlow({ flowId: 'flow-1', railIndex: 0 })).resolves.toMatchObject({ flow: { state: 'handed_off' } })
  })

  it('pause and discard stop them (best effort); a hand-off waits while any is open', async () => {
    const delegatedSteps = { stop: vi.fn(async (_input: { flowId: string }) => {}), open: vi.fn((_input: { flowId: string }) => true) }
    const { service, worktrees, rails } = setup({ delegatedSteps })
    await service.startFlow(startInput)
    await expect(service.handOffFlow({ flowId: 'flow-1', railIndex: 0 })).rejects.toMatchObject({ code: 'flow_steps_running' })
    expect(worktrees.freeze).not.toHaveBeenCalled()
    expect(rails.launch).not.toHaveBeenCalled()
    delegatedSteps.stop.mockRejectedValueOnce(new Error('step store busy'))
    await expect(service.pauseFlow('flow-1')).resolves.toMatchObject({ state: 'paused' })
    expect(delegatedSteps.stop).toHaveBeenCalledWith({ flowId: 'flow-1' })
    await service.discardFlow('flow-1')
    expect(delegatedSteps.stop).toHaveBeenCalledTimes(2)
    // No open step: the hand-off goes ahead.
    const next = setup({ delegatedSteps: { stop: vi.fn(async () => {}), open: vi.fn(() => false) } })
    await next.service.startFlow(startInput)
    await expect(next.service.handOffFlow({ flowId: 'flow-1', railIndex: 0 })).resolves.toMatchObject({ flow: { state: 'handed_off' } })
  })
})

describe('handOffFlow', () => {
  it('closes the session, freezes HEAD and lets the rail adopt the worktree', async () => {
    const { service, agent, worktrees, rails, notifier } = setup()
    await service.startFlow(startInput)
    const result = await service.handOffFlow({ flowId: 'flow-1', railIndex: 2, options: { loopId: 'factory:flow-spec' } })
    expect(agent.close).toHaveBeenCalled()
    expect(worktrees.freeze).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7, worktreePath: '/wt/flow-1/ticket-7', baseSha: BASE, allowedChanges: [], branch: 'feat/7-idea' })
    expect(rails.launch).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 7, railIndex: 2, options: { loopId: 'factory:flow-spec' } })
    expect(result).toMatchObject({ loopRunIds: ['run-1'], deliveryId: 'delivery-1', flow: { state: 'handed_off', railIndex: 2, headSha: FROZEN, step: null } })
    expect(notifier.changed).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'handed_off' }))
    // Idempotent: the same rail returns the recorded hand-off; another rail conflicts.
    await expect(service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })).resolves.toMatchObject({ flow: { state: 'handed_off' }, loopRunIds: [] })
    await expect(service.handOffFlow({ flowId: 'flow-1', railIndex: 3 })).rejects.toMatchObject({ code: 'flow_already_handed_off' })
    await expect(service.discardFlow('flow-1')).rejects.toBeInstanceOf(IntentTransitionError)
  })

  it('asked for the mission engine (an MCP client), runs on the Intent conversation\'s engine; an explicit engine or no flag keeps the given options', async () => {
    const ctx = setup()
    ctx.agent.launchEngine.mockReturnValue({ aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'medium' })
    await ctx.service.startFlow(startInput)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2, options: { loopId: 'factory:flow-spec', reasoningEffort: 'high' }, missionEngine: true })
    expect(ctx.agent.launchEngine).toHaveBeenCalledWith('conv-1')
    expect(ctx.rails.launch).toHaveBeenCalledWith(expect.objectContaining({ options: { loopId: 'factory:flow-spec', aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'high' } }))

    const plain = setup()
    plain.agent.launchEngine.mockReturnValue({ aiEngine: 'codex' })
    await plain.service.startFlow(startInput)
    await plain.service.handOffFlow({ flowId: 'flow-1', railIndex: 2, options: { aiEngine: 'claude' }, missionEngine: true })
    expect(plain.rails.launch).toHaveBeenCalledWith(expect.objectContaining({ options: { aiEngine: 'claude' } }))
  })

  it.each([
    ['freeze', (ctx: ReturnType<typeof setup>) => ctx.worktrees.freeze.mockRejectedValueOnce(new IntentConflictError('flow_freeze_failed', 'dirty'))],
    ['launch', (ctx: ReturnType<typeof setup>) => ctx.rails.launch.mockRejectedValueOnce(new Error('rail busy'))],
    ['adoption', (ctx: ReturnType<typeof setup>) => ctx.rails.launch.mockResolvedValueOnce({ loopRunIds: [], deliveryId: null })],
  ])('reverts to paused when the %s step fails', async (_step, arrange) => {
    const ctx = setup()
    await ctx.service.startFlow(startInput)
    arrange(ctx)
    await expect(ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })).rejects.toThrow()
    expect(ctx.repository.get('flow-1')).toMatchObject({ state: 'paused', step: null, railIndex: null })
    expect(ctx.worktrees.release).not.toHaveBeenCalled()
    expect(ctx.tickets.deletePlaceholder).not.toHaveBeenCalled()
  })

  it('never rolls back a transfer the launch committed', async () => {
    const ctx = setup()
    await ctx.service.startFlow(startInput)
    ctx.rails.launch.mockImplementationOnce(async ({ flowId, railIndex }) => {
      const current = ctx.repository.get(flowId)!
      ctx.repository.save(transition(current, { type: 'handed-off', railIndex, deliveryId: 'd', headSha: current.headSha!, now: 'x' }).session)
      throw new Error('response lost')
    })
    await expect(ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 1 })).rejects.toThrow('response lost')
    expect(ctx.repository.get('flow-1')?.state).toBe('handed_off')
  })

  it('validates the rail index and capability first', async () => {
    const ctx = setup()
    await ctx.service.startFlow(startInput)
    await expect(ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: -1 })).rejects.toBeInstanceOf(IntentValidationError)
    ctx.availability.mockResolvedValueOnce({ available: false, reason: 'no', missing: ['deriveChange'] })
    await expect(ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 1 })).rejects.toBeInstanceOf(IntentUnavailableError)
    expect(ctx.repository.get('flow-1')?.state).toBe('active')
  })

  it('records delivery once handed off', async () => {
    const ctx = setup()
    await ctx.service.startFlow(startInput)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    await expect(ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })).resolves.toMatchObject({ state: 'delivered' })
    expect(ctx.tickets.setFlowState).toHaveBeenLastCalledWith(7, 'delivered')
    await expect(ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })).resolves.toMatchObject({ state: 'delivered' })
  })
})

describe('reconcile', () => {
  it('pauses live Flows, compensates early starts and flags missing worktrees', async () => {
    const ctx = setup()
    const base = { conversationId: 'c', ticketId: 1, branch: 'b', worktreePath: '/wt/x', baseSha: BASE, headSha: HEAD, coreSessionId: 'flow:x', railIndex: null, deliveryId: null, createdAt: 't', updatedAt: 't' }
    ctx.repository.rows.set('live', { ...base, id: 'live', conversationId: 'c1', state: 'active', step: null })
    ctx.repository.rows.set('early', { ...base, id: 'early', conversationId: 'c2', state: 'active', step: 'start:worktree', worktreePath: null, coreSessionId: null })
    ctx.repository.rows.set('gone', { ...base, id: 'gone', conversationId: 'c3', state: 'paused', step: null, worktreePath: '/wt/gone' })
    ctx.repository.rows.set('launching', { ...base, id: 'launching', conversationId: 'c4', state: 'paused', step: 'handoff:launch', railIndex: 1 })
    ctx.repository.rows.set('done', { ...base, id: 'done', conversationId: 'c5', state: 'handed_off', step: null })
    ctx.worktrees.exists.mockImplementation((path: string) => path !== '/wt/gone')
    const changed = await ctx.service.reconcile()
    expect(Object.fromEntries(changed.map((session) => [session.id, session.state]))).toEqual({ live: 'paused', early: 'discarded', gone: 'needs-review', launching: 'paused' })
    expect(ctx.worktrees.release).toHaveBeenCalledWith({ flowId: 'early', ticketId: 1, worktreePath: null, branch: 'b' })
    expect(ctx.repository.get('done')?.state).toBe('handed_off')
    // A second pass changes nothing.
    await expect(ctx.service.reconcile()).resolves.toEqual([])
  })

  it('flags an Intent session whose compensation fails and keeps going', async () => {
    const ctx = setup()
    const base = { ticketId: 1, branch: 'b', worktreePath: null, baseSha: null, headSha: null, coreSessionId: null, railIndex: null, deliveryId: null, createdAt: 't', updatedAt: 't', state: 'active' as const, step: 'start:worktree' as const }
    ctx.repository.rows.set('a', { ...base, id: 'a', conversationId: 'c1' })
    ctx.repository.rows.set('b', { ...base, id: 'b', conversationId: 'c2' })
    ctx.worktrees.release.mockRejectedValueOnce(new Error('locked'))
    const changed = await ctx.service.reconcile()
    expect(changed.map((session) => [session.id, session.state])).toEqual([['a', 'needs-review'], ['b', 'discarded']])
  })
})

describe('read models', () => {
  it('adds the cost breakdown when the usage port offers it, and never fails the billed cost on it', async () => {
    const ctx = setup()
    const flow = await ctx.service.startFlow(startInput)
    const details = vi.fn(() => ({ breakdown: { attributed: { subagentsUsd: 0.8 } }, metrics: { apiCalls: 3 } }))
    Object.assign(ctx.usage, { details })
    expect(ctx.service.costSoFar(flow.id)).toMatchObject({ costUsd: 1.25, breakdown: { attributed: { subagentsUsd: 0.8 } }, metrics: { apiCalls: 3 } })
    expect(details).toHaveBeenCalledWith({ conversationId: 'conv-1', flowId: flow.id, from: flow.createdAt, to: null, billedUsd: 1.25 })
    details.mockImplementation(() => { throw new Error('locked') })
    expect(ctx.service.costSoFar(flow.id)).toEqual({ flowId: flow.id, costUsd: 1.25, turns: 3, unpricedTurns: 1, tokensIn: 100, tokensOut: 50 })
  })

  it('exposes the conversation Intent, the diff and the real cost window', async () => {
    const ctx = setup()
    expect(ctx.service.getByConversation('conv-1')).toBeNull()
    const flow = await ctx.service.startFlow(startInput)
    expect(ctx.service.getByConversation('conv-1')?.id).toBe(flow.id)
    await expect(ctx.service.diffSummary(flow.id)).resolves.toMatchObject({ totals: { files: 1, additions: 3 } })
    expect(ctx.service.costSoFar(flow.id)).toEqual({ flowId: flow.id, costUsd: 1.25, turns: 3, unpricedTurns: 1, tokensIn: 100, tokensOut: 50 })
    expect(ctx.usage.costSoFar).toHaveBeenCalledWith({ conversationId: 'conv-1', from: flow.createdAt, to: null })
    const discarded = await ctx.service.discardFlow(flow.id)
    ctx.service.costSoFar(flow.id)
    expect(ctx.usage.costSoFar).toHaveBeenLastCalledWith({ conversationId: 'conv-1', from: flow.createdAt, to: discarded.updatedAt })
    await expect(ctx.service.diffSummary(flow.id)).resolves.toMatchObject({ files: [] })
    expect(ctx.service.getByConversation('conv-1')?.state).toBe('discarded')
    await expect(ctx.service.availability()).resolves.toMatchObject({ available: true })
  })
})

describe('settlement (arch 4.6)', () => {
  async function delivered(overrides: Partial<IntentPorts> = {}) {
    const ctx = setup(overrides)
    await ctx.service.startFlow(startInput)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    return ctx
  }
  const statuses = (ctx: ReturnType<typeof setup>) => Object.fromEntries(ctx.effects.list('flow-1').map((effect) => [effect.kind, effect.status]))

  it('runs rewrite, Jira create and Jira review in order, once', async () => {
    const ctx = await delivered()
    const order: string[] = []
    ctx.publication.rewriteSpec.mockImplementation(async () => { order.push('rewrite'); return { ok: true } })
    ctx.jira.enqueueCreate.mockImplementation(() => { order.push('create'); return 'enqueued' })
    ctx.jira.enqueueReview.mockImplementation(() => { order.push('review') })
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(order).toEqual(['rewrite', 'create', 'review'])
    expect(statuses(ctx)).toEqual({ 'rewrite-spec': 'done', 'jira-create': 'done', 'jira-review': 'done' })
    expect(ctx.tickets.markDelivered).toHaveBeenCalledWith(7, { openspecChangeName: 'kanban-board' })
    expect(ctx.jira.enqueueCreate).toHaveBeenCalledWith(7, 'flow:flow-1:create')
    expect(ctx.jira.enqueueReview).toHaveBeenCalledWith(7, 'delivery-1')
    const text = ctx.publication.rewriteSpec.mock.calls[0]![0].text
    expect(text).toContain('ALREADY EXISTS')
    expect(text).toContain('## Derived proposal (proposal.md)')
    expect(text).toContain('a.ts | 3 +++')
    // Idempotent: a second delivery signal and replay change nothing.
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.replaySettlement()
    expect(order).toEqual(['rewrite', 'create', 'review'])
    expect(ctx.effects.rows.size).toBe(3)
  })

  it('posts the success card the moment the Intent is delivered and again, in place, once the settlement advanced', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postDeliveredSummary: vi.fn() }
    const diffTotals = vi.fn(async () => ({ files: 4, additions: 120, deletions: 8 }))
    const ctx = await delivered({ conversation })
    Object.assign(ctx.worktrees, { diffTotals })
    ctx.jira.linked.mockReturnValue(false)
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    // First post: right after the delivered transition, every settlement line pending.
    expect(conversation.postDeliveredSummary).toHaveBeenCalledTimes(1)
    expect(conversation.postDeliveredSummary.mock.calls[0]![0]).toMatchObject({
      conversationId: 'conv-1', flowId: 'flow-1', deliveryId: 'delivery-1', ticketId: 7,
      settlement: { specRewrite: 'pending', jiraCreate: 'pending', jiraReview: 'pending' },
      session: expect.objectContaining({ id: 'flow-1', state: 'delivered', branch: 'feat/7-idea' }),
      cost: { costUsd: 1.25, turns: 3, unpricedTurns: 1 },
      diff: { files: 4, additions: 120, deletions: 8 },
      durationMs: expect.any(Number),
    })
    expect(diffTotals).toHaveBeenCalledWith(expect.objectContaining({ baseSha: BASE, headSha: FROZEN }))
    await ctx.service.runSettlement('flow-1')
    // The review transition still waits for the issue link: the card does not.
    expect(statuses(ctx)).toMatchObject({ 'rewrite-spec': 'done', 'jira-create': 'done', 'jira-review': 'pending' })
    // Every settlement walk re-posts (the delivery's own background walk and
    // this explicit one alike): the adapter upserts, so the row stays one.
    const settledPosts = conversation.postDeliveredSummary.mock.calls.length
    expect(settledPosts).toBeGreaterThanOrEqual(2)
    expect(conversation.postDeliveredSummary.mock.calls[settledPosts - 1]![0]).toMatchObject({
      flowId: 'flow-1', settlement: { specRewrite: 'done', jiraCreate: 'done', jiraReview: 'pending' },
    })
    // A repeated delivery signal never posts the first-time card again.
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    expect(conversation.postDeliveredSummary.mock.calls.slice(settledPosts).every((call) => call[0].settlement.specRewrite === 'done')).toBe(true)

    // A failing rewrite still reports: the card shows the spec line as not done.
    const waiting = await delivered({ conversation: { ...conversation, postDeliveredSummary: vi.fn() } })
    waiting.publication.rewriteSpec.mockResolvedValue({ ok: false, error: 'provider down' })
    await waiting.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await waiting.service.runSettlement('flow-1')
    const posts = (waiting.ports.conversation!.postDeliveredSummary as ReturnType<typeof vi.fn>).mock.calls
    expect(posts[0]![0]).toMatchObject({ settlement: { specRewrite: 'pending' }, diff: null })
    expect(posts[posts.length - 1]![0]).toMatchObject({ settlement: { specRewrite: expect.not.stringMatching(/^done$/) } })
  })

  it('skips Jira for a project that is not connected', async () => {
    const ctx = await delivered()
    ctx.jira.connected.mockReturnValue(false)
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(statuses(ctx)).toEqual({ 'rewrite-spec': 'done', 'jira-create': 'skipped', 'jira-review': 'skipped' })
    expect(ctx.jira.enqueueCreate).not.toHaveBeenCalled()
    expect(ctx.jira.enqueueReview).not.toHaveBeenCalled()
  })

  it('keeps the placeholder when the rewrite fails, then still publishes to Jira', async () => {
    const ctx = await delivered()
    ctx.publication.rewriteSpec.mockResolvedValue({ ok: false, error: 'spec-gen exited 1' })
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    // First failure: retry later, later effects wait (order is kept).
    expect(ctx.effects.list('flow-1')[0]).toMatchObject({ status: 'pending', attempts: 1, note: 'rewrite_failed', lastError: 'spec-gen exited 1' })
    expect(ctx.jira.enqueueCreate).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) { ctx.timeShift.ms += 10 * 60_000; await ctx.service.runDueSettlements() }
    expect(statuses(ctx)).toEqual({ 'rewrite-spec': 'failed', 'jira-create': 'done', 'jira-review': 'done' })
    expect(ctx.publication.rewriteSpec).toHaveBeenCalledTimes(3)
    // A failed rewrite never marks the addenda applied: the spec does not describe the work.
    expect(ctx.tickets.applyAddenda).not.toHaveBeenCalled()
    // The delivered label and change name never wait for the rewrite.
    expect(ctx.tickets.markDelivered).toHaveBeenCalledWith(7, { openspecChangeName: 'kanban-board' })
    expect(ctx.service.settlementForDelivery('delivery-1')).toEqual({ specRewrite: 'failed', jiraCreate: 'done', jiraReview: 'done' })
  })

  it('retries while Jira is down and waits for the issue link before the review transition', async () => {
    const ctx = await delivered()
    ctx.jira.enqueueCreate.mockReturnValueOnce('failed')
    ctx.jira.linked.mockReturnValue(false)
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(statuses(ctx)).toEqual({ 'rewrite-spec': 'done', 'jira-create': 'pending', 'jira-review': 'pending' })
    ctx.timeShift.ms += 60_000
    await ctx.service.runDueSettlements()
    expect(statuses(ctx)['jira-create']).toBe('done')
    expect(ctx.effects.list('flow-1')[2]).toMatchObject({ status: 'pending', note: 'awaiting_issue' })
    expect(ctx.jira.enqueueReview).not.toHaveBeenCalled()
    ctx.jira.linked.mockReturnValue(true)
    ctx.timeShift.ms += 10 * 60_000
    await ctx.service.runDueSettlements()
    expect(statuses(ctx)['jira-review']).toBe('done')
    expect(ctx.jira.enqueueReview).toHaveBeenCalledTimes(1)
  })

  it('replays after a restart: a delivery that reached review while down settles, pending effects resume', async () => {
    const ctx = await delivered()
    // Restart: a fresh service over the same rows (nothing was enqueued yet).
    const restarted = createFlowService(portsOf(ctx), { warn: vi.fn() })
    await restarted.replaySettlement()
    await restarted.runSettlement('flow-1')
    expect(ctx.repository.get('flow-1')?.state).toBe('delivered')
    expect(statuses(ctx)).toEqual({ 'rewrite-spec': 'done', 'jira-create': 'done', 'jira-review': 'done' })
  })

  it('observes only Intent deliveries that reached review', async () => {
    const ctx = await delivered()
    ctx.publication.deliveryState.mockReturnValueOnce({ delivered: false })
    await expect(ctx.service.observeDelivery('delivery-1')).resolves.toBeNull()
    await expect(ctx.service.observeDelivery('unknown')).resolves.toBeNull()
    await expect(ctx.service.observeDelivery('delivery-1')).resolves.toMatchObject({ state: 'delivered' })
    // An Intent session with a delivery row never settles from a bare run completion.
    await expect(ctx.service.onRailRunCompleted({ flowId: 'flow-1', runId: 'run-1' })).resolves.toBeNull()
  })

  it('resolves each provider billing into the closing card cost (plan turns kept apart)', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postDeliveredSummary: vi.fn() }
    const ctx = await delivered({ conversation })
    const providers = [
      { provider: 'claude', turns: 2, costUsd: 1.25, estimatedUsd: 0, unpricedTurns: 0, billing: 'unknown' as const, plan: null },
      { provider: 'codex', turns: 1, costUsd: 0, estimatedUsd: 0.3, unpricedTurns: 1, billing: 'unknown' as const, plan: null },
    ]
    ctx.ports.usage.costSoFar = vi.fn(() => ({ costUsd: 1.25, turns: 3, unpricedTurns: 1, tokensIn: 1, tokensOut: 1, providers }))
    ctx.ports.usage.billing = vi.fn(async (provider: string) => provider === 'claude' ? { billing: 'plan' as const, plan: 'max' } : Promise.reject(new Error('down')))
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    expect(conversation.postDeliveredSummary.mock.calls[0]![0].cost).toEqual({
      costUsd: 1.25, turns: 3, unpricedTurns: 1,
      providers: [{ ...providers[0], billing: 'plan', plan: 'max' }, providers[1]],
    })
  })

  it('re-posts the closing card once, later, when a provider billing was still unknown', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postDeliveredSummary: vi.fn() }
      const ctx = await delivered({ conversation })
      const providers = [{ provider: 'claude', turns: 2, costUsd: 1.25, estimatedUsd: 0, unpricedTurns: 0, billing: 'unknown' as const, plan: null }]
      ctx.ports.usage.costSoFar = vi.fn(() => ({ costUsd: 1.25, turns: 2, unpricedTurns: 0, tokensIn: 1, tokensOut: 1, providers }))
      ctx.ports.usage.billing = vi.fn()
        .mockResolvedValueOnce({ billing: 'unknown', plan: null })
        .mockResolvedValue({ billing: 'plan', plan: 'max' })
      ctx.ports.usage.billingRetryMs = 1_000
      await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
      await ctx.service.runSettlement('flow-1')
      const before = conversation.postDeliveredSummary.mock.calls.length
      await vi.advanceTimersByTimeAsync(1_000)
      await vi.waitFor(() => expect(conversation.postDeliveredSummary.mock.calls.length).toBeGreaterThan(before))
      const last = conversation.postDeliveredSummary.mock.calls.at(-1)![0]
      expect(last.cost.providers[0]).toMatchObject({ billing: 'plan', plan: 'max' })
      // Only one retry per Intent, whatever happens next.
      const after = conversation.postDeliveredSummary.mock.calls.length
      await vi.advanceTimersByTimeAsync(5_000)
      expect(conversation.postDeliveredSummary.mock.calls.length).toBe(after)
    } finally { vi.useRealTimers() }
  })

  it('re-posts the closing card of a delivered Intent on every PR change (published, merged), never re-settling', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postDeliveredSummary: vi.fn() }
    const ctx = await delivered({ conversation })
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    const before = conversation.postDeliveredSummary.mock.calls.length
    const effects = ctx.effects.rows.size
    // The PR was published (or merged): the card is re-posted, in place, with
    // the delivery-time duration — not the time since the Intent started.
    await expect(ctx.service.observeDelivery('delivery-1')).resolves.toMatchObject({ state: 'delivered' })
    expect(conversation.postDeliveredSummary.mock.calls.length).toBe(before + 1)
    const last = conversation.postDeliveredSummary.mock.calls[before]![0]
    expect(last).toMatchObject({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    expect(last.durationMs).toBe(Math.max(0, Date.parse(last.session.updatedAt) - Date.parse(last.session.createdAt)) || 0)
    expect(ctx.effects.rows.size).toBe(effects)
    // Another delivery of the same Intent never touches its card.
    await expect(ctx.service.observeDelivery('unknown')).resolves.toBeNull()
    expect(conversation.postDeliveredSummary.mock.calls.length).toBe(before + 1)
  })
})

/** Rebuild the port bag of a setup() context (fresh service, same stores). */
function portsOf(ctx: ReturnType<typeof setup>): IntentPorts {
  return {
    repository: ctx.repository, tickets: ctx.tickets, worktrees: ctx.worktrees, agent: ctx.agent, processes: ctx.processes, rails: ctx.rails, usage: ctx.usage,
    notifier: ctx.notifier, effects: ctx.effects, publication: ctx.publication,
    clock: { now: () => new Date(Date.parse('2026-10-21T11:00:00.000Z') + ctx.timeShift.ms).toISOString() },
    ids: () => 'flow-x', availability: ctx.availability,
  }
}

describe('renewSession (closed Core session, provider switch)', () => {
  it('commits a new, strictly newer session generation for an active Intent only', async () => {
    const ctx = setup()
    const flow = await ctx.service.startFlow(startInput)
    const renewed = await ctx.service.renewSession(flow.id)
    expect(renewed?.coreSessionId).toMatch(/^flow:flow-1:[0-9a-z]+$/)
    expect(ctx.repository.get(flow.id)?.coreSessionId).toBe(renewed!.coreSessionId)
    const again = await ctx.service.renewSession(flow.id)
    expect(again!.coreSessionId).not.toBe(renewed!.coreSessionId)
    expect(ctx.agent.close).not.toHaveBeenCalled()
    await ctx.service.pauseFlow(flow.id)
    await expect(ctx.service.renewSession(flow.id)).resolves.toBeNull()
    await expect(ctx.service.renewSession('missing')).resolves.toBeNull()
  })
})

describe('Back to Intent and Relaunch (Intent → Spec requested changes)', () => {
  async function handedOff(ctx: ReturnType<typeof setup>) {
    const flow = await ctx.service.startFlow(startInput)
    await ctx.service.handOffFlow({ flowId: flow.id, railIndex: 2 })
    return flow
  }

  it('returns the worktree through delivery, reopens the spec and the session, and keeps the review for the next turn', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    ctx.agent.open.mockClear()
    const returned = await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(returned).toMatchObject({ id: flow.id, state: 'active', step: null, deliveryId: 'delivery-1', railIndex: null, worktreePath: '/wt/flow-1/ticket-7', coreSessionId: 'flow:flow-1:r1' })
    expect(ctx.rails.returnWorktree).toHaveBeenCalledWith(expect.objectContaining({ deliveryId: 'delivery-1', worktreePath: '/wt/flow-1/ticket-7' }))
    expect(ctx.tickets.reopen).toHaveBeenCalledWith(7)
    expect(ctx.tickets.setFlowState).toHaveBeenCalledWith(7, 'active')
    // The hand-off closed `flow:flow-1`: Back to Intent opens a new session, never the closed one.
    expect(ctx.agent.open).toHaveBeenCalledWith({ flowId: flow.id, conversationId: 'conv-1', worktreePath: '/wt/flow-1/ticket-7', renew: true })
    expect(ctx.worktrees.release).not.toHaveBeenCalled()
    expect(returned.returnBriefing).toContain('the reviewer requested changes (score 58)')
    expect(returned.returnBriefing).toContain('1. Tag the tests with [spec:fx/toggles]')
    // Idempotent by delivery.
    ctx.rails.returnWorktree.mockClear()
    await expect(ctx.service.returnToFlow({ deliveryId: 'delivery-1' })).resolves.toMatchObject({ id: flow.id, state: 'active' })
    expect(ctx.rails.returnWorktree).not.toHaveBeenCalled()
  })

  it('clears the briefing once a turn delivered it, and a new hand-off drops an undelivered one', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect((await ctx.service.briefingDelivered(flow.id))?.returnBriefing ?? null).toBeNull()
    await expect(ctx.service.briefingDelivered('missing')).resolves.toBeNull()
    const again = setup()
    const other = await handedOff(again)
    await again.service.returnToFlow({ deliveryId: 'delivery-1' })
    await again.service.handOffFlow({ flowId: other.id, railIndex: 2 })
    expect(again.repository.get(other.id)?.returnBriefing ?? null).toBeNull()
  })

  it('announces the return once: the review card, then ONE automatic Intent turn (only when active); relaunch announces nothing', async () => {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}) }
    const ctx = setup({ conversation })
    ctx.rails.stoppedDelivery.mockImplementation(() => ({
      railIndex: 2, options: {},
      findings: { reason: 'review' as const, summary: 'Two gaps', issues: ['Tag the tests'], issuesOmitted: 0, score: 58, failingChecks: [] },
      derivation: { change: 'fx', files: 9, explained: 6, unexplainedFiles: ['src/fx/shake.ts'], unexplainedOmitted: 0 },
    }))
    const flow = await handedOff(ctx)
    const returned = await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(conversation.postReturnCard).toHaveBeenCalledWith({ conversationId: 'conv-1', flowId: flow.id, deliveryId: 'delivery-1',
      findings: expect.objectContaining({ issues: ['Tag the tests'], score: 58 }), derivation: expect.objectContaining({ files: 9, explained: 6 }) })
    expect(conversation.startReturnTurn).toHaveBeenCalledWith({ conversationId: 'conv-1', flowId: flow.id, deliveryId: 'delivery-1' })
    // The briefing names the coverage gap and the conduct of the automatic turn.
    expect(returned.returnBriefing).toContain('explains 6 of 9 changed files')
    expect(returned.returnBriefing).toContain('src/fx/shake.ts')
    expect(returned.returnBriefing).toContain('`options` block BEFORE editing')

    // A paused return (session did not open) shows the card but waits for the person.
    const paused = setup({ conversation: { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}) } })
    await handedOff(paused)
    paused.agent.open.mockRejectedValueOnce(new Error('provider down'))
    await paused.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(paused.ports.conversation!.postReturnCard).toHaveBeenCalledTimes(1)
    expect(paused.ports.conversation!.startReturnTurn).not.toHaveBeenCalled()

    // A failing announcement never undoes the return.
    const failing = setup({ conversation: { postReturnCard: vi.fn(() => { throw new Error('db gone') }), startReturnTurn: vi.fn(async () => {}) } })
    await handedOff(failing)
    await expect(failing.service.returnToFlow({ deliveryId: 'delivery-1' })).resolves.toMatchObject({ state: 'active' })

    // Relaunch keeps the stopped run's choice to leave verification to CI unless the person changes it.
    const ci = setup()
    ci.rails.stoppedDelivery.mockImplementation(() => ({ railIndex: 2, options: { verifyInCi: true }, findings: null }))
    await handedOff(ci)
    await ci.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(ci.rails.launch).toHaveBeenLastCalledWith(expect.objectContaining({ options: expect.objectContaining({ verifyInCi: true }) }))
    const changed = setup()
    changed.rails.stoppedDelivery.mockImplementation(() => ({ railIndex: 2, options: { verifyInCi: true }, findings: null }))
    await handedOff(changed)
    await changed.service.relaunchFlow({ deliveryId: 'delivery-1', verifyInCi: false })
    expect(changed.rails.launch.mock.calls.at(-1)![0].options).not.toHaveProperty('verifyInCi')

    // Relaunch path unchanged: no card, no automatic turn.
    const relaunch = setup({ conversation: { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}) } })
    await handedOff(relaunch)
    await relaunch.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(relaunch.ports.conversation!.postReturnCard).not.toHaveBeenCalled()
    expect(relaunch.ports.conversation!.startReturnTurn).not.toHaveBeenCalled()
  })

  it('stays paused (ownership already returned) when the agent session cannot open', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    ctx.agent.open.mockRejectedValueOnce(new Error('provider down'))
    const returned = await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(returned).toMatchObject({ id: flow.id, state: 'paused', coreSessionId: null })
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining('did not open'))
  })

  it('leaves the Intent handed off when delivery refuses the return (transaction rolled back)', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    ctx.rails.returnWorktree.mockImplementationOnce(() => { throw new IntentConflictError('flow_return_not_allowed', 'not stopped') })
    await expect(ctx.service.returnToFlow({ deliveryId: 'delivery-1' })).rejects.toMatchObject({ code: 'flow_return_not_allowed' })
    expect(ctx.repository.get(flow.id)).toMatchObject({ state: 'handed_off', deliveryId: 'delivery-1' })
    expect(ctx.tickets.reopen).not.toHaveBeenCalled()
  })

  it('refuses an unknown delivery and a missing worktree', async () => {
    const ctx = setup()
    await expect(ctx.service.returnToFlow({ deliveryId: 'nope' })).rejects.toBeInstanceOf(IntentNotFoundError)
    const flow = await handedOff(ctx)
    ctx.worktrees.exists.mockReturnValue(false)
    await expect(ctx.service.returnToFlow({ deliveryId: 'delivery-1' })).rejects.toMatchObject({ code: 'flow_worktree_missing' })
    expect(ctx.repository.get(flow.id)?.state).toBe('handed_off')
  })

  it('relaunches Intent → Spec on the same worktree, rail and engine choices', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    ctx.rails.launch.mockClear()
    ctx.worktrees.freeze.mockClear()
    const relaunched = await ctx.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(ctx.rails.returnWorktree).toHaveBeenCalledTimes(1)
    expect(ctx.worktrees.freeze).toHaveBeenCalledWith(expect.objectContaining({ worktreePath: '/wt/flow-1/ticket-7' }))
    expect(ctx.rails.launch).toHaveBeenCalledWith(expect.objectContaining({ flowId: flow.id, railIndex: 2, options: { aiEngine: 'claude', model: 'sonnet' } }))
    expect(relaunched.flow).toMatchObject({ state: 'handed_off', railIndex: 2 })
    expect(relaunched.flow.returnBriefing ?? null).toBeNull()
    expect(ctx.agent.open).toHaveBeenCalledTimes(1) // only the start: a relaunch never opens an Intent session turn
  })

  it('relaunches on the Intent conversation\'s CURRENT engine, keeping the loop; the previous engine only when it cannot run', async () => {
    const ctx = setup()
    await handedOff(ctx)
    ctx.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: { loopId: 'factory:flow-spec', aiEngine: 'claude', model: 'sonnet', reasoningEffort: 'medium' }, findings: null })
    ctx.agent.launchEngine.mockReturnValue({ aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'medium' })
    ctx.rails.launch.mockClear()
    await ctx.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(ctx.agent.launchEngine).toHaveBeenCalledWith('conv-1')
    expect(ctx.rails.launch).toHaveBeenCalledWith(expect.objectContaining({ options: { loopId: 'factory:flow-spec', aiEngine: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'medium' } }))

    const other = setup()
    await handedOff(other)
    other.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: { loopId: 'factory:flow-spec', aiEngine: 'claude', model: 'sonnet' }, findings: null })
    other.agent.launchEngine.mockReturnValue(null)
    other.rails.launch.mockClear()
    await other.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(other.rails.launch).toHaveBeenCalledWith(expect.objectContaining({ options: { loopId: 'factory:flow-spec', aiEngine: 'claude', model: 'sonnet' } }))
  })

  it('records the change the stopped run derived and lets the next freeze keep it (relaunch and Back to Intent)', async () => {
    const ctx = setup()
    await handedOff(ctx)
    const derivation = { change: 'ticket-7-addenda-3e1942024602', files: 2, explained: 1, unexplainedFiles: ['a.ts'], unexplainedOmitted: 0 }
    ctx.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: {}, findings: null, derivation })
    ctx.worktrees.freeze.mockClear()
    await ctx.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(ctx.worktrees.freeze).toHaveBeenCalledWith(expect.objectContaining({ allowedChanges: ['ticket-7-addenda-3e1942024602'] }))
    expect(ctx.repository.get('flow-1')?.derivedChanges).toEqual(['ticket-7-addenda-3e1942024602'])
  })

  it('reads the derived change of an Intent session returned before it was recorded, and never trusts a malformed id', async () => {
    const ctx = setup()
    const flow = await handedOff(ctx)
    ctx.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: {}, findings: null, derivation: null })
    await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(ctx.repository.get(flow.id)?.derivedChanges).toBeUndefined()
    // Legacy: the evidence is readable now (or was recorded before this field existed).
    ctx.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: {}, findings: null, derivation: { change: 'kanban-board', files: 1, explained: 1, unexplainedFiles: [], unexplainedOmitted: 0 } })
    ctx.worktrees.freeze.mockClear()
    await ctx.service.handOffFlow({ flowId: flow.id, railIndex: 2 })
    expect(ctx.worktrees.freeze).toHaveBeenCalledWith(expect.objectContaining({ allowedChanges: ['kanban-board'] }))

    const other = setup()
    const second = await handedOff(other)
    other.rails.stoppedDelivery.mockReturnValue({ railIndex: 2, options: {}, findings: null, derivation: { change: '../escape', files: 1, explained: 1, unexplainedFiles: [], unexplainedOmitted: 0 } })
    other.worktrees.freeze.mockClear()
    await other.service.relaunchFlow({ deliveryId: 'delivery-1' })
    expect(other.worktrees.freeze).toHaveBeenCalledWith(expect.objectContaining({ allowedChanges: [] }))
    expect(other.repository.get(second.id)?.derivedChanges).toBeUndefined()
  })
})

describe('automatic return after an Intent session → Spec run fails outright', () => {
  const crash = {
    railIndex: 2, options: {}, findings: null, derivation: null,
    failure: { stepId: null, cause: null, statusCode: 'implementation_failed', failureCode: 'settlement_interrupted', statusDetail: 'Programmatic workflow stopped before delivery' },
  }

  async function crashed(overrides: Partial<IntentPorts> = {}) {
    const conversation = { postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}) }
    const ctx = setup({ conversation, ...overrides })
    const flow = await ctx.service.startFlow(startInput)
    await ctx.service.handOffFlow({ flowId: flow.id, railIndex: 2 })
    ctx.rails.stoppedDelivery.mockReturnValue(crash)
    const runFailure = vi.fn(async () => ({ stepId: 'derive', cause: 'OpenSpec 1.14.3 required; found 1.4.1' }))
    ;(ctx.rails as IntentPorts['rails']).runFailure = runFailure
    ctx.publication.deliveryState.mockReturnValue({ delivered: false, crashed: true } as { delivered: boolean })
    return { ...ctx, flow, conversation, runFailure }
  }

  it('returns the worktree, reopens the session and briefs the Intent agent with the step and the cause', async () => {
    const ctx = await crashed()
    const returned = await ctx.service.observeDelivery('delivery-1')
    expect(returned).toMatchObject({ id: ctx.flow.id, state: 'active', deliveryId: 'delivery-1' })
    expect(ctx.rails.returnWorktree).toHaveBeenCalledWith(expect.objectContaining({ deliveryId: 'delivery-1', detail: expect.stringContaining('the run failed') }))
    expect(returned!.returnBriefing).toContain('failed at its "derive" step')
    expect(returned!.returnBriefing).toContain('Error: OpenSpec 1.14.3 required; found 1.4.1')
    expect(returned!.returnBriefing).toContain('Codes: implementation_failed, settlement_interrupted')
    expect(returned!.returnBriefing).toContain('tell the person exactly what to change')
    const failure = { stepId: 'derive', cause: 'OpenSpec 1.14.3 required; found 1.4.1', statusCode: 'implementation_failed', failureCode: 'settlement_interrupted', statusDetail: 'Programmatic workflow stopped before delivery' }
    expect(ctx.conversation.postReturnCard).toHaveBeenCalledWith(expect.objectContaining({ deliveryId: 'delivery-1', findings: null, failure }))
    expect(ctx.conversation.startReturnTurn).toHaveBeenCalledWith({ conversationId: 'conv-1', flowId: ctx.flow.id, deliveryId: 'delivery-1', failure })
  })

  it('is idempotent across repeated observations and restarts', async () => {
    const ctx = await crashed()
    await Promise.all([ctx.service.observeDelivery('delivery-1'), ctx.service.observeDelivery('delivery-1')])
    await ctx.service.observeDelivery('delivery-1')
    await ctx.service.replaySettlement()
    expect(ctx.rails.returnWorktree).toHaveBeenCalledTimes(1)
    expect(ctx.repository.get(ctx.flow.id)?.state).toBe('active')
  })

  it('a restart returns an Intent session whose run failed while the app was down', async () => {
    const ctx = await crashed()
    await expect(ctx.service.replaySettlement()).resolves.toBe(1)
    expect(ctx.repository.get(ctx.flow.id)).toMatchObject({ state: 'active', deliveryId: 'delivery-1' })
  })

  it('never fires for requested changes, a delivered run, or an Intent session no longer on that delivery', async () => {
    const review = await crashed()
    review.publication.deliveryState.mockReturnValue({ delivered: false, crashed: false } as { delivered: boolean })
    await expect(review.service.observeDelivery('delivery-1')).resolves.toBeNull()
    expect(review.rails.returnWorktree).not.toHaveBeenCalled()

    // Relaunched: the Intent moved on to a new delivery; the old one is ignored.
    const relaunched = await crashed()
    relaunched.rails.launch.mockImplementationOnce(async ({ flowId, railIndex }: { flowId: string; railIndex: number }) => {
      const current = relaunched.repository.get(flowId)!
      relaunched.repository.save(transition(current, { type: 'handed-off', railIndex, deliveryId: 'delivery-2', headSha: current.headSha!, now: 't' }).session)
      return { loopRunIds: ['run-2'], deliveryId: 'delivery-2' }
    })
    await relaunched.service.relaunchFlow({ deliveryId: 'delivery-1' })
    relaunched.rails.returnWorktree.mockClear()
    await expect(relaunched.service.observeDelivery('delivery-1')).resolves.toBeNull()
    expect(relaunched.rails.returnWorktree).not.toHaveBeenCalled()

    // Discarded before the hand-off ever happened: nothing to return.
    const discarded = setup()
    const flow = await discarded.service.startFlow(startInput)
    await discarded.service.discardFlow(flow.id)
    discarded.publication.deliveryState.mockReturnValue({ delivered: false, crashed: true } as { delivered: boolean })
    await expect(discarded.service.observeDelivery('delivery-1')).resolves.toBeNull()
  })

  it('leaves the worktree with the run while its own automatic continuation is pending, then returns only if that gives up', async () => {
    vi.useFakeTimers()
    try {
      const ctx = await crashed()
      // A transient cause (a provider outage, a silent turn): the run's continuation goes first.
      const hold = vi.fn<(deliveryId: string) => { hold: boolean; reason?: string; recheckMs?: number } | null>(() => ({ hold: true, reason: 'pending', recheckMs: 5_000 }))
      ;(ctx.rails as unknown as { continuationHold: typeof hold }).continuationHold = hold
      await expect(ctx.service.observeDelivery('delivery-1')).resolves.toBeNull()
      // A burst of the same observation schedules one recheck, not one each.
      await ctx.service.observeDelivery('delivery-1')
      expect(ctx.rails.returnWorktree).not.toHaveBeenCalled()
      expect(ctx.repository.get(ctx.flow.id)?.state).toBe('handed_off')
      expect(vi.getTimerCount()).toBe(1)
      // Still pending at the recheck: it waits again.
      await vi.advanceTimersByTimeAsync(5_000)
      expect(ctx.rails.returnWorktree).not.toHaveBeenCalled()
      expect(hold).toHaveBeenCalledTimes(3)
      // The continuation was declined (or failed): the next recheck returns the worktree to the Intent.
      hold.mockReturnValue({ hold: false, reason: 'resolved' })
      await vi.advanceTimersByTimeAsync(5_000)
      expect(ctx.rails.returnWorktree).toHaveBeenCalledTimes(1)
      expect(ctx.repository.get(ctx.flow.id)).toMatchObject({ state: 'active', deliveryId: 'delivery-1' })
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('does not return at all when the continuation took the run over, and returns at once for a cause a person must act on', async () => {
    vi.useFakeTimers()
    try {
      const continued = await crashed()
      ;(continued.rails as unknown as { continuationHold: () => unknown }).continuationHold = () => ({ hold: true, reason: 'pending', recheckMs: 1_000 })
      await continued.service.observeDelivery('delivery-1')
      // The next attempt is running: the delivery is no longer a crashed one.
      continued.publication.deliveryState.mockReturnValue({ delivered: false, crashed: false } as { delivered: boolean })
      await vi.advanceTimersByTimeAsync(1_000)
      expect(continued.rails.returnWorktree).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)

      const personal = await crashed()
      ;(personal.rails as unknown as { continuationHold: () => unknown }).continuationHold = () => ({ hold: false, reason: 'person_or_agent' })
      await expect(personal.service.observeDelivery('delivery-1')).resolves.toMatchObject({ state: 'active' })
      expect(personal.rails.returnWorktree).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })

  it('never waits forever: a hold that keeps saying wait, or throws, ends in the return', async () => {
    vi.useFakeTimers()
    try {
      const ctx = await crashed()
      ;(ctx.rails as unknown as { continuationHold: () => unknown }).continuationHold = () => ({ hold: true, recheckMs: 250 })
      await ctx.service.observeDelivery('delivery-1')
      for (let recheck = 0; recheck < AUTO_RETURN_RECHECK_LIMIT + 1 && !ctx.rails.returnWorktree.mock.calls.length; recheck++) await vi.advanceTimersByTimeAsync(250)
      expect(ctx.rails.returnWorktree).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)

      const broken = await crashed()
      ;(broken.rails as unknown as { continuationHold: () => unknown }).continuationHold = () => { throw new Error('unreadable') }
      await expect(broken.service.observeDelivery('delivery-1')).resolves.toMatchObject({ state: 'active' })
    } finally { vi.useRealTimers() }
  })

  it('a restart applies the same rule: a run whose continuation is still owed is not returned by the replay', async () => {
    vi.useFakeTimers()
    try {
      const ctx = await crashed()
      ;(ctx.rails as unknown as { continuationHold: () => unknown }).continuationHold = () => ({ hold: true, reason: 'pending', recheckMs: 5_000 })
      await ctx.service.replaySettlement()
      expect(ctx.rails.returnWorktree).not.toHaveBeenCalled()
      expect(ctx.repository.get(ctx.flow.id)?.state).toBe('handed_off')
    } finally { vi.clearAllTimers(); vi.useRealTimers() }
  })

  it('a refused automatic return only logs; the card keeps the manual Back to Intent', async () => {
    const ctx = await crashed()
    ctx.worktrees.exists.mockReturnValue(false)
    await expect(ctx.service.observeDelivery('delivery-1')).resolves.toBeNull()
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining('automatic return of delivery delivery-1 failed'))
    expect(ctx.repository.get(ctx.flow.id)?.state).toBe('handed_off')
  })

  it('briefs with the delivery codes when the runtime cannot tell the step', async () => {
    const ctx = await crashed()
    ctx.runFailure.mockRejectedValueOnce(new Error('runtime gone'))
    const returned = await ctx.service.observeDelivery('delivery-1')
    expect(returned!.returnBriefing).toContain('The Intent → Spec run failed before delivery')
    expect(returned!.returnBriefing).toContain('Delivery detail: Programmatic workflow stopped before delivery')
  })
})

describe('Intent mode boundaries (history lines)', () => {
  const conversationPort = () => ({ postReturnCard: vi.fn(), startReturnTurn: vi.fn(async () => {}), postBoundary: vi.fn() })

  it('enters on start, leaves on hand-off, enters again on Back to Intent and leaves on discard', async () => {
    const conversation = conversationPort()
    const ctx = setup({ conversation })
    const flow = await ctx.service.startFlow(startInput)
    expect(conversation.postBoundary).toHaveBeenLastCalledWith({ conversationId: 'conv-1', flowId: flow.id, event: 'entered', reason: 'started', branch: 'feat/7-idea' })
    await ctx.service.handOffFlow({ flowId: flow.id, railIndex: 2 })
    expect(conversation.postBoundary).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'left', reason: 'handed_off' }))
    // The idempotent repeat of the same hand-off posts nothing new.
    await ctx.service.handOffFlow({ flowId: flow.id, railIndex: 2 })
    expect(conversation.postBoundary).toHaveBeenCalledTimes(2)
    await ctx.service.returnToFlow({ deliveryId: 'delivery-1' })
    expect(conversation.postBoundary).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'entered', reason: 'returned' }))
    expect(ctx.service.listOpen().map((open) => open.id)).toEqual([flow.id])
    await ctx.service.discardFlow(flow.id)
    expect(ctx.service.listOpen()).toEqual([])
    expect(conversation.postBoundary).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'left', reason: 'discarded' }))
    expect(conversation.postBoundary).toHaveBeenCalledTimes(4)
  })

  it('pausing and resuming tell the history once each; a repeat posts nothing', async () => {
    const conversation = conversationPort()
    const ctx = setup({ conversation })
    const flow = await ctx.service.startFlow(startInput)
    await ctx.service.pauseFlow(flow.id)
    expect(conversation.postBoundary).toHaveBeenLastCalledWith({ conversationId: 'conv-1', flowId: flow.id, event: 'paused', reason: 'paused', branch: 'feat/7-idea' })
    await ctx.service.pauseFlow(flow.id)
    expect(conversation.postBoundary).toHaveBeenCalledTimes(2)
    await ctx.service.resumeFlow(flow.id)
    expect(conversation.postBoundary).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'resumed', reason: 'resumed' }))
    await ctx.service.resumeFlow(flow.id)
    expect(conversation.postBoundary).toHaveBeenCalledTimes(3)
  })

  it('a pause posts the handoff its next session starts from (after the session closed, inside the Intent\'s serialization); a resume asks for one before opening the new session', async () => {
    const order: string[] = []
    const conversation = {
      ...conversationPort(),
      postBoundary: vi.fn((input: { event: string }) => { order.push(`boundary:${input.event}`) }),
      postResumeHandoff: vi.fn(async (input: { when: string }) => { order.push(`handoff:${input.when}`) }),
    }
    const ctx = setup({ conversation })
    ctx.agent.close.mockImplementation(async () => { order.push('close') })
    ctx.agent.open.mockImplementation(async (input: { flowId: string; renew?: boolean }) => { order.push('open'); return { coreSessionId: input.renew ? `flow:${input.flowId}:r1` : `flow:${input.flowId}` } })
    const flow = await ctx.service.startFlow(startInput)
    order.length = 0
    await ctx.service.pauseFlow(flow.id)
    expect(conversation.postResumeHandoff).toHaveBeenLastCalledWith({ conversationId: 'conv-1', flowId: flow.id, coreSessionId: 'flow:flow-1', when: 'pause' })
    expect(order).toEqual(['close', 'boundary:paused', 'handoff:pause'])
    // An idempotent repeat posts nothing.
    await ctx.service.pauseFlow(flow.id)
    expect(conversation.postResumeHandoff).toHaveBeenCalledTimes(1)
    order.length = 0
    const resumed = await ctx.service.resumeFlow(flow.id)
    // Same Intent, worktree and branch; a new session that starts from the handoff.
    expect(resumed).toMatchObject({ id: flow.id, worktreePath: flow.worktreePath, branch: flow.branch, coreSessionId: 'flow:flow-1:r1' })
    expect(conversation.postResumeHandoff).toHaveBeenLastCalledWith({ conversationId: 'conv-1', flowId: flow.id, coreSessionId: null, when: 'resume' })
    expect(order).toEqual(['handoff:resume', 'open', 'boundary:resumed'])

    // A failing port never fails the pause or the resume (the session then re-reads the history).
    const failing = setup({ conversation: { ...conversationPort(), postResumeHandoff: vi.fn(async () => { throw new Error('git gone') }) } })
    const other = await failing.service.startFlow(startInput)
    await expect(failing.service.pauseFlow(other.id)).resolves.toMatchObject({ state: 'paused' })
    await expect(failing.service.resumeFlow(other.id)).resolves.toMatchObject({ state: 'active' })
    expect(failing.warn).toHaveBeenCalledWith(expect.stringContaining('handoff not posted'))
  })

  it('a failed start or hand-off posts no boundary, and a throwing port never fails the transition', async () => {
    const conversation = conversationPort()
    const ctx = setup({ conversation })
    ctx.worktrees.reserve.mockRejectedValueOnce(new Error('no worktree'))
    await expect(ctx.service.startFlow(startInput)).rejects.toThrow('no worktree')
    expect(conversation.postBoundary).not.toHaveBeenCalled()

    const throwing = setup({ conversation: { ...conversationPort(), postBoundary: vi.fn(() => { throw new Error('db locked') }) } })
    await expect(throwing.service.startFlow(startInput)).resolves.toMatchObject({ state: 'active' })
  })
})

describe('Intent from an existing spec', () => {
  const fromSpec = { conversationId: 'conv-1', ticketId: 12 }

  it('labels the existing spec instead of creating a placeholder, and seeds the first turn with it', async () => {
    const { service, tickets, worktrees, repository } = setup()
    const flow = await service.startFlow(fromSpec)
    expect(tickets.createPlaceholder).not.toHaveBeenCalled()
    expect(tickets.adoptExisting).toHaveBeenCalledWith({ ticketId: 12, flowId: 'flow-1', conversationId: 'conv-1', startedAt: expect.any(String) })
    expect(worktrees.reserve).toHaveBeenCalledWith({ flowId: 'flow-1', conversationId: 'conv-1', ticketId: 12 })
    expect(flow).toMatchObject({ state: 'active', ticketId: 12, specOrigin: 'existing' })
    // The spec (with its acceptance criteria / Contract Layer and non-goals) rides the next Intent turn once.
    expect(flow.returnBriefing).toContain('[Intent started from spec #12')
    expect(flow.returnBriefing).toContain('## Spec #12: Calmer onboarding')
    expect(flow.returnBriefing).toContain('## Contract Layer')
    expect(flow.returnBriefing).toContain('- No analytics')
    await service.briefingDelivered('flow-1')
    expect(repository.get('flow-1')?.returnBriefing ?? null).toBeNull()
  })

  it('refuses a spec that is not free to work on before writing anything', async () => {
    const { service, tickets, repository } = setup()
    tickets.inspectExisting.mockReturnValueOnce({ spec: null, blocker: { code: 'spec_running', message: 'Spec #12 is running on Rail 2' } })
    await expect(service.startFlow(fromSpec)).rejects.toMatchObject({ code: 'spec_running' })
    tickets.inspectExisting.mockReturnValueOnce({ spec: null, blocker: { code: 'spec_not_found', message: 'gone' } })
    await expect(service.startFlow(fromSpec)).rejects.toBeInstanceOf(IntentValidationError)
    await expect(service.startFlow({ conversationId: 'conv-1', ticketId: -3 })).rejects.toMatchObject({ code: 'invalid_ticket_id' })
    expect(repository.rows.size).toBe(0)
    expect(tickets.adoptExisting).not.toHaveBeenCalled()
  })

  it('runs in the one repository the spec targets', async () => {
    const repositories = { list: () => [{ id: 'web', name: 'web', isPrimary: true, kind: 'git' as const }, { id: 'api', name: 'api', isPrimary: false, kind: 'git' as const }] }
    const ctx = setup({ repositories })
    ctx.tickets.inspectExisting.mockReturnValueOnce({ spec: { id: 12, title: 'T', description: 'D', status: 'todo', nonGoals: [], repositoryIds: ['api'], addenda: '' }, blocker: null })
    const flow = await ctx.service.startFlow(fromSpec)
    expect(flow.repositoryId).toBe('api')
  })

  it('discard restores the spec (never deletes it) and a failed start compensates the same way', async () => {
    const { service, tickets, worktrees, agent } = setup()
    await service.startFlow(fromSpec)
    await service.discardFlow('flow-1')
    expect(tickets.deletePlaceholder).not.toHaveBeenCalled()
    expect(tickets.restoreExisting).toHaveBeenCalledWith(12, 'flow-1')
    expect(worktrees.release).toHaveBeenCalled()

    const failing = setup()
    failing.agent.open.mockRejectedValueOnce(new Error('boom'))
    await expect(failing.service.startFlow(fromSpec)).rejects.toThrow('boom')
    expect(failing.tickets.restoreExisting).toHaveBeenCalledWith(12, 'flow-1')
    expect(failing.tickets.deletePlaceholder).not.toHaveBeenCalled()
    expect(failing.repository.get('flow-1')?.state).toBe('discarded')
    void agent
  })

  it('settlement keeps the original as a comment, then rewrites the spec entirely from what was built', async () => {
    const ctx = setup()
    const order: string[] = []
    ctx.tickets.read.mockReturnValue({ title: 'Calmer onboarding', description: 'ORIGINAL BODY', status: 'on_review' })
    ctx.tickets.preserveOriginal.mockImplementation(() => { order.push('preserve') })
    ctx.publication.rewriteSpec.mockImplementation(async () => { order.push('rewrite'); return { ok: true } })
    await ctx.service.startFlow(fromSpec)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    ctx.jira.linked.mockReturnValue(false)
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(order).toEqual(['preserve', 'rewrite'])
    expect(ctx.tickets.preserveOriginal).toHaveBeenCalledWith(12, 'flow-1')
    // The rewritten spec covers the addenda the Intent was shown: applied, once.
    expect(ctx.tickets.applyAddenda).toHaveBeenCalledTimes(1)
    expect(ctx.tickets.applyAddenda).toHaveBeenCalledWith(12, 'flow-1', 'delivery-1')
    const text = ctx.publication.rewriteSpec.mock.calls[0]![0].text
    expect(text).toContain('Rewrite the spec ENTIRELY from what was built')
    expect(text).toContain('ORIGINAL BODY')
    // Unlinked spec: today's create-at-settlement.
    expect(ctx.jira.enqueueCreate).toHaveBeenCalledWith(12, 'flow:flow-1:create')
    expect(ctx.jira.enqueueUpdate).not.toHaveBeenCalled()
  })

  it('a spec already linked to Jira updates THAT issue (idempotent key), never creates a duplicate, then moves it to review', async () => {
    const ctx = setup()
    await ctx.service.startFlow(fromSpec)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    ctx.jira.linked.mockReturnValue(true)
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(ctx.jira.enqueueUpdate).toHaveBeenCalledWith(12, 'flow:flow-1:update')
    expect(ctx.jira.enqueueCreate).not.toHaveBeenCalled()
    expect(ctx.jira.enqueueReview).toHaveBeenCalledWith(12, 'delivery-1')
    const create = ctx.effects.list('flow-1').find((effect) => effect.kind === 'jira-create')!
    expect(create).toMatchObject({ status: 'done', note: 'updated' })
    // Replays never enqueue another update.
    await ctx.service.replaySettlement()
    expect(ctx.jira.enqueueUpdate).toHaveBeenCalledTimes(1)
  })

  it('retries a Jira update that could not be enqueued, and falls back to create when the link went away', async () => {
    const ctx = setup()
    await ctx.service.startFlow(fromSpec)
    await ctx.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    ctx.jira.enqueueUpdate.mockReturnValueOnce('failed')
    await ctx.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await ctx.service.runSettlement('flow-1')
    expect(ctx.effects.list('flow-1').find((effect) => effect.kind === 'jira-create')).toMatchObject({ status: 'pending', note: 'enqueue_failed' })

    const gone = setup()
    await gone.service.startFlow(fromSpec)
    await gone.service.handOffFlow({ flowId: 'flow-1', railIndex: 2 })
    gone.jira.enqueueUpdate.mockReturnValueOnce('not_linked')
    await gone.service.onFlowDelivered({ flowId: 'flow-1', deliveryId: 'delivery-1' })
    await gone.service.runSettlement('flow-1')
    expect(gone.jira.enqueueCreate).toHaveBeenCalledWith(12, 'flow:flow-1:create')
  })
})

describe('an Intent across several repositories', () => {
  const members = (...list: Array<{ id: string; kind: 'git' | 'folder'; isPrimary?: boolean }>) => ({
    list: () => list.map((member) => ({ name: member.id, isPrimary: false, ...member })),
  })
  const project = members({ id: 'api', kind: 'git', isPrimary: true }, { id: 'tool', kind: 'git' }, { id: 'web', kind: 'git' }, { id: 'docs', kind: 'folder' })
  const reserveBy = () => vi.fn(async ({ flowId, ticketId, repositoryId, branch }: { flowId: string; ticketId: number; repositoryId?: string | null; branch?: string }) => ({
    branch: branch ?? `feat/${ticketId}-idea`, worktreePath: `/wt/${repositoryId ?? 'api'}/${flowId}/ticket-${ticketId}`, baseSha: BASE, headSha: HEAD,
  }))

  it('starts in the primary with one worktree per other repository, on the same branch, and the spec targets all of them', async () => {
    const reserve = reserveBy()
    const share = vi.fn()
    const { service, tickets, worktrees } = setup({ repositories: project })
    Object.assign(worktrees, { reserve, shareRunDirectories: share })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['tool', 'api', 'web'] })
    expect(flow.repositoryId).toBeUndefined()
    expect(flow.companions?.map((companion) => [companion.repositoryId, companion.branch])).toEqual([['tool', 'feat/7-idea'], ['web', 'feat/7-idea']])
    expect(reserve.mock.calls.map(([input]) => [input.repositoryId ?? null, input.branch ?? null])).toEqual([[null, null], ['tool', 'feat/7-idea'], ['web', 'feat/7-idea']])
    expect(tickets.createPlaceholder.mock.calls[0]![0]).toMatchObject({ repositoryIds: ['api', 'tool', 'web'] })
    expect(share).toHaveBeenLastCalledWith('/wt/api/flow-1/ticket-7', ['/wt/tool/flow-1/ticket-7', '/wt/web/flow-1/ticket-7'])
    expect(service.worktreesOf(flow).map((worktree) => worktree.name)).toEqual(['api', 'tool', 'web'])
  })

  it('refuses a folder member before anything is created', async () => {
    const { service, tickets } = setup({ repositories: project })
    await expect(service.startFlow({ ...startInput, repositoryIds: ['api', 'docs'] })).rejects.toMatchObject({ code: 'flow_repository_not_git' })
    expect(tickets.createPlaceholder).not.toHaveBeenCalled()
  })

  it('adds a repository on demand, records the launch order and rejects a cycle', async () => {
    const reserve = reserveBy()
    const setRepositories = vi.fn()
    const { service, worktrees, tickets } = setup({ repositories: project })
    Object.assign(worktrees, { reserve })
    Object.assign(tickets, { setRepositories })
    const flow = await service.startFlow(startInput)
    const grown = await service.addRepository({ flowId: flow.id, repositoryId: 'tool' })
    expect(grown.companions?.[0]).toMatchObject({ repositoryId: 'tool', branch: 'feat/7-idea' })
    expect(setRepositories).toHaveBeenCalledWith(7, ['api', 'tool'])
    // Idempotent: the same repository again changes nothing.
    expect((await service.addRepository({ flowId: flow.id, repositoryId: 'tool' })).companions).toHaveLength(1)
    const ordered = await service.setLaunchOrder({ flowId: flow.id, order: [{ repositoryId: 'tool', dependsOn: ['api'] }] })
    expect(ordered.launchOrder).toEqual([{ repositoryId: 'tool', dependsOn: ['api'] }])
    await expect(service.setLaunchOrder({ flowId: flow.id, order: [{ repositoryId: 'tool', dependsOn: ['api'] }, { repositoryId: 'api', dependsOn: ['tool'] }] })).rejects.toMatchObject({ code: 'launch_order_cycle' })
    await expect(service.setLaunchOrder({ flowId: flow.id, order: [{ repositoryId: 'web', dependsOn: [] }] })).rejects.toMatchObject({ code: 'launch_order_unknown_repository' })
  })

  it('hands off every repository: each worktree is frozen and the launch names them all', async () => {
    const reserve = reserveBy()
    const freeze = vi.fn(async ({ repositoryId }: { repositoryId?: string | null }) => ({ headSha: repositoryId ? 'd'.repeat(40) : FROZEN }))
    const { service, worktrees, rails, repository } = setup({ repositories: project })
    Object.assign(worktrees, { reserve, freeze })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['api', 'tool'] })
    rails.launch.mockImplementationOnce(async ({ flowId, railIndex }: { flowId: string; railIndex: number }) => {
      const current = repository.get(flowId)!
      repository.save(transition(current, { type: 'handed-off', railIndex, deliveryId: 'delivery-1', headSha: current.headSha!, now: 't' }).session)
      return { loopRunIds: ['run-1'], deliveryId: 'delivery-1' }
    })
    await service.handOffFlow({ flowId: flow.id, railIndex: 0 })
    expect(freeze.mock.calls.map(([input]) => input.repositoryId ?? null)).toEqual([null, 'tool'])
    expect(rails.launch.mock.calls.at(-1)![0]).toMatchObject({ repositoryIds: ['api', 'tool'] })
    expect(repository.get(flow.id)!.companions?.[0]?.headSha).toBe('d'.repeat(40))
  })

  it('Back to Intent returns every repository\'s worktree in one step, and refuses when one is gone', async () => {
    const reserve = reserveBy()
    const { service, worktrees, rails, repository } = setup({ repositories: project })
    Object.assign(worktrees, { reserve })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['api', 'tool'] })
    await service.handOffFlow({ flowId: flow.id, railIndex: 0 })
    expect(repository.get(flow.id)!.state).toBe('handed_off')
    const returned = await service.returnToFlow({ deliveryId: 'delivery-1' })
    // Back in the Intent (its session reopens), with both repositories.
    expect(returned.state).toBe('active')
    expect(rails.returnWorktree.mock.calls.at(-1)![0]).toMatchObject({ worktreePath: '/wt/api/flow-1/ticket-7', companionWorktreePaths: ['/wt/tool/flow-1/ticket-7'] })
    expect(returned.companions).toHaveLength(1)
    // A second hand-off and a vanished companion: the return is refused before anything moves.
    await service.handOffFlow({ flowId: flow.id, railIndex: 0 })
    worktrees.exists.mockImplementation((worktreePath: string) => !worktreePath.startsWith('/wt/tool'))
    await expect(service.returnToFlow({ deliveryId: 'delivery-1' })).rejects.toMatchObject({ code: 'flow_worktree_missing' })
    expect(repository.get(flow.id)!.state).toBe('handed_off')
  })

  it('refuses a hand-off with nothing built, before anything is frozen or launched', async () => {
    const reserve = reserveBy()
    const { service, worktrees, rails } = setup({ repositories: project })
    Object.assign(worktrees, { reserve, diff: vi.fn(async () => ({ branch: 'feat/7-idea', baseSha: BASE, headSha: HEAD, files: [], totals: { files: 0, additions: 0, deletions: 0 } })) })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['api', 'tool'] })
    await expect(service.handOffFlow({ flowId: flow.id, railIndex: 0 })).rejects.toMatchObject({ code: 'flow_nothing_to_hand_off' })
    expect(worktrees.freeze).not.toHaveBeenCalled()
    expect(rails.launch).not.toHaveBeenCalled()
  })

  it('summarizes every repository\'s diff, each file under its repository', async () => {
    const reserve = reserveBy()
    const diff = vi.fn(async ({ repositoryId }: { repositoryId?: string | null }) => ({ branch: 'feat/7-idea', baseSha: BASE, headSha: HEAD,
      files: [{ path: 'a.ts', status: 'added' as const, additions: repositoryId ? 5 : 3, deletions: 0 }], totals: { files: 1, additions: repositoryId ? 5 : 3, deletions: 0 } }))
    const { service, worktrees } = setup({ repositories: project })
    Object.assign(worktrees, { reserve, diff })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['api', 'tool'] })
    const summary = await service.diffSummary(flow.id)
    expect(summary.files.map((file) => [file.path, file.repository])).toEqual([['api/a.ts', 'api'], ['tool/a.ts', 'tool']])
    expect(summary.totals).toEqual({ files: 2, additions: 8, deletions: 0 })
    expect(summary.repositories?.map((repository) => [repository.name, repository.totals.additions])).toEqual([['api', 3], ['tool', 5]])
  })

  it('discarding removes every repository\'s worktree', async () => {
    const reserve = reserveBy()
    const { service, worktrees } = setup({ repositories: project })
    Object.assign(worktrees, { reserve })
    const flow = await service.startFlow({ ...startInput, repositoryIds: ['api', 'web'] })
    await service.discardFlow(flow.id)
    expect(worktrees.release.mock.calls.map(([input]) => (input as { repositoryId?: string }).repositoryId ?? null)).toEqual(['web', null])
  })
})
