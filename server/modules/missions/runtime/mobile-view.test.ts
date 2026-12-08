import { describe, expect, it } from 'vitest'
import { missionSnapshot } from './mobile-view'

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
    ] })
    expect(result.messages.map(m => m.automatic)).toEqual(['opening', 'automatic', 'briefing', undefined])
    expect(JSON.stringify(result)).not.toContain('railIndex')
  })

  it('the phone gets the context ring\'s numbers, nothing else of the session', () => {
    const result = missionSnapshot({ conversation: { id: 'c1', session_id: 'private', contextUsage: { provider: 'claude', model: 'opus', usedTokens: 18612, windowTokens: 200000, percent: 9.3, source: 'session-file', measuredAt: 't', compacted: false } }, messages: [] })
    expect(result.conversation).toMatchObject({ id: 'c1', contextUsage: { usedTokens: 18612, windowTokens: 200000, percent: 9.3, compacted: false, measuredAt: 't' } })
    expect(JSON.stringify(result)).not.toContain('session-file')
    expect(JSON.stringify(result)).not.toContain('private')
  })
})
