import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'

// The run strip above the composer, fed by a mission extension's live runs (the
// Spec a mission defines and builds reaches it this way).

// ── Mocks ─────────────────────────────────────────────────────────────────────
let wsHandler: ((msg: unknown) => void) | null = null
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (_id: string, fn: (m: unknown) => void) => { wsHandler = fn },
    unregisterHandler: () => { wsHandler = null },
    connectionStatus: 'connected',
  }),
}))

const projects = [
  { id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' },
]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: false }),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn() }),
  Toaster: () => null,
}))

const conv = {
  id: 'c1', title: null, provider: 'claude', model: null, session_id: 'sess-1',
  pinned_project_id: 'p1', reasoning_effort: null,
  created_at: '', updated_at: '',
}
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => [conv]),
    createAgentConversation: vi.fn(async () => conv),
    getAgentConversation: vi.fn(async () => ({ conversation: conv, messages: [] })),
    patchAgentConversation: vi.fn(async () => conv),
    deleteAgentConversation: vi.fn(async () => {}),
    sendAgentMessage: vi.fn(async () => ({ queued: false })),
    abortAgentTurn: vi.fn(async () => {}),
    editQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAvailableProviders: vi.fn(async () => ({ any: true, installed: ['claude'] })),
    getAgentModels: vi.fn(async () => ({
      models: [{ value: 'sonnet', label: 'Sonnet 5.6', default: true }],
      supportsImageInput: true,
      efforts: ['low', 'medium', 'high'],
    })),
  }
})

import * as agentApi from '../../lib/agent-api'
import type { AgentMessage as ApiAgentMessage } from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentConversationView } from '../AgentConversationView'
import { turnEvents } from '../../lib/__tests__/turn-events'
import { MissionExtensionsProvider, type MissionExtensions, type MissionLiveRun } from '../../context/MissionExtensionsContext'
import { RunPrimaryButton } from '../run-primary'

// The extension's runs, in a tiny store so a test can change them live.
let runs: readonly MissionLiveRun[] = []
const listeners = new Set<() => void>()
function setRuns(next: readonly MissionLiveRun[]): void { runs = next; for (const listener of listeners) listener() }
const EXTENSIONS: MissionExtensions = {
  useLiveRuns: () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => runs),
}

const run = (key: string, label: string, tone: MissionLiveRun['tone'], over: Partial<MissionLiveRun> = {}): MissionLiveRun => ({
  key, label, tone, headline: `${label} headline`, panel: <p>{label} panel</p>, ...over,
})

/** Opens the floating panel via the provider. */
function Opener() {
  const a = useAgentChat()
  return <button onClick={a.open}>open-panel</button>
}

async function renderPanel(initial: readonly MissionLiveRun[], messages: ApiAgentMessage[] = []) {
  runs = initial
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conv, messages })
  render(<MissionExtensionsProvider value={EXTENSIONS}><AgentChatProvider><Opener /></AgentChatProvider></MissionExtensionsProvider>)
  await act(async () => { fireEvent.click(screen.getByText('open-panel')) })
  await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
}

/** Mounts the INLINE surface's conversation body directly (Agent-Mode wiring). */
function InlineHarness() {
  const a = useAgentChat()
  return (
    <div>
      <button onClick={() => void a.selectConversation('c1')}>select</button>
      <AgentConversationView variant="inline" />
    </div>
  )
}

const strip = () => screen.queryByTestId('mission-run-strip')
const shownKey = () => screen.getByTestId('mission-run-strip').getAttribute('data-run-key')
const switches = () => within(screen.getByTestId('mission-run-strip')).getAllByTestId('mission-run-strip-switch')
const panel = () => screen.getByTestId('mission-run-strip-panel')
async function openPanel() {
  await act(async () => { fireEvent.click(screen.getByTestId('mission-run-strip-toggle')) })
  await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
}

beforeEach(() => {
  wsHandler = null
  runs = []
  listeners.clear()
  vi.clearAllMocks()
  sessionStorage.clear()
  // The composer reports an invalid Git response explicitly: supply its read-only contract.
  vi.mocked(fetch).mockImplementation(async (url) => ({
    ok: true, status: 200,
    json: async () => String(url).endsWith('/git') ? { git: false, repositoryId: 'primary-p1' } : {},
  }) as Response)
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([conv])
  vi.mocked(agentApi.createAgentConversation).mockResolvedValue(conv)
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: conv, messages: [] })
})

// ── One run ───────────────────────────────────────────────────────────────────
describe('run strip (floating panel)', () => {
  it('a conversation without runs renders no strip', async () => {
    await renderPanel([])
    await screen.findByRole('textbox')
    expect(strip()).toBeNull()
  })

  it('a mission without an extension renders no strip either', async () => {
    render(<AgentChatProvider><Opener /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open-panel')) })
    await screen.findByRole('textbox')
    expect(strip()).toBeNull()
  })

  it('shows the run in plain words with its figures, its state named for a screen reader, and the extension\'s attributes', async () => {
    await renderPanel([run('spec', 'Spec', 'running', { headline: 'Building · step 2 of 5', meta: <span>12 min</span>, attributes: { 'data-spec': 'building' } })])
    const s = await screen.findByTestId('mission-run-strip')
    expect(s).toHaveAttribute('data-run-key', 'spec')
    expect(s).toHaveAttribute('data-spec', 'building')
    expect(within(s).getByTestId('mission-run-strip-headline')).toHaveTextContent('Building · step 2 of 5')
    expect(within(s).getByTestId('mission-run-strip-meta')).toHaveTextContent('12 min')
    expect(within(s).getByTestId('mission-run-strip-toggle')).toHaveTextContent('Running:')
    // One run: its name, no switcher buttons.
    expect(within(s).getByTestId('mission-run-strip-label')).toHaveTextContent('Spec')
    expect(within(s).queryByTestId('mission-run-strip-switch')).toBeNull()
  })

  it('a run that arrives while the mission is open shows at once, and leaves when it ends', async () => {
    await renderPanel([])
    await screen.findByRole('textbox')
    act(() => setRuns([run('spec', 'Spec', 'launching')]))
    expect(await screen.findByTestId('mission-run-strip')).toHaveAttribute('data-run-key', 'spec')
    act(() => setRuns([]))
    await waitFor(() => expect(strip()).toBeNull())
  })
})

// ── The panel ─────────────────────────────────────────────────────────────────
describe('strip panel', () => {
  it('opens above the strip, moves focus into it, and Esc closes it back to the strip', async () => {
    await renderPanel([run('spec', 'Spec', 'decision')])
    await screen.findByTestId('mission-run-strip')
    const toggle = screen.getByTestId('mission-run-strip-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await openPanel()
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAttribute('aria-controls', panel().id)
    expect(panel()).toHaveAccessibleName('Spec details')
    expect(within(panel()).getByText('Spec panel')).toBeInTheDocument()
    await waitFor(() => expect(document.activeElement).toBe(panel()))
    fireEvent.keyDown(panel(), { key: 'Escape' })
    expect(panel()).toHaveAttribute('data-open', 'false')
    expect(document.activeElement).toBe(toggle)
  })

  it('says what the run is about while its panel, which says how it stands, is open', async () => {
    await renderPanel([run('spec', 'Spec', 'info', { headline: 'Ready. Auto Check has read it', title: '#7 Export the customers' })])
    const headline = await screen.findByTestId('mission-run-strip-headline')
    expect(headline).toHaveTextContent('Ready. Auto Check has read it')
    await openPanel()
    expect(headline).toHaveTextContent('#7 Export the customers')
    expect(headline).not.toHaveTextContent('Ready')
    fireEvent.keyDown(panel(), { key: 'Escape' })
    expect(headline).toHaveTextContent('Ready. Auto Check has read it')
  })

  it('takes the room there is above the strip, and gives it back when the composer under it grows', async () => {
    // What holds the strip and not the composer is as tall as the strip, which starts at `top`; the column they are in starts at 100.
    let top = 700
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const isAsTall = this.contains(strip()) && !this.contains(screen.getByRole('textbox'))
      return new DOMRect(0, isAsTall ? top : 100, 800, isAsTall ? 40 : 640)
    })
    const watched: Array<[Element, ResizeObserverCallback]> = []
    vi.stubGlobal('ResizeObserver', class {
      tell: ResizeObserverCallback
      constructor(tell: ResizeObserverCallback) { this.tell = tell }
      observe(part: Element): void { watched.push([part, this.tell]) }
      unobserve(): void {}
      disconnect(): void {}
    })
    await renderPanel([run('spec', 'Spec', 'decision')], [
      { id: 'a1', conversation_id: 'c1', role: 'assistant', content: 'hello there', created_at: '' },
    ])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    expect(panel()).toHaveStyle({ maxHeight: '588px' })
    // The column is as tall as it was: only the conversation, which gives the composer its room, is told that it changed.
    const said = screen.getByText('hello there')
    const growTo = (next: number): void => { top = next; act(() => { for (const [part, tell] of watched) if (part.contains(said) && !part.contains(strip())) tell([], {} as ResizeObserver) }) }
    growTo(660)
    expect(panel()).toHaveStyle({ maxHeight: '548px' })
    // In the smallest window there is little: it is short, and what does not fit is scrolled.
    growTo(200)
    expect(panel()).toHaveStyle({ maxHeight: '88px' })
    vi.unstubAllGlobals()
    rect.mockRestore()
  })

  it('a click in the conversation closes the panel', async () => {
    await renderPanel([run('spec', 'Spec', 'decision')], [
      { id: 'a1', conversation_id: 'c1', role: 'assistant', content: 'hello there', created_at: '' },
    ])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    fireEvent.pointerDown(screen.getByText('hello there'))
    expect(panel()).toHaveAttribute('data-open', 'false')
  })

  it('opens on its own once per token the run sends, never again for the same one', async () => {
    await renderPanel([run('spec', 'Spec', 'decision', { autoOpenToken: 'review-1' })])
    await screen.findByTestId('mission-run-strip')
    await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
    fireEvent.keyDown(panel(), { key: 'Escape' })
    expect(panel()).toHaveAttribute('data-open', 'false')
    // The same token again (the run re-renders): it stays closed.
    act(() => setRuns([run('spec', 'Spec', 'decision', { autoOpenToken: 'review-1', headline: 'Still waiting' })]))
    expect(panel()).toHaveAttribute('data-open', 'false')
    act(() => setRuns([run('spec', 'Spec', 'decision', { autoOpenToken: 'review-2' })]))
    await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
  })

  it('says which each of them is, also when its words are not plain text', async () => {
    await renderPanel([run('a', 'Intent #7', 'info', { headline: <span>Ready</span>, title: '#7 Export the customers' }), run('b', 'Intent #20', 'info', { headline: <span>Ready</span> })])
    await screen.findByTestId('mission-run-strip')
    expect(screen.getAllByTestId('mission-run-strip-switch').map((each) => each.getAttribute('aria-label')).sort()).toEqual(['Intent #20: Intent #20', 'Intent #7: #7 Export the customers'])
  })

  it('of several that ask to be seen at once it opens the one it shows, and none of the others afterwards', async () => {
    const chain = (over: Partial<MissionLiveRun> = {}) => run('chain', 'Chain', 'info', { autoOpenToken: 'plan', panel: <p>The plan</p>, ...over }), spec = run('spec', 'Spec', 'info', { autoOpenToken: 'intent', panel: <p>The Intent</p> })
    await renderPanel([chain(), spec])
    await waitFor(() => expect(screen.getByTestId('mission-run-strip')).toHaveAttribute('data-run-key', 'spec'))
    expect(panel()).toHaveAttribute('data-open', 'true')
    fireEvent.keyDown(panel(), { key: 'Escape' })
    // Another one of them changes: what had asked before is not put in front of them now.
    act(() => setRuns([chain({ autoOpenToken: null }), spec]))
    expect(panel()).toHaveAttribute('data-open', 'false')
    act(() => setRuns([chain({ tone: 'decision', autoOpenToken: 'stopped' }), spec]))
    await waitFor(() => expect(screen.getByTestId('mission-run-strip')).toHaveAttribute('data-run-key', 'chain'))
    expect(panel()).toHaveAttribute('data-open', 'true')
  })

  it('leaves them in the panel they are in when another run asks to be seen, and marks that one beside it', async () => {
    const spec = run('spec', 'Spec', 'info', { panel: <button>Answer</button> }), chain = (over: Partial<MissionLiveRun> = {}) => run('chain', 'Chain', 'info', { panel: <p>The plan</p>, ...over })
    await renderPanel([chain(), spec])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    act(() => within(panel()).getByRole('button', { name: 'Answer' }).focus())
    act(() => setRuns([chain({ tone: 'decision', autoOpenToken: 'stopped' }), spec]))
    expect(screen.getByTestId('mission-run-strip')).toHaveAttribute('data-run-key', 'spec')
    expect(within(panel()).getByRole('button', { name: 'Answer' })).toHaveFocus()
    expect(screen.getByTestId('mission-run-strip-needs-you')).toBeInTheDocument()
  })

  it('folds by itself, once, when what they did in it goes on in the conversation behind', async () => {
    await renderPanel([run('spec', 'Spec', 'info')])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    const pressed = panel().querySelector('button') ?? panel()
    act(() => (pressed as HTMLElement).focus())
    act(() => setRuns([run('spec', 'Spec', 'launching', { autoFoldToken: 'live:7' })]))
    expect(panel()).toHaveAttribute('data-open', 'false')
    // Its card stays at hand, on the strip.
    await waitFor(() => expect(screen.getByTestId('mission-run-strip-toggle')).toHaveFocus())
    // Whoever opens it again keeps it open: it is the same thing that goes on.
    await openPanel()
    act(() => setRuns([run('spec', 'Spec', 'running', { autoFoldToken: 'live:7' })]))
    expect(panel()).toHaveAttribute('data-open', 'true')
  })

  it('and leaves it as it was when that was going on already, or when something asks to be seen at that moment', async () => {
    await renderPanel([run('spec', 'Spec', 'running', { autoFoldToken: 'live:7' })])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    act(() => setRuns([run('spec', 'Spec', 'running', { autoFoldToken: 'live:7', headline: 'Step 2' })]))
    expect(panel()).toHaveAttribute('data-open', 'true')
    act(() => setRuns([run('spec', 'Spec', 'running')]))
    act(() => setRuns([run('spec', 'Spec', 'decision', { autoFoldToken: 'live:8', autoOpenToken: 'asks' })]))
    await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
  })

  it('one that opens by itself leaves the keyboard to whoever is writing, and Esc there closes only it', async () => {
    await renderPanel([run('spec', 'Spec', 'info')])
    await screen.findByTestId('mission-run-strip')
    const box = within(screen.getByTestId('agent-composer-dock')).getByRole('textbox')
    act(() => box.focus())
    act(() => setRuns([run('spec', 'Spec', 'decision', { autoOpenToken: 'review-1' })]))
    await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
    await act(async () => { await new Promise(requestAnimationFrame) })
    expect(box).toHaveFocus()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(panel()).toHaveAttribute('data-open', 'false')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(box).toHaveFocus()
  })

  const frames = () => act(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame) })
  it('and it leaves it to them every time, also after they had opened it and closed it themselves', async () => {
    await renderPanel([run('spec', 'Spec', 'info')])
    await screen.findByTestId('mission-run-strip')
    await openPanel(); await frames()
    await act(async () => { fireEvent.click(screen.getByTestId('mission-run-strip-toggle')) })
    expect(panel()).toHaveAttribute('data-open', 'false')
    const box = within(screen.getByTestId('agent-composer-dock')).getByRole('textbox')
    act(() => box.focus())
    for (const token of ['review-1', 'review-1:asks']) {
      act(() => setRuns([run('spec', 'Spec', 'decision', { autoOpenToken: token })]))
      await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
      await frames()
      expect(box).toHaveFocus()
      fireEvent.keyDown(box, { key: 'Escape' })
      expect(panel()).toHaveAttribute('data-open', 'false')
    }
  })

  it('one that asks again while they answer in it leaves them where they are', async () => {
    const asks = (token: string) => [run('spec', 'Spec', 'decision', { autoOpenToken: token, panel: <><button>First</button><button>Second</button></> })]
    await renderPanel(asks('asks:1'))
    await waitFor(() => expect(panel()).toHaveFocus())
    const second = within(panel()).getByRole('button', { name: 'Second' })
    act(() => second.focus())
    act(() => setRuns(asks('asks:2')))
    await frames()
    expect(second).toHaveFocus()
  })
})

// ── The primary action the run's panel declares ───────────────────────────────
describe('the strip primary', () => {
  it('an OUTWARD primary is never fired from the strip: it opens the panel focused on its own control', async () => {
    const launched = vi.fn()
    await renderPanel([run('spec', 'Spec', 'decision', {
      panel: <RunPrimaryButton primary={{ id: 'launch', label: 'Launch', kind: 'outward' }} onClick={launched}>Launch the Spec</RunPrimaryButton>,
    })])
    const s = await screen.findByTestId('mission-run-strip')
    const primary = await within(s).findByTestId('mission-run-strip-primary')
    expect(primary).toHaveTextContent('Launch')
    expect(primary).toHaveAttribute('title', "Opens its card so you can confirm there")
    await act(async () => { fireEvent.click(primary) })
    expect(launched).not.toHaveBeenCalled()
    const control = within(panel()).getByRole('button', { name: 'Launch the Spec' })
    await waitFor(() => expect(document.activeElement).toBe(control))
    // The panel shows the action now: the strip does not repeat it.
    expect(screen.queryByTestId('mission-run-strip-primary')).toBeNull()
    fireEvent.click(control)
    expect(launched).toHaveBeenCalledTimes(1)
  })

  it('a LOCAL primary runs in one click, in place', async () => {
    const resumed = vi.fn()
    await renderPanel([run('spec', 'Spec', 'paused', {
      panel: <RunPrimaryButton primary={{ id: 'resume', label: 'Resume', kind: 'local' }} onClick={resumed}>Resume</RunPrimaryButton>,
    })])
    const primary = await screen.findByTestId('mission-run-strip-primary')
    await act(async () => { fireEvent.click(primary) })
    expect(resumed).toHaveBeenCalledTimes(1)
    expect(panel()).toHaveAttribute('data-open', 'false')
  })

  it('a run at work offers no primary; one that asks for it (wantsPrimary) does even in a calm tone', async () => {
    const declared = <RunPrimaryButton primary={{ id: 'open', label: 'Review', kind: 'outward' }} onClick={() => undefined}>Review</RunPrimaryButton>
    await renderPanel([run('spec', 'Spec', 'running', { panel: declared })])
    await screen.findByTestId('mission-run-strip')
    expect(screen.queryByTestId('mission-run-strip-primary')).toBeNull()
    act(() => setRuns([run('spec', 'Spec', 'info', { panel: declared, wantsPrimary: true })]))
    expect(await screen.findByTestId('mission-run-strip-primary')).toHaveTextContent('Review')
  })
})

// ── Several runs ──────────────────────────────────────────────────────────────
describe('several live runs', () => {
  const two = [run('spec', 'Spec', 'running'), run('chain', 'Chain', 'decision')]

  it('shows the most urgent run (waiting for you over running) with a switcher, never stacked strips', async () => {
    await renderPanel(two)
    await screen.findByTestId('mission-run-strip')
    expect(screen.getAllByTestId('mission-run-strip')).toHaveLength(1)
    expect(shownKey()).toBe('chain')
    expect(switches().map((button) => button.textContent)).toEqual(['Chain', 'Spec'])
    expect(switches()[0]).toHaveAttribute('aria-pressed', 'true')
    // Both panels stay mounted (each declares its run's primary).
    expect(within(panel()).getByText('Spec panel')).toBeInTheDocument()
    expect(within(panel()).getByText('Chain panel')).toBeInTheDocument()
  })

  it('the person’s pick holds (session-only): a run that newly needs them is marked and announced, never swapped in', async () => {
    await renderPanel(two)
    await screen.findByTestId('mission-run-strip')
    fireEvent.click(switches()[1])
    expect(shownKey()).toBe('spec')
    expect(sessionStorage.getItem('specrails-desktop:run-strip-pick:c1')).toBe('spec')
    act(() => setRuns([...two, run('plan', 'Plan', 'decision')]))
    const marked = await waitFor(() => {
      const button = switches().find((candidate) => candidate.getAttribute('data-run-key') === 'plan')
      expect(button).toBeDefined()
      return button!
    })
    expect(shownKey()).toBe('spec')
    expect(within(marked).getByTestId('mission-run-strip-needs-you')).toHaveTextContent('needs your attention')
    await waitFor(() => expect(screen.getByTestId('mission-run-strip-announcer')).toHaveTextContent('Plan needs your attention'))
    // Showing it clears the mark.
    fireEvent.click(marked)
    expect(shownKey()).toBe('plan')
    expect(screen.queryByTestId('mission-run-strip-needs-you')).toBeNull()
  })

  it('an open panel is never swapped: the new urgent run waits in the switcher', async () => {
    await renderPanel([run('spec', 'Spec', 'running')])
    await screen.findByTestId('mission-run-strip')
    await openPanel()
    act(() => setRuns([run('spec', 'Spec', 'running'), run('chain', 'Chain', 'decision')]))
    await waitFor(() => expect(screen.getByTestId('mission-run-strip-needs-you')).toBeInTheDocument())
    expect(shownKey()).toBe('spec')
    expect(panel()).toHaveAttribute('data-open', 'true')
  })

  it('a press does what it was made on, also where a button does not take the focus: nothing changes under the pointer', async () => {
    const built = vi.fn()
    await renderPanel([run('chain', 'Chain', 'running'), run('spec', 'Spec', 'info', {
      autoOpenToken: 'intent-1', wantsPrimary: true,
      panel: <RunPrimaryButton primary={{ id: 'build', label: 'Build', kind: 'local' }} onClick={built}>Build it</RunPrimaryButton>,
    })])
    await screen.findByTestId('mission-run-strip')
    await waitFor(() => expect(panel()).toHaveFocus())
    fireEvent.keyDown(panel(), { key: 'Escape' })
    expect(panel()).toHaveAttribute('data-open', 'false')
    expect(shownKey()).toBe('spec')
    // In the window of a Mac the press gives the focus to what is around the button and takes it, or to nobody.
    const button = screen.getByTestId('mission-run-strip-primary'), around = button.parentElement!.closest<HTMLElement>('[tabindex]')
    act(() => { if (around) around.focus(); else (document.activeElement as HTMLElement).blur() })
    expect(shownKey()).toBe('spec')
    expect(button).toBeInTheDocument()
    fireEvent.click(button)
    expect(built).toHaveBeenCalledTimes(1)
  })

  it('an idle strip (nothing picked, closed, focus elsewhere) follows the most urgent run on its own', async () => {
    await renderPanel([run('spec', 'Spec', 'running')])
    await screen.findByTestId('mission-run-strip')
    act(() => setRuns([run('spec', 'Spec', 'running'), run('chain', 'Chain', 'decision')]))
    await waitFor(() => expect(shownKey()).toBe('chain'))
    expect(screen.queryByTestId('mission-run-strip-needs-you')).toBeNull()
  })

  it('more than three runs: the shown one, the two most urgent and "+N"', async () => {
    await renderPanel([run('a', 'Alpha', 'running'), run('b', 'Beta', 'running'), run('c', 'Gamma', 'failed'), run('d', 'Delta', 'decision')])
    const s = await screen.findByTestId('mission-run-strip')
    expect(shownKey()).toBe('d')
    expect(switches().map((button) => button.textContent)).toEqual(['Delta', 'Gamma', 'Alpha'])
    const more = within(s).getByTestId('mission-run-strip-more')
    expect(more).toHaveTextContent('+1')
    fireEvent.click(more)
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem'))
    expect(shownKey()).toBe('b')
  })

  it('the "+N" menu works from the keyboard: arrows, Home/End, roving focus, Esc back to its button', async () => {
    await renderPanel([run('a', 'Alpha', 'running'), run('b', 'Beta', 'running'), run('c', 'Gamma', 'running'), run('d', 'Delta', 'failed'), run('e', 'Epsilon', 'decision')])
    const s = await screen.findByTestId('mission-run-strip')
    const more = within(s).getByTestId('mission-run-strip-more')
    expect(more).toHaveTextContent('+2')
    more.focus()
    fireEvent.keyDown(more, { key: 'ArrowDown' })
    const menu = screen.getByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    await waitFor(() => expect(document.activeElement).toBe(items[0]))
    expect(items[0]).toHaveAttribute('tabindex', '0')
    expect(items[1]).toHaveAttribute('tabindex', '-1')
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(items[1]))
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(items[0]))
    fireEvent.keyDown(menu, { key: 'End' })
    await waitFor(() => expect(document.activeElement).toBe(items[1]))
    fireEvent.keyDown(menu, { key: 'Home' })
    await waitFor(() => expect(document.activeElement).toBe(items[0]))
    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(more)
  })

  it('a run leaving the strip keeps the others', async () => {
    await renderPanel(two)
    await screen.findByTestId('mission-run-strip')
    act(() => setRuns([two[0]]))
    await waitFor(() => expect(shownKey()).toBe('spec'))
    expect(screen.getByTestId('mission-run-strip-switcher').textContent).toBe('Spec')
  })
})

// ── Surfaces ──────────────────────────────────────────────────────────────────
describe('surfaces', () => {
  it('the Agent-Mode INLINE conversation view renders the same strip', async () => {
    runs = [run('spec', 'Spec', 'decision')]
    render(<MissionExtensionsProvider value={EXTENSIONS}><AgentChatProvider><InlineHarness /></AgentChatProvider></MissionExtensionsProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select')) })
    const s = await screen.findByTestId('mission-run-strip')
    expect(within(s).getByTestId('mission-run-strip-headline')).toHaveTextContent('Spec headline')
  })
})

// ── Thinking halo on the flat composer surface (Settings ▸ Effects) ────────────
describe('thinking halo on the composer dock', () => {
  it('orbits the flat input surface while a turn streams and fades once it settles; off ⇒ absent', async () => {
    const { resetEffectsPrefsCache, setEffectsPrefs } = await import('../../../settings/lib/effects-prefs')
    localStorage.clear(); resetEffectsPrefsCache()
    render(<AgentChatProvider><InlineHarness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('select')) })
    const dockCard = await screen.findByTestId('agent-composer-dock')
    expect(within(dockCard).getByTestId('agent-thinking-halo')).toHaveAttribute('data-active', 'false')
    // The ring follows the single visible input surface and its new radius.
    const inputBox = within(dockCard).getByTestId('agent-composer-box')
    expect(inputBox).toHaveClass('rounded-panel')
    expect(dockCard.querySelector('[data-testid="agent-thinking-halo"]')?.parentElement).toBe(inputBox)
    const turn = turnEvents(wsHandler!, 'c1')
    await act(async () => { turn.say('Thinking done') })
    expect(within(dockCard).getByTestId('agent-thinking-halo')).toHaveAttribute('data-active', 'true')
    expect(within(dockCard).getByTestId('builder-halo')).toHaveStyle({ inset: '-1px' })
    expect(within(dockCard).getByTestId('builder-halo').firstElementChild).toHaveAttribute('style', expect.stringContaining('var(--radius-panel)'))
    await act(async () => { turn.close(); turn.done() })
    expect(within(dockCard).getByTestId('agent-thinking-halo')).toHaveAttribute('data-active', 'false')
    await act(async () => { setEffectsPrefs({ agentThinkingHalo: false }) })
    expect(within(dockCard).queryByTestId('agent-thinking-halo')).toBeNull()
  })
})

// ── Keyboard: conversation-scoped shortcuts (run-strip-keys.ts) ────────────────
describe('run strip keyboard', () => {
  const two = [run('spec', 'Spec', 'running'), run('chain', 'Chain', 'decision')]
  const altR = (target: Element) => fireEvent.keyDown(target, { key: '®', code: 'KeyR', altKey: true })
  const altBracket = (target: Element, side: 'left' | 'right') =>
    fireEvent.keyDown(target, { key: side === 'left' ? '“' : '‘', code: side === 'left' ? 'BracketLeft' : 'BracketRight', altKey: true })

  it('⌥R jumps from the composer to the strip, again toggles its details, and Esc goes back to the composer', async () => {
    await renderPanel(two)
    const s = await screen.findByTestId('mission-run-strip')
    const toggle = within(s).getByTestId('mission-run-strip-toggle')
    expect(toggle).toHaveAttribute('aria-keyshortcuts', 'Alt+R')
    expect(toggle.getAttribute('title')).toMatch(/^Show details \((⌥R|Alt\+R)\)$/)
    const composer = await screen.findByRole('textbox')
    composer.focus()
    // Modifier-based: it works while typing, and the Option character is not typed.
    expect(altR(composer)).toBe(false)
    expect(document.activeElement).toBe(toggle)
    await act(async () => { altR(toggle) })
    await waitFor(() => expect(panel()).toHaveAttribute('data-open', 'true'))
    await waitFor(() => expect(document.activeElement).toBe(panel()))
    await act(async () => { altR(panel()) })
    expect(panel()).toHaveAttribute('data-open', 'false')
    expect(document.activeElement).toBe(toggle)
    fireEvent.keyDown(toggle, { key: 'Escape' })
    expect(document.activeElement).toBe(composer)
  })

  it('⌥] / ⌥[ cycle the shown run outside text fields (announced), never while typing', async () => {
    await renderPanel(two)
    await screen.findByTestId('mission-run-strip')
    expect(shownKey()).toBe('chain')
    expect(switches()[0].getAttribute('title')).toMatch(/Switch: (⌥\[ ⌥\]|Alt\+\[ Alt\+\])/)
    const composer = await screen.findByRole('textbox')
    composer.focus()
    // In a text field the bracket keys type (Option+[ is "[" on several layouts).
    expect(altBracket(composer, 'right')).toBe(true)
    expect(shownKey()).toBe('chain')
    await act(async () => { altR(composer) })
    await act(async () => { altBracket(document.activeElement!, 'right') })
    expect(shownKey()).toBe('spec')
    expect(screen.getByTestId('mission-run-strip-announcer')).toHaveTextContent('Showing Spec: Spec headline')
    // The bar re-keys on a new run: focus stays in the strip.
    await waitFor(() => expect(screen.getByTestId('mission-run-strip').contains(document.activeElement)).toBe(true))
    await act(async () => { altBracket(document.activeElement!, 'left') })
    expect(shownKey()).toBe('chain')
  })

  it('← / → move along the switcher; ⌘/Ctrl combinations are left to the app', async () => {
    await renderPanel(two)
    await screen.findByTestId('mission-run-strip')
    const buttons = switches()
    buttons[0].focus()
    fireEvent.keyDown(buttons[0], { key: 'ArrowRight' })
    expect(document.activeElement).toBe(buttons[1])
    fireEvent.keyDown(buttons[1], { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(buttons[0])
    expect(fireEvent.keyDown(document.body, { key: 'r', code: 'KeyR', altKey: true, metaKey: true })).toBe(true)
    expect(document.activeElement).toBe(buttons[0])
  })

  it('a mission without runs takes no shortcut (the key types as usual)', async () => {
    await renderPanel([])
    const composer = await screen.findByRole('textbox')
    composer.focus()
    expect(altR(composer)).toBe(true)
    expect(document.activeElement).toBe(composer)
  })
})
