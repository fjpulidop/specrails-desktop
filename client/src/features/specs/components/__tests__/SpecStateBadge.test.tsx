import { beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '../../../../test-utils'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { specSummariesStore } from '../../lib/spec-summaries-store'
import type { SpecSummary } from '../../lib/spec-record'
import { SpecStateBadge, cardBoardStatus, cardSpecState } from '../SpecStateBadge'

const summary = (over: Partial<SpecSummary>): SpecSummary => ({ id: 7, state: 'saved', title: 'T', criteria: { total: 1, accepted: 1, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 }, ...over })

describe('where a card stands', () => {
  it('follows its Spec, and reads as an Intent when it comes from before Specs had criteria', () => {
    expect(cardSpecState('in_progress', undefined)).toBe('intent')
    expect(cardSpecState('todo', undefined)).toBe('intent')
    expect(cardSpecState('done', undefined)).toBe('closed')
    expect(cardSpecState('cancelled', undefined)).toBe('discarded')
    expect(cardSpecState('draft', { state: 'stopped' })).toBe('stopped')
    expect((['intent', 'saved', 'building', 'stopped', 'delivered', 'closed', 'discarded'] as const).map((state) => cardBoardStatus('draft', { state }))).toEqual(['draft', 'todo', 'in_progress', 'in_progress', 'on_review', 'done', 'cancelled'])
    expect(cardBoardStatus('on_review', undefined)).toBe('draft')
  })
})

describe('the state badge of a card', () => {
  beforeEach(() => { specSummariesStore.reset() })
  const load = async (items: SpecSummary[]): Promise<void> => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ records: items }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    await specSummariesStore.ensure('test-project')
  }

  it('is lit for one that another computer builds only while that computer is seen', async () => {
    await load([summary({ id: 8, state: 'building', mode: 'alone' })])
    const there = (lastSeenAt: string | null) => cloudStore.apply({ enabled: true, session: 'in', builds: [{ projectId: 'test-project', item: { spec: 8 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt } }] })
    there(new Date().toISOString())
    render(<SpecStateBadge ticketId={8} status="in_progress" />)
    const lamp = () => screen.getByTestId('spec-state-badge-8').getAttribute('data-run-state')
    expect(lamp()).toBe('working')
    for (const seen of [new Date(Date.now() - 20 * 60_000).toISOString(), null]) { act(() => there(seen)); expect(lamp()).toBe('queued') }
    act(() => cloudStore.reset())
  })

  it('is lit from the moment its building is being started', async () => {
    await load([summary({ id: 7, starting: 'live' }), summary({ id: 8 })])
    render(<><SpecStateBadge ticketId={7} status="todo" /><SpecStateBadge ticketId={8} status="todo" /></>)
    expect(screen.getByTestId('spec-state-badge-7')).toHaveTextContent('Starting')
    expect(screen.getByTestId('spec-state-badge-7')).toHaveAttribute('data-run-state', 'working')
    expect(screen.getByTestId('spec-state-badge-8')).toHaveTextContent('Saved')
  })

  it('names the rule that stopped a Spec, and says when one is on a rail', async () => {
    await load([summary({ id: 7, state: 'stopped', stop: { rule: 'budget', reason: 'r', at: '' } }), summary({ id: 8, state: 'building', mode: 'alone' }), summary({ id: 9, state: 'building', mode: 'live' })])
    render(<><SpecStateBadge ticketId={7} status="in_progress" /><SpecStateBadge ticketId={8} status="in_progress" /><SpecStateBadge ticketId={9} status="in_progress" /><SpecStateBadge ticketId={10} status="todo" /></>)
    expect(screen.getByTestId('spec-state-badge-7')).toHaveTextContent('Stopped: Limit')
    expect(screen.getByTestId('spec-state-badge-7')).toHaveAttribute('data-run-state', 'blocked')
    // On a narrow card its words are cut inside the pill, and read whole on hover.
    expect(screen.getByTestId('spec-state-badge-7')).toHaveAttribute('title', 'Stopped: Limit')
    expect(screen.getByText('Stopped: Limit')).toHaveClass('truncate')
    expect(screen.getByTestId('spec-state-badge-8')).toHaveTextContent('On a rail')
    expect(screen.getByTestId('spec-state-badge-9')).toHaveTextContent('Being built')
    // No record: a card from before criteria.
    expect(screen.getByTestId('spec-state-badge-10')).toHaveTextContent('Intent')
    expect(screen.getByTestId('spec-state-badge-10')).toHaveAttribute('data-spec-state', 'intent')
  })
})
