import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '../../../../test-utils'

let wsHandler: ((msg: unknown) => void) | null = null
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn((_id: string, fn: (msg: unknown) => void) => { wsHandler = fn }), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))

import { OPEN_MISSION_EVENT } from '../../../../lib/mission-events'
import type { RailRow } from '../../../specs/lib/spec-record'
import { SpecRailsList } from '../SpecRailsList'

const row = (over: Partial<RailRow> = {}): RailRow => ({ id: 7, title: 'Export customers', standing: 'working', conversationId: 'conv-7', workedMs: 125_000, spentUsd: 1.25, limit: { minutes: 240, spendUsd: null }, criteria: { total: 4, proven: 1 }, last: { at: new Date().toISOString(), code: 'continued' }, updatedAt: '', ...over })
let rails: RailRow[]
let opened: string[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener

beforeEach(() => {
  rails = []; opened = []; wsHandler = null
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rails, capacity: 2 }), { status: 200, headers: { 'content-type': 'application/json' } })))
  window.addEventListener(OPEN_MISSION_EVENT, hearOpen)
})
afterEach(() => { window.removeEventListener(OPEN_MISSION_EVENT, hearOpen) })

describe('the rails of a project', () => {
  it('says what will show there while there are none', async () => {
    render(<SpecRailsList projectId="p1" />)
    expect(await screen.findByTestId('spec-rails-empty')).toHaveTextContent('No rails yet')
  })

  it('shows one row per Spec built alone: where it stands, what it worked and spent, and the supervisor’s last line', async () => {
    rails = [
      row({ id: 9, title: 'Payments', standing: 'stopped', stop: { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.', at: '' }, last: { at: '', code: 'stopped' } }),
      row(),
      row({ id: 3, title: 'Slugs', standing: 'delivered', spentUsd: null, limit: { minutes: 240, spendUsd: null }, workedMs: 300_000, last: { at: new Date().toISOString(), code: 'finished' } }),
    ]
    render(<SpecRailsList projectId="p1" />)
    const rows = await screen.findAllByTestId('spec-rail-row')
    expect(rows.map((item) => [item.getAttribute('data-spec-id'), item.getAttribute('data-standing')])).toEqual([['9', 'stopped'], ['7', 'working'], ['3', 'delivered']])
    expect(screen.getByTestId('spec-rails-summary')).toHaveTextContent('3 rails · 1 working of 2 places')
    expect(rows[0]).toHaveTextContent('Stopped by: Limit. The time or the spend set for this Spec is used up.')
    expect(rows[1]).toHaveTextContent('Working alone')
    expect(rows[1]).toHaveTextContent('A turn ended without a delivery: it told the agent to go on.')
    expect(rows[1]).toHaveTextContent('1/4 shown')
    expect(rows[1]).toHaveTextContent('2m 5s of 4h')
    expect(rows[1]).toHaveTextContent('$1.25')
    // Once it is over its limit no longer matters, and a spend nobody reported is not shown as zero.
    expect(rows[2]).toHaveTextContent('5m 0s')
    expect(rows[2]).not.toHaveTextContent('of 4h')
    expect(rows[2]).not.toHaveTextContent('$')
  })

  it('opens the Spec’s conversation, or the Spec itself when it has none', async () => {
    rails = [row(), row({ id: 8, conversationId: undefined })]
    const onOpenSpec = vi.fn()
    render(<SpecRailsList projectId="p1" onOpenSpec={onOpenSpec} />)
    const rows = await screen.findAllByTestId('spec-rail-row')
    fireEvent.click(rows[0]!)
    expect(opened).toEqual(['conv-7'])
    fireEvent.click(rows[1]!)
    expect(onOpenSpec).toHaveBeenCalledWith(8)
  })

  it('reads again when a Spec of the project changes, and ignores other projects', async () => {
    rails = [row()]
    render(<SpecRailsList projectId="p1" />)
    await screen.findByTestId('spec-rail-row')
    const reads = (): number => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length
    const before = reads()
    rails = [row({ standing: 'delivering' })]
    act(() => { wsHandler?.({ type: 'spec_record_updated', projectId: 'another', ticketId: 7, summary: {} }) })
    expect(reads()).toBe(before)
    act(() => { wsHandler?.({ type: 'spec_record_updated', projectId: 'p1', ticketId: 7, summary: {} }) })
    await waitFor(() => expect(screen.getByTestId('spec-rail-row')).toHaveAttribute('data-standing', 'delivering'))
  })
})
