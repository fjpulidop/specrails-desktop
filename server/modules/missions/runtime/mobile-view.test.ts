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
    const cards = missionSnapshot({ messages: [{ id: 'card', role: 'system', content: JSON.stringify({ kind: 'policy-denied', rule: 'r', reason: 'why', tool: 'Bash', at: 't', input: { secret: 'private' } }) }] }, () => null, { rich: true })
    expect(cards.messages[0]).toMatchObject({ content: '', card: { kind: 'policy-denied', rule: 'r', reason: 'why', tool: 'Bash', at: 't' } })
    expect(JSON.stringify(cards)).not.toContain('private')
    // Rows of cards that no longer exist (a delivery, an Intent boundary, a run failure, a mobile test offer) reach no phone.
    for (const kind of ['pr_decision', 'pr-ci-offer', 'flow-boundary', 'flow-delivered', 'flow-return-briefing', 'run-failure', 'mobile-test-offer']) {
      for (const rich of [false, true]) {
        expect(missionSnapshot({ messages: [{ id: 'x', role: 'system', content: JSON.stringify({ kind, runId: 'r', at: 't' }) }] }, () => null, { rich }).messages, kind).toEqual([])
      }
    }
  })

  it('counts the turns of the agent, not what it said and did along each, and leaves none in half', () => {
    const turn = (n: number) => [
      { id: `u${n}`, role: 'user', content: 'Go on' },
      ...Array.from({ length: 3 }, (_, i) => ({ id: `a${n}.${i}`, role: 'assistant', content: 'x', core_turn_id: `t${n}` })),
    ]
    const result = missionSnapshot({ messages: Array.from({ length: 120 }, (_, n) => turn(n)).flat() })
    expect([result.messages.length, result.messages[0]!.id, result.truncated]).toEqual([400, 'u20', true])
    expect(missionSnapshot({ messages: turn(1) })).toMatchObject({ truncated: false, messages: [{}, {}, {}, {}] })
    // One turn with hundreds of messages is cut by its rows.
    const long = missionSnapshot({ messages: Array.from({ length: 700 }, (_, i) => ({ id: `r${i}`, role: 'assistant', content: 'x', core_turn_id: 't' })) })
    expect([long.messages.length, long.messages.at(-1)!.id, long.truncated]).toEqual([600, 'r699', true])
  })

  it('a message that waited keeps the id that it waited under, so that it is one message and not two', () => {
    const waiting = missionSnapshot({ messages: [], pendingMessages: [{ queueId: 'k1', text: 'And the prices', deliveryMode: 'queue' }] })
    const sent = missionSnapshot({ messages: [
      { id: 'm1', role: 'user', content: 'And the prices', queue_id: 'k1' },
      { id: 'm2', role: 'assistant', content: 'Here they are' },
    ] })
    expect(sent.messages.map(m => m.queue_id)).toEqual([waiting.pendingMessages[0]!.queueId, undefined])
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
    // One that waits behind what the agent is doing is not the person's either.
    const waiting = missionSnapshot({ messages: [], pendingMessages: [
      { queueId: 'q1', text: 'And the prices', deliveryMode: 'queue', contextRefs: [] },
      { queueId: 'resolve:p1:7:checks-failing:c0ffee', text: 'The person asked you to fix…', deliveryMode: 'queue', contextRefs: ref('resolve:p1:7:checks-failing:c0ffee', { automatic: true }) },
    ] })
    expect(waiting.pendingMessages.map(m => m.automatic)).toEqual([undefined, 'checks'])
    // An opening turn of the old Intent reads as an ordinary automatic turn; a reference without `automatic` is a briefing an older version posted.
    expect(result.messages.map(m => m.automatic)).toEqual(['automatic', 'automatic', 'briefing', undefined, 'build', 'rail'])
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
          { id: 's3', content: 'Run the e2e suite', status: 'blocked', helpers: [{ kind: 'step', id: 'st1', label: 'a delegated step an older version stored', state: 'blocked' }] },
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
      { id: 's3', content: 'Run the e2e suite', status: 'blocked' },
      { id: 's4', content: 'Open the PR', status: 'pending' },
    ] })
    expect(view.networkWait).toEqual({ key: 'network:c1:1', since: 't0', deadline: 't9', provider: 'claude', reason: 'API Error: Connection error.', mode: 'auto', paused: false, nextProbeAt: 't5', probes: 2, resumes: 0, queued: 2 })
    expect(view.messages.map((message) => (message.card as { kind?: string } | undefined)?.kind ?? message.automatic)).toEqual(['mission-network-wait', 'mission-network-wait', 'mission-auto-continue', 'mission-healed', 'network', 'continued'])
    expect(view.messages[0]!.card).toEqual({ kind: 'mission-network-wait', status: 'lost', key: 'network:c1:1', provider: 'claude', reason: "API Error: Can't reach the API server", since: 't0', at: 't0' })
    expect(JSON.stringify(view)).not.toMatch(/private/)
    // A phone that does not say it knows the newer cards never gets these rows.
    expect(missionSnapshot({ messages: [system('n', { kind: 'mission-network-wait', status: 'lost', key: 'k' })] }).messages).toEqual([])
  })

  it('carries the work between two things the agent said and how a turn ended, by their counts and codes only', () => {
    const work = { kind: 'turn-work', v: 1, turnId: 't1', startedAt: 's', endedAt: 'e', calls: 5, running: 0, failed: 1, asked: 0, did: [{ do: 'read', n: 3 }, { do: 'edit', n: 1, added: 8, removed: 2 }] }
    const end = { kind: 'turn-end', turnId: 't1', status: 'failed', code: 'provider_inactivity', provider: 'codex', detail: 'No answer for 15 minutes', startedAt: 's', endedAt: 'e' }
    const view = missionSnapshot({ messages: [system('w', { ...work, session: 'private', seq: [3, 9], canOpen: true }), system('e', { ...end, v: 1, private: 'x' })] }, () => null, { rich: true })
    const { v: _v, ...card } = work
    expect(view.messages.map((message) => message.card)).toEqual([card, end])
  })

  it('carries what a Spec built with nobody present waits for, and that it is over', () => {
    const wait = { kind: 'rail-wait', code: 'waiting-provider', since: 's', said: 'API Error: 529 Overloaded' }
    const view = missionSnapshot({ messages: [system('w', { ...wait, v: 1, dedupeKey: 'private' }), system('o', { ...wait, v: 1, isOver: true })] }, () => null, { rich: true })
    expect(view.messages.map((message) => message.card)).toEqual([wait, { ...wait, isOver: true }])
  })

  it('says which piece of each turn is open, without what the call was given', () => {
    const now = { toolId: 'c1', tool: 'Bash', do: 'run', input: 'cat /private', startedAt: 's' }
    const work = { kind: 'turn-work', v: 1, turnId: 't1', startedAt: 's', endedAt: null, calls: 1, running: 1, failed: 0, asked: 0, did: [] }
    const { live } = missionSnapshot({ messages: [], live: {
      isStreaming: true, startedAt: 's', streamingText: '', tool: 'Bash', turn: { id: 't1', origin: 'user', startedAt: 's', piece: { kind: 'work', id: 'p1', startedAt: 's', work, now } },
      background: { turnId: 'b1', startedAt: 's', text: 'Half a wor', tool: null, turn: { id: 'b1', origin: 'subagent', startedAt: 's', piece: { kind: 'said', id: 'p2', startedAt: 's', grewAt: new Date().toISOString() } } },
    } })
    const { v: _v, ...card } = work
    expect(live.turn).toEqual({ id: 't1', origin: 'user', startedAt: 's', piece: { kind: 'work', id: 'p1', startedAt: 's', work: card, now: { toolId: 'c1', tool: 'Bash', do: 'run', startedAt: 's' } } })
    // The last word is held back as in what the gateway sends, and that does not make the text a shortened one.
    expect(live).toMatchObject({ textTruncated: false, background: { text: 'Half a ', turn: { id: 'b1', origin: 'subagent', startedAt: 's', piece: { kind: 'said', id: 'p2', startedAt: 's' } } } })
    expect(JSON.stringify(live)).not.toMatch(/private|grewAt/)
    // Always there: it is how a phone knows that this Desktop tells the pieces of a turn apart.
    expect(missionSnapshot({ messages: [], live: { isStreaming: false, streamingText: '', turn: null, background: null } }).live).toMatchObject({ turn: null })
  })

  it('never shows a sub-agent as working once its session is gone', () => {
    const view = missionSnapshot({ messages: [], session: { processAlive: false, subagents: [{ subagentId: 'a', description: 'x', phase: 'running' }, { subagentId: 'b', description: 'y', phase: 'idle' }] } })
    expect(view.subagents.map((node) => node.phase)).toEqual(['interrupted', 'idle'])
  })

  it('sends the cards it knows to a phone that knows them, and none to one that does not', () => {
    const messages = [
      system('u', { kind: 'usage-limit', provider: 'claude', resumeAt: 'r', message: 'm', projectId: 'private' }),
      system('t', { kind: 'session-summary', summary: 'Login is done', at: 't', path: 'private' }),
      system('m', { kind: 'spec-framing.committed', publication: { private: true } }),
    ]
    const all = missionSnapshot({ messages }, () => null, { rich: true })
    expect(all.messages.map((m) => (m.card as { kind: string }).kind)).toEqual(['usage-limit', 'session-summary'])
    expect(all.messages[1]!.card).toMatchObject({ summary: 'Login is done', at: 't' })
    expect(JSON.stringify(all)).not.toContain('private')
    expect(missionSnapshot({ messages }).messages).toEqual([])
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
