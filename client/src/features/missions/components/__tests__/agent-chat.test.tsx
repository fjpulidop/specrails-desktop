import { SPEC_DRAG_TYPE } from '../../lib/agent-spec-drag'
import { describe, it, expect, beforeEach, onTestFinished, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'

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
  { id: 'p2', name: 'deckdex', slug: 'deckdex', path: '/deck', provider: 'claude' },
]
vi.mock('../../../../hooks/useDesktop', () => ({
  useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }),
}))

vi.mock('../../../providers/hooks/useAvailableProviders', () => ({
  useAvailableProviders: () => ({
    available: { claude: true, codex: true, gemini: true, kimi: true },
    availableIds: ['claude', 'codex', 'gemini', 'kimi'],
    issues: {},
    launchDescriptors: {},
    loading: false,
  }),
}))

const api = {
  // A mission in progress (an agent session exists); an unstarted one reads as the new-mission screen.
  conv: { id: 'c1', title: null, provider: 'claude', model: null, session_id: 'sess-1', pinned_project_id: null, created_at: '', updated_at: '' },
}
vi.mock('../../lib/agent-api', async (orig) => {
  const actual = await orig<typeof import('../../lib/agent-api')>()
  return {
    ...actual,
    listAgentConversations: vi.fn(async () => []),
    createAgentConversation: vi.fn(async () => api.conv),
    getAgentConversation: vi.fn(async () => ({ conversation: api.conv, messages: [] })),
    patchAgentConversation: vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ ...api.conv, ...patch})),
    deleteAgentConversation: vi.fn(async () => {}),
    sendAgentMessage: vi.fn(async () => ({ queued: false })),
    uploadAgentAttachment: vi.fn(async (_conversationId: string, file: File) => ({
      id: 'att-1',
      filename: file.name,
      storedName: `stored-${file.name}`,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      addedAt: '',
    })),
    listAgentAttachments: vi.fn(async () => []),
    fetchAgentAttachmentBlob: vi.fn(async () => new Blob(['x'], { type: 'application/octet-stream' })),
    abortAgentTurn: vi.fn(async () => ({ aborted: true })),
    editQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    steerQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    removeQueuedAgentMessage: vi.fn(async () => 'saved' as const),
    getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
    enableMcp: vi.fn(async () => {}),
    getAgentModels: vi.fn(async (p: string) => ({
      models: p === 'codex'
        ? [{ value: 'gpt-5.5', label: 'GPT-5.5', default: true }, { value: 'gpt-5.4', label: 'GPT-5.4' }]
        : p === 'kimi'
          ? [{ value: 'k3', label: 'Kimi K3', default: true }, { value: 'kimi-for-coding', label: 'Kimi for Coding' }]
        : [{ value: 'sonnet', label: 'Sonnet 5.6', default: true }, { value: 'opus', label: 'Claude Opus' }],
      supportsImageInput: p !== 'gemini',
      customModelAliases: p === 'kimi',
      efforts: p === 'gemini'
        ? []
        : p === 'codex'
          ? ['minimal', 'low', 'medium', 'high']
          : p === 'kimi'
            ? ['low', 'high', 'max']
            : ['low', 'medium', 'high', 'xhigh'],
    })),
  }
})

const mockOpenWebView = vi.fn()
vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => ({ openWebView: mockOpenWebView, canOpenWebView: true }),
}))

// Queue-edit surfaces its dispatched-race notice via sonner — mock to assert.
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}))

import { toast } from 'sonner'
import { ApiResponseError } from '../../../../lib/api-response'
import * as agentApi from '../../lib/agent-api'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { useStreamingConversationIds } from '../../hooks/useAgentLive'
import { useLiveTurn } from '../../hooks/__tests__/live-turn'
import { turnEvents } from '../../lib/__tests__/turn-events'
import { toolLabel } from '../../lib/tool-label'
import { AgentWorkspaceProvider, useAgentWorkspace } from '../../context/AgentWorkspaceContext'
import { AgentComposer, __clearComposerDrafts } from '../AgentComposer'
import { AgentProjectSelector } from '../AgentProjectSelector'
import i18next from 'i18next'
import { AgentBubble } from '../AgentBubble'
import { AgentMessage } from '../AgentMessage'

beforeEach(() => {
  wsHandler = null
  vi.clearAllMocks()
  __clearComposerDrafts()
  vi.mocked(agentApi.listAgentConversations).mockResolvedValue([])
  vi.mocked(agentApi.createAgentConversation).mockResolvedValue(api.conv)
  vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv, messages: [] })
  // Whole: what a test before was to be answered once may be left.
  vi.mocked(agentApi.sendAgentMessage).mockReset().mockResolvedValue({ queued: false })
  vi.mocked(agentApi.getMcpStatus).mockResolvedValue({ enabled: true, running: true })
  vi.mocked(agentApi.editQueuedAgentMessage).mockResolvedValue('saved')
  vi.mocked(agentApi.steerQueuedAgentMessage).mockResolvedValue('saved')
  vi.mocked(agentApi.removeQueuedAgentMessage).mockResolvedValue('saved')
  vi.mocked(agentApi.uploadAgentAttachment).mockImplementation(async (_conversationId: string, file: File) => ({
    id: 'att-1',
    filename: file.name,
    storedName: `stored-${file.name}`,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    addedAt: '',
  }))
  vi.mocked(agentApi.listAgentAttachments).mockResolvedValue([])
  vi.mocked(agentApi.fetchAgentAttachmentBlob).mockResolvedValue(new Blob(['x'], { type: 'application/octet-stream' }))
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:agent-attachment'),
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  })
})

import { editorText, inputEditor, insertEditorText, selectEditor, visibleNodeText } from './editor-harness'

// ── AgentProjectSelector ──────────────────────────────────────────────────────
describe('AgentProjectSelector', () => {
  it('shows Home when nothing pinned and lists projects on open', () => {
    const onSelect = vi.fn()
    render(<AgentProjectSelector pinnedProjectId={null} onSelect={onSelect} />)
    expect(screen.getByText('Home')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Home'))
    expect(screen.getByText('acme-api')).toBeInTheDocument()
    fireEvent.click(screen.getByText('acme-api'))
    expect(onSelect).toHaveBeenCalledWith('p1')
  })

  it('shows the pinned project name', () => {
    render(<AgentProjectSelector pinnedProjectId="p2" onSelect={vi.fn()} />)
    expect(screen.getByText('deckdex')).toBeInTheDocument()
  })

  it('supports keyboard search/selection and restores focus to the trigger', () => {
    const onSelect = vi.fn()
    render(<AgentProjectSelector pinnedProjectId={null} onSelect={onSelect} />)
    const trigger = screen.getByRole('button', { name: 'Home' })

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const search = screen.getByRole('combobox', { name: 'Search projects…' })
    fireEvent.change(search, { target: { value: 'deck' } })
    expect(search.getAttribute('aria-activedescendant')).toMatch(/-option-1$/)
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(onSelect).toHaveBeenCalledWith('p2')
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('clears a search when the dropdown closes without a selection', () => {
    render(<AgentProjectSelector pinnedProjectId={null} onSelect={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'Home' })
    fireEvent.click(trigger)
    fireEvent.change(screen.getByRole('combobox', { name: 'Search projects…' }), { target: { value: 'deck' } })
    fireEvent.mouseDown(document.body)

    fireEvent.click(trigger)
    expect(screen.getByRole('combobox', { name: 'Search projects…' })).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
  })

  it('does not unpin the project when a search has no matches and Enter is pressed', () => {
    const onSelect = vi.fn()
    render(<AgentProjectSelector pinnedProjectId="p1" onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: 'acme-api' }))
    const search = screen.getByRole('combobox', { name: 'Search projects…' })
    fireEvent.change(search, { target: { value: 'no-such-project' } })

    expect(search).not.toHaveAttribute('aria-activedescendant')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()
  })
})

/** The composer while a turn streams: a stable accessible name, the queue placeholder. */
function queueBox(): HTMLElement {
  const box = screen.getByRole('textbox', { name: 'Message to the agent' })
  expect(box).toHaveAttribute('data-placeholder', 'Add a message to the queue…')
  return box
}

/** What the server sends of the turns of a mission. */
const turnOf = (conversationId: string, turnId?: string) => turnEvents((message) => wsHandler!(message), conversationId, turnId)

describe('toolLabel', () => {
  const t = i18next.getFixedT('en', 'agent') as unknown as Parameters<typeof toolLabel>[1]
  it('says in a word what a call does, whichever provider names it', () => {
    expect(toolLabel({ tool: 'Bash', do: 'run' }, t)).toBe('Terminal')
    expect(toolLabel({ tool: 'commandExecution', do: 'search' }, t)).toBe('Searching')
    expect(toolLabel({ tool: 'mcp__specrails__specrails_runs', do: 'app' }, t)).toBe('Rails')
    expect(toolLabel({ tool: 'specrails.specrails_specs', do: 'app' }, t)).toBe('Specs')
    expect(toolLabel({ tool: 'mcp__specrails__specrails_mission', do: 'app' }, t)).toBe('Specrails')
    expect(toolLabel({ tool: 'mcp__notes__search', do: 'tool' }, t)).toBe('MCP · search')
    expect(toolLabel({ tool: 'mcp__', do: 'tool' }, t)).toBe('MCP tool')
  })
  it('never says the raw name of a tool that nobody knows', () => {
    expect(toolLabel({ tool: 'SomethingElse', do: 'tool' }, t)).toBe('Working')
    expect(toolLabel({ tool: 'SomethingElse' }, t)).toBe('Working')
  })
})

// ── AgentMessage (markdown + copy) ────────────────────────────────────────────
describe('AgentMessage', () => {
  it.each([
    ['delivered', 'Delivered to agent'],
    ['interrupted', 'Delivery unconfirmed'],
    ['cancelled', 'Cancelled before delivery'],
  ] as const)('renders %s input status without implying its instructions were applied', (status, label) => {
    render(<AgentMessage role="user" content="Change the approach" deliveryStatus={status} />)
    expect(screen.getByTestId('agent-delivery-receipt')).toHaveAttribute('title', label)
    expect(screen.getByTestId('agent-delivery-receipt').textContent).toBe('')
  })
  it('renders a plain user bubble with a copy button', () => {
    render(<AgentMessage role="user" content="hola mundo" />)
    expect(screen.getByText('hola mundo')).toBeInTheDocument()
    expect(screen.getByLabelText('Copy')).toBeInTheDocument()
  })

  it('gives what the person wrote 85% of the column, not of a box that is as narrow as its words', () => {
    render(<AgentMessage role="user" content="Put the date in the name of the file" />)
    const bubble = screen.getByText('Put the date in the name of the file')
    expect(bubble).toHaveClass('min-w-0')
    expect(bubble).not.toHaveClass('max-w-[85%]')
    expect(bubble.parentElement).toHaveClass('max-w-[85%]')
  })

  it('renders selected @, #, and / refs as inline chips in user bubbles', () => {
    const { container } = render(
      <AgentMessage
        role="user"
        content="inspect this"
        contextRefs={[
          { kind: 'project', id: 'p2', label: 'deckdex', token: '@deckdex' },
          { kind: 'trace', id: 'job1234', label: 'job1234', token: '#job1234' },
          { kind: 'action', id: 'action:status', label: 'Show status', token: '/status' },
        ]}
      />,
    )
    expect(container.querySelectorAll('[data-agent-context-token]').length).toBe(3)
    expect(screen.getByText('deckdex')).toBeInTheDocument()
    expect(screen.getByText('job1234')).toBeInTheDocument()
    expect(screen.getByText('Show status')).toBeInTheDocument()
    expect(screen.getByText('inspect this')).toBeInTheDocument()
  })

  it('opens an in-app preview for image attachments in user bubbles', async () => {
    vi.mocked(agentApi.fetchAgentAttachmentBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    const { container } = render(
      <AgentMessage
        role="user"
        content="mira esta imagen"
        conversationId="c1"
        attachments={[{
          id: 'img-1',
          filename: 'screen.png',
          storedName: 'stored-screen.png',
          mimeType: 'image/png',
          size: 2048,
          addedAt: '',
        }]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Preview screen.png' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(await screen.findByRole('img', { name: 'screen.png' })).toBeInTheDocument()
    expect(agentApi.fetchAgentAttachmentBlob).toHaveBeenCalledWith('c1', 'img-1')
  })

  it('opens a download confirmation modal for non-image attachments', async () => {
    vi.mocked(agentApi.fetchAgentAttachmentBlob).mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' }))
    render(
      <AgentMessage
        role="user"
        content="revisa este archivo"
        conversationId="c1"
        attachments={[{
          id: 'file-1',
          filename: 'brief.pdf',
          storedName: 'stored-brief.pdf',
          mimeType: 'application/pdf',
          size: 4096,
          addedAt: '',
        }]}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Download brief.pdf' }))

    expect(await screen.findByRole('dialog', { name: 'Download file?' })).toBeInTheDocument()
    expect(screen.getByText('This file cannot be previewed here. Do you want to download it?')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Download' })).toHaveAttribute('download', 'brief.pdf')
  })

  it('renders assistant markdown: bold + a table', () => {
    const md = '**strong text**\n\n| A | B |\n| - | - |\n| 1 | 2 |'
    const { container } = render(<AgentMessage role="assistant" content={md} />)
    expect(container.querySelector('strong')?.textContent).toBe('strong text')
    expect(container.querySelector('table')).toBeInTheDocument()
    expect(container.querySelectorAll('td').length).toBe(2)
    // Its words are whole: what does not fit is reached inside its own frame.
    expect(container.querySelector('table')!.parentElement).toHaveClass('overflow-x-auto', 'max-w-full')
    expect(container.querySelector('table')!.closest('[class*="[overflow-wrap:anywhere]"]')).toHaveClass('[&_table]:[overflow-wrap:break-word]')
  })

  it('hides the copy button while streaming', () => {
    render(<AgentMessage role="assistant" content="partial" streaming />)
    expect(screen.queryByLabelText('Copy')).not.toBeInTheDocument()
  })

  it('has no line of its own under a message that is not the last one of its turn, which can be copied all the same', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { rerender } = render(<AgentMessage role="assistant" content="First, I look." createdAt="2026-12-01T10:00:00.000Z" hasFooter={false} />)
    expect(document.querySelector('time')).toBeNull()
    // Beside its words, and no taller than a line of them.
    const copy = screen.getByLabelText('Copy')
    expect(copy).toHaveClass('absolute', 'h-5', 'w-5')
    expect(copy.parentElement).toHaveClass('relative', 'max-w-[calc(72ch+2rem)]')
    expect(copy.parentElement).toContainElement(screen.getByText('First, I look.'))
    await act(async () => { fireEvent.click(copy) })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('First, I look.'))
    rerender(<AgentMessage role="assistant" content="First, I look." createdAt="2026-12-01T10:00:00.000Z" />)
    expect(document.querySelector('time')).not.toBeNull()
    expect(screen.getAllByLabelText('Copy')).toHaveLength(1)
    vi.unstubAllGlobals()
  })

  it('opens http(s) links in the embedded browser instead of navigating the app', () => {
    render(<AgentMessage role="assistant" content="See [the docs](https://specrails.dev/docs) for more." />)
    const link = screen.getByRole('link', { name: 'the docs' })
    expect(link).toHaveAttribute('target', '_blank')
    fireEvent.click(link)
    expect(mockOpenWebView).toHaveBeenCalledWith('https://specrails.dev/docs')
  })

  it('writes the words of a link while its address is still coming, and the same words become the link', () => {
    const { rerender } = render(<AgentMessage role="assistant" content="I read [cancel.ts](/work/shop/src/bookings/can" streaming />)
    const words = screen.getByText('cancel.ts')
    expect(words.closest('p')).toHaveTextContent('I read cancel.ts')
    expect(screen.queryByRole('link')).toBeNull()
    expect(words).not.toHaveAttribute('target')
    rerender(<AgentMessage role="assistant" content="I read [cancel.ts](/work/shop/src/bookings/cancel.ts) and" streaming />)
    const link = screen.getByRole('link', { name: 'cancel.ts' })
    expect(link).toHaveAttribute('href', '/work/shop/src/bookings/cancel.ts')
    // Nothing was put in the place of another thing.
    expect(link).toBe(words)
  })

  it('copies the content to the clipboard on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<AgentMessage role="user" content="copy me" />)
    await act(async () => { fireEvent.click(screen.getByLabelText('Copy')) })
    expect(writeText).toHaveBeenCalledWith('copy me')
    vi.unstubAllGlobals()
  })
})

// ── AgentMessage option chips (```options protocol) ───────────────────────────
describe('AgentMessage option chips', () => {
  const withOptions = 'Which one do you prefer?\n\n```options\n["Option A", "Option B"]\n```'

  it('renders chips and strips the block on the last settled message', () => {
    const { container } = render(
      <AgentMessage role="assistant" content={withOptions} isLast onPickOption={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'Option A' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Option B' })).toBeInTheDocument()
    expect(screen.getByText('Which one do you prefer?')).toBeInTheDocument()
    expect(container.querySelector('pre')).not.toBeInTheDocument() // block stripped
  })

  it('clicking a chip sends that option text, as the answer to its message', () => {
    const onPick = vi.fn()
    render(<AgentMessage role="assistant" content={withOptions} messageId="m1" isLast onPickOption={onPick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Option B' }))
    expect(onPick).toHaveBeenCalledWith('Option B', 'm1')
  })

  it.each([
    ['invalid JSON', '```options\nnot json at all\n```'],
    ['a single option', '```options\n["Only one"]\n```'],
    ['too many options', '```options\n' + JSON.stringify(Array.from({ length: 9 }, (_, i) => `O${i}`)) + '\n```'],
    ['a non-string item', '```options\n["A", 2]\n```'],
    ['an overlong label', '```options\n["A", "' + 'x'.repeat(81) + '"]\n```'],
    ['a non-array payload', '```options\n{"a": "b"}\n```'],
  ])('renders %s as a normal code block (no chips)', (_name, block) => {
    const { container } = render(
      <AgentMessage role="assistant" content={'Pick:\n\n' + block} isLast onPickOption={vi.fn()} />,
    )
    expect(container.querySelector('pre')).toBeInTheDocument() // kept as code
    // Only copy affordances (the code block's and the message's) — no chips.
    expect(screen.queryByRole('group', { name: 'Suggested replies' })).toBeNull()
    expect(container.querySelectorAll('button').length).toBe(2)
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
  })

  it('ignores an options block that is not at the end of the message', () => {
    const content = 'Intro\n\n```options\n["A", "B"]\n```\n\ntrailing prose'
    const { container } = render(
      <AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: 'A' })).not.toBeInTheDocument()
    expect(container.querySelector('pre')).toBeInTheDocument()
  })

  it('renders chips for a REAL-WORLD malformed fence: glued to prose, inline JSON, no closing fence', () => {
    // Regression: the model emitted "…extra?```options [\"A\", \"B\"]" (no
    // newline before the fence, array on the fence line, unclosed) and the raw
    // protocol text leaked into the bubble alongside an empty code block.
    const content = 'sin tocar mayúsculas/espacios extra?```options ["Sí a ambas", "Live lessons también", "Decide tú"]'
    const { container } = render(
      <AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'Sí a ambas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Decide tú' })).toBeInTheDocument()
    expect(container.querySelector('pre')).not.toBeInTheDocument()
    expect(container.textContent).not.toContain('```options')
  })

  it('renders chips when the closing fence is present but the array sits on the fence line', () => {
    const content = 'Pick one:\n\n```options ["A", "B"]\n```'
    render(<AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'B' })).toBeInTheDocument()
  })

  it('an ```options mention INSIDE a label does not shadow the real block (first-valid wins)', () => {
    const content = 'Pick one:\n\n```options\n["Use the ```options fence", "Skip it"]\n```'
    render(<AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Use the ```options fence' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Skip it' })).toBeInTheDocument()
  })

  it('never treats a longer ````options fence as the protocol block', () => {
    const content = 'The protocol looks like this:\n\n````options\n["A", "B"]'
    const { container } = render(
      <AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: 'A' })).not.toBeInTheDocument()
    expect(container.textContent).toContain('The protocol looks like this:')
  })

  it('suppresses chips while streaming but still strips a complete block', () => {
    const { container } = render(
      <AgentMessage role="assistant" content={withOptions} isLast streaming onPickOption={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: 'Option A' })).not.toBeInTheDocument()
    expect(container.querySelector('pre')).not.toBeInTheDocument()
  })

  it('hides chips entirely on non-last messages but still strips the block', () => {
    const { container } = render(
      <AgentMessage role="assistant" content={withOptions} onPickOption={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: 'Option A' })).not.toBeInTheDocument()
    expect(container.querySelector('pre')).not.toBeInTheDocument()
    expect(screen.getByText('Which one do you prefer?')).toBeInTheDocument()
  })
})

// ── Provider behaviour via a consumer ─────────────────────────────────────────
function Harness() {
  const a = useAgentChat()
  const live = useLiveTurn()
  const liveIds = useStreamingConversationIds()
  return (
    <div>
      <span data-testid="vis">{a.visibility}</span>
      <span data-testid="streaming">{String(live.isStreaming)}</span>
      <span data-testid="stream">{live.text}</span>
      <span data-testid="tools">{live.calls.length}</span>
      <span data-testid="tool-detail">
        {live.calls.map((t) => `${t.tool}:${t.input ?? ''}:${t.output ?? ''}${t.isError ? ':err' : ''}`).join('|')}
      </span>
      <span data-testid="queued">{live.queued.length}</span>
      <span data-testid="queued-texts">{live.queued.map((q) => q.text).join('|')}</span>
      <span data-testid="queued-data">{JSON.stringify(live.queued)}</span>
      <span data-testid="transcript-data">{JSON.stringify(a.messages)}</span>
      <span data-testid="live-ids">{[...liveIds].sort().join(',')}</span>
      <span data-testid="mcp">{String(a.mcpEnabled)}</span>
      <span data-testid="msgs">{a.messages.length}</span>
      <button onClick={a.open}>open</button>
      <button onClick={() => void a.send('hi')}>send</button>
      <button onClick={() => void a.send('extra')}>send-extra</button>
      <button onClick={() => void a.abort()}>abort</button>
      <button onClick={() => void a.selectConversation('c2')}>go-c2</button>
      <button onClick={() => void a.selectConversation('c1')}>go-c1</button>
      <button onClick={a.minimize}>min</button>
      <button onClick={a.close}>close</button>
    </div>
  )
}

describe('Browser-capture adoption (mission flow)', () => {
  it('adopts a queued capture as a VISIBLE thumbnail chip after materializing the mission', async () => {
    // The exact empty-compose-screen flow AgentBrowserCapture runs: materialize
    // the draft mission, upload, queueCapture — the composer must show the chip.
    let workspace: ReturnType<typeof useAgentWorkspace> | null = null
    let chat: ReturnType<typeof useAgentChat> | null = null
    function Probe() {
      workspace = useAgentWorkspace()
      chat = useAgentChat()
      return null
    }
    vi.mocked(agentApi.fetchAgentAttachmentBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    render(
      <AgentWorkspaceProvider>
        <AgentChatProvider>
          <AgentComposer />
          <Probe />
        </AgentChatProvider>
      </AgentWorkspaceProvider>,
    )

    await act(async () => { await chat!.materializeDraftConversation() })
    act(() => {
      workspace!.queueCapture({ id: 'att-cap', filename: 'capture-9.png', mimeType: 'image/png', size: 3 } as agentApi.AgentAttachment)
    })

    expect(await screen.findByTestId('composer-attachment-thumb')).toBeInTheDocument()
    expect(await screen.findByAltText('capture-9.png')).toBeInTheDocument()
  })
})

describe('AgentChatProvider', () => {
  async function chooseProvider(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByTestId('agent-runtime-selector'))
    const popup = screen.getByRole('dialog', { name: 'Model and effort' })
    // The trigger names the model, so the model list (with effort inline) is what opens.
    expect(within(popup).getByText('Model')).toBeInTheDocument()
    await user.click(within(popup).getByRole('button', { name: /^Provider:/ }))
    await user.click(within(popup).getByRole('button', { name, exact: true }))
  }

  // There is no permission level any more: Shift+Tab in the editor is ordinary reverse focus
  // navigation (not swallowed) and changes nothing about the mission.
  it('Shift+Tab in the editor is left to focus navigation and changes no mission setting', async () => {
    render(<AgentChatProvider><AgentComposer /></AgentChatProvider>)
    const editor = screen.getByRole('textbox', { name: /message to the agent/i })
    let notCancelled = false
    await act(async () => { notCancelled = fireEvent.keyDown(editor, { key: 'Tab', shiftKey: true }) })
    expect(notCancelled).toBe(true)
    expect(screen.queryByTestId('agent-tier-status')).toBeNull()
    expect(agentApi.patchAgentConversation).not.toHaveBeenCalled()
  })

  it('shows a single model/effort trigger below the editor and changes provider within its menu', async () => {
    const user = userEvent.setup()
    render(<AgentChatProvider><AgentComposer /></AgentChatProvider>)
    const trigger = screen.getByTestId('agent-runtime-selector')
    await waitFor(() => expect(trigger).toHaveTextContent('Sonnet 5.6'))
    expect(trigger).not.toHaveTextContent('Provider')
    expect(screen.queryByTestId('agent-provider-selector')).not.toBeInTheDocument()
    expect(screen.getByTestId('agent-composer-controls')).toContainElement(trigger)
    const editor = screen.getByRole('textbox', { name: /message to the agent/i })
    expect(editor.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await chooseProvider(user, 'Codex')
    await waitFor(() => expect(trigger).toHaveTextContent('GPT-5.5'))
    await user.keyboard('{Escape}')
    await user.click(trigger)
    fireEvent.change(screen.getByRole('slider', { name: 'Effort' }), { target: { value: '2' } })
    await waitFor(() => expect(trigger).toHaveTextContent('High'))
  })

  it('does not offer hidden providers in a new mission', async () => {
    const user = userEvent.setup()
    render(<AgentChatProvider><AgentComposer /></AgentChatProvider>)
    await waitFor(() => expect(screen.getByTestId('agent-runtime-selector')).toHaveTextContent('Sonnet 5.6'))
    await user.click(screen.getByTestId('agent-runtime-selector'))
    await user.click(screen.getByRole('button', { name: /Sonnet/ }))
    expect(screen.queryByRole('button', { name: 'Kimi' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gemini' })).toBeNull()
  })

  it('surfaces provider selection persistence failures instead of failing silently', async () => {
    const user = userEvent.setup()
    vi.mocked(agentApi.patchAgentConversation).mockRejectedValueOnce(new Error('offline'))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await user.click(screen.getByRole('button', { name: 'open' }))
    await waitFor(() => expect(screen.getByTestId('agent-runtime-selector')).toHaveTextContent('Sonnet 5.6'))
    await chooseProvider(user, 'Codex')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Couldn’t switch provider — the previous one is still active.'))
    expect(screen.getByTestId('agent-runtime-selector')).toHaveTextContent('Sonnet 5.6')
  })

  it('opens, ensures a conversation, streams a turn, persists on done', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('vis').textContent).toBe('open'))
    expect(agentApi.createAgentConversation).toHaveBeenCalled()

    await act(async () => { fireEvent.click(screen.getByText('send')) })
    expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', 'hi', expect.anything())
    await waitFor(() => expect(screen.getByTestId('msgs').textContent).toBe('1')) // user msg

    // simulate the streamed turn over WS
    const turn = turnOf('c1')
    await act(async () => { turn.say('Hel'); turn.say('lo') })
    // It comes out at its rhythm.
    await waitFor(() => expect(screen.getByTestId('stream').textContent).toBe('Hello'))

    await act(async () => { turn.close(); turn.done() })
    expect(screen.getByTestId('streaming').textContent).toBe('false')
    await waitFor(() => expect(screen.getByTestId('msgs').textContent).toBe('2')) // + assistant
  })

  it('ignores WS events for other conversations', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
    await act(async () => { turnOf('OTHER').say('x') })
    expect(screen.getByTestId('stream').textContent).toBe('')
    expect(screen.getByTestId('streaming').textContent).toBe('false')
  })

  it('gives each call of a group its own result, in whichever order they end', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
    await act(async () => { fireEvent.click(screen.getByText('send')) })

    const turn = turnOf('c1')
    await act(async () => {
      turn.call('tu_1', 'Bash', { input: '{"command":"ls"}', kind: 'run' })
      turn.call('tu_2', 'Read', { input: '{"file_path":"/a"}', kind: 'read' })
      turn.result('tu_2', 'boom', { kind: 'read', isError: true })
      turn.result('tu_1', 'file-a\nfile-b', { kind: 'run' })
    })
    expect(screen.getByTestId('tool-detail').textContent)
      .toBe('Bash:{"command":"ls"}:file-a\nfile-b|Read:{"file_path":"/a"}:boom:err')

    await act(async () => { turn.closeWork(); turn.done() })
    expect(screen.getByTestId('tools').textContent).toBe('0')
    expect(screen.getByRole('log')).toHaveTextContent('Ran 1 command · 1 failed')
  })

  it('minimize and close change visibility', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('min')) })
    expect(screen.getByTestId('vis').textContent).toBe('minimized')
    await act(async () => { fireEvent.click(screen.getByText('close')) })
    expect(screen.getByTestId('vis').textContent).toBe('hidden')
  })

  it('recalls prompt history with ↑/↓ from an empty composer', async () => {
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv]) // load path (not create)
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv,
      messages: [
        { id: 'u1', conversation_id: 'c1', role: 'user', content: 'first prompt', created_at: '' },
        { id: 'u2', conversation_id: 'c1', role: 'user', content: 'second prompt', created_at: '' },
        // What Specrails says to the agent is none of theirs.
        { id: 'u3', conversation_id: 'c1', role: 'user', content: 'The checks failed.', context_refs: [{ kind: 'system-briefing', id: 'rail:p1:7:ci:2::' } as never], created_at: '' },
      ],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = (await screen.findByRole('textbox', { name: /message to the agent/i }))
    // ↑ from empty → most recent
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('second prompt')
    // ↑ again → older
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('first prompt')
    // ↓ → newer, then ↓ past newest → cleared
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(editorText(box)).toBe('second prompt')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(editorText(box)).toBe('')
  })

  it('reflects a disabled MCP server', async () => {
    vi.mocked(agentApi.getMcpStatus).mockResolvedValue({ enabled: false, running: false })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('mcp').textContent).toBe('false'))
  })

  it('renders the persistent bubble when not open and opens on click', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    // visibility starts hidden → bubble present
    const bubble = screen.getByLabelText('Mission Control')
    expect(bubble).toBeInTheDocument()
    await act(async () => { fireEvent.click(bubble) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
  })

  it('restores the bubble at the remembered position', () => {
    localStorage.setItem('specrails-desktop:agent-bubble-pos', JSON.stringify({ left: 123, top: 234 }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    const bubble = screen.getByLabelText('Mission Control')
    expect(bubble.style.left).toBe('123px')
    expect(bubble.style.top).toBe('234px')
    localStorage.clear()
  })

  it('defaults the bubble to the bottom-right corner, anchored by its right edge', () => {
    localStorage.removeItem('specrails-desktop:agent-bubble-pos')
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    const bubble = screen.getByLabelText('Mission Control')
    expect(bubble.style.right).toBe('16px')
    expect(bubble.style.left).toBe('')
    expect(bubble.style.top).toBe(`${window.innerHeight - 56 - 40}px`)
    expect(bubble).toHaveClass('flex-row-reverse')
  })

  it('clicking an option chip in the panel sends that option as the reply', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
    // A settled assistant turn asking the user to choose, with an options block.
    const turn = turnOf('c1')
    await act(async () => { turn.say('Which rail?\n\n```options\n["Launch it", "Not yet"]\n```'); turn.close(); turn.done() })
    const chip = await screen.findByRole('button', { name: 'Launch it' })
    await act(async () => { fireEvent.click(chip) })
    expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', 'Launch it', expect.anything())
  })

  it('parks a mid-stream send as a queued chip and promotes it on agent_dequeued', async () => {
    vi.mocked(agentApi.sendAgentMessage)
      .mockResolvedValueOnce({ queued: false }) // first turn runs directly
      .mockResolvedValue({ queued: true })      // mid-stream send parks
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await waitFor(() => expect(screen.getByTestId('msgs').textContent).toBe('1'))
    const turn = turnOf('c1')
    await act(async () => { turn.say('First reply') })

    await act(async () => { fireEvent.click(screen.getByText('send-extra')) })
    // Parked, NOT appended to the thread.
    expect(screen.getByTestId('queued').textContent).toBe('1')
    expect(screen.getByTestId('msgs').textContent).toBe('1')
    const opts = vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2] as { queueId?: string }
    expect(typeof opts.queueId).toBe('string')

    // First turn settles → the chip SURVIVES (its drained turn is about to start).
    await act(async () => { turn.close(); turn.done() })
    expect(screen.getByTestId('queued').textContent).toBe('1')
    expect(screen.getByTestId('msgs').textContent).toBe('2')

    // Dequeue: chip → real user bubble, streaming resumes for the drained turn.
    await act(async () => {
      wsHandler!({ type: 'agent_dequeued', conversationId: 'c1', queueId: opts.queueId, messageId: 'dequeued-user', text: 'extra', timestamp: new Date().toISOString() })
    })
    expect(screen.getByTestId('queued').textContent).toBe('0')
    expect(screen.getByTestId('msgs').textContent).toBe('3')
    expect(screen.getByTestId('streaming').textContent).toBe('true')
  })

  it('puts a message that reaches the running turn between what was said before and after it, once, and the turn goes on', async () => {
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const refs = [{ kind: 'spec', id: '12', token: '#12', label: 'Shared contract', scope: { projectId: 'p1', repositoryId: 'api' } }]
    const turn = turnOf('c1')
    await act(async () => {
      turn.say('First plan', 'said-1')
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'q-steer', text: 'Adjust #12', contextRefs: refs, attachmentIds: ['att-1'], deliveryMode: 'steer' })
    })
    expect(screen.getByTestId('queued-data')).toHaveTextContent('att-1')
    const delivered = { type: 'agent_steered', conversationId: 'c1', queueId: 'q-steer', messageId: 'user-steer', text: 'Adjust #12', contextRefs: refs, attachmentIds: ['att-1'], timestamp: '' }
    await act(async () => { turn.close('said-1'); delivered.timestamp = new Date(Date.now() + 5).toISOString(); wsHandler!(delivered) })
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(screen.getByTestId('stream')).toBeEmptyDOMElement()
    const contents = () => JSON.parse(screen.getByTestId('transcript-data').textContent!).filter((row: agentApi.AgentMessage) => row.role !== 'system').map((row: agentApi.AgentMessage) => row.content)
    expect(contents()).toEqual(['hi', 'First plan', 'Adjust #12'])
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).at(-1)).toMatchObject({ id: 'user-steer', delivery_status: 'delivered', context_refs: refs, attachment_ids: ['att-1'] })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    await act(async () => {
      turn.call('tool-1', 'Read', { kind: 'read' })
      wsHandler!(delivered)
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'q-steer', text: 'late queue echo' })
      turn.result('tool-1', 'the result', { kind: 'read' })
    })
    expect(screen.getByTestId('tool-detail')).toHaveTextContent('the result')
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    await act(async () => {
      turn.closeWork()
      turn.say('Updated plan', 'said-2')
      turn.close('said-2')
      turn.close('said-2')
      turn.done()
      turn.done()
    })
    expect(contents()).toEqual(['hi', 'First plan', 'Adjust #12', 'Updated plan'])
    expect(screen.getByTestId('streaming')).toHaveTextContent('false')
  })

  it('does not resurrect a pending chip when delivery beats the HTTP response', async () => {
    let respond!: (value: { queued: boolean; deliveryMode: 'steer' }) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const queueId = vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]!.queueId
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId, messageId: 'delivered-first', text: 'hi' })
      respond({ queued: true, deliveryMode: 'steer' })
    })
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.id)).toEqual(['delivered-first'])
  })

  it('preserves cancelled pending input and attachments when Stop beats the HTTP response', async () => {
    let respond!: (value: { queued: boolean }) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const cancelled = { id: 'cancelled-input', conversation_id: 'c1', role: 'user', content: 'hi', attachment_ids: ['a1'], context_refs: [], created_at: '', delivery_status: 'cancelled' }
    await act(async () => {
      wsHandler!({ type: 'agent_queue_cleared', conversationId: 'c1', messages: [cancelled] })
      respond({ queued: true })
    })
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([cancelled])
  })

  it('takes away with Stop what waited, for good, and leaves what is written after it', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => {
      wsHandler!({ type: 'agent_live', conversationId: 'c1', live: true })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'before', text: 'Before' })
    })
    let read!: (snapshot: agentApi.AgentConversationSnapshot) => void, stop!: (value: { aborted: boolean }) => void
    vi.mocked(agentApi.getAgentConversation).mockImplementationOnce(() => new Promise((resolve) => { read = resolve }))
    vi.mocked(agentApi.abortAgentTurn).mockImplementationOnce(() => new Promise((resolve) => { stop = resolve }))
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    await act(async () => { fireEvent.click(screen.getByText('abort')) })
    const taken = { id: 'taken', conversation_id: 'c1', role: 'user', content: 'Before', queue_id: 'before', created_at: '', delivery_status: 'cancelled' }
    await act(async () => { wsHandler!({ type: 'agent_queue_cleared', conversationId: 'c1', messages: [taken] }) })
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: true })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { stop({ aborted: true }) })
    expect(screen.getByTestId('queued-texts')).toHaveTextContent(/^hi$/)
    // Asked for before Stop, and answered after it.
    await act(async () => { read({ conversation: api.conv, messages: [], pendingMessages: [{ queueId: 'before', text: 'Before' }] }) })
    expect(screen.getByTestId('queued-texts')).toHaveTextContent(/^hi$/)
  })

  it('keeps on the screen a message that begins a turn while Stop is answered', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    let stop!: (value: { aborted: boolean }) => void, respond!: (value: { queued: boolean }) => void
    vi.mocked(agentApi.abortAgentTurn).mockImplementationOnce(() => new Promise((resolve) => { stop = resolve }))
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve }))
    await act(async () => { fireEvent.click(screen.getByText('abort')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { stop({ aborted: false }) })
    await act(async () => { respond({ queued: false }) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.content)).toEqual(['hi'])
  })

  it('has again after a reload what waits, with its references and attachments, and what is being said', async () => {
    const pending = [{ queueId: 'persisted-pending', text: 'Consider #12', attachmentIds: ['saved-attachment'], contextRefs: [{ kind: 'spec', id: '12', token: '#12' }], deliveryMode: 'steer' as const }]
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv])
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv, messages: [], pendingMessages: pending, live: { isStreaming: true, streamingText: 'Restored progress', turn: { id: 'turn-1', origin: 'user', startedAt: '2026-12-01T10:00:00.000Z', piece: { kind: 'said', id: 'said-1', startedAt: '2026-12-01T10:00:01.000Z' } } } })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    expect(screen.getByTestId('stream')).toHaveTextContent('Restored progress')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(JSON.parse(screen.getByTestId('queued-data').textContent!)).toEqual(pending)
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('does not let a stale conversation snapshot restore delivered input or erase newer output', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'stale-q', text: 'Correction' }) })
    let resolveSnapshot!: (snapshot: agentApi.AgentConversationSnapshot) => void
    vi.mocked(agentApi.getAgentConversation).mockImplementationOnce(() => new Promise((resolve) => { resolveSnapshot = resolve }))
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    const turn = turnOf('c1')
    await act(async () => {
      turn.say('Before correction', 'current-assistant')
      turn.close('current-assistant')
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: 'stale-q', messageId: 'current-user', text: 'Correction', timestamp: new Date(Date.now() + 5).toISOString() })
      turn.say('After correction', 'said-2')
      resolveSnapshot({
        conversation: api.conv, messages: [], pendingMessages: [{ queueId: 'stale-q', text: 'Correction' }],
        live: { isStreaming: true, streamingText: 'Before', turn: { id: 'turn-1', origin: 'user', startedAt: '2026-12-01T10:00:00.000Z', piece: { kind: 'said', id: 'current-assistant', startedAt: '2026-12-01T10:00:01.000Z' } } },
      })
    })
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('After correction'))
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.id)).toEqual(['current-assistant', 'current-user'])
  })

  it('keeps background steering isolated and restores its ordered transcript when switching back', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({ conversation: { ...api.conv, id }, messages: [] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    const turn = turnOf('c1')
    await act(async () => {
      turn.say('Original approach', 'said-1')
      turn.close('said-1')
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: 'background-input', messageId: 'background-user', text: 'Change approach', attachmentIds: ['a1'], timestamp: new Date(Date.now() + 5).toISOString() })
      turn.say('New approach', 'said-2')
    })
    expect(screen.getByTestId('msgs')).toHaveTextContent('0')
    expect(screen.getByTestId('stream')).toHaveTextContent('')
    // The way back is painted from what the window knows, before anything is read again.
    vi.mocked(agentApi.getAgentConversation).mockReturnValueOnce(new Promise(() => {}))
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.content)).toEqual(['Original approach', 'Change approach'])
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('New approach'))
  })

  it('shows a message once on the way back to its mission, when its turn began meanwhile', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({ conversation: { ...api.conv, id }, messages: [] }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const queueId = vi.mocked(agentApi.sendAgentMessage).mock.calls[0][2]!.queueId
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    await act(async () => { wsHandler!({ type: 'agent_input_started', conversationId: 'c1', queueId, messageId: 'saved', text: 'hi' }) })
    vi.mocked(agentApi.getAgentConversation).mockReturnValueOnce(new Promise(() => {}))
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.id)).toEqual(['saved'])
  })

  it('shows nothing of a message that could not be sent, on the way back to its mission', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({ conversation: { ...api.conv, id }, messages: [] }))
    let fail!: (error: Error) => void
    vi.mocked(agentApi.sendAgentMessage).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    await act(async () => { fail(new Error('offline')) })
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
  })

  it('shows nothing in the open mission of a message whose turn begins in another one', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({ conversation: { ...api.conv, id }, messages: [] }))
    let answer!: (sent: { queued: boolean }) => void
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: false }).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { fireEvent.click(screen.getByText('send-extra')) })
    expect(screen.getByTestId('queued-texts').textContent).toBe('extra')
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    await act(async () => { answer({ queued: false }) })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!)).toEqual([])
  })

  it('[spec:mission-process-history/history-remains-discoverable-in-the-mission] opens empty process history without sending or replacing a saved mission draft', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    const box = screen.getByRole('textbox')
    inputEditor(box, 'Keep this unsent instruction')
    // Processes opens a hover popover; the full history modal is one click further.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'View process history' })) })
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'View all processes' })) })
    const historyModal = screen.getByTestId('background-process-history-modal')
    // Modal standard: one header close button named "Close".
    await act(async () => { fireEvent.click(within(historyModal).getByRole('button', { name: 'Close' })) })
    expect(screen.queryByTestId('background-process-history-modal')).not.toBeInTheDocument()
    expect(editorText(screen.getByRole('textbox'))).toBe('Keep this unsent instruction')
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
  })

  it.each(['admission error', 'HTML response', 'missing acknowledgement'])('preserves a busy submission after %s with its attachments and refs, then retries the same admission ID', async (failure) => {
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const box = queueBox()
    inputEditor(box, 'change @deck')
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['requirements'], 'brief.txt', { type: 'text/plain' })] } })
    })
    if (failure === 'admission error') {
      vi.mocked(agentApi.sendAgentMessage).mockRejectedValueOnce(new Error('Admission temporarily unavailable'))
    } else {
      const actual = await vi.importActual<typeof agentApi>('../../lib/agent-api')
      vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(actual.sendAgentMessage)
      vi.mocked(global.fetch).mockResolvedValueOnce(new Response(failure === 'HTML response' ? '<!DOCTYPE html><h1>Another application</h1>' : '{}', { status: 200 }))
    }
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(editorText(box)).toBe('change @deckdex')
    expect(box.querySelector('[data-inline-reference]')).toHaveAttribute('data-token', '@deckdex')
    expect(screen.getByText('brief.txt')).toBeInTheDocument()
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(agentApi.sendAgentMessage).toHaveBeenCalledTimes(2)
    if (failure !== 'admission error') {
      expect(toast.error).toHaveBeenCalledWith('The message could not be sent.', { description: expect.stringContaining('draft is kept') })
      expect(toast.error).not.toHaveBeenCalledWith(expect.anything(), { description: expect.stringContaining('<!DOCTYPE') })
    }
    const failed = vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]!
    const canonical = { id: 'retry-user', conversation_id: 'c1', role: 'user' as const, content: 'change @deckdex', created_at: '', delivery_status: 'delivered' as const, attachment_ids: ['att-1'], context_refs: failed.contextRefs }
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: false, message: canonical })
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[2][2]).toMatchObject({ queueId: failed.queueId, attachments: { ids: ['att-1'] }, contextRefs: failed.contextRefs })
    expect(editorText(box)).toBe('')
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).at(-1)).toEqual(canonical)
  })

  it('shows the picture that is sent with a message from the first moment, also while it waits, without asking what it is', async () => {
    let respond!: (value: { queued: boolean }) => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const send = async (text: string) => {
      const box = screen.getByRole('textbox')
      inputEditor(box, text)
      await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['a'], 'court.png', { type: 'image/png' })] } }) })
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    }
    const pictureOf = (text: string) => within(screen.getAllByText(text).flatMap((one) => one.closest<HTMLElement>('article, [data-testid="agent-queued-message"]') ?? [])[0]!).getByRole('button', { name: 'Preview court.png' })

    await send('Like this')
    expect(pictureOf('Like this')).toBeInTheDocument()
    await act(async () => { respond({ queued: false }) })

    // The next one waits its turn, and then has a row that does not say what its files are.
    vi.mocked(agentApi.uploadAgentAttachment).mockImplementationOnce(async (_id, file) => ({ id: 'att-2', filename: file.name, storedName: 's', mimeType: file.type, size: file.size, addedAt: '' }))
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: true })
    await send('And this')
    expect(pictureOf('And this')).toBeInTheDocument()
    const { queueId } = vi.mocked(agentApi.sendAgentMessage).mock.calls[1]![2]!
    await act(async () => { wsHandler!({ type: 'agent_dequeued', conversationId: 'c1', queueId, messageId: 'its-row', text: 'And this', attachmentIds: ['att-2'], timestamp: new Date().toISOString() }) })
    expect(screen.queryByTestId('agent-queued-message')).toBeNull()
    expect(pictureOf('And this')).toBeInTheDocument()
    expect(agentApi.listAgentAttachments).not.toHaveBeenCalled()
  })

  it('upserts a retry in its existing FIFO slot when a late queued event follows an ambiguous failure', async () => {
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const box = queueBox()
    inputEditor(box, 'Keep the public API stable')
    vi.mocked(agentApi.sendAgentMessage).mockRejectedValueOnce(new Error('Response interrupted'))
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    const queueId = vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]!.queueId
    await act(async () => {
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'earlier-input', text: 'Earlier instruction' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId, text: 'Keep the public API stable', timestamp: '2026-09-05T20:00:00Z' })
      wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: 'later-input', text: 'Later instruction' })
    })
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: true, duplicate: true, deliveryMode: 'steer' })
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls[2][2]!.queueId).toBe(queueId)
    const pending = JSON.parse(screen.getByTestId('queued-data').textContent!)
    expect(pending.map((item: agentApi.AgentPendingMessage) => item.queueId)).toEqual(['earlier-input', queueId, 'later-input'])
    expect(pending[1].timestamp).toBe('2026-09-05T20:00:00Z')
    expect(editorText(box)).toBe('')
  })

  it('puts what was said before a message above it when the answer of the server to that message comes first', async () => {
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const turn = turnOf('c1')
    await act(async () => { turn.say('Before correction', 'said-1') })
    const sentAt = new Date(Date.now() + 5).toISOString()
    vi.mocked(agentApi.sendAgentMessage).mockResolvedValueOnce({ queued: false, message: { id: 'http-user', conversation_id: 'c1', role: 'user', content: 'extra', created_at: sentAt, delivery_status: 'delivered' } })
    await act(async () => { fireEvent.click(screen.getByText('send-extra')) })
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('Before correction'))
    const queueId = vi.mocked(agentApi.sendAgentMessage).mock.calls[1][2]!.queueId
    await act(async () => {
      turn.close('said-1')
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId, messageId: 'http-user', text: 'extra', timestamp: sentAt })
      turn.say('After correction', 'said-2')
    })
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((row: agentApi.AgentMessage) => row.content)).toEqual(['hi', 'Before correction', 'extra'])
    await waitFor(() => expect(screen.getByTestId('stream')).toHaveTextContent('After correction'))
    expect(screen.getByTestId('queued')).toHaveTextContent('0')
  })

  it('abort drops the queued chips immediately', async () => {
    vi.mocked(agentApi.sendAgentMessage)
      .mockResolvedValueOnce({ queued: false })
      .mockResolvedValue({ queued: true })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { turnOf('c1').say('x') })
    await act(async () => { fireEvent.click(screen.getByText('send-extra')) })
    expect(screen.getByTestId('queued').textContent).toBe('1')
    await act(async () => { fireEvent.click(screen.getByText('abort')) })
    expect(agentApi.abortAgentTurn).toHaveBeenCalledWith('c1')
    expect(screen.getByTestId('queued').textContent).toBe('0')
    // Until its end comes, it can still be doing something.
    expect(screen.getByTestId('streaming').textContent).toBe('true')
    await act(async () => { turnOf('c1').done() })
    expect(screen.getByTestId('streaming').textContent).toBe('false')
  })

  it('keeps a running turn and queued messages visible when stop is rejected', async () => {
    vi.mocked(agentApi.sendAgentMessage)
      .mockResolvedValueOnce({ queued: false })
      .mockResolvedValue({ queued: true })
    vi.mocked(agentApi.abortAgentTurn).mockRejectedValueOnce(new Error('Could not stop provider'))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { turnOf('c1').say('x') })
    await act(async () => { fireEvent.click(screen.getByText('send-extra')) })
    await act(async () => { fireEvent.click(screen.getByText('abort')) })
    expect(screen.getByTestId('queued')).toHaveTextContent('1')
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
    expect(toast.error).toHaveBeenCalledWith('The agent could not be stopped.', { description: 'Could not stop provider' })
  })

  it('keeps a background conversation streaming and restores its text on switch-back', async () => {
    const conv2 = { ...api.conv, id: 'c2' }
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id: string) => ({
      conversation: id === 'c2' ? conv2 : api.conv,
      messages: [],
    }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
    const turn = turnOf('c1')
    await act(async () => { turn.say('Hel') })
    await waitFor(() => expect(screen.getByTestId('stream').textContent).toBe('Hel'))

    // Focus another thread mid-stream: the view empties but NOTHING is lost.
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    expect(screen.getByTestId('stream').textContent).toBe('')
    expect(screen.getByTestId('streaming').textContent).toBe('false')

    // Background deltas keep accumulating + the working cue stays exposed.
    await act(async () => { turn.say('lo') })
    expect(screen.getByTestId('live-ids').textContent).toBe('c1')
    expect(screen.getByTestId('stream').textContent).toBe('')

    // Switch back: the FULL accumulated stream re-appears mid-flight.
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    expect(screen.getByTestId('stream').textContent).toBe('Hello')
    expect(screen.getByTestId('streaming').textContent).toBe('true')
  })

  it('does not duplicate the assistant reply when the refetch already contains it', async () => {
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv,
      messages: [{ id: 'a1', conversation_id: 'c1', role: 'assistant', content: 'Same reply', core_turn_id: 'turn-1', created_at: '' }],
    })
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv])
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(screen.getByTestId('msgs').textContent).toBe('1'))
    const turn = turnOf('c1')
    await act(async () => { turn.say('Same reply', 'a1'); turn.close('a1'); turn.done() })
    expect(screen.getByTestId('msgs').textContent).toBe('1') // deduped
    expect(screen.getAllByText('Same reply')).toHaveLength(1)
  })

  it('keeps Stop available independently from sending a steering message', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalled())
    // Start a turn → streaming, box empty → red Stop.
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    const box = queueBox()
    // Typing enables Send without hiding Stop.
    inputEditor(box, 'follow-up')
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    expect(screen.getByLabelText('Queue message')).toBeInTheDocument()
    // Clearing the box restores the red Stop.
    inputEditor(box, '')
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    expect(screen.getByLabelText('Queue message')).toBeDisabled()
  })

  it('a typed-but-unsent draft SURVIVES unmounting the composer (Mission⇄Board switch)', async () => {
    const first = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })
    inputEditor(box, 'idea a medio escribir')
    // Switch to Board mode = the whole agent surface unmounts.
    first.unmount()
    // Back to Mission Control: the draft is right where it was left.
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box2 = await screen.findByRole('textbox', { name: /message to the agent/i })
    expect(editorText(box2)).toBe('idea a medio escribir')
    // Sending clears the stored draft AT SUBMIT — the box must not keep showing
    // the prompt while the turn is still being delivered.
    let release!: () => void
    vi.mocked(agentApi.sendAgentMessage).mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve({ queued: false }) }),
    )
    await act(async () => { fireEvent.keyDown(box2, { key: 'Enter' }) })
    expect(editorText(box2)).toBe('')
    await act(async () => { release() })
    expect(editorText(box2)).toBe('')
  })

  it('lets @ select a project and sends the resolved context reference', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    inputEditor(box, '@deck', 5)
    expect(await screen.findByTestId('agent-context-palette')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('deckdex')) })
    await waitFor(() => expect(editorText(box)).toBe('@deckdex'))
    expect(screen.getByText('deckdex')).toBeInTheDocument()

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    const call = vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)!
    expect(call[1]).toBe('@deckdex')
    expect(call[2]).toMatchObject({
      contextRefs: [{ kind: 'project', id: 'p2', label: 'deckdex', token: '@deckdex' }],
    })
  })

  it('inserts @ at the invoked position and sends the surrounding text in its original order', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    inputEditor(box, 'revisa @deck y explica los cambios', 'revisa @deck'.length)
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })
    const pill = box.querySelector('[data-inline-reference]')!
    expect(pill).toHaveAttribute('data-token', '@deckdex')
    expect(visibleNodeText(pill.previousSibling)).toBe('revisa ')
    expect(visibleNodeText(pill.nextSibling)).toBe(' y explica los cambios')
    expect(editorText(box)).toBe('revisa @deckdex y explica los cambios')

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.sendAgentMessage).toHaveBeenLastCalledWith(
      'c1',
      'revisa @deckdex y explica los cambios',
      expect.objectContaining({
        contextRefs: [expect.objectContaining({ kind: 'project', id: 'p2', token: '@deckdex' })],
      }),
    )
  })

  it('selects the exact # spec first and keeps it after the words that introduced it', async () => {
    vi.mocked(agentApi.createAgentConversation).mockResolvedValue({ ...api.conv, pinned_project_id: 'p1' })
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        tickets: [
          { id: 10, title: 'Later spec', status: 'todo', labels: [] },
          { id: 1, title: 'Scaffold the runnable project foundation', status: 'todo', labels: [] },
        ],
        jobs: [{ id: '1deadbeef', command: 'Implement #1', status: 'canceled' }],
      }),
    } as Response)
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    inputEditor(box, 'implementemos el #1 y verifica los tests', 'implementemos el #1'.length)
    const palette = await screen.findByTestId('agent-context-palette')
    const spec = await within(palette).findByRole('option', { name: /Scaffold the runnable project foundation/ })
    expect(within(palette).getAllByRole('option')[0]).toBe(spec)
    expect(spec).toHaveAttribute('aria-selected', 'true')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })

    const pill = box.querySelector('[data-inline-reference]')!
    expect(pill).toHaveAttribute('data-token', '#1')
    expect(visibleNodeText(pill.previousSibling)).toBe('implementemos el ')
    expect(visibleNodeText(pill.nextSibling)).toBe(' y verifica los tests')
    expect(editorText(box)).toBe('implementemos el #1 y verifica los tests')
    expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.sendAgentMessage).toHaveBeenLastCalledWith(
      'c1',
      'implementemos el #1 y verifica los tests',
      expect.objectContaining({
        contextRefs: [expect.objectContaining({ id: '1', token: '#1', scope: { projectId: 'p1', projectName: 'acme-api' } })],
      }),
    )
  })

  it('keeps repeated references at both positions and removing one preserves the other metadata', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })
    inputEditor(box, 'revisa @deck')
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })
    selectEditor(box, editorText(box).length)
    insertEditorText(box, ' y compara @deck')
    await act(async () => { fireEvent.click((await screen.findAllByRole('option', { name: /deckdex/ }))[0]) })
    expect(editorText(box)).toBe('revisa @deckdex y compara @deckdex')
    const pills = box.querySelectorAll<HTMLElement>('[data-inline-reference]')
    expect(pills).toHaveLength(2)
    fireEvent.click(within(pills[0]).getByRole('button'))
    expect(box.querySelectorAll('[data-inline-reference]')).toHaveLength(1)
    expect(editorText(box)).toBe('revisa  y compara @deckdex')

    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    const call = vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)!
    expect(call[1]).toBe('revisa  y compara @deckdex')
    expect(call[2]).toMatchObject({
      contextRefs: [{ kind: 'project', id: 'p2', token: '@deckdex' }],
    })
  })

  it('preserves the position and metadata of an unsent reference across Mission/Board remounts', async () => {
    const first = render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })
    inputEditor(box, 'trabaja en @deck y resume', 'trabaja en @deck'.length)
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })
    first.unmount()

    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const restored = await screen.findByRole('textbox', { name: /message to the agent/i })
    expect(editorText(restored)).toBe('trabaja en @deckdex y resume')
    const pill = restored.querySelector('[data-inline-reference]')!
    expect(visibleNodeText(pill.previousSibling)).toBe('trabaja en ')
    expect(visibleNodeText(pill.nextSibling)).toBe(' y resume')

    await act(async () => { fireEvent.keyDown(restored, { key: 'Enter' }) })
    expect(agentApi.sendAgentMessage).toHaveBeenLastCalledWith(
      'c1',
      'trabaja en @deckdex y resume',
      expect.objectContaining({ contextRefs: [expect.objectContaining({ id: 'p2', token: '@deckdex' })] }),
    )
  })

  it('never restores another mission’s text or reference through Undo after switching conversations', async () => {
    const secondConversation = { ...api.conv, id: 'c2' }
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({
      conversation: id === 'c2' ? secondConversation : api.conv,
      messages: [],
    }))
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const firstEditor = await screen.findByRole('textbox', { name: /message to the agent/i })
    inputEditor(firstEditor, 'revisa @deck en la primera misión', 'revisa @deck'.length)
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })

    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    const secondEditor = screen.getByRole('textbox', { name: /message to the agent/i })
    expect(secondEditor).not.toBe(firstEditor)
    expect(editorText(secondEditor)).toBe('')
    fireEvent.keyDown(secondEditor, { key: 'z', metaKey: true })
    expect(editorText(secondEditor)).toBe('')
    expect(secondEditor.querySelector('[data-inline-reference]')).toBeNull()
    inputEditor(secondEditor, 'borrador de la segunda misión')

    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    const restored = screen.getByRole('textbox', { name: /message to the agent/i })
    fireEvent.keyDown(restored, { key: 'z', metaKey: true })
    expect(editorText(restored)).toBe('revisa @deckdex en la primera misión')
    expect(restored.querySelector('[data-inline-reference]')).toHaveAttribute('data-token', '@deckdex')

    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    const secondRestored = screen.getByRole('textbox', { name: /message to the agent/i })
    fireEvent.keyDown(secondRestored, { key: 'z', metaKey: true })
    expect(editorText(secondRestored)).toBe('borrador de la segunda misión')
    expect(secondRestored.querySelector('[data-inline-reference]')).toBeNull()
  })

  it('whoever opens a mission with the mouse goes on in its composer; with the keyboard, in the list; and nobody when the page loads', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({ conversation: { ...api.conv, id }, messages: [] }))
    const composer = () => screen.getByRole('textbox', { name: /message to the agent/i })
    const nextFrame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)) })
    const surface = (isOpen: boolean) => <AgentChatProvider><Harness />{isOpen && <AgentComposer focusShortcut />}</AgentChatProvider>
    const { rerender } = render(surface(false))
    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    rerender(surface(true))
    await nextFrame()
    expect(document.body).toHaveFocus()

    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    await waitFor(() => expect(composer()).toHaveFocus())
    const back = screen.getByText('go-c1')
    back.focus()
    await act(async () => { fireEvent.click(back) })
    await nextFrame()
    expect(back).toHaveFocus()

    back.blur()
    rerender(surface(false))
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } })
    try {
      rerender(surface(true))
      await waitFor(() => expect(composer()).toHaveFocus())
    } finally { Reflect.deleteProperty(navigator, 'userActivation') }
  })

  it('materializes a new mission before uploading an attachment from the empty composer', async () => {
    render(<StrictMode><AgentChatProvider><AgentComposer /></AgentChatProvider></StrictMode>)
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })
    inputEditor(box, 'usa este archivo')

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement | null
    expect(fileInput).not.toBeNull()
    const file = new File(['hello'], 'brief.txt', { type: 'text/plain' })

    await act(async () => {
      fireEvent.change(fileInput!, { target: { files: [file] } })
    })

    await waitFor(() => expect(agentApi.createAgentConversation).toHaveBeenCalledTimes(1))
    expect(agentApi.uploadAgentAttachment).toHaveBeenCalledWith('c1', file)
    expect(editorText(screen.getByRole('textbox', { name: /message to the agent/i }))).toBe('usa este archivo')
    expect(await screen.findByText('brief.txt')).toBeInTheDocument()
  })

  it('opens the same command palette from + and inserts a selected action', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    fireEvent.click(screen.getByLabelText('Add context or action'))
    fireEvent.click(screen.getByText('Action'))
    expect(editorText(box)).toBe('/')
    expect(await screen.findByText('Create a Spec')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('Create a Spec')) })
    await waitFor(() => expect(editorText(box)).toBe('/create spec'))
    expect(screen.getByText('Create a Spec')).toBeInTheDocument()
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    const call = vi.mocked(agentApi.sendAgentMessage).mock.calls.at(-1)!
    expect(call[1]).toBe('/create spec')
    expect(call[2]).toMatchObject({
      contextRefs: [{ kind: 'action', id: 'action:create-spec', label: 'Create a Spec', token: '/create spec' }],
    })
  })

  it('closes the + menu on outside click and Escape', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await screen.findByRole('textbox', { name: /message to the agent/i })

    fireEvent.click(screen.getByLabelText('Add context or action'))
    expect(screen.getByText('Reference')).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('Reference')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Add context or action'))
    expect(screen.getByText('Reference')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Reference')).not.toBeInTheDocument()
  })

  it('filters / actions while typing and accepts the highlighted result with Enter', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    inputEditor(box, '/sta', 4)
    expect(await screen.findByText('Show status')).toBeInTheDocument()
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(editorText(box)).toBe('/status'))
    expect(screen.getByText('Show status')).toBeInTheDocument()
  })

  it('turns no-result @ queries into recovery actions', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = await screen.findByRole('textbox', { name: /message to the agent/i })

    inputEditor(box, '@missing-x', 10)
    expect(await screen.findByText('Search all projects')).toBeInTheDocument()
    expect(screen.getByText('Create “missing-x”')).toBeInTheDocument()
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    await waitFor(() => expect(editorText(box)).toBe('Look for “missing-x” in all my projects'))
  })

  it('Shift+Tab inside the panel is not intercepted and patches nothing', async () => {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const dialog = await screen.findByRole('dialog')
    let notCancelled = false
    await act(async () => { notCancelled = fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true }) })
    expect(notCancelled).toBe(true)
    expect(agentApi.patchAgentConversation).not.toHaveBeenCalled()
  })
})

// ── Queue-edit mode (↑/↓ navigate + edit queued messages in place) ────────────
describe('AgentComposer queue-edit mode', () => {
  /** Open the panel, run one direct turn (streaming), then park `texts` on the
   *  queue through the composer — the exact user flow that builds a queue. */
  async function openWithQueuedMessages(texts: string[]): Promise<HTMLElement> {
    vi.mocked(agentApi.sendAgentMessage)
      .mockResolvedValueOnce({ queued: false }) // first turn runs directly
      .mockResolvedValue({ queued: true })      // mid-stream sends park
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { turnOf('c1').say('On it.') })
    const box = queueBox()
    for (const t of texts) {
      inputEditor(box, t)
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    }
    expect(screen.getByTestId('queued').textContent).toBe(String(texts.length))
    return box
  }
  /** The queueId the composer generated for the Nth parked send (1-based). */
  function queueIdOf(n: number): string {
    return (vi.mocked(agentApi.sendAgentMessage).mock.calls[n][2] as { queueId: string }).queueId
  }

  it('queues Enter by default and exposes Steer, delete and the Edit menu for each pending message', async () => {
    await openWithQueuedMessages(['first queued', 'second queued'])
    const rows = screen.getAllByTestId('agent-queued-message')
    expect(rows).toHaveLength(2)
    expect(JSON.parse(screen.getByTestId('queued-data').textContent!).map((item: agentApi.AgentPendingMessage) => item.deliveryMode)).toEqual(['queue', 'queue'])
    expect(agentApi.steerQueuedAgentMessage).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    expect(within(rows[0]).getByRole('button', { name: 'Steer' })).toHaveAttribute('title', 'Submit without interrupting the model')
    expect(within(rows[0]).getByRole('button', { name: 'Delete queued message' })).toBeEnabled()
    expect(within(rows[0]).getByRole('button', { name: 'Message options' })).toBeEnabled()
    await act(async () => { fireEvent.click(within(rows[1]).getByRole('button', { name: 'Steer' })) })
    expect(agentApi.steerQueuedAgentMessage).toHaveBeenCalledWith('c1', queueIdOf(2))
    expect(within(rows[1]).getByTestId('agent-delivery-receipt')).toHaveAttribute('data-receipt', 'sent')
    expect(within(rows[1]).getByRole('button', { name: 'Steer' })).toBeDisabled()
    expect(within(rows[1]).getByRole('button', { name: 'Delete queued message' })).toBeDisabled()
    expect(within(rows[1]).getByRole('button', { name: 'Message options' })).toBeDisabled()
    expect(within(rows[0]).getByRole('button', { name: 'Steer' })).toBeEnabled()
    expect(agentApi.abortAgentTurn).not.toHaveBeenCalled()
  })

  it('shows what Specrails has for the agent as a line of its own while it waits, and does not offer it as a message of theirs', async () => {
    const box = await openWithQueuedMessages(['mine'])
    const key = 'rail:p1:7:ci:2::'
    await act(async () => { wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: key, text: 'The checks of the pull request you delivered failed.', contextRefs: [{ kind: 'system-briefing', id: key, label: 'Specrails', token: '', metadata: { automatic: true } }], deliveryMode: 'queue', timestamp: new Date().toISOString() }) })
    expect(screen.getByTestId('queued')).toHaveTextContent('2')
    expect(screen.getAllByTestId('agent-queued-message')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Automatic turn · The checks failed' })).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('mine')
  })

  it('edits the chosen queued message from its menu using the composer without losing an existing draft', async () => {
    const box = await openWithQueuedMessages(['first queued', 'second queued'])
    inputEditor(box, 'Unsent draft')
    const first = screen.getAllByTestId('agent-queued-message')[0]
    fireEvent.click(within(first).getByRole('button', { name: 'Message options' }))
    fireEvent.click(within(first).getByRole('menuitem', { name: 'Edit' }))
    expect(editorText(box)).toBe('first queued')
    await waitFor(() => expect(document.activeElement).toBe(box))
    inputEditor(box, 'Edited first message')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.editQueuedAgentMessage).toHaveBeenCalledWith('c1', queueIdOf(1), 'Edited first message')
    expect(editorText(box)).toBe('Unsent draft')
    expect(screen.getByTestId('queued-texts')).toHaveTextContent('Edited first message|second queued')
  })

  it('keeps dirty menu edits as a draft if another window promotes that message', async () => {
    const box = await openWithQueuedMessages(['queued instruction'])
    const row = screen.getByTestId('agent-queued-message')
    fireEvent.click(within(row).getByRole('button', { name: 'Message options' }))
    fireEvent.click(within(row).getByRole('menuitem', { name: 'Edit' }))
    inputEditor(box, 'Unsent revised instruction')
    await act(async () => { wsHandler!({ type: 'agent_queue_edited', conversationId: 'c1', queueId: queueIdOf(1), deliveryMode: 'steer' }) })
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
    expect(editorText(box)).toBe('Unsent revised instruction')
    expect(agentApi.editQueuedAgentMessage).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
  })

  it('removes only the chosen queued message and ignores a late admission echo without creating a user bubble', async () => {
    await openWithQueuedMessages(['first queued', 'second queued'])
    const removedId = queueIdOf(1)
    const row = screen.getAllByTestId('agent-queued-message')[0]
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Delete queued message' })) })
    expect(agentApi.removeQueuedAgentMessage).toHaveBeenCalledWith('c1', removedId)
    await act(async () => { wsHandler!({ type: 'agent_queued', conversationId: 'c1', queueId: removedId, text: 'first queued', deliveryMode: 'queue' }) })
    expect(screen.getByTestId('queued-texts')).toHaveTextContent('second queued')
    expect(screen.getByTestId('queued-texts')).not.toHaveTextContent('first queued')
    expect(JSON.parse(screen.getByTestId('transcript-data').textContent!).map((item: agentApi.AgentMessage) => item.content)).toEqual(['hi'])
    expect(screen.getByTestId('streaming')).toHaveTextContent('true')
  })

  it('preserves the queue and enables retry after a failed Steer or delete request', async () => {
    await openWithQueuedMessages(['keep this'])
    const row = screen.getByTestId('agent-queued-message')
    vi.mocked(agentApi.steerQueuedAgentMessage).mockRejectedValueOnce(new Error('offline'))
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Steer' })) })
    expect(within(row).getByRole('button', { name: 'Steer' })).toBeEnabled()
    vi.mocked(agentApi.removeQueuedAgentMessage).mockRejectedValueOnce(new Error('offline'))
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Delete queued message' })) })
    expect(screen.getByTestId('queued-texts')).toHaveTextContent('keep this')
    expect(toast.error).toHaveBeenCalledWith('Could not update the queued message. Try again.')
  })

  it('↑ enters queue-edit at the LAST queued item; ↑/↓ move through slots; ↓ past the newest exits', async () => {
    const box = await openWithQueuedMessages(['first queued', 'second queued'])
    // ↑ from the empty box → the QUEUE takes precedence over prompt history.
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('second queued')
    expect(screen.getByTestId('queue-edit-chip').textContent).toContain('Editing pending message 2 of 2')
    // ↑ at caret start (pristine) → older slot.
    selectEditor(box, 0)
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('first queued')
    expect(screen.getByTestId('queue-edit-chip').textContent).toContain('1 of 2')
    // ↑ at the oldest → stays (no wrap, no history bleed-through).
    selectEditor(box, 0)
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('first queued')
    // ↓ at caret end → newer slot; ↓ past the newest → exit, empty draft back.
    selectEditor(box, editorText(box).length)
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(editorText(box)).toBe('second queued')
    selectEditor(box, editorText(box).length)
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(editorText(box)).toBe('')
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
  })

  it('entering queue-edit stashes the un-sent draft; Esc cancels and restores it untouched', async () => {
    const box = await openWithQueuedMessages(['queued msg'])
    inputEditor(box, 'wip draft')
    selectEditor(box, 0)
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('queued msg')
    inputEditor(box, 'queued msg but edited')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(editorText(box)).toBe('wip draft') // draft survived the whole round-trip
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
    // The abandoned edit did NOT touch the parked chip.
    expect(screen.getByTestId('queued-texts').textContent).toBe('queued msg')
  })

  it('Enter SAVES the edited slot in place (no new send) and updates the parked chip', async () => {
    const box = await openWithQueuedMessages(['polish me'])
    const sendCalls = vi.mocked(agentApi.sendAgentMessage).mock.calls.length
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    inputEditor(box, 'polished text')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.editQueuedAgentMessage).toHaveBeenCalledWith('c1', queueIdOf(1), 'polished text')
    expect(vi.mocked(agentApi.sendAgentMessage).mock.calls.length).toBe(sendCalls) // Enter saved, never sent
    expect(editorText(box)).toBe('') // empty draft restored
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
    expect(screen.getByTestId('queued-texts').textContent).toBe('polished text')
  })

  it('a dirty slot never navigates away on ↑ (keystrokes cannot be lost by an arrow)', async () => {
    const box = await openWithQueuedMessages(['one', 'two'])
    fireEvent.keyDown(box, { key: 'ArrowUp' }) // editing 'two'
    inputEditor(box, 'two edited')
    selectEditor(box, 0)
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('two edited') // stayed put
    expect(screen.getByTestId('queue-edit-chip').textContent).toContain('2 of 2')
  })

  it('409 conflict (already dispatched) exits keeping the text as a draft + informs via toast', async () => {
    vi.mocked(agentApi.editQueuedAgentMessage).mockResolvedValue('conflict')
    const box = await openWithQueuedMessages(['racing'])
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    inputEditor(box, 'edited too late')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(toast.info).toHaveBeenCalledWith('That message was already delivered. Your text is kept as a draft')
    expect(editorText(box)).toBe('edited too late') // NOTHING lost
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
  })

  it('a save failure keeps the edit mode alive with the text intact (retryable)', async () => {
    vi.mocked(agentApi.editQueuedAgentMessage).mockRejectedValue(new Error('network down'))
    const box = await openWithQueuedMessages(['fragile'])
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    inputEditor(box, 'fragile edited')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(toast.error).toHaveBeenCalledWith("Couldn’t save the pending message")
    expect(editorText(box)).toBe('fragile edited')
    expect(screen.getByTestId('queue-edit-chip')).toBeInTheDocument() // still editing — Enter retries
  })

  it('drain race: the slot being edited is dispatched mid-edit → toast + dirty text kept as draft', async () => {
    const box = await openWithQueuedMessages(['about to go'])
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    inputEditor(box, 'dirty edit in progress')
    await act(async () => {
      wsHandler!({ type: 'agent_dequeued', conversationId: 'c1', queueId: queueIdOf(1), text: 'about to go' })
    })
    expect(toast.info).toHaveBeenCalledWith('That message was already delivered. Your text is kept as a draft')
    expect(editorText(box)).toBe('dirty edit in progress') // nothing lost
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
  })

  it('delivered steering becomes immutable while dirty edits remain a draft and Stop stays available', async () => {
    const box = await openWithQueuedMessages(['correct this'])
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    inputEditor(box, 'dirty correction')
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    await act(async () => {
      wsHandler!({ type: 'agent_steered', conversationId: 'c1', queueId: queueIdOf(1), messageId: 'delivered-edit', text: 'correct this' })
    })
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
    expect(editorText(box)).toBe('dirty correction')
    expect(agentApi.editQueuedAgentMessage).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Stop')).toBeInTheDocument()
    expect(toast.info).toHaveBeenCalledWith('That message was already delivered. Your text is kept as a draft')
  })

  it('queue cleared (Stop) while editing pristine exits silently and restores the stashed draft', async () => {
    const box = await openWithQueuedMessages(['parked'])
    inputEditor(box, 'my draft')
    selectEditor(box, 0)
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    await act(async () => { wsHandler!({ type: 'agent_queue_cleared', conversationId: 'c1' }) })
    expect(toast.info).not.toHaveBeenCalled() // self-initiated Stop — no notice
    expect(editorText(box)).toBe('my draft')
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
  })

  it('keeps destination draft references in the undo baseline when switching out of queue-edit mode', async () => {
    vi.mocked(agentApi.getAgentConversation).mockImplementation(async (id) => ({
      conversation: { ...api.conv, id },
      messages: [],
    }))
    await openWithQueuedMessages(['parked in c1'])
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    const secondEditor = screen.getByRole('textbox', { name: /message to the agent/i })
    inputEditor(secondEditor, 'revisa @deck')
    await act(async () => { fireEvent.click(await screen.findByRole('option', { name: /deckdex/ })) })

    await act(async () => { fireEvent.click(screen.getByText('go-c1')) })
    const firstEditor = queueBox()
    fireEvent.keyDown(firstEditor, { key: 'ArrowUp' })
    expect(screen.getByTestId('queue-edit-chip')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('go-c2')) })
    const restored = screen.getByRole('textbox', { name: /message to the agent/i })
    expect(restored.querySelector('[data-inline-reference]')).toHaveAttribute('data-token', '@deckdex')
    fireEvent.keyDown(restored, { key: 'z', metaKey: true })
    expect(editorText(restored)).toBe('revisa @deckdex')
    expect(restored.querySelector('[data-inline-reference]')).toHaveAttribute('data-token', '@deckdex')
  })

  it('agent_queue_edited from another window updates the parked chip text', async () => {
    await openWithQueuedMessages(['original'])
    await act(async () => {
      wsHandler!({ type: 'agent_queue_edited', conversationId: 'c1', queueId: queueIdOf(1), text: 'rewritten elsewhere' })
    })
    expect(screen.getByTestId('queued-texts').textContent).toBe('rewritten elsewhere')
  })

  it('regression pin: with NO queue the arrows still drive prompt history exactly as before', async () => {
    vi.mocked(agentApi.listAgentConversations).mockResolvedValue([api.conv])
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({
      conversation: api.conv,
      messages: [{ id: 'u1', conversation_id: 'c1', role: 'user', content: 'past prompt', created_at: '' }],
    })
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    const box = (await screen.findByRole('textbox', { name: /message to the agent/i }))
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(editorText(box)).toBe('past prompt') // history, not queue-edit
    expect(screen.queryByTestId('queue-edit-chip')).not.toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(editorText(box)).toBe('')
  })
})

// ── Mission chat audit: conversation semantics and composer wiring ────────────
describe('Mission conversation accessibility and navigation', () => {
  async function openPanel() {
    render(<AgentChatProvider><Harness /></AgentChatProvider>)
    await act(async () => { fireEvent.click(screen.getByText('open')) })
    return screen.findByRole('textbox', { name: /message to the agent/i })
  }

  it('exposes the transcript as a labelled log and asks for a reply (not a new mission) mid-mission', async () => {
    const box = await openPanel()
    const log = screen.getByRole('log', { name: 'Mission conversation' })
    // What is news is said apart, whole: text grows and rows mount while scrolling here.
    expect(log).toHaveAttribute('aria-live', 'off')
    expect(log).toHaveAttribute('tabindex', '0')
    expect(box).toHaveAttribute('data-placeholder', 'Reply, or @ to reference…')
  })

  it('keeps the mission invitation on the empty compose screen', async () => {
    render(<AgentChatProvider><AgentComposer /></AgentChatProvider>)
    const box = await screen.findByRole('textbox', { name: 'Message to the agent' })
    expect(box.getAttribute('data-placeholder')).not.toBe('Reply, or @ to reference…')
    expect(box.getAttribute('data-placeholder')).toBeTruthy()
  })

  it('wires the @ palette to the editor as a combobox (expanded, controls, active option)', async () => {
    const box = await openPanel()
    expect(box).toHaveAttribute('aria-expanded', 'false')
    inputEditor(box, '@', 1)
    const listbox = await screen.findByRole('listbox')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    expect(box).toHaveAttribute('aria-controls', listbox.id)
    const options = within(listbox).getAllByRole('option')
    expect(box).toHaveAttribute('aria-activedescendant', options[0].id)
    await act(async () => { fireEvent.keyDown(box, { key: 'ArrowDown' }) })
    expect(box).toHaveAttribute('aria-activedescendant', options[1].id)
    await act(async () => { fireEvent.keyDown(box, { key: 'Escape' }) })
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(box).not.toHaveAttribute('aria-activedescendant')
  })

  it('says that the agent works, each thing it says once it is whole, and that it has answered', async () => {
    await openPanel()
    const live = screen.getByTestId('agent-conversation-live')
    const spoken = () => [...live.children].map((line) => line.textContent)
    expect(live).toHaveAttribute('aria-live', 'polite')
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const turn = turnOf('c1')
    await act(async () => { turn.say('**First** I', 'said-1') })
    expect(spoken()).toEqual(['Agent is working…'])
    await act(async () => { turn.say(' look.', 'said-1'); turn.close('said-1') })
    expect(spoken()).toEqual(['Agent is working…', 'First I look.'])
    await act(async () => { turn.call('r', 'Read', { kind: 'read' }); turn.result('r', 'x', { kind: 'read' }); turn.closeWork() })
    expect(spoken()).toHaveLength(2)
    await act(async () => { turn.say('Done.', 'said-2'); turn.close('said-2'); turn.done() })
    expect(spoken()).toEqual(['Agent is working…', 'First I look.', 'Done.', 'Agent replied'])
  })

  /** A window that shows 200 px of a conversation of 1,000. */
  async function openTall() {
    await openPanel()
    const log = screen.getByRole('log', { name: 'Mission conversation' })
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 200 })
    const top = { value: 0 }
    Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => top.value, set: (value: number) => { top.value = Math.max(0, Math.min(800, value)) } })
    // What comes is a line or two at its end.
    const placed = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return { top: this === log ? 0 : 950 - top.value } as DOMRect })
    onTestFinished(() => placed.mockRestore())
    // It opens at its end.
    act(() => { log.scrollTop = 800; fireEvent.scroll(log) })
    return { log, goUp: () => { fireEvent.wheel(log, { deltaY: -40 }); log.scrollTop = 300; fireEvent.scroll(log) } }
  }

  it('leaves whoever goes up to read where they are, says how much is new, and goes to the end when asked', async () => {
    const { log, goUp } = await openTall()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const turn = turnOf('c1')
    await act(async () => { turn.say('First', 'said-1'); turn.close('said-1') })
    expect(await within(log).findByText('First')).toBeInTheDocument()
    expect(log.scrollTop).toBe(800)
    act(goUp)
    const pill = await screen.findByTestId('agent-jump-to-latest')
    expect(pill).toHaveAccessibleName('Go to the end')
    // Where the agent does not write: it covers nothing of what is being read.
    expect(pill).toHaveClass('absolute', 'right-4')
    expect(pill).not.toHaveClass('left-1/2')
    await act(async () => { turn.call('r', 'Read', { kind: 'read' }) })
    expect(pill).toHaveAccessibleName('Go to the end')
    await act(async () => { turn.result('r', 'x', { kind: 'read' }); turn.closeWork(); turn.say('Second', 'said-2') })
    expect(log.scrollTop).toBe(300)
    await waitFor(() => expect(pill).toHaveTextContent('1 new message'))
    act(() => pill.focus())
    await act(async () => { fireEvent.click(pill) })
    expect(log.scrollTop).toBe(800)
    // What is written next is not lost with the button.
    expect(screen.getByRole('textbox')).toHaveFocus()
    await waitFor(() => expect(screen.queryByTestId('agent-jump-to-latest')).toBeNull())
  })

  it('leaves them there too when Specrails says something to the agent, as it waits and as its turn begins', async () => {
    const { log, goUp } = await openTall()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await act(async () => { turnOf('c1').say('First', 'said-1') })
    act(goUp)
    const key = 'rail:p1:7:ci:2::'
    const said = { conversationId: 'c1', queueId: key, text: 'The checks of the pull request failed.', contextRefs: [{ kind: 'system-briefing', id: key, label: 'Specrails', token: '', metadata: { automatic: true } }], timestamp: new Date().toISOString() }
    await act(async () => { wsHandler!({ type: 'agent_queued', deliveryMode: 'queue', ...said }) })
    expect(within(log).getByTestId('agent-queued-messages')).toHaveTextContent('Automatic turn · The checks failed')
    expect(log.scrollTop).toBe(300)
    await act(async () => { wsHandler!({ type: 'agent_dequeued', messageId: 'said-by-specrails', ...said }) })
    expect(screen.queryByTestId('agent-queued-messages')).toBeNull()
    expect(within(log).getByRole('button', { name: 'Automatic turn · The checks failed' })).toBeInTheDocument()
    expect(log.scrollTop).toBe(300)
  })

  it('stays at the end when something as tall comes in the place of what goes, and the browser had made the scroll fit', async () => {
    const { log } = await openTall()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const turn = turnOf('c1'), statusLine = screen.getByTestId('agent-activity-chip')
    await act(async () => { turn.say('Done.', 'said-1') })
    const remove = Node.prototype.removeChild
    const goes = vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function removeChild<T extends Node>(this: Node, node: T): T {
      if (node.contains(statusLine)) log.scrollTop = 772
      return remove.call(this, node) as T
    })
    await act(async () => { turn.close('said-1'); turn.done() })
    await waitFor(() => expect(statusLine).not.toBeInTheDocument())
    goes.mockRestore()
    expect(log.scrollTop).toBe(800)
  })

  it('gives the focus of Stop to the composer once the turn ends, and takes nobody else\'s', async () => {
    await openPanel()
    for (const holds of [() => screen.getByRole('button', { name: 'Stop' }), () => screen.getByRole('log', { name: 'Mission conversation' })]) {
      await act(async () => { fireEvent.click(screen.getByText('send')) })
      const element = holds()
      act(() => element.focus())
      expect(element).toHaveFocus()
      await act(async () => { turnOf('c1').done() })
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull())
      expect(element.isConnected ? element : screen.getByRole('textbox')).toHaveFocus()
    }
  })

  it('gives it to the composer also in a web view that focuses no button pressed with the mouse', async () => {
    const { log, goUp } = await openTall()
    act(goUp)
    const toEnd = await screen.findByTestId('agent-jump-to-latest')
    act(() => log.focus())
    await act(async () => { fireEvent.click(toEnd) })
    expect(screen.getByRole('textbox')).toHaveFocus()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    act(() => log.focus())
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop' })) })
    await act(async () => { turnOf('c1').done() })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull())
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('goes to the end when the person sends, even if they had gone up to read', async () => {
    const { log, goUp } = await openTall()
    act(goUp)
    expect(await screen.findByTestId('agent-jump-to-latest')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    await waitFor(() => expect(log.scrollTop).toBe(800))
    await act(async () => { turnOf('c1').say('Working') })
    await waitFor(() => expect(screen.queryByTestId('agent-jump-to-latest')).toBeNull())
  })

  it('accepts a spec drop as an inline reference and sends its scoped context', async () => {
    vi.mocked(agentApi.createAgentConversation).mockResolvedValue({ ...api.conv, pinned_project_id: 'p1' })
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: { ...api.conv, pinned_project_id: 'p1' }, messages: [] })
    const box = await openPanel()
    inputEditor(box, 'Discuss ', 8)
    const composer = screen.getByTestId('agent-composer-box')
    const raw = JSON.stringify({ draftKey: 'c1', chip: { kind: 'spec', id: '99', label: 'Fresh spec', token: '@Fresh spec', projectId: 'p1' } })
    const dataTransfer = { types: [SPEC_DRAG_TYPE], files: [], getData: () => raw }
    fireEvent.dragOver(composer, { dataTransfer })
    expect(screen.getByTestId('agent-composer-drop-hint')).toHaveTextContent('Drop to reference this Spec')
    fireEvent.drop(box, { dataTransfer })
    expect(box.querySelector('[data-inline-reference]')).toHaveAttribute('data-token', '@Fresh spec')
    expect(editorText(box)).toBe('Discuss @Fresh spec ')
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }) })
    expect(agentApi.sendAgentMessage).toHaveBeenLastCalledWith('c1', 'Discuss @Fresh spec', expect.objectContaining({
      contextRefs: [expect.objectContaining({ kind: 'spec', id: '99', scope: expect.objectContaining({ projectId: 'p1' }) })],
    }))
  })

  it('ignores spec drops from another project or mission without changing the draft', async () => {
    vi.mocked(agentApi.createAgentConversation).mockResolvedValue({ ...api.conv, pinned_project_id: 'p1' })
    vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: { ...api.conv, pinned_project_id: 'p1' }, messages: [] })
    const box = await openPanel()
    inputEditor(box, 'Keep this', 9)
    for (const [draftKey, projectId] of [['c2', 'p1'], ['c1', 'p2']]) {
      fireEvent.drop(box, { dataTransfer: { types: [SPEC_DRAG_TYPE], files: [], getData: () => JSON.stringify({
        draftKey, chip: { kind: 'spec', id: '99', label: 'Other', token: '@Other', projectId },
      }) } })
      expect(editorText(box)).toBe('Keep this')
      expect(box.querySelector('[data-inline-reference]')).toBeNull()
    }
  })

  it('shows a drop target while files are dragged over the composer', async () => {
    await openPanel()
    const composer = screen.getByTestId('agent-composer-box')
    fireEvent.dragOver(composer, { dataTransfer: { types: ['Files'], files: [] } })
    expect(screen.getByTestId('agent-composer-drop-hint')).toHaveTextContent('Drop files to attach')
    expect(composer).toHaveAttribute('data-drag-over', 'true')
    fireEvent.dragLeave(composer, { relatedTarget: null })
    expect(screen.queryByTestId('agent-composer-drop-hint')).toBeNull()
  })

  it('keeps the send button discoverable with its shortcut hint', async () => {
    const box = await openPanel()
    inputEditor(box, 'hello')
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('title', 'Send (Enter) · New line (Shift+Enter)')
  })

  it('Alt+N answers the newest suggested reply while the composer is empty', async () => {
    const box = await openPanel()
    await act(async () => { fireEvent.click(screen.getByText('send')) })
    const turn = turnOf('c1')
    await act(async () => { turn.say('Launch it?\n\n```options\n["Yes, launch", "Not yet"]\n```'); turn.close(); turn.done() })
    await screen.findByRole('group', { name: 'Suggested replies' })
    vi.mocked(agentApi.sendAgentMessage).mockClear()
    await act(async () => { fireEvent.keyDown(box, { key: '¡', code: 'Digit2', altKey: true }) })
    await waitFor(() => expect(agentApi.sendAgentMessage).toHaveBeenCalledWith('c1', 'Not yet', expect.objectContaining({ questionId: 'turn-1:1' })))
  })

  describe('a suggested reply', () => {
    const asking = (question: string) => `${question}\n\n\`\`\`options\n["Yes", "No"]\n\`\`\``
    const ask = async (question: string, turnId: string) => {
      const turn = turnOf('c1', turnId)
      await act(async () => { turn.say(asking(question)); turn.close(); turn.done() })
      await screen.findByRole('group', { name: 'Suggested replies' })
      vi.mocked(agentApi.sendAgentMessage).mockClear()
    }
    const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
    const questions = () => vi.mocked(agentApi.sendAgentMessage).mock.calls.map(([, text, options]) => [text, options?.questionId])

    it('is one answer to its question however many times it is pressed, and the same words answer the next one', async () => {
      await openPanel()
      await ask('Do I run the tests?', 'first')
      const yes = screen.getByRole('button', { name: 'Yes' })
      await act(async () => { fireEvent.click(yes); fireEvent.click(yes) })
      expect(questions()).toEqual([['Yes', 'first:1']])
      await ask('They pass. Do I publish it?', 'second')
      await press('Yes')
      expect(questions()).toEqual([['Yes', 'second:1']])
    })

    it('that comes late is not sent, says why, and leaves nothing behind', async () => {
      await openPanel()
      await ask('Do I run the tests?', 'first')
      vi.mocked(agentApi.sendAgentMessage).mockRejectedValue(new ApiResponseError('QUESTION_PASSED', 409, 'The mission has gone on since that question.', {}, true))
      vi.mocked(agentApi.getAgentConversation).mockResolvedValue({ conversation: api.conv, messages: [{ id: 'first:1', conversation_id: 'c1', role: 'assistant', content: asking('Do I run the tests?'), core_turn_id: 'first', created_at: new Date().toISOString() }] })
      const reads = vi.mocked(agentApi.getAgentConversation).mock.calls.length
      await press('Yes')
      expect(toast.error).toHaveBeenCalledWith('The mission has gone on since that question. Read it again before you answer.')
      expect(screen.queryByRole('article', { name: 'You' })).not.toBeInTheDocument()
      // It is read again: what is in front is not all there is.
      await waitFor(() => expect(vi.mocked(agentApi.getAgentConversation).mock.calls.length).toBeGreaterThan(reads))
      // It did not go: pressed again, it is not taken for the same answer.
      vi.mocked(agentApi.sendAgentMessage).mockResolvedValue({ queued: false })
      await press('Yes')
      expect(questions()).toHaveLength(2)
    })

    it('is not offered while the agent works on its own: it may be about to ask something else', async () => {
      const box = await openPanel()
      await ask('Do I run the tests?', 'first')
      await act(async () => { wsHandler!({ type: 'agent_turn_started', conversationId: 'c1', turnId: 'own', origin: 'subagent', timestamp: new Date().toISOString() }) })
      expect(screen.queryByRole('group', { name: 'Suggested replies' })).not.toBeInTheDocument()
      await act(async () => { fireEvent.keyDown(box, { key: '¡', code: 'Digit1', altKey: true }) })
      expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
      await act(async () => { wsHandler!({ type: 'agent_turn_done', conversationId: 'c1', turnId: 'own', origin: 'subagent', timestamp: new Date().toISOString() }) })
      expect(screen.getByRole('group', { name: 'Suggested replies' })).toBeInTheDocument()
    })
  })
})
