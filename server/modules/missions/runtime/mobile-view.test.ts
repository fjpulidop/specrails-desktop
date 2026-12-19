import { describe, expect, it } from 'vitest'
import { missionSnapshot, snapshotSince } from './mobile-view'

// The phone's mission DTOs (MCP `specrails_missions(get|list, options.view: "mobile")`).
describe('mobile mission view', () => {
  const cid = 'c1'
  it('a branch names where it came from and the copied turn it starts after', () => {
    const result = missionSnapshot({
      conversation: { id: 'b1', title: 'Branch', forkSource: { conversationId: 'c0', messageId: 'orig-2', title: 'Christmas markets' } },
      messages: [
        { id: 'n1', role: 'user', content: 'Hi', source_message_id: 'orig-1' },
        { id: 'n2', role: 'assistant', content: 'Hello', source_message_id: 'orig-2' },
        { id: 'n3', role: 'user', content: 'And now?' },
      ],
    })
    expect(result.forkedFrom).toEqual({ mission: 'c0', title: 'Christmas markets', after: 'n2' })
    expect(missionSnapshot({ conversation: { id: 'x' }, messages: [] }).forkedFrom).toBeUndefined()
  })
  it('budgets UTF-8 pending, stream and history together and flags shortened queue previews', () => {
    const result = missionSnapshot({ pendingMessages: Array.from({ length: 50 }, (_, i) => ({ queueId: `q${i}`, text: '😺'.repeat(40000) })), live: { streamingText: '😺'.repeat(40000) }, messages: Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, role: 'assistant', content: '😺'.repeat(40000) })) })
    const text = result.live.streamingText + result.pendingMessages.map(row => row.text).join('') + result.messages.map(row => row.content).join('')
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(480000)
    expect(text).not.toContain('�')
    expect(result.pendingMessages).toHaveLength(50)
    expect(result.pendingMessages.every(row => row.textTruncated)).toBe(true)
    expect(result.live.textTruncated).toBe(true)
  })
  it('bounds long history and excludes provider/context internals and arbitrary system card payloads', () => {
    const result = missionSnapshot({ conversation: { id: cid, session_id: 'private' }, messages: Array.from({ length: 201 }, (_, i) => ({ id: `m${i}`, role: 'assistant', content: 'x'.repeat(50000), context_refs: ['private'] })), live: { isStreaming: true, streamingText: 's'.repeat(100000), pendingToolCalls: ['private'] } })
    expect(result.truncated).toBe(true)
    expect(result.messages.reduce((sum, row) => sum + String(row.content).length, 0)).toBeLessThanOrEqual(400000)
    expect(result.live.streamingText).toHaveLength(80000)
    expect(JSON.stringify(result)).not.toContain('private')
    const cards = missionSnapshot({ messages: [{ id: 'card', role: 'system', content: JSON.stringify({ kind: 'pr_decision', decision: 'on_review', ticketIds: [17], runIds: ['run-1'], runtime: {status: 'running', currentStep: 'Developer', secret: 'private'}, executionManifest: { secret: 'private' } }) }] })
    expect(cards.messages[0]).toMatchObject({ content: '', card: { decision: 'on_review', ticketIds: [17], runIds: ['run-1'], runtime: {status: 'running', currentStep: 'Developer'} } })
    expect(JSON.stringify(cards)).not.toContain('private')
    // Intent boundaries reach the phone as system lines, with nothing but their facts.
    const boundary = missionSnapshot({ messages: [{ id: 'b', role: 'system', content: JSON.stringify({ kind: 'flow-boundary', flowId: 'private', event: 'paused', reason: 'paused', branch: 'feat/x', at: '2026-12-07T13:34:00Z' }) }] })
    expect(boundary.messages[0]).toMatchObject({ content: '', card: { kind: 'flow-boundary', event: 'paused', reason: 'paused', branch: 'feat/x', at: '2026-12-07T13:34:00Z' } })
    expect(JSON.stringify(boundary)).not.toContain('private')
  })

  it('marks the turns the server wrote, without their reference metadata', () => {
    const ref = (id: string, metadata: Record<string, unknown>) => [{ kind: 'system-briefing', id, label: 'x', token: '', metadata }]
    const result = missionSnapshot({ messages: [
      { id: 'a', role: 'user', content: 'Entered Intent: begin…', context_refs: ref('flow-opening:f1', { automatic: true }) },
      { id: 'b', role: 'user', content: 'Back to Intent…', context_refs: ref('flow-return:f1', { automatic: true }) },
      { id: 'c', role: 'user', content: 'The run failed…', context_refs: ref('run-1', { railIndex: 0, code: 'x' }) },
      { id: 'd', role: 'user', content: 'hello', context_refs: [] },
      // What the supervisor of a rail tells the agent is not a return to the Intent.
      { id: 'e', role: 'user', content: 'Build this Spec alone…', context_refs: ref('rail:p1:7:start:0:', { automatic: true }) },
      { id: 'f', role: 'user', content: 'A note for the builder…', context_refs: ref('rail-note:c1:20:A note', { automatic: true }) },
    ] })
    expect(result.messages.map(m => m.automatic)).toEqual(['opening', 'automatic', 'briefing', undefined, 'rail', 'rail'])
    expect(JSON.stringify(result)).not.toContain('railIndex')
  })

  it('the phone gets the context ring\'s numbers, nothing else of the session', () => {
    const result = missionSnapshot({ conversation: { id: 'c1', session_id: 'private', contextUsage: { provider: 'claude', model: 'opus', usedTokens: 18612, windowTokens: 200000, percent: 9.3, source: 'session-file', measuredAt: 't', compacted: false } }, messages: [] })
    expect(result.conversation).toMatchObject({ id: 'c1', contextUsage: { usedTokens: 18612, windowTokens: 200000, percent: 9.3, compacted: false, measuredAt: 't' } })
    expect(JSON.stringify(result)).not.toContain('session-file')
    expect(JSON.stringify(result)).not.toContain('private')
  })
})

describe('the phone\'s whole mission screen', () => {
  const system = (id: string, content: Record<string, unknown>) => ({ id, role: 'system', content: JSON.stringify(content) })

  it('carries the plan, the sub-agents and what the agent does now, without what the sub-agents ran', () => {
    const view = missionSnapshot({
      conversation: { id: 'c1' },
      messages: [system('p', { kind: 'mission-plan', title: 'Ship it', steps: [{ content: 'Read', status: 'completed' }, { content: 'Write', status: 'in_progress' }], at: 't' })],
      live: { isStreaming: true, tool: 'Bash', startedAt: 's', background: { turnId: 'b1', startedAt: 's2', text: 'Reviewing', tool: 'Read' } },
      session: { residentPhase: 'background', liveSubagents: 1, processAlive: true, subagents: [
        { subagentId: 'a1', parentId: null, description: 'Check the API', phase: 'running', agentType: 'Explore', startedAt: 's', endedAt: null, launchedInTurnId: 't1', resultSummary: 'private output', delegated: { driver: 'codex', model: 'gpt-6' } },
      ] },
    })
    expect(view.plan).toMatchObject({ title: 'Ship it', steps: [{ content: 'Read', status: 'completed' }, { content: 'Write', status: 'in_progress' }] })
    expect(view.subagents).toEqual([{ id: 'a1', parentId: null, description: 'Check the API', phase: 'running', type: 'Explore', startedAt: 's', endedAt: null, turnId: 't1', provider: 'codex', model: 'gpt-6' }])
    expect(view.live).toMatchObject({ isStreaming: true, tool: 'Bash', phase: 'background', liveSubagents: 1, background: { text: 'Reviewing', tool: 'Read' } })
    expect(view.messages).toEqual([]) // the plan is not a message
    expect(JSON.stringify(view)).not.toContain('private output')
  })

  it('carries plan v2 as the pill shows it (parallel, review, blocked, helpers, stale), and the wait for the network', () => {
    const view = missionSnapshot({
      conversation: { id: 'c1' },
      messages: [
        system('p', { kind: 'mission-plan', v: 2, title: 'Ship it', source: 'specrails', at: 't', steps: [
          { id: 's1', content: 'Build the API', status: 'review', agentStatus: 'in_progress', helpers: [{ kind: 'subagent', id: 'a1', label: 'Write the tests', state: 'done', at: 't', ref: 'private-ref' }] },
          { id: 's2', content: 'Build the UI', status: 'in_progress' },
          { id: 's3', content: 'Run the e2e suite', status: 'blocked', helpers: [{ kind: 'step', id: 'st1', label: 'e2e on the simulator', state: 'blocked' }] },
          { id: 's4', content: 'Open the PR', status: 'pending' },
        ] }),
        system('n', { kind: 'mission-network-wait', status: 'lost', key: 'network:c1:1', provider: 'claude', reason: "API Error: Can't reach the API server", since: 't0', at: 't0', private: 'x' }),
        system('r', { kind: 'mission-network-wait', status: 'resumed', key: 'network:c1:1', provider: 'claude', by: 'network', attempt: 1, at: 't1' }),
        system('a', { kind: 'mission-auto-continue', status: 'continued', reason: 'limit', attempt: 1, max: 6, at: 't2' }),
        system('h', { kind: 'mission-healed', action: 'released-input', detail: 'private detail', at: 't3' }),
        { id: 'u', role: 'user', content: '[Specrails] Your turn stopped…', context_refs: [{ kind: 'system-briefing', id: 'network:c1:1:resume:1', metadata: { automatic: true } }] },
        { id: 'u2', role: 'user', content: '[Specrails] Your session stopped…', context_refs: [{ kind: 'system-briefing', id: 'auto-continue:s:t:limit', metadata: { automatic: true } }] },
      ],
      supervisor: { plan: { stale: true }, networkWait: { key: 'network:c1:1', since: 't0', deadline: 't9', provider: 'claude', reason: 'API Error: Connection error.', mode: 'auto', paused: false, nextProbeAt: 't5', probes: 2, resumes: 0, queued: 2, message: 'private message' } },
    }, () => null, { rich: true })
    expect(view.plan).toEqual({ title: 'Ship it', at: 't', stale: true, steps: [
      { id: 's1', content: 'Build the API', status: 'review', agentStatus: 'in_progress', helpers: [{ kind: 'subagent', label: 'Write the tests', state: 'done' }] },
      { id: 's2', content: 'Build the UI', status: 'in_progress' },
      { id: 's3', content: 'Run the e2e suite', status: 'blocked', helpers: [{ kind: 'step', label: 'e2e on the simulator', state: 'blocked' }] },
      { id: 's4', content: 'Open the PR', status: 'pending' },
    ] })
    expect(view.networkWait).toEqual({ key: 'network:c1:1', since: 't0', deadline: 't9', provider: 'claude', reason: 'API Error: Connection error.', mode: 'auto', paused: false, nextProbeAt: 't5', probes: 2, resumes: 0, queued: 2 })
    expect(view.messages.map((message) => (message.card as { kind?: string } | undefined)?.kind ?? message.automatic)).toEqual(['mission-network-wait', 'mission-network-wait', 'mission-auto-continue', 'mission-healed', 'network', 'continued'])
    expect(view.messages[0]!.card).toEqual({ kind: 'mission-network-wait', status: 'lost', key: 'network:c1:1', provider: 'claude', reason: "API Error: Can't reach the API server", since: 't0', at: 't0' })
    expect(JSON.stringify(view)).not.toMatch(/private/)
    // A phone that does not say it knows the newer cards never gets these rows.
    expect(missionSnapshot({ messages: [system('n', { kind: 'mission-network-wait', status: 'lost', key: 'k' })] }).messages).toEqual([])
  })

  it('never shows a sub-agent as working once its session is gone', () => {
    const view = missionSnapshot({ messages: [], session: { processAlive: false, subagents: [{ subagentId: 'a', description: 'x', phase: 'running' }, { subagentId: 'b', description: 'y', phase: 'idle' }] } })
    expect(view.subagents.map((node) => node.phase)).toEqual(['interrupted', 'idle'])
  })

  it('sends every card to a phone that knows them, and only the first two kinds to one that does not', () => {
    const messages = [
      system('d', { kind: 'pr_decision', decision: 'on_review', repositoryDeliveries: [{ repositoryId: 'r', name: 'Web', path: '/Users/x/private', decision: 'on_review' }], units: [{ worktreePath: '/Users/x/private' }], runtime: { status: 'failed', failure: { code: 'stalled', detail: 'It stopped', stepId: 'dev' } } }),
      system('ci', { kind: 'pr-ci-offer', state: 'offered', prNumber: 4, prUrl: 'https://x/4', projectId: 'private' }),
      system('u', { kind: 'usage-limit', provider: 'claude', resumeAt: 'r', message: 'm' }),
      system('m', { kind: 'spec-framing.committed', publication: { private: true } }),
    ]
    const all = missionSnapshot({ messages }, () => null, { rich: true })
    expect(all.messages.map((m) => (m.card as { kind: string }).kind)).toEqual(['pr_decision', 'pr-ci-offer', 'usage-limit'])
    expect(all.messages[0]!.card).toMatchObject({ failure: { code: 'stalled', detail: 'It stopped', stepId: 'dev' }, repositoryDeliveries: [{ repositoryName: 'Web', decision: 'on_review' }] })
    expect(JSON.stringify(all)).not.toContain('private')
    expect(missionSnapshot({ messages }).messages.map((m) => m.id)).toEqual(['d'])
  })
})

describe('reading only what changed', () => {
  const view = (ids: string[], over: Record<string, unknown> = {}) => ({ conversation: { id: 'c' }, pendingMessages: [], plan: null, subagents: [], cards: [], live: { isStreaming: true }, messages: ids.map((id) => ({ id, content: id })), ...over })

  it('sends new and changed messages, and the sections that moved', () => {
    const first = snapshotSince(view(['a', 'b']), undefined, undefined)
    expect(first.view.base).toBeUndefined()
    expect((first.view.messages as unknown[])).toHaveLength(2)
    const next = view(['a', 'b', 'c'], { plan: { steps: [] } })
    ;(next.messages[1] as { content: string }).content = 'edited'
    const since = snapshotSince(next, first.sent, first.sent.id)
    expect(since.view).toMatchObject({ base: first.sent.id, drop: 0, messages: [{ id: 'b', content: 'edited' }, { id: 'c', content: 'c' }], plan: { steps: [] } })
    expect(since.view).not.toHaveProperty('subagents')
    expect(since.view.live).toEqual({ isStreaming: true })
  })

  it('says how many left the front of the window', () => {
    const first = snapshotSince(view(['a', 'b', 'c']), undefined, undefined)
    expect(snapshotSince(view(['b', 'c', 'd']), first.sent, first.sent.id).view).toMatchObject({ drop: 1, messages: [{ id: 'd' }] })
  })

  it('sends everything when the phone has something else, or the middle changed', () => {
    const first = snapshotSince(view(['a', 'b', 'c']), undefined, undefined)
    expect(snapshotSince(view(['a', 'b', 'c', 'd']), first.sent, 'lost').view.base).toBeUndefined()
    expect(snapshotSince(view(['a', 'c', 'd']), first.sent, first.sent.id).view.base).toBeUndefined()
    expect(snapshotSince(view(['x', 'y']), first.sent, first.sent.id).view.base).toBeUndefined()
  })
})
