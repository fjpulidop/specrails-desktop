import React from 'react'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '../../../../test-utils'
import userEvent from '@testing-library/user-event'

vi.mock('../spec-panel/SpecPanel', () => ({ SpecPanel: ({ specId, heading, onLeave }: { specId: number; heading?: boolean; onLeave?: () => void }) => <div data-testid="spec-panel-stub" data-spec-id={specId} data-heading={String(heading)}><button type="button" onClick={onLeave}>leave</button></div> }))

vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => <span>{children}</span>,
}))
vi.mock('remark-gfm', () => ({ default: () => {} }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: vi.fn(),
    unregisterHandler: vi.fn(),
  }),
}))
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({
    projects: [],
    activeProjectId: 'proj-test',
    setActiveProjectId: vi.fn(),
    addProject: vi.fn(),
    removeProject: vi.fn(),
    isLoading: false,
    isSwitchingProject: false,
  }),
}))
const mockOpenExternalUrl = vi.fn()
vi.mock('../../../../lib/tauri-shell', () => ({ openExternalUrl: (u: string) => mockOpenExternalUrl(u) }))

import { TicketDetailModal } from '../TicketDetailModal'
import type { LocalTicket } from '../../../../types'
import { cloudView } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Radix Select: open the priority trigger from the keyboard, then pick an option. */
function pickPriority(name: RegExp) {
  fireEvent.keyDown(screen.getByTestId('ticket-priority-select'), { key: 'ArrowDown' })
  fireEvent.click(screen.getByRole('option', { name }))
}

function makeTicket(overrides: Partial<LocalTicket> = {}): LocalTicket {
  return {
    id: 1, title: 'Test ticket', description: 'A description', status: 'todo', priority: 'medium',
    labels: ['bug'], assignee: null, prerequisites: [], metadata: {},
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    created_by: 'user', source: 'manual',
    ...overrides,
  }
}

function makeDefaultProps(overrides: Partial<{
  ticket: LocalTicket
  allLabels: string[]
  onClose: () => void
  onSave: (id: number, fields: Partial<LocalTicket>) => Promise<boolean>
  onDelete: (id: number) => Promise<boolean>
}> = {}) {
  return {
    ticket: makeTicket(),
    allLabels: ['bug', 'area:frontend', 'area:backend'],
    onClose: vi.fn(),
    onSave: vi.fn(async () => true),
    onDelete: vi.fn(async () => true),
    ...overrides,
  }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('TicketDetailModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
  })

  describe('board-mode stacking (agent-chat refs)', () => {
    it('sits on the entity layer (z-[65]), above the floating agent panel (z-[60])', () => {
      // Regression: agent-chat ticket-ref chips open this app-root modal while
      // the floating AgentChatPanel (z-[60]) is on screen — at the old z-50 it
      // opened BEHIND the panel. Job detail shares the entity layer; a spec
      // opened from inside it mounts later, so Radix makes it the top layer.
      render(<TicketDetailModal {...makeDefaultProps()} />)
      const overlay = screen.getByTestId('ticket-modal-overlay')
      expect(overlay.classList.contains('z-[65]')).toBe(true)
      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveAttribute('data-dialog-layer', 'entity')
      expect(dialog).toHaveAccessibleName('Test ticket')
    })
  })

  it('is the Spec\'s document and nothing else: no tabs, no timeline, no export', () => {
    render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ id: 7 }) })} />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.queryByTestId('ticket-export-menu')).toBeNull()
  })

  it('says a Spec came from a mission, and never shows a raw stored source', () => {
    const { unmount } = render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ source: 'hub', origin_conversation_id: 'c1' }) })} />)
    expect(screen.getByText('From a mission')).toBeInTheDocument()
    expect(screen.queryByText('hub')).toBeNull()
    unmount()
    render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ source: 'hub', origin_conversation_id: null }) })} />)
    expect(screen.queryByText('hub')).toBeNull()
    expect(screen.queryByText('From a mission')).toBeNull()
  })

  describe('Jira "Go to Ticket" button', () => {
    it('shows the button for a Jira-backed spec and opens it in the default browser', () => {
      const ticket = makeTicket({ source: 'jira', jira_key: 'SKILLS-17', jira_url: 'https://acme.atlassian.net/browse/SKILLS-17' })
      render(<TicketDetailModal {...makeDefaultProps({ ticket })} />)
      const btn = screen.getByTestId('jira-go-to-ticket')
      expect(btn).toHaveTextContent('SKILLS-17')
      fireEvent.click(btn)
      expect(mockOpenExternalUrl).toHaveBeenCalledWith('https://acme.atlassian.net/browse/SKILLS-17')
    })

    it('does not show the button for a non-Jira spec', () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ source: 'manual' }) })} />)
      expect(screen.queryByTestId('jira-go-to-ticket')).not.toBeInTheDocument()
    })

    it('shows the parent epic and opens it in Jira when the spec has one', () => {
      const ticket = makeTicket({
        source: 'jira',
        jira_key: 'SKILLS-17',
        jira_url: 'https://acme.atlassian.net/browse/SKILLS-17',
        jira_epic_key: 'SKILLS-1',
        jira_epic_name: 'Onboarding revamp',
      })
      render(<TicketDetailModal {...makeDefaultProps({ ticket })} />)
      const epic = screen.getByTestId('jira-epic')
      expect(epic).toHaveTextContent('SKILLS-1')
      expect(epic).toHaveTextContent('Onboarding revamp')
      fireEvent.click(screen.getByRole('button', { name: /Onboarding revamp/ }))
      expect(mockOpenExternalUrl).toHaveBeenCalledWith('https://acme.atlassian.net/browse/SKILLS-1')
    })

    it('does not show the epic block when the spec has no epic', () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ source: 'jira', jira_key: 'X-1', jira_url: 'https://a.atlassian.net/browse/X-1' }) })} />)
      expect(screen.queryByTestId('jira-epic')).not.toBeInTheDocument()
    })
  })

  describe('the Spec of the card', () => {
    it('opens as the Spec’s document: the panel leads, without a second title, and the state is a lamp, never a choice', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      const panel = screen.getByTestId('spec-panel-stub')
      expect(panel).toHaveAttribute('data-spec-id', '1')
      expect(panel).toHaveAttribute('data-heading', 'false')
      expect(screen.getAllByTestId('spec-state-badge-1').length).toBeGreaterThan(0)
      expect(screen.queryByTestId('ticket-status-select')).toBeNull()
      // What the old flow offered from here is gone: refine, addenda, the old lanes.
      expect(screen.queryByTestId('continue-editing')).toBeNull()
      expect(screen.queryByTestId('spec-addenda-empty')).toBeNull()
      expect(screen.queryByText('Move to rail')).toBeNull()
    })

    it('keeps the text of a card from before Specs had criteria, folded under its Intent', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      const original = screen.getByTestId('ticket-original-text')
      expect(original).not.toHaveAttribute('open')
      expect(original).toHaveTextContent('The card’s original text')
      expect(original).toHaveTextContent('A description')
    })
  })

  describe('while another computer builds it', () => {
    afterEach(() => cloudStore.reset())
    const elsewhere = () => cloudStore.apply(cloudView({ builds: [{ projectId: 'proj-test', item: { spec: 1 }, computer: { id: 'office', name: 'Office', here: false, lastSeenAt: '' } }] }))

    it('is read and not changed: nothing to edit, save or delete', () => {
      elsewhere()
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.getByTestId('ticket-original-text')).toHaveTextContent('A description')
      expect(screen.queryByRole('button', { name: 'Edit', hidden: true })).toBeNull()
      expect(screen.getByTestId('ticket-priority-select')).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    })

    it('stops being edited when it goes to the other computer with its text open', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Edit', hidden: true }))
      fireEvent.change(screen.getByDisplayValue('A description'), { target: { value: 'Changed' } })
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
      act(elsewhere)
      expect(screen.queryByDisplayValue('Changed')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    })
  })

  describe('while the card changes on another computer', () => {
    const arrived = makeTicket({ priority: 'high', description: 'Written there', labels: ['bug', 'theirs'] })
    const addLabel = (label: string) => {
      fireEvent.click(screen.getByText('Add label'))
      const input = screen.getByPlaceholderText(/Add label/i)
      fireEvent.change(input, { target: { value: label } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }

    it('shows what arrived and saves only what the person touched', async () => {
      const props = makeDefaultProps()
      const { rerender } = render(<TicketDetailModal {...props} />)
      rerender(<TicketDetailModal {...props} ticket={arrived} />)
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
      expect(screen.getByTestId('ticket-priority-select')).toHaveTextContent('High')
      expect(screen.getByTestId('ticket-original-text')).toHaveTextContent('Written there')
      expect(screen.getByText('theirs')).toBeInTheDocument()

      addLabel('mine')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(1, { labels: ['bug', 'theirs', 'mine'] }))
    })

    it('keeps the text and the labels the person is changing', async () => {
      const props = makeDefaultProps()
      const { rerender } = render(<TicketDetailModal {...props} />)
      fireEvent.click(screen.getByRole('button', { name: 'Edit', hidden: true }))
      fireEvent.change(screen.getByDisplayValue('A description'), { target: { value: 'Written here' } })
      fireEvent.click(screen.getByRole('button', { name: 'Remove label bug' }))
      rerender(<TicketDetailModal {...props} ticket={arrived} />)
      expect(screen.getByDisplayValue('Written here')).toBeInTheDocument()
      expect(screen.queryByText('bug')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(1, { description: 'Written here', labels: ['theirs'] }))
    })

    it('follows again what the person changed and put back as it was', () => {
      const props = makeDefaultProps()
      const { rerender } = render(<TicketDetailModal {...props} />)
      fireEvent.click(screen.getByRole('button', { name: 'Edit', hidden: true }))
      fireEvent.change(screen.getByDisplayValue('A description'), { target: { value: 'Changed' } })
      fireEvent.change(screen.getByDisplayValue('Changed'), { target: { value: 'A description' } })
      pickPriority(/^low$/i)
      pickPriority(/^medium$/i)
      addLabel('mine')
      fireEvent.click(screen.getByRole('button', { name: 'Remove label mine' }))
      rerender(<TicketDetailModal {...props} ticket={{ ...arrived, labels: ['bug', 'mine'] }} />)
      expect(screen.getByDisplayValue('Written there')).toBeInTheDocument()
      expect(screen.getByTestId('ticket-priority-select')).toHaveTextContent('High')
      expect(screen.getByText('mine')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    })
  })

  describe('rendering', () => {
    it('renders ticket title', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.getByText('Test ticket')).toBeDefined()
    })

    it('renders ticket description', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.getByText('A description')).toBeDefined()
    })

    it('renders ticket labels', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.getByText('bug')).toBeDefined()
    })

    it('renders ticket ID in header', () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ id: 42 }) })} />)
      expect(screen.getByText('#42')).toBeDefined()
    })

    it('says aloud where its Spec stands with the words that are on screen', () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ id: 42, status: 'done' }) })} />)
      expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/^#42\s?Closed$/)
    })

    it('does not render the On review badge for a todo spec', () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.queryByTestId('ticket-modal-on-review-badge')).toBeNull()
    })

    it('removes the compare affordance when the viewport shrinks below the split threshold', async () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      expect(screen.getByTestId('ticket-modal-more')).toBeInTheDocument()

      window.innerWidth = 800
      fireEvent(window, new Event('resize'))

      await waitFor(() => expect(screen.queryByTestId('ticket-modal-more')).not.toBeInTheDocument())
    })
  })

  describe('close behavior', () => {
    it('calls onClose when the X button is clicked', () => {
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onClose })} />)

      // Close button has X icon (no aria-label), find via SVG class.
      // The overlay portals to document.body, so query the document.
      const closeBtn = document.body.querySelector('.lucide-x')!.closest('button')!
      fireEvent.click(closeBtn)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('gives way to the conversation of its Spec, which would open behind it', () => {
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onClose })} />)
      fireEvent.click(screen.getByText('leave'))
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('calls onClose when backdrop is pressed', async () => {
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onClose })} />)

      // Radix dismisses on a pointer-down outside the panel (the scrim); its
      // outside listener attaches one tick after mount.
      await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
      fireEvent.pointerDown(screen.getByTestId('ticket-modal-overlay'))
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  describe('delete behavior', () => {
    it('deletes at once when Delete is clicked: no confirmation dialog (Undo is the safety net)', async () => {
      const onDelete = vi.fn(async () => true)
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onDelete, onClose })} />)

      fireEvent.click(screen.getByRole('button', { name: /delete/i }))

      await waitFor(() => expect(onDelete).toHaveBeenCalledWith(1))
      expect(screen.queryByTestId('ticket-delete-confirm')).toBeNull()
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    })

    it('stays busy and closes only after a successful delete resolves', async () => {
      let resolveDelete!: (ok: boolean) => void
      const onDelete = vi.fn(() => new Promise<boolean>((resolve) => { resolveDelete = resolve }))
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onDelete, onClose })} />)
      const deleteBtn = screen.getByRole('button', { name: /delete/i })
      fireEvent.click(deleteBtn)

      expect(deleteBtn).toBeDisabled()
      expect(onClose).not.toHaveBeenCalled()
      await act(async () => { resolveDelete(true) })
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    })

    it('stays open and reports an error when delete fails', async () => {
      const { toast } = await import('sonner')
      const onDelete = vi.fn(async () => false)
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onDelete, onClose })} />)
      fireEvent.click(screen.getByRole('button', { name: /delete/i }))

      await waitFor(() => expect(onDelete).toHaveBeenCalledWith(1))
      expect(onClose).not.toHaveBeenCalled()
      expect(toast.error).toHaveBeenCalled()
    })
  })

  describe('priority select', () => {
    it('says nothing of the priority of a card that has none, and lets the person give it any', async () => {
      const onSave = vi.fn(async () => true)
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ priority: null }), onSave })} />)
      expect(screen.getByTestId('ticket-priority-select')).toHaveTextContent('—')
      pickPriority(/^medium$/i)
      fireEvent.click(await screen.findByRole('button', { name: /save/i }))
      await waitFor(() => expect(onSave).toHaveBeenCalledWith(1, { priority: 'medium' }))
    })

    it('shows Save button when priority is changed', async () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)
      pickPriority(/^high$/i)
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /save/i })).toBeDefined()
      })
    })
  })

  describe('save flow', () => {
    it('calls onSave with changed fields and closes on success', async () => {
      const onSave = vi.fn(async () => true)
      const onClose = vi.fn()
      render(<TicketDetailModal {...makeDefaultProps({ onSave, onClose })} />)

      // Change priority to make isDirty=true
      pickPriority(/^high$/i)

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /save/i })).toBeDefined()
      })
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith(1, expect.objectContaining({ priority: 'high' }))
        expect(onClose).toHaveBeenCalled()
      })
    })

    it('shows error toast when save fails', async () => {
      const { toast } = await import('sonner')
      const onSave = vi.fn(async () => false)
      render(<TicketDetailModal {...makeDefaultProps({ onSave })} />)

      pickPriority(/^high$/i)

      await waitFor(() => screen.getByRole('button', { name: /save/i }))
      fireEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled()
      })
    })
  })

  describe('description editing', () => {
    it('enters description edit mode when "Add a description..." is clicked', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ description: '' }) })} />)

      const addDescBtn = screen.getByText('Add a description...')
      fireEvent.click(addDescBtn)

      await waitFor(() => {
        expect(screen.getByPlaceholderText(/Markdown description/i)).toBeDefined()
      })
    })

    it('exits description editing when Done editing is clicked', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ description: '' }) })} />)

      fireEvent.click(screen.getByText('Add a description...'))
      await waitFor(() => screen.getByPlaceholderText(/Markdown description/i))

      const textarea = screen.getByPlaceholderText(/Markdown description/i)
      fireEvent.change(textarea, { target: { value: 'My new description' } })
      fireEvent.click(screen.getByText('Done editing'))

      await waitFor(() => {
        expect(screen.queryByPlaceholderText(/Markdown description/i)).toBeNull()
      })
    })
  })

  describe('label management', () => {
    it('shows label input when "Add label" is clicked', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ labels: [] }) })} />)

      const addLabelBtn = screen.getByText('Add label')
      fireEvent.click(addLabelBtn)

      await waitFor(() => {
        expect(screen.getByPlaceholderText(/Add label/i)).toBeDefined()
      })
    })

    it('adds label when Enter is pressed in label input', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ labels: [] }) })} />)

      fireEvent.click(screen.getByText('Add label'))
      await waitFor(() => screen.getByPlaceholderText(/Add label/i))

      const input = screen.getByPlaceholderText(/Add label/i)
      fireEvent.change(input, { target: { value: 'new-label' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      await waitFor(() => {
        expect(screen.getByText('new-label')).toBeDefined()
      })
    })

    it('hides label input on Escape key', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ labels: [] }) })} />)

      fireEvent.click(screen.getByText('Add label'))
      await waitFor(() => screen.getByPlaceholderText(/Add label/i))

      const input = screen.getByPlaceholderText(/Add label/i)
      fireEvent.keyDown(input, { key: 'Escape' })

      await waitFor(() => {
        expect(screen.queryByPlaceholderText(/Add label/i)).toBeNull()
      })
    })

    it('adds label on blur when input has value', async () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ labels: [] }) })} />)

      fireEvent.click(screen.getByText('Add label'))
      await waitFor(() => screen.getByPlaceholderText(/Add label/i))

      const input = screen.getByPlaceholderText(/Add label/i)
      fireEvent.change(input, { target: { value: 'blur-label' } })
      fireEvent.blur(input)

      await waitFor(() => {
        expect(screen.getByText('blur-label')).toBeDefined()
      })
    })

    it('removes a label when XCircle button is clicked', async () => {
      render(<TicketDetailModal {...makeDefaultProps()} />)

      // 'bug' label is shown — find the button that removes it (aria-label or by proximity)
      // The remove button is inside the label span, after the label text
      const bugLabel = screen.getByText('bug')
      const labelSpan = bugLabel.closest('span')!
      const removeBtn = labelSpan.querySelector('button')!
      fireEvent.click(removeBtn)

      await waitFor(() => {
        // After removal, the label 'bug' should not appear inside a label chip
        // (It might appear as a suggestion, but the label chip is gone)
        const chips = document.querySelectorAll('.bg-accent\\/60')
        const chipTexts = Array.from(chips).map((c) => c.textContent)
        expect(chipTexts.some((t) => t?.includes('bug'))).toBe(false)
      })
    })
  })

  describe('ticket with assignee', () => {
    it('renders assignee field when ticket has assignee', () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ assignee: 'alice' }) })} />)
      expect(screen.getByText('alice')).toBeDefined()
    })
  })
})

describe('TicketDetailModal — Out of scope (non-goals)', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('does not send non-goals when they did not change', async () => {
    const onSave = vi.fn(async () => true)
    render(<TicketDetailModal {...makeDefaultProps({ onSave })} />)
    pickPriority(/^high$/i)
    await waitFor(() => screen.getByRole('button', { name: /save/i }))
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0][1]).not.toHaveProperty('nonGoals')
  })
})

// ─── Modal standard: focus management, layering, terminal header ─────────────

function FocusHarness({ ticket = makeTicket(), onClose }: { ticket?: LocalTicket; onClose?: () => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>open spec</button>
      {open && (
        <TicketDetailModal
          {...makeDefaultProps({ ticket })}
          onClose={() => { onClose?.(); setOpen(false) }}
        />
      )}
    </>
  )
}

describe('TicketDetailModal — modal standard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
  })

  it('traps Tab focus inside the panel', async () => {
    const user = userEvent.setup()
    render(<FocusHarness />)
    await user.click(screen.getByRole('button', { name: 'open spec' }))
    const dialog = screen.getByRole('dialog')
    for (let i = 0; i < 25; i++) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  })

  it('returns focus to the trigger when closed', async () => {
    const user = userEvent.setup()
    render(<FocusHarness />)
    const trigger = screen.getByRole('button', { name: 'open spec' })
    await user.click(trigger)
    await user.click(screen.getByTestId('ticket-modal-close'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('Escape closes the spec modal (there is no delete confirm layer any more)', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<FocusHarness onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'open spec' }))
    expect(screen.getByTestId('ticket-detail-modal')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  const RAILS = [{ id: 'rail-1', label: 'Rail 1', ticketIds: [], status: 'idle' }] as never

  ;(['done', 'cancelled'] as const).forEach((status) => {
    it(`hides Move to rail for a ${status} spec`, () => {
      render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ status }) })} rails={RAILS} onMoveToRail={vi.fn()} />)
      expect(screen.queryByTestId('modal-move-to-rail')).toBeNull()
    })
  })

  it('hides Compare, and the menu with it, when there is no other spec to compare against', () => {
    const ticket = makeTicket()
    render(<TicketDetailModal {...makeDefaultProps({ ticket })} allTickets={[ticket]} />)
    expect(screen.queryByTestId('ticket-modal-compare')).toBeNull()
    expect(screen.queryByTestId('ticket-modal-more')).toBeNull()
  })

  it('keeps Compare in the "more actions" menu when another spec exists', async () => {
    const ticket = makeTicket()
    render(<TicketDetailModal {...makeDefaultProps({ ticket })} allTickets={[ticket, makeTicket({ id: 2, title: 'Other' })]} />)
    expect(screen.queryByTestId('ticket-modal-compare')).toBeNull()
    await userEvent.setup().click(screen.getByTestId('ticket-modal-more'))
    expect(await screen.findByTestId('ticket-modal-compare')).toBeInTheDocument()
    // Compare is all the menu holds: a Spec is not split into Sub-Specs from here any more.
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
})

describe('TicketDetailModal — status primary action', () => {
  it('shows no job action for a todo spec', () => {
    render(<TicketDetailModal {...makeDefaultProps({ ticket: makeTicket({ status: 'todo' }) })} />)
    expect(screen.queryByTestId('modal-primary-action')).toBeNull()
  })
})
