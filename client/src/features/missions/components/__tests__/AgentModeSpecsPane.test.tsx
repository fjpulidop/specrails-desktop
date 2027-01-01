import { composerDrafts, composerReferenceDrafts, writeComposerDraft, clearSubmittedComposerDraft } from '../../lib/agent-composer-drafts'
import { SPEC_DRAG_TYPE, readSpecDrag, insertDroppedSpec } from '../../lib/agent-spec-drag'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { LocalTicket, TicketStatus } from '../../../../types'
import type { SpecState, SpecSummary } from '../../../specs/lib/spec-record'
import { AgentModeSpecsPane, groupSpecs, specRowTone } from '../AgentModeSpecsPane'

const state = vi.hoisted(() => ({
  tickets: [] as unknown[],
  newTicketIds: new Set<number>(),
  isLoading: false,
  openTicketDetail: vi.fn(),
  closeSpecsPane: vi.fn(),
}))
vi.mock('../../../specs/hooks/useTickets', () => ({
  useTickets: () => ({ tickets: state.tickets, isLoading: state.isLoading, newTicketIds: state.newTicketIds }),
}))
vi.mock('../../../specs/context/TicketDetailModalContext', () => ({
  useTicketDetailModal: () => ({ openTicketDetail: state.openTicketDetail }),
}))
vi.mock('../../context/AgentWorkspaceContext', () => ({
  useAgentWorkspace: () => ({ closeSpecsPane: state.closeSpecsPane }),
}))
const live = vi.hoisted(() => ({
  summaries: new Map<number, unknown>(),
  rails: [] as Array<{ id: number; standing: string }>,
  activeId: 'mission-1' as string | null,
  openMission: vi.fn(),
}))
// What each Spec's record says: the pane reads the state from here, not from the card.
vi.mock('../../../specs/hooks/useSpecSummaries', () => ({ useSpecSummaries: () => live.summaries }))
vi.mock('../../../specs/hooks/useSpecRails', () => ({ useSpecRails: () => ({ rails: live.rails }) }))
vi.mock('../../context/AgentChatContext', () => ({
  useAgentChat: () => ({ active: live.activeId ? { id: live.activeId } : null, prefetchConversation: vi.fn() }),
}))
vi.mock('../../hooks/useOpenMission', () => ({ useOpenMission: () => live.openMission }))

function record(id: number, state: SpecState, over: Partial<SpecSummary> = {}): SpecSummary {
  return { id, state, title: `Spec ${id}`, criteria: { total: 2, accepted: 2, proven: 0, judgement: 0 }, decisions: 0, amendments: { applied: 0, pending: 0 }, marks: 0, findings: { open: 0, blocking: 0 }, ...over }
}
const held = (...records: SpecSummary[]): Map<number, SpecSummary> => new Map(records.map((item) => [item.id, item]))

function spec(id: number, status: TicketStatus, title = `Spec ${id}`): LocalTicket {
  return { id, title, status } as LocalTicket
}

describe('AgentModeSpecsPane', () => {
  it('[spec:mission-specs-pane/pane-layout-behaviour] blocks native text selection during resize and restores it on completion or unmount', () => {
    vi.stubGlobal('PointerEvent', MouseEvent)
    const previousSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    try {
      const handle = screen.getByRole('separator')
      const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 500 })
      fireEvent(handle, down)
      expect(down.defaultPrevented).toBe(true)
      expect(document.body.style.userSelect).toBe('none')
      expect(document.body.style.cursor).toBe('col-resize')
      const select = new Event('selectstart', { cancelable: true })
      document.dispatchEvent(select)
      expect(select.defaultPrevented).toBe(true)
      const pane = handle.parentElement as HTMLElement
      const width = Number.parseFloat(pane.style.width)
      fireEvent.pointerMove(window, { clientX: 480 })
      expect(Number.parseFloat(pane.style.width)).toBe(width + 20)
      fireEvent.pointerUp(window)
      expect(document.body.style.userSelect).toBe(previousSelect)
      expect(document.body.style.cursor).toBe(previousCursor)
      const normalSelect = new Event('selectstart', { cancelable: true })
      document.dispatchEvent(normalSelect)
      expect(normalSelect.defaultPrevented).toBe(false)
      fireEvent.pointerDown(handle, { button: 0, clientX: 500 })
      fireEvent.blur(window)
      expect(document.body.style.userSelect).toBe(previousSelect)
      fireEvent.pointerDown(handle, { button: 0, clientX: 500 })
      view.unmount()
      expect(document.body.style.userSelect).toBe(previousSelect)
      expect(document.body.style.cursor).toBe(previousCursor)
    } finally {
      view.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('anchors the resize handle inside the pane across its full height', () => {
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    const handle = screen.getByRole('separator')
    expect(handle.parentElement).toHaveClass('relative')
    expect(handle).toHaveClass('absolute', 'inset-y-0', 'left-0', 'z-20')
    expect(handle).not.toHaveClass('-translate-x-full')
    fireEvent.click(screen.getByLabelText('Maximize'))
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Restore'))
    expect(screen.getByRole('separator')).toBeInTheDocument()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    composerDrafts.clear()
    composerReferenceDrafts.clear()
    state.tickets = []
    state.isLoading = false
    state.newTicketIds = new Set()
    live.summaries = new Map()
    live.rails = []
    live.activeId = 'mission-1'
  })

  it('[spec:mission-specs-pane/specs-pane-shows-where-each-spec-stands] outlines a Spec being built and opens the mission building it', () => {
    state.tickets = [spec(15, 'in_progress', 'Hide sidebar buttons'), spec(4, 'todo', 'Idle spec')]
    live.rails = [{ id: 15, standing: 'working' }]
    live.summaries = held(record(15, 'building', { mode: 'alone', conversationId: 'mission-other' }), record(4, 'saved'))
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    const row = screen.getByRole('button', { name: /Hide sidebar buttons/ }).parentElement as HTMLElement
    expect(row).toHaveAttribute('data-spec-state', 'building')
    expect(row).toHaveAttribute('data-spec-lit', 'working')
    expect(within(row).getByText('Working alone')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'Open the mission of Spec #15' }))
    expect(live.openMission).toHaveBeenCalledWith('mission-other')

    const idle = screen.getByRole('button', { name: /Idle spec/ }).parentElement as HTMLElement
    expect(idle).toHaveAttribute('data-spec-state', 'saved')
    expect(idle).not.toHaveAttribute('data-spec-lit')
    expect(view.container.querySelectorAll('[data-spec-mission-link]')).toHaveLength(1)
  })

  it('offers no way to the mission when the Spec belongs to the one being looked at, or is closed', () => {
    state.tickets = [spec(15, 'in_progress', 'Here'), spec(16, 'done', 'Long gone')]
    live.summaries = held(record(15, 'building', { conversationId: 'mission-1' }), record(16, 'closed', { conversationId: 'mission-other' }))
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    fireEvent.click(screen.getByRole('button', { name: /Closed/ }))
    expect(screen.getByRole('button', { name: /Long gone/ })).toBeInTheDocument()
    expect(view.container.querySelectorAll('[data-spec-mission-link]')).toHaveLength(0)
  })

  it('[spec:mission-specs-pane/specs-pane-shows-where-each-spec-stands] lights a Spec that waits for the person, naming the rule that stopped it', () => {
    state.tickets = [spec(7, 'in_progress', 'Stopped spec'), spec(8, 'in_progress', 'Asks for a change')]
    live.summaries = held(
      record(7, 'stopped', { mode: 'alone', stop: { rule: 'budget', reason: 'The limit ran out.', at: '2026-12-19T10:00:00Z' } }),
      record(8, 'building', { amendments: { applied: 0, pending: 1 } }),
    )
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    const stopped = screen.getByRole('button', { name: /Stopped spec/ }).parentElement as HTMLElement
    expect(stopped).toHaveAttribute('data-spec-lit', 'blocked')
    expect(within(stopped).getByText('Stopped: Limit')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Asks for a change/ }).parentElement).toHaveAttribute('data-spec-lit', 'needs-input')
  })

  it('[spec:mission-specs-pane/specs-pane-shows-where-each-spec-stands] outlines one that is built alone as its rail stands', () => {
    state.tickets = [spec(15, 'in_progress', 'Waits for its plan')]
    live.rails = [{ id: 15, standing: 'paused-quota' }]
    live.summaries = held(record(15, 'building', { mode: 'alone' }))
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    const row = screen.getByRole('button', { name: /Waits for its plan/ }).parentElement as HTMLElement
    expect(row).toHaveAttribute('data-spec-lit', 'paused')
    expect(within(row).getByText('Paused: usage limit')).toBeInTheDocument()
  })

  it('outlines only what is being built or waits for the person', () => {
    const quiet = { amendments: { applied: 0, pending: 0 } }
    expect(specRowTone('intent', { state: 'intent', ...quiet })).toBeNull()
    expect(specRowTone('saved', { state: 'saved', ...quiet })).toBeNull()
    expect(specRowTone('saved', { state: 'saved', starting: 'live', ...quiet })).toBe('working')
    expect(specRowTone('delivered', { state: 'delivered', ...quiet })).toBeNull()
    expect(specRowTone('closed', undefined)).toBeNull()
    expect(specRowTone('building', { state: 'building', ...quiet })).toBe('working')
    // Another computer builds it: it works while that one is seen, and what it asks is asked there.
    expect(specRowTone('building', { state: 'building', ...quiet }, { seen: null })).toBe('working')
    expect(specRowTone('building', { state: 'building', ...quiet }, { seen: '1 hour ago' })).toBeNull()
    expect(specRowTone('stopped', { state: 'stopped', ...quiet }, { seen: null })).toBeNull()
    expect(specRowTone('stopped', { state: 'stopped', ...quiet })).toBe('blocked')
    // It is not in the account any more: nobody answers there, and nobody builds it either.
    const left = { seen: '', left: true }
    expect(specRowTone('stopped', { state: 'stopped', ...quiet }, left)).toBe('blocked')
    expect(specRowTone('building', { state: 'building', amendments: { applied: 0, pending: 1 } }, left)).toBe('needs-input')
    expect(specRowTone('building', { state: 'building', ...quiet }, left)).toBe('blocked')
    expect(specRowTone('saved', { state: 'saved', ...quiet }, left)).toBeNull()
    expect(specRowTone('building', { state: 'building', amendments: { applied: 0, pending: 2 } })).toBe('needs-input')
  })

  it('[spec:mission-specs-pane/spec-detail-and-chat-reference] drags a spec into the mission draft, hides it, and restores it after removal or send', () => {
    state.tickets = [spec(9, 'todo', 'Drag me')]
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    const data = new Map<string, string>()
    const dataTransfer = { effectAllowed: '', setData: (type: string, value: string) => data.set(type, value) }
    const row = screen.getByRole('button', { name: /Drag me/ })
    expect(row).toHaveAttribute('draggable', 'true')
    fireEvent.dragStart(row, { dataTransfer })
    const chip = readSpecDrag(data.get(SPEC_DRAG_TYPE)!, 'mission-1', 'p1')!
    expect(chip.id).toBe('9')
    act(() => { insertDroppedSpec('mission-1', chip, 0) })
    expect(screen.queryByRole('button', { name: /Drag me/ })).not.toBeInTheDocument()
    act(() => { writeComposerDraft('mission-1', '', []) })
    expect(screen.getByRole('button', { name: /Drag me/ })).toBeInTheDocument()
    act(() => { insertDroppedSpec('mission-1', chip, 0) })
    act(() => { clearSubmittedComposerDraft('mission-1', {
      text: composerDrafts.get('mission-1')!, references: composerReferenceDrafts.get('mission-1')!, attachments: [],
    }) })
    expect(screen.getByRole('button', { name: /Drag me/ })).toBeInTheDocument()
  })

  it('keeps references in other projects and missions from hiding local specs', () => {
    state.tickets = [spec(9, 'todo', 'Local spec')]
    writeComposerDraft('mission-1', '@Other', [{ key: 'other', start: 0, end: 6, chip: {
      kind: 'spec', id: '9', label: 'Other', token: '@Other', projectId: 'p2',
    } }])
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(screen.getByRole('button', { name: /Local spec/ })).toBeInTheDocument()
    view.rerender(<AgentModeSpecsPane projectId="p2" draftKey="mission-2" />)
    expect(screen.getByRole('button', { name: /Local spec/ })).toBeInTheDocument()
  })

  it('animates new arrivals but not the initial load or status updates', () => {
    state.isLoading = true
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    state.tickets = [spec(1, 'todo', 'Existing')]
    state.isLoading = false
    view.rerender(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(view.container.querySelector('[data-spec-arriving]')).toBeNull()
    state.tickets = [spec(1, 'in_progress', 'Existing'), spec(2, 'todo', 'New arrival')]
    state.newTicketIds = new Set([2])
    view.rerender(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(screen.getByRole('button', { name: /New arrival/ }).parentElement).toHaveAttribute('data-spec-arriving', 'true')
    expect(screen.getByRole('button', { name: /Existing/ }).parentElement).not.toHaveAttribute('data-spec-arriving')
  })

  it('[spec:mission-specs-pane/specs-pane-lists-the-project-backlog-with-status] orders open Specs by how far they are and separates closed ones', () => {
    const cards = [spec(1, 'todo'), spec(2, 'todo'), spec(3, 'todo'), spec(4, 'todo'), spec(5, 'todo'), spec(6, 'todo'), spec(7, 'todo'), spec(8, 'todo')]
    // The card's stored status is not what orders them: where each Spec stands is.
    const { open, closed } = groupSpecs(cards, held(
      record(1, 'closed'), record(2, 'saved'), record(3, 'building'), record(4, 'discarded'), record(5, 'delivered'), record(6, 'intent'), record(7, 'saved'), record(8, 'stopped'),
    ))
    expect(open.map((s) => s.id)).toEqual([8, 3, 5, 7, 2, 6])
    expect(closed.map((s) => s.id)).toEqual([4, 1])
  })

  it('reads a card from before Specs had criteria as an Intent, unless it is already done or cancelled', () => {
    const { open, closed } = groupSpecs([spec(1, 'done'), spec(2, 'in_progress'), spec(3, 'cancelled'), spec(4, 'todo')])
    expect(open.map((s) => s.id)).toEqual([4, 2])
    expect(closed.map((s) => s.id)).toEqual([3, 1])
  })

  it('lists open Specs with where they stand and keeps closed ones collapsed until expanded', () => {
    state.tickets = [spec(1, 'done', 'Shipped thing'), spec(2, 'todo', 'Pending thing'), spec(3, 'in_progress', 'Running thing')]
    live.summaries = held(record(1, 'closed'), record(2, 'saved'), record(3, 'building'))
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)

    const running = screen.getByRole('button', { name: /Running thing/ })
    expect(within(running).getByText('#3')).toBeInTheDocument()
    expect(within(running).getByText('Being built')).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: /Pending thing/ })).getByText('Saved')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Shipped thing/ })).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: /Closed/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /Shipped thing/ })).toBeInTheDocument()
  })

  it('opens the spec detail when a spec is clicked', () => {
    state.tickets = [spec(9, 'on_review', 'Review me')]
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    fireEvent.click(screen.getByRole('button', { name: /Review me/ }))
    expect(state.openTicketDetail).toHaveBeenCalledWith(9)
  })

  it('shows the empty state when the project has no specs and closes from the header', () => {
    render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(screen.getByText('No Specs yet — ask the agent to create one')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close Specs' }))
    expect(state.closeSpecsPane).toHaveBeenCalled()
  })

  it('[spec:mission-specs-pane/specs-pane-lists-the-project-backlog-with-status] shows the new state as soon as the Spec changes', () => {
    state.tickets = [spec(4, 'todo', 'Moving spec')]
    live.summaries = held(record(4, 'saved'))
    const view = render(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(within(screen.getByRole('button', { name: /Moving spec/ })).getByText('Saved')).toBeInTheDocument()
    live.summaries = held(record(4, 'delivered'))
    view.rerender(<AgentModeSpecsPane projectId="p1" draftKey="mission-1" />)
    expect(within(screen.getByRole('button', { name: /Moving spec/ })).getByText('Delivered')).toBeInTheDocument()
  })
})
