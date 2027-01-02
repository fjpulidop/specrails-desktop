import { describe, expect, it } from 'vitest'
import { classifyMessage, signatureOf } from '../domain'

describe('classifyMessage', () => {
  it('ignores stream frames, unknown and malformed messages', () => {
    for (const msg of [null, 42, 'x', {}, { type: 'log', line: 'x' }, { type: 'agent_stream', delta: 'x' }, { type: 'event', jobId: 'j', event_type: 'step_started' }, { type: 'rail.job_started' }]) {
      expect(classifyMessage(msg)).toEqual([])
    }
  })

  it('records specs', () => {
    expect(classifyMessage({ type: 'ticket_updated', projectId: 'p1', timestamp: 't', ticket: { id: 14, status: 'done', title: 'Add login' } })[0])
      .toMatchObject({ refKind: 'spec', refId: '14', status: 'done', settled: true, title: 'Add login' })
    expect(classifyMessage({ type: 'ticket_deleted', projectId: 'p1', ticketId: 14, timestamp: 't' })[0]).toMatchObject({ status: 'deleted', settled: true })
  })

  it('records mission turns', () => {
    expect(classifyMessage({ type: 'agent_done', conversationId: 'm1', fullText: 'secret text', timestamp: 't' })[0]).toMatchObject({ refKind: 'mission', status: 'completed', detail: null })
    // Core-session turns settle the mission too (status from the turn).
    expect(classifyMessage({ type: 'agent_turn_done', conversationId: 'm1', turnId: 't1', status: 'completed', fullText: 'x', timestamp: 't' } as never)[0]).toMatchObject({ refKind: 'mission', refId: 'm1', status: 'completed', settled: true, attention: null })
    expect(classifyMessage({ type: 'agent_turn_done', conversationId: 'm1', turnId: 't2', status: 'failed', timestamp: 't' } as never)[0]).toMatchObject({ status: 'failed', attention: 'failed', settled: true })
    expect(classifyMessage({ type: 'agent_turn_done', conversationId: 'm1', turnId: 't3', status: 'interrupted', timestamp: 't' } as never)[0]).toMatchObject({ status: 'cancelled', settled: true })
    expect(classifyMessage({ type: 'agent_limit_continue', conversationId: 'm1', at: 'z', timestamp: 't' })[0]).toMatchObject({ hold: 'provider_limit', attention: 'blocked' })
  })

  it('records how a turn ended when it did not by itself, once', () => {
    const end = (status: string, code: string) => ({ type: 'agent_system_row', conversationId: 'm1', messageId: 'r1', kind: 'turn-end', turnId: 't1', status, code, detail: 'Overloaded', timestamp: 't' })
    // Stopped before it said anything: nothing else says that it is over.
    expect(classifyMessage(end('stopped', 'stopped'))[0]).toMatchObject({ refKind: 'mission', refId: 'm1', kind: 'mission.turn', status: 'cancelled', settled: true, attention: null, data: { code: 'stopped' } })
    expect(classifyMessage(end('failed', 'other'))[0]).toMatchObject({ status: 'failed', settled: true, attention: 'failed', detail: 'Overloaded', data: { code: 'other' } })
    expect(classifyMessage({ type: 'agent_error', conversationId: 'm1', error: 'Overloaded', stored: true, timestamp: 't' })).toEqual([])
    // A card of the mission tells it, or nothing does.
    expect(classifyMessage({ type: 'agent_error', conversationId: 'm1', error: 'Overloaded', timestamp: 't' })[0]).toMatchObject({ status: 'failed', settled: true, data: null })
    expect(classifyMessage({ type: 'agent_error', conversationId: 'm1', error: 'Limit reached', code: 'limit', provider: 'claude', card: true, timestamp: 't' })[0]).toMatchObject({ status: 'failed', data: { code: 'limit', provider: 'claude' } })
    expect(classifyMessage({ ...end('stopped', 'stopped'), kind: 'policy-denied' })).toEqual([])
  })

  it('tells a turn that failed from one that its rail runs again by itself, which needs nobody', () => {
    const failed = { type: 'agent_error', conversationId: 'm1', error: 'API Error: 529', timestamp: 't' }
    expect(classifyMessage(failed)[0]).toMatchObject({ refId: 'm1', status: 'failed', attention: 'failed', settled: true, detail: 'API Error: 529' })
    expect(classifyMessage({ ...failed, waits: 'provider' })[0]).toMatchObject({ refId: 'm1', status: 'waiting', hold: 'provider', attention: null, settled: true })
  })

  it('bounds untrusted text', () => {
    const long = 'x'.repeat(5000)
    const [row] = classifyMessage({ type: 'ticket_updated', projectId: 'p1', ticket: { id: 1, status: 'todo', title: long } })
    expect(row.title!.length).toBeLessThanOrEqual(120)
  })

  it('signs a transition by status, hold, attention, detail and question id', () => {
    const base = { kind: 'run.hold', status: 'running', hold: 'question', attention: 'question' as const, detail: 'Proceed?' }
    const a = signatureOf({ ...base, data: { question: { interruptId: 'int-1', kind: 'question', text: 'Proceed?', options: [] } } })
    const b = signatureOf({ ...base, data: { question: { interruptId: 'int-2', kind: 'question', text: 'Proceed?', options: [] } } })
    expect(a).not.toBe(b)
    expect(signatureOf({ ...base, hold: null })).not.toBe(a)
  })
})

describe('repository clones', () => {
  it('turns clone frames into app-global clone rows: running with progress, completed with the project, failed with the reason', () => {
    expect(classifyMessage({ type: 'repository.clone_started', cloneId: 'c1', path: '/tmp/repo' })[0]).toMatchObject({ projectId: null, refKind: 'clone', refId: 'c1', kind: 'clone.status', status: 'running', settled: false, detail: null, data: { path: '/tmp/repo' } })
    expect(classifyMessage({ type: 'repository.clone_progress', cloneId: 'c1', phase: 'receiving', percent: 42.4 })[0]).toMatchObject({ status: 'running', detail: 'receiving 42%', data: { phase: 'receiving', percent: 42.4 } })
    expect(classifyMessage({ type: 'repository.clone_done', cloneId: 'c1', path: '/tmp/repo', newProjectId: 'p9', slug: 'repo' })[0]).toMatchObject({ status: 'completed', settled: true, attention: null, data: { path: '/tmp/repo', projectId: 'p9', slug: 'repo' } })
    expect(classifyMessage({ type: 'repository.clone_failed', cloneId: 'c1', error: 'Clone failed', code: 'clone_failed' })[0]).toMatchObject({ status: 'failed', settled: true, attention: 'failed', detail: 'Clone failed', data: { code: 'clone_failed' } })
    expect(classifyMessage({ type: 'repository.clone_progress', phase: 'receiving', percent: 1 })).toEqual([])
    // Each new percent is a new row; a repeat is not (same signature).
    const a = classifyMessage({ type: 'repository.clone_progress', cloneId: 'c1', phase: 'receiving', percent: 10 })[0]
    expect(signatureOf(a)).not.toBe(signatureOf(classifyMessage({ type: 'repository.clone_progress', cloneId: 'c1', phase: 'receiving', percent: 20 })[0]))
  })
})
