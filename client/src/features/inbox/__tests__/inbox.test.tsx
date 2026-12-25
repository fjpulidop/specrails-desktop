import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate, type Location } from 'react-router-dom'
import { useEffect, useRef, type ReactNode } from 'react'

const h = vi.hoisted(() => ({
  desktop: { projects: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }], activeProjectId: 'p1' as string | null, setActiveProjectId: vi.fn() },
  mode: 'agent' as 'agent' | 'kanban',
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: h.toast }))
vi.mock('../../../hooks/useDesktop', () => ({ useDesktop: () => h.desktop }))
vi.mock('../../../context/UiModeContext', () => ({ useUiMode: () => ({ uiMode: h.mode }) }))

import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { requestOpenInbox } from '../../../lib/inbox-events'
import { shortTime } from '../../../lib/relative-time'
import { InboxProvider, useInbox } from '../context/InboxContext'
import { InboxButton } from '../components/InboxButton'
import { InboxDialog } from '../components/InboxDialog'
import { DISMISSALS_KEY, type InboxItem } from '../lib/inbox-model'
import { OPEN_BUDGET_PANEL_EVENT } from '../../../lib/app-settings-events'
import { attentionPrefsStore } from '../../../lib/attention/attention-prefs-store'
import { SEEN_KEY } from '../lib/inbox-model'
import { cloudStore } from '../../cloud-profiles/lib/cloud-store'
import { specRetries } from '../../specs/lib/spec-retries'

const mk = (over: Partial<InboxItem>): InboxItem => ({
  id: 'p1:delivery:12', projectId: 'p1', projectName: 'Alpha', kind: 'delivery', title: 'Add login', detail: null,
  at: new Date(Date.now() - 2 * 3_600_000).toISOString(), version: 'delivery:word:h1', action: 'open-spec', subjectId: '12', conversationId: 'c1', specId: 12, delivery: { waits: 'word' }, ...over,
})

let items: InboxItem[]
let handlers: Map<string, (m: unknown) => void>
let loc: Location
let fetchMock: ReturnType<typeof vi.fn>

function Probe() { loc = useLocation(); return null }
function Count() { const i = useInbox(); return <span data-testid="count">{i?.count}</span> }

function ws() {
  return { registerHandler: (id: string, fn: (m: unknown) => void) => { handlers.set(id, fn) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' as const }
}
function Shell({ children }: { children?: ReactNode }) {
  return (
    <SharedWebSocketContext.Provider value={ws()}>
      <InboxProvider><InboxButton /><InboxDialog /><Count /><Probe />{children}</InboxProvider>
    </SharedWebSocketContext.Provider>
  )
}
const mount = (route = '/') => render(<MemoryRouter initialEntries={[route]}><Shell /></MemoryRouter>)
const url = () => `${loc.pathname}${loc.search}`

beforeEach(() => {
  localStorage.clear()
  handlers = new Map()
  h.mode = 'agent'
  h.desktop.activeProjectId = 'p1'
  h.desktop.setActiveProjectId = vi.fn()
  h.toast.mockClear(); h.toast.success.mockClear(); h.toast.error.mockClear()
  items = [
    mk({}),
    mk({ id: 'p2:amendment:4:a1', projectId: 'p2', projectName: 'Beta', kind: 'amendment', title: 'Checkout', detail: 'No network in the tests', subjectId: '4', specId: 4, conversationId: null, version: 'amendment:a1', delivery: null }),
    mk({ id: 'p2:stopped:9', projectId: 'p2', projectName: 'Beta', kind: 'stopped', title: 'Search', detail: 'Spent its limit', subjectId: '9', specId: 9, conversationId: null, version: 'stopped:budget:t', delivery: null, stop: { rule: 'budget', reason: 'Spent its limit' } }),
    mk({ id: 'p1:jira:5', projectId: 'p1', kind: 'jira', title: 'PROJ-1 · transition', detail: 'Transition not allowed', action: 'retry-jira', subjectId: '5', conversationId: null, version: 'dead:3:x' }),
  ]
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input)
    if (u.endsWith('/api/inbox')) return { ok: true, status: 200, json: async () => ({ items, projects: [], generatedAt: new Date().toISOString() }) }
    void init
    return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{"ok":true}' }
  })
  global.fetch = fetchMock as never
})
afterEach(() => { vi.useRealTimers() })

const openPanel = async () => {
  fireEvent.click(screen.getByTestId('inbox-button'))
  return screen.findByTestId('inbox-dialog')
}

/** Opens a row's "More actions" menu and picks an item (the menu is portalled to the body). */
function pick(row: HTMLElement, testId: string): void {
  fireEvent.click(within(row).getByTestId('inbox-more'))
  fireEvent.click(screen.getByTestId(testId))
}

describe('Inbox badge and button', () => {
  it('shows the count of items needing you and names it for assistive tech', async () => {
    mount()
    await waitFor(() => expect(screen.getByTestId('inbox-badge')).toHaveTextContent('4'))
    expect(screen.getByTestId('inbox-button')).toHaveAttribute('aria-label', 'Inbox, 4 pending items')
  })

  it('declares its chord for assistive tech and shows it in the tooltip (Ctrl+Alt+I off macOS)', async () => {
    mount()
    const button = await screen.findByTestId('inbox-button')
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+Alt+I')
    expect(button.getAttribute('title')).toContain('(Ctrl+Alt+I)')
  })

  it('has no badge when nothing is waiting', async () => {
    items = []
    mount()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByTestId('inbox-badge')).toBeNull()
    expect(screen.getByTestId('inbox-button')).toHaveAttribute('aria-label', 'Inbox, nothing pending')
  })

  it('renders nothing without a provider (secondary windows)', () => {
    const { container } = render(<MemoryRouter><InboxButton /></MemoryRouter>)
    expect(container.firstChild).toBeNull()
  })
})

describe('Inbox panel', () => {
  it('opens as the ?inbox=1 place and lists items grouped by project', async () => {
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    const dialog = await openPanel()
    expect(url()).toBe('/?inbox=1')
    const groups = within(dialog).getAllByTestId('inbox-group')
    expect(groups.map((g) => g.getAttribute('data-project-id'))).toEqual(['p1', 'p2'])
    expect(within(groups[0]).getAllByTestId('inbox-row')).toHaveLength(2)
    expect(within(groups[1]).getAllByTestId('inbox-row')).toHaveLength(2)
    expect(within(dialog).getAllByText('Change to a criterion asked').length).toBeGreaterThan(0)
  })

  it('says why each item waits, its kind in the status vocabulary', async () => {
    mount()
    const dialog = await openPanel()
    const rows = within(dialog).getAllByTestId('inbox-row')
    const stopped = rows.find((r) => r.getAttribute('data-item-id') === 'p2:stopped:9')!
    // A stopped Spec waits for someone to look: the warning triangle, and the reason in one plain line.
    expect(stopped.querySelector('[data-run-state="blocked"]')).toHaveClass('text-accent-warning')
    expect(stopped).toHaveTextContent('Spec stopped · Spent its limit')
    expect(within(stopped).getByTestId('inbox-primary')).toHaveTextContent('Open Spec')
    const delivery = rows.find((r) => r.getAttribute('data-item-id') === 'p1:delivery:12')!
    expect(delivery).toHaveTextContent('Ready: waits for your word')
  })

  it('keeps one filled primary: row actions are outlined, the cyan is for the focused one', async () => {
    mount()
    const dialog = await openPanel()
    const primaries = within(dialog).getAllByTestId('inbox-primary')
    for (const primary of primaries) {
      expect(primary.className).toContain('border-border')
      expect(primary.className).not.toMatch(/(^|\s)bg-primary(\s|$)/)
      expect(primary.className).toContain('focus-visible:bg-primary')
    }
  })

  it('lands the focus on the first row\'s primary action, not on the close button', async () => {
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    const dialog = await openPanel()
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getAllByTestId('inbox-primary')[0]))
  })

  it('shows the rail track while the first read is in flight', async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    mount('/?inbox=1')
    const loading = await screen.findByTestId('inbox-loading')
    expect(within(loading).getByTestId('rail-track')).toBeInTheDocument()
    expect(loading).toHaveTextContent('Checking your projects')
  })

  it('counts with a neutral badge (the count mixes failures, questions and reviews)', async () => {
    mount()
    const badge = await screen.findByTestId('inbox-badge')
    expect(badge.className).toContain('bg-foreground')
    expect(badge.className).toContain('tabular-nums')
    expect(badge.className).not.toContain('accent-review')
  })

  it('is deep-linkable: ?inbox=1 opens it on load, Escape closes it', async () => {
    mount('/?inbox=1')
    expect(await screen.findByTestId('inbox-dialog')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByTestId('inbox-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('inbox-dialog')).toBeNull())
    expect(loc.search).toBe('')
  })

  it('opens from the window event used by OS notifications', async () => {
    mount()
    act(() => requestOpenInbox())
    expect(await screen.findByTestId('inbox-dialog')).toBeInTheDocument()
  })

  it('shows a calm empty state', async () => {
    items = []
    mount('/?inbox=1')
    expect(await screen.findByTestId('inbox-empty')).toHaveTextContent('Nothing pending')
  })

  it('shows an error state with Try again when the read-model is unreachable and there is nothing cached', async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }))
    mount('/?inbox=1')
    const error = await screen.findByTestId('inbox-error')
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ items, projects: [], generatedAt: '' }) }))
    fireEvent.click(within(error).getByText('Try again'))
    await waitFor(() => expect(screen.getAllByTestId('inbox-row').length).toBe(4))
  })

  it('says so when a refresh fails while a list is showing, and Try again recovers', async () => {
    mount('/?inbox=1')
    await waitFor(() => expect(screen.getAllByTestId('inbox-row').length).toBe(4))
    expect(screen.queryByTestId('inbox-stale')).toBeNull()
    fetchMock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }))
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    const stale = await screen.findByTestId('inbox-stale')
    expect(stale).toHaveTextContent("Couldn't refresh — showing the last list.")
    expect(screen.getAllByTestId('inbox-row').length).toBe(4)
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ items, projects: [], generatedAt: '' }) }))
    fireEvent.click(within(stale).getByText('Try again'))
    await waitFor(() => expect(screen.queryByTestId('inbox-stale')).toBeNull())
  })

  it('walks the rows with the arrow keys', async () => {
    mount('/?inbox=1')
    const dialog = await screen.findByTestId('inbox-dialog')
    await waitFor(() => expect(within(dialog).getAllByTestId('inbox-primary').length).toBe(4))
    const primaries = within(dialog).getAllByTestId('inbox-primary')
    primaries[0].focus()
    fireEvent.keyDown(primaries[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(primaries[1])
    fireEvent.keyDown(primaries[1], { key: 'End' })
    expect(document.activeElement).toBe(primaries[3])
    fireEvent.keyDown(primaries[3], { key: 'Home' })
    expect(document.activeElement).toBe(primaries[0])
  })
})

describe('Primary actions call the real handlers', () => {
  it('Open Spec (same project, Mission mode) replaces the inbox entry with its mission and its Spec panel', async () => {
    mount('/?inbox=1')
    const row = (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === 'p1:delivery:12')!
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    await waitFor(() => expect(url()).toBe('/?mission=c1&spec=12'))
    expect(h.desktop.setActiveProjectId).not.toHaveBeenCalled()
  })

  it('Board mode opens the Spec panel over the board', async () => {
    h.mode = 'kanban'
    mount('/?inbox=1')
    const row = (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === 'p1:delivery:12')!
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    await waitFor(() => expect(url()).toBe('/?spec=12'))
  })

  it('switches project first when the item lives in another one, closes the inbox, then opens its place', async () => {
    const { rerender } = mount('/?inbox=1')
    const row = (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === 'p2:amendment:4:a1')!
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    expect(h.desktop.setActiveProjectId).toHaveBeenCalledWith('p2')
    // The dialog does not outlive the hand-off.
    await waitFor(() => expect(screen.queryByTestId('inbox-dialog')).toBeNull())
    expect(url()).toBe('/')
    h.desktop.activeProjectId = 'p2'
    rerender(<MemoryRouter initialEntries={['/?inbox=1']}><Shell /></MemoryRouter>)
    // MemoryRouter keeps its own history across rerender of the same tree position.
    await waitFor(() => expect(url()).toContain('spec=4'))
  })

  it('Board mode: opening a Spec of another project ends on its Spec panel with the inbox closed, even if route memory navigates first', async () => {
    h.mode = 'kanban'
    items = [mk({ id: 'p2:stopped:7', projectId: 'p2', projectName: 'Beta', kind: 'stopped', title: 'Search', subjectId: '7', specId: 7, conversationId: null, version: 'stopped:x', delivery: null })]
    // Stand-in for useProjectRouteMemory: an ancestor's effect (so it runs AFTER the inbox's) that restores the incoming project's page.
    function RouteMemory({ children }: { children: ReactNode }) {
      const desktop = h.desktop
      const nav = useNavigate()
      const seen = useRef(desktop.activeProjectId)
      useEffect(() => {
        if (seen.current === desktop.activeProjectId) return
        seen.current = desktop.activeProjectId
        nav('/analytics', { replace: true })
      }, [desktop.activeProjectId, nav])
      return <>{children}</>
    }
    const tree = () => (<MemoryRouter initialEntries={['/?inbox=1']}><RouteMemory><Shell /></RouteMemory></MemoryRouter>)
    const { rerender } = render(tree())
    const row = (await screen.findAllByTestId('inbox-row'))[0]
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    h.desktop.activeProjectId = 'p2'
    rerender(tree())
    await waitFor(() => expect(url()).toBe('/?spec=7'))
    expect(screen.queryByTestId('inbox-dialog')).toBeNull()
  })

  it('a reached limit lists in the app\'s words with Raise limit, which opens the limits panel', async () => {
    items = [mk({
      id: 'p1:limit:project:week', kind: 'limit', title: 'Project weekly limit reached', action: 'raise-limit', subjectId: 'project:week', specId: null, delivery: null,
      conversationId: null, version: 'limit:50:x', limit: { scope: 'project', period: 'week', limitUsd: 50, spentUsd: 52.5, resetsAt: '2026-10-26T00:00:00.000Z' },
    })]
    const opened = vi.fn()
    window.addEventListener(OPEN_BUDGET_PANEL_EVENT, opened)
    mount('/?inbox=1')
    const row = (await screen.findAllByTestId('inbox-row'))[0]
    expect(row).toHaveTextContent('Project weekly limit reached')
    expect(row).toHaveTextContent('Work paused')
    expect(row).toHaveTextContent('$52.50 of $50.00 spent')
    expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Raise limit')
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1))
    window.removeEventListener(OPEN_BUDGET_PANEL_EVENT, opened)
  })

  it('Retry re-queues the dead Jira op of the item\'s project', async () => {
    mount('/?inbox=1')
    const row = (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === 'p1:jira:5')!
    expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Retry')
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/projects/p1/jira/outbox/5/retry'))).toBe(true))
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Retrying the Jira update'))
  })
})

describe('An engine that the Specs built alone wait for', () => {
  const NOW = Date.parse('2026-12-25T23:00:00.000Z')
  const engine = (of: string, over: Partial<InboxItem> = {}): InboxItem => mk({
    id: `p2:engine:${of}`, projectId: 'p2', projectName: 'Beta', kind: 'engine', title: of, detail: 'API Error: 401', at: new Date(NOW - 20 * 60_000).toISOString(), version: 'engine:signin:22:40',
    action: 'retry-engine', subjectId: '9', specId: 9, delivery: null, engine: { of, why: 'signin', ...(of === 'claude' ? { command: 'claude auth login' } : {}) }, ...over,
  })
  const answers = (path: string, answer: { status: number; body: unknown }) => {
    const rest = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (...given: Parameters<typeof fetch>) => String(given[0]).endsWith(path) ? new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } }) : rest(...given))
  }
  const asked = (path: string) => fetchMock.mock.calls.filter(([u]) => String(u).endsWith(path)).length
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW }); specRetries.reset() })

  it('is one row with its name and what to type, read whole, and Retry has it tried where the Spec is', async () => {
    items = [engine('claude')]
    answers('/api/projects/p2/tickets/9/build/retry', { status: 202, body: { retrying: 'claude' } })
    mount()
    const row = within(await openPanel()).getByTestId('inbox-row')
    expect(row).toHaveTextContent('Claude')
    const line = within(row).getByText(/Run claude auth login in a terminal on this computer/)
    expect(line.closest('p')).not.toHaveClass('truncate')
    expect(row).not.toHaveTextContent('401')
    fireEvent.click(within(row).getByTestId('inbox-primary'))
    await waitFor(() => expect(asked('/api/projects/p2/tickets/9/build/retry')).toBe(1))
    // It goes on being what they were looking at: it says that it is tried, and a minute later when it was.
    expect(url()).toBe('/?inbox=1')
    expect(within(row).getByTestId('inbox-primary')).toHaveTextContent('Retrying…')
    expect(within(row).getByTestId('inbox-primary')).toBeDisabled()
    expect(within(row).queryByTestId('inbox-last-try')).toBeNull()
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(within(row).getByTestId('inbox-last-try')).toHaveTextContent(`Last try: ${shortTime(NOW)}`)
    expect(within(row).getByTestId('inbox-primary')).toBeEnabled()
    expect(h.toast.success).not.toHaveBeenCalled()
  })

  it('says why it could not be asked, and is there to be tried again', async () => {
    items = [engine('claude')]
    answers('/build/retry', { status: 502, body: { error: 'specrails_failure', detail: 'The store is closed.' } })
    mount()
    const primary = within(await openPanel()).getByTestId('inbox-primary')
    fireEvent.click(primary)
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled())
    expect(primary).toHaveTextContent('Retry')
    expect(primary).toBeEnabled()
  })

  it('calls a local engine as the person named it, and git as git, without asking for the names that the app knows', async () => {
    items = [engine('git', { engine: { of: 'git', why: 'signin' } }), engine('claude')]
    mount()
    const dialog = await openPanel()
    expect(within(dialog).getAllByTestId('inbox-row').map((row) => row.querySelector('p > span:last-child')?.textContent)).toEqual(['Git', 'Claude'])
    expect(asked('/api/available-providers')).toBe(0)
    answers('/api/available-providers', { status: 200, body: { labels: { 'local-1': 'Studio models' } } })
    items = [engine('local-1')]
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(within(dialog).getByTestId('inbox-row')).toHaveTextContent('Sign in to Studio models on this computer'))
    answers('/api/available-providers', { status: 500, body: {} })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(within(dialog).getByTestId('inbox-row')).toHaveTextContent('Sign in to local-1 on this computer'))
  })
})

describe('Row actions: one primary, the rest behind "More actions"', () => {
  it('each row shows ONE action button and a More actions menu with Snooze, Done, read state and Mute', async () => {
    mount('/?inbox=1')
    const rows = await screen.findAllByTestId('inbox-row')
    for (const row of rows) {
      expect(within(row).getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['inbox-primary', 'inbox-more'])
    }
    const row = rows[0]
    const more = within(row).getByTestId('inbox-more')
    expect(more).toHaveAttribute('aria-haspopup', 'menu')
    expect(more.getAttribute('aria-label')).toMatch(/^More actions for /)
    fireEvent.click(more)
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
      'Snooze 1 hour', 'Snooze until tomorrow', 'Done', 'Mark as read', `Mute notifications from ${row.closest('[data-testid="inbox-group"]')!.querySelector('h3 span')!.textContent}`,
    ])
  })

  it('keeps the arrow keys for the menu while it is open, and Escape closes only the menu', async () => {
    mount('/?inbox=1')
    const dialog = await screen.findByTestId('inbox-dialog')
    const row = (await screen.findAllByTestId('inbox-row'))[0]
    const more = within(row).getByTestId('inbox-more')
    more.focus()
    fireEvent.keyDown(more, { key: 'ArrowDown' })
    const menu = await screen.findByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    items[0].focus()
    fireEvent.keyDown(items[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(items[1], { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(dialog).toBeInTheDocument()
    expect(document.activeElement).toBe(more)
  })

  it('the group header has the mute bell and no bare count', async () => {
    mount('/?inbox=1')
    const group = (await screen.findAllByTestId('inbox-group'))[0]
    const header = group.querySelector('h3')!
    expect(header.textContent).toBe(group.querySelector('h3 span')!.textContent)
    expect(within(header).getByTestId('inbox-project-mute').getAttribute('aria-label')).toMatch(/^Mute notifications from /)
  })
})

describe('Snooze and Done', () => {
  const rowOf = async (id: string) => (await screen.findAllByTestId('inbox-row')).find((r) => r.getAttribute('data-item-id') === id)!

  it('Done hides the row, lowers the badge and persists per viewer', async () => {
    mount('/?inbox=1')
    pick(await rowOf('p1:delivery:12'), 'inbox-done')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    expect(screen.queryByText('Add login')).toBeNull()
    expect(JSON.parse(localStorage.getItem(DISMISSALS_KEY)!)['p1:delivery:12']).toMatchObject({ version: 'delivery:word:h1', until: null })
  })

  it('Snooze 1 hour hides the row until it lapses', async () => {
    mount('/?inbox=1')
    const row = await rowOf('p1:delivery:12')
    pick(row, 'inbox-snooze-hour')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    const stored = JSON.parse(localStorage.getItem(DISMISSALS_KEY)!)['p1:delivery:12']
    expect(stored.until).toBeGreaterThan(Date.now() + 59 * 60_000)
    // an hour later the stored snooze no longer applies
    localStorage.setItem(DISMISSALS_KEY, JSON.stringify({ 'p1:delivery:12': { ...stored, until: Date.now() - 1 } }))
  })

  it('Done says what happened, offers Undo, and Undo brings the row back', async () => {
    mount('/?inbox=1')
    pick(await rowOf('p1:delivery:12'), 'inbox-done')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    expect(h.toast).toHaveBeenCalledWith('Marked done', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }))
    const action = h.toast.mock.calls[0][1].action as { onClick: () => void }
    act(() => action.onClick())
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    expect(JSON.parse(localStorage.getItem(DISMISSALS_KEY)!)['p1:delivery:12']).toBeUndefined()
  })

  it('Snooze says until when, offers Undo, and Undo brings the row back', async () => {
    mount('/?inbox=1')
    const row = await rowOf('p1:delivery:12')
    pick(row, 'inbox-snooze-tomorrow')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    const [message, options] = h.toast.mock.calls[0]
    expect(message).toMatch(/^Snoozed until .+/)
    act(() => (options.action as { onClick: () => void }).onClick())
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
  })

  it('moves the focus to the next row when Done removes the one under it (and to the previous at the end)', async () => {
    mount('/?inbox=1')
    const dialog = await screen.findByTestId('inbox-dialog')
    await waitFor(() => expect(within(dialog).getAllByTestId('inbox-primary').length).toBe(4))
    const before = within(dialog).getAllByTestId('inbox-row').map((r) => r.getAttribute('data-item-id'))
    const first = (await rowOf('p1:delivery:12'))
    const heirId = before[before.indexOf('p1:delivery:12') + 1]
    within(first).getByTestId('inbox-more').focus()
    pick(first, 'inbox-done')
    await waitFor(() => expect(document.activeElement?.closest('[data-testid="inbox-row"]')?.getAttribute('data-item-id')).toBe(heirId))
    expect(document.activeElement).toHaveAttribute('data-inbox-primary')
    // the last row hands the focus back to its predecessor
    const rows = within(dialog).getAllByTestId('inbox-row')
    const last = rows[rows.length - 1]
    const previousId = rows[rows.length - 2].getAttribute('data-item-id')
    pick(last, 'inbox-done')
    await waitFor(() => expect(document.activeElement?.closest('[data-testid="inbox-row"]')?.getAttribute('data-item-id')).toBe(previousId))
  })

  it('a dismissed item comes back when its state changes', async () => {
    mount('/?inbox=1')
    pick(await rowOf('p1:delivery:12'), 'inbox-done')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    items = items.map((i) => (i.id === 'p1:delivery:12' ? { ...i, version: 'delivery:word:h2' } : i))
    act(() => handlers.get('inbox')!({ type: 'spec_record_updated', projectId: 'p1' }))
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'), { timeout: 2000 })
  })

  it('honours dismissals stored by an earlier session', async () => {
    localStorage.setItem(DISMISSALS_KEY, JSON.stringify({ 'p1:delivery:12': { version: 'delivery:word:h1', until: null, at: Date.now() } }))
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
  })

  it('works when storage is unavailable', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    mount('/?inbox=1')
    pick(await rowOf('p1:delivery:12'), 'inbox-done')
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('3'))
    spy.mockRestore()
  })
})

describe('Refresh from live events', () => {
  it('refetches (debounced) on attention events of ANY project and ignores unrelated ones', async () => {
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    const reads = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/inbox')).length
    const base = reads()
    act(() => {
      handlers.get('inbox')!({ type: 'queue', projectId: 'p2', jobs: [] })
      handlers.get('inbox')!({ type: 'loop.run_paused', projectId: 'p2' })
    })
    await new Promise((r) => setTimeout(r, 600))
    expect(reads()).toBe(base)
    items = items.slice(0, 1)
    act(() => {
      handlers.get('inbox')!({ type: 'spec_chain_updated', projectId: 'p2' })
      handlers.get('inbox')!({ type: 'jira.outbox_changed', projectId: 'p1' })
    })
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'), { timeout: 2000 })
    expect(reads()).toBe(base + 1)
  })

  it.each(['desktop.project_removed', 'ticket_deleted'])('stops counting what waited in a project, or for a Spec, that is gone (%s)', async (type) => {
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    items = items.slice(0, 1)
    act(() => handlers.get('inbox')!({ type, projectId: 'p2' }))
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'), { timeout: 2000 })
  })

  it('refetches at once when a computer leaves the account, and not with every word of the cloud', async () => {
    mount()
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('4'))
    const reads = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/inbox')).length
    const base = reads()
    const cloud = (left: string[], recent: unknown[] = []) => act(() => cloudStore.apply({ enabled: true, session: 'in', left, recent }))
    try {
      cloud([])
      cloud([], [{ at: 'now' }])
      expect(reads()).toBe(base)
      items = [...items, mk({ id: 'p1:abandoned:7', kind: 'abandoned', title: 'Search the shop', subjectId: '7', specId: 7, version: 'abandoned:Tower', delivery: null, computer: 'Tower' })]
      cloud(['tower'])
      expect(reads()).toBe(base + 1)
      await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('5'))
      cloud(['tower'], [{ at: 'later' }])
      expect(reads()).toBe(base + 1)
    } finally { act(() => cloudStore.reset()) }
  })
})

describe('Unseen items, Dock badge and project mute', () => {
  let badge: { set: ReturnType<typeof vi.fn> }
  let attention: Record<string, unknown>
  const patches: unknown[] = []

  beforeEach(() => {
    attentionPrefsStore.reset()
    patches.length = 0
    badge = { set: vi.fn() }
    attention = { enabled: true, sound: false, dockBadge: true, mutedProjects: [], categories: { question: true, review: true, failed: true, budget: true, done: true } }
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/attention-prefs')) {
        if (init?.method === 'PATCH') {
          const patch = JSON.parse(String(init.body))
          patches.push(patch)
          attention = { ...attention, ...patch }
        }
        return { ok: true, status: 200, json: async () => attention }
      }
      return base(input, init)
    })
  })

  const mountWithBadge = () => render(
    <MemoryRouter initialEntries={['/']}>
      <SharedWebSocketContext.Provider value={ws()}>
        <InboxProvider dockBadge={badge}><InboxButton /><InboxDialog /><Probe /></InboxProvider>
      </SharedWebSocketContext.Provider>
    </MemoryRouter>,
  )

  it('the Dock badge counts unseen items; looking at the inbox clears it', async () => {
    mountWithBadge()
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(4))
    const dialog = await openPanel()
    // Displayed = seen: the badge drops at once, the dots stay for this open session.
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(0))
    expect(within(dialog).getAllByTestId('inbox-unseen-dot')).toHaveLength(4)
    expect(Object.keys(JSON.parse(localStorage.getItem(SEEN_KEY)!))).toHaveLength(4)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('inbox-dialog')).toBeNull())
    const reopened = await openPanel()
    expect(within(reopened).queryAllByTestId('inbox-unseen-dot')).toHaveLength(0)
  })

  it('Mark as unread brings the dot and the badge back; Mark as read clears them', async () => {
    mountWithBadge()
    const dialog = await openPanel()
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(0))
    const row = within(dialog).getAllByTestId('inbox-row')[0]
    pick(row, 'inbox-mark-read')
    expect(within(row).queryByTestId('inbox-unseen-dot')).toBeNull()
    pick(row, 'inbox-mark-unread')
    expect(within(row).getByTestId('inbox-unseen-dot')).toBeInTheDocument()
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(1))
    // Still unread while the inbox stays open (it is not re-marked as seen under the person's finger).
    expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).not.toHaveProperty([row.getAttribute('data-item-id')!])
    pick(row, 'inbox-mark-read')
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(0))
  })

  it('the Dock badge pref off clears the badge', async () => {
    attention.dockBadge = false
    mountWithBadge()
    await waitFor(() => expect(badge.set).toHaveBeenCalled())
    expect(badge.set).not.toHaveBeenCalledWith(4)
    expect(badge.set).toHaveBeenLastCalledWith(null)
  })

  it('the group bell mutes a project and its items stay listed', async () => {
    mountWithBadge()
    await waitFor(() => expect(badge.set).toHaveBeenLastCalledWith(4))
    const dialog = await openPanel()
    const group = within(dialog).getAllByTestId('inbox-group')[1]
    const bell = within(group).getByTestId('inbox-project-mute')
    expect(bell).toHaveAttribute('aria-pressed', 'false')
    expect(bell).toHaveAttribute('aria-label', 'Mute notifications from Beta')
    fireEvent.click(bell)
    await waitFor(() => expect(patches).toEqual([{ mutedProjects: ['p2'] }]))
    await waitFor(() => expect(within(group).getByTestId('inbox-project-mute')).toHaveAttribute('aria-pressed', 'true'))
    expect(within(group).getAllByTestId('inbox-row')).toHaveLength(2)
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('Notifications from Beta muted'))
  })
})
